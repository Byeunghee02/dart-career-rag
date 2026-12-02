import datetime as dt
import pathlib
import sys
import unittest
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src" / "collector"))
import app  # noqa: E402
from dart_parser import TABLE_MAX_CHARS, TABLE_MAX_ROWS, build_chunks, decode_xml, parse_blocks  # noqa: E402

FIXTURE = (pathlib.Path(__file__).parent / "fixtures" / "sample_report.xml").read_text(encoding="utf-8")
LABEL = "테스트전자 사업보고서 (2025.12)"


class ParseBlocksTest(unittest.TestCase):
    def setUp(self):
        self.blocks = parse_blocks(FIXTURE)

    def test_cover_is_skipped(self):
        self.assertFalse(any("표지" in b.text for b in self.blocks))

    def test_section_paths(self):
        paths = {b.path for b in self.blocks}
        self.assertIn(("I. 회사의 개요", "1. 회사의 개요"), paths)
        self.assertIn(("IX. 임원 및 직원 등에 관한 사항", "2. 직원 등 현황"), paths)

    def test_library_wrapped_sections_are_kept(self):
        # 실제 DART 사업보고서는 「II. 사업의 내용」 하위 섹션과 연결재무제표를 <LIBRARY> 로 감싼다.
        # 예전에는 LIBRARY 안의 글자를 모두 버려 사업의 내용이 통째로 빠졌다 (3주차 디버깅).
        xml = (
            '<DOCUMENT><BODY><SECTION-1><TITLE ATOC="Y">II. 사업의 내용</TITLE>'
            '<LIBRARY><SECTION-2><TITLE ATOC="Y">1. 사업의 개요</TITLE>'
            '<P>검색 포털 기반의 광고·커머스 사업을 영위합니다.</P></SECTION-2></LIBRARY>'
            '</SECTION-1></BODY></DOCUMENT>'
        )
        blocks = parse_blocks(xml)
        self.assertEqual([(b.path, b.text) for b in blocks],
                         [(("II. 사업의 내용", "1. 사업의 개요"), "검색 포털 기반의 광고·커머스 사업을 영위합니다.")])

    def test_financial_statement_notes_are_skipped(self):
        # 재무제표 본표는 남기고, 주석(하위 TITLE 이 SECTION 없이 이어짐)은 다음 섹션까지 버린다.
        xml = (
            '<DOCUMENT><BODY><SECTION-1><TITLE>III. 재무에 관한 사항</TITLE>'
            '<LIBRARY><SECTION-2><TITLE>2. 연결재무제표</TITLE><P>매출액 10조원</P></SECTION-2>'
            '<SECTION-2><TITLE>3. 연결재무제표 주석</TITLE><TITLE>12. 리스 (연결)</TITLE>'
            '<P>사용권자산 내역</P></SECTION-2></LIBRARY>'
            '<SECTION-2><TITLE>6. 배당에 관한 사항</TITLE><P>주당 배당금 1,000원</P></SECTION-2>'
            '</SECTION-1></BODY></DOCUMENT>'
        )
        texts = [(b.path[-1], b.text) for b in parse_blocks(xml)]
        self.assertEqual(texts, [("2. 연결재무제표", "매출액 10조원"), ("6. 배당에 관한 사항", "주당 배당금 1,000원")])

    def test_unescaped_ampersand_is_tolerated(self):
        texts = " ".join(b.text for b in self.blocks if b.kind == "text")
        self.assertIn("연구개발 & 인재 채용", texts)
        self.assertIn("생산 & 판매", texts)

    def test_thead_header_and_body(self):
        table = next(b for b in self.blocks if b.kind == "table" and "사업의 개요" in b.path[-1])
        self.assertEqual(table.header, [["부문", "주요 제품", "매출액"]])
        self.assertEqual(table.rows[1], ["DS", "메모리 반도체", "2,000"])

    def test_first_row_becomes_header_without_thead(self):
        table = next(b for b in self.blocks if b.kind == "table" and "직원" in b.path[-1])
        self.assertEqual(table.header[0][0], "사업부문")
        self.assertEqual(len(table.rows), 3)


