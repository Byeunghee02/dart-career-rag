import datetime as dt
import pathlib
import sys
import unittest
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src" / "collector"))
import app  # noqa: E402
from dart_parser import TABLE_CHUNK_CHARS, build_chunks, decode_xml, parse_blocks  # noqa: E402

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

    def test_long_table_repeats_header(self):
        rows = "".join(f"<TR><TE>항목{i}</TE><TE>{'가' * 100}</TE></TR>" for i in range(40))
        xml = (
            "<BODY><SECTION-1><TITLE>III. 재무에 관한 사항</TITLE>"
            "<TABLE><THEAD><TR><TH>구분</TH><TH>내용</TH></TR></THEAD><TBODY>" + rows + "</TBODY></TABLE>"
            "</SECTION-1></BODY>"
        )
        chunks = build_chunks(parse_blocks(xml), LABEL)
        self.assertGreater(len(chunks), 1)
        for c in chunks:
            self.assertIn("\n구분 | 내용\n", c["text"])
            self.assertLessEqual(len(c["text"]), TABLE_CHUNK_CHARS + 200)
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
