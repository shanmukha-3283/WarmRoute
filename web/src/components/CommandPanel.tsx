import React from "react";
import { Activity, Play, RotateCcw, Zap } from "lucide-react";
import { FullState } from "../lib/schemas";

interface CommandPanelProps {
  state: FullState;
  busyAction: string | null;
  onSurge: () => void;
  onReplay: () => void;
  onReset: () => void;
}

const KIND_BADGE: Record<string, string> = {
  assigned: "border-sky-300/30 bg-sky-400/10 text-sky-200",
  reassigned: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  delayed: "border-amber-400/40 bg-amber-500/15 text-amber-200",
  dropped: "border-rose-400/40 bg-rose-500/15 text-rose-200",
};

export const CommandPanel: React.FC<CommandPanelProps> = ({
  state,
  busyAction,
  onSurge,
  onReplay,
  onReset,
}) => {
  const { plan, vehicles, shelters, pins } = state;
  const openPinsCount = pins.filter(
    (p) => p.status === "OPEN" || p.status === "ASSIGNED" || p.status === "PICKED_UP"
  ).length;

  return (
    <aside className="flex h-full flex-col gap-4 overflow-y-auto border-l border-sky-300/15 bg-[#111B2E] p-4">
      {/* Simulation Controls */}
      <section aria-label="Simulation controls" className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Simulation Controls
          </h2>
          <span className="text-xs text-slate-300">
            {openPinsCount} active pins
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onSurge}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-sky-300/30 bg-sky-300/15 px-2.5 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-300/25 focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50"
          >
            <Zap className="h-4 w-4 shrink-0" />
            {busyAction === "surge" ? "Surging..." : "Surge +6"}
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onReplay}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-600 bg-[#17233A] px-2.5 py-2 text-xs font-semibold text-slate-100 transition hover:border-sky-300/40 focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50"
          >
            <Play className="h-4 w-4 shrink-0" />
            {busyAction === "replay" ? "Loading..." : "Replay night"}
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onReset}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-rose-400 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4 shrink-0" />
            {busyAction === "reset" ? "Resetting..." : "Reset"}
          </button>
        </div>
      </section>

      {/* Solver Diagnostics */}
      <section
        aria-label="Solver diagnostics"
        className="rounded-xl border border-sky-300/20 bg-[#0B1220]/70 p-3.5"
      >
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-sky-200">
            <Activity className="h-4 w-4" />
            OR-Tools Solver
          </h2>
          <span className="rounded bg-sky-300/15 px-2 py-0.5 text-xs font-semibold text-sky-200">
            Plan v{state.planVersion}
          </span>
        </div>
        <dl className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#111B2E] p-2">
            <dt className="text-slate-400">Solve time</dt>
            <dd className="mt-0.5 font-display text-base font-semibold text-slate-100">
              {plan.metrics.solveMs} ms
            </dd>
          </div>
          <div className="rounded-lg bg-[#111B2E] p-2">
            <dt className="text-slate-400">Objective</dt>
            <dd className="mt-0.5 font-display text-base font-semibold text-slate-100">
              {plan.metrics.objective.toLocaleString()}
            </dd>
          </div>
          <div className="rounded-lg bg-[#111B2E] p-2">
            <dt className="text-slate-400">Unserved pins</dt>
            <dd
              className={`mt-0.5 font-display text-base font-semibold ${
                plan.metrics.unservedCount > 0 ? "text-rose-300" : "text-emerald-300"
              }`}
            >
              {plan.metrics.unservedCount}
            </dd>
          </div>
          <div className="rounded-lg bg-[#111B2E] p-2">
            <dt className="text-slate-400">Route churn</dt>
            <dd className="mt-0.5 font-display text-base font-semibold text-slate-100">
              {plan.metrics.routeChurn} vans
            </dd>
          </div>
        </dl>
      </section>

      {/* Shelters & Fleet */}
      <section aria-label="Shelters and vehicles" className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-slate-700/60 bg-[#0B1220]/50 p-3">
          <h3 className="mb-2 text-xs font-semibold text-slate-300">Shelters</h3>
          <ul className="space-y-1.5 text-xs">
            {shelters.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2">
                <span className="truncate text-slate-200">{s.id}</span>
                <span className="font-medium text-emerald-300">
                  {s.bedsFree}/{s.bedsTotal}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-slate-700/60 bg-[#0B1220]/50 p-3">
          <h3 className="mb-2 text-xs font-semibold text-slate-300">Fleet</h3>
          <ul className="space-y-1.5 text-xs">
            {vehicles.map((v) => {
              const r = plan.routes.find((rt) => rt.vehicleId === v.id);
              const stopsCount = r?.stops.length ?? 0;
              return (
                <li key={v.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-200">{v.name}</span>
                  <span className="font-medium text-sky-200">{stopsCount} stops</span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* Explainable Re-plans */}
      <section aria-label="Explainable re-plan timeline" className="flex-1 space-y-2">
        <h2 className="font-display text-sm font-semibold text-slate-100">
          Re-plan Explanations
        </h2>
        {plan.explanations.length === 0 ? (
          <p className="rounded-lg border border-slate-700/60 bg-[#0B1220]/40 p-3 text-xs text-slate-300">
            No route changes yet. Trigger Surge or submit a volunteer report to see live re-plan explanations.
          </p>
        ) : (
          <ul className="space-y-2">
            {plan.explanations.map((exp, idx) => (
              <li
                key={`${exp.pinId}-${idx}`}
                className="rounded-lg border border-slate-700/60 bg-[#0B1220]/60 p-2.5 text-xs"
              >
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold capitalize ${
                      KIND_BADGE[exp.kind] ?? KIND_BADGE.assigned
                    }`}
                  >
                    {exp.kind}
                  </span>
                </div>
                <p className="leading-relaxed text-slate-200">{exp.text}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
};
