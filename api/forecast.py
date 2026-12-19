"""GET /forecast Lambda handler for Predictive Cold-Wave Hot-Zone Demand AI."""

from __future__ import annotations

import json
import math
import random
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
from solver.travel import traffic_multiplier_for_hour

_OPEN_METEO_URL = (
    "https://api.open-meteo.com/v1/forecast?"
    "latitude=28.6139&longitude=77.2090"
    "&current=temperature_2m,wind_speed_10m,relative_humidity_2m,weather_code"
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


def compute_wind_chill_c(temp_c: float, wind_kmh: float) -> float:
    """Compute wind-chill / feels-like temperature in Celsius (Environment Canada / NOAA)."""
    if temp_c <= 10.0 and wind_kmh > 4.8:
        v016 = wind_kmh ** 0.16
        wc = 13.12 + 0.6215 * temp_c - 11.37 * v016 + 0.3965 * temp_c * v016
        return round(wc, 1)
    return round(temp_c - min(2.0, wind_kmh * 0.08), 1)


def is_foggy(weather_code: int, humidity: float, temp_c: float) -> bool:
    """Detect winter fog/mist using WMO code or high humidity + cold air."""
    return weather_code in (45, 48) or (humidity >= 88.0 and temp_c <= 14.0)


def fetch_delhi_weather() -> dict[str, Any]:
    """Fetch Delhi temperature, wind chill, humidity, and fog with 10-min cache + fallback."""
    now = time.time()
    cached = _WEATHER_CACHE.get("data")
    if cached and (now - float(_WEATHER_CACHE.get("ts", 0.0))) < 600.0:
        return dict(cached)

    fallback = {
        "tempC": 9.4,
        "feelsLikeC": compute_wind_chill_c(9.4, 8.5),
        "minTempC": 8.0,
        "windKmh": 8.5,
        "humidity": 82.0,
        "weatherCode": 45,
        "fog": True,
        "source": "fallback",
    }
    try:
        req = urllib.request.Request(_OPEN_METEO_URL, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        cur = raw.get("current", {})
        daily = raw.get("daily", {})
        temps_min = daily.get("temperature_2m_min") or []
        temp_c = round(float(cur.get("temperature_2m", 9.4)), 1)
        wind_kmh = round(float(cur.get("wind_speed_10m", 8.5)), 1)
        humidity = round(float(cur.get("relative_humidity_2m", 75.0)), 1)
        wcode = int(cur.get("weather_code", 0))
        data = {
            "tempC": temp_c,
            "feelsLikeC": compute_wind_chill_c(temp_c, wind_kmh),
            "minTempC": round(float(temps_min[0]), 1) if temps_min else 8.0,
            "windKmh": wind_kmh,
            "humidity": humidity,
            "weatherCode": wcode,
            "fog": is_foggy(wcode, humidity, temp_c),
            "source": "open-meteo",
        }
        _WEATHER_CACHE["ts"] = now
        _WEATHER_CACHE["data"] = data
        return dict(data)
    except Exception:
        return fallback


def _poisson_sample(rng: random.Random, lam: float) -> int:
    """Knuth Poisson sampler for small arrival rates."""
    if lam <= 0:
        return 0
    limit = math.exp(-lam)
    k = 0
    p = 1.0
    while p > limit:
        k += 1
        p *= rng.random()
    return k - 1


def _run_monte_carlo_staging(
    top_zones: list[dict[str, Any]],
    ist_hour: int,
    trials: int = 200,
) -> dict[str, Any]:
    """Run seeded Monte Carlo next-2h arrival simulation for idle van staging."""
    if not top_zones:
        return {"trials": trials, "expectedArrivalsNext2h": 0.0, "stagingConfidence": 0, "topZoneId": ""}
    rng = random.Random(20261200 + ist_hour)
    lambdas = [max(0.15, (z["riskScore"] / 100.0) * 1.4) for z in top_zones]
    wins = [0] * len(top_zones)
    total_arrivals = 0
    for _ in range(trials):
        draws = [_poisson_sample(rng, lam) for lam in lambdas]
        total_arrivals += sum(draws)
        max_val = max(draws)
        winner_idx = draws.index(max_val)
        wins[winner_idx] += 1
    best_idx = max(range(len(top_zones)), key=lambda i: wins[i])
    return {
        "trials": trials,
        "expectedArrivalsNext2h": round(total_arrivals / trials, 1),
        "stagingConfidence": int(round((wins[best_idx] / trials) * 100)),
        "topZoneId": top_zones[best_idx]["hotspotId"],
    }


def compute_hot_zones(
    hotspots: list[dict[str, Any]],
    items: list[dict[str, Any]],
    weather: dict[str, Any],
    ist_hour: int | None = None,
) -> list[dict[str, Any]]:
    """Score each hotspot (0-100) using hotspot x hour x wind-chill x fog demand model."""
    if ist_hour is None:
        ist_now = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
        ist_hour = ist_now.hour

    feels_like = float(weather.get("feelsLikeC", weather.get("tempC", 9.4)))
    wind_kmh = float(weather.get("windKmh", 8.5))
    fog_bonus = 7.0 if weather.get("fog") else 0.0
    cold_pts = max(0.0, min(32.0, (15.0 - feels_like) * 2.3 + wind_kmh * 0.4 + fog_bonus))

    # Peak exposure surge between 22:00 and 04:00 IST
    if ist_hour >= 22 or ist_hour <= 4:
        hour_pts = 18.0
        hour_mult = 1.2
    elif ist_hour >= 19 or ist_hour <= 6:
        hour_pts = 11.0
        hour_mult = 1.05
    else:
        hour_pts = 4.0
        hour_mult = 0.85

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
        prior = _KIND_PRIOR.get(kind, 22.0) * hour_mult
        pin_pts = min(24.0, active_by_hotspot.get(hid, 0) * 9.0 + urg3_by_hotspot.get(hid, 0) * 5.0)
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
                "expectedArrivals2h": round((score / 100.0) * 1.4, 2),
            }
        )

    scored.sort(key=lambda z: (-z["riskScore"], z["hotspotId"]))
    return scored


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Return live Delhi weather, wind chill/fog, Monte Carlo staging, and Hot-Zone scores."""
    table = get_table()
    ensure_city_initialized(table)
    items = load_city_items(table)
    hotspots = load_static_json("hotspots.json")
    ist_hour = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).hour
    weather = fetch_delhi_weather()
    zones = compute_hot_zones(hotspots, items, weather, ist_hour=ist_hour)
    top_zones = zones[:8]
    monte_carlo = _run_monte_carlo_staging(top_zones, ist_hour=ist_hour)
    return json_response(
        200,
        {
            "generatedAt": now_iso(),
            "weather": weather,
            "trafficMultiplier": traffic_multiplier_for_hour(ist_hour),
            "recommendedStaging": top_zones[0] if top_zones else None,
            "monteCarlo": monte_carlo,
            "hotZones": top_zones,
            "allZonesCount": len(zones),
        },
    )
