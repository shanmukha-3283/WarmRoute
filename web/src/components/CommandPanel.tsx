import React from "react";
import { Play, RotateCcw, Zap } from "lucide-react";
import { FullState } from "../lib/schemas";

interface CommandPanelProps {
  state: FullState;
  busyAction: string | null;
  onSurge: () => void;
  onReplay: () => void;
  onReset: () => void;
}

const KIND_ACCENT: Record<string, string> = {
  assigned: "border-l-[#7DD3FC] text-sky-200",
  reassigned: "border-l-[#F59E0B] text-amber-200",
  delayed: "border-l-[#F59E0B] text-amber-300",
  dropped: "border-l-[#F43F5E] text-rose-300",
};

export const CommandPanel: React.FC<CommandPanelProps> = ({
  state,
  busyAction,
  onSurge,
  onReplay,
  onReset,
}) => {
  const { plan, vehicles, shelters, pins } = state;
  const activePinsCount = pins.filter(
    (p) => p.status === "OPEN" || p.status === "ASSIGNED" || p.status === "PICKED_UP"
  ).length;
  const totalFreeBeds = shelters.reduce((sum, s) => sum + s.bedsFree, 0);
  const totalBeds = shelters.reduce((sum, s) => sum + s.bedsTotal, 0);

  return (
    <aside className="flex h-full flex-col divide-y divide-white/10 overflow-y-auto border-t border-white/10 bg-[#0F1829] lg:border-t-0 lg:border-l">
      {/* Simulation Actions */}
      <section aria-label="Simulation controls" className="px-4 py-3.5">
        <div className="mb-2.5 flex items-baseline justify-between">
          <h2 className="font-display text-xs font-semibold tracking-wide text-slate-300 uppercase">
            Dispatch Simulator
          </h2>
          <span className="font-mono-num text-xs text-slate-400">
            {activePinsCount} active pins
          </span>
        </div>
        <div className="grid grid-cols-[1.2fr_1fr_auto] gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onSurge}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-[#7DD3FC] px-3 text-xs font-semibold text-[#0B1220] transition-colors hover:bg-sky-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {busyAction === "surge" ? "Surging…" : "Surge +6"}
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onReplay}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-white/15 bg-[#162238] px-3 text-xs font-medium text-slate-100 transition-colors hover:border-sky-300/40 hover:bg-[#1c2b46] focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {busyAction === "replay" ? "Loading…" : "Replay"}
          </button>
          <button
            type="button"
            aria-label="Reset simulation"
            disabled={busyAction !== null}
            onClick={onReset}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-white/10 bg-transparent px-3 text-xs font-medium text-slate-300 transition-colors hover:border-rose-400/40 hover:text-rose-200 focus-visible:outline-2 focus-visible:outline-rose-400 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {busyAction === "reset" ? "…" : "Reset"}
          </button>
        </div>
      </section>

      {/* Solver Telemetry Strip */}
      <section aria-label="Solver diagnostics" className="px-4 py-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="font-display text-xs font-semibold tracking-wide text-slate-300 uppercase">
            OR-Tools Solver
          </h2>
          <span className="font-mono-num text-xs font-medium text-sky-300">
            v{state.planVersion}
          </span>
        </div>
        <dl className="grid grid-cols-2 border border-white/10 bg-[#0B1220]/60">
          <div className="border-r border-b border-white/10 px-3 py-2">
            <dt className="text-[11px] text-slate-400">Solve time</dt>
            <dd className="font-mono-num mt-0.5 text-sm font-semibold text-slate-100">
              {plan.metrics.solveMs} ms
            </dd>
          </div>
          <div className="border-b border-white/10 px-3 py-2">
            <dt className="text-[11px] text-slate-400">Objective</dt>
            <dd className="font-mono-num mt-0.5 text-sm font-semibold text-slate-100">
              {plan.metrics.objective.toLocaleString()}
            </dd>
          </div>
          <div className="border-r border-white/10 px-3 py-2">
            <dt className="text-[11px] text-slate-400">Unserved</dt>
            <dd
              className={`font-mono-num mt-0.5 text-sm font-semibold ${
                plan.metrics.unservedCount > 0 ? "text-rose-400" : "text-emerald-300"
              }`}
            >
              {plan.metrics.unservedCount} pins
            </dd>
          </div>
          <div className="px-3 py-2">
            <dt className="text-[11px] text-slate-400">Route churn</dt>
            <dd className="font-mono-num mt-0.5 text-sm font-semibold text-slate-100">
              {plan.metrics.routeChurn} vans
            </dd>
          </div>
        </dl>
      </section>

      {/* Shelters & Fleet */}
      <section aria-label="Shelters and vehicles" className="grid grid-cols-2 divide-x divide-white/10">
        <div className="px-4 py-3">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
              Shelters
            </h3>
            <span className="font-mono-num text-[11px] text-emerald-300">
              {totalFreeBeds}/{totalBeds}
            </span>
          </div>
          <ul className="space-y-1.5 text-xs">
            {shelters.map((s) => {
              const pct = s.bedsTotal > 0 ? (s.bedsFree / s.bedsTotal) * 100 : 0;
              return (
                <li key={s.id} className="space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-200">{s.id}</span>
                    <span className="font-mono-num text-[11px] text-slate-300">
                      {s.bedsFree}/{s.bedsTotal}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full bg-[#34D399]"
                      style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="px-4 py-3">
          <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            Fleet
          </h3>
          <ul className="space-y-2 text-xs">
            {vehicles.map((v) => {
              const r = plan.routes.find((rt) => rt.vehicleId === v.id);
              const stopsCount = r?.stops.length ?? 0;
              return (
                <li key={v.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-200">{v.name}</span>
                  <span className="font-mono-num text-[11px] text-sky-300">
                    {stopsCount} st
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* Explainable Re-plan Log */}
      <section aria-label="Explainable re-plan timeline" className="flex-1 px-4 py-3.5">
        <h2 className="mb-2.5 font-display text-xs font-semibold tracking-wide text-slate-300 uppercase">
          Re-plan Log
        </h2>
        {plan.explanations.length === 0 ? (
          <p className="text-xs leading-relaxed text-slate-400">
            Waiting for dispatch activity. Trigger Surge or log a volunteer report to inspect solver route explanations.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {plan.explanations.map((exp, idx) => (
              <li
                key={`${exp.pinId}-${idx}`}
                className={`border-l-2 bg-[#0B1220]/45 py-1.5 pr-2 pl-2.5 text-xs ${
                  KIND_ACCENT[exp.kind] ?? KIND_ACCENT.assigned
                }`}
              >
                <span className="font-mono-num block text-[10px] font-semibold uppercase">
                  {exp.kind}
                </span>
                <p className="mt-0.5 leading-snug text-slate-200">{exp.text}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
};
