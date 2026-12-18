import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Map as MapIcon, MessageSquarePlus, RefreshCw, Truck } from "lucide-react";
import hotspotsRaw from "./data/hotspots.json";
import { CommandPanel } from "./components/CommandPanel";
import { DriverView } from "./components/DriverView";
import { MapView } from "./components/MapView";
import { ReportView } from "./components/ReportView";
import {
  fetchState,
  triggerReplay,
  triggerReset,
  triggerSurge,
} from "./lib/api";
import { FullState, Hotspot, HotspotSchema } from "./lib/schemas";
import { z } from "zod";

type TabId = "command" | "report" | "driver";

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

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>("command");
  const [state, setState] = useState<FullState>(EMPTY_STATE);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [changedVehicles, setChangedVehicles] = useState<Set<string>>(new Set());

  const versionRef = useRef<number | null>(null);
  const prevRoutesSigRef = useRef<Record<string, string>>({});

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

      // Detect which vehicles changed stops so MapView flashes those segments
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
    kind: "surge" | "replay" | "reset",
    fn: () => Promise<unknown>
  ) => {
    setBusyAction(kind);
    setErrorMsg(null);
    try {
      await fn();
      await pollOnce(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Simulation request failed.");
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0B1220] text-[#E6EEF8]">
      {/* Top Operational Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-300/15 bg-[#0B1220] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-300/40 bg-sky-300/15 font-display text-sm font-bold text-sky-200">
            WR
          </div>
          <div>
            <h1 className="font-display text-base font-bold leading-tight text-slate-100">
              WarmRoute
            </h1>
            <p className="text-[11px] text-slate-300">
              Delhi Cold-Wave Dispatch · Plan v{state.planVersion}
            </p>
          </div>
        </div>

        <nav aria-label="Primary views" className="flex items-center gap-1.5">
          {(
            [
              { id: "command", label: "Command", icon: MapIcon },
              { id: "report", label: "Report", icon: MessageSquarePlus },
              { id: "driver", label: "Driver", icon: Truck },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-300 ${
                  active
                    ? "border-sky-300/50 bg-sky-300/20 text-sky-100"
                    : "border-slate-700/70 bg-[#111B2E] text-slate-300 hover:text-slate-100"
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-rose-400/30 bg-rose-500/15 px-4 py-2 text-xs text-rose-100"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void pollOnce(true)}
            className="flex min-h-[36px] items-center gap-1 rounded border border-rose-300/40 px-2.5 font-semibold hover:bg-rose-500/20"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      <main className="flex-1">
        {tab === "command" && (
          <div className="grid min-h-[540px] grid-cols-1 lg:h-[calc(100vh-108px)] lg:grid-cols-[1fr_380px]">
            <MapView
              state={state}
              hotspotsById={hotspotsById}
              changedVehicleIds={changedVehicles}
            />
            <CommandPanel
              state={state}
              busyAction={busyAction}
              onSurge={() => void handleSimAction("surge", () => triggerSurge(6))}
              onReplay={() =>
                void handleSimAction("replay", () => triggerReplay("delhi-coldwave-01"))
              }
              onReset={() => void handleSimAction("reset", () => triggerReset())}
            />
          </div>
        )}

        {tab === "report" && (
          <ReportView
            hotspots={HOTSPOTS}
            onPinCreated={() => void pollOnce(true)}
          />
        )}

        {tab === "driver" && (
          <DriverView
            state={state}
            hotspotsById={hotspotsById}
            onActionComplete={() => void pollOnce(true)}
          />
        )}
      </main>

      <footer className="border-t border-sky-300/10 bg-[#0B1220] px-4 py-2 text-center text-xs text-slate-300">
        Decision support only. For emergencies call 112. Synthetic demonstration data only.
      </footer>
    </div>
  );
};
