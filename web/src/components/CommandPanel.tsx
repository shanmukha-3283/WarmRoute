import React, { useEffect, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Play,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { askDispatchAgent, decideAgentAction, fetchAgentState } from "../lib/api";
import { AgentState, FullState, Hotspot, WhatIfResponse } from "../lib/schemas";

interface CommandPanelProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  busyAction: string | null;
  onSurge: () => void;
  onReplay: () => void;
  onReset: () => void;
  onFocusPin: (lat: number, lng: number) => void;
  onCancelPin: (pinId: string) => void;
  onRefreshState: () => void;
}

type RailTab = "plan" | "fleet" | "pins";

const KIND_ACCENT: Record<string, string> = {
  assigned: "border-l-[#0284C7]",
  reassigned: "border-l-[#D97706]",
  delayed: "border-l-[#D97706]",
  dropped: "border-l-[#E11D48]",
};

export const CommandPanel: React.FC<CommandPanelProps> = ({
  state,
  hotspotsById,
  busyAction,
  onSurge,
  onReplay,
  onReset,
  onFocusPin,
  onCancelPin,
  onRefreshState,
}) => {
  const [railTab, setRailTab] = useState<RailTab>("plan");
  const [showDemo, setShowDemo] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("demo") === "1";
  });
  const [agentState, setAgentState] = useState<AgentState | null>(null);
  const [agentBusyId, setAgentBusyId] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const [askText, setAskText] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askResult, setAskResult] = useState<WhatIfResponse | null>(null);

  const runAsk = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setAskBusy(true);
    try {
      const res = await askDispatchAgent(trimmed);
      setAskResult(res);
    } catch {
      // Ignore transient network errors
    } finally {
      setAskBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    void fetchAgentState()
      .then((res) => {
        if (active) setAgentState(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [state.planVersion]);

  const handleAgentDecision = async (
    id: string,
    decision: "APPROVE" | "DISMISS"
  ) => {
    setAgentBusyId(id);
    try {
      const updated = await decideAgentAction(id, decision);
      setAgentState(updated);
      onRefreshState();
    } catch {
      // Ignore transient network errors; next poll restores state
    } finally {
      setAgentBusyId(null);
    }
  };

  const pendingProposals = (agentState?.proposals ?? []).filter(
    (p) => p.status === "PENDING"
  );
  const { plan, vehicles, shelters, pins } = state;

  const activePins = pins.filter(
    (p) => p.status === "OPEN" || p.status === "ASSIGNED" || p.status === "PICKED_UP"
  );
  const totalFreeBeds = shelters.reduce((sum, s) => sum + s.bedsFree, 0);
  const totalBeds = shelters.reduce((sum, s) => sum + s.bedsTotal, 0);

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-none border-t border-[var(--wr-border)] bg-[var(--wr-surface)] shadow-xl backdrop-blur-md lg:rounded-2xl lg:border">
      {/* Live Dispatch Header + Collapsible Demo Simulator */}
      <div className="border-b border-[var(--wr-border)] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="font-display text-xs font-semibold tracking-wider text-[var(--wr-ink-muted)] uppercase">
              Dispatch Overview
            </span>
            <p className="mt-0.5 text-xs font-medium">
              {activePins.length} active · {totalFreeBeds} beds free ·{" "}
              <span className="font-mono-num font-semibold text-[#0284C7]">
                v{state.planVersion}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowDemo((v) => !v)}
            className="flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-[11px] font-semibold text-[var(--wr-ink-muted)] hover:border-[#0284C7] hover:text-[var(--wr-ink)]"
          >
            Demo
            {showDemo ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {showDemo && (
          <div className="mt-2.5 grid grid-cols-[1.2fr_1fr_auto] gap-2 border-t border-[var(--wr-border)] pt-2.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onSurge}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#0284C7] px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1] disabled:opacity-50"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {busyAction === "surge" ? "Surging…" : "Surge +6"}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={onReplay}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold text-[var(--wr-ink)] transition-colors hover:border-[#0284C7]/50 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {busyAction === "replay" ? "Loading…" : "Replay"}
            </button>
            <button
              type="button"
              aria-label="Reset simulation"
              disabled={busyAction !== null}
              onClick={onReset}
              className="flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[var(--wr-border)] bg-transparent px-3 text-xs font-medium text-[var(--wr-ink-muted)] transition-colors hover:border-rose-500/40 hover:text-rose-600 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {busyAction === "reset" ? "…" : "Reset"}
            </button>
          </div>
        )}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-3 border-b border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-1">
        {(
          [
            { id: "plan", label: "Plan & Log" },
            { id: "fleet", label: `Fleet (${vehicles.length})` },
            { id: "pins", label: `Pins (${activePins.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setRailTab(t.id)}
            className={`min-h-[36px] rounded-md text-xs font-semibold transition-colors ${
              railTab === t.id
                ? "bg-[var(--wr-surface-solid)] text-[var(--wr-ink)] shadow-xs"
                : "text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-4">
        {railTab === "plan" && (
          <div className="space-y-4">
            {/* Agentic Coordinator Inbox */}
            <section className="rounded-xl border border-[#0284C7]/35 bg-[#0284C7]/6 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-display text-xs font-bold text-[#0284C7]">
                  <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  Coordinator Inbox
                  {pendingProposals.length > 0 && (
                    <span className="font-mono-num rounded-full bg-[#0284C7] px-1.5 py-0.5 text-[10px] text-white">
                      {pendingProposals.length}
                    </span>
                  )}
                </span>
                {agentState && agentState.trace.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowTrace((v) => !v)}
                    className="text-[11px] font-semibold text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                  >
                    {showTrace ? "Hide steps" : "Agent steps"}
                  </button>
                )}
              </div>

              {showTrace && agentState && (
                <ul className="mt-2 space-y-1 border-t border-[#0284C7]/20 pt-2 text-[11px] text-[var(--wr-ink-muted)]">
                  {agentState.trace.map((step, i) => (
                    <li key={i}>• {step}</li>
                  ))}
                </ul>
              )}

              {pendingProposals.length === 0 ? (
                <p className="mt-1.5 text-xs text-[var(--wr-ink-muted)]">
                  No pending suggestions right now. Agent is monitoring clusters, idle vans, and beds.
                </p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {pendingProposals.map((prop) => (
                    <li
                      key={prop.id}
                      className="rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-2.5 text-xs shadow-xs"
                    >
                      <p className="font-semibold">{prop.title}</p>
                      <p className="mt-0.5 text-[11px] leading-snug text-[var(--wr-ink-muted)]">
                        {prop.reason}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={agentBusyId !== null}
                          onClick={() => void handleAgentDecision(prop.id, "APPROVE")}
                          className="flex min-h-[34px] items-center gap-1 rounded-md bg-[#0284C7] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          {agentBusyId === prop.id ? "Applying…" : prop.actionLabel}
                        </button>
                        <button
                          type="button"
                          disabled={agentBusyId !== null}
                          onClick={() => void handleAgentDecision(prop.id, "DISMISS")}
                          className="flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--wr-border)] px-2 text-[11px] font-medium text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                          Dismiss
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Coordinator What-If Simulator */}
            <section className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-3 text-xs">
              <p className="mb-1.5 flex items-center gap-1.5 font-display font-bold">
                <Sparkles className="h-3.5 w-3.5 text-[#0284C7]" aria-hidden="true" />
                Ask Dispatch AI (What-If)
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAsk(askText);
                }}
                className="flex gap-1.5"
              >
                <input
                  type="text"
                  value={askText}
                  onChange={(e) => setAskText(e.target.value)}
                  placeholder="What if S1 closes?"
                  aria-label="Ask Dispatch What-If question"
                  className="min-h-[34px] flex-1 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-bg)] px-2.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={askBusy || !askText.trim()}
                  className="min-h-[34px] rounded-lg bg-[#0284C7] px-2.5 text-[11px] font-semibold text-white disabled:opacity-40"
                >
                  {askBusy ? "…" : "Sim"}
                </button>
              </form>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {["Close S1 shelter?", "Take V1 offline?", "Nearest van to Anand Vihar?"].map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={askBusy}
                    onClick={() => {
                      setAskText(q);
                      void runAsk(q);
                    }}
                    className="rounded-md border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--wr-ink-muted)] hover:border-[#0284C7] hover:text-[var(--wr-ink)]"
                  >
                    {q}
                  </button>
                ))}
              </div>
              {askResult && (
                <p className="mt-2 rounded-lg bg-[var(--wr-surface-muted)]/70 p-2 text-[11px] leading-snug">
                  {askResult.answer}
                </p>
              )}
            </section>

            <dl className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-2.5">
                <dt className="text-[11px] text-[var(--wr-ink-muted)]">Solve latency</dt>
                <dd className="font-mono-num mt-0.5 text-sm font-semibold">
                  {plan.metrics.solveMs} ms
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-2.5">
                <dt className="text-[11px] text-[var(--wr-ink-muted)]">Objective</dt>
                <dd className="font-mono-num mt-0.5 text-sm font-semibold">
                  {plan.metrics.objective.toLocaleString()}
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-2.5">
                <dt className="text-[11px] text-[var(--wr-ink-muted)]">Unserved</dt>
                <dd
                  className={`font-mono-num mt-0.5 text-sm font-semibold ${
                    plan.metrics.unservedCount > 0 ? "text-rose-600" : "text-emerald-600"
                  }`}
                >
                  {plan.metrics.unservedCount} pins
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-2.5">
                <dt className="text-[11px] text-[var(--wr-ink-muted)]">Route churn</dt>
                <dd className="font-mono-num mt-0.5 text-sm font-semibold">
                  {plan.metrics.routeChurn} vans
                </dd>
              </div>
            </dl>

            <div>
              <h3 className="mb-2 font-display text-xs font-semibold tracking-wider text-[var(--wr-ink-muted)] uppercase">
                Re-plan Explanations
              </h3>
              {plan.explanations.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--wr-border)] p-3 text-xs text-[var(--wr-ink-muted)]">
                  No route updates yet. Trigger Surge or Replay to watch OR-Tools re-plan live.
                </p>
              ) : (
                <ul className="space-y-2">
                  {plan.explanations.map((exp, idx) => (
                    <li
                      key={`${exp.pinId}-${idx}`}
                      className={`rounded-r-lg border border-l-4 border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-3 py-2 text-xs ${
                        KIND_ACCENT[exp.kind] ?? KIND_ACCENT.assigned
                      }`}
                    >
                      <span className="font-mono-num block text-[10px] font-bold tracking-wide text-[var(--wr-ink-muted)] uppercase">
                        {exp.kind}
                      </span>
                      <p className="mt-0.5 leading-snug">{exp.text}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {railTab === "fleet" && (
          <div className="space-y-5">
            <section>
              <div className="mb-2 flex items-baseline justify-between">
                <h3 className="font-display text-xs font-semibold tracking-wider text-[var(--wr-ink-muted)] uppercase">
                  Shelters
                </h3>
                <span className="font-mono-num text-xs font-semibold text-emerald-600">
                  {totalFreeBeds} / {totalBeds} beds free
                </span>
              </div>
              <ul className="space-y-2.5">
                {shelters.map((s) => {
                  const pct = s.bedsTotal > 0 ? (s.bedsFree / s.bedsTotal) * 100 : 0;
                  return (
                    <li
                      key={s.id}
                      className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold">{s.name}</span>
                        <span className="font-mono-num shrink-0 font-semibold text-emerald-600">
                          {s.bedsFree}/{s.bedsTotal}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--wr-surface-muted)]">
                        <div
                          className="h-full rounded-full bg-[#059669]"
                          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section>
              <h3 className="mb-2 font-display text-xs font-semibold tracking-wider text-[var(--wr-ink-muted)] uppercase">
                Patrol Vans
              </h3>
              <ul className="space-y-2">
                {vehicles.map((v) => {
                  const r = plan.routes.find((rt) => rt.vehicleId === v.id);
                  const stopsCount = r?.stops.length ?? 0;
                  return (
                    <li
                      key={v.id}
                      className="flex items-center justify-between rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-3 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-semibold">
                          {v.name} <span className="font-mono-num text-[var(--wr-ink-muted)]">({v.id})</span>
                        </p>
                        <p className="text-[11px] text-[var(--wr-ink-muted)]">
                          {v.status} · cap {v.capacity} · onboard {v.onboard.length}
                        </p>
                      </div>
                      <span className="font-mono-num rounded-md bg-[var(--wr-surface-muted)] px-2 py-1 text-[11px] font-semibold">
                        {stopsCount} stops
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}

        {railTab === "pins" && (
          <div className="space-y-2">
            {activePins.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--wr-border)] p-4 text-center text-xs text-[var(--wr-ink-muted)]">
                No active pins right now.
              </p>
            ) : (
              activePins.map((pin) => {
                const hs = hotspotsById.get(pin.hotspotId);
                return (
                  <div
                    key={pin.id}
                    className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold">{hs?.name ?? pin.hotspotId}</p>
                        <p className="mt-0.5 text-[11px] text-[var(--wr-ink-muted)]">
                          {pin.headcount} people · Urgency {pin.urgency}/3 · {pin.status}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          pin.urgency === 3
                            ? "bg-rose-500/15 text-rose-600"
                            : pin.urgency === 2
                            ? "bg-amber-500/15 text-amber-700"
                            : "bg-emerald-500/15 text-emerald-700"
                        }`}
                      >
                        U{pin.urgency}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      {hs && (
                        <button
                          type="button"
                          onClick={() => onFocusPin(hs.lat, hs.lng)}
                          className="flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-[11px] font-semibold hover:border-[#0284C7]"
                        >
                          <Crosshair className="h-3 w-3" aria-hidden="true" />
                          Locate
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => onCancelPin(pin.id)}
                        className="flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--wr-border)] px-2.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50"
                      >
                        <XCircle className="h-3 w-3" aria-hidden="true" />
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
