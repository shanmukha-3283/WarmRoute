"""GET /state Lambda handler."""

from __future__ import annotations

from typing import Any

from api.common import (
    ensure_city_initialized,
    error_response,
    from_dynamodb,
    get_plan_version,
    get_table,
    json_response,
    load_city_items,
    now_iso,
)


def _strip_keys(item: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in item.items() if k not in ("pk", "sk", "ttl")}


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Return full city state or an unchanged marker if planVersion matches ?since."""
    table = get_table()
    ensure_city_initialized(table)

    params = event.get("queryStringParameters") or {}
    since_raw = params.get("since")
    since: int | None = None
    if since_raw is not None and since_raw != "":
        try:
            since = int(since_raw)
        except ValueError:
            return error_response(400, "INVALID_SINCE", "Query parameter 'since' must be an integer")

    current_version = get_plan_version(table)
    if since is not None and since == current_version:
        return json_response(200, {"unchanged": True, "planVersion": current_version})

    items = load_city_items(table)
    pins: list[dict[str, Any]] = []
    vehicles: list[dict[str, Any]] = []
    shelters: list[dict[str, Any]] = []
    plan: dict[str, Any] = {
        "version": current_version,
        "createdAt": now_iso(),
        "routes": [],
        "unserved": [],
        "metrics": {
            "objective": 0,
            "solveMs": 0,
            "unservedCount": 0,
            "totalTravelMinutes": 0,
            "routeChurn": 0,
        },
        "explanations": [],
    }

    for item in items:
        sk = str(item.get("sk", ""))
        clean = _strip_keys(from_dynamodb(item))
        if sk.startswith("PIN#"):
            clean.setdefault("id", sk.removeprefix("PIN#"))
            pins.append(clean)
        elif sk.startswith("VEH#"):
            clean.setdefault("id", sk.removeprefix("VEH#"))
            vehicles.append(clean)
        elif sk.startswith("SHELTER#"):
            clean.setdefault("id", sk.removeprefix("SHELTER#"))
            shelters.append(clean)
        elif sk == "PLAN":
            plan = clean

    pins.sort(key=lambda p: p.get("reportedAt", ""), reverse=True)
    vehicles.sort(key=lambda v: v.get("id", ""))
    shelters.sort(key=lambda s: s.get("id", ""))

    return json_response(
        200,
        {
            "planVersion": current_version,
            "serverTime": now_iso(),
            "pins": pins,
            "vehicles": vehicles,
            "shelters": shelters,
            "plan": plan,
        },
    )
