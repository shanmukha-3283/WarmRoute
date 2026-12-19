"""Agentic Patrol Coordinator Lambda (EventBridge + GET /agent + POST /agent/actions/{id})."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import unquote

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, Field, ValidationError

from api.common import (
    CITY_ID,
    city_pk,
    ensure_city_initialized,
    error_response,
    from_dynamodb,
    get_plan_version,
    get_table,
    json_response,
    load_city_items,
    load_hotspots_map,
    load_static_json,
    now_iso,
    parse_body,
    to_dynamodb_num,
)
from solver.greedy import solve_greedy
from solver.models import CityConfig, Pin, Shelter, Vehicle
from solver.travel import haversine_km

BEDROCK_REGION = os.environ.get("BEDROCK_REGION", os.environ.get("AWS_REGION", "us-east-1"))
BEDROCK_MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "us.amazon.nova-lite-v1:0")
ALERT_TOPIC_ARN = os.environ.get("ALERT_TOPIC_ARN", "")

_bedrock_client = None
_sns_client = None


def _get_bedrock_client():
    global _bedrock_client
    if _bedrock_client is None:
        _bedrock_client = boto3.client(
            "bedrock-runtime",
            region_name=BEDROCK_REGION,
            config=Config(connect_timeout=2, read_timeout=4, retries={"max_attempts": 1}),
        )
    return _bedrock_client


def _get_sns_client():
    global _sns_client
    if _sns_client is None:
        _sns_client = boto3.client("sns")
    return _sns_client


class AgentDecisionRequest(BaseModel):
    """Validated input for POST /agent/actions/{id}."""

    decision: Literal["APPROVE", "DISMISS"]


class AskAgentRequest(BaseModel):
    """Validated input for POST /agent/ask (Coordinator What-If Simulator)."""

    question: str = Field(min_length=2, max_length=320)


class AgentProposal(BaseModel):
    """Structured coordinator proposal produced by agent tools."""

    id: str
    kind: Literal[
        "MERGE_DUPLICATES",
        "BLANKET_RELIEF",
        "STANDBY_REPOSITION",
        "MEDICAL_ESCALATION",
    ]
    title: str = Field(min_length=3, max_length=140)
    reason: str = Field(min_length=5, max_length=320)
    actionLabel: str = Field(min_length=2, max_length=60)
    status: Literal["PENDING", "APPROVED", "DISMISSED"] = "PENDING"
    payload: dict[str, Any] = Field(default_factory=dict)


AGENT_TOOL_CONFIG = {
    "tools": [
        {
            "toolSpec": {
                "name": "publish_agent_briefs",
                "description": "Rewrite coordinator action titles and reasons clearly.",
                "inputSchema": {
                    "json": {
                        "type": "object",
                        "properties": {
                            "rewrites": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "id": {"type": "string"},
                                        "title": {"type": "string"},
                                        "reason": {"type": "string"},
                                    },
                                    "required": ["id", "title", "reason"],
                                },
                            }
                        },
                        "required": ["rewrites"],
                    }
                },
            }
        }
    ],
    "toolChoice": {"tool": {"name": "publish_agent_briefs"}},
}


def _age_minutes(reported_at: str, now_dt: datetime) -> int:
    if not reported_at:
        return 0
    try:
        dt = datetime.fromisoformat(reported_at.replace("Z", "+00:00"))
        return max(0, int((now_dt - dt).total_seconds() // 60))
    except ValueError:
        return 0


def _detect_proposals(
    items: list[dict[str, Any]],
    hotspots: dict[str, dict[str, Any]],
    now_dt: datetime | None = None,
) -> tuple[list[AgentProposal], list[str], int]:
    now_val = now_dt or datetime.now(timezone.utc)
    pins: list[dict[str, Any]] = []
    vehicles: list[dict[str, Any]] = []
    shelters: list[dict[str, Any]] = []
    plan: dict[str, Any] = {}
    plan_version = 0

    for raw in items:
        item = from_dynamodb(raw)
        sk = str(item.get("sk", ""))
        if sk == "META":
            plan_version = int(item.get("lastPlanVersion", 0))
        elif sk == "PLAN":
            plan = item
        elif sk.startswith("PIN#"):
            pins.append(item)
        elif sk.startswith("VEH#"):
            vehicles.append(item)
        elif sk.startswith("SHELTER#"):
            shelters.append(item)

    active_pins = [
        p for p in pins if p.get("status") in ("OPEN", "ASSIGNED", "PICKED_UP")
    ]
    open_or_assigned = [p for p in active_pins if p.get("status") in ("OPEN", "ASSIGNED")]
    total_free_beds = sum(int(s.get("bedsFree", 0)) for s in shelters)
    routes = plan.get("routes", [])
    unserved_ids = list(plan.get("unserved", []))

    trace: list[str] = [
        f"Observed {len(active_pins)} active pins, {total_free_beds} free beds, and {len(vehicles)} vans."
    ]
    proposals: list[AgentProposal] = []

    # Tool 1: Duplicate same-hotspot cluster check
    by_hotspot: dict[str, list[dict[str, Any]]] = {}
    for p in open_or_assigned:
        by_hotspot.setdefault(str(p.get("hotspotId", "")), []).append(p)
    dup_clusters = 0
    for hid, group in sorted(by_hotspot.items()):
        if len(group) >= 2:
            dup_clusters += 1
            group.sort(key=lambda x: str(x.get("reportedAt", "")))
            hs_name = hotspots.get(hid, {}).get("name", hid)
            total_hc = min(50, sum(int(g.get("headcount", 1)) for g in group))
            merged_needs = sorted(
                {str(n) for g in group for n in g.get("needs", [])}
            )
            max_urg = max(int(g.get("urgency", 2)) for g in group)
            proposals.append(
                AgentProposal(
                    id=f"merge:{hid}",
                    kind="MERGE_DUPLICATES",
                    title=f"Merge {len(group)} duplicate pins at {hs_name}",
                    reason=(
                        f"{len(group)} active reports share {hs_name} ({total_hc} total people). "
                        f"Combining them avoids sending two vans to the same stop."
                    ),
                    actionLabel=f"Merge {len(group)} Pins",
                    payload={
                        "hotspotId": hid,
                        "primaryPinId": str(group[0].get("id")),
                        "duplicatePinIds": [str(g.get("id")) for g in group[1:]],
                        "mergedHeadcount": total_hc,
                        "mergedUrgency": max_urg,
                        "mergedNeeds": merged_needs,
                    },
                )
            )
    trace.append(f"Checked duplicate hotspot clusters: {dup_clusters} cluster(s) found.")

    # Tool 2: Unserved overflow -> Blanket Relief dispatch
    if unserved_ids:
        unserved_pins = [p for p in open_or_assigned if str(p.get("id")) in unserved_ids]
        target_ids = [str(p.get("id")) for p in unserved_pins[:4]] or unserved_ids[:4]
        people_waiting = sum(int(p.get("headcount", 1)) for p in unserved_pins) or len(target_ids)
        proposals.append(
            AgentProposal(
                id=f"blanket:v{plan_version}",
                kind="BLANKET_RELIEF",
                title=f"Switch {len(target_ids)} overflow pin(s) to Blanket Relief",
                reason=(
                    f"{len(unserved_ids)} pin(s) ({people_waiting} people) exceed current van/bed capacity "
                    f"({total_free_beds} beds free). Dispatch blanket-drop run instead of leaving them unserved."
                ),
                actionLabel="Mark Blanket Relief",
                payload={"pinIds": target_ids},
            )
        )
    trace.append(f"Checked unserved overflow: {len(unserved_ids)} unserved pin(s).")

    # Tool 3: Standby van pre-positioning when demand clusters outside idle depots
    routed_vehs = {str(r.get("vehicleId")) for r in routes if r.get("stops")}
    idle_vehs = [
        v
        for v in sorted(vehicles, key=lambda x: str(x.get("id", "")))
        if v.get("status") == "IDLE" and str(v.get("id")) not in routed_vehs
    ]
    if idle_vehs and len(open_or_assigned) >= 3:
        best_hid, best_group = max(
            by_hotspot.items(),
            key=lambda kv: sum(int(p.get("urgency", 1)) * int(p.get("headcount", 1)) for p in kv[1]),
        )
        standby = idle_vehs[0]
        if standby.get("hotspotId") != best_hid:
            hs_name = hotspots.get(best_hid, {}).get("name", best_hid)
            proposals.append(
                AgentProposal(
                    id=f"reposition:{standby['id']}:{best_hid}",
                    kind="STANDBY_REPOSITION",
                    title=f"Pre-position {standby.get('name', standby['id'])} near {hs_name}",
                    reason=(
                        f"{standby.get('name', standby['id'])} is standby while {len(best_group)} "
                        f"report(s) cluster at {hs_name}. Staging nearby cuts next-cycle pickup ETA."
                    ),
                    actionLabel=f"Stage {standby.get('name', standby['id'])}",
                    payload={"vehicleId": str(standby["id"]), "hotspotId": best_hid},
                )
            )
    trace.append(f"Checked standby fleet staging: {len(idle_vehs)} idle van(s).")

    # Tool 4: Aging critical / medical pin escalation
    aging_crit = [
        p
        for p in open_or_assigned
        if int(p.get("urgency", 2)) == 3 and _age_minutes(str(p.get("reportedAt", "")), now_val) >= 15
    ]
    for p in aging_crit[:2]:
        pid = str(p.get("id"))
        hid = str(p.get("hotspotId", ""))
        hs_name = hotspots.get(hid, {}).get("name", hid)
        mins = _age_minutes(str(p.get("reportedAt", "")), now_dt or now_val)
        proposals.append(
            AgentProposal(
                id=f"medical:{pid}",
                kind="MEDICAL_ESCALATION",
                title=f"Critical pin waiting {mins}m at {hs_name}",
                reason=(
                    f"{p.get('headcount', 1)} person(s) flagged urgency 3 at {hs_name} "
                    f"for {mins} min. Send SNS partner alert & verify 112 dispatch if medical."
                ),
                actionLabel="Send Urgent Alert",
                payload={"pinId": pid, "hotspotName": hs_name, "ageMin": mins},
            )
        )
    trace.append(f"Checked aging critical pins: {len(aging_crit)} waiting >=15m.")

    return proposals, trace, plan_version


def _maybe_refine_with_bedrock(
    proposals: list[AgentProposal],
    bedrock_client: Any | None = None,
) -> tuple[list[AgentProposal], str]:
    if not proposals:
        return proposals, "deterministic_agent"
    client = bedrock_client or _get_bedrock_client()
    prompt_payload = [
        {"id": p.id, "kind": p.kind, "title": p.title, "reason": p.reason}
        for p in proposals
    ]
    try:
        resp = client.converse(
            modelId=BEDROCK_MODEL_ID,
            system=[
                {
                    "text": (
                        "You refine WarmRoute dispatch coordinator action cards. Keep all numbers "
                        "and place names accurate; make titles concise (<80 chars) and calm."
                    )
                }
            ],
            messages=[
                {
                    "role": "user",
                    "content": [{"text": f"Refine these proposals:\n{json.dumps(prompt_payload)}"}],
                }
            ],
            toolConfig=AGENT_TOOL_CONFIG,
            inferenceConfig={"temperature": 0.1, "maxTokens": 300},
        )
        blocks = resp.get("output", {}).get("message", {}).get("content", [])
        tool_input = None
        for b in blocks:
            if "toolUse" in b and b["toolUse"].get("name") == "publish_agent_briefs":
                tool_input = b["toolUse"].get("input")
                break
        if isinstance(tool_input, dict) and isinstance(tool_input.get("rewrites"), list):
            by_id = {
                str(r["id"]): r
                for r in tool_input["rewrites"]
                if isinstance(r, dict) and "id" in r and "title" in r and "reason" in r
            }
            refined: list[AgentProposal] = []
            for p in proposals:
                upd = by_id.get(p.id)
                if upd:
                    refined.append(
                        p.model_copy(
                            update={
                                "title": str(upd["title"])[:140],
                                "reason": str(upd["reason"])[:320],
                            }
                        )
                    )
                else:
                    refined.append(p)
            return refined, "bedrock_converse"
    except (BotoCoreError, ClientError, ValueError, KeyError, TypeError):
        pass
    return proposals, "deterministic_agent"


def run_agent_cycle(
    table=None,
    bedrock_client: Any | None = None,
    preserve_decisions: bool = True,
) -> dict[str, Any]:
    """Run all observation tools, preserve dismissed/approved flags, persist AGENT#LATEST."""
    tbl = table or get_table()
    ensure_city_initialized(tbl)
    pk = city_pk()
    items = load_city_items(tbl)
    hotspots = load_hotspots_map()

    existing_decisions: dict[str, str] = {}
    audit_log: list[dict[str, Any]] = []
    if preserve_decisions:
        existing_doc = tbl.get_item(Key={"pk": pk, "sk": "AGENT#LATEST"}).get("Item")
        if existing_doc:
            clean_existing = from_dynamodb(existing_doc)
            audit_log = list(clean_existing.get("auditLog", []))[-25:]
            for p in clean_existing.get("proposals", []):
                pid = str(p.get("id", ""))
                st = str(p.get("status", "PENDING"))
                if st in ("APPROVED", "DISMISSED"):
                    existing_decisions[pid] = st

    proposals, trace, plan_version = _detect_proposals(items, hotspots)
    refined, engine = _maybe_refine_with_bedrock(proposals, bedrock_client=bedrock_client)

    final_proposals: list[dict[str, Any]] = []
    for p in refined:
        status = existing_decisions.get(p.id, "PENDING")
        final_proposals.append(p.model_copy(update={"status": status}).model_dump())

    updated_at = now_iso()
    record = {
        "pk": pk,
        "sk": "AGENT#LATEST",
        "planVersion": plan_version,
        "updatedAt": updated_at,
        "engine": engine,
        "trace": trace,
        "proposals": final_proposals,
        "auditLog": audit_log,
    }
    tbl.put_item(Item=record)
    return {k: v for k, v in record.items() if k not in ("pk", "sk")}


