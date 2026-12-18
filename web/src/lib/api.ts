import { z } from "zod";
import {
  AgentStateSchema,
  BriefingResponseSchema,
  CreatePinInput,
  CreatePinInputSchema,
  ForecastResponseSchema,
  ParseCard,
  ParseCardSchema,
  PinSchema,
  ShelterSchema,
  StateResponseSchema,
  VehicleSchema,
  WhatIfResponseSchema,
} from "./schemas";

const DEFAULT_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

export function getApiBaseUrl(): string {
  if (typeof window !== "undefined") {
    const paramApi = new URLSearchParams(window.location.search).get("api");
    if (paramApi) {
      window.localStorage.setItem("warmroute_api_url", paramApi);
    }
    const override = window.localStorage.getItem("warmroute_api_url");
    if (override && override.trim()) {
      return override.trim().replace(/\/+$/, "");
    }
  }
  return DEFAULT_BASE.trim().replace(/\/+$/, "");
}

async function requestJson<S extends z.ZodTypeAny>(
  path: string,
  init: RequestInit,
  schema: S
): Promise<z.output<S>> {
  const base = getApiBaseUrl();
  if (!base) {
    throw new Error("API URL is not configured (set VITE_API_BASE_URL).");
  }
  const resp = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await resp.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Unexpected response from server (${resp.status}).`);
  }
  if (!resp.ok) {
    const errMsg =
      typeof json === "object" &&
      json !== null &&
      "error" in json &&
      typeof (json as { error?: { message?: unknown } }).error?.message === "string"
        ? (json as { error: { message: string } }).error.message
        : `Request failed with status ${resp.status}`;
    throw new Error(errMsg);
  }
  return schema.parse(json);
}

export async function fetchState(
  sinceVersion: number | null
): Promise<z.output<typeof StateResponseSchema>> {
  const qs = sinceVersion !== null ? `?since=${sinceVersion}` : "";
  return requestJson(`/state${qs}`, { method: "GET" }, StateResponseSchema);
}

export async function parseReportMessage(
  message: string,
  lat?: number,
  lng?: number
): Promise<ParseCard> {
  const payload: Record<string, unknown> = { message: message.trim() };
  if (typeof lat === "number" && typeof lng === "number") {
    payload.lat = lat;
    payload.lng = lng;
  }
  return requestJson(
    "/reports/parse",
    { method: "POST", body: JSON.stringify(payload) },
    ParseCardSchema
  );
}

export async function createPin(input: CreatePinInput) {
  const validated = CreatePinInputSchema.parse(input);
  return requestJson(
    "/pins",
    { method: "POST", body: JSON.stringify(validated) },
    PinSchema.extend({ planVersion: z.number().int() })
  );
}

export async function updatePinStatus(
  pinId: string,
  status: "PICKED_UP" | "DELIVERED" | "CANCELLED" | "BLANKET_DROPPED" | "NOT_FOUND",
  vehicleId?: string
) {
  return requestJson(
    `/pins/${encodeURIComponent(pinId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(vehicleId ? { status, vehicleId } : { status }),
    },
    PinSchema.extend({ planVersion: z.number().int() })
  );
}

export async function updateShelterBeds(
  shelterId: string,
  payload: { deltaBeds?: number; bedsFree?: number; markFull?: boolean }
) {
  return requestJson(
    `/shelters/${encodeURIComponent(shelterId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
    ShelterSchema.extend({ planVersion: z.number().int() })
  );
}

export async function updateVehicleStatus(
  vehicleId: string,
  status: "IDLE" | "EN_ROUTE" | "OFFLINE",
  hotspotId?: string
) {
  return requestJson(
    `/vehicles/${encodeURIComponent(vehicleId)}/status`,
    {
      method: "POST",
      body: JSON.stringify(hotspotId ? { status, hotspotId } : { status }),
    },
    VehicleSchema.extend({ planVersion: z.number().int() })
  );
}

export async function triggerSurge(count = 6) {
  return requestJson(
    "/sim/surge",
    { method: "POST", body: JSON.stringify({ count }) },
    z.object({ created: z.number().int(), planVersion: z.number().int() })
  );
}

export async function triggerReplay(nightId = "delhi-coldwave-01") {
  return requestJson(
    "/sim/replay",
    { method: "POST", body: JSON.stringify({ nightId }) },
    z.object({ scheduled: z.number().int(), planVersion: z.number().int() })
  );
}

export async function triggerReset() {
  return requestJson(
    "/sim/reset",
    { method: "POST", body: "{}" },
    z.object({ ok: z.boolean(), planVersion: z.number().int() })
  );
}

export async function fetchBriefing() {
  return requestJson("/briefing", { method: "GET" }, BriefingResponseSchema);
}

export async function fetchAgentState() {
  return requestJson("/agent", { method: "GET" }, AgentStateSchema);
}

export async function decideAgentAction(
  proposalId: string,
  decision: "APPROVE" | "DISMISS"
) {
  return requestJson(
    `/agent/actions/${encodeURIComponent(proposalId)}`,
    { method: "POST", body: JSON.stringify({ decision }) },
    AgentStateSchema
  );
}

export async function updateVehicleLocation(
  vehicleId: string,
  lat: number,
  lng: number
) {
  return requestJson(
    `/vehicles/${encodeURIComponent(vehicleId)}/location`,
    { method: "POST", body: JSON.stringify({ lat, lng }) },
    VehicleSchema.extend({ planVersion: z.number().int() })
  );
}

export async function fetchForecast() {
  return requestJson("/forecast", { method: "GET" }, ForecastResponseSchema);
}

export async function askDispatchAgent(question: string) {
  return requestJson(
    "/agent/ask",
    { method: "POST", body: JSON.stringify({ question }) },
    WhatIfResponseSchema
  );
}
