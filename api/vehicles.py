"""POST /vehicles/{id}/status Lambda handler."""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, ValidationError

from api.common import (
    city_pk,
    ensure_city_initialized,
    error_response,
    from_dynamodb,
    get_plan_version,
    get_table,
    json_response,
    load_hotspots_map,
    parse_body,
    to_dynamodb_num,
)


class VehicleStatusRequest(BaseModel):
    """Validated payload for POST /vehicles/{id}/status."""

    status: Literal["IDLE", "EN_ROUTE", "OFFLINE"]
    hotspotId: str | None = None


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Update a vehicle's operational status and optional hotspot position."""
    table = get_table()
    ensure_city_initialized(table)
    plan_version = get_plan_version(table)

    path_params = event.get("pathParameters") or {}
    veh_id = path_params.get("id")
    if not veh_id:
        return error_response(400, "MISSING_VEHICLE_ID", "Missing vehicle id", plan_version)

    try:
        body = parse_body(event)
        req = VehicleStatusRequest.model_validate(body)
    except (ValueError, json.JSONDecodeError, ValidationError) as exc:
        return error_response(400, "INVALID_VEHICLE_STATUS", str(exc), plan_version)

    pk = city_pk()
    sk = f"VEH#{veh_id}"
    existing = table.get_item(Key={"pk": pk, "sk": sk}).get("Item")
    if not existing:
        return error_response(404, "VEHICLE_NOT_FOUND", f"Vehicle {veh_id} not found", plan_version)

    update_expr = "SET #s = :s"
    expr_names = {"#s": "status"}
    expr_vals: dict[str, Any] = {":s": req.status}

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
