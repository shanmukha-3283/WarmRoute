"""POST /vehicles/{id}/status and POST /vehicles/{id}/location Lambda handler."""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError

from api.common import (
    city_pk,
    ensure_city_initialized,
    error_response,
    from_dynamodb,
    get_plan_version,
    get_table,
    json_response,
    load_hotspots_map,
    now_iso,
    parse_body,
    to_dynamodb_num,
)
from solver.travel import haversine_km


class VehicleStatusRequest(BaseModel):
    """Validated payload for POST /vehicles/{id}/status."""

    status: Literal["IDLE", "EN_ROUTE", "OFFLINE"]
    hotspotId: str | None = None


class VehicleLocationRequest(BaseModel):
    """Validated payload for POST /vehicles/{id}/location (live driver GPS)."""

    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    hotspotId: str | None = None


def _nearest_hotspot_id(lat: float, lng: float, hotspots: dict[str, dict[str, Any]]) -> str:
    best_id = ""
    best_dist = float("inf")
    for hid, hs in hotspots.items():
        d = haversine_km(lat, lng, float(hs["lat"]), float(hs["lng"]))
        if d < best_dist:
            best_dist = d
            best_id = hid
    return best_id


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Handle POST /vehicles/{id}/status and POST /vehicles/{id}/location."""
    table = get_table()
    ensure_city_initialized(table)
    plan_version = get_plan_version(table)

    path_params = event.get("pathParameters") or {}
    veh_id = path_params.get("id")
    if not veh_id:
        return error_response(400, "MISSING_VEHICLE_ID", "Missing vehicle id", plan_version)

    raw_path = str(
        event.get("rawPath")
        or event.get("requestContext", {}).get("http", {}).get("path")
        or ""
    )
    is_location = raw_path.endswith("/location")

    pk = city_pk()
    sk = f"VEH#{veh_id}"
    existing = table.get_item(Key={"pk": pk, "sk": sk}).get("Item")
    if not existing:
        return error_response(404, "VEHICLE_NOT_FOUND", f"Vehicle {veh_id} not found", plan_version)

    if is_location:
        try:
            loc = VehicleLocationRequest.model_validate(parse_body(event))
        except (ValueError, json.JSONDecodeError, ValidationError) as exc:
            return error_response(400, "INVALID_VEHICLE_LOCATION", str(exc), plan_version)

        hotspots = load_hotspots_map()
        hid = loc.hotspotId if loc.hotspotId in hotspots else _nearest_hotspot_id(loc.lat, loc.lng, hotspots)
        resp = table.update_item(
            Key={"pk": pk, "sk": sk},
            UpdateExpression="SET lat = :lat, lng = :lng, hotspotId = :hid, updatedAt = :ua",
            ExpressionAttributeValues={
                ":lat": to_dynamodb_num(loc.lat),
                ":lng": to_dynamodb_num(loc.lng),
                ":hid": hid,
                ":ua": now_iso(),
            },
            ReturnValues="ALL_NEW",
        )
        updated = from_dynamodb(resp["Attributes"])
        clean = {k: v for k, v in updated.items() if k not in ("pk", "sk", "ttl")}
        clean["planVersion"] = plan_version
        return json_response(200, clean)

    try:
        body = parse_body(event)
        req = VehicleStatusRequest.model_validate(body)
    except (ValueError, json.JSONDecodeError, ValidationError) as exc:
        return error_response(400, "INVALID_VEHICLE_STATUS", str(exc), plan_version)

    update_expr = "SET #s = :s, updatedAt = :ua"
    expr_names = {"#s": "status"}
    expr_vals: dict[str, Any] = {":s": req.status, ":ua": now_iso()}

    if req.hotspotId is not None:
        hotspots = load_hotspots_map()
        hs = hotspots.get(req.hotspotId)
        if not hs:
            return error_response(
                400, "UNKNOWN_HOTSPOT", f"Unknown hotspotId: {req.hotspotId}", plan_version
            )
        update_expr += ", hotspotId = :hid, lat = :lat, lng = :lng"
        expr_vals[":hid"] = hs["id"]
        expr_vals[":lat"] = to_dynamodb_num(hs["lat"])
        expr_vals[":lng"] = to_dynamodb_num(hs["lng"])

    resp = table.update_item(
        Key={"pk": pk, "sk": sk},
        UpdateExpression=update_expr,
        ExpressionAttributeNames=expr_names,
        ExpressionAttributeValues=expr_vals,
        ReturnValues="ALL_NEW",
    )
    updated = from_dynamodb(resp["Attributes"])
    clean = {k: v for k, v in updated.items() if k not in ("pk", "sk", "ttl")}
    clean["planVersion"] = plan_version
    return json_response(200, clean)
