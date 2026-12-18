import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BedDouble,
  FileText,
  Map as MapIcon,
  MessageSquarePlus,
  Moon,
  RefreshCw,
  Sun,
  ThermometerSnowflake,
  Truck,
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
import { ForecastZone, FullState, Hotspot, HotspotSchema } from "./lib/schemas";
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
  const saved = window.localStorage.getItem("warmroute_theme");
  return saved === "dark" ? "dark" : "light";
}

function getQueryParam(key: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(key);
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>(getInitialTab);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const initialVanId = useMemo(() => getQueryParam("van"), []);
  const initialShelterId = useMemo(() => getQueryParam("id"), []);
  const isLockedMode = useMemo(() => getQueryParam("lock") === "1", []);
  const [state, setState] = useState<FullState>(EMPTY_STATE);
  const [hotZones, setHotZones] = useState<ForecastZone[]>([]);
  const [weather, setWeather] = useState<DelhiWeather | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [changedVehicles, setChangedVehicles] = useState<Set<string>>(new Set());
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    seq: number;
  } | null>(null);

  const versionRef = useRef<number | null>(null);
  const prevRoutesSigRef = useRef<Record<string, string>>({});

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem("warmroute_theme", theme);
  }, [theme]);

  useEffect(() => {
    void fetchDelhiForecast().then((w) => {
      if (w) setWeather(w);
    });
    void fetchForecast()
      .then((fc) => setHotZones(fc.hotZones))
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

  const handleSimAction = async (
    kind: "surge" | "replay" | "reset" | "cancel",
    fn: () => Promise<unknown>
  ) => {
    setBusyAction(kind);
    setErrorMsg(null);
    try {
      await fn();
      await pollOnce(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--wr-bg)] text-[var(--wr-ink)]">
      {/* Civic Operational Header */}
      <header className="z-[500] flex flex-wrap items-center justify-between gap-3 border-b border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-4 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0284C7] font-display text-xs font-bold text-white">
              WR
            </span>
            <h1 className="font-display text-base font-bold tracking-tight">
              WarmRoute
            </h1>
          </div>

          <span className="flex items-center gap-1.5 rounded-full border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 py-0.5 text-xs text-[var(--wr-ink-muted)]">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#059669]" />
            Delhi · <span className="font-mono-num font-semibold text-[var(--wr-ink)]">v{state.planVersion}</span>
          </span>

          {weather && (
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium sm:inline-flex ${
                weather.isColdWave
                  ? "border-amber-500/35 bg-amber-500/12 text-amber-700"
                  : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)]"
              }`}
            >
              <ThermometerSnowflake className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="font-mono-num font-semibold">{weather.minTempC}°C</span>
              <span>· {weather.advisory}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!isLockedMode && (
            <>
              <nav
                aria-label="Primary roles"
                className="inline-flex rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] p-0.5"
              >
                {(
                  [
                    { id: "command", label: "Dispatch", icon: MapIcon },
                    { id: "report", label: "Report", icon: MessageSquarePlus },
                    { id: "driver", label: "Driver", icon: Truck },
                    { id: "shelter", label: "Shelter", icon: BedDouble },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      onClick={() => selectTab(item.id)}
                      className={`flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#0284C7] ${
                        active
                          ? "bg-[var(--wr-surface-solid)] text-[#0284C7] shadow-xs"
                          : "text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="hidden sm:inline">{item.label}</span>
                    </button>
                  );
                })}
              </nav>

              <button
                type="button"
                title="HQ Briefing & AWS Telemetry"
                aria-label="HQ Briefing & AWS Telemetry"
                onClick={() => selectTab("briefing")}
                className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                  tab === "briefing"
                    ? "border-[#0284C7] bg-[#0284C7]/12 text-[#0284C7]"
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
            className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink)] hover:border-[#0284C7]"
          >
            {theme === "light" ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-500/12 px-4 py-2 text-xs text-rose-700"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void pollOnce(true)}
            className="flex min-h-[34px] items-center gap-1 rounded border border-rose-500/40 px-2.5 font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      <main className="relative flex-1">
        {tab === "command" && (
          <div className="relative lg:h-[calc(100vh-88px)] lg:min-h-[560px]">
            <MapView
              state={state}
              hotspotsById={hotspotsById}
              changedVehicleIds={changedVehicles}
              theme={theme}
              focusTarget={focusTarget}
              hotZones={hotZones}
            />
            <div className="lg:absolute lg:top-3 lg:right-3 lg:bottom-3 lg:z-[450] lg:w-[390px]">
              <CommandPanel
                state={state}
                hotspotsById={hotspotsById}
                busyAction={busyAction}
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
                onRefreshState={() => void pollOnce(true)}
              />
            </div>
          </div>
        )}

        {tab === "report" && (
          <ReportView
            hotspots={HOTSPOTS}
            state={state}
            theme={theme}
            onPinCreated={() => void pollOnce(true)}
          />
        )}

        {tab === "driver" && (
          <DriverView
            state={state}
            hotspotsById={hotspotsById}
            theme={theme}
            initialVehicleId={initialVanId}
            locked={isLockedMode}
            onActionComplete={() => void pollOnce(true)}
          />
        )}

        {tab === "shelter" && (
          <ShelterView
            state={state}
            initialShelterId={initialShelterId}
            locked={isLockedMode}
            onActionComplete={() => void pollOnce(true)}
          />
        )}

        {tab === "briefing" && <BriefingAwsView />}
      </main>

      <footer className="border-t border-[var(--wr-border)] bg-[var(--wr-surface-solid)] px-4 py-2 text-center text-[11px] text-[var(--wr-ink-muted)]">
        Decision support only. For emergencies call 112. Synthetic demonstration data only.
      </footer>
    </div>
  );
};
