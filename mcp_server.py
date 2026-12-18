"""Lightweight Model Context Protocol (MCP) stdio server for WarmRoute dispatch tools."""

from __future__ import annotations

import json
import sys
from typing import Any

from api.agent import run_agent_cycle, simulate_what_if
from api.forecast import compute_hot_zones, fetch_delhi_weather
from api.state import handler as state_handler
from api.common import get_table, load_city_items, load_static_json

TOOLS: list[dict[str, Any]] = [
    {
        "name": "warmroute_get_state",
        "description": "Read active pins, patrol vans, shelters, and current OR-Tools routes.",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "warmroute_forecast_hot_zones",
        "description": "Compute next-2-hour cold-exposure Hot-Zone risk scores across Delhi hotspots.",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "warmroute_simulate_what_if",
        "description": "Run a sandboxed OR-Tools What-If dispatch scenario without modifying DynamoDB.",
        "inputSchema": {
            "type": "object",
            "properties": {"question": {"type": "string"}},
            "required": ["question"],
        },
    },
    {
        "name": "warmroute_run_agent",
        "description": "Run the WarmRoute agentic coordinator cycle to inspect duplicate clusters and overflow.",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
]


def call_tool(name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
    """Execute a registered WarmRoute MCP tool cleanly."""
    args = arguments or {}
    if name == "warmroute_get_state":
        resp = state_handler({})
        return json.loads(resp["body"])
    if name == "warmroute_forecast_hot_zones":
        tbl = get_table()
        hotspots = load_static_json("hotspots.json")
        weather = fetch_delhi_weather()
        zones = compute_hot_zones(hotspots, load_city_items(tbl), weather)[:8]
        return {"weather": weather, "hotZones": zones}
    if name == "warmroute_simulate_what_if":
        question = str(args.get("question", "Live fleet snapshot"))
        return simulate_what_if(get_table(), question)
    if name == "warmroute_run_agent":
        return run_agent_cycle(table=get_table())
    raise ValueError(f"Unknown MCP tool: {name}")


def handle_rpc(msg: dict[str, Any]) -> dict[str, Any] | None:
    """Process one JSON-RPC 2.0 MCP message."""
    rpc_id = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "serverInfo": {"name": "warmroute-mcp", "version": "1.0.0"},
                "capabilities": {"tools": {}},
            },
        }
    if method == "notifications/initialized":
        return None
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rpc_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        try:
            data = call_tool(str(params.get("name", "")), params.get("arguments"))
            return {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {"content": [{"type": "text", "text": json.dumps(data)}]},
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "error": {"code": -32000, "message": str(exc)},
            }
    return {
        "jsonrpc": "2.0",
        "id": rpc_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def main() -> int:
    for line in sys.stdin:
        raw = line.strip()
        if not raw:
            continue
        req = json.loads(raw)
        reply = handle_rpc(req)
        if reply is not None:
            sys.stdout.write(json.dumps(reply) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