class BuildChunksTest(unittest.TestCase):
    def setUp(self):
        self.chunks = build_chunks(parse_blocks(FIXTURE), LABEL)

    def test_every_chunk_has_label_and_section(self):
        for c in self.chunks:
            self.assertTrue(c["text"].startswith(f"[{LABEL}] {c['section']}\n"))

    def test_table_has_unit_caption(self):
        table = next(c for c in self.chunks if c["type"] == "table" and "사업의 개요" in c["section"])
        self.assertIn("(단위 : 억원)\n부문 | 주요 제품 | 매출액", table["text"])

    def test_table_split_every_20_rows_with_header(self):
        rows = "".join(f"<TR><TE>항목{i}</TE><TE>{i}</TE></TR>" for i in range(45))
        xml = (
            "<BODY><SECTION-1><TITLE>IX. 직원</TITLE>"
            "<TABLE><THEAD><TR><TH>구분</TH><TH>값</TH></TR></THEAD><TBODY>" + rows + "</TBODY></TABLE>"
            "</SECTION-1></BODY>"
        )
        chunks = build_chunks(parse_blocks(xml), LABEL)
        self.assertEqual(len(chunks), 3)  # 20 + 20 + 5
        for c in chunks:
            self.assertIn("\n구분 | 값\n", c["text"])
            body_rows = c["text"].split("구분 | 값\n", 1)[1].splitlines()
            self.assertLessEqual(len(body_rows), TABLE_MAX_ROWS)

    def test_long_table_repeats_header(self):
        rows = "".join(f"<TR><TE>항목{i}</TE><TE>{'가' * 300}</TE></TR>" for i in range(40))
        xml = (
            "<BODY><SECTION-1><TITLE>III. 재무에 관한 사항</TITLE>"
            "<TABLE><THEAD><TR><TH>구분</TH><TH>내용</TH></TR></THEAD><TBODY>" + rows + "</TBODY></TABLE>"
            "</SECTION-1></BODY>"
        )
        chunks = build_chunks(parse_blocks(xml), LABEL)
        self.assertGreater(len(chunks), 1)
        for c in chunks:
            self.assertIn("\n구분 | 내용\n", c["text"])
            self.assertLessEqual(len(c["text"]), TABLE_MAX_CHARS + 400)
        joined = "".join(c["text"] for c in chunks)
        self.assertIn("항목0 |", joined)
        self.assertIn("항목39 |", joined)

    def test_long_text_is_split(self):
        para = "이것은 긴 문장입니다. " * 200
        xml = f"<BODY><SECTION-1><TITLE>II. 사업의 내용</TITLE><P>{para}</P></SECTION-1></BODY>"
        chunks = build_chunks(parse_blocks(xml), LABEL)
        self.assertGreater(len(chunks), 2)


class DecodeTest(unittest.TestCase):
    def test_euc_kr(self):
        raw = '<?xml version="1.0" encoding="euc-kr"?><P>한글</P>'.encode("cp949")
        self.assertIn("한글", decode_xml(raw))

    def test_utf8(self):
        self.assertIn("한글", decode_xml("<P>한글</P>".encode("utf-8")))


