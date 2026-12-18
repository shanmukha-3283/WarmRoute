import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  LocateFixed,
  MapPin,
  Mic,
  MicOff,
  Search,
  Send,
} from "lucide-react";
import { createPin, parseReportMessage } from "../lib/api";
import { Hotspot, Need, ParseCard } from "../lib/schemas";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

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

const QUICK_PRESETS: {
  id: string;
  title: string;
  subtitle: string;
  headcount: number;
  urgency: 1 | 2 | 3;
  needs: Need[];
  accent: string;
}[] = [
  {
    id: "blanket",
    title: "1 Person · Needs Blanket",
    subtitle: "Sleeping outside, cold exposure",
    headcount: 1,
    urgency: 2,
    needs: ["blanket"],
    accent: "border-amber-500/40 bg-amber-500/8 hover:border-amber-600",
  },
  {
    id: "family",
    title: "Family / Children",
    subtitle: "3 people with child, shelter priority",
    headcount: 3,
    urgency: 3,
    needs: ["child", "blanket"],
    accent: "border-[#0284C7]/40 bg-[#0284C7]/8 hover:border-[#0284C7]",
  },
  {
    id: "medical",
    title: "Medical · Call 112 Notice",
    subtitle: "Ill or injured — urgent priority",
    headcount: 1,
    urgency: 3,
    needs: ["medical"],
    accent: "border-rose-500/40 bg-rose-500/8 hover:border-rose-600",
  },
];

const KIND_FILTERS = [
  { id: "all", label: "All" },
  { id: "station", label: "Stations" },
  { id: "bus_stand", label: "Bus Stands" },
  { id: "flyover", label: "Flyovers" },
  { id: "market", label: "Markets" },
  { id: "other", label: "Hospitals" },
] as const;

const SAMPLES = [
  "3 log New Delhi station ke paas so rahe hain, ek bimaar lag raha hai",
  "Two men and a child outside Kashmere Gate ISBT, no blankets",
  "station ke paas ek aadmi akela soya hai",
];

