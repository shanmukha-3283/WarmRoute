"""POST /pins and PATCH /pins/{id} Lambda handlers."""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError, field_validator
from ulid import ULID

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
    redact_pii,
    ttl_epoch,
)

ALLOWED_NEEDS = {"medical", "blanket", "food", "child", "elderly"}


class CreatePinRequest(BaseModel):
    """Validated payload for POST /pins."""

    hotspotId: str = Field(min_length=1, max_length=32)
    headcount: int = Field(ge=1, le=50)
    urgency: int = Field(ge=1, le=3)
    needs: list[str] = Field(default_factory=list)
    rawMessage: str | None = Field(default=None, max_length=500)

    @field_validator("needs")
    @classmethod
    def validate_needs(cls, value: list[str]) -> list[str]:
        invalid = [n for n in value if n not in ALLOWED_NEEDS]
        if invalid:
            raise ValueError(f"Invalid needs values: {invalid}")
        return list(dict.fromkeys(value))


class UpdatePinRequest(BaseModel):
    """Validated payload for PATCH /pins/{id}."""

    status: Literal["PICKED_UP", "DELIVERED", "CANCELLED", "BLANKET_DROPPED", "NOT_FOUND"]
    vehicleId: str | None = None
    shelterId: str | None = None


def _find_pin_assignment(plan: dict[str, Any] | None, pin_id: str) -> tuple[str | None, str | None]:
    if not plan:
        return None, None
    vehicle_id: str | None = None
    shelter_id: str | None = None
    for route in plan.get("routes", []):
        for stop in route.get("stops", []):
            if stop.get("pinId") == pin_id:
                vehicle_id = route.get("vehicleId")
                if stop.get("type") == "dropoff":
                    shelter_id = stop.get("shelterId")
    return vehicle_id, shelter_id


def _create_pin(event: dict[str, Any], table, plan_version: int) -> dict[str, Any]:
    try:
        body = parse_body(event)
        req = CreatePinRequest.model_validate(body)
    except (ValueError, json.JSONDecodeError, ValidationError) as exc:
        return error_response(400, "INVALID_PIN", str(exc), plan_version)

    hotspots = load_hotspots_map()
    if req.hotspotId not in hotspots:
        return error_response(
            400, "UNKNOWN_HOTSPOT", f"Unknown hotspotId: {req.hotspotId}", plan_version
        )

    pin_id = str(ULID())
    pk = city_pk()
    reported_at = now_iso()
    item: dict[str, Any] = {
        "pk": pk,
        "sk": f"PIN#{pin_id}",
        "id": pin_id,
        "hotspotId": req.hotspotId,
        "headcount": req.headcount,
        "urgency": req.urgency,
        "needs": req.needs,
        "status": "OPEN",
        "reportedAt": reported_at,
        "confirmed": True,
        "ttl": ttl_epoch(24),
    }
    pii_redacted = False
    if req.rawMessage:
        clean_msg, pii_redacted = redact_pii(req.rawMessage[:500])
        item["rawMessage"] = clean_msg

    table.put_item(Item=item)

    response_pin = {k: v for k, v in item.items() if k not in ("pk", "sk", "ttl")}
    response_pin["planVersion"] = plan_version
    response_pin["piiRedacted"] = pii_redacted
    return json_response(201, response_pin)


