"""Smoke test for synthetic night simulator."""

from __future__ import annotations

from sim.night import simulate_night


def test_simulate_single_night_greedy_and_solver() -> None:
    g = simulate_night(seed=7, strategy="greedy")
    s = simulate_night(seed=7, strategy="solver")
    assert 20 <= g.total_pins <= 60
    assert g.total_pins == s.total_pins
    assert g.km_driven >= 0.0
    assert s.km_driven >= 0.0