class IngestHelpersTest(unittest.TestCase):
    def test_report_query_targets_next_year_a001(self):
        url = app.build_report_query("K" * 40, "00126380", 2025, dt.date(2026, 12, 1))
        q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        self.assertEqual(q["bgn_de"], ["20260101"])
        self.assertEqual(q["end_de"], ["20261201"])
        self.assertEqual(q["pblntf_detail_ty"], ["A001"])
        self.assertEqual(q["last_reprt_at"], ["Y"])

    def test_pick_annual_report_prefers_latest_matching_year(self):
        payload = {"list": [
            {"report_nm": "사업보고서 (2025.12)", "rcept_no": "1", "rcept_dt": "20260310"},
            {"report_nm": "[기재정정]사업보고서 (2025.12)", "rcept_no": "2", "rcept_dt": "20260402"},
            {"report_nm": "사업보고서 (2024.12)", "rcept_no": "3", "rcept_dt": "20260101"},
        ]}
        self.assertEqual(app.pick_annual_report(payload, 2025)["rcept_no"], "2")
        self.assertIsNone(app.pick_annual_report(payload, 2023))

    def test_main_xml_name_skips_attachments(self):
        names = ["20260310000001_00760.xml", "20260310000001.xml"]
        self.assertEqual(app.main_xml_name(names, "20260310000001"), "20260310000001.xml")
        self.assertEqual(app.main_xml_name(["x_00760.xml", "body.xml"], "999"), "body.xml")

    def test_dart_error_response_raises(self):
        with self.assertRaises(app.CollectorError):
            app._raise_if_dart_error(b'{"status":"020","message":"limit"}', "document.xml")
        app._raise_if_dart_error(b"PK\x03\x04...", "document.xml")

    def test_parse_corp_codes_keeps_listed_only(self):
        xml = (
            "<result><list><corp_code>00126380</corp_code><corp_name>삼성전자</corp_name>"
            "<stock_code>005930</stock_code></list>"
            "<list><corp_code>99999999</corp_code><corp_name>비상장</corp_name><stock_code> </stock_code></list></result>"
        ).encode("utf-8")
        codes = app.parse_corp_codes(xml)
        self.assertEqual(codes, {"005930": {"corp_code": "00126380", "corp_name": "삼성전자"}})


if __name__ == "__main__":
    unittest.main()


class CollectListPagingTest(unittest.TestCase):
    def test_reads_all_pages(self):
        import json as _json
        pages = {
            "1": {"status": "000", "total_page": 2, "list": [
                {"corp_code": "1", "report_nm": "A", "rcept_no": "11", "rcept_dt": "20261101"}]},
            "2": {"status": "000", "total_page": 2, "list": [
                {"corp_code": "1", "report_nm": "B", "rcept_no": "12", "rcept_dt": "20261001"}]},
        }
        calls = []

        def fake_get(url, timeout=60):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            calls.append(q["page_no"][0])
            return _json.dumps(pages[q["page_no"][0]]).encode()

        written = []

        class Batch:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def put_item(self, Item):
                written.append(Item)

        class Table:
            def batch_writer(self, **kw):
                return Batch()

        class DDB:
            def Table(self, name):
                return Table()

        class S3:
            def put_object(self, **kw):
                pass

        import os
        os.environ.update(DOCUMENT_BUCKET="b", DISCLOSURE_TABLE="t")
        orig_get, orig_clients = app._http_get, app._clients
        app._http_get, app._clients = fake_get, lambda: (None, S3(), DDB())
        try:
            out = app.collect_list("K" * 40, "1", 365, dt.datetime(2026, 12, 1, tzinfo=app.KST))
        finally:
            app._http_get, app._clients = orig_get, orig_clients
        self.assertEqual(calls, ["1", "2"])
        self.assertEqual(out["count"], 2)
        self.assertEqual([w["report_nm"] for w in written], ["A", "B"])


class FakeS3:
    def __init__(self, keys=()):
        self.objects = {k: b"old" for k in keys}
        self.deleted = []

    def put_object(self, Bucket, Key, Body, ContentType=None):
        self.objects[Key] = Body

    def list_objects_v2(self, Bucket, Prefix, ContinuationToken=None):
        return {"Contents": [{"Key": k} for k in sorted(self.objects) if k.startswith(Prefix)], "IsTruncated": False}

    def delete_objects(self, Bucket, Delete):
        for o in Delete["Objects"]:
            self.deleted.append(o["Key"])
            self.objects.pop(o["Key"], None)