def _update_pin(
    event: dict[str, Any], pin_id: str, table, plan_version: int
) -> dict[str, Any]:
    try:
        body = parse_body(event)
        req = UpdatePinRequest.model_validate(body)
    except (ValueError, json.JSONDecodeError, ValidationError) as exc:
        return error_response(400, "INVALID_PATCH", str(exc), plan_version)

    pk = city_pk()
    sk = f"PIN#{pin_id}"
    existing = table.get_item(Key={"pk": pk, "sk": sk}).get("Item")
    if not existing:
        return error_response(404, "PIN_NOT_FOUND", f"Pin {pin_id} not found", plan_version)
    existing = from_dynamodb(existing)

    # Update pin status
    resp = table.update_item(
        Key={"pk": pk, "sk": sk},
        UpdateExpression="SET #s = :s",
        ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":s": req.status},
        ReturnValues="ALL_NEW",
    )
    updated_pin = from_dynamodb(resp["Attributes"])

    # Sync vehicle onboard list and shelter free beds for realistic live operations
    plan_item = table.get_item(Key={"pk": pk, "sk": "PLAN"}).get("Item")
    plan_dict = from_dynamodb(plan_item) if plan_item else None
    planned_veh, planned_shelter = _find_pin_assignment(plan_dict, pin_id)
    veh_id = req.vehicleId or planned_veh
    shelter_id = req.shelterId or planned_shelter

    if req.status == "PICKED_UP" and veh_id:
        veh = table.get_item(Key={"pk": pk, "sk": f"VEH#{veh_id}"}).get("Item")
        if veh:
            veh = from_dynamodb(veh)
            onboard = list(veh.get("onboard", []))
            if pin_id not in onboard:
                onboard.append(pin_id)
            hotspots = load_hotspots_map()
            hs = hotspots.get(existing.get("hotspotId", ""))
            update_expr = "SET onboard = :ob, #s = :st"
            expr_vals: dict[str, Any] = {":ob": onboard, ":st": "EN_ROUTE"}
            expr_names = {"#s": "status"}
            if hs:
                from api.common import to_dynamodb_num

                update_expr += ", hotspotId = :hid, lat = :lat, lng = :lng"
                expr_vals[":hid"] = hs["id"]
                expr_vals[":lat"] = to_dynamodb_num(hs["lat"])
                expr_vals[":lng"] = to_dynamodb_num(hs["lng"])
            table.update_item(
                Key={"pk": pk, "sk": f"VEH#{veh_id}"},
                UpdateExpression=update_expr,
                ExpressionAttributeNames=expr_names,
                ExpressionAttributeValues=expr_vals,
            )

    elif req.status == "DELIVERED":
        # Remove from whichever vehicle currently carries this pin
        from boto3.dynamodb.conditions import Key

        veh_items = table.query(
            KeyConditionExpression=Key("pk").eq(pk) & Key("sk").begins_with("VEH#")
        ).get("Items", [])
        for raw_v in veh_items:
            v = from_dynamodb(raw_v)
            onboard = list(v.get("onboard", []))
            if pin_id in onboard:
                onboard.remove(pin_id)
                new_status = "EN_ROUTE" if onboard else "IDLE"
                table.update_item(
                    Key={"pk": pk, "sk": v["sk"]},
                    UpdateExpression="SET onboard = :ob, #s = :st",
                    ExpressionAttributeNames={"#s": "status"},
                    ExpressionAttributeValues={":ob": onboard, ":st": new_status},
                )
        if shelter_id and existing.get("status") != "DELIVERED":
            sh = table.get_item(Key={"pk": pk, "sk": f"SHELTER#{shelter_id}"}).get("Item")
            if sh:
                sh = from_dynamodb(sh)
                beds_free = max(0, int(sh.get("bedsFree", 0)) - int(existing.get("headcount", 1)))
                table.update_item(
                    Key={"pk": pk, "sk": f"SHELTER#{shelter_id}"},
                    UpdateExpression="SET bedsFree = :bf",
                    ExpressionAttributeValues={":bf": beds_free},
                )

    elif req.status in ("CANCELLED", "BLANKET_DROPPED", "NOT_FOUND") and veh_id:
        veh = table.get_item(Key={"pk": pk, "sk": f"VEH#{veh_id}"}).get("Item")
        if veh:
            veh = from_dynamodb(veh)
            onboard = [p for p in veh.get("onboard", []) if p != pin_id]
            new_status = "EN_ROUTE" if onboard else ("IDLE" if veh.get("status") != "OFFLINE" else "OFFLINE")
            table.update_item(
                Key={"pk": pk, "sk": f"VEH#{veh_id}"},
                UpdateExpression="SET onboard = :ob, #s = :st",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={":ob": onboard, ":st": new_status},
            )

    clean = {k: v for k, v in updated_pin.items() if k not in ("pk", "sk", "ttl")}
    clean["planVersion"] = plan_version
    return json_response(200, clean)


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Dispatch POST /pins and PATCH /pins/{id}."""
    table = get_table()
    ensure_city_initialized(table)
    plan_version = get_plan_version(table)

    method = (
        event.get("requestContext", {}).get("http", {}).get("method")
        or event.get("httpMethod")
        or ""
    ).upper()
    path_params = event.get("pathParameters") or {}
    pin_id = path_params.get("id")

    if method == "POST":
        return _create_pin(event, table, plan_version)
    if method == "PATCH" and pin_id:
        return _update_pin(event, pin_id, table, plan_version)

    return error_response(405, "METHOD_NOT_ALLOWED", f"Unsupported route: {method}", plan_version)
