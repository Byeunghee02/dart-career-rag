"""OpenDART 수집 Lambda.

action=list (기본, 2주차): 한 기업의 최근 공시 목록 수집
action=ingest (3주차): 사업보고서 원문 수집 → 섹션·표 단위 분할 → S3 parsed/ 저장
  예시 이벤트: {"action": "ingest", "stock_code": "005930", "year": 2025}

list 동작
1. Secrets Manager 에서 OpenDART 인증키를 읽는다.
2. 공시검색 API(list.json)로 한 기업의 최근 공시 목록을 가져온다.
3. 원본 응답을 S3 문서 버킷 raw/_list/{corp_code}/ 에 저장한다.
4. 공시 목록을 DynamoDB 공시 목록 테이블에 기록한다.

수동 실행 예시 이벤트: {"corp_code": "00126380", "days": 30}
인증키 값은 어떤 경우에도 로그나 응답에 남기지 않는다.
실패하면 예외를 던져 Lambda Errors 지표 → CloudWatch 알람 → SNS 로 운영자에게 알린다.
(raw/_list/ 의 응답 원본은 기획서에 없는 추가 항목으로, 수집 결과 확인·재처리용이다.)
"""
from __future__ import annotations

import datetime as dt
import io
import json
import os
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

from dart_parser import build_chunks, decode_xml, parse_blocks

LIST_URL = "https://opendart.fss.or.kr/api/list.json"
CORP_CODE_URL = "https://opendart.fss.or.kr/api/corpCode.xml"
DOCUMENT_URL = "https://opendart.fss.or.kr/api/document.xml"
CORP_CODE_CACHE = "/tmp/corp_codes.json"
MAX_LIST_PAGES = 10
DART_VIEW_URL = "https://dart.fss.or.kr/dsaf001/main.do?rcpNo={}"
CORRECTION_PREFIXES = ("[기재정정]", "[첨부정정]", "[첨부추가]", "[변경등록]", "[연장결정]")
KST = dt.timezone(dt.timedelta(hours=9))

class CollectorError(RuntimeError):
    """수집 실패 (알람 대상)."""


_secrets = None
_s3 = None
_ddb = None


def _clients():
    global _secrets, _s3, _ddb
    if _secrets is None:
        import boto3  # Lambda 런타임에 포함

        _secrets = boto3.client("secretsmanager")
        _s3 = boto3.client("s3")
        _ddb = boto3.resource("dynamodb")
    return _secrets, _s3, _ddb


def get_api_key(secret_id: str) -> str | None:
    secrets, _, _ = _clients()
    raw = secrets.get_secret_value(SecretId=secret_id)["SecretString"]
    key = json.loads(raw).get("OPENDART_API_KEY", "")
    return None if not key or key == "REPLACE_ME" else key


def build_list_url(api_key: str, corp_code: str, days: int, today: dt.date, page_no: int = 1) -> str:
    params = {
        "crtfc_key": api_key,
        "corp_code": corp_code,
        "bgn_de": (today - dt.timedelta(days=days)).strftime("%Y%m%d"),
        "end_de": today.strftime("%Y%m%d"),
        "page_no": str(page_no),
        "page_count": "100",
    }
    return f"{LIST_URL}?{urllib.parse.urlencode(params)}"


def build_items(payload: dict, fetched_at: str) -> list[dict]:
    """list.json 응답을 공시 목록 테이블 항목으로 변환한다."""
    items = []
    for row in payload.get("list", []):
        rcept_no = row.get("rcept_no", "")
        rcept_dt = row.get("rcept_dt", "")
        report_nm = (row.get("report_nm") or "").strip()
        if not rcept_no or not rcept_dt:
            continue
        items.append(
            {
                "corp_code": row.get("corp_code", ""),
                "rcept_key": f"{rcept_dt}#{rcept_no}",
                "corp_name": row.get("corp_name", ""),
                "report_nm": report_nm,
                "rcept_no": rcept_no,
                "rcept_dt": rcept_dt,
                "flr_nm": row.get("flr_nm", ""),
                "rm": row.get("rm", ""),
                "is_correction": report_nm.startswith(CORRECTION_PREFIXES),
                "url": DART_VIEW_URL.format(rcept_no),
                "fetched_at": fetched_at,
            }
        )
    return items