def _execute_proposal_action(table, proposal: dict[str, Any], hotspots: dict[str, dict[str, Any]]) -> None:
    pk = city_pk()
    kind = proposal.get("kind")
    payload = proposal.get("payload", {})

    if kind == "MERGE_DUPLICATES":
        primary_id = str(payload.get("primaryPinId", ""))
        dup_ids = [str(x) for x in payload.get("duplicatePinIds", [])]
        if primary_id:
            table.update_item(
                Key={"pk": pk, "sk": f"PIN#{primary_id}"},
                UpdateExpression="SET headcount = :hc, urgency = :u, needs = :nd",
                ExpressionAttributeValues={
                    ":hc": int(payload.get("mergedHeadcount", 1)),
                    ":u": int(payload.get("mergedUrgency", 2)),
                    ":nd": list(payload.get("mergedNeeds", [])),
                },
            )
        for did in dup_ids:
            table.update_item(
                Key={"pk": pk, "sk": f"PIN#{did}"},
                UpdateExpression="SET #s = :st",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={":st": "CANCELLED"},
            )

    elif kind == "BLANKET_RELIEF":
        for pid in payload.get("pinIds", []):
            table.update_item(
                Key={"pk": pk, "sk": f"PIN#{pid}"},
                UpdateExpression="SET #s = :st",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={":st": "BLANKET_DROPPED"},
            )

    elif kind == "STANDBY_REPOSITION":
        vid = str(payload.get("vehicleId", ""))
        hid = str(payload.get("hotspotId", ""))
        hs = hotspots.get(hid)
        if vid and hs:
            table.update_item(
                Key={"pk": pk, "sk": f"VEH#{vid}"},
                UpdateExpression="SET hotspotId = :hid, lat = :lat, lng = :lng",
                ExpressionAttributeValues={
                    ":hid": hid,
                    ":lat": to_dynamodb_num(float(hs["lat"])),
                    ":lng": to_dynamodb_num(float(hs["lng"])),
                },
            )

    elif kind == "MEDICAL_ESCALATION" and ALERT_TOPIC_ARN:
        try:
            _get_sns_client().publish(
                TopicArn=ALERT_TOPIC_ARN,
                Subject=f"WarmRoute {CITY_ID.upper()} Urgent Escalation",
                Message=(
                    f"Coordinator approved urgent escalation for pin {payload.get('pinId')} "
                    f"at {payload.get('hotspotName')} (waiting {payload.get('ageMin')} min)."
                ),
            )
        except (BotoCoreError, ClientError):
            pass


