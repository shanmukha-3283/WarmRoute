"""PATCH /shelters/{id} Lambda handler for live shelter bed updates."""

from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel, Field, ValidationError

from api.common import (
    city_pk,
    ensure_city_initialized,
    error_response,
    from_dynamodb,
    get_plan_version,
    get_table,
    json_response,
    now_iso,
    parse_body,
)


class UpdateShelterRequest(BaseModel):
    """Validated payload for PATCH /shelters/{id}."""

    deltaBeds: int | None = Field(default=None, ge=-200, le=200)
    bedsFree: int | None = Field(default=None, ge=0, le=500)
    markFull: bool | None = None


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Update live bedsFree on a night shelter, triggering DynamoDB Stream re-plan."""
    table = get_table()
    ensure_city_initialized(table)
    plan_version = get_plan_version(table)

    path_params = event.get("pathParameters") or {}
    shelter_id = path_params.get("id")
    if not shelter_id:
        return error_response(400, "MISSING_SHELTER_ID", "Shelter id is required", plan_version)

    try:
        body = parse_body(event)
        req = UpdateShelterRequest.model_validate(body)
    except (ValueError, json.JSONDecodeError, ValidationError) as exc:
        return error_response(400, "INVALID_SHELTER_UPDATE", str(exc), plan_version)

    if req.markFull is None and req.bedsFree is None and req.deltaBeds is None:
        return error_response(
            400,
            "EMPTY_SHELTER_UPDATE",
            "Provide markFull, bedsFree, or deltaBeds",
            plan_version,
        )

    pk = city_pk()
    sk = f"SHELTER#{shelter_id}"
    existing = table.get_item(Key={"pk": pk, "sk": sk}).get("Item")
    if not existing:
        return error_response(
            404, "SHELTER_NOT_FOUND", f"Shelter {shelter_id} not found", plan_version
        )
    existing = from_dynamodb(existing)
    beds_total = int(existing.get("bedsTotal", 0))
    current_free = int(existing.get("bedsFree", 0))

    if req.markFull is True:
        next_free = 0
    elif req.bedsFree is not None:
        next_free = max(0, min(beds_total, int(req.bedsFree)))
    else:
        next_free = max(0, min(beds_total, current_free + int(req.deltaBeds or 0)))

    resp = table.update_item(
        Key={"pk": pk, "sk": sk},
        UpdateExpression="SET bedsFree = :bf, updatedAt = :ua",
        ExpressionAttributeValues={":bf": next_free, ":ua": now_iso()},
        ReturnValues="ALL_NEW",
    )
    updated = from_dynamodb(resp["Attributes"])
    clean = {k: v for k, v in updated.items() if k not in ("pk", "sk", "ttl")}
    clean.setdefault("id", shelter_id)
    clean["planVersion"] = plan_version
    return json_response(200, clean)
