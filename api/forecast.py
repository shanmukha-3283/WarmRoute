"""GET /forecast Lambda handler for Predictive Cold-Wave Hot-Zone Demand AI."""

from __future__ import annotations

import json
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from api.common import (
    ensure_city_initialized,
    from_dynamodb,
    get_table,
    json_response,
    load_city_items,
    load_static_json,
    now_iso,
)

_OPEN_METEO_URL = (
    "https://api.open-meteo.com/v1/forecast?"
    "latitude=28.6139&longitude=77.2090&current=temperature_2m,wind_speed_10m"
    "&daily=temperature_2m_min&timezone=Asia%2FKolkata"
)

_WEATHER_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}

_KIND_PRIOR = {
    "station": 34.0,
    "bus_stand": 32.0,
    "other": 28.0,
    "flyover": 24.0,
    "market": 20.0,
    "crossing": 18.0,
}


def fetch_delhi_weather() -> dict[str, float]:
    """Fetch current Delhi temperature and wind speed with 10-minute cache and fallback."""
    now = time.time()
    cached = _WEATHER_CACHE.get("data")
    if cached and (now - float(_WEATHER_CACHE.get("ts", 0.0))) < 600.0:
        return dict(cached)

    fallback = {"tempC": 9.4, "minTempC": 8.0, "windKmh": 8.5, "source": "fallback"}
    try:
        req = urllib.request.Request(_OPEN_METEO_URL, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        cur = raw.get("current", {})
        daily = raw.get("daily", {})
        temps_min = daily.get("temperature_2m_min") or []
        data = {
            "tempC": round(float(cur.get("temperature_2m", 9.4)), 1),
            "minTempC": round(float(temps_min[0]), 1) if temps_min else 8.0,
            "windKmh": round(float(cur.get("wind_speed_10m", 8.5)), 1),
            "source": "open-meteo",
        }
        _WEATHER_CACHE["ts"] = now
        _WEATHER_CACHE["data"] = data
        return dict(data)
    except Exception:
        return fallback


def compute_hot_zones(
    hotspots: list[dict[str, Any]],
    items: list[dict[str, Any]],
    weather: dict[str, float],
    ist_hour: int | None = None,
) -> list[dict[str, Any]]:
    """Score each hotspot (0-100) for next-2-hour cold-exposure demand risk."""
    if ist_hour is None:
        ist_now = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
        ist_hour = ist_now.hour

    temp_c = float(weather.get("tempC", 9.4))
    wind_kmh = float(weather.get("windKmh", 8.5))
    cold_pts = max(0.0, min(30.0, (14.0 - temp_c) * 2.2 + wind_kmh * 0.45))

    # Peak exposure surge between 22:00 and 04:00 IST
    if ist_hour >= 22 or ist_hour <= 4:
        hour_pts = 18.0
    elif ist_hour >= 19 or ist_hour <= 6:
        hour_pts = 11.0
    else:
        hour_pts = 4.0

    active_by_hotspot: dict[str, int] = {}
    urg3_by_hotspot: dict[str, int] = {}
    for raw in items:
        item = from_dynamodb(raw)
        sk = str(item.get("sk", ""))
        if sk.startswith("PIN#") and item.get("status") in ("OPEN", "ASSIGNED", "PICKED_UP"):
            hid = str(item.get("hotspotId", ""))
            active_by_hotspot[hid] = active_by_hotspot.get(hid, 0) + 1
            if int(item.get("urgency", 2)) == 3:
                urg3_by_hotspot[hid] = urg3_by_hotspot.get(hid, 0) + 1

    scored: list[dict[str, Any]] = []
    for hs in hotspots:
        hid = hs["id"]
        kind = str(hs.get("kind", "other"))
        prior = _KIND_PRIOR.get(kind, 22.0)
        pin_pts = min(22.0, active_by_hotspot.get(hid, 0) * 9.0 + urg3_by_hotspot.get(hid, 0) * 5.0)
        score = max(10, min(99, int(round(prior + cold_pts + hour_pts + pin_pts))))
        level = "HIGH" if score >= 74 else ("ELEVATED" if score >= 58 else "MODERATE")
        scored.append(
            {
                "hotspotId": hid,
                "name": hs["name"],
                "lat": hs["lat"],
                "lng": hs["lng"],
                "kind": kind,
                "riskScore": score,
                "level": level,
                "activePins": active_by_hotspot.get(hid, 0),
            }
        )

    scored.sort(key=lambda z: (-z["riskScore"], z["hotspotId"]))
    return scored


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Return live Delhi weather and predictive Hot-Zone cold-exposure scores."""
    table = get_table()
    ensure_city_initialized(table)
    items = load_city_items(table)
    hotspots = load_static_json("hotspots.json")
    weather = fetch_delhi_weather()
    zones = compute_hot_zones(hotspots, items, weather)
    top_zones = zones[:8]
    return json_response(
        200,
        {
            "generatedAt": now_iso(),
            "weather": weather,
            "recommendedStaging": top_zones[0] if top_zones else None,
            "hotZones": top_zones,
            "allZonesCount": len(zones),
        },
    )