def simulate_what_if(table, question: str) -> dict[str, Any]:
    """Run sandboxed What-If OR-Tools simulation or live fleet lookup without mutating DynamoDB."""
    items = load_city_items(table)
    hotspots = load_hotspots_map()
    raw_cfg = load_static_json("config.json")
    static_shelters = {s["id"]: s for s in load_static_json("shelters.json")}
    cfg = CityConfig(
        city_id=raw_cfg.get("cityId", "delhi"),
        speed_kmh=float(raw_cfg.get("speedKmh", 25.0)),
        detour_factor=float(raw_cfg.get("detourFactor", 1.3)),
        pickup_service_sec=int(raw_cfg.get("pickupServiceSec", 300)),
        dropoff_service_sec=int(raw_cfg.get("dropoffServiceSec", 180)),
        horizon_sec=int(raw_cfg.get("horizonSec", 36000)),
    )

    pins: list[Pin] = []
    vehicles: list[Vehicle] = []
    shelters: list[Shelter] = []
    current_plan: dict[str, Any] = {}
    for raw in items:
        item = from_dynamodb(raw)
        sk = str(item.get("sk", ""))
        if sk == "PLAN":
            current_plan = item
        elif sk.startswith("PIN#") and item.get("status") in ("OPEN", "ASSIGNED", "PICKED_UP"):
            hs = hotspots.get(str(item.get("hotspotId", "")))
            if not hs:
                continue
            pins.append(
                Pin(
                    id=str(item.get("id")),
                    hotspot_id=str(item.get("hotspotId")),
                    lat=float(hs["lat"]),
                    lng=float(hs["lng"]),
                    headcount=int(item.get("headcount", 1)),
                    urgency=int(item.get("urgency", 2)),
                    status=str(item.get("status", "OPEN")),
                    reported_at=str(item.get("reportedAt", "")),
                    needs=tuple(str(n) for n in item.get("needs", [])),
                )
            )
        elif sk.startswith("VEH#"):
            vehicles.append(
                Vehicle(
                    id=str(item.get("id")),
                    name=str(item.get("name", "")),
                    capacity=int(item.get("capacity", 6)),
                    lat=float(item.get("lat", 28.6358)),
                    lng=float(item.get("lng", 77.2245)),
                    hotspot_id=str(item.get("hotspotId", "")),
                    onboard=tuple(str(p) for p in item.get("onboard", [])),
                    status=str(item.get("status", "IDLE")),
                )
            )
        elif sk.startswith("SHELTER#"):
            sid = str(item.get("id"))
            raw_tags = item.get("tags") or static_shelters.get(sid, {}).get("tags") or ["general"]
            shelters.append(
                Shelter(
                    id=sid,
                    name=str(item.get("name", "")),
                    lat=float(item.get("lat", 28.6358)),
                    lng=float(item.get("lng", 77.2245)),
                    beds_free=int(item.get("bedsFree", 0)),
                    beds_total=int(item.get("bedsTotal", 0)),
                    open_until=str(item.get("openUntil", "")),
                    tags=tuple(str(t) for t in raw_tags),
                )
            )

    q = question.lower()
    scenario_note = ""
    sim_shelters = list(shelters)
    sim_vehicles = list(vehicles)

    # Check if user asks about closing a shelter
    if any(w in q for w in ("close", "full", "shut", "band")):
        for idx, sh in enumerate(sim_shelters):
            if sh.id.lower() in q or sh.name.lower().split()[0] in q:
                sim_shelters[idx] = Shelter(
                    id=sh.id,
                    name=sh.name,
                    lat=sh.lat,
                    lng=sh.lng,
                    beds_free=0,
                    beds_total=sh.beds_total,
                    open_until=sh.open_until,
                    tags=sh.tags,
                )
                scenario_note = f"Closing {sh.name} ({sh.id})"
                break

    # Check if user asks about taking a vehicle offline
    if not scenario_note and any(w in q for w in ("offline", "breakdown", "break", "remove")):
        for idx, vh in enumerate(sim_vehicles):
            if vh.id.lower() in q or vh.name.lower() in q or vh.name.lower().replace("van ", "") in q:
                sim_vehicles[idx] = Vehicle(
                    id=vh.id,
                    name=vh.name,
                    capacity=vh.capacity,
                    lat=vh.lat,
                    lng=vh.lng,
                    hotspot_id=vh.hotspot_id,
                    onboard=vh.onboard,
                    status="OFFLINE",
                )
                scenario_note = f"Taking {vh.name} ({vh.id}) offline"
                break

    # Check nearest-van lookup for a named hotspot
    if not scenario_note and any(w in q for w in ("nearest", "closest", "free", "van", "which")):
        target_hs = None
        for hs in hotspots.values():
            name_low = hs["name"].lower()
            if name_low in q or any(tok in q for tok in name_low.split()[:2] if len(tok) > 3):
                target_hs = hs
                break
        if target_hs and sim_vehicles:
            ranked = sorted(
                [v for v in sim_vehicles if v.status != "OFFLINE"],
                key=lambda v: haversine_km(v.lat, v.lng, float(target_hs["lat"]), float(target_hs["lng"])),
            )
            if ranked:
                best = ranked[0]
                km = haversine_km(best.lat, best.lng, float(target_hs["lat"]), float(target_hs["lng"]))
                eta_min = max(1, int(round((km * 1.3 / 25.0) * 60)))
                return {
                    "question": question,
                    "scenario": f"Nearest van lookup for {target_hs['name']}",
                    "answer": (
                        f"{best.name} ({best.id}, {best.status}) is closest to {target_hs['name']}: "
                        f"~{km:.1f} km away (~{eta_min} min road ETA, {len(best.onboard)} onboard / {best.capacity} seats)."
                    ),
                    "metricsDelta": {
                        "unservedCount": int(current_plan.get("metrics", {}).get("unservedCount", 0)),
                        "totalTravelMinutes": int(current_plan.get("metrics", {}).get("totalTravelMinutes", 0)),
                    },
                    "engine": "what_if_simulator",
                }

    if not scenario_note:
        free_beds = sum(s.beds_free for s in shelters)
        active_vehs = sum(1 for v in vehicles if v.status != "OFFLINE")
        return {
            "question": question,
            "scenario": "Live fleet & shelter snapshot",
            "answer": (
                f"Currently {len(pins)} active pin(s), {active_vehs}/{len(vehicles)} vans active, "
                f"and {free_beds} shelter beds free. Ask e.g. 'What if Kashmere Gate shelter closes?' "
                f"or 'Which van is nearest to Anand Vihar?' to simulate impact."
            ),
            "metricsDelta": {
                "unservedCount": int(current_plan.get("metrics", {}).get("unservedCount", 0)),
                "totalTravelMinutes": int(current_plan.get("metrics", {}).get("totalTravelMinutes", 0)),
            },
            "engine": "what_if_simulator",
        }

    try:
        from solver.ortools_pdp import solve_pdp

        sim_plan = solve_pdp(pins, sim_vehicles, sim_shelters, cfg, time_limit_seconds=1)
        solver_name = "OR-Tools"
    except ImportError:
        sim_plan = solve_greedy(pins, sim_vehicles, sim_shelters, cfg)
        solver_name = "Dispatch baseline"
    base_unserved = int(current_plan.get("metrics", {}).get("unservedCount", 0))
    base_mins = int(current_plan.get("metrics", {}).get("totalTravelMinutes", 0))
    d_unserved = sim_plan.metrics.unserved_count - base_unserved
    d_mins = sim_plan.metrics.total_travel_minutes - base_mins

    return {
        "question": question,
        "scenario": scenario_note,
        "answer": (
            f"What-If ({scenario_note}): {solver_name} re-routed {len(pins)} active pin(s) in {sim_plan.metrics.solve_ms} ms. "
            f"Unserved pins would be {sim_plan.metrics.unserved_count} ({d_unserved:+d} vs current), "
            f"total drive time {sim_plan.metrics.total_travel_minutes} min ({d_mins:+d} min vs current)."
        ),
        "metricsDelta": {
            "unservedCount": sim_plan.metrics.unserved_count,
            "totalTravelMinutes": sim_plan.metrics.total_travel_minutes,
            "deltaUnserved": d_unserved,
            "deltaTravelMinutes": d_mins,
        },
        "engine": "what_if_simulator",
    }


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Handle EventBridge/Step Functions triggers, GET /agent, POST /agent/ask, and POST /agent/actions/{id}."""
    table = get_table()
    ensure_city_initialized(table)

    # AWS Step Functions invocation
    if event.get("mode") == "step_functions":
        result = run_agent_cycle(table=table)
        pending = [p for p in result.get("proposals", []) if p.get("status") == "PENDING"]
        medical = [p for p in pending if p.get("kind") == "MEDICAL_ESCALATION"]
        return {
            "planVersion": result.get("planVersion", 0),
            "pendingCount": len(pending),
            "medicalCount": len(medical),
            "summary": f"Checked {len(pending)} pending proposals ({len(medical)} urgent medical).",
        }

    # EventBridge asynchronous trigger
    if event.get("source") == "warmroute.solver" or event.get("source") == "aws.events":
        result = run_agent_cycle(table=table)
        return {"statusCode": 200, "body": json.dumps(result)}

    raw_path = str(
        event.get("rawPath")
        or event.get("requestContext", {}).get("http", {}).get("path")
        or ""
    )
    method = (
        event.get("requestContext", {}).get("http", {}).get("method")
        or event.get("httpMethod")
        or "GET"
    ).upper()
    path_params = event.get("pathParameters") or {}
    raw_action_id = path_params.get("id")
    action_id = unquote(str(raw_action_id)) if raw_action_id else None
    plan_version = get_plan_version(table)

    if method == "POST" and raw_path.endswith("/ask"):
        try:
            ask_req = AskAgentRequest.model_validate(parse_body(event))
        except (ValueError, json.JSONDecodeError, ValidationError) as exc:
            return error_response(400, "INVALID_AGENT_QUERY", str(exc), plan_version)
        return json_response(200, simulate_what_if(table, ask_req.question))

    if method == "POST" and action_id:
        try:
            req = AgentDecisionRequest.model_validate(parse_body(event))
        except (ValueError, json.JSONDecodeError, ValidationError) as exc:
            return error_response(400, "INVALID_AGENT_DECISION", str(exc), plan_version)

        pk = city_pk()
        doc = table.get_item(Key={"pk": pk, "sk": "AGENT#LATEST"}).get("Item")
        if not doc:
            run_agent_cycle(table=table)
            doc = table.get_item(Key={"pk": pk, "sk": "AGENT#LATEST"}).get("Item")
        if not doc:
            return error_response(404, "AGENT_STATE_EMPTY", "No active agent cycle", plan_version)

        clean_doc = from_dynamodb(doc)
        proposals = list(clean_doc.get("proposals", []))
        target = next((p for p in proposals if p.get("id") == action_id), None)
        if not target:
            return error_response(404, "PROPOSAL_NOT_FOUND", f"Proposal {action_id} not found", plan_version)

        hotspots = load_hotspots_map()
        new_status = "APPROVED" if req.decision == "APPROVE" else "DISMISSED"
        if req.decision == "APPROVE" and target.get("status") != "APPROVED":
            _execute_proposal_action(table, target, hotspots)

        for p in proposals:
            if p.get("id") == action_id:
                p["status"] = new_status

        updated_at = now_iso()
        audit_log = list(clean_doc.get("auditLog", []))
        audit_log.append(
            {
                "at": updated_at,
                "proposalId": action_id,
                "kind": str(target.get("kind", "")),
                "title": str(target.get("title", action_id)),
                "decision": req.decision,
            }
        )
        audit_log = audit_log[-25:]
        table.put_item(
            Item={
                "pk": pk,
                "sk": "AGENT#LATEST",
                "planVersion": int(clean_doc.get("planVersion", plan_version)),
                "updatedAt": updated_at,
                "engine": str(clean_doc.get("engine", "deterministic_agent")),
                "trace": list(clean_doc.get("trace", [])),
                "proposals": proposals,
                "auditLog": audit_log,
            }
        )
        return json_response(
            200,
            {
                "planVersion": get_plan_version(table),
                "updatedAt": updated_at,
                "engine": str(clean_doc.get("engine", "deterministic_agent")),
                "trace": list(clean_doc.get("trace", [])),
                "proposals": proposals,
                "auditLog": audit_log,
            },
        )

    # GET /agent
    result = run_agent_cycle(table=table, preserve_decisions=True)
    return json_response(200, result)
