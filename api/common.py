"""Shared DynamoDB, S3 static data, JSON serialization, and validation helpers."""

from __future__ import annotations

import json
import os
import re
import time
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key

TABLE_NAME = os.environ.get("TABLE_NAME", "warmroute")
DATA_BUCKET = os.environ.get("DATA_BUCKET", "")
CITY_ID = os.environ.get("CITY_ID", "delhi")
ENABLE_SIM = os.environ.get("ENABLE_SIM", "false").lower() == "true"

_LOCAL_DATA_DIR = Path(__file__).resolve().parent.parent / "data"

_dynamodb = None
_s3 = None
_static_cache: dict[str, Any] = {}


def _get_dynamodb():
    global _dynamodb
    if _dynamodb is None:
        _dynamodb = boto3.resource("dynamodb")
    return _dynamodb


def _get_s3():
    global _s3
    if _s3 is None:
        _s3 = boto3.client("s3")
    return _s3


def get_table():
    """Return the DynamoDB Table resource for the configured table name."""
    return _get_dynamodb().Table(TABLE_NAME)


def city_pk(city_id: str | None = None) -> str:
    """Return partition key for a city."""
    return f"CITY#{city_id or CITY_ID}"


_PHONE_RE = re.compile(r"(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b")
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_AADHAAR_RE = re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b")


def redact_pii(text: str) -> tuple[str, bool]:
    """Redact phone numbers, emails, and 12-digit ID numbers from free-text field reports."""
    redacted = _EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    redacted = _AADHAAR_RE.sub("[REDACTED_ID]", redacted)
    redacted = _PHONE_RE.sub("[REDACTED_PHONE]", redacted)
    return redacted, redacted != text


def now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format with Z suffix."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def ttl_epoch(hours: int = 24) -> int:
    """Return Unix epoch seconds for DynamoDB TTL."""
    return int(time.time()) + hours * 3600


def to_dynamodb_num(value: float | int) -> Decimal | int:
    """Convert Python float to Decimal for DynamoDB storage."""
    if isinstance(value, bool):
        return value  # type: ignore[return-value]
    if isinstance(value, int):
        return value
    return Decimal(str(value))


def from_dynamodb(obj: Any) -> Any:
    """Recursively convert DynamoDB Decimal values into int/float for JSON."""
    if isinstance(obj, list):
        return [from_dynamodb(x) for x in obj]
    if isinstance(obj, dict):
        return {k: from_dynamodb(v) for k, v in obj.items()}
    if isinstance(obj, Decimal):
        if obj % 1 == 0:
            return int(obj)
        return float(obj)
    return obj


def json_response(status_code: int, body: dict[str, Any]) -> dict[str, Any]:
    """Build an API Gateway HTTP API v2 JSON response."""
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
        },
        "body": json.dumps(from_dynamodb(body)),
    }


def error_response(
    status_code: int,
    code: str,
    message: str,
    plan_version: int = 0,
) -> dict[str, Any]:
    """Build standard error payload including planVersion."""
    return json_response(
        status_code,
        {
            "error": {"code": code, "message": message},
            "planVersion": plan_version,
        },
    )


def parse_body(event: dict[str, Any]) -> dict[str, Any]:
    """Decode JSON request body from API Gateway HTTP API event."""
    raw = event.get("body")
    if not raw:
        return {}
    if event.get("isBase64Encoded"):
        import base64

        raw = base64.b64decode(raw).decode("utf-8")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Request body must be a JSON object")
    return data


def load_static_json(filename: str) -> Any:
    """Load static city JSON from S3 (cached) or local data/ fallback."""
    cache_key = f"{DATA_BUCKET}:{filename}"
    if cache_key in _static_cache:
        return _static_cache[cache_key]

    if DATA_BUCKET:
        key = f"data/{filename}"
        s3 = _get_s3()
        try:
            obj = s3.get_object(Bucket=DATA_BUCKET, Key=key)
            data = json.loads(obj["Body"].read().decode("utf-8"))
            _static_cache[cache_key] = data
            return data
        except s3.exceptions.NoSuchKey:
            pass

    local_path = _LOCAL_DATA_DIR / filename
    with local_path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    _static_cache[cache_key] = data
    return data


def load_hotspots_map() -> dict[str, dict[str, Any]]:
    """Return hotspot lookup keyed by hotspot id."""
    hotspots = load_static_json("hotspots.json")
    return {h["id"]: h for h in hotspots}


def load_city_items(table=None, city_id: str | None = None) -> list[dict[str, Any]]:
    """Query all DynamoDB items for the active city partition."""
    tbl = table or get_table()
    pk = city_pk(city_id)
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"KeyConditionExpression": Key("pk").eq(pk)}
    while True:
        resp = tbl.query(**kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key
    return [from_dynamodb(item) for item in items]


def get_plan_version(table=None, city_id: str | None = None) -> int:
    """Read META.lastPlanVersion, returning 0 if not yet initialized."""
    tbl = table or get_table()
    resp = tbl.get_item(Key={"pk": city_pk(city_id), "sk": "META"})
    item = resp.get("Item")
    if not item:
        return 0
    return int(item.get("lastPlanVersion", 0))


def ensure_city_initialized(table=None, city_id: str | None = None) -> None:
    """Seed META, vehicles, and shelters idempotently when table has no META item."""
    tbl = table or get_table()
    pk = city_pk(city_id)
    resp = tbl.get_item(Key={"pk": pk, "sk": "META"})
    if resp.get("Item"):
        return

    hotspots = load_hotspots_map()
    shelters = load_static_json("shelters.json")
    vehicles = load_static_json("vehicles.json")

    try:
        tbl.put_item(
            Item={"pk": pk, "sk": "META", "lastPlanVersion": 0},
            ConditionExpression=Attr("pk").not_exists(),
        )
    except tbl.meta.client.exceptions.ConditionalCheckFailedException:
        return

    for sh in shelters:
        tbl.put_item(
            Item={
                "pk": pk,
                "sk": f"SHELTER#{sh['id']}",
                "id": sh["id"],
                "name": sh["name"],
                "lat": to_dynamodb_num(sh["lat"]),
                "lng": to_dynamodb_num(sh["lng"]),
                "bedsTotal": int(sh["beds"]),
                "bedsFree": int(sh["beds"]),
                "tags": list(sh.get("tags", ["general"])),
                "openUntil": sh["openUntil"],
            }
        )

    for veh in vehicles:
        depot = hotspots[veh["depotHotspotId"]]
        tbl.put_item(
            Item={
                "pk": pk,
                "sk": f"VEH#{veh['id']}",
                "id": veh["id"],
                "name": veh["name"],
                "capacity": int(veh["capacity"]),
                "lat": to_dynamodb_num(depot["lat"]),
                "lng": to_dynamodb_num(depot["lng"]),
                "hotspotId": depot["id"],
                "onboard": [],
                "status": "IDLE",
            }
        )

    tbl.put_item(
        Item={
            "pk": pk,
            "sk": "PLAN",
            "version": 0,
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
    )
