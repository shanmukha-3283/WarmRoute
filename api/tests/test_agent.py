"""Unit tests for the Agentic Patrol Coordinator."""

from __future__ import annotations

import json

from api import agent as agent_mod
from api import pins as pins_mod
from api.tests.test_handlers import _InMemoryTable


def test_agent_detects_duplicates_and_executes_approval(monkeypatch) -> None:
    tbl = _InMemoryTable()
    monkeypatch.setattr(pins_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(agent_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(agent_mod, "_maybe_refine_with_bedrock", lambda props, bedrock_client=None: (props, "deterministic_agent"))

    # Create two pins at the exact same hotspot H001
    for headcount in (2, 1):
        resp = pins_mod.handler(
            {
                "requestContext": {"http": {"method": "POST"}},
                "body": json.dumps(
                    {
                        "hotspotId": "H001",
                        "headcount": headcount,
                        "urgency": 2,
                        "needs": ["blanket"],
                    }
                ),
            }
        )
        assert resp["statusCode"] == 201

    get_resp = agent_mod.handler({"requestContext": {"http": {"method": "GET"}}})
    assert get_resp["statusCode"] == 200
    body = json.loads(get_resp["body"])
    assert body["engine"] == "deterministic_agent"
    assert len(body["trace"]) >= 4
    merge_prop = next((p for p in body["proposals"] if p["kind"] == "MERGE_DUPLICATES"), None)
    assert merge_prop is not None
    assert merge_prop["status"] == "PENDING"
    assert merge_prop["payload"]["mergedHeadcount"] == 3

    # Approve merge action
    act_resp = agent_mod.handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "pathParameters": {"id": merge_prop["id"]},
            "body": json.dumps({"decision": "APPROVE"}),
        }
    )
    assert act_resp["statusCode"] == 200
    act_body = json.loads(act_resp["body"])
    updated_prop = next(p for p in act_body["proposals"] if p["id"] == merge_prop["id"])
    assert updated_prop["status"] == "APPROVED"
    dup_id = merge_prop["payload"]["duplicatePinIds"][0]
    assert tbl.items[("CITY#delhi", f"PIN#{dup_id}")]["status"] == "CANCELLED"