def _http_get(url: str, timeout: int = 60) -> bytes:
    with urllib.request.urlopen(url, timeout=timeout) as resp:  # noqa: S310 (고정된 https 주소)
        return resp.read()


def _raise_if_dart_error(raw: bytes, what: str):
    """zip 대신 오류 응답(XML/JSON)이 오면 status 를 꺼내 예외로 바꾼다."""
    if raw[:2] == b"PK":
        return
    text = raw[:500].decode("utf-8", errors="replace")
    raise CollectorError(f"OpenDART {what} 응답이 zip 이 아닙니다: {text}")


def parse_corp_codes(xml_bytes: bytes) -> dict[str, dict]:
    """CORPCODE.xml → {stock_code: {corp_code, corp_name}} (상장사만)."""
    out = {}
    for _, el in ET.iterparse(io.BytesIO(xml_bytes)):
        if el.tag != "list":
            continue
        stock = (el.findtext("stock_code") or "").strip()
        if stock:
            out[stock] = {"corp_code": el.findtext("corp_code"), "corp_name": el.findtext("corp_name")}
        el.clear()
    return out


def resolve_corp(api_key: str, stock_code: str) -> dict:
    codes = None
    if os.path.exists(CORP_CODE_CACHE):
        with open(CORP_CODE_CACHE, encoding="utf-8") as f:
            codes = json.load(f)
    if codes is None or stock_code not in codes:
        raw = _http_get(f"{CORP_CODE_URL}?{urllib.parse.urlencode({'crtfc_key': api_key})}", timeout=120)
        _raise_if_dart_error(raw, "corpCode.xml")
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            codes = parse_corp_codes(zf.read(zf.namelist()[0]))
        with open(CORP_CODE_CACHE, "w", encoding="utf-8") as f:
            json.dump(codes, f, ensure_ascii=False)
    if stock_code not in codes:
        raise CollectorError(f"종목코드 {stock_code} 에 해당하는 상장사를 찾지 못했습니다.")
    return codes[stock_code]


def build_report_query(api_key: str, corp_code: str, year: int, today: dt.date) -> str:
    """사업보고서(A001)는 다음 해 3월 전후에 제출되므로 year+1 년도 안에서 찾는다."""
    end = min(dt.date(year + 1, 12, 31), today)
    params = {
        "crtfc_key": api_key,
        "corp_code": corp_code,
        "bgn_de": f"{year + 1}0101",
        "end_de": end.strftime("%Y%m%d"),
        "pblntf_ty": "A",
        "pblntf_detail_ty": "A001",
        "last_reprt_at": "Y",  # 정정이 있으면 최종본만
        "page_count": "100",
    }
    return f"{LIST_URL}?{urllib.parse.urlencode(params)}"


def pick_annual_report(payload: dict, year: int) -> dict | None:
    rows = [r for r in payload.get("list", []) if "사업보고서" in r.get("report_nm", "") and f"({year}.12)" in r.get("report_nm", "")]
    rows.sort(key=lambda r: r.get("rcept_dt", ""), reverse=True)
    return rows[0] if rows else None


def main_xml_name(names: list[str], rcept_no: str) -> str:
    """document.xml zip 안에서 본문 파일을 고른다 (첨부 감사보고서 등은 {rcept_no}_00760.xml 형태)."""
    exact = f"{rcept_no}.xml"
    if exact in names:
        return exact
    xmls = [n for n in names if n.lower().endswith(".xml") and "_" not in n.rsplit("/", 1)[-1]]
    if not xmls:
        raise CollectorError(f"원문 zip 에서 본문 XML 을 찾지 못했습니다: {names}")
    return xmls[0]


# ---------------------------------------------------------------- 정기보고서 주요정보 API
# 기획서 2장: 직원 현황(인원, 평균 근속연수, 1인 평균 급여)·배당 등 → 기업별 문장형 문서로 변환
KEYINFO_APIS = {
    # key: (API 이름, 섹션 이름)
    "emp": ("empSttus", "직원 현황"),
    "dividend": ("alotMatter", "배당에 관한 사항"),
}
REPRT_CODE_ANNUAL = "11011"  # 사업보고서
_EMPTY = {"", "-", None}


def _v(row: dict, key: str) -> str | None:
    val = row.get(key)
    return None if val in _EMPTY else str(val).strip()


