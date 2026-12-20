import React, { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Navigation,
  PackageCheck,
  Radio,
  ShieldAlert,
  Sparkles,
  Truck,
  UserX,
  Volume2,
} from "lucide-react";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import { buildBilingualBrief, computePinColdRisk, computeStopPrepKit, formatWaitDuration } from "../lib/ai";
import {
  fetchBriefing,
  updatePinStatus,
  updateShelterBeds,
  updateVehicleLocation,
  updateVehicleStatus,
} from "../lib/api";
import {
  DriverBrief,
  ForecastResponse,
  FullState,
  Hotspot,
  Shelter,
} from "../lib/schemas";
import { DelhiWeather } from "../lib/weather";

interface DriverViewProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  theme: "light" | "dark";
  weather?: DelhiWeather | null;
  forecast?: ForecastResponse | null;
  initialVehicleId?: string | null;
  locked?: boolean;
  onActionComplete: () => void;
}

function approxKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * 111.0;
  const dLng = (lng2 - lng1) * 97.0;
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

const FitRouteBounds: React.FC<{ points: [number, number][] }> = ({ points }) => {
  const map = useMap();
  useEffect(() => {
    if (points.length === 1) {
      map.setView(points[0], 14);
    } else if (points.length >= 2) {
      map.fitBounds(L.latLngBounds(points), { padding: [32, 32], maxZoom: 14 });
    }
  }, [map, points]);
  return null;
};

