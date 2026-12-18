"""Travel distance and duration helpers (straight-line x 1.3 fallback)."""

from __future__ import annotations

import math

EARTH_RADIUS_KM = 6371.0088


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
