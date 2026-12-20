"""Evaluate POST /reports/parse extraction against eval/messages.jsonl."""

from __future__ import annotations

import json
import statistics
import sys
import time
from pathlib import Path

from api.common import load_static_json
from api.parse import ParseRequest, parse_report_message

EVAL_FILE = Path(__file__).resolve().parents[1] / "eval" / "messages.jsonl"


def main() -> int:
    hotspots = load_static_json("hotspots.json")
    rows = [
        json.loads(line)
        for line in EVAL_FILE.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    headcount_ok = 0
    urgency_ok = 0
    hotspot_ok = 0
    clarify_count = 0
    fallback_count = 0
    latencies_ms: list[float] = []

    for row in rows:
        expected = row["expected"]
        t0 = time.perf_counter()
        card = parse_report_message(
            ParseRequest(message=row["message"]), hotspots, plan_version=0
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        if card["status"] == "fallback":
            fallback_count += 1
            if card.get("report", {}).get("clarifying_question"):
                clarify_count += 1
        elif card["status"] == "needs_clarification":
            clarify_count += 1

        rep = card.get("report", {})
        pred_hc = None if rep.get("headcount_unconfirmed") else rep.get("headcount")
        if pred_hc == expected["headcount"]:
            headcount_ok += 1
        if rep.get("urgency") == expected["urgency"]:
            urgency_ok += 1
        if rep.get("hotspot_id") == expected["hotspot_id"]:
            hotspot_ok += 1

    total = len(rows)
    med_ms = statistics.median(latencies_ms) if latencies_ms else 0.0
    mode = "deterministic fallback" if fallback_count == total else "mixed (Bedrock + fallback)"
    print(f"Eval mode: {mode} (honest offline/Free-Plan run)")
    print("| Metric | Result |")
    print("|---|---|")
    print(f"| Total messages | {total} |")
    print(f"| Headcount exact match | {headcount_ok}/{total} ({headcount_ok / total:.1%}) |")
    print(f"| Urgency exact match | {urgency_ok}/{total} ({urgency_ok / total:.1%}) |")
    print(f"| Hotspot exact match (incl. null) | {hotspot_ok}/{total} ({hotspot_ok / total:.1%}) |")
    print(f"| Clarifying-question rate | {clarify_count}/{total} ({clarify_count / total:.1%}) |")
    print(f"| Fallback count | {fallback_count}/{total} |")
    print(f"| Median latency (ms) | {med_ms:.1f} |")
    return 0


if __name__ == "__main__":
    sys.exit(main())