export const DriverView: React.FC<DriverViewProps> = ({
  state,
  hotspotsById,
  theme,
  weather = null,
  forecast = null,
  initialVehicleId = null,
  locked = false,
  onActionComplete,
}) => {
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(
    initialVehicleId || state.vehicles[0]?.id || "V1"
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const [gpsLive, setGpsLive] = useState(false);
  const [speechLang, setSpeechLang] = useState<"en" | "hi">(() => {
    if (typeof window === "undefined") return "en";
    return window.localStorage.getItem("warmroute_driver_lang") === "hi" ? "hi" : "en";
  });
  const isHi = speechLang === "hi";
  const toggleSpeechLang = () => {
    setSpeechLang((l) => {
      const next = l === "en" ? "hi" : "en";
      if (typeof window !== "undefined") {
        window.localStorage.setItem("warmroute_driver_lang", next);
      }
      return next;
    });
  };
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [briefs, setBriefs] = useState<DriverBrief[]>([]);
  const lastPingRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastSpokenStopRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialVehicleId) {
      setSelectedVehicleId(initialVehicleId);
    }
  }, [initialVehicleId]);

  useEffect(() => {
    void fetchBriefing()
      .then((res) => setBriefs(res.briefs))
      .catch(() => {});
  }, [state.planVersion]);

  const vehicle =
    state.vehicles.find((v) => v.id === selectedVehicleId) ?? state.vehicles[0];
  const route = state.plan.routes.find((r) => r.vehicleId === vehicle?.id);
  const pinsById = useMemo(
    () => new Map(state.pins.map((p) => [p.id, p])),
    [state.pins]
  );
  const sheltersById = useMemo(() => {
    const m = new Map<string, Shelter>();
    for (const s of state.shelters) m.set(s.id, s);
    return m;
  }, [state.shelters]);
  const crewBrief = briefs.find((b) => b.vehicleId === vehicle?.id);

  const aiBriefText = useMemo(
    () => buildBilingualBrief(vehicle, route, hotspotsById, sheltersById, speechLang),
    [vehicle, route, hotspotsById, sheltersById, speechLang]
  );

  // Live 45s GPS location ping while On Duty (only writes if moved > 150m)
  useEffect(() => {
    if (!vehicle || vehicle.status === "OFFLINE" || !("geolocation" in navigator)) {
      setGpsLive(false);
      return;
    }
    const pingOnce = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsLive(true);
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const prev = lastPingRef.current;
          if (!prev || approxKm(prev.lat, prev.lng, lat, lng) > 0.15) {
            lastPingRef.current = { lat, lng };
            void updateVehicleLocation(vehicle.id, lat, lng).catch(() => {});
          }
        },
        () => setGpsLive(false),
        { timeout: 6000 }
      );
    };
    const timer = window.setInterval(pingOnce, 45000);
    return () => window.clearInterval(timer);
  }, [vehicle?.id, vehicle?.status]);

  const onboardPeople = (vehicle?.onboard ?? []).reduce(
    (sum, pid) => sum + (pinsById.get(pid)?.headcount ?? 1),
    0
  );

  const pendingStops = (route?.stops ?? []).filter((stop) => {
    const pin = pinsById.get(stop.pinId);
    if (stop.type === "pickup") {
      return pin?.status !== "PICKED_UP" && pin?.status !== "DELIVERED";
    }
    return pin?.status !== "DELIVERED";
  });

  const nextStop = pendingStops[0] ?? null;
  const remainingStops = pendingStops.slice(1);

  const resolveStopLocation = (stop: NonNullable<typeof nextStop>) => {
    if (stop.type === "pickup") {
      const hs = hotspotsById.get(stop.hotspotId ?? "");
      return {
        name: hs?.name ?? stop.hotspotId ?? "Pickup spot",
        lat: hs?.lat,
        lng: hs?.lng,
      };
    }
    const sh = sheltersById.get(stop.shelterId ?? "");
    return {
      name: sh?.name ?? stop.shelterId ?? "Night shelter",
      lat: sh?.lat,
      lng: sh?.lng,
    };
  };

  const miniMapPoints = useMemo<[number, number][]>(() => {
    if (!vehicle) return [[28.6358, 77.2245]];
    const pts: [number, number][] = [[vehicle.lat, vehicle.lng]];
    for (const stop of pendingStops.slice(0, 4)) {
      const loc = resolveStopLocation(stop);
      if (loc.lat !== undefined && loc.lng !== undefined) {
        pts.push([loc.lat, loc.lng]);
      }
    }
    return pts;
  }, [vehicle, pendingStops]);

  const handleSpeakRoute = (textOverride?: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const targetLang = speechLang === "hi" ? "hi-IN" : "en-IN";
    const utter = new SpeechSynthesisUtterance(textOverride ?? aiBriefText);
    utter.lang = targetLang;
    const voices = window.speechSynthesis.getVoices();
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(speechLang));
    if (matchedVoice) {
      utter.voice = matchedVoice;
    }
    utter.rate = 0.96;
    window.speechSynthesis.speak(utter);
  };

  // Optional hands-free announcement when next stop changes
  useEffect(() => {
    if (!autoSpeak || !nextStop) return;
    const key = `${vehicle?.id}:${nextStop.type}:${nextStop.pinId}`;
    if (lastSpokenStopRef.current && lastSpokenStopRef.current !== key) {
      handleSpeakRoute();
    }
    lastSpokenStopRef.current = key;
  }, [autoSpeak, nextStop?.pinId, nextStop?.type, vehicle?.id]);

  const handleStopAction = async (
    pinId: string,
    status: "PICKED_UP" | "DELIVERED" | "BLANKET_DROPPED" | "NOT_FOUND"
  ) => {
    if (!vehicle) return;
    setErrorMsg(null);
    setBusyKey(`${pinId}:${status}`);
    try {
      await updatePinStatus(pinId, status, vehicle.id);
      setShowIssues(false);
      onActionComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkShelterFull = async (shelterId: string) => {
    setErrorMsg(null);
    setBusyKey(`shelter:${shelterId}`);
    try {
      await updateShelterBeds(shelterId, { markFull: true });
      setShowIssues(false);
      onActionComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not mark shelter full.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDutyToggle = async (goOffline: boolean) => {
    if (!vehicle) return;
    setErrorMsg(null);
    const targetStatus = goOffline
      ? "OFFLINE"
      : pendingStops.length > 0 || vehicle.onboard.length > 0
      ? "EN_ROUTE"
      : "IDLE";
    setBusyKey(`veh:${targetStatus}`);
    try {
      await updateVehicleStatus(vehicle.id, targetStatus);
      onActionComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Shift update failed.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyDriverLink = async () => {
    if (!vehicle || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "driver");
    url.searchParams.set("van", vehicle.id);
    url.searchParams.set("lock", "1");
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const seatPct =
    vehicle && vehicle.capacity > 0
      ? Math.min(100, Math.round((onboardPeople / vehicle.capacity) * 100))
      : 0;
  const isOnline = vehicle?.status !== "OFFLINE";
  const tileBase =
    theme === "light"
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
      : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
  const tileRef =
    theme === "light"
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
      : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 p-3 sm:p-5">
      {/* Rapido-Style Top Duty Pill Bar */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-4 py-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0284C7]/12 text-[#0284C7] dark:text-[#38BDF8]">
            <Truck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-display text-base font-bold leading-tight">
              {vehicle ? vehicle.name : "Driver Shift"}
            </h2>
            <p className="text-[11px] text-[var(--wr-ink-muted)]">
              {onboardPeople}/{vehicle?.capacity ?? 8} seats ·{" "}
              {gpsLive ? "GPS Live" : "Standing by"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!locked && (
            <button
              type="button"
              onClick={() => void handleCopyDriverLink()}
              className="flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-xs font-semibold hover:border-[#0284C7]"
            >
              <Copy className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
              {copiedLink ? "Copied" : "Link"}
            </button>
          )}
          <button
            type="button"
            disabled={busyKey !== null || !vehicle}
            onClick={() => void handleDutyToggle(isOnline)}
            className={`min-h-[38px] rounded-full px-4 text-xs font-bold shadow-xs transition-colors ${
              isOnline
                ? "bg-[#059669] text-white hover:bg-[#047857]"
                : "bg-slate-600 text-white hover:bg-slate-700"
            }`}
          >
            {isOnline ? "● ON DUTY" : "○ OFFLINE"}
          </button>
        </div>

        {!locked && state.vehicles.length > 1 && (
          <div className="grid w-full grid-cols-2 gap-1.5 border-t border-[var(--wr-border)] pt-2.5 sm:grid-cols-4">
            {state.vehicles.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedVehicleId(v.id)}
                className={`min-h-[34px] rounded-lg border px-2 text-xs font-semibold transition-colors ${
                  vehicle?.id === v.id
                    ? "border-[#0284C7] bg-[#0284C7] text-white"
                    : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                }`}
              >
                {v.name.replace("Van ", "")}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Live Single-Van Mini-Map */}
      {vehicle && (
        <div className="relative h-52 w-full overflow-hidden rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] shadow-sm">
          <MapContainer
            center={[vehicle.lat, vehicle.lng]}
            zoom={13}
            maxZoom={18}
            style={{ height: "100%", width: "100%" }}
            zoomControl={false}
          >
            <FitRouteBounds points={miniMapPoints} />
            <TileLayer key={`d-base-${theme}`} url={tileBase} maxNativeZoom={16} maxZoom={18} />
            <TileLayer key={`d-ref-${theme}`} url={tileRef} maxNativeZoom={16} maxZoom={18} />
            {miniMapPoints.length >= 2 && (
              <Polyline
                positions={miniMapPoints}
                pathOptions={{ color: "#0284C7", weight: 4.5, opacity: 0.9 }}
              />
            )}
            <CircleMarker
              center={[vehicle.lat, vehicle.lng]}
              radius={8}
              pathOptions={{ color: "#FFFFFF", fillColor: "#0284C7", fillOpacity: 1, weight: 2.5 }}
            >
              <Tooltip permanent direction="top" offset={[0, -8]}>
                {vehicle.id} (You)
              </Tooltip>
            </CircleMarker>
            {nextStop &&
              (() => {
                const loc = resolveStopLocation(nextStop);
                if (loc.lat === undefined || loc.lng === undefined) return null;
                return (
                  <CircleMarker
                    center={[loc.lat, loc.lng]}
                    radius={9}
                    pathOptions={{
                      color: "#FFFFFF",
                      fillColor: nextStop.type === "pickup" ? "#D97706" : "#059669",
                      fillOpacity: 1,
                      weight: 2.5,
                    }}
                  >
                    <Tooltip permanent direction="bottom" offset={[0, 8]}>
                      {nextStop.type === "pickup" ? "Pick Up" : "Shelter"}
                    </Tooltip>
                  </CircleMarker>
                );
              })()}
          </MapContainer>

          <div className="absolute right-2.5 bottom-2.5 z-[400] flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleSpeechLang}
              aria-label={isHi ? "Switch language to English" : "भाषा हिंदी में बदलें"}
              className="flex min-h-[36px] items-center rounded-full border border-[var(--wr-border)] bg-[var(--wr-surface)] px-3 text-[11px] font-bold shadow-md backdrop-blur-md hover:border-[#0284C7]"
            >
              {isHi ? "हिंदी → EN" : "EN → हिंदी"}
            </button>
            <button
              type="button"
              onClick={() => handleSpeakRoute()}
              aria-label={isHi ? "अगला स्टॉप सुनें" : "Speak next stop aloud"}
              className="flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--wr-border)] bg-[var(--wr-surface)] px-3 text-xs font-semibold shadow-md backdrop-blur-md hover:border-[#0284C7]"
            >
              <Volume2 className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
              {isHi ? "सुनें" : "Speak Brief"}
            </button>
          </div>
        </div>
      )}

      {/* AI Co-Pilot Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-3.5 py-2 text-xs">
        <span className="flex min-w-0 flex-1 items-start gap-1.5 text-[var(--wr-ink-muted)]">
          <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
          <span className="break-words font-medium leading-snug text-[var(--wr-ink)]">{aiBriefText}</span>
        </span>
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-[var(--wr-ink-muted)]">
          <input
            type="checkbox"
            checked={autoSpeak}
            onChange={(e) => setAutoSpeak(e.target.checked)}
            className="accent-[#0284C7]"
          />
          {isHi ? "अपने-आप सुनें" : "Auto-speak"}
        </label>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      {/* Pinned Hero Card */}
      {!nextStop ? (
        <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-6 text-center shadow-sm">
          <p className="font-display text-base font-bold">
            No pending stops for {vehicle?.name ?? "this van"}
          </p>
          {crewBrief && (
            <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-[var(--wr-ink-muted)]">
              <Radio className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
              {crewBrief.text}
            </p>
          )}
        </section>
      ) : (
        (() => {
          const pin = pinsById.get(nextStop.pinId);
          const loc = resolveStopLocation(nextStop);
          const isPickup = nextStop.type === "pickup";
          const actionStatus = isPickup ? "PICKED_UP" : "DELIVERED";
          const actionLabel = isPickup
            ? isHi
              ? "पिकअप की पुष्टि करें"
              : "Confirm Picked Up"
            : isHi
            ? "ड्रॉप की पुष्टि करें"
            : "Confirm Dropped Off";
          const mapsUrl =
            loc.lat !== undefined && loc.lng !== undefined
              ? `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`
              : null;
          const distKm =
            vehicle && loc.lat !== undefined && loc.lng !== undefined
              ? approxKm(vehicle.lat, vehicle.lng, loc.lat, loc.lng).toFixed(1)
              : null;
          const prepKit = computeStopPrepKit(pin, speechLang);
          const risk = pin
            ? computePinColdRisk(pin, weather, forecast, state.serverTime)
            : null;

          return (
            <section
              aria-label="Next stop"
              className="space-y-3.5 rounded-2xl border-2 border-[#0284C7] bg-[var(--wr-surface-solid)] p-4 shadow-md"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold uppercase tracking-wide ${
                    isPickup
                      ? "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                      : "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                  }`}
                >
                  {isPickup
                    ? isHi
                      ? "पिकअप स्टॉप"
                      : "Pick Up Stop"
                    : isHi
                    ? "शेल्टर ड्रॉप"
                    : "Shelter Drop"}
                </span>
                <span className="font-mono-num text-xs font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  {nextStop.etaMinutes} {isHi ? "मिनट" : "min"}
                  {distKm ? ` · ${distKm} km` : ""}
                </span>
              </div>

              <div>
                <h3 className="font-display text-xl font-bold leading-snug">
                  {loc.name}
                </h3>
                {pin && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded-md bg-[var(--wr-surface-muted)] px-2.5 py-1 font-semibold">
                      {pin.headcount}{" "}
                      {isHi ? "व्यक्ति" : pin.headcount === 1 ? "person" : "people"}
                    </span>
                    {risk && (
                      <span
                        className={`font-mono-num rounded-md px-2 py-1 font-bold ${
                          risk.level === "CRITICAL"
                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                            : "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                        }`}
                      >
                        {isHi
                          ? `ठंड जोखिम ${risk.score} · ${formatWaitDuration(risk.waitMinutes)}`
                          : `Cold Risk ${risk.score} · ${formatWaitDuration(risk.waitMinutes)} wait`}
                      </span>
                    )}
                    {pin.urgency === 3 && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-1 font-bold text-rose-700 dark:text-rose-300">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        {isHi ? "अत्यावश्यक" : "Priority"}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* AI Stop Prep Kit */}
              {isPickup && prepKit.length > 0 && (
                <div className="rounded-xl border border-[#0284C7]/25 bg-[#0284C7]/6 p-2.5">
                  <p className="mb-1.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#38BDF8]">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {isHi ? "स्टॉप तैयारी किट" : "AI Stop Prep Kit"}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {prepKit.map((item) => (
                      <span
                        key={item}
                        className="rounded-md bg-[var(--wr-surface-solid)] px-2 py-1 text-[11px] font-medium"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Seat load bar */}
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wr-surface-muted)]">
                <div
                  className="h-full rounded-full bg-[#0284C7] transition-all"
                  style={{ width: `${seatPct}%` }}
                />
              </div>

              <div className="grid grid-cols-[1fr_auto] gap-2">
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleStopAction(nextStop.pinId, actionStatus)}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white shadow-sm transition-colors disabled:opacity-50 ${
                    isPickup
                      ? "bg-[#0284C7] hover:bg-[#0369A1]"
                      : "bg-[#059669] hover:bg-[#047857]"
                  }`}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {busyKey === `${nextStop.pinId}:${actionStatus}` ? "Saving…" : actionLabel}
                </button>
                {mapsUrl && (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open Google Maps"
                    className="flex min-h-[50px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3.5 text-xs font-bold text-[var(--wr-ink)] hover:border-[#0284C7]"
                  >
                    <Navigation className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" aria-hidden="true" />
                    Maps
                  </a>
                )}
              </div>

              {/* Tucked Exception Menu */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowIssues((v) => !v)}
                  className="text-[11px] font-semibold text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                >
                  {showIssues
                    ? isHi
                      ? "विकल्प छुपाएँ ▲"
                      : "Hide issue options ▲"
                    : isHi
                    ? "समस्या रिपोर्ट करें (कंबल / नहीं मिले / फुल) ▾"
                    : "Report an issue (blanket / not found / full) ▾"}
                </button>

                {showIssues && (
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {isPickup ? (
                      <>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleStopAction(nextStop.pinId, "BLANKET_DROPPED")}
                          className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold hover:border-amber-500"
                        >
                          <PackageCheck className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                          {isHi ? "केवल कंबल दिया" : "Gave Blanket Only"}
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleStopAction(nextStop.pinId, "NOT_FOUND")}
                          className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold hover:border-rose-500"
                        >
                          <UserX className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                          {isHi ? "व्यक्ति नहीं मिला" : "Person Not Found"}
                        </button>
                      </>
                    ) : (
                      nextStop.shelterId && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleMarkShelterFull(nextStop.shelterId as string)}
                          className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 sm:col-span-2 dark:text-rose-200"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          {isHi ? "शेल्टर फुल — वैन री-रूट करें" : "Shelter Full — Re-route Van"}
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })()
      )}

      {/* Collapsed Upcoming Stops */}
      {remainingStops.length > 0 && (
        <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] shadow-sm">
          <button
            type="button"
            onClick={() => setShowQueue((v) => !v)}
            className="flex min-h-[44px] w-full items-center justify-between px-4 text-xs font-bold text-[var(--wr-ink-muted)]"
          >
            <span>
              {isHi
                ? `आने वाले स्टॉप (${remainingStops.length})`
                : `Upcoming stops (${remainingStops.length})`}
            </span>
            {showQueue ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          {showQueue && (
            <ul className="divide-y divide-[var(--wr-border)] border-t border-[var(--wr-border)]">
              {remainingStops.map((stop, idx) => {
                const pin = pinsById.get(stop.pinId);
                const loc = resolveStopLocation(stop);
                return (
                  <li
                    key={`${stop.type}-${stop.pinId}-${idx}`}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold">
                        #{idx + 2} · {stop.type === "pickup" ? "Pick up" : "Drop"} at {loc.name}
                      </p>
                      <p className="mt-0.5 text-[var(--wr-ink-muted)]">
                        {pin ? `${pin.headcount} people` : "Assigned"} · ETA +{stop.etaMinutes}m
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
};
