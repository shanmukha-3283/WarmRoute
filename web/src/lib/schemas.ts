import { z } from "zod";

export const HotspotSchema = z.object({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
  lat: z.number(),
  lng: z.number(),
  kind: z.enum(["station", "bus_stand", "market", "flyover", "crossing", "other"]),
});
export type Hotspot = z.infer<typeof HotspotSchema>;

export const PinStatusSchema = z.enum([
  "OPEN",
  "ASSIGNED",
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
  "BLANKET_DROPPED",
  "NOT_FOUND",
]);
export type PinStatus = z.infer<typeof PinStatusSchema>;

export const NeedSchema = z.enum(["medical", "blanket", "food", "child", "elderly"]);
export type Need = z.infer<typeof NeedSchema>;

export const PinSchema = z.object({
  id: z.string(),
  hotspotId: z.string(),
  headcount: z.number().int().min(1).max(50),
  urgency: z.number().int().min(1).max(3),
  needs: z.array(z.string()).default([]),
  status: PinStatusSchema,
  reportedAt: z.string(),
  confirmed: z.boolean().optional().default(true),
  rawMessage: z.string().optional(),
});
export type Pin = z.infer<typeof PinSchema>;

export const VehicleSchema = z.object({
  id: z.string(),
  name: z.string(),
  capacity: z.number().int().min(1),
  lat: z.number(),
  lng: z.number(),
  hotspotId: z.string().default(""),
  onboard: z.array(z.string()).default([]),
  status: z.enum(["IDLE", "EN_ROUTE", "OFFLINE"]),
});
export type Vehicle = z.infer<typeof VehicleSchema>;

export const ShelterSchema = z.object({
  id: z.string(),
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  bedsTotal: z.number().int().min(0),
  bedsFree: z.number().int().min(0),
  openUntil: z.string().default(""),
  tags: z.array(z.string()).default(["general"]),
});
export type Shelter = z.infer<typeof ShelterSchema>;

export const StopSchema = z.object({
  type: z.enum(["pickup", "dropoff"]),
  pinId: z.string(),
  hotspotId: z.string().optional(),
  shelterId: z.string().optional(),
  etaMinutes: z.number().int().min(0),
  loadAfter: z.number().int().min(0),
});
export type Stop = z.infer<typeof StopSchema>;

export const VehicleRouteSchema = z.object({
  vehicleId: z.string(),
  totalMinutes: z.number().int().min(0),
  stops: z.array(StopSchema),
});
export type VehicleRoute = z.infer<typeof VehicleRouteSchema>;

export const ExplanationSchema = z.object({
  pinId: z.string(),
  kind: z.enum(["assigned", "reassigned", "delayed", "dropped"]),
  text: z.string(),
});
export type Explanation = z.infer<typeof ExplanationSchema>;

export const PlanMetricsSchema = z.object({
  objective: z.number(),
  solveMs: z.number(),
  unservedCount: z.number().int(),
  totalTravelMinutes: z.number(),
  routeChurn: z.number().int(),
});
export type PlanMetrics = z.infer<typeof PlanMetricsSchema>;

export const PlanSchema = z.object({
  version: z.number().int().min(0).optional(),
  createdAt: z.string().optional(),
  routes: z.array(VehicleRouteSchema).default([]),
  unserved: z.array(z.string()).default([]),
  metrics: PlanMetricsSchema.default({
    objective: 0,
    solveMs: 0,
    unservedCount: 0,
    totalTravelMinutes: 0,
    routeChurn: 0,
  }),
  explanations: z.array(ExplanationSchema).default([]),
});
export type Plan = z.infer<typeof PlanSchema>;

export const FullStateSchema = z.object({
  planVersion: z.number().int().min(0),
  serverTime: z.string(),
  pins: z.array(PinSchema),
  vehicles: z.array(VehicleSchema),
  shelters: z.array(ShelterSchema),
  plan: PlanSchema,
});
export type FullState = z.infer<typeof FullStateSchema>;

export const UnchangedStateSchema = z.object({
  unchanged: z.literal(true),
  planVersion: z.number().int().min(0),
});

export const StateResponseSchema = z.union([UnchangedStateSchema, FullStateSchema]);

export const CreatePinInputSchema = z.object({
  hotspotId: z.string().min(1, "Select a location"),
  headcount: z.number().int().min(1).max(50),
  urgency: z.number().int().min(1).max(3),
  needs: z.array(NeedSchema).default([]),
  rawMessage: z.string().max(500).optional(),
});
export type CreatePinInput = z.infer<typeof CreatePinInputSchema>;

