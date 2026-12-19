"""Unit tests for Hot-Zone Forecast AI, Driver GPS Location, What-If Copilot, and MCP."""

from __future__ import annotations

import json

from api import agent as agent_mod
from api import forecast as forecast_mod
from api import pins as pins_mod
from api import vehicles as vehicles_mod
from api.tests.test_handlers import _InMemoryTable
import mcp_server


def test_forecast_scoring_and_vehicle_location(monkeypatch) -> None:
    tbl = _InMemoryTable()
    monkeypatch.setattr(vehicles_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(forecast_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(
        forecast_mod,
        "fetch_delhi_weather",
        lambda: {"tempC": 5.5, "minTempC": 4.5, "windKmh": 11.0, "source": "test"},
    )

    loc_resp = vehicles_mod.handler(
        {
            "rawPath": "/vehicles/V1/location",
            "pathParameters": {"id": "V1"},
            "body": json.dumps({"lat": 28.6419, "lng": 77.2194}),
        }
    )
    assert loc_resp["statusCode"] == 200
    loc_body = json.loads(loc_resp["body"])
    assert loc_body["lat"] == 28.6419
    assert loc_body["hotspotId"] != ""

    fc_resp = forecast_mod.handler({})
    assert fc_resp["statusCode"] == 200
    fc_body = json.loads(fc_resp["body"])
    assert len(fc_body["hotZones"]) == 8
    assert fc_body["hotZones"][0]["riskScore"] >= fc_body["hotZones"][-1]["riskScore"]
    assert fc_body["recommendedStaging"] is not None


def test_what_if_copilot_and_mcp_rpc(monkeypatch) -> None:
    tbl = _InMemoryTable()
    monkeypatch.setattr(pins_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(agent_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(mcp_server, "get_table", lambda: tbl)

    pins_mod.handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(
                {"hotspotId": "H001", "headcount": 2, "urgency": 3, "needs": ["medical"]}
            ),
        }
    )

    ask_resp = agent_mod.handler(
        {
            "rawPath": "/agent/ask",
            "requestContext": {"http": {"method": "POST", "path": "/agent/ask"}},
            "body": json.dumps({"question": "What if Kashmere Gate shelter closes?"}),
        }
    )
    assert ask_resp["statusCode"] == 200
    ask_body = json.loads(ask_resp["body"])
    assert "Closing Kashmere Gate" in ask_body["scenario"]
    assert "OR-Tools" in ask_body["answer"]

    list_reply = mcp_server.handle_rpc({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert list_reply is not None
    assert len(list_reply["result"]["tools"]) == 4

    call_reply = mcp_server.handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "warmroute_simulate_what_if",
                "arguments": {"question": "What if V1 goes offline?"},
            },
        }
    )
    assert call_reply is not None
    text = call_reply["result"]["content"][0]["text"]
    assert "Taking Van Alpha (V1) offline" in text


def test_pii_redaction_and_forecast_enhancements(monkeypatch) -> None:
    from api.common import redact_pii
    from solver.travel import traffic_multiplier_for_hour

    cleaned, hit = redact_pii(
        "Call +91 9876543210 or mail help@example.org ID 1234 5678 9012"
    )
    assert hit is True
    assert "9876543210" not in cleaned
    assert "help@example.org" not in cleaned
    assert "1234 5678 9012" not in cleaned
    assert "[REDACTED_PHONE]" in cleaned
    assert "[REDACTED_EMAIL]" in cleaned
    assert "[REDACTED_ID]" in cleaned

    assert forecast_mod.compute_wind_chill_c(6.0, 12.0) < 6.0
    assert forecast_mod.is_foggy(45, 70.0, 12.0) is True
    assert traffic_multiplier_for_hour(2) == 0.90
    assert traffic_multiplier_for_hour(19) == 1.28

    tbl = _InMemoryTable()
    monkeypatch.setattr(pins_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(forecast_mod, "get_table", lambda: tbl)
    monkeypatch.setattr(
        forecast_mod,
        "fetch_delhi_weather",
        lambda: {
            "tempC": 6.0,
            "feelsLikeC": 3.5,
            "minTempC": 4.0,
            "windKmh": 12.0,
            "humidity": 90.0,
            "weatherCode": 45,
            "fog": True,
            "source": "test",
        },
    )
    pin_resp = pins_mod.handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(
                {
                    "hotspotId": "H001",
                    "headcount": 2,
                    "urgency": 3,
                    "rawMessage": "3 log station ke paas call 9876543210",
                }
            ),
        }
    )
    assert pin_resp["statusCode"] == 201
    pin_body = json.loads(pin_resp["body"])
    assert pin_body["piiRedacted"] is True
    assert "9876543210" not in pin_body["rawMessage"]

    fc_body = json.loads(forecast_mod.handler({})["body"])
    assert fc_body["monteCarlo"]["trials"] == 200
    assert fc_body["monteCarlo"]["stagingConfidence"] > 0
    assert "trafficMultiplier" in fc_body
