"""OpenDART 공시 목록 수집 Lambda (2주차: 연결·권한 확인용).

동작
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
import json
import os
import urllib.parse
import urllib.request

LIST_URL = "https://opendart.fss.or.kr/api/list.json"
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


def build_list_url(api_key: str, corp_code: str, days: int, today: dt.date) -> str:
    params = {
        "crtfc_key": api_key,
        "corp_code": corp_code,
        "bgn_de": (today - dt.timedelta(days=days)).strftime("%Y%m%d"),
        "end_de": today.strftime("%Y%m%d"),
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


def handler(event, context):
    event = event or {}
    corp_code = str(event.get("corp_code") or os.environ["DEFAULT_CORP_CODE"])
    days = int(event.get("days", 30))
    now = dt.datetime.now(KST)

    api_key = get_api_key(os.environ["SECRET_ID"])
    if api_key is None:
        raise CollectorError("OpenDART 인증키가 설정되지 않았습니다. scripts/set_opendart_key.sh 를 실행하세요.")

    url = build_list_url(api_key, corp_code, days, now.date())
    with urllib.request.urlopen(url, timeout=15) as resp:  # noqa: S310 (고정된 https 주소)
        payload = json.loads(resp.read().decode("utf-8"))

    status = payload.get("status")
    if status not in ("000", "013"):  # 000 정상, 013 조회된 데이터 없음
        raise CollectorError(f"OpenDART 응답 오류: status={status}, message={payload.get('message')}")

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

    result = {
        "ok": True,
        "status": status,
        "corp_code": corp_code,
        "days": days,
        "count": len(items),
        "corrections": sum(1 for i in items if i["is_correction"]),
        "s3_key": s3_key,
        "latest": items[0]["report_nm"] if items else None,
    }
    print(json.dumps({k: v for k, v in result.items()}, ensure_ascii=False))
    return result
