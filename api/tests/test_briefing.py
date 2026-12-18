"""Unit tests for briefing helper with templated fallback."""

from __future__ import annotations

from botocore.exceptions import ClientError

from api.briefing import generate_driver_brief, generate_night_summary


class _ErrBedrock:
    def converse(self, **_kwargs):
        raise ClientError(
            {"Error": {"Code": "ValidationException", "Message": "Operation not allowed"}},
            "Converse",
        )


def test_briefing_templated_fallback() -> None:
    route = {
        "vehicleId": "V1",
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
