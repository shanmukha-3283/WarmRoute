import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, MapPin, Send } from "lucide-react";
import { createPin, parseReportMessage } from "../lib/api";
import { Hotspot, Need, ParseCard } from "../lib/schemas";

interface ReportViewProps {
  hotspots: Hotspot[];
  onPinCreated: () => void;
}

const NEEDS_OPTIONS: { id: Need; label: string }[] = [
  { id: "medical", label: "Medical" },
  { id: "blanket", label: "Blankets" },
  { id: "food", label: "Food" },
  { id: "child", label: "Child" },
  { id: "elderly", label: "Elderly" },
];

const SAMPLES = [
  "3 log New Delhi station ke paas so rahe hain, ek bimaar lag raha hai",
  "Two men and a child outside Kashmere Gate ISBT, no blankets",
  "station ke paas ek aadmi akela soya hai",
];

export const ReportView: React.FC<ReportViewProps> = ({
  hotspots,
  onPinCreated,
}) => {
  const [message, setMessage] = useState("");
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [parseCard, setParseCard] = useState<ParseCard | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Editable pin fields (shared between Parse Card and Manual Form)
  const [hotspotId, setHotspotId] = useState<string>(hotspots[0]?.id ?? "H001");
  const [headcount, setHeadcount] = useState<number>(2);
  const [urgency, setUrgency] = useState<1 | 2 | 3>(2);
  const [needs, setNeeds] = useState<Need[]>([]);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setParsing(true);
    try {
      const card = await parseReportMessage(message);
      setParseCard(card);
      if (card.status === "fallback") {
        if (card.candidates[0]?.hotspotId) {
          setHotspotId(card.candidates[0].hotspotId);
        }
        setShowManual(true);
      } else {
        if (card.report.hotspot_id) {
          setHotspotId(card.report.hotspot_id);
        } else if (card.candidates[0]?.hotspotId) {
          setHotspotId(card.candidates[0].hotspotId);
        }
        if (typeof card.report.headcount === "number") {
          setHeadcount(card.report.headcount);
        }
        if (card.report.urgency === 1 || card.report.urgency === 2 || card.report.urgency === 3) {
          setUrgency(card.report.urgency);
        }
        if (Array.isArray(card.report.needs)) {
          const validNeeds = card.report.needs.filter((n): n is Need =>
            NEEDS_OPTIONS.some((o) => o.id === n)
          );
          setNeeds(validNeeds);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not parse report.");
      setShowManual(true);
    } finally {
      setParsing(false);
    }
  };

  const toggleNeed = (need: Need) => {
    setNeeds((prev) =>
      prev.includes(need) ? prev.filter((n) => n !== need) : [...prev, need]
    );
  };

  const handleConfirmPin = async (rawMsg?: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const created = await createPin({
        hotspotId,
        headcount,
        urgency,
        needs,
        rawMessage: rawMsg ? rawMsg.slice(0, 500) : undefined,
      });
      const hsName = hotspots.find((h) => h.id === created.hotspotId)?.name ?? created.hotspotId;
      setSuccessMsg(`Dispatched pin at ${hsName} for ${created.headcount} people.`);
      setParseCard(null);
      setMessage("");
      onPinCreated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save pin.");
    } finally {
      setSubmitting(false);
    }
  };

  const hasHighRiskFlag =
    parseCard?.flags.includes("medical") ||
    parseCard?.flags.includes("child") ||
    needs.includes("medical") ||
    needs.includes("child");

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
      <div className="rounded-2xl border border-sky-300/20 bg-[#111B2E] p-4 shadow-lg">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Volunteer Field Report
            </h2>
            <p className="text-xs text-slate-300">
              Type in Hindi, Hinglish, or English. Nothing dispatches until you confirm.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="min-h-[44px] rounded-lg border border-slate-600 bg-[#17233A] px-3 text-xs font-medium text-sky-200 hover:border-sky-300/40"
          >
            {showManual ? "Hide Manual Form" : "Manual Form"}
          </button>
        </div>

        {/* Say-it Form */}
        <form onSubmit={handleAnalyze} className="space-y-3">
          <label htmlFor="sayit-input" className="block text-xs font-medium text-slate-200">
            Describe what you see
          </label>
          <textarea
            id="sayit-input"
            name="reportMessage"
            autoComplete="off"
            rows={3}
            maxLength={500}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="e.g. 3 log station ke paas so rahe hain, ek bimaar lag raha hai…"
            className="w-full rounded-xl border border-slate-600 bg-[#0B1220] p-3 text-sm text-slate-100 placeholder:text-slate-400 focus:border-sky-300 focus-visible:outline-2 focus-visible:outline-sky-300"
          />
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setMessage(s)}
                className="min-h-[36px] rounded-full border border-slate-700 bg-[#0B1220]/70 px-3 py-1 text-left text-xs text-slate-300 hover:border-sky-300/40 hover:text-sky-200 focus-visible:outline-2 focus-visible:outline-sky-300"
              >
                {s.slice(0, 44)}…
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={parsing || !message.trim()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#7DD3FC] px-4 py-2.5 font-display text-sm font-semibold text-[#0B1220] transition-colors hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {parsing ? "Extracting fields…" : "Parse Report"}
          </button>
        </form>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/40 bg-rose-500/15 p-3 text-sm text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 p-3 text-sm text-emerald-200"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Parse Card */}
      {parseCard && parseCard.status !== "fallback" && (
        <section
          aria-label="Parsed report confirmation"
          className="space-y-3 rounded-2xl border border-sky-300/30 bg-[#111B2E] p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-slate-100">
              Confirm Parsed Pin
            </h3>
            <span className="rounded bg-sky-300/15 px-2 py-0.5 text-xs font-medium text-sky-200">
              {parseCard.status === "needs_clarification"
                ? "Needs clarification"
                : "Ready to confirm"}
            </span>
          </div>

          {hasHighRiskFlag && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-400/50 bg-rose-500/15 p-3 text-xs text-rose-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <span>
                <strong>Medical / Child alert:</strong> Verify details and tap Confirm manually. For life-threatening emergencies in India call 112.
              </span>
            </div>
          )}

          {parseCard.flags.includes("headcount_unconfirmed") && (
            <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
              Headcount was unclear in the message and defaulted to 1. Adjust below if needed.
            </div>
          )}

          {parseCard.report.clarifying_question && (
            <p className="text-sm font-medium text-amber-200">
              {parseCard.report.clarifying_question}
            </p>
          )}

          {parseCard.candidates.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs text-slate-300">Tap matching location:</p>
              <div className="flex flex-wrap gap-2">
                {parseCard.candidates.map((c) => {
                  const selected = hotspotId === c.hotspotId;
                  return (
                    <button
                      key={c.hotspotId}
                      type="button"
                      onClick={() => setHotspotId(c.hotspotId)}
                      className={`flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium ${
                        selected
                          ? "border-sky-300 bg-sky-300/20 text-sky-100"
                          : "border-slate-600 bg-[#0B1220] text-slate-200"
                      }`}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-[#0B1220] p-2.5">
              <span className="text-slate-400">Headcount</span>
              <div className="mt-1 flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease count"
                  onClick={() => setHeadcount((c) => Math.max(1, c - 1))}
                  className="h-[44px] w-[44px] rounded-lg border border-slate-600 bg-[#17233A] text-base font-bold"
                >
                  -
                </button>
                <span className="min-w-[24px] text-center text-base font-semibold">
                  {headcount}
                </span>
                <button
                  type="button"
                  aria-label="Increase count"
                  onClick={() => setHeadcount((c) => Math.min(50, c + 1))}
                  className="h-[44px] w-[44px] rounded-lg border border-slate-600 bg-[#17233A] text-base font-bold"
                >
                  +
                </button>
              </div>
            </div>

            <div className="rounded-lg bg-[#0B1220] p-2.5">
              <span className="text-slate-400">Urgency</span>
              <div className="mt-1 flex gap-1.5">
                {([1, 2, 3] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUrgency(u)}
                    className={`min-h-[44px] flex-1 rounded-lg border text-xs font-semibold ${
                      urgency === u
                        ? u === 3
                          ? "border-rose-400 bg-rose-500/25 text-rose-100"
                          : u === 2
                          ? "border-amber-400 bg-amber-500/25 text-amber-100"
                          : "border-emerald-400 bg-emerald-500/25 text-emerald-100"
                        : "border-slate-700 bg-[#17233A] text-slate-300"
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => handleConfirmPin(message)}
            className="min-h-[48px] w-full rounded-xl bg-[#34D399] px-4 py-2.5 font-display text-sm font-semibold text-[#0B1220] transition hover:bg-emerald-300 disabled:opacity-50"
          >
            {submitting ? "Dispatching..." : "Confirm & Dispatch Pin"}
          </button>
        </section>
      )}

      {/* Manual Fallback Form */}
      {showManual && (
        <section
          aria-label="Manual report form"
          className="space-y-4 rounded-2xl border border-slate-700 bg-[#111B2E] p-4"
        >
          <h3 className="font-display text-base font-semibold text-slate-100">
            Manual Pin Form
          </h3>

          {parseCard?.status === "fallback" && (
            <div
              role="status"
              aria-live="polite"
              className="space-y-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-100"
            >
              <p>
                Bedrock parser unavailable — pre-selected the closest matching hotspot below. Verify details and tap Submit Pin.
              </p>
              {parseCard.candidates.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {parseCard.candidates.map((c) => (
                    <button
                      key={c.hotspotId}
                      type="button"
                      onClick={() => setHotspotId(c.hotspotId)}
                      className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-medium ${
                        hotspotId === c.hotspotId
                          ? "border-sky-300 bg-sky-300/20 text-sky-100"
                          : "border-slate-600 bg-[#0B1220] text-slate-200"
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <label htmlFor="manual-hotspot" className="mb-1 block text-xs text-slate-300">
              Hotspot Location
            </label>
            <select
              id="manual-hotspot"
              value={hotspotId}
              onChange={(e) => setHotspotId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-600 bg-[#0B1220] px-3 text-sm text-slate-100"
            >
              {hotspots.map((hs) => (
                <option key={hs.id} value={hs.id}>
                  {hs.name} ({hs.kind})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-xs text-slate-300">People count</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Decrease headcount"
                onClick={() => setHeadcount((c) => Math.max(1, c - 1))}
                className="h-[44px] w-[44px] rounded-lg border border-slate-600 bg-[#0B1220] text-lg font-bold"
              >
                -
              </button>
              <span className="min-w-[28px] text-center font-display text-lg font-semibold">
                {headcount}
              </span>
              <button
                type="button"
                aria-label="Increase headcount"
                onClick={() => setHeadcount((c) => Math.min(50, c + 1))}
                className="h-[44px] w-[44px] rounded-lg border border-slate-600 bg-[#0B1220] text-lg font-bold"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs text-slate-300">Urgency</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 1, label: "1 · Safe", cls: "border-emerald-400 bg-emerald-500/20 text-emerald-100" },
                  { id: 2, label: "2 · Outside", cls: "border-amber-400 bg-amber-500/20 text-amber-100" },
                  { id: 3, label: "3 · Critical", cls: "border-rose-400 bg-rose-500/20 text-rose-100" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setUrgency(item.id)}
                  className={`min-h-[44px] rounded-xl border px-2 text-xs font-semibold ${
                    urgency === item.id
                      ? item.cls
                      : "border-slate-700 bg-[#0B1220] text-slate-300"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs text-slate-300">Needs</span>
            <div className="flex flex-wrap gap-2">
              {NEEDS_OPTIONS.map((opt) => {
                const active = needs.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleNeed(opt.id)}
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium ${
                      active
                        ? "border-sky-300 bg-sky-300/20 text-sky-100"
                        : "border-slate-700 bg-[#0B1220] text-slate-300"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => handleConfirmPin()}
            className="min-h-[48px] w-full rounded-xl bg-[#7DD3FC] px-4 py-2.5 font-display text-sm font-semibold text-[#0B1220] hover:bg-sky-300 disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit Pin"}
          </button>
        </section>
      )}
    </div>
  );
};
