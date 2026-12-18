"""Data models for the WarmRoute pickup-and-delivery solver."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(frozen=True)
class CityConfig:
    """City routing parameters loaded from data/config.json."""

    city_id: str = "delhi"
    speed_kmh: float = 25.0
    detour_factor: float = 1.3
    pickup_service_sec: int = 300
    dropoff_service_sec: int = 180
    horizon_sec: int = 36000


@dataclass(frozen=True)
class Hotspot:
    """Candidate reporting/depot location."""

    id: str
    name: str
    lat: float
    lng: float
    kind: str = "other"


@dataclass(frozen=True)
class Pin:
    """A reported person or group needing shelter transport."""

    id: str
    hotspot_id: str
    lat: float
    lng: float
    headcount: int
    urgency: int
    status: str = "OPEN"
    reported_at: str = ""
    age_seconds: int = 0


@dataclass(frozen=True)
class Vehicle:
    """A patrol van with current position, capacity, and onboard pins."""

    id: str
    name: str
    capacity: int
    lat: float
    lng: float
    hotspot_id: str = ""
    onboard: tuple[str, ...] = ()
    status: str = "IDLE"


@dataclass(frozen=True)
class Shelter:
    """A night shelter with remaining free beds."""

    id: str
    name: str
    lat: float
    lng: float
    beds_free: int
    beds_total: int = 0
    open_until: str = ""


@dataclass(frozen=True)
class Stop:
    """Single pickup or dropoff stop on a vehicle route."""

    type: str  # "pickup" or "dropoff"
    pin_id: str
    eta_minutes: int
    load_after: int
    hotspot_id: str | None = None
    shelter_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        """Serialize stop using exact API contract camelCase keys."""
        payload: dict[str, Any] = {
            "type": self.type,
            "pinId": self.pin_id,
            "etaMinutes": self.eta_minutes,
            "loadAfter": self.load_after,
        }
        if self.type == "pickup" and self.hotspot_id is not None:
            payload["hotspotId"] = self.hotspot_id
        if self.type == "dropoff" and self.shelter_id is not None:
            payload["shelterId"] = self.shelter_id
        return payload


@dataclass(frozen=True)
class VehicleRoute:
    """Ordered sequence of stops assigned to one vehicle."""

    vehicle_id: str
    total_minutes: int
    stops: tuple[Stop, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        """Serialize route using exact API contract camelCase keys."""
        return {
            "vehicleId": self.vehicle_id,
            "totalMinutes": self.total_minutes,
            "stops": [s.to_dict() for s in self.stops],
        }


@dataclass(frozen=True)
class Explanation:
    """Template-generated explanation for a route or pin change."""

    pin_id: str
    kind: str  # "assigned" | "reassigned" | "delayed" | "dropped"
    text: str

    def to_dict(self) -> dict[str, Any]:
        """Serialize explanation using exact API contract keys."""
        return {"pinId": self.pin_id, "kind": self.kind, "text": self.text}


@dataclass(frozen=True)
class PlanMetrics:
    """Solver diagnostics and aggregate metrics."""

    objective: int
    solve_ms: int
    unserved_count: int
    total_travel_minutes: int
    route_churn: int

    def to_dict(self) -> dict[str, Any]:
        """Serialize metrics using exact API contract camelCase keys."""
        return {
            "objective": self.objective,
            "solveMs": self.solve_ms,
            "unservedCount": self.unserved_count,
            "totalTravelMinutes": self.total_travel_minutes,
            "routeChurn": self.route_churn,
        }


@dataclass
class PlanResult:
    """Complete solver plan output (without DynamoDB version/createdAt)."""

    routes: list[VehicleRoute] = field(default_factory=list)
    unserved: list[str] = field(default_factory=list)
    metrics: PlanMetrics = field(
        default_factory=lambda: PlanMetrics(0, 0, 0, 0, 0)
    )
    explanations: list[Explanation] = field(default_factory=list)
    unserved_reasons: dict[str, str] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        """Serialize plan payload matching SPEC section 4.3."""
        return {
            "routes": [r.to_dict() for r in self.routes],
            "unserved": list(self.unserved),
            "metrics": self.metrics.to_dict(),
            "explanations": [e.to_dict() for e in self.explanations],
        }


def route_signature(plan_dict: dict[str, Any] | None) -> dict[str, tuple[str, ...]]:
    """Return mapping of vehicleId -> tuple of stop pinIds for churn comparison."""
    if not plan_dict:
        return {}
    sig: dict[str, tuple[str, ...]] = {}
    for route in plan_dict.get("routes", []):
        vid = str(route.get("vehicleId", ""))
        stops = tuple(
            f"{s.get('type')}:{s.get('pinId')}" for s in route.get("stops", [])
        )
        sig[vid] = stops
    return sig
