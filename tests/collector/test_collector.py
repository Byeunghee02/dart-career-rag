import datetime as dt
import pathlib
import sys
import unittest
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "src" / "collector"))
import app  # noqa: E402

SAMPLE = {
    "status": "000",
    "message": "정상",
    "list": [
        {"corp_code": "00126380", "corp_name": "삼성전자", "report_nm": "[기재정정]사업보고서 (2025.12)",
         "rcept_no": "20260320000123", "rcept_dt": "20260320", "flr_nm": "삼성전자", "rm": "정"},
        {"corp_code": "00126380", "corp_name": "삼성전자", "report_nm": "분기보고서 (2026.09)",
         "rcept_no": "20261114000456", "rcept_dt": "20261114", "flr_nm": "삼성전자", "rm": ""},
        {"corp_code": "00126380", "corp_name": "삼성전자", "report_nm": "잘못된 행", "rcept_no": "", "rcept_dt": ""},
    ],
}


class BuildItemsTest(unittest.TestCase):
    def test_converts_rows_and_skips_invalid(self):
        items = app.build_items(SAMPLE, "2026-11-22T10:00:00+09:00")
        self.assertEqual(len(items), 2)
        first = items[0]
        self.assertEqual(first["rcept_key"], "20260320#20260320000123")
        self.assertTrue(first["is_correction"])
        self.assertEqual(first["url"], "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20260320000123")
        self.assertFalse(items[1]["is_correction"])

    def test_empty_list(self):
        self.assertEqual(app.build_items({"status": "013"}, "x"), [])


class BuildUrlTest(unittest.TestCase):
    def test_date_range(self):
        url = app.build_list_url("K" * 40, "00126380", 30, dt.date(2026, 11, 22))
        q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        self.assertEqual(q["bgn_de"], ["20261023"])
        self.assertEqual(q["end_de"], ["20261122"])
        self.assertEqual(q["corp_code"], ["00126380"])


class HandlerFailureTest(unittest.TestCase):
    def test_missing_key_raises_for_alarm(self):
        import os
        from unittest import mock

        with mock.patch.dict(os.environ, {"SECRET_ID": "s", "DEFAULT_CORP_CODE": "00126380"}), \
             mock.patch.object(app, "get_api_key", return_value=None):
            with self.assertRaises(app.CollectorError):
                app.handler({}, None)


if __name__ == "__main__":
    unittest.main()
