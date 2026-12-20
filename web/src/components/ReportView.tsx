import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  LocateFixed,
  MapPin,
  Mic,
  MicOff,
  Phone,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Truck,
} from "lucide-react";
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMapEvents } from "react-leaflet";
import { computeVolunteerSafetyCard } from "../lib/ai";
import { createPin, parseReportMessage } from "../lib/api";
import {
  enqueueOfflinePin,
  loadOfflineQueue,
  saveOfflineQueue,
} from "../lib/offlineQueue";
import { FullState, Hotspot, Need, ParseCard } from "../lib/schemas";
import { DelhiWeather } from "../lib/weather";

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
  state: FullState;
  theme: "light" | "dark";
  weather?: DelhiWeather | null;
  online?: boolean;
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
    accent: "border-amber-500/40 bg-amber-500/10 hover:border-amber-500",
  },
  {
    id: "family",
    title: "Family / Children",
    subtitle: "3 people with child, shelter priority",
    headcount: 3,
    urgency: 3,
    needs: ["child", "blanket"],
    accent: "border-[#0284C7]/40 bg-[#0284C7]/10 hover:border-[#0284C7]",
  },
  {
    id: "medical",
    title: "Medical · Call 112 Notice",
    subtitle: "Ill or injured — urgent priority",
    headcount: 1,
    urgency: 3,
    needs: ["medical"],
    accent: "border-rose-500/40 bg-rose-500/10 hover:border-rose-500",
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

const MapTapSelector: React.FC<{
  onTapCoords: (lat: number, lng: number) => void;
}> = ({ onTapCoords }) => {
  useMapEvents({
    click(ev) {
      onTapCoords(ev.latlng.lat, ev.latlng.lng);
    },
  });
  return null;
};

export const ReportView: React.FC<ReportViewProps> = ({
  hotspots,
  state,
  theme,
  weather = null,
  online = true,
  onPinCreated,
}) => {
  const [message, setMessage] = useState("");
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [parseCard, setParseCard] = useState<ParseCard | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [trackedPinId, setTrackedPinId] = useState<string | null>(null);
  const [queuedCount, setQueuedCount] = useState<number>(() => loadOfflineQueue().length);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsLabel, setGpsLabel] = useState<string | null>(null);
  const [voiceLang, setVoiceLang] = useState<"en-IN" | "hi-IN">("en-IN");

  const [kindFilter, setKindFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [hotspotId, setHotspotId] = useState<string>(hotspots[0]?.id ?? "H001");
  const [headcount, setHeadcount] = useState<number>(2);
  const [urgency, setUrgency] = useState<1 | 2 | 3>(2);
  const [needs, setNeeds] = useState<Need[]>([]);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // Auto-sync queued offline reports when network returns
  useEffect(() => {
    if (!online) return;
    const queue = loadOfflineQueue();
    if (queue.length === 0) return;
    let cancelled = false;
    void (async () => {
      const remaining = [];
      let synced = 0;
      for (const item of queue) {
        try {
          await createPin(item.input);
          synced += 1;
        } catch {
          remaining.push(item);
        }
      }
      if (!cancelled) {
        saveOfflineQueue(remaining);
        setQueuedCount(remaining.length);
        if (synced > 0) {
          setSyncNote(`Synced ${synced} offline ${synced === 1 ? "report" : "reports"} to WarmRoute Dispatch.`);
          onPinCreated();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [online, onPinCreated]);

  const selectedHotspot = useMemo(
    () => hotspots.find((h) => h.id === hotspotId) ?? hotspots[0],
    [hotspots, hotspotId]
  );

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

  const existingAtHotspot = useMemo(
    () =>
      state.pins.filter(
        (p) =>
          p.hotspotId === hotspotId &&
          (p.status === "OPEN" || p.status === "ASSIGNED" || p.status === "PICKED_UP")
      ),
    [state.pins, hotspotId]
  );

  const safetyCard = useMemo(
    () => computeVolunteerSafetyCard(needs, urgency, weather),
    [needs, urgency, weather]
  );

  const trackedStatus = useMemo(() => {
    if (!trackedPinId) return null;
    const pin = state.pins.find((p) => p.id === trackedPinId);
    if (!pin) return null;
    let assignedVehName: string | null = null;
    let pickupEta: number | null = null;
    for (const r of state.plan.routes) {
      const stop = r.stops.find((s) => s.pinId === pin.id && s.type === "pickup");
      if (stop) {
        assignedVehName =
          state.vehicles.find((v) => v.id === r.vehicleId)?.name ?? r.vehicleId;
        pickupEta = stop.etaMinutes;
        break;
      }
      if (r.stops.some((s) => s.pinId === pin.id && s.type === "dropoff")) {
        assignedVehName =
          state.vehicles.find((v) => v.id === r.vehicleId)?.name ?? r.vehicleId;
      }
    }
    const hsName = hotspots.find((h) => h.id === pin.hotspotId)?.name ?? pin.hotspotId;
    return { pin, assignedVehName, pickupEta, hsName };
  }, [trackedPinId, state.pins, state.plan.routes, state.vehicles, hotspots]);

  const snapNearestHotspot = (lat: number, lng: number, prefix: string) => {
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
      setGpsLabel(`${prefix}: ${nearest.name}`);
    }
  };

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
        snapNearestHotspot(lat, lng, "GPS matched");
      },
      () => {
        setErrorMsg("Location permission blocked or denied; tap the map or pick a station below.");
      },
      { timeout: 6000 }
    );
  };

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
    rec.lang = voiceLang;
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
    setErrorMsg(null);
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
    setParsing(true);
    try {
      const card = await parseReportMessage(
        message,
        gpsCoords?.lat,
        gpsCoords?.lng
      );
      setParseCard(card);
      applyExtractedReport(card);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not read note; verify below.");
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
    setSyncNote(null);
    const input = {
      hotspotId,
      headcount,
      urgency,
      needs,
      rawMessage: rawMsg ? rawMsg.slice(0, 500) : undefined,
    };
    if (!online) {
      const next = enqueueOfflinePin(input);
      setQueuedCount(next.length);
      setMessage("");
      setSyncNote("Saved offline — will auto-send when mobile signal returns.");
      return;
    }
    setSubmitting(true);
    try {
      const created = await createPin(input);
      setTrackedPinId(created.id);
      setParseCard(null);
      setMessage("");
      onPinCreated();
    } catch {
      const next = enqueueOfflinePin(input);
      setQueuedCount(next.length);
      setSyncNote("Network unreachable — report queued safely on device for auto-sync.");
    } finally {
      setSubmitting(false);
    }
  };

  const hasHighRiskFlag =
    parseCard?.flags.includes("medical") ||
    parseCard?.flags.includes("child") ||
    needs.includes("medical") ||
    needs.includes("child");

  const tileBase =
    theme === "light"
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
      : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
  const tileRef =
    theme === "light"
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
      : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 sm:p-6">
      {(queuedCount > 0 || syncNote) && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200"
        >
          <CloudOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {syncNote ?? `${queuedCount} ${queuedCount === 1 ? "report" : "reports"} queued offline awaiting network sync.`}
          </span>
        </div>
      )}

      {/* Uber-Style Live Post-Submit Tracker + AI Safety Guidance */}
      {trackedStatus && (
        <section
          role="status"
          aria-live="polite"
          className="space-y-3 rounded-2xl border-2 border-[#059669] bg-[var(--wr-surface-solid)] p-4 shadow-md"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                {trackedStatus.assignedVehName ? (
                  <Truck className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <div>
                <p className="font-display text-sm font-bold">
                  {trackedStatus.pin.status === "DELIVERED"
                    ? "Dropped safely at shelter"
                    : trackedStatus.pin.status === "PICKED_UP"
                    ? `${trackedStatus.assignedVehName ?? "Patrol Van"} picked up · Heading to shelter`
                    : trackedStatus.assignedVehName
                    ? `${trackedStatus.assignedVehName} assigned${
                        trackedStatus.pickupEta !== null
                          ? ` · ETA ${trackedStatus.pickupEta} min`
                          : ""
                      }`
                    : "Request logged · Matching nearest patrol van…"}
                </p>
                <p className="mt-0.5 text-xs text-[var(--wr-ink-muted)]">
                  {trackedStatus.hsName} · {trackedStatus.pin.headcount} people ·{" "}
                  <span className="font-mono-num font-semibold">{trackedStatus.pin.status}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTrackedPinId(null)}
              className="text-xs font-semibold text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
            >
              Done
            </button>
          </div>

          <div className="rounded-xl border border-[#0284C7]/25 bg-[#0284C7]/6 p-3 text-xs">
            <p className="mb-1 flex items-center gap-1.5 font-display font-bold text-[#0284C7] dark:text-[#38BDF8]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {safetyCard.title}
            </p>
            <ul className="space-y-0.5 text-[11px] text-[var(--wr-ink)]">
              {safetyCard.tips.map((tip) => (
                <li key={tip}>• {tip}</li>
              ))}
            </ul>
            {safetyCard.call112 && (
              <a
                href="tel:112"
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white"
              >
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                Call 112 Now
              </a>
            )}
          </div>
        </section>
      )}

      {/* Interactive Pin-Drop Pickup Map */}
      <section className="overflow-hidden rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] shadow-sm">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--wr-border)] px-4 py-3">
          <div>
            <h2 className="font-display text-lg font-bold">Request Patrol Pickup</h2>
            <p className="text-xs text-[var(--wr-ink-muted)]">
              Tap map or use GPS · Offline-safe &amp; PII-redacted
            </p>
          </div>
          <button
            type="button"
            onClick={handleUseGps}
            className="flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0284C7] px-3.5 text-xs font-bold text-white shadow-xs hover:bg-[#0369A1]"
          >
            <LocateFixed className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Use GPS
          </button>
        </div>

        <div className="relative h-48 w-full bg-[var(--wr-bg)]">
          <MapContainer
            center={[selectedHotspot?.lat ?? 28.6358, selectedHotspot?.lng ?? 77.2245]}
            zoom={12}
            maxZoom={18}
            style={{ height: "100%", width: "100%" }}
            zoomControl={false}
          >
            <MapTapSelector
              onTapCoords={(lat, lng) => snapNearestHotspot(lat, lng, "Map pin snapped")}
            />
            <TileLayer key={`r-base-${theme}`} url={tileBase} maxNativeZoom={16} maxZoom={18} />
            <TileLayer key={`r-ref-${theme}`} url={tileRef} maxNativeZoom={16} maxZoom={18} />
            {hotspots.map((hs) => {
              const selected = hs.id === hotspotId;
              return (
                <CircleMarker
                  key={hs.id}
                  center={[hs.lat, hs.lng]}
                  radius={selected ? 9 : 4.5}
                  eventHandlers={{
                    click: () => {
                      setHotspotId(hs.id);
                      setGpsLabel(`Selected spot: ${hs.name}`);
                    },
                  }}
                  pathOptions={{
                    color: selected ? "#FFFFFF" : "#0284C7",
                    fillColor: selected ? "#E11D48" : "#0284C7",
                    fillOpacity: selected ? 1 : 0.45,
                    weight: selected ? 2.5 : 1,
                  }}
                >
                  {selected && (
                    <Tooltip permanent direction="top" offset={[0, -8]}>
                      {hs.name}
                    </Tooltip>
                  )}
                </CircleMarker>
              );
            })}
          </MapContainer>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          {gpsLabel && (
            <p className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-medium text-[#0284C7] dark:text-[#38BDF8]">
              {gpsLabel}
            </p>
          )}

          {existingAtHotspot.length > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/12 p-3 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Possible duplicate:</strong> {existingAtHotspot.length} active{" "}
                {existingAtHotspot.length === 1 ? "report" : "reports"} already at{" "}
                <strong>{selectedHotspot?.name}</strong> (
                {existingAtHotspot.reduce((s, p) => s + p.headcount, 0)} people · {existingAtHotspot[0].status}). Only submit if this is a different group.
              </span>
            </div>
          )}

          {/* 1-Tap Quick Situation Presets */}
          <div>
            <p className="mb-2 text-xs font-semibold text-[var(--wr-ink-muted)]">
              Situation preset (1 tap):
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className={`min-h-[54px] rounded-xl border p-3 text-left transition-colors ${preset.accent}`}
                >
                  <p className="font-display text-xs font-bold">{preset.title}</p>
                  <p className="mt-0.5 text-[11px] text-[var(--wr-ink-muted)]">
                    {preset.subtitle}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Voice / Say-it Hinglish Parser */}
          <form onSubmit={handleAnalyze} className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="sayit-input" className="block text-xs font-semibold">
                AI voice / Hinglish auto-fill (phone/ID auto-redacted)
              </label>
              {speechSupported && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setVoiceLang((l) => (l === "en-IN" ? "hi-IN" : "en-IN"))}
                    className="min-h-[32px] rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-[11px] font-bold"
                  >
                    {voiceLang === "en-IN" ? "EN" : "हिंदी"}
                  </button>
                  <button
                    type="button"
                    onClick={toggleVoice}
                    className={`flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold ${
                      listening
                        ? "border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-200"
                        : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink)]"
                    }`}
                  >
                    {listening ? (
                      <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Mic className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
                    )}
                    {listening ? "Listening…" : "Speak"}
                  </button>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <input
                id="sayit-input"
                type="text"
                maxLength={500}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="e.g. 3 log station ke paas so rahe hain…"
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-bg)] px-3 text-sm"
              />
              <button
                type="submit"
                disabled={parsing || !message.trim() || !online}
                className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#0284C7]/40 bg-[#0284C7]/12 px-3 text-xs font-bold text-[#0284C7] hover:bg-[#0284C7]/20 disabled:opacity-40 dark:text-[#38BDF8]"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {parsing ? "Reading…" : "Auto-Fill"}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setMessage(s)}
                  className="rounded-md border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 px-2 py-1 text-[11px] text-[var(--wr-ink-muted)] hover:border-[#0284C7]"
                >
                  {s.slice(0, 36)}…
                </button>
              ))}
            </div>
          </form>

          {/* AI Parse Confidence Bars */}
          {parseCard?.report.confidence && (
            <div className="rounded-xl border border-[#0284C7]/30 bg-[#0284C7]/6 p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-display font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  AI Extraction Confidence
                </span>
                <span className="font-mono-num text-[10px] uppercase text-[var(--wr-ink-muted)]">
                  {parseCard.status}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["Count", parseCard.report.confidence.headcount],
                    ["Urgency", parseCard.report.confidence.urgency],
                    ["Location", parseCard.report.confidence.location],
                  ] as const
                ).map(([label, score]) => (
                  <div key={label}>
                    <div className="mb-0.5 flex justify-between font-mono-num text-[10px]">
                      <span>{label}</span>
                      <strong>{Math.round(score * 100)}%</strong>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--wr-surface-solid)]">
                      <div
                        className="h-full rounded-full bg-[#0284C7]"
                        style={{ width: `${Math.round(score * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              {parseCard.report.clarifying_question && (
                <p className="mt-2 text-[11px] font-medium">
                  {parseCard.report.clarifying_question}
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700 dark:text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      <section
        aria-label="Pickup request details"
        className="space-y-4 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm"
      >
        {hasHighRiskFlag && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Medical / Child priority:</strong> For life-threatening emergencies call <strong>112</strong> immediately.
            </span>
          </div>
        )}

        {parseCard?.candidates && parseCard.candidates.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {parseCard.candidates.map((c) => (
              <button
                key={c.hotspotId}
                type="button"
                onClick={() => setHotspotId(c.hotspotId)}
                className={`flex min-h-[38px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold ${
                  hotspotId === c.hotspotId
                    ? "border-[#0284C7] bg-[#0284C7]/15 text-[#0284C7] dark:text-[#38BDF8]"
                    : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)]"
                }`}
              >
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                {c.name}
              </button>
            ))}
          </div>
        )}

        {/* Location Picker */}
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {KIND_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setKindFilter(f.id)}
                className={`min-h-[32px] rounded-full border px-2.5 text-xs font-semibold ${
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
          <select
            id="manual-hotspot"
            aria-label="Pickup location"
            value={hotspotId}
            onChange={(e) => setHotspotId(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-[var(--wr-border)] bg-[var(--wr-bg)] px-3 text-sm font-semibold"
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
              className="h-[42px] w-[42px] rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-lg font-bold"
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
              className="h-[42px] w-[42px] rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-lg font-bold"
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
                { id: 1, label: "1 · Safe", cls: "border-emerald-600 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
                { id: 2, label: "2 · Outside", cls: "border-amber-600 bg-amber-500/15 text-amber-700 dark:text-amber-300" },
                { id: 3, label: "3 · Critical", cls: "border-rose-600 bg-rose-500/15 text-rose-700 dark:text-rose-300" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setUrgency(item.id)}
                className={`min-h-[42px] rounded-xl border px-2 text-xs font-bold ${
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
                  className={`min-h-[38px] rounded-lg border px-3 text-xs font-semibold ${
                    active
                      ? "border-[#0284C7] bg-[#0284C7]/15 text-[#0284C7] dark:text-[#38BDF8]"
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
          onClick={() => void handleConfirmPin(message)}
          className="min-h-[50px] w-full rounded-xl bg-[#059669] px-4 py-2.5 font-display text-sm font-bold text-white shadow-sm hover:bg-[#047857] disabled:opacity-50"
        >
          {submitting
            ? "Requesting Patrol Van…"
            : online
            ? "Request Patrol Van"
            : "Queue Report Offline"}
        </button>

        <p className="flex items-center justify-center gap-1.5 text-[11px] text-[var(--wr-ink-muted)]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          Phone numbers, emails, and ID digits are automatically redacted before storage.
        </p>
      </section>
    </div>
  );
};
