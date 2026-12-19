"""Travel distance and duration helpers (S3/local OSMnx matrix + straight-line x 1.3 fallback)."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

EARTH_RADIUS_KM = 6371.0088
_DEFAULT_MATRIX_PATH = Path(__file__).resolve().parents[1] / "data" / "travel_matrix.json"


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 points."""
    if lat1 == lat2 and lng1 == lng2:
        return 0.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return EARTH_RADIUS_KM * c


def traffic_multiplier_for_hour(ist_hour: int | None) -> float:
    """Estimate Delhi road congestion multiplier by IST hour (0..23)."""
    if ist_hour is None:
        return 1.0
    hour = ist_hour % 24
    if 22 <= hour or hour <= 5:
        return 0.90  # late-night free flow
    if 18 <= hour <= 21:
        return 1.28  # evening peak
    if 8 <= hour <= 11:
        return 1.22  # morning rush
    return 1.05


def travel_seconds(
    lat1: float,
    lng1: float,
    lat2: float,
    lng2: float,
    speed_kmh: float = 25.0,
    detour_factor: float = 1.3,
) -> int:
    """Estimate road travel time in integer seconds from straight-line distance."""
    dist_km = haversine_km(lat1, lng1, lat2, lng2) * detour_factor
    if dist_km <= 0.0 or speed_kmh <= 0.0:
        return 0
    return max(1, int(round((dist_km / speed_kmh) * 3600.0)))


class TravelMatrix:
    """Precomputed location-to-location road travel-time lookup."""

    def __init__(self, payload: dict[str, Any] | None = None) -> None:
        self.source = str((payload or {}).get("source", "haversine_fallback"))
        self.seconds: dict[str, dict[str, int]] = dict((payload or {}).get("seconds", {}))

    @classmethod
    def from_file(cls, path: Path | None = None) -> TravelMatrix:
        target = path or _DEFAULT_MATRIX_PATH
        if not target.exists():
            return cls(None)
        try:
            data = json.loads(target.read_text(encoding="utf-8"))
            return cls(data)
        except (OSError, json.JSONDecodeError):
            return cls(None)

    def lookup(
        self,
        from_id: str | None,
        to_id: str | None,
        lat1: float,
        lng1: float,
        lat2: float,
        lng2: float,
        speed_kmh: float = 25.0,
        detour_factor: float = 1.3,
        ist_hour: int | None = None,
    ) -> int:
        base: int
        if from_id and to_id:
            if from_id == to_id:
                return 0
            row = self.seconds.get(from_id)
            if row and to_id in row:
                base = int(row[to_id])
            else:
                base = travel_seconds(lat1, lng1, lat2, lng2, speed_kmh, detour_factor)
        else:
            base = travel_seconds(lat1, lng1, lat2, lng2, speed_kmh, detour_factor)
        if base <= 0:
            return 0
        mult = traffic_multiplier_for_hour(ist_hour)
        return max(1, int(round(base * mult)))
