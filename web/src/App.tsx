import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BedDouble,
  FileText,
  Map as MapIcon,
  MessageSquarePlus,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  ThermometerSnowflake,
  Truck,
  WifiOff,
} from "lucide-react";
import { z } from "zod";
import hotspotsRaw from "./data/hotspots.json";
import { BriefingAwsView } from "./components/BriefingAwsView";
import { CommandPanel } from "./components/CommandPanel";
import { DriverView } from "./components/DriverView";
import { MapView } from "./components/MapView";
import { ReportView } from "./components/ReportView";
import { ShelterView } from "./components/ShelterView";
import {
  fetchForecast,
  fetchState,
  triggerReplay,
  triggerReset,
  triggerSurge,
  updatePinStatus,
} from "./lib/api";
import { computeFleetBriefing } from "./lib/ai";
import {
  ForecastResponse,
  FullState,
  Hotspot,
  HotspotSchema,
} from "./lib/schemas";
import { DelhiWeather, fetchDelhiForecast } from "./lib/weather";

type TabId = "command" | "report" | "driver" | "shelter" | "briefing";
type ThemeMode = "light" | "dark";

const HOTSPOTS: Hotspot[] = z.array(HotspotSchema).parse(hotspotsRaw);

const EMPTY_STATE: FullState = {
  planVersion: 0,
  serverTime: "",
  pins: [],
  vehicles: [],
  shelters: [],
  plan: {
    version: 0,
    routes: [],
    unserved: [],
    metrics: {
      objective: 0,
      solveMs: 0,
      unservedCount: 0,
      totalTravelMinutes: 0,
      routeChurn: 0,
    },
    explanations: [],
  },
};

function getInitialTab(): TabId {
  if (typeof window === "undefined") return "command";
  const t = new URLSearchParams(window.location.search).get("tab");
  if (
    t === "report" ||
    t === "driver" ||
    t === "shelter" ||
    t === "briefing" ||
    t === "command"
  ) {
    return t;
  }
  return "command";
}

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  return window.localStorage.getItem("warmroute_theme") === "dark" ? "dark" : "light";
}

function getQueryParam(key: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(key);
}