class StorageLayoutTest(unittest.TestCase):
    META = {"corp_code": "00126380", "year": 2025, "report_type": "A001", "rcept_no": "20260310000001",
            "url": "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20260310000001"}

    def test_chunk_key_one_file_per_chunk(self):
        p = "parsed/00126380/2025/A001/"
        self.assertEqual(app.chunk_key(p, 7, {"type": "table"}), p + "0007-table.txt")
        self.assertEqual(app.chunk_key(p, 0, {"type": "keyinfo", "keyinfo": "emp"}), p + "keyinfo-emp.txt")

    def test_kb_metadata_keys_match_vector_index(self):
        md = app.kb_metadata(self.META, {"type": "text", "section": "II. 사업의 내용"})["metadataAttributes"]
        # filterable: 고유번호·사업연도·보고서 종류·섹션·문서 유형 / non-filterable: source_url, rcept_no (template.yaml)
        self.assertEqual(set(md), {"corp_code", "year", "report_type", "section", "doc_type", "source_url", "rcept_no"})
        self.assertEqual(md["doc_type"], "text")

    def test_replace_prefix_deletes_stale_files_only_under_prefix(self):
        s3 = FakeS3(["parsed/1/2025/A001/0000-text.txt", "parsed/1/2025/A001/0009-text.txt", "parsed/2/2025/A001/0000-text.txt"])
        n = app.replace_prefix(s3, "b", "parsed/1/2025/A001/", {"parsed/1/2025/A001/0000-text.txt": (b"new", "text/plain")})
        self.assertEqual(n, 1)
        self.assertEqual(s3.deleted, ["parsed/1/2025/A001/0009-text.txt"])
        self.assertEqual(s3.objects["parsed/1/2025/A001/0000-text.txt"], b"new")
        self.assertIn("parsed/2/2025/A001/0000-text.txt", s3.objects)


class KeyInfoTest(unittest.TestCase):
    def test_render_emp(self):
        rows = [{"fo_bbm": "DX", "sexdstn": "남", "rgllbr_co": "40,000", "cnttk_co": "-", "sm": "40,500",
                 "avrg_cnwk_sdytrn": "15.1", "jan_salary_am": "130,000,000", "rm": "-"}]
        line = app.render_emp(rows)[0]
        self.assertTrue(line.startswith("DX 남: 정규직 40,000명, 합계 40,500명, 평균 근속연수 15.1"))
        self.assertIn("1인 평균 급여액 130,000,000", line)
        self.assertNotIn("기간제", line)

    def test_render_dividend(self):
        rows = [{"se": "주당 현금배당금(원)", "stock_knd": "보통주", "thstrm": "1,446", "frmtrm": "1,444", "lwfr": "-"}]
        self.assertEqual(app.render_dividend(rows), ["주당 현금배당금(원)(보통주): 당기 1,446, 전기 1,444"])

    def test_keyinfo_chunks_skip_missing_data(self):
        import json as _json

        def fake_get(url, timeout=60):
            if "empSttus" in url:
                return _json.dumps({"status": "000", "list": [
                    {"fo_bbm": "전체", "sm": "100", "avrg_cnwk_sdytrn": "5.0", "stlm_dt": "2025-12-31"}]}).encode()
            return _json.dumps({"status": "013", "message": "조회된 데이타가 없습니다."}).encode()

        orig = app._http_get
        app._http_get = fake_get
        try:
            chunks = app.keyinfo_chunks("K" * 40, "1", 2025, "테스트 사업보고서 (2025.12)")
        finally:
            app._http_get = orig
        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["section"], "정기보고서 주요정보 > 직원 현황")
        lines = chunks[0]["text"].splitlines()
        self.assertEqual(lines[0], "[테스트 사업보고서 (2025.12)] 정기보고서 주요정보 > 직원 현황")
        self.assertTrue(lines[1].startswith("전체: 합계 100명"))
        self.assertTrue(lines[-1].startswith("결산기준일 2025-12-31."))
