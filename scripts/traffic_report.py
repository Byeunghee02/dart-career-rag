"""traffic.sh 결과(jsonl) 요약: 상태 코드, 유형별 응답 시간·근거 부족·기대 동작 일치, 답변 검토용 Markdown.
  python3 scripts/traffic_report.py .cache/traffic/20261205-140000.jsonl
"""
import collections
import json
import sys


def pct(values, p):
    if not values:
        return None
    v = sorted(values)
    k = max(0, min(len(v) - 1, int(round(p / 100 * len(v) + 0.5)) - 1))
    return v[k]


def main(path):
    rows = [json.loads(line) for line in open(path, encoding="utf-8") if line.strip()]
    print("## 상태 코드 (종류별)")
    by_kind = collections.defaultdict(collections.Counter)
    for r in rows:
        by_kind[r["kind"]][r["status"]] += 1
    for kind, c in by_kind.items():
        print("- {}: {}".format(kind, dict(c)))

    qs = [r for r in rows if r["kind"] == "question"]
    print("\n## 유형별 결과 (질문 세트)")
    print("| 유형 | 질문 | 기대 일치 | 근거 부족 | 생성 | 서버 응답 p50/p95 (ms) | 왕복 p95 (ms) |")
    print("|---|---|---|---|---|---|---|")
    for t in sorted({r["type"] for r in qs}):
        g = [r for r in qs if r["type"] == t]
        ok = [r for r in g if r["status"] == 200]
        srv = [r["body"].get("latencyMs") for r in ok if r["body"].get("latencyMs") is not None]
        match = sum(1 for r in ok if _match(r))
        print("| {} | {} | {} | {} | {} | {}/{} | {} |".format(
            t, len(g), match, sum(1 for r in ok if r["body"].get("noEvidence")),
            sum(1 for r in ok if r["body"].get("mode") == "generation"),
            pct(srv, 50), pct(srv, 95), pct([r["ms"] for r in g], 95)))

    print("\n## 답변 검토용")
    for r in qs:
        b = r["body"]
        print("\n### {} [{}] {}".format(r["id"], r["type"], r["question"]))
        print("- 상태 {} · mode {} · intent {} · 근거 부족 {} · 서버 {}ms · 왕복 {}ms · 기대 {} → {}".format(
            r["status"], b.get("mode"), b.get("intent"), b.get("noEvidence"), b.get("latencyMs"), r["ms"],
            r["expect"], "일치" if _match(r) else "불일치"))
        print("\n" + (b.get("answer") or b.get("error") or "").strip() + "\n")
        for s in (b.get("sources") or [])[:8]:
            print("- [{}] {} / {} ({})".format(s.get("n"), s.get("corp_name"), s.get("section"), s.get("type")))


def _match(r):
    b = r["body"]
    if r["status"] != 200:
        return False
    if r["expect"] == "no_evidence":
        return bool(b.get("noEvidence"))
    if r["expect"] == "recent":
        return b.get("mode") == "disclosure-list" and not b.get("noEvidence")
    return not b.get("noEvidence")


if __name__ == "__main__":
    main(sys.argv[1])
