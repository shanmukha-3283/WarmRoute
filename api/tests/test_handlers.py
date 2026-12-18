"""Unit tests for API handlers using an in-memory DynamoDB table double."""

from __future__ import annotations

import json
from types import SimpleNamespace

from api import pins as pins_mod
from api import shelters as shelters_mod
from api import solver_handler as solver_mod
from api import state as state_mod
from api import vehicles as vehicles_mod


class _CondFailed(Exception):
    pass


class _InMemoryTable:
    def __init__(self):
        self.items: dict[tuple[str, str], dict] = {}
        self.meta = SimpleNamespace(
            client=SimpleNamespace(
                exceptions=SimpleNamespace(ConditionalCheckFailedException=_CondFailed)
            )
        )

    def get_item(self, Key: dict):
        item = self.items.get((Key["pk"], Key["sk"]))
        return {"Item": dict(item)} if item else {}

    def put_item(self, Item: dict, ConditionExpression=None):
        key = (Item["pk"], Item["sk"])
        if ConditionExpression is not None and key in self.items:
            raise _CondFailed("exists")
        self.items[key] = dict(Item)

    def update_item(
        self,
        Key: dict,
        UpdateExpression: str,
        ExpressionAttributeValues: dict,
        ExpressionAttributeNames: dict | None = None,
        ReturnValues: str | None = None,
        **_kwargs,
    ):
        key = (Key["pk"], Key["sk"])
        item = dict(self.items.get(key, {}))
        names = ExpressionAttributeNames or {}
        # Simple SET parser for test double
        expr = UpdateExpression.removeprefix("SET ").strip()
        for part in expr.split(","):
            lhs, rhs = [x.strip() for x in part.split("=", 1)]
            attr = names.get(lhs, lhs)
            item[attr] = ExpressionAttributeValues[rhs]
        self.items[key] = item
        if ReturnValues == "ALL_NEW":
            return {"Attributes": dict(item)}
        return {}

    def query(self, **_kwargs):
        return {"Items": [dict(v) for v in self.items.values()]}


def test_create_pin_and_state_since(monkeypatch) -> None:
    tbl = _InMemoryTable()
    monkeypatch.setattr(pins_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(state_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(vehicles_mod, "get_table", lambda: tbl)

    # Create valid pin
    resp = pins_mod.handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(
                {
                    "hotspotId": "H001",
                    "headcount": 2,
                    "urgency": 3,
                    "needs": ["medical"],
                }
            ),
        }
    )
    assert resp["statusCode"] == 201
    created = json.loads(resp["body"])
    assert created["hotspotId"] == "H001"
    assert created["planVersion"] == 0

    # Invalid hotspot rejected
    bad = pins_mod.handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(
                {"hotspotId": "NOPE", "headcount": 2, "urgency": 2, "needs": []}
            ),
        }
    )
    assert bad["statusCode"] == 400

    # State unchanged when since=0
    st_unchanged = state_mod.handler({"queryStringParameters": {"since": "0"}})
    assert json.loads(st_unchanged["body"]) == {"unchanged": True, "planVersion": 0}

    # Full state when since omitted
    st_full = state_mod.handler({})
    full_body = json.loads(st_full["body"])
    assert len(full_body["pins"]) == 1
    assert len(full_body["vehicles"]) == 4
    assert len(full_body["shelters"]) == 4

    # Update vehicle status
    v_resp = vehicles_mod.handler(
        {
            "pathParameters": {"id": "V1"},
            "body": json.dumps({"status": "EN_ROUTE", "hotspotId": "H002"}),
        }
    )
    assert v_resp["statusCode"] == 200
    assert json.loads(v_resp["body"])["hotspotId"] == "H002"

    # Run stream-triggered solver and confirm planVersion increments conditionally
    monkeypatch.setattr(solver_mod, "get_table", lambda: tbl)
    res = solver_mod.handler({"Records": [{"eventName": "INSERT"}]})
    assert res["processed"] == 1
    assert res["planVersion"] == 1

    st_after = json.loads(state_mod.handler({})["body"])
    assert st_after["planVersion"] == 1
    assert st_after["plan"]["version"] == 1
    assert len(st_after["plan"]["explanations"]) >= 1


def test_shelter_bed_update_and_blanket_outcome(monkeypatch) -> None:
    tbl = _InMemoryTable()
    monkeypatch.setattr(pins_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(shelters_mod, "get_table", lambda: tbl)

    # Create a pin and mark BLANKET_DROPPED
    create_resp = pins_mod.handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(
                {"hotspotId": "H001", "headcount": 1, "urgency": 2, "needs": ["blanket"]}
            ),
        }
    )
    pin_id = json.loads(create_resp["body"])["id"]
    patch_resp = pins_mod.handler(
        {
            "requestContext": {"http": {"method": "PATCH"}},
            "pathParameters": {"id": pin_id},
            "body": json.dumps({"status": "BLANKET_DROPPED", "vehicleId": "V1"}),
        }
    )
    assert patch_resp["statusCode"] == 200
    assert json.loads(patch_resp["body"])["status"] == "BLANKET_DROPPED"

    # Update shelter bed count via deltaBeds and markFull
    sh_dec = shelters_mod.handler(
        {
            "pathParameters": {"id": "S1"},
            "body": json.dumps({"deltaBeds": -3}),
        }
    )
    assert sh_dec["statusCode"] == 200
    sh_body = json.loads(sh_dec["body"])
    assert sh_body["bedsFree"] == sh_body["bedsTotal"] - 3

    sh_full = shelters_mod.handler(
        {
            "pathParameters": {"id": "S1"},
            "body": json.dumps({"markFull": True}),
        }
    )
    assert sh_full["statusCode"] == 200
    assert json.loads(sh_full["body"])["bedsFree"] == 0

