"""WebSocket connection lifecycle and EventBridge plan-update broadcast handler."""

from __future__ import annotations

import json
import os
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from api.common import city_pk, get_table, now_iso, ttl_epoch

WS_ENDPOINT = os.environ.get("WS_ENDPOINT", "")
_apigw_mgmt = None


def _get_mgmt_client(endpoint_url: str | None = None):
    global _apigw_mgmt
    target = endpoint_url or WS_ENDPOINT
    if not target:
        return None
    if _apigw_mgmt is None:
        _apigw_mgmt = boto3.client("apigatewaymanagementapi", endpoint_url=target)
    return _apigw_mgmt


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """Handle API Gateway WebSocket $connect/$disconnect or EventBridge WarmRoutePlanUpdated."""
    req_ctx = event.get("requestContext") or {}
    route_key = req_ctx.get("routeKey")
    conn_id = req_ctx.get("connectionId")
    table = get_table()

    if route_key == "$connect" and conn_id:
        table.put_item(
            Item={
                "pk": city_pk(),
                "sk": f"WS#CONN#{conn_id}",
                "connectionId": conn_id,
                "connectedAt": now_iso(),
                "ttl": ttl_epoch(12),
            }
        )
        return {"statusCode": 200, "body": "connected"}

    if route_key == "$disconnect" and conn_id:
        table.delete_item(Key={"pk": city_pk(), "sk": f"WS#CONN#{conn_id}"})
        return {"statusCode": 200, "body": "disconnected"}

    # EventBridge WarmRoutePlanUpdated broadcast
    detail = event.get("detail") or {}
    payload = json.dumps(
        {
            "type": "plan_updated",
            "planVersion": detail.get("planVersion"),
            "solveMs": detail.get("solveMs"),
            "unservedCount": detail.get("unservedCount"),
        }
    ).encode("utf-8")

    client = _get_mgmt_client()
    if client is None:
        return {"statusCode": 200, "body": "no_ws_endpoint"}

    resp = table.query(
        KeyConditionExpression=Key("pk").eq(city_pk()) & Key("sk").begins_with("WS#CONN#")
    )
    sent = 0
    for item in resp.get("Items", []):
        cid = item.get("connectionId")
        if not cid:
            continue
        try:
            client.post_to_connection(ConnectionId=cid, Data=payload)
            sent += 1
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code")
            if code == "GoneException":
                table.delete_item(Key={"pk": city_pk(), "sk": f"WS#CONN#{cid}"})
    return {"statusCode": 200, "body": json.dumps({"sent": sent})}
