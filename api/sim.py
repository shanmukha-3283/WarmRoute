"""POST /sim/surge, POST /sim/replay, POST /sim/reset Lambda handler."""

from __future__ import annotations

import json
import random
from typing import Any

from boto3.dynamodb.conditions import Key
from pydantic import BaseModel, Field, ValidationError
from ulid import ULID

from api.common import (
    ENABLE_SIM,
    city_pk,
    ensure_city_initialized,
    error_response,
    get_plan_version,
    get_table,
    json_response,
    load_static_json,
    now_iso,
    parse_body,
    ttl_epoch,
)


class SurgeRequest(BaseModel):
    """Payload for POST /sim/surge."""

    count: int = Field(default=6, ge=1, le=30)


class ReplayRequest(BaseModel):
    """Payload for POST /sim/replay."""

    nightId: str = Field(default="night-01", min_length=1, max_length=64)


def _create_synthetic_pins(
    table, count: int, rng: random.Random, tag: str
) -> int:
    hotspots = load_static_json("hotspots.json")
    pk = city_pk()
    needs_choices = [
        [],
        ["blanket"],
        ["food", "blanket"],
        ["medical"],
        ["child", "blanket"],
        ["elderly"],
    ]

    for idx in range(count):
        hs = rng.choice(hotspots)
        urgency = rng.choices([1, 2, 3], weights=[15, 55, 30])[0]
        headcount = rng.randint(1, 4)
        needs = rng.choice(needs_choices)
        if urgency == 3 and not any(n in needs for n in ("medical", "child", "elderly")):
            needs = [rng.choice(["medical", "child", "elderly"])]
        pin_id = str(ULID())
        table.put_item(
            Item={
                "pk": pk,
                "sk": f"PIN#{pin_id}",
                "id": pin_id,
                "hotspotId": hs["id"],
                "headcount": headcount,
                "urgency": urgency,
                "needs": needs,
                "status": "OPEN",
                "reportedAt": now_iso(),
                "rawMessage": f"[sim:{tag}:{idx + 1}] Synthetic report near {hs['name']}",
                "confirmed": True,
                "ttl": ttl_epoch(24),
            }
        )
    return count


def _reset_city(table) -> None:
    pk = city_pk()
    # Delete all existing items in the city partition
    kwargs: dict[str, Any] = {"KeyConditionExpression": Key("pk").eq(pk)}
    keys_to_delete: list[dict[str, str]] = []
    while True:
        resp = table.query(**kwargs)
        for item in resp.get("Items", []):
            keys_to_delete.append({"pk": item["pk"], "sk": item["sk"]})
        if not resp.get("LastEvaluatedKey"):
            break
        kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]

    with table.batch_writer() as batch:
        for key in keys_to_delete:
            batch.delete_item(Key=key)

    ensure_city_initialized(table)


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Handle simulation routes when ENABLE_SIM=true."""
    table = get_table()
    ensure_city_initialized(table)
    plan_version = get_plan_version(table)

    if not ENABLE_SIM:
        return error_response(403, "SIM_DISABLED", "Simulator endpoints are disabled", plan_version)

    raw_path = event.get("rawPath") or event.get("path") or ""

    if raw_path.endswith("/sim/surge"):
        try:
            body = parse_body(event)
            req = SurgeRequest.model_validate(body)
        except (ValueError, json.JSONDecodeError, ValidationError) as exc:
            return error_response(400, "INVALID_SURGE", str(exc), plan_version)
        created = _create_synthetic_pins(table, req.count, random.Random(), "surge")
        return json_response(201, {"created": created, "planVersion": plan_version})

    if raw_path.endswith("/sim/replay"):
        try:
            body = parse_body(event)
            req = ReplayRequest.model_validate(body)
        except (ValueError, json.JSONDecodeError, ValidationError) as exc:
            return error_response(400, "INVALID_REPLAY", str(exc), plan_version)
        rng = random.Random(req.nightId)
        scheduled = _create_synthetic_pins(table, 12, rng, req.nightId)
        return json_response(201, {"scheduled": scheduled, "planVersion": plan_version})

    if raw_path.endswith("/sim/reset"):
        _reset_city(table)
        return json_response(200, {"ok": True, "planVersion": 0})

    return error_response(404, "NOT_FOUND", f"Unknown sim route: {raw_path}", plan_version)