function haversineApprox(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  return dLat * dLat + dLng * dLng;
}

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

  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsLabel, setGpsLabel] = useState<string | null>(null);

  const [kindFilter, setKindFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [hotspotId, setHotspotId] = useState<string>(hotspots[0]?.id ?? "H001");
  const [headcount, setHeadcount] = useState<number>(2);
  const [urgency, setUrgency] = useState<1 | 2 | 3>(2);
  const [needs, setNeeds] = useState<Need[]>([]);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const getSpeechCtor = (): SpeechRecognitionCtor | null => {
    if (typeof window === "undefined") return null;
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  };
  const speechSupported = Boolean(getSpeechCtor());

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) return;
    setErrorMsg(null);
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setMessage((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const applyPreset = (preset: (typeof QUICK_PRESETS)[number]) => {
    setHeadcount(preset.headcount);
    setUrgency(preset.urgency);
    setNeeds(preset.needs);
    setShowManual(true);
    setSuccessMsg(null);
    setErrorMsg(null);
  };

  const filteredHotspots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return hotspots.filter((hs) => {
      if (kindFilter !== "all" && hs.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        hs.name.toLowerCase().includes(q) ||
        hs.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [hotspots, kindFilter, searchQuery]);

  const handleUseGps = () => {
    setErrorMsg(null);
    if (!("geolocation" in navigator)) {
      setErrorMsg("GPS not supported in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setGpsCoords({ lat, lng });
        let nearest = hotspots[0];
        let bestDist = Infinity;
        for (const hs of hotspots) {
          const d = haversineApprox(lat, lng, hs.lat, hs.lng);
          if (d < bestDist) {
            bestDist = d;
            nearest = hs;
          }
        }
        if (nearest) {
          setHotspotId(nearest.id);
          setGpsLabel(`Nearest to GPS: ${nearest.name}`);
          setShowManual(true);
        }
      },
      () => {
        setErrorMsg("Location permission denied; pick a hotspot manually below.");
        setShowManual(true);
      },
      { timeout: 6000 }
    );
  };

  const applyExtractedReport = (card: ParseCard) => {
    if (card.report.hotspot_id) {
      setHotspotId(card.report.hotspot_id);
    } else if (card.candidates[0]?.hotspotId) {
      setHotspotId(card.candidates[0].hotspotId);
    }
    if (typeof card.report.headcount === "number") {
      setHeadcount(card.report.headcount);
    }
    if (
      card.report.urgency === 1 ||
      card.report.urgency === 2 ||
      card.report.urgency === 3
    ) {
      setUrgency(card.report.urgency);
    }
    if (Array.isArray(card.report.needs)) {
      const validNeeds = card.report.needs.filter((n): n is Need =>
        NEEDS_OPTIONS.some((o) => o.id === n)
      );
      setNeeds(validNeeds);
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setParsing(true);
    try {
      const card = await parseReportMessage(
        message,
        gpsCoords?.lat,
        gpsCoords?.lng
      );
      setParseCard(card);
      applyExtractedReport(card);
      if (card.status === "fallback") {
        setShowManual(true);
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
      const hsName =
        hotspots.find((h) => h.id === created.hotspotId)?.name ??
        created.hotspotId;
      setSuccessMsg(`Pin confirmed at ${hsName} (${created.headcount} people).`);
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
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 sm:p-6">
      <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold">
              Field Volunteer Report
            </h2>
            <p className="mt-0.5 text-xs text-[var(--wr-ink-muted)]">
              Type in Hindi, Hinglish, or English. Nothing dispatches until you confirm.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleUseGps}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold hover:border-[#0284C7]"
            >
              <LocateFixed className="h-3.5 w-3.5 text-[#0284C7]" aria-hidden="true" />
              Use GPS
            </button>
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="min-h-[42px] rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-3 text-xs font-semibold text-[#0284C7] hover:bg-[var(--wr-surface-muted)]"
            >
              {showManual ? "Hide Form" : "Manual Form"}
            </button>
          </div>
        </div>

        {gpsLabel && (
          <p className="mb-3 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-medium text-[#0284C7]">
            {gpsLabel}
          </p>
        )}

        {/* 1-Tap Field Quick Presets */}
        <div className="mb-4">
          <p className="mb-2 text-xs font-semibold text-[var(--wr-ink-muted)]">
            Quick report presets (tap to pre-fill):
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {QUICK_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`min-h-[56px] rounded-xl border p-3 text-left transition-colors ${preset.accent}`}
              >
                <p className="font-display text-xs font-bold">{preset.title}</p>
                <p className="mt-0.5 text-[11px] text-[var(--wr-ink-muted)]">
                  {preset.subtitle}
                </p>
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleAnalyze} className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="sayit-input" className="block text-xs font-semibold">
              Or describe / dictate what you see
            </label>
            {speechSupported && (
              <button
                type="button"
                onClick={toggleVoice}
                className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold ${
                  listening
                    ? "border-rose-500 bg-rose-500/15 text-rose-700"
                    : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink)]"
                }`}
              >
                {listening ? (
                  <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Mic className="h-3.5 w-3.5 text-[#0284C7]" aria-hidden="true" />
                )}
                {listening ? "Listening…" : "Speak"}
              </button>
            )}
          </div>
          <textarea
            id="sayit-input"
            name="reportMessage"
            autoComplete="off"
            rows={3}
            maxLength={500}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="e.g. 3 log station ke paas so rahe hain, ek bimaar lag raha hai…"
            className="w-full rounded-xl border border-[var(--wr-border)] bg-[var(--wr-bg)] p-3 text-sm placeholder:text-[var(--wr-ink-muted)] focus:border-[#0284C7] focus-visible:outline-2 focus-visible:outline-[#0284C7]"
          />
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setMessage(s)}
                className="min-h-[36px] rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/70 px-2.5 py-1 text-left text-xs text-[var(--wr-ink-muted)] hover:border-[#0284C7] hover:text-[var(--wr-ink)]"
              >
                {s.slice(0, 44)}…
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={parsing || !message.trim()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0284C7] px-4 py-2.5 font-display text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0369A1] disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {parsing ? "Reading note…" : "Check Note Details"}
          </button>
        </form>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700"
        >
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-sm font-medium text-emerald-700"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      {parseCard && parseCard.status !== "fallback" && (
        <section
          aria-label="Parsed report confirmation"
          className="space-y-4 rounded-2xl border border-[#0284C7]/40 bg-[var(--wr-surface-solid)] p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold">
              Confirm Parsed Pin
            </h3>
            <span className="font-mono-num text-xs font-semibold text-[#0284C7]">
              {parseCard.status === "needs_clarification"
                ? "NEEDS CLARIFICATION"
                : "READY"}
            </span>
          </div>

          {hasHighRiskFlag && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Medical / Child priority:</strong> Verify before confirming. For emergencies call 112.
              </span>
            </div>
          )}

          {parseCard.report.clarifying_question && (
            <p className="text-sm font-medium text-amber-700">
              {parseCard.report.clarifying_question}
            </p>
          )}

          {parseCard.candidates.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {parseCard.candidates.map((c) => (
                <button
                  key={c.hotspotId}
                  type="button"
                  onClick={() => setHotspotId(c.hotspotId)}
                  className={`flex min-h-[42px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
                    hotspotId === c.hotspotId
                      ? "border-[#0284C7] bg-[#0284C7]/12 text-[#0284C7]"
                      : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)]"
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  {c.name}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={() => handleConfirmPin(message)}
            className="min-h-[48px] w-full rounded-xl bg-[#059669] px-4 py-2.5 font-display text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
          >
            {submitting ? "Dispatching…" : "Confirm & Dispatch Pin"}
          </button>
        </section>
      )}

      {showManual && (
        <section
          aria-label="Manual report form"
          className="space-y-4 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm"
        >
          <h3 className="font-display text-base font-bold">
            Dispatch Details
          </h3>

          {parseCard?.status === "fallback" && (
            <div
              role="status"
              aria-live="polite"
              className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs"
            >
              <p className="font-medium">
                Pre-filled count, urgency &amp; location matches from your note — please confirm below before sending:
              </p>
              {parseCard.candidates.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {parseCard.candidates.map((c) => (
                    <button
                      key={c.hotspotId}
                      type="button"
                      onClick={() => setHotspotId(c.hotspotId)}
                      className={`min-h-[38px] rounded-lg border px-2.5 text-xs font-semibold ${
                        hotspotId === c.hotspotId
                          ? "border-[#0284C7] bg-[#0284C7]/15 text-[#0284C7]"
                          : "border-[var(--wr-border)] bg-[var(--wr-surface-solid)]"
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Category + Search Filter */}
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {KIND_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setKindFilter(f.id)}
                  className={`min-h-[34px] rounded-full border px-3 text-xs font-semibold ${
                    kindFilter === f.id
                      ? "border-[#0284C7] bg-[#0284C7] text-white"
                      : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-[var(--wr-ink-muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label="Search hotspot"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Delhi station, flyover, market…"
                className="min-h-[42px] w-full rounded-xl border border-[var(--wr-border)] bg-[var(--wr-bg)] pr-3 pl-9 text-sm"
              />
            </div>
            <label htmlFor="manual-hotspot" className="block text-xs font-semibold">
              Hotspot Location ({filteredHotspots.length})
            </label>
            <select
              id="manual-hotspot"
              value={hotspotId}
              onChange={(e) => setHotspotId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[var(--wr-border)] bg-[var(--wr-bg)] px-3 text-sm"
            >
              {(filteredHotspots.length > 0 ? filteredHotspots : hotspots).map((hs) => (
                <option key={hs.id} value={hs.id}>
                  {hs.name} ({hs.kind})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 border-y border-[var(--wr-border)] py-3">
            <span className="text-xs font-semibold">People count</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Decrease headcount"
                onClick={() => setHeadcount((c) => Math.max(1, c - 1))}
                className="h-[44px] w-[44px] rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-lg font-bold"
              >
                -
              </button>
              <span className="font-mono-num min-w-[28px] text-center text-lg font-bold">
                {headcount}
              </span>
              <button
                type="button"
                aria-label="Increase headcount"
                onClick={() => setHeadcount((c) => Math.min(50, c + 1))}
                className="h-[44px] w-[44px] rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-lg font-bold"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-semibold">Urgency</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 1, label: "1 · Safe", cls: "border-emerald-600 bg-emerald-500/15 text-emerald-700" },
                  { id: 2, label: "2 · Outside", cls: "border-amber-600 bg-amber-500/15 text-amber-700" },
                  { id: 3, label: "3 · Critical", cls: "border-rose-600 bg-rose-500/15 text-rose-700" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setUrgency(item.id)}
                  className={`min-h-[44px] rounded-xl border px-2 text-xs font-bold ${
                    urgency === item.id
                      ? item.cls
                      : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-semibold">Needs</span>
            <div className="flex flex-wrap gap-2">
              {NEEDS_OPTIONS.map((opt) => {
                const active = needs.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleNeed(opt.id)}
                    className={`min-h-[42px] rounded-lg border px-3 text-xs font-semibold ${
                      active
                        ? "border-[#0284C7] bg-[#0284C7]/15 text-[#0284C7]"
                        : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)]"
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
            onClick={() => handleConfirmPin(message)}
            className="min-h-[48px] w-full rounded-xl bg-[#059669] px-4 py-2.5 font-display text-sm font-semibold text-white shadow-sm hover:bg-[#047857] disabled:opacity-50"
          >
            {submitting ? "Submitting…" : "Submit Pin"}
          </button>
        </section>
      )}
    </div>
  );
};