export const ParseCardSchema = z.object({
  status: z.enum(["ready", "needs_clarification", "fallback"]),
  report: z
    .object({
      headcount: z.number().int().min(1).max(50).optional(),
      headcount_unconfirmed: z.boolean().optional(),
      urgency: z.number().int().min(1).max(3).optional(),
      needs: z.array(z.string()).optional(),
      hotspot_id: z.string().nullable().optional(),
      location_text: z.string().optional(),
      clarifying_question: z.string().nullable().optional(),
      language: z.string().optional(),
      confidence: z
        .object({
          headcount: z.number(),
          urgency: z.number(),
          location: z.number(),
        })
        .optional(),
    })
    .default({}),
  candidates: z
    .array(z.object({ hotspotId: z.string(), name: z.string() }))
    .default([]),
  flags: z.array(z.string()).default([]),
  planVersion: z.number().int().min(0),
});
export type ParseCard = z.infer<typeof ParseCardSchema>;

export const DriverBriefSchema = z.object({
  vehicleId: z.string(),
  text: z.string(),
});
export type DriverBrief = z.infer<typeof DriverBriefSchema>;

export const BriefingResponseSchema = z.object({
  briefs: z.array(DriverBriefSchema).default([]),
  nightReport: z.object({
    summary: z.string(),
  }),
  planVersion: z.number().int().min(0),
  updatedAt: z.string().optional(),
  awsTelemetry: z
    .object({
      tableName: z.string(),
      dataBucket: z.string(),
      travelMatrixSource: z.string(),
      eventBus: z.string(),
      alertTopicConfigured: z.boolean(),
      solverDlq: z.string(),
      dlqDepth: z.number().int().nullable().optional(),
      trafficMultiplier: z.number().optional(),
      cloudWatchNamespace: z.string(),
      bedrockModelId: z.string(),
      bedrockStatus: z.string().optional(),
      replanMetrics: z
        .object({
          solveMs: z.number().optional(),
          routeChurn: z.number().int().optional(),
          unservedCount: z.number().int().optional(),
        })
        .optional(),
    })
    .optional(),
});
export type BriefingResponse = z.infer<typeof BriefingResponseSchema>;

export const AgentProposalSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "MERGE_DUPLICATES",
    "BLANKET_RELIEF",
    "STANDBY_REPOSITION",
    "MEDICAL_ESCALATION",
  ]),
  title: z.string(),
  reason: z.string(),
  actionLabel: z.string(),
  status: z.enum(["PENDING", "APPROVED", "DISMISSED"]),
  payload: z.record(z.unknown()).default({}),
});
export type AgentProposal = z.infer<typeof AgentProposalSchema>;

export const AgentAuditEntrySchema = z.object({
  at: z.string(),
  proposalId: z.string(),
  kind: z.string().default(""),
  title: z.string().default(""),
  decision: z.string(),
});
export type AgentAuditEntry = z.infer<typeof AgentAuditEntrySchema>;

export const AgentStateSchema = z.object({
  planVersion: z.number().int().min(0),
  updatedAt: z.string().optional(),
  engine: z.string().default("deterministic_agent"),
  trace: z.array(z.string()).default([]),
  proposals: z.array(AgentProposalSchema).default([]),
  auditLog: z.array(AgentAuditEntrySchema).default([]),
});
export type AgentState = z.infer<typeof AgentStateSchema>;

export const ForecastZoneSchema = z.object({
  hotspotId: z.string(),
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  kind: z.string(),
  riskScore: z.number().int().min(0).max(100),
  level: z.enum(["HIGH", "ELEVATED", "MODERATE"]),
  activePins: z.number().int().min(0).default(0),
  expectedArrivals2h: z.number().optional(),
});
export type ForecastZone = z.infer<typeof ForecastZoneSchema>;

export const ForecastResponseSchema = z.object({
  generatedAt: z.string(),
  weather: z.object({
    tempC: z.number(),
    feelsLikeC: z.number().optional(),
    minTempC: z.number().optional(),
    windKmh: z.number(),
    humidity: z.number().optional(),
    weatherCode: z.number().int().optional(),
    fog: z.boolean().optional(),
    source: z.string(),
  }),
  trafficMultiplier: z.number().optional(),
  recommendedStaging: ForecastZoneSchema.nullable().optional(),
  monteCarlo: z
    .object({
      trials: z.number().int(),
      expectedArrivalsNext2h: z.number(),
      stagingConfidence: z.number().int(),
      topZoneId: z.string().optional(),
    })
    .optional(),
  hotZones: z.array(ForecastZoneSchema).default([]),
  allZonesCount: z.number().int().default(40),
});
export type ForecastResponse = z.infer<typeof ForecastResponseSchema>;

export const WhatIfResponseSchema = z.object({
  question: z.string(),
  scenario: z.string(),
  answer: z.string(),
  metricsDelta: z
    .object({
      unservedCount: z.number().int().optional(),
      totalTravelMinutes: z.number().int().optional(),
      deltaUnserved: z.number().int().optional(),
      deltaTravelMinutes: z.number().int().optional(),
    })
    .default({}),
  engine: z.string().default("what_if_simulator"),
});
export type WhatIfResponse = z.infer<typeof WhatIfResponseSchema>;