def render_emp(rows: list[dict]) -> list[str]:
    lines = []
    for r in rows:
        parts = [
            ("정규직", _v(r, "rgllbr_co"), "명"),
            ("기간제", _v(r, "cnttk_co"), "명"),
            ("합계", _v(r, "sm"), "명"),
            ("평균 근속연수", _v(r, "avrg_cnwk_sdytrn"), ""),
            ("연간 급여 총액", _v(r, "fyer_salary_totamt"), ""),
            ("1인 평균 급여액", _v(r, "jan_salary_am"), ""),
        ]
        who = " ".join(x for x in (_v(r, "fo_bbm"), _v(r, "sexdstn")) if x) or "전체"
        body = ", ".join(f"{k} {v}{u}" for k, v, u in parts if v)
        if body:
            lines.append(f"{who}: {body}" + (f" (비고: {_v(r, 'rm')})" if _v(r, "rm") else ""))
    return lines


def render_dividend(rows: list[dict]) -> list[str]:
    lines = []
    for r in rows:
        name = _v(r, "se")
        if not name:
            continue
        kind = f"({_v(r, 'stock_knd')})" if _v(r, "stock_knd") else ""
        vals = [("당기", _v(r, "thstrm")), ("전기", _v(r, "frmtrm")), ("전전기", _v(r, "lwfr"))]
        body = ", ".join(f"{k} {v}" for k, v in vals if v)
        if body:
            lines.append(f"{name}{kind}: {body}")
    return lines


def keyinfo_chunks(api_key: str, corp_code: str, year: int, doc_label: str) -> list[dict]:
    """주요정보 API 응답을 chunk 로 바꾼다. 데이터가 없거나 오류면 해당 항목만 건너뛴다(본문 수집은 계속)."""
    chunks = []
    for kind, (api, section_name) in KEYINFO_APIS.items():
        params = {"crtfc_key": api_key, "corp_code": corp_code, "bsns_year": str(year), "reprt_code": REPRT_CODE_ANNUAL}
        try:
            data = json.loads(_http_get(f"https://opendart.fss.or.kr/api/{api}.json?{urllib.parse.urlencode(params)}", timeout=30))
        except Exception as err:  # noqa: BLE001 - 주요정보는 보조 데이터
            print(json.dumps({"warn": "keyinfo_failed", "api": api, "error": type(err).__name__}))
            continue
        if data.get("status") != "000":
            print(json.dumps({"warn": "keyinfo_status", "api": api, "status": data.get("status")}, ensure_ascii=False))
            continue
        rows = data.get("list", [])
        lines = render_emp(rows) if kind == "emp" else render_dividend(rows)
        if not lines:
            continue
        stlm = next((r.get("stlm_dt") for r in rows if r.get("stlm_dt")), None)
        section = f"정기보고서 주요정보 > {section_name}"
        head = f"[{doc_label}] {section}"
        note = (f"결산기준일 {stlm}. " if stlm else "") + "OpenDART 정기보고서 주요정보 API 값을 문장으로 옮긴 것으로, 금액은 API 원문 값 그대로다."
        chunks.append({"type": "keyinfo", "section": section, "text": "\n".join([head, *lines, note]), "keyinfo": kind})
    return chunks


# ---------------------------------------------------------------- S3 저장 (기획서 B 단계)
def chunk_key(prefix: str, i: int, chunk: dict) -> str:
    """chunk 1개 = 파일 1개 (KB chunking NONE). 이 S3 경로가 평가의 정답 근거 ID 가 된다."""
    if chunk["type"] == "keyinfo":
        return f"{prefix}keyinfo-{chunk['keyinfo']}.txt"
    return f"{prefix}{i:04d}-{chunk['type']}.txt"


def kb_metadata(meta: dict, chunk: dict) -> dict:
    """Knowledge Bases 메타데이터 파일 내용. filterable: 고유번호·사업연도·보고서 종류·섹션·문서 유형,
    non-filterable(벡터 인덱스에서 지정): source_url, rcept_no."""
    return {
        "metadataAttributes": {
            "corp_code": meta["corp_code"],
            "year": meta["year"],
            "report_type": meta["report_type"],
            "section": chunk["section"][:200],
            "doc_type": chunk["type"],
            "source_url": meta["url"],
            "rcept_no": meta["rcept_no"],
        }
    }


