import React, { useEffect, useState } from "react";
import { Cloud, RefreshCw, ShieldCheck } from "lucide-react";
import { fetchBriefing } from "../lib/api";
import { BriefingResponse } from "../lib/schemas";

export const BriefingAwsView: React.FC = () => {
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

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div>
          <h2 className="font-display text-xl font-bold">
            End-of-Night Briefing &amp; AWS Telemetry
          </h2>
          <p className="mt-0.5 text-xs text-[var(--wr-ink-muted)]">
            EventBridge-driven briefings, crew radio orders, and live AWS architecture proof
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#0284C7] px-4 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          {loading ? "Refreshing…" : "Refresh Briefing"}
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700"
        >
          {errorMsg}
        </div>
      )}

      {/* Coordinator End-of-Night Summary + Crew Briefs */}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
                Coordinator Night Summary
              </h3>
              <span className="font-mono-num text-xs font-semibold text-[#0284C7]">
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
            <ul className="space-y-2.5">
              {data.briefs.map((b) => (
                <li
                  key={b.vehicleId}
                  className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 p-3 text-xs"
                >
                  <span className="font-mono-num font-bold text-[#0284C7]">{b.vehicleId}:</span>{" "}
                  <span>{b.text}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* Active AWS Services Strip */}
      {data?.awsTelemetry && (
        <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            <Cloud className="h-4 w-4 text-[#0284C7]" aria-hidden="true" />
            Live AWS Services Active on Free Plan
          </h3>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">DynamoDB Single Table</dt>
              <dd className="font-mono-num mt-1 font-semibold">{data.awsTelemetry.tableName}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">S3 Travel Matrix</dt>
              <dd className="font-mono-num mt-1 font-semibold">{data.awsTelemetry.travelMatrixSource}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">EventBridge Bus</dt>
              <dd className="font-mono-num mt-1 truncate font-semibold">{data.awsTelemetry.eventBus}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">SQS Dead-Letter Queue</dt>
              <dd className="font-mono-num mt-1 font-semibold">{data.awsTelemetry.solverDlq}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">CloudWatch Metrics</dt>
              <dd className="font-mono-num mt-1 font-semibold">{data.awsTelemetry.cloudWatchNamespace}</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">SNS Critical Alerts</dt>
              <dd className="font-mono-num mt-1 font-semibold">
                {data.awsTelemetry.alertTopicConfigured ? "warmroute-critical-alerts" : "off"}
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">OR-Tools Container</dt>
              <dd className="font-mono-num mt-1 font-semibold">Python 3.12 ECR</dd>
            </div>
            <div className="rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/50 p-3">
              <dt className="text-[var(--wr-ink-muted)]">Bedrock Integration</dt>
              <dd className="font-mono-num mt-1 truncate font-semibold">
                {data.awsTelemetry.bedrockModelId} (fallback ready)
              </dd>
            </div>
          </dl>
        </section>
      )}

      {/* Architecture Diagram */}
      <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-display text-sm font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
            <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            AWS Architecture Diagram
          </h3>
          <a
            href="/architecture.svg"
            target="_blank"
            rel="noreferrer"
            className="text-xs font-semibold text-[#0284C7] hover:underline"
          >
            Open Full SVG
          </a>
        </div>
        <img
          src="/architecture.svg"
          alt="WarmRoute AWS serverless architecture diagram"
          width={1120}
          height={560}
          className="h-auto w-full rounded-xl border border-[var(--wr-border)] bg-white"
        />
      </section>
    </div>
  );
};
