"""4주차 테스트 트래픽 (scripts/traffic.sh 가 호출). 표준 라이브러리만 사용 (Python 3.8+).

1) 의도적 오류: 토큰 없음(401), 잘못된 JSON·빈 질문·500자 초과(400), 잘못된/없는 logId 피드백(400/404), 없는 경로
2) docs/eval-questions.tsv 질문을 1초 간격으로 /chat → 기대 동작과 다르면 👎, 맞으면 👍 피드백(자동)
3) 하루 한도 초과(429): 모델을 부르지 않는 범위 밖 질문을 한도까지 반복
4) 스로틀링: GET /health 30건 동시 요청 (스테이지 한도 5 rps / burst 10)
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

API = os.environ["API_URL"].rstrip("/")
TOKEN = os.environ["TOKEN"]
OUT = os.environ["OUT"]
LIMIT_Q = int(os.environ.get("QUESTIONS", "0"))


def call(method, path, body=None, auth=True, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode("utf-8") if body is not None else None)
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if auth:
        req.add_header("Authorization", TOKEN)
    started = time.time()
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            status, text = r.status, r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        status, text = e.code, e.read().decode("utf-8", "replace")
    except Exception as e:  # 연결 실패·timeout
        status, text = 0, str(e)
    ms = int((time.time() - started) * 1000)
    try:
        parsed = json.loads(text)
    except ValueError:
        parsed = {"raw": text[:300]}
    return status, ms, parsed


def record(f, **row):
    row["at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    f.write(json.dumps(row, ensure_ascii=False) + "\n")
    f.flush()
    body = row.get("body") or {}
    summary = body.get("error") or (body.get("answer") or "")[:60].replace("\n", " ")
    print("[{}] {} {} {}ms {}".format(row["kind"], row.get("id", ""), row["status"], row["ms"], summary))


def load_questions(path):
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            if not line.strip() or line.startswith("#"):
                continue
            qid, ftype, expect, question = line.rstrip("\n").split("\t")
            rows.append({"id": qid, "type": ftype, "expect": expect, "question": question})
    return rows[:LIMIT_Q] if LIMIT_Q else rows


def matches(expect, body):
    if expect == "no_evidence":
        return bool(body.get("noEvidence"))
    if expect == "recent":
        return body.get("mode") == "disclosure-list" and not body.get("noEvidence")
    return not body.get("noEvidence")


def main():
    questions = load_questions(sys.argv[1])
    with open(OUT, "w", encoding="utf-8") as f:
        # 1) 의도적 오류
        for kind, method, path, kw in [
            ("err-no-token", "POST", "/chat", {"body": {"question": "삼성전자 직원 수"}, "auth": False}),
            ("err-bad-json", "POST", "/chat", {"raw": b"{"}),
            ("err-empty", "POST", "/chat", {"body": {"question": ""}}),
            ("err-too-long", "POST", "/chat", {"body": {"question": "가" * 501}}),
            ("err-feedback-bad", "POST", "/feedback", {"body": {"logId": "x", "rating": "up"}}),
            ("err-feedback-missing", "POST", "/feedback", {"body": {"logId": "2000-01-01T00:00:00.000Z", "rating": "up"}}),
            ("err-no-route", "GET", "/nope", {"auth": False}),
        ]:
            status, ms, body = call(method, path, **kw)
            record(f, kind=kind, status=status, ms=ms, body=body)

        # 2) 질문 세트
        for q in questions:
            status, ms, body = call("POST", "/chat", {"question": q["question"]})
            record(f, kind="question", status=status, ms=ms, body=body, **q)
            if status == 200 and body.get("logId"):
                rating = "up" if matches(q["expect"], body) else "down"
                fs, fms, fbody = call("POST", "/feedback", {"logId": body["logId"], "rating": rating})
                record(f, kind="feedback", id=q["id"], rating=rating, status=fs, ms=fms, body=fbody)
            time.sleep(1)

        # 3) 하루 한도 초과 (모델을 부르지 않는 질문으로)
        for i in range(80):
            status, ms, body = call("POST", "/chat", {"question": "삼성전자 합격 확률은?"})
            record(f, kind="quota", id="quota-{}".format(i + 1), status=status, ms=ms, body=body)
            if status == 429:
                break
            time.sleep(0.3)

        # 4) 스로틀링: 동시 30건
        with ThreadPoolExecutor(max_workers=30) as pool:
            results = list(pool.map(lambda _: call("GET", "/health", auth=False), range(30)))
        for i, (status, ms, body) in enumerate(results):
            record(f, kind="burst", id="burst-{}".format(i + 1), status=status, ms=ms,
                   body={"status": body.get("status"), "message": body.get("message")})


if __name__ == "__main__":
    main()