def _list_keys(s3, bucket: str, prefix: str) -> list[str]:
    keys, token = [], None
    while True:
        kw = {"Bucket": bucket, "Prefix": prefix, **({"ContinuationToken": token} if token else {})}
        out = s3.list_objects_v2(**kw)
        keys += [o["Key"] for o in out.get("Contents", [])]
        if not out.get("IsTruncated"):
            return keys
        token = out["NextContinuationToken"]


def replace_prefix(s3, bucket: str, prefix: str, objects: dict[str, tuple[bytes, str]]) -> int:
    """prefix 아래를 objects 로 교체한다: 새 객체를 쓰고, 새 목록에 없는 예전 객체는 지운다 (정정공시 처리).
    반환: 지운 객체 수."""
    from concurrent.futures import ThreadPoolExecutor

    old = set(_list_keys(s3, bucket, prefix))

    def put(item):
        key, (body, ctype) = item
        s3.put_object(Bucket=bucket, Key=key, Body=body, ContentType=ctype)

    with ThreadPoolExecutor(max_workers=16) as pool:
        list(pool.map(put, objects.items()))
    stale = sorted(old - set(objects))
    for i in range(0, len(stale), 1000):
        s3.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": k} for k in stale[i:i + 1000]], "Quiet": True})
    return len(stale)


def ingest(event: dict, api_key: str) -> dict:
    stock_code = str(event["stock_code"]).zfill(6)
    year = int(event.get("year", 2025))
    report_type = "A001"  # 사업보고서 (반기보고서 A002 는 4주차)
    now = dt.datetime.now(KST)
    bucket = os.environ["DOCUMENT_BUCKET"]
    _, s3, _ = _clients()

    corp = resolve_corp(api_key, stock_code)
    corp_code = corp["corp_code"]

    payload = json.loads(_http_get(build_report_query(api_key, corp_code, year, now.date())).decode("utf-8"))
    if payload.get("status") not in ("000", "013"):
        raise CollectorError(f"OpenDART 응답 오류: status={payload.get('status')}, message={payload.get('message')}")
    report = pick_annual_report(payload, year)
    if report is None:
        raise CollectorError(f"{corp['corp_name']} {year} 사업보고서를 찾지 못했습니다.")
    rcept_no = report["rcept_no"]

    raw = _http_get(f"{DOCUMENT_URL}?{urllib.parse.urlencode({'crtfc_key': api_key, 'rcept_no': rcept_no})}", timeout=120)
    _raise_if_dart_error(raw, "document.xml")

    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        name = main_xml_name(zf.namelist(), rcept_no)
        xml_text = decode_xml(zf.read(name))

    report_nm = report["report_nm"].strip()
    corp_name = report.get("corp_name") or corp["corp_name"]
    doc_label = f"{corp_name} {report_nm}"
    chunks = build_chunks(parse_blocks(xml_text), doc_label)
    if not chunks:
        raise CollectorError(f"{report_nm} 원문에서 섹션을 찾지 못했습니다 (파일 {name}).")
    chunks += keyinfo_chunks(api_key, corp_code, year, doc_label)

    meta = {
        "corp_code": corp_code,
        "corp_name": corp_name,
        "stock_code": stock_code,
        "report_nm": report_nm,
        "report_type": report_type,
        "rcept_no": rcept_no,
        "rcept_dt": report["rcept_dt"],
        "year": year,
        "url": DART_VIEW_URL.format(rcept_no),
    }

    # 기획서 경로 규칙: raw/·parsed/{고유번호}/{사업연도}/{보고서종류}/
    # 정정공시로 다시 수집하면 같은 경로를 통째로 교체한다 (남은 예전 파일은 삭제).
    raw_prefix = f"raw/{corp_code}/{year}/{report_type}/"
    parsed_prefix = f"parsed/{corp_code}/{year}/{report_type}/"
    raw_key = f"{raw_prefix}{rcept_no}.zip"
    raw_deleted = replace_prefix(s3, bucket, raw_prefix, {raw_key: (raw, "application/zip")})

    files: dict[str, tuple[bytes, str]] = {}
    index_lines = []
    for i, c in enumerate(chunks):
        key = chunk_key(parsed_prefix, i, c)
        files[key] = (c["text"].encode("utf-8"), "text/plain; charset=utf-8")
        files[f"{key}.metadata.json"] = (json.dumps(kb_metadata(meta, c), ensure_ascii=False).encode("utf-8"), "application/json")
        record = {"id": key, **meta, "type": c["type"], "section": c["section"], "text": c["text"]}
        index_lines.append(json.dumps(record, ensure_ascii=False))
    parsed_deleted = replace_prefix(s3, bucket, parsed_prefix, files)

    # 검색 색인용 묶음 파일 (Bedrock 제한 동안 질의응답 Lambda 의 BM25 가 읽는다. KB 로 바꾸면 필요 없음)
    index_key = f"index/{corp_code}/{year}-{report_type}.jsonl"
    s3.put_object(Bucket=bucket, Key=index_key, Body=("\n".join(index_lines) + "\n").encode("utf-8"),
                  ContentType="application/x-ndjson; charset=utf-8")

    # F4(최근 이슈)용: 최근 365일 공시 목록도 공시 목록 테이블에 채운다.
    recent = collect_list(api_key, corp_code, 365, now)

    result = {
        "ok": True,
        "action": "ingest",
        **meta,
        "source_file": name,
        "chunks": len(chunks),
        "text_chunks": sum(1 for c in chunks if c["type"] == "text"),
        "table_chunks": sum(1 for c in chunks if c["type"] == "table"),
        "keyinfo_chunks": sum(1 for c in chunks if c["type"] == "keyinfo"),
        "sections": len({c["section"] for c in chunks}),
        "raw_key": raw_key,
        "parsed_prefix": parsed_prefix,
        "index_key": index_key,
        "deleted_old_files": raw_deleted + parsed_deleted,
        "recent_disclosures": recent["count"],
    }
    print(json.dumps(result, ensure_ascii=False))
    return result


