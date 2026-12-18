"""Precompute Delhi road-network travel times (seconds) for hotspots and shelters via OSRM."""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

from solver.travel import travel_seconds

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"


def main() -> int:
    hotspots = json.loads((DATA_DIR / "hotspots.json").read_text(encoding="utf-8"))
    shelters = json.loads((DATA_DIR / "shelters.json").read_text(encoding="utf-8"))
    cfg = json.loads((DATA_DIR / "config.json").read_text(encoding="utf-8"))

    locations = [
        {"id": h["id"], "lat": float(h["lat"]), "lng": float(h["lng"])}
        for h in hotspots
    ] + [
        {"id": s["id"], "lat": float(s["lat"]), "lng": float(s["lng"])}
        for s in shelters
    ]

    coords = ";".join(f"{loc['lng']},{loc['lat']}" for loc in locations)
    url = f"https://router.project-osrm.org/table/v1/driving/{coords}?annotations=duration"
    req = urllib.request.Request(url, headers={"User-Agent": "WarmRoute/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    if payload.get("code") != "Ok" or "durations" not in payload:
        raise RuntimeError(f"Unexpected OSRM response: {payload.get('code')}")

    durations = payload["durations"]
    ids = [loc["id"] for loc in locations]
    speed_kmh = float(cfg.get("speedKmh", 25.0))
    detour = float(cfg.get("detourFactor", 1.3))

    matrix: dict[str, dict[str, int]] = {}
    for i, src in enumerate(locations):
        row: dict[str, int] = {}
        for j, dst in enumerate(locations):
            if i == j:
                row[dst["id"]] = 0
                continue
            val = durations[i][j]
            if val is not None and val > 0:
                row[dst["id"]] = max(60, int(round(val)))
            else:
                row[dst["id"]] = travel_seconds(
                    src["lat"], src["lng"], dst["lat"], dst["lng"], speed_kmh, detour
                )
        matrix[src["id"]] = row

    out_path = DATA_DIR / "travel_matrix.json"
    out_path.write_text(
        json.dumps({"source": "osrm_osm_delhi_road", "ids": ids, "seconds": matrix}),
        encoding="utf-8",
    )
    print(f"Wrote {out_path} ({len(ids)}x{len(ids)} locations)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
