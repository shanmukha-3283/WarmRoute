"""Pure-Python WarmRoute dispatch solver package (no AWS dependencies)."""

from __future__ import annotations

from typing import Any

from .explain import generate_explanations
from .greedy import solve_greedy
from .models import (
    CityConfig,
    Explanation,
    Hotspot,
    Pin,
    PlanMetrics,
    PlanResult,
    Shelter,
    Stop,
    Vehicle,
    VehicleRoute,
)
from .travel import haversine_km, travel_seconds

__all__ = [
    "CityConfig",
    "Explanation",
    "Hotspot",
    "Pin",
    "PlanMetrics",
    "PlanResult",
    "Shelter",
    "Stop",
    "Vehicle",
    "VehicleRoute",
    "assign_shelters",
    "generate_explanations",
    "haversine_km",
    "solve_greedy",
    "solve_pdp",
    "travel_seconds",
]


def __getattr__(name: str) -> Any:
    if name in ("assign_shelters", "solve_pdp"):
        from . import ortools_pdp

        return getattr(ortools_pdp, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
