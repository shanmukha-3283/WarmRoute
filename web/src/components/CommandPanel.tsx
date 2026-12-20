import React, { useEffect, useMemo, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  History,
  Play,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { askDispatchAgent, decideAgentAction, fetchAgentState } from "../lib/api";
import { computePinColdRisk, computeShelterForecast } from "../lib/ai";
import {
  AgentState,
  ForecastResponse,
  FullState,
  Hotspot,
  WhatIfResponse,
} from "../lib/schemas";
import { DelhiWeather } from "../lib/weather";

interface CommandPanelProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  weather: DelhiWeather | null;
  forecast: ForecastResponse | null;
  busyAction: string | null;
  selectedVehicleId?: string | null;
  onSelectVehicle?: (id: string | null) => void;
  onCollapseRail?: () => void;
  onSurge: () => void;
  onReplay: () => void;
  onReset: () => void;
  onFocusPin: (lat: number, lng: number) => void;
  onCancelPin: (pinId: string) => void;
  onRefreshState: () => void;
}

type RailTab = "plan" | "fleet" | "pins";
type PinFilter = "all" | "critical" | "unserved";

const KIND_ACCENT: Record<string, string> = {
  assigned: "border-l-[#0284C7]",
  reassigned: "border-l-[#D97706]",
  delayed: "border-l-[#D97706]",
  dropped: "border-l-[#E11D48]",
};

