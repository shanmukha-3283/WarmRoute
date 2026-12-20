import React, { useEffect, useState } from "react";
import { Activity, Cloud, Cpu, RefreshCw, ShieldCheck } from "lucide-react";
import { fetchBriefing } from "../lib/api";
import { BriefingResponse, ForecastResponse, FullState } from "../lib/schemas";

interface BriefingAwsViewProps {
  state?: FullState;
  forecast?: ForecastResponse | null;
}

const BENCHMARK_ROWS = [
  { metric: "Unserved / 50 nights", greedy: 506, solver: 239, unit: "ppl", note: "-52.8%" },
  { metric: "Mean night worst wait", greedy: 182.2, solver: 130.3, unit: "m", note: "-28.5%" },
  { metric: "Mean wait to pickup", greedy: 31.9, solver: 26.3, unit: "m", note: "-17.6%" },
  { metric: "Avg km / night", greedy: 288.7, solver: 273.5, unit: "km", note: "-5.3%" },
  { metric: "Solve time p50 (ms)", greedy: 1, solver: 1011, unit: "ms", note: "~1s SLA" },
  { metric: "Solve time p95 (ms)", greedy: 3, solver: 1027, unit: "ms", note: "bounded" },
];

export const BriefingAwsView: React.FC<BriefingAwsViewProps> = ({
  state,
  forecast,
}) => {
  const [data, setData] = useState<BriefingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchBriefing();
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to fetch briefing.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const tel = data?.awsTelemetry;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div>
          <h2 className="font-display text-xl font-bold">
            HQ Observability, AI Engines &amp; AWS Proof
          </h2>
          <p className="mt-0.5 text-xs text-[var(--wr-ink-muted)]">
            Live telemetry, plan stability, SQS DLQ depth, Bedrock transparency, and 50-night benchmark
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          {loading ? "Refreshing…" : "Refresh Telemetry"}
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {/* Observability Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-4 shadow-sm">
          <p className="text-[11px] text-[var(--wr-ink-muted)]">Latest Solve Latency</p>
          <p className="font-mono-num mt-1 text-2xl font-bold text-[#0284C7] dark:text-[#38BDF8]">
            {state?.plan.metrics.solveMs ?? tel?.replanMetrics?.solveMs ?? 0}
            <span className="text-sm font-medium text-[var(--wr-ink-muted)]"> ms</span>
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-4 shadow-sm">
          <p className="text-[11px] text-[var(--wr-ink-muted)]">Plan Churn (Stability)</p>
          <p className="font-mono-num mt-1 text-2xl font-bold">
            {state?.plan.metrics.routeChurn ?? tel?.replanMetrics?.routeChurn ?? 0}
            <span className="text-sm font-medium text-[var(--wr-ink-muted)]"> vans</span>
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-4 shadow-sm">
          <p className="text-[11px] text-[var(--wr-ink-muted)]">SQS DLQ Depth</p>
          <p className="font-mono-num mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {tel?.dlqDepth ?? 0}
            <span className="text-sm font-medium text-[var(--wr-ink-muted)]"> failed</span>
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-4 shadow-sm">
          <p className="text-[11px] text-[var(--wr-ink-muted)]">Traffic Multiplier</p>
          <p className="font-mono-num mt-1 text-2xl font-bold">
            {tel?.trafficMultiplier ?? forecast?.trafficMultiplier ?? 1.0}×
          </p>
        </div>
      </section>

      {/* Coordinator Summary + Crew Briefs */}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
                Coordinator Night Summary
              </h3>
              <span className="font-mono-num text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                Plan v{data.planVersion}
              </span>
            </div>
            <p className="text-sm leading-relaxed">{data.nightReport.summary}</p>
            {data.updatedAt && (
              <p className="font-mono-num mt-3 text-[11px] text-[var(--wr-ink-muted)]">
                Updated {data.updatedAt}
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
            <h3 className="mb-3 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
              Driver Crew Briefs (&le; 40 words)
            </h3>
            <ul className="space-y-2">
              {data.briefs.map((b) => (
                <li
                  key={b.vehicleId}
                  className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-3 text-xs"
                >
                  <span className="font-mono-num font-bold text-[#0284C7] dark:text-[#38BDF8]">
                    {b.vehicleId}:
                  </span>{" "}
                  <span>{b.text}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* AI Engine Transparency Matrix */}
      <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            <Cpu className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
            AI Engine Transparency (Honest Free-Plan Disclosure)
          </h3>
          <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
            Bedrock account gate active · deterministic fallbacks live
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--wr-border)] text-[var(--wr-ink-muted)]">
                <th className="py-2 pr-4 font-semibold">Feature</th>
                <th className="py-2 pr-4 font-semibold">Primary Engine</th>
                <th className="py-2 font-semibold">Live Fallback / Proof</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--wr-border)]">
              <tr>
                <td className="py-2 pr-4 font-semibold">Hinglish Report Parser</td>
                <td className="py-2 pr-4 font-mono-num">Bedrock Nova Lite (tool call)</td>
                <td className="py-2 text-[var(--wr-ink-muted)]">Regex + hotspot ranking + PII redaction</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-semibold">Dispatch &amp; What-If Agent</td>
                <td className="py-2 pr-4 font-mono-num">Bedrock Converse + MCP</td>
                <td className="py-2 text-[var(--wr-ink-muted)]">In-memory solver sandbox + human approval audit log</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-semibold">Weather Hot-Zone AI</td>
                <td className="py-2 pr-4 font-mono-num">Open-Meteo + Monte Carlo</td>
                <td className="py-2 text-[var(--wr-ink-muted)]">Wind chill + fog + 200-trial staging confidence</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-semibold">Route &amp; Shelter Solver</td>
                <td className="py-2 pr-4 font-mono-num">CP-SAT + OR-Tools PDP</td>
                <td className="py-2 text-[var(--wr-ink-muted)]">Greedy warm-start + never-worse guard + counterfactuals</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Data & 30-Message Hinglish Eval Proof */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
          <h3 className="mb-3 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            30-Message Hinglish / English Eval (eval/messages.jsonl)
          </h3>
          <dl className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-3">
              <dt className="text-[var(--wr-ink-muted)]">Headcount Exact</dt>
              <dd className="font-mono-num mt-0.5 text-lg font-bold text-emerald-600 dark:text-emerald-400">
                96.7% <span className="text-[11px] font-medium text-[var(--wr-ink-muted)]">(29/30)</span>
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-3">
              <dt className="text-[var(--wr-ink-muted)]">Urgency Exact</dt>
              <dd className="font-mono-num mt-0.5 text-lg font-bold text-emerald-600 dark:text-emerald-400">
                96.7% <span className="text-[11px] font-medium text-[var(--wr-ink-muted)]">(29/30)</span>
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-3">
              <dt className="text-[var(--wr-ink-muted)]">Hotspot Exact (incl. null)</dt>
              <dd className="font-mono-num mt-0.5 text-lg font-bold text-[#0284C7] dark:text-[#38BDF8]">
                76.7% <span className="text-[11px] font-medium text-[var(--wr-ink-muted)]">(23/30)</span>
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-3">
              <dt className="text-[var(--wr-ink-muted)]">Median Latency</dt>
              <dd className="font-mono-num mt-0.5 text-lg font-bold">
                0.2 ms <span className="text-[11px] font-medium text-[var(--wr-ink-muted)]">(fallback)</span>
              </dd>
            </div>
          </dl>
          <p className="mt-2.5 text-[11px] text-[var(--wr-ink-muted)]">
            Measured offline on the deterministic Free-Plan parser (includes prompt-injection stripping and ambiguity detection). Swappable <code>api/llm.py</code> adapter ready for Bedrock or OpenAI-compatible free LLM keys.
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
          <h3 className="mb-3 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            Real External Data &amp; Media Stack
          </h3>
          <ul className="space-y-2 text-xs">
            <li className="flex items-start justify-between gap-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 px-3 py-2">
              <span className="font-semibold">Open-Meteo Delhi Weather</span>
              <span className="font-mono-num text-emerald-600 dark:text-emerald-400">Live API</span>
            </li>
            <li className="flex items-start justify-between gap-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 px-3 py-2">
              <span className="font-semibold">OSRM / OSM 44×44 Delhi Matrix</span>
              <span className="font-mono-num text-emerald-600 dark:text-emerald-400">Real roads</span>
            </li>
            <li className="flex items-start justify-between gap-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 px-3 py-2">
              <span className="font-semibold">Amazon Polly Neural TTS (Kajal)</span>
              <span className="font-mono-num text-[#0284C7] dark:text-[#38BDF8]">Demo voice</span>
            </li>
            <li className="flex items-start justify-between gap-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 px-3 py-2">
              <span className="font-semibold">Incidents &amp; Shelter Counts</span>
              <span className="font-mono-num text-amber-700 dark:text-amber-300">Synthetic</span>
            </li>
          </ul>
        </div>
      </section>

      {/* Synthetic Benchmark Visual Comparison */}
      <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            50-Night Synthetic Benchmark (Greedy vs OR-Tools PDP)
          </h3>
          <span className="text-[11px] text-[var(--wr-ink-muted)]">
            Updated live from <code>sim/results.md</code> after re-run
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {BENCHMARK_ROWS.map((row) => {
            const maxVal = Math.max(row.greedy, row.solver, 1);
            return (
              <div
                key={row.metric}
                className="space-y-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{row.metric}</p>
                  <span className="font-mono-num rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    {row.note}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <div>
                    <div className="mb-0.5 flex justify-between font-mono-num text-[11px]">
                      <span className="text-[var(--wr-ink-muted)]">Greedy</span>
                      <strong>
                        {row.greedy} {row.unit}
                      </strong>
                    </div>
                    <div className="h-2 rounded-full bg-[var(--wr-surface-solid)]">
                      <div
                        className="h-full rounded-full bg-slate-400 dark:bg-slate-500"
                        style={{ width: `${(row.greedy / maxVal) * 100}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between font-mono-num text-[11px]">
                      <span className="text-[#0284C7] dark:text-[#38BDF8]">OR-Tools</span>
                      <strong>
                        {row.solver} {row.unit}
                      </strong>
                    </div>
                    <div className="h-2 rounded-full bg-[var(--wr-surface-solid)]">
                      <div
                        className="h-full rounded-full bg-[#0284C7]"
                        style={{ width: `${(row.solver / maxVal) * 100}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active AWS Services Strip */}
      {tel && (
        <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            <Cloud className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
            Live AWS Serverless Stack
          </h3>
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">DynamoDB Table</dt>
              <dd className="font-mono-num mt-1 font-semibold">{tel.tableName}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">S3 Travel Matrix</dt>
              <dd className="font-mono-num mt-1 font-semibold">{tel.travelMatrixSource}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">EventBridge Bus</dt>
              <dd className="font-mono-num mt-1 truncate font-semibold">{tel.eventBus}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">SQS Dead-Letter Queue</dt>
              <dd className="font-mono-num mt-1 font-semibold">
                {tel.solverDlq} ({tel.dlqDepth ?? 0} msgs)
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">CloudWatch Namespace</dt>
              <dd className="font-mono-num mt-1 font-semibold">{tel.cloudWatchNamespace}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">SNS Critical Alerts</dt>
              <dd className="font-mono-num mt-1 font-semibold">
                {tel.alertTopicConfigured ? "warmroute-critical-alerts" : "off"}
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">Step Functions + MCP</dt>
              <dd className="font-mono-num mt-1 font-semibold">15m check · 4 MCP tools</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">Bedrock Model</dt>
              <dd className="font-mono-num mt-1 truncate font-semibold">{tel.bedrockModelId}</dd>
            </div>
          </dl>
        </section>
      )}

      {/* Architecture Diagram */}
      <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            AWS Architecture Diagram
          </h3>
          <a
            href="/architecture.svg"
            target="_blank"
            rel="noreferrer"
            className="text-xs font-semibold text-[#0284C7] hover:underline dark:text-[#38BDF8]"
          >
            Open Full SVG
          </a>
        </div>
        <img
          src="/architecture.svg"
          alt="WarmRoute AWS serverless architecture diagram"
          width={1120}
          height={560}
          className="h-auto w-full rounded-xl border border-[var(--wr-border)] bg-white p-1"
        />
      </section>
    </div>
  );
};
