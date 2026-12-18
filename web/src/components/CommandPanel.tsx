import React, { useState } from "react";
import { Crosshair, Play, RotateCcw, XCircle, Zap } from "lucide-react";
import { FullState, Hotspot } from "../lib/schemas";

interface CommandPanelProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  busyAction: string | null;
  onSurge: () => void;
  onReplay: () => void;
  onReset: () => void;
  onFocusPin: (lat: number, lng: number) => void;
  onCancelPin: (pinId: string) => void;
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
}) => {
  const [railTab, setRailTab] = useState<RailTab>("plan");
  const { plan, vehicles, shelters, pins } = state;

  const activePins = pins.filter(
    (p) => p.status === "OPEN" || p.status === "ASSIGNED" || p.status === "PICKED_UP"
  );
  const totalFreeBeds = shelters.reduce((sum, s) => sum + s.bedsFree, 0);
  const totalBeds = shelters.reduce((sum, s) => sum + s.bedsTotal, 0);

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-none border-t border-[var(--wr-border)] bg-[var(--wr-surface)] shadow-xl backdrop-blur-md lg:rounded-2xl lg:border">
      {/* Simulator Action Header */}
      <div className="border-b border-[var(--wr-border)] px-4 py-3">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="font-display text-xs font-semibold tracking-wider text-[var(--wr-ink-muted)] uppercase">
            Live Operations
          </span>
          <span className="font-mono-num text-xs font-semibold text-[#0284C7]">
            Plan v{state.planVersion}
          </span>
        </div>
        <div className="grid grid-cols-[1.2fr_1fr_auto] gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onSurge}
            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#0284C7] px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0284C7] disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {busyAction === "surge" ? "Surging…" : "Surge +6"}
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onReplay}
            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold text-[var(--wr-ink)] transition-colors hover:border-[#0284C7]/50 focus-visible:outline-2 focus-visible:outline-[#0284C7] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {busyAction === "replay" ? "Loading…" : "Replay"}
          </button>
          <button
            type="button"
            aria-label="Reset simulation"
            disabled={busyAction !== null}
            onClick={onReset}
            className="flex min-h-[42px] items-center justify-center gap-1 rounded-lg border border-[var(--wr-border)] bg-transparent px-3 text-xs font-medium text-[var(--wr-ink-muted)] transition-colors hover:border-rose-500/40 hover:text-rose-600 focus-visible:outline-2 focus-visible:outline-rose-500 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {busyAction === "reset" ? "…" : "Reset"}
          </button>
        </div>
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