def handler(event, context):
    event = event or {}
    if event.get("action") == "ingest":
        api_key = get_api_key(os.environ["SECRET_ID"])
        if api_key is None:
            raise CollectorError("OpenDART 인증키가 설정되지 않았습니다. scripts/set_opendart_key.sh 를 실행하세요.")
        return ingest(event, api_key)
    corp_code = str(event.get("corp_code") or os.environ["DEFAULT_CORP_CODE"])
    days = int(event.get("days", 30))
    api_key = get_api_key(os.environ["SECRET_ID"])
    if api_key is None:
        raise CollectorError("OpenDART 인증키가 설정되지 않았습니다. scripts/set_opendart_key.sh 를 실행하세요.")
    result = collect_list(api_key, corp_code, days, dt.datetime.now(KST))
    print(json.dumps(result, ensure_ascii=False))
    return result


def collect_list(api_key: str, corp_code: str, days: int, now: dt.datetime) -> dict:
    """list.json → S3 raw/_list/ 원본 저장 → 공시 목록 테이블 기록."""
    payload, page = {"list": []}, 1
    while True:  # 한 페이지 최대 100건 → total_page 까지 (최대 MAX_LIST_PAGES)
        url = build_list_url(api_key, corp_code, days, now.date(), page)
        data = json.loads(_http_get(url, timeout=15).decode("utf-8"))
        status = data.get("status")
        if status not in ("000", "013"):  # 000 정상, 013 조회된 데이터 없음
            raise CollectorError(f"OpenDART 응답 오류: status={status}, message={data.get('message')}")
        payload = {**data, "list": payload["list"] + data.get("list", [])}
        if page >= int(data.get("total_page") or 1) or page >= MAX_LIST_PAGES:
            break
        page += 1

    _, s3, ddb = _clients()
    s3_key = f"raw/_list/{corp_code}/{now.strftime('%Y%m%dT%H%M%S')}.json"
    s3.put_object(
        Bucket=os.environ["DOCUMENT_BUCKET"],
        Key=s3_key,
        Body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        ContentType="application/json; charset=utf-8",
    )

    items = build_items(payload, now.isoformat())
    table = ddb.Table(os.environ["DISCLOSURE_TABLE"])
    with table.batch_writer(overwrite_by_pkeys=["corp_code", "rcept_key"]) as batch:
        for item in items:
            batch.put_item(Item=item)

    return {
        "ok": True,
        "status": status,
        "corp_code": corp_code,
        "days": days,
        "count": len(items),
        "corrections": sum(1 for i in items if i["is_correction"]),
        "s3_key": s3_key,
        "latest": items[0]["report_nm"] if items else None,
    }
