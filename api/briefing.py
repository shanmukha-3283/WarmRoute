"""Optional briefing helper & Lambda handler (direct Bedrock with templated fallback)."""

from __future__ import annotations

import json
import os
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, Field, ValidationError

from api.common import (
    ensure_city_initialized,
    from_dynamodb,
    get_table,
    json_response,
    load_city_items,
    load_hotspots_map,
)

BEDROCK_REGION = os.environ.get("BEDROCK_REGION", os.environ.get("AWS_REGION", "us-east-1"))
BEDROCK_MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "us.amazon.nova-lite-v1:0")


class DriverBrief(BaseModel):
    """Schema-validated short driver brief (<= 40 words)."""

    vehicleId: str
    text: str = Field(min_length=5, max_length=260)


class NightReport(BaseModel):
    """Schema-validated coordinator end-of-night summary."""

    summary: str = Field(min_length=10, max_length=800)


def _templated_driver_brief(
    route: dict[str, Any],
    vehicle_name: str,
    hotspots: dict[str, dict[str, Any]],
) -> DriverBrief:
    stops = route.get("stops", [])
    if not stops:
        return DriverBrief(
            vehicleId=route["vehicleId"],
            text=f"{vehicle_name}: standby at current position. No stops assigned.",
        )
    first = stops[0]
    loc = (
        hotspots.get(first.get("hotspotId", ""), {}).get("name", first.get("hotspotId"))
        if first["type"] == "pickup"
        else first.get("shelterId", "shelter")
    )
    text = (
        f"{vehicle_name}: {len(stops)} stops queued. "
        f"Next {first['type']} at {loc} in {first['etaMinutes']} min."
    )
    words = text.split()
    return DriverBrief(vehicleId=route["vehicleId"], text=" ".join(words[:40]))


def _templated_night_summary(
    pins: list[dict[str, Any]],
    plan: dict[str, Any] | None,
) -> NightReport:
    total_pins = len(pins)
    delivered = sum(1 for p in pins if p.get("status") == "DELIVERED")
    unserved = len((plan or {}).get("unserved", []))
    total_people = sum(int(p.get("headcount", 0)) for p in pins)
    return NightReport(
        summary=(
            f"Night summary: {total_pins} pins logged ({total_people} people), "
            f"{delivered} delivered, {unserved} unserved in current plan."
        )
    )


def generate_driver_brief(
    route: dict[str, Any],
    vehicle_name: str,
    hotspots: dict[str, dict[str, Any]],
    bedrock_client: Any | None = None,
) -> DriverBrief:
    """Produce a <=40 word driver brief via Bedrock Converse, with templated fallback."""
    fallback = _templated_driver_brief(route, vehicle_name, hotspots)
    if bedrock_client is None:
        return fallback

    stops = route.get("stops", [])
    if not stops:
        return fallback

    prompt = (
        f"Write a calm operational radio brief (max 35 words) for {vehicle_name}. "
        f"Stops JSON: {json.dumps(stops[:4])}"
    )
    try:
        resp = bedrock_client.converse(
            modelId=BEDROCK_MODEL_ID,
            messages=[{"role": "user", "content": [{"text": prompt}]}],
            inferenceConfig={"maxTokens": 96, "temperature": 0.2},
        )
        text = (
            resp.get("output", {})
            .get("message", {})
            .get("content", [{}])[0]
            .get("text", "")
            .strip()
        )
        if len(text.split()) > 40:
            text = " ".join(text.split()[:40])
        return DriverBrief.model_validate({"vehicleId": route["vehicleId"], "text": text})
    except (BotoCoreError, ClientError, ValidationError, IndexError, KeyError):
        return fallback


def generate_night_summary(
    pins: list[dict[str, Any]],
    plan: dict[str, Any] | None,
    bedrock_client: Any | None = None,
) -> NightReport:
    """Generate coordinator end-of-night report using only table counts, with fallback."""
    fallback = _templated_night_summary(pins, plan)
    if bedrock_client is None:
        return fallback

    stats = {
        "totalPins": len(pins),
        "deliveredPins": sum(1 for p in pins if p.get("status") == "DELIVERED"),
        "openPins": sum(1 for p in pins if p.get("status") in ("OPEN", "ASSIGNED")),
        "totalPeople": sum(int(p.get("headcount", 0)) for p in pins),
        "unservedCount": len((plan or {}).get("unserved", [])),
    }
    try:
        resp = bedrock_client.converse(
            modelId=BEDROCK_MODEL_ID,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "text": (
                                "Summarize this NGO cold-wave shift in 2 short sentences "
                                f"using only these numbers: {json.dumps(stats)}"
                            )
                        }
                    ],
                }
            ],
            inferenceConfig={"maxTokens": 160, "temperature": 0.2},
        )
        text = (
            resp.get("output", {})
            .get("message", {})
            .get("content", [{}])[0]
            .get("text", "")
            .strip()
        )
        return NightReport.model_validate({"summary": text})
    except (BotoCoreError, ClientError, ValidationError, IndexError, KeyError):
        return fallback


def handler(_event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Generate briefs and end-of-night summary on demand."""
    table = get_table()
    ensure_city_initialized(table)
    items = load_city_items(table)
    hotspots = load_hotspots_map()

    pins = [from_dynamodb(i) for i in items if str(i.get("sk", "")).startswith("PIN#")]
    vehicles = {
        i["id"]: i for i in items if str(i.get("sk", "")).startswith("VEH#")
    }
    plan = next((i for i in items if i.get("sk") == "PLAN"), None)

    client = boto3.client(
        "bedrock-runtime",
        region_name=BEDROCK_REGION,
        config=Config(connect_timeout=2, read_timeout=6, retries={"max_attempts": 1}),
    )

    briefs = []
    for route in (plan or {}).get("routes", []):
        vname = vehicles.get(route["vehicleId"], {}).get("name", route["vehicleId"])
        briefs.append(generate_driver_brief(route, vname, hotspots, client).model_dump())

    summary = generate_night_summary(pins, plan, client).model_dump()
    return json_response(
        200,
        {
            "briefs": briefs,
            "nightReport": summary,
            "planVersion": int((plan or {}).get("version", 0)),
        },
    )
