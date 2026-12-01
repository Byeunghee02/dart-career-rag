"""/chat 응답 JSON(stdin)을 사람이 읽기 좋게 출력한다."""
import json
import sys

d = json.load(sys.stdin)
keys = ("answer", "noEvidence", "reason", "intent", "companies", "mode", "generationError",
        "retrievalMs", "latencyMs", "usedToday", "dailyLimit", "error")
print(json.dumps({k: d[k] for k in keys if k in d}, ensure_ascii=False, indent=2))
for s in d.get("sources", []):
    print(f"  [{s['n']}] {s['corp_name']} | {s['section']} | {s['type']} | score {s['score']}")
    print("      " + s["snippet"].replace("\n", " / ")[:160])