export const CommandPanel: React.FC<CommandPanelProps> = ({
  state,
  hotspotsById,
  weather,
  forecast,
  busyAction,
  selectedVehicleId = null,
  onSelectVehicle,
  onCollapseRail,
  onSurge,
  onReplay,
  onReset,
  onFocusPin,
  onCancelPin,
  onRefreshState,
}) => {
  const [railTab, setRailTab] = useState<RailTab>("plan");
  const [pinFilter, setPinFilter] = useState<PinFilter>("all");
  const [showDemo, setShowDemo] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("demo") === "1";
  });
  const [agentState, setAgentState] = useState<AgentState | null>(null);
  const [agentBusyId, setAgentBusyId] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [askText, setAskText] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askResult, setAskResult] = useState<WhatIfResponse | null>(null);

  const runAsk = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setAskBusy(true);
    setAskError(null);
    try {
      const res = await askDispatchAgent(trimmed);
      setAskResult(res);
    } catch (err) {
      setAskError(
        err instanceof Error ? err.message : "Could not run What-If simulation."
      );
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
      // Next poll restores state cleanly
    } finally {
      setAgentBusyId(null);
    }
  };

  const pendingProposals = (agentState?.proposals ?? []).filter(
    (p) => p.status === "PENDING"
  );
  const auditLog = agentState?.auditLog ?? [];
  const { plan, vehicles, shelters, pins } = state;
  const unservedSet = useMemo(() => new Set(plan.unserved), [plan.unserved]);

  const activePins = useMemo(() => {
    const list = pins.filter(
      (p) => p.status === "OPEN" || p.status === "ASSIGNED" || p.status === "PICKED_UP"
    );
    return list
      .map((pin) => ({
        pin,
        risk: computePinColdRisk(pin, weather, forecast, state.serverTime),
      }))
      .sort((a, b) => b.risk.score - a.risk.score);
  }, [pins, weather, forecast, state.serverTime]);

  const filteredPins = useMemo(() => {
    if (pinFilter === "critical") return activePins.filter((x) => x.pin.urgency === 3);
    if (pinFilter === "unserved") return activePins.filter((x) => unservedSet.has(x.pin.id));
    return activePins;
  }, [activePins, pinFilter, unservedSet]);

  const totalFreeBeds = shelters.reduce((sum, s) => sum + s.bedsFree, 0);
  const totalBeds = shelters.reduce((sum, s) => sum + s.bedsTotal, 0);

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-none border-t border-[var(--wr-border)] bg-[var(--wr-surface)] shadow-xl backdrop-blur-md lg:rounded-2xl lg:border">
      {/* Compact Dispatch Header */}
      <div className="border-b border-[var(--wr-border)] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="font-display text-[11px] font-semibold tracking-wider text-[var(--wr-ink-muted)] uppercase">
              Control Rail
            </span>
            <p className="mt-0.5 text-xs font-semibold">
              {activePins.length} active ·{" "}
              <span className="text-emerald-600 dark:text-emerald-400">
                {totalFreeBeds} beds free
              </span>{" "}
              ·{" "}
              <span className="font-mono-num text-[#0284C7] dark:text-[#38BDF8]">
                v{state.planVersion}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowDemo((v) => !v)}
              className="flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-[11px] font-semibold text-[var(--wr-ink-muted)] hover:border-[#0284C7] hover:text-[var(--wr-ink)]"
            >
              Demo
              {showDemo ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            {onCollapseRail && (
              <button
                type="button"
                title="Collapse Control Rail"
                aria-label="Collapse Control Rail"
                onClick={onCollapseRail}
                className="hidden lg:flex min-h-[32px] min-w-[32px] items-center justify-center rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)] hover:border-[#0284C7] hover:text-[var(--wr-ink)]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {showDemo && (
          <div className="mt-2.5 space-y-2 border-t border-[var(--wr-border)] pt-2.5">
            <div className="grid grid-cols-[1.2fr_1fr_auto] gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={onSurge}
                className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-[#0284C7] px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#0369A1] disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {busyAction === "surge" ? "Surging…" : "Surge +6"}
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={onReplay}
                className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold text-[var(--wr-ink)] transition-colors hover:border-[#0284C7]/50 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {busyAction === "replay" ? "Loading…" : "Replay"}
              </button>
              <button
                type="button"
                aria-label="Reset simulation"
                disabled={busyAction !== null}
                onClick={onReset}
                className="flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-[var(--wr-border)] bg-transparent px-3 text-xs font-medium text-[var(--wr-ink-muted)] transition-colors hover:border-rose-500/40 hover:text-rose-600 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {busyAction === "reset" ? "…" : "Reset"}
              </button>
            </div>
            <div className="rounded-lg border border-[#0284C7]/25 bg-[#0284C7]/6 px-2.5 py-2 text-[11px] leading-snug">
              <p className="font-display font-bold text-[#0284C7] dark:text-[#38BDF8]">
                30s Judge Walkthrough
              </p>
              <ol className="mt-1 list-inside list-decimal space-y-0.5 text-[var(--wr-ink-muted)]">
                <li>
                  Open <span className="font-semibold text-[var(--wr-ink)]">Report</span> &amp; parse Hinglish
                </li>
                <li>
                  Open <span className="font-semibold text-[var(--wr-ink)]">Shelter</span> → Mark Full → watch re-route
                </li>
                <li>
                  Run <span className="font-semibold text-[var(--wr-ink)]">Ask Dispatch AI</span> &amp; check <span className="font-semibold text-[var(--wr-ink)]">HQ / AWS</span>
                </li>
              </ol>
            </div>
          </div>
        )}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-3 border-b border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-1">
        {(
          [
            { id: "plan", label: pendingProposals.length > 0 ? `AI Ops (${pendingProposals.length})` : "AI Ops" },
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
            {/* Compact Solver KPIs */}
            <dl className="grid grid-cols-4 gap-1.5 text-center">
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 px-1.5 py-2">
                <dt className="text-[10px] text-[var(--wr-ink-muted)]">Solve</dt>
                <dd className="font-mono-num text-xs font-bold">{plan.metrics.solveMs}ms</dd>
              </div>
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 px-1.5 py-2">
                <dt className="text-[10px] text-[var(--wr-ink-muted)]">Travel</dt>
                <dd className="font-mono-num text-xs font-bold">{Math.round(plan.metrics.totalTravelMinutes)}m</dd>
              </div>
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 px-1.5 py-2">
                <dt className="text-[10px] text-[var(--wr-ink-muted)]">Unserved</dt>
                <dd
                  className={`font-mono-num text-xs font-bold ${
                    plan.metrics.unservedCount > 0
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  {plan.metrics.unservedCount}
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 px-1.5 py-2">
                <dt className="text-[10px] text-[var(--wr-ink-muted)]">Churn</dt>
                <dd className="font-mono-num text-xs font-bold">{plan.metrics.routeChurn}</dd>
              </div>
            </dl>

            {/* Agentic Coordinator Inbox */}
            <section className="rounded-xl border border-[#0284C7]/35 bg-[#0284C7]/6 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-display text-xs font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  Coordinator Inbox
                  {pendingProposals.length > 0 && (
                    <span className="font-mono-num rounded-full bg-[#0284C7] px-1.5 py-0.5 text-[10px] text-white">
                      {pendingProposals.length}
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  {auditLog.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAudit((v) => !v)}
                      className="flex items-center gap-0.5 text-[10px] font-semibold text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                    >
                      <History className="h-3 w-3" aria-hidden="true" />
                      Log ({auditLog.length})
                    </button>
                  )}
                  {agentState && agentState.trace.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowTrace((v) => !v)}
                      className="text-[10px] font-semibold text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                    >
                      {showTrace ? "Hide steps" : "Steps"}
                    </button>
                  )}
                </div>
              </div>

              {showTrace && agentState && (
                <ul className="mt-2 space-y-1 border-t border-[#0284C7]/20 pt-2 text-[11px] text-[var(--wr-ink-muted)]">
                  {agentState.trace.map((step, i) => (
                    <li key={i}>• {step}</li>
                  ))}
                </ul>
              )}

              {showAudit && auditLog.length > 0 && (
                <ul className="mt-2 space-y-1 border-t border-[#0284C7]/20 pt-2 text-[10px] text-[var(--wr-ink-muted)]">
                  {auditLog.slice(-5).reverse().map((entry, i) => (
                    <li key={i} className="flex items-center justify-between gap-2">
                      <span className="truncate">{entry.title}</span>
                      <span className="font-mono-num shrink-0 font-bold uppercase text-[#0284C7] dark:text-[#38BDF8]">
                        {entry.decision}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {pendingProposals.length === 0 ? (
                <p className="mt-1.5 text-xs text-[var(--wr-ink-muted)]">
                  All clear. Agent is monitoring clusters, standby vans, and beds.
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
                <Sparkles className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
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
                  className="min-h-[34px] rounded-lg bg-[#0284C7] px-3 text-[11px] font-semibold text-white disabled:opacity-40"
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
              {askError && (
                <p role="alert" className="mt-2 rounded-lg bg-rose-500/12 p-2 text-[11px] text-rose-700 dark:text-rose-200">
                  {askError}
                </p>
              )}
              {askResult && (
                <div className="mt-2 space-y-2 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/70 p-2.5">
                  <p className="text-[11px] leading-snug">{askResult.answer}</p>
                  {(askResult.metricsDelta.deltaUnserved !== undefined ||
                    askResult.metricsDelta.deltaTravelMinutes !== undefined) && (
                    <div className="grid grid-cols-2 gap-1.5 font-mono-num text-[10px]">
                      <div className="rounded bg-[var(--wr-surface-solid)] px-2 py-1">
                        Δ Unserved:{" "}
                        <strong
                          className={
                            (askResult.metricsDelta.deltaUnserved ?? 0) > 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }
                        >
                          {(askResult.metricsDelta.deltaUnserved ?? 0) >= 0 ? "+" : ""}
                          {askResult.metricsDelta.deltaUnserved ?? 0}
                        </strong>
                      </div>
                      <div className="rounded bg-[var(--wr-surface-solid)] px-2 py-1">
                        Δ Drive:{" "}
                        <strong
                          className={
                            (askResult.metricsDelta.deltaTravelMinutes ?? 0) > 20
                              ? "text-amber-700 dark:text-amber-300"
                              : "text-[var(--wr-ink)]"
                          }
                        >
                          {(askResult.metricsDelta.deltaTravelMinutes ?? 0) >= 0 ? "+" : ""}
                          {askResult.metricsDelta.deltaTravelMinutes ?? 0}m
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Counterfactual Explanations */}
            <div>
              <h3 className="mb-2 font-display text-xs font-semibold tracking-wider text-[var(--wr-ink-muted)] uppercase">
                Counterfactual Decisions
              </h3>
              {plan.explanations.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--wr-border)] p-3 text-xs text-[var(--wr-ink-muted)]">
                  No route updates yet. Trigger Surge or Replay inside Demo to watch live counterfactual reasoning.
                </p>
              ) : (
                <ul className="space-y-2">
                  {plan.explanations.slice(0, 12).map((exp, idx) => (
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
                  Shelters &amp; Predicted Full
                </h3>
                <span className="font-mono-num text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  {totalFreeBeds} / {totalBeds} free
                </span>
              </div>
              <ul className="space-y-2.5">
                {shelters.map((s) => {
                  const pct = s.bedsTotal > 0 ? (s.bedsFree / s.bedsTotal) * 100 : 0;
                  const pred = computeShelterForecast(s, state);
                  return (
                    <li
                      key={s.id}
                      className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onFocusPin(s.lat, s.lng)}
                          className="truncate text-left font-semibold hover:text-[#0284C7] dark:hover:text-[#38BDF8]"
                        >
                          {s.name}
                        </button>
                        <span
                          className={`font-mono-num shrink-0 font-semibold ${
                            s.bedsFree === 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {s.bedsFree}/{s.bedsTotal}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--wr-surface-muted)]">
                        <div
                          className={`h-full rounded-full ${
                            s.bedsFree === 0 ? "bg-rose-500" : "bg-[#059669]"
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                        />
                      </div>
                      <p className="mt-1 text-[10px] text-[var(--wr-ink-muted)]">
                        {pred.incomingPeople} incoming
                        {pred.estimatedMinutesToFull !== null
                          ? ` · full in ~${pred.estimatedMinutesToFull}m`
                          : ""}{" "}
                        · {s.tags.join(", ")}
                      </p>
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
                  const isSelected = selectedVehicleId === v.id;
                  return (
                    <li
                      key={v.id}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                        isSelected
                          ? "border-[#0284C7] bg-[#0284C7]/10"
                          : "border-[var(--wr-border)] bg-[var(--wr-surface-solid)]"
                      }`}
                    >
                      <div>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectVehicle?.(isSelected ? null : v.id);
                            onFocusPin(v.lat, v.lng);
                          }}
                          className="font-semibold hover:text-[#0284C7] dark:hover:text-[#38BDF8]"
                        >
                          {v.name}{" "}
                          <span className="font-mono-num text-[var(--wr-ink-muted)]">({v.id})</span>
                        </button>
                        <p className="text-[11px] text-[var(--wr-ink-muted)]">
                          {v.status} · cap {v.capacity} · onboard {v.onboard.length}
                        </p>
                      </div>
                      <a
                        href={`?tab=driver&van=${v.id}&lock=1`}
                        className="font-mono-num rounded-md bg-[var(--wr-surface-muted)] px-2 py-1 text-[11px] font-semibold hover:bg-[#0284C7]/15 hover:text-[#0284C7]"
                      >
                        {stopsCount} stops →
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}

        {railTab === "pins" && (
          <div className="space-y-2.5">
            <div className="flex gap-1.5">
              {(
                [
                  { id: "all", label: `All (${activePins.length})` },
                  {
                    id: "critical",
                    label: `U3 (${activePins.filter((x) => x.pin.urgency === 3).length})`,
                  },
                  {
                    id: "unserved",
                    label: `Unserved (${plan.unserved.length})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setPinFilter(f.id)}
                  className={`min-h-[30px] rounded-full border px-2.5 text-[11px] font-semibold ${
                    pinFilter === f.id
                      ? "border-[#0284C7] bg-[#0284C7] text-white"
                      : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredPins.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--wr-border)] p-4 text-center text-xs text-[var(--wr-ink-muted)]">
                No pins match this filter.
              </p>
            ) : (
              filteredPins.map(({ pin, risk }) => {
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
                          {pin.headcount} people · {risk.waitMinutes}m wait · {pin.status}
                        </p>
                      </div>
                      <span
                        className={`font-mono-num shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          risk.level === "CRITICAL"
                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                            : risk.level === "HIGH"
                            ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        Risk {risk.score}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      {hs && (
                        <button
                          type="button"
                          onClick={() => onFocusPin(hs.lat, hs.lng)}
                          className="flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-[11px] font-semibold hover:border-[#0284C7]"
                        >
                          <Crosshair className="h-3 w-3" aria-hidden="true" />
                          Locate
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => onCancelPin(pin.id)}
                        className="flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--wr-border)] px-2.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-400"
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