const NAV_ITEMS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "command", label: "Dispatch", icon: MapIcon },
  { id: "report", label: "Report", icon: MessageSquarePlus },
  { id: "driver", label: "Driver", icon: Truck },
  { id: "shelter", label: "Shelter", icon: BedDouble },
];

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>(getInitialTab);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const initialVanId = useMemo(() => getQueryParam("van"), []);
  const initialShelterId = useMemo(() => getQueryParam("id"), []);
  const isLockedMode = useMemo(() => getQueryParam("lock") === "1", []);
  const [state, setState] = useState<FullState>(EMPTY_STATE);
  const [forecast, setForecast] = useState<ForecastResponse | null>(null);
  const [weather, setWeather] = useState<DelhiWeather | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [changedVehicles, setChangedVehicles] = useState<Set<string>>(new Set());
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [reoptimizingSince, setReoptimizingSince] = useState<number | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    seq: number;
  } | null>(null);

  const versionRef = useRef<number | null>(null);
  const prevRoutesSigRef = useRef<Record<string, string>>({});
  const reoptRef = useRef<number | null>(null);

  const markReoptimizing = useCallback(() => {
    const cur = versionRef.current ?? 0;
    reoptRef.current = cur;
    setReoptimizingSince(cur);
  }, []);

  useEffect(() => {
    if (reoptimizingSince === null) return;
    const t = window.setTimeout(() => {
      reoptRef.current = null;
      setReoptimizingSince(null);
    }, 10000);
    return () => window.clearTimeout(t);
  }, [reoptimizingSince]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem("warmroute_theme", theme);
  }, [theme]);

  useEffect(() => {
    void fetchDelhiForecast().then((w) => {
      if (w) setWeather(w);
    });
    void fetchForecast()
      .then((fc) => setForecast(fc))
      .catch(() => {});
  }, []);

  const selectTab = useCallback((next: TabId) => {
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  const hotspotsById = useMemo(() => {
    const m = new Map<string, Hotspot>();
    for (const h of HOTSPOTS) m.set(h.id, h);
    return m;
  }, []);

  const briefing = useMemo(
    () => computeFleetBriefing(state, weather, forecast),
    [state, weather, forecast]
  );

  const pollOnce = useCallback(async (forceFull = false) => {
    try {
      const res = await fetchState(forceFull ? null : versionRef.current);
      setErrorMsg(null);
      if ("unchanged" in res) return;

      const nextSig: Record<string, string> = {};
      const changed = new Set<string>();
      for (const r of res.plan.routes) {
        const sig = r.stops.map((s) => `${s.type}:${s.pinId}`).join("|");
        nextSig[r.vehicleId] = sig;
        if (
          versionRef.current !== null &&
          prevRoutesSigRef.current[r.vehicleId] !== undefined &&
          prevRoutesSigRef.current[r.vehicleId] !== sig
        ) {
          changed.add(r.vehicleId);
        }
      }
      prevRoutesSigRef.current = nextSig;
      versionRef.current = res.planVersion;
      if (reoptRef.current !== null && res.planVersion > reoptRef.current) {
        reoptRef.current = null;
        setReoptimizingSince(null);
      }
      setState(res);

      if (changed.size > 0) {
        setChangedVehicles(changed);
        window.setTimeout(() => setChangedVehicles(new Set()), 1200);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to reach WarmRoute API.");
    }
  }, []);

  useEffect(() => {
    void pollOnce(true);
    const id = window.setInterval(() => {
      void pollOnce(false);
    }, 2000);
    return () => window.clearInterval(id);
  }, [pollOnce]);

  useEffect(() => {
    const paramWs =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("ws")
        : null;
    const wsUrl = (paramWs || import.meta.env.VITE_WS_URL || "").trim();
    if (!wsUrl) return;

    let ws: WebSocket | null = null;
    let closed = false;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket(wsUrl);
        ws.onopen = () => setWsConnected(true);
        ws.onmessage = () => {
          void pollOnce(true);
        };
        ws.onerror = () => {
          ws?.close();
        };
        ws.onclose = () => {
          setWsConnected(false);
          if (!closed) {
            retryTimer = window.setTimeout(connect, 4000);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [pollOnce]);

  const handleSimAction = async (
    kind: "surge" | "replay" | "reset" | "cancel",
    fn: () => Promise<unknown>
  ) => {
    setBusyAction(kind);
    setErrorMsg(null);
    markReoptimizing();
    try {
      await fn();
      await pollOnce(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Request failed.");
      reoptRef.current = null;
      setReoptimizingSince(null);
    } finally {
      setBusyAction(null);
    }
  };

  const coldTemp = forecast?.weather.feelsLikeC ?? weather?.minTempC;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--wr-bg)] pb-16 text-[var(--wr-ink)] sm:pb-0">
      {/* Civic Control Room Header */}
      <header className="z-[500] flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-4 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0284C7] font-display text-xs font-bold text-white shadow-xs">
              WR
            </span>
            <div className="leading-tight">
              <h1 className="font-display text-sm font-bold tracking-tight sm:text-base">
                WarmRoute
              </h1>
              <p className="hidden text-[10px] font-medium text-[var(--wr-ink-muted)] sm:block">
                Delhi Cold-Wave Control
              </p>
            </div>
          </div>

          <span className="flex items-center gap-1.5 rounded-full border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--wr-ink-muted)]">
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                online ? "bg-emerald-500" : "bg-rose-500"
              }`}
            />
            {online ? (wsConnected ? "WS Live" : "Live") : "Offline"} ·{" "}
            <span className="font-mono-num font-semibold text-[var(--wr-ink)]">
              v{state.planVersion}
            </span>
          </span>

          {reoptimizingSince !== null && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0284C7]/40 bg-[#0284C7]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#0284C7] dark:text-[#38BDF8]"
            >
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
              Re-optimizing routes…
            </span>
          )}

          {coldTemp !== undefined && (
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium md:inline-flex ${
                coldTemp <= 10 || forecast?.weather.fog
                  ? "border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300"
                  : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)]"
              }`}
            >
              <ThermometerSnowflake className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="font-mono-num font-semibold">{coldTemp}°C</span>
              <span>
                {forecast?.weather.fog ? "feels · Fog" : `· ${weather?.advisory ?? "Cool night"}`}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!isLockedMode && (
            <>
              <nav
                aria-label="Primary roles"
                className="hidden items-center rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] p-0.5 sm:inline-flex"
              >
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      onClick={() => selectTab(item.id)}
                      className={`flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#0284C7] ${
                        active
                          ? "bg-[var(--wr-surface-solid)] text-[#0284C7] shadow-xs dark:text-[#38BDF8]"
                          : "text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>

              <button
                type="button"
                title="HQ Observability & AWS Architecture"
                aria-label="HQ Observability & AWS Architecture"
                onClick={() => selectTab("briefing")}
                className={`flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                  tab === "briefing"
                    ? "border-[#0284C7] bg-[#0284C7]/12 text-[#0284C7] dark:text-[#38BDF8]"
                    : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                }`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">HQ / AWS</span>
              </button>
            </>
          )}

          <button
            type="button"
            aria-label={`Switch to ${theme === "light" ? "night" : "daylight"} theme`}
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink)] hover:border-[#0284C7]"
          >
            {theme === "light" ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {!online && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 border-b border-amber-500/35 bg-amber-500/12 px-4 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-200"
        >
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          Offline mode — Volunteer reports are queued locally and auto-sync when signal returns.
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-500/12 px-4 py-2 text-xs text-rose-700 dark:text-rose-200"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void pollOnce(true)}
            className="flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-500/40 px-2.5 font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Dispatch Live AI Situational Strip */}
      {tab === "command" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wr-border)] bg-[var(--wr-surface-solid)]/80 px-4 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#0284C7]/12 px-2 py-0.5 font-semibold text-[#0284C7] dark:text-[#38BDF8]">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              AI Dispatch
            </span>
            <span className="font-medium text-[var(--wr-ink)]">{briefing.headline}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono-num">
            <span>
              Coverage{" "}
              <strong
                className={
                  briefing.coverageScore >= 90
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-amber-600 dark:text-amber-400"
                }
              >
                {briefing.coverageScore}%
              </strong>
            </span>
            {briefing.avgEtaMin > 0 && (
              <span className="hidden text-[var(--wr-ink-muted)] sm:inline">
                Avg ETA <strong className="text-[var(--wr-ink)]">{briefing.avgEtaMin}m</strong>
              </span>
            )}
            {forecast?.trafficMultiplier && (
              <span className="hidden text-[var(--wr-ink-muted)] md:inline">
                Traffic <strong className="text-[var(--wr-ink)]">{forecast.trafficMultiplier}×</strong>
              </span>
            )}
            {forecast?.recommendedStaging && (
              <button
                type="button"
                onClick={() => {
                  const st = forecast.recommendedStaging;
                  if (st) {
                    setFocusTarget((prev) => ({
                      lat: st.lat,
                      lng: st.lng,
                      seq: (prev?.seq ?? 0) + 1,
                    }));
                  }
                }}
                className="rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 font-sans text-[10px] font-bold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
              >
                Stage: {forecast.recommendedStaging.name}
                {forecast.monteCarlo ? ` (${forecast.monteCarlo.stagingConfidence}%)` : ""} →
              </button>
            )}
          </div>
        </div>
      )}

      <main className="relative flex-1">
        {tab === "command" && (
          <div className="relative lg:h-[calc(100vh-118px)] lg:min-h-[560px]">
            <MapView
              state={state}
              hotspotsById={hotspotsById}
              changedVehicleIds={changedVehicles}
              theme={theme}
              focusTarget={focusTarget}
              hotZones={forecast?.hotZones ?? []}
              recommendedStaging={forecast?.recommendedStaging ?? null}
              weather={weather}
              forecast={forecast}
              selectedVehicleId={selectedVehicleId}
              onSelectVehicle={setSelectedVehicleId}
            />
            {railCollapsed ? (
              <button
                type="button"
                onClick={() => setRailCollapsed(false)}
                className="hidden lg:flex lg:absolute lg:top-3 lg:right-3 lg:z-[450] items-center gap-1.5 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--wr-ink)] shadow-lg backdrop-blur-md hover:border-[#0284C7]"
              >
                Show Control Rail (
                {
                  state.pins.filter(
                    (p) =>
                      p.status === "OPEN" ||
                      p.status === "ASSIGNED" ||
                      p.status === "PICKED_UP"
                  ).length
                }{" "}
                active)
              </button>
            ) : (
              <div className="lg:absolute lg:top-3 lg:right-3 lg:bottom-3 lg:z-[450] lg:w-[404px]">
                <CommandPanel
                  state={state}
                  hotspotsById={hotspotsById}
                  weather={weather}
                  forecast={forecast}
                  busyAction={busyAction}
                  selectedVehicleId={selectedVehicleId}
                  onSelectVehicle={setSelectedVehicleId}
                  onCollapseRail={() => setRailCollapsed(true)}
                  onSurge={() => void handleSimAction("surge", () => triggerSurge(6))}
                  onReplay={() =>
                    void handleSimAction("replay", () =>
                      triggerReplay("delhi-coldwave-01")
                    )
                  }
                  onReset={() => void handleSimAction("reset", () => triggerReset())}
                  onFocusPin={(lat, lng) =>
                    setFocusTarget((prev) => ({
                      lat,
                      lng,
                      seq: (prev?.seq ?? 0) + 1,
                    }))
                  }
                  onCancelPin={(pinId) =>
                    void handleSimAction("cancel", () =>
                      updatePinStatus(pinId, "CANCELLED")
                    )
                  }
                  onRefreshState={() => {
                    markReoptimizing();
                    void pollOnce(true);
                  }}
                />
              </div>
            )}
          </div>
        )}

        {tab === "report" && (
          <ReportView
            hotspots={HOTSPOTS}
            state={state}
            theme={theme}
            weather={weather}
            online={online}
            onPinCreated={() => {
              markReoptimizing();
              void pollOnce(true);
            }}
          />
        )}

        {tab === "driver" && (
          <DriverView
            state={state}
            hotspotsById={hotspotsById}
            theme={theme}
            weather={weather}
            forecast={forecast}
            initialVehicleId={initialVanId}
            locked={isLockedMode}
            onActionComplete={() => {
              markReoptimizing();
              void pollOnce(true);
            }}
          />
        )}

        {tab === "shelter" && (
          <ShelterView
            state={state}
            initialShelterId={initialShelterId}
            locked={isLockedMode}
            onActionComplete={() => {
              markReoptimizing();
              void pollOnce(true);
            }}
          />
        )}

        {tab === "briefing" && <BriefingAwsView state={state} forecast={forecast} />}
      </main>

      <footer className="flex flex-wrap items-center justify-center gap-2 border-t border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-4 py-2 text-center text-[11px] text-[var(--wr-ink-muted)]">
        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        <span>
          Decision support only. For emergencies call <strong>112</strong>. Synthetic demonstration data only.
        </span>
      </footer>

      {/* Mobile Thumb Bottom Navigation Bar */}
      {!isLockedMode && (
        <nav
          aria-label="Mobile navigation"
          className="fixed right-0 bottom-0 left-0 z-[600] grid grid-cols-5 border-t border-[var(--wr-border)] bg-[var(--wr-surface-solid)]/95 backdrop-blur-md sm:hidden"
        >
          {[...NAV_ITEMS, { id: "briefing" as TabId, label: "HQ", icon: FileText }].map(
            (item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={`flex min-h-[54px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
                    active
                      ? "text-[#0284C7] dark:text-[#38BDF8]"
                      : "text-[var(--wr-ink-muted)]"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            }
          )}
        </nav>
      )}
    </div>
  );
};
