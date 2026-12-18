"""Unit tests for briefing helper with templated fallback and EventBridge payload."""

from __future__ import annotations

from types import SimpleNamespace
from botocore.exceptions import ClientError

from api.briefing import build_briefing_payload, generate_driver_brief, generate_night_summary


class _CondFailed(Exception):
    pass


class _LocalMemTable:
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

    def query(self, **_kwargs):
        return {"Items": [dict(v) for v in self.items.values()]}


class _ErrBedrock:
    def converse(self, **_kwargs):
        raise ClientError(
            {"Error": {"Code": "ValidationException", "Message": "Operation not allowed"}},
            "Converse",
        )


def test_briefing_templated_fallback() -> None:
    route = {
        "vehicleId": "V1",
        "totalMinutes": 24,
        "stops": [
            {"type": "pickup", "pinId": "P1", "hotspotId": "H001", "etaMinutes": 7}
        ],
    }
    hotspots = {"H001": {"name": "New Delhi Railway Station"}}
    brief = generate_driver_brief(route, "Van Alpha", hotspots, _ErrBedrock())
    assert brief.vehicleId == "V1"
    assert len(brief.text.split()) <= 40
    assert "New Delhi Railway Station" in brief.text

    summary = generate_night_summary(
        [{"status": "DELIVERED", "headcount": 3}],
        {"unserved": []},
        _ErrBedrock(),
    )
    assert "1 pins logged" in summary.summary


def test_build_briefing_payload_persists_to_table() -> None:
    tbl = _LocalMemTable()
    payload = build_briefing_payload(table=tbl, use_bedrock=False)
    assert "briefs" in payload
    assert "nightReport" in payload
    assert "awsTelemetry" in payload
    assert ("CITY#delhi", "BRIEFING#LATEST") in tbl.items
