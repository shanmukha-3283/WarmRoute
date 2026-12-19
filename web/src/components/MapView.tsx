import React, { useEffect, useMemo, useState } from "react";
import L from "leaflet";
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import { computePinColdRisk } from "../lib/ai";
import {
  ForecastResponse,
  ForecastZone,
  FullState,
  Hotspot,
  Pin,
  Shelter,
  Vehicle,
} from "../lib/schemas";
import { DelhiWeather } from "../lib/weather";

interface MapViewProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  changedVehicleIds: Set<string>;
  theme: "light" | "dark";
  focusTarget: { lat: number; lng: number; seq: number } | null;
  hotZones?: ForecastZone[];
  recommendedStaging?: ForecastZone | null;
  weather?: DelhiWeather | null;
  forecast?: ForecastResponse | null;
}

const DELHI_CENTER: [number, number] = [28.6358, 77.2245];
const ROUTE_COLORS_LIGHT: Record<string, string> = {
  V1: "#0284C7",
  V2: "#0F766E",
  V3: "#7C3AED",
  V4: "#D97706",
  V5: "#E11D48",
};
const ROUTE_COLORS_DARK: Record<string, string> = {
  V1: "#38BDF8",
  V2: "#2DD4BF",
  V3: "#C084FC",
  V4: "#FBBF24",
  V5: "#FB7185",
};

const MapFlyController: React.FC<{
  focusTarget: { lat: number; lng: number; seq: number } | null;
}> = ({ focusTarget }) => {
  const map = useMap();
  useEffect(() => {
    if (focusTarget) {
      map.flyTo([focusTarget.lat, focusTarget.lng], 14, { duration: 0.7 });
    }
  }, [map, focusTarget]);
  return null;
};

function createPinIcon(
  pin: Pin,
  isUnserved: boolean,
  theme: "light" | "dark"
): L.DivIcon {
  const size = Math.min(38, 24 + pin.headcount * 2);
  const half = size / 2;
  const color =
    pin.urgency === 3 ? "#E11D48" : pin.urgency === 2 ? "#D97706" : "#059669";
  const stroke = theme === "light" ? "#FFFFFF" : "#0F1A2D";
  const pulseClass = pin.urgency === 3 ? "wr-pin-pulse" : "";
  const ring = isUnserved
    ? `<circle cx="${half}" cy="${half}" r="${half - 1}" fill="none" stroke="#E11D48" stroke-width="1.8" stroke-dasharray="3 2"/>`
    : "";

  let shapeSvg = "";
  if (pin.urgency === 1) {
    shapeSvg = `<circle cx="${half}" cy="${half}" r="${half - 4}" fill="${color}" stroke="${stroke}" stroke-width="2"/>`;
  } else if (pin.urgency === 2) {
    shapeSvg = `<polygon points="${half},3 ${size - 3},${size - 4} 3,${size - 4}" fill="${color}" stroke="${stroke}" stroke-width="2"/>`;
  } else {
    const pad = 4;
    shapeSvg = `<rect x="${pad}" y="${pad}" width="${size - pad * 2}" height="${size - pad * 2}" rx="3" fill="${color}" stroke="${stroke}" stroke-width="2"/>`;
  }

  const labelY = pin.urgency === 2 ? "63%" : "53%";
  const html = `
    <div class="${pulseClass}" style="width:${size}px;height:${size}px;filter:drop-shadow(0 3px 6px rgba(15,23,42,0.34));">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
        ${ring}
        ${shapeSvg}
        <text x="50%" y="${labelY}" text-anchor="middle" dominant-baseline="central" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${pin.headcount}</text>
      </svg>
    </div>
  `;
  return L.divIcon({
    html,
    className: "wr-pin-marker",
    iconSize: [size, size],
    iconAnchor: [half, half],
  });
}

function createShelterIcon(
  shelter: Shelter,
  theme: "light" | "dark"
): L.DivIcon {
  const total = Math.max(1, shelter.bedsTotal);
  const freeRatio = Math.min(1, Math.max(0, shelter.bedsFree / total));
  const r = 14;
  const circ = 2 * Math.PI * r;
  const dash = (freeRatio * circ).toFixed(1);
  const ringColor =
    shelter.bedsFree === 0 ? "#E11D48" : freeRatio <= 0.2 ? "#D97706" : "#059669";
  const centerFill = theme === "light" ? "#FFFFFF" : "#0F1A2D";
  const trackStroke = theme === "light" ? "#CBD5E1" : "#334155";
  const textFill = theme === "light" ? "#0F172A" : "#F8FAFC";

  const html = `
    <div style="width:38px;height:38px;filter:drop-shadow(0 2px 6px rgba(15,23,42,0.3));">
      <svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true">
        <circle cx="19" cy="19" r="${r}" fill="${centerFill}" stroke="${trackStroke}" stroke-width="3.5"/>
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="${ringColor}" stroke-width="3.5"
          stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 19 19)"/>
        <text x="19" y="19.5" text-anchor="middle" dominant-baseline="central" fill="${textFill}" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${shelter.bedsFree}</text>
      </svg>
    </div>
  `;
  return L.divIcon({
    html,
    className: "wr-shelter-marker",
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
}

function createVehicleIcon(
  vehicle: Vehicle,
  theme: "light" | "dark",
  selected: boolean
): L.DivIcon {
  const palette = theme === "light" ? ROUTE_COLORS_LIGHT : ROUTE_COLORS_DARK;
  const color =
    vehicle.status === "OFFLINE" ? "#64748B" : palette[vehicle.id] ?? "#0284C7";
  const bg = selected ? color : theme === "light" ? "#FFFFFF" : "#0F1A2D";
  const ink = selected ? "#FFFFFF" : theme === "light" ? "#0F172A" : "#F8FAFC";
  const dot =
    vehicle.status === "EN_ROUTE"
      ? selected
        ? "#FFFFFF"
        : "#059669"
      : vehicle.status === "IDLE"
      ? selected
        ? "#FFFFFF"
        : color
      : "#64748B";
  const html = `
    <div style="display:inline-flex;align-items:center;gap:5px;background:${bg};border:2px solid ${color};color:${ink};border-radius:8px;padding:2px 7px;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 4px 12px rgba(15,23,42,0.24);">
      <span style="width:6px;height:6px;border-radius:9999px;background:${dot};display:inline-block;"></span>
      ${vehicle.id}
    </div>
  `;
  return L.divIcon({
    html,
    className: "wr-vehicle-marker",
    iconSize: [48, 22],
    iconAnchor: [24, 11],
  });
}

export const MapView: React.FC<MapViewProps> = React.memo(
  ({
    state,
    hotspotsById,
    changedVehicleIds,
    theme,
    focusTarget,
    hotZones = [],
    recommendedStaging = null,
    weather = null,
    forecast = null,
  }) => {
    const [showRoutes, setShowRoutes] = useState(true);
    const [showHotZones, setShowHotZones] = useState(true);
    const [selectedVehId, setSelectedVehId] = useState<string | null>(null);

    const sheltersById = useMemo(() => {
      const m = new Map<string, Shelter>();
      for (const s of state.shelters) m.set(s.id, s);
      return m;
    }, [state.shelters]);

    const vehiclesById = useMemo(() => {
      const m = new Map<string, Vehicle>();
      for (const v of state.vehicles) m.set(v.id, v);
      return m;
    }, [state.vehicles]);

    const pinAssignment = useMemo(() => {
      const map = new Map<string, { vehicleName: string; etaMinutes: number }>();
      for (const r of state.plan.routes) {
        const vname = vehiclesById.get(r.vehicleId)?.name ?? r.vehicleId;
        for (const st of r.stops) {
          if (st.type === "pickup") {
            map.set(st.pinId, { vehicleName: vname, etaMinutes: st.etaMinutes });
          }
        }
      }
      return map;
    }, [state.plan.routes, vehiclesById]);

    const unservedSet = useMemo(
      () => new Set(state.plan.unserved),
      [state.plan.unserved]
    );

    const activePins = useMemo(
      () =>
        state.pins.filter(
          (p) =>
            p.status !== "DELIVERED" &&
            p.status !== "CANCELLED" &&
            p.status !== "BLANKET_DROPPED" &&
            p.status !== "NOT_FOUND"
        ),
      [state.pins]
    );

    const routeColors = theme === "light" ? ROUTE_COLORS_LIGHT : ROUTE_COLORS_DARK;
    const routeCasing = theme === "light" ? "#FFFFFF" : "#09111F";

    const routeLines = useMemo(() => {
      return state.plan.routes
        .map((route) => {
          const veh = vehiclesById.get(route.vehicleId);
          if (!veh || route.stops.length === 0) return null;
          const pts: [number, number][] = [[veh.lat, veh.lng]];
          for (const stop of route.stops) {
            if (stop.type === "pickup" && stop.hotspotId) {
              const hs = hotspotsById.get(stop.hotspotId);
              if (hs) pts.push([hs.lat, hs.lng]);
            } else if (stop.type === "dropoff" && stop.shelterId) {
              const sh = sheltersById.get(stop.shelterId);
              if (sh) pts.push([sh.lat, sh.lng]);
            }
          }
          if (pts.length < 2) return null;
          return {
            vehicleId: route.vehicleId,
            points: pts,
            color: routeColors[route.vehicleId] ?? "#0284C7",
            changed: changedVehicleIds.has(route.vehicleId),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
    }, [
      state.plan.routes,
      vehiclesById,
      hotspotsById,
      sheltersById,
      changedVehicleIds,
      routeColors,
    ]);

    const baseTileUrl =
      theme === "light"
        ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
    const labelTileUrl =
      theme === "light"
        ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
        : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";

    return (
      <div className="relative h-[54vh] min-h-[420px] w-full overflow-hidden bg-[var(--wr-bg)] lg:h-full">
        <MapContainer
          center={DELHI_CENTER}
          zoom={12}
          style={{ height: "100%", width: "100%" }}
          className="h-full w-full"
          zoomControl={true}
        >
          <MapFlyController focusTarget={focusTarget} />
          <TileLayer
            key={`base-${theme}`}
            attribution="Tiles &copy; Esri"
            url={baseTileUrl}
          />
          <TileLayer key={`ref-${theme}`} url={labelTileUrl} />

          {/* AI Demand Hot-Zones Overlay */}
          {showHotZones &&
            hotZones.map((zone) => (
              <CircleMarker
                key={`hz-${zone.hotspotId}`}
                center={[zone.lat, zone.lng]}
                radius={Math.max(14, Math.round(zone.riskScore / 3.3))}
                pathOptions={{
                  color: zone.level === "HIGH" ? "#E11D48" : "#D97706",
                  fillColor: zone.level === "HIGH" ? "#E11D48" : "#F59E0B",
                  fillOpacity: theme === "dark" ? 0.24 : 0.16,
                  weight: recommendedStaging?.hotspotId === zone.hotspotId ? 2.4 : 1.4,
                  dashArray: "4 3",
                }}
              >
                <Popup>
                  <div className="space-y-1 text-xs text-[var(--wr-ink)]">
                    <p className="font-display font-bold">
                      AI Demand Zone · {zone.name}
                    </p>
                    <p className="font-mono-num">
                      Risk Score {zone.riskScore}/100 ({zone.level})
                    </p>
                    {zone.expectedArrivals2h !== undefined && (
                      <p className="text-[11px] text-[var(--wr-ink-muted)]">
                        Est. arrivals next 2h: {zone.expectedArrivals2h}
                      </p>
                    )}
                    <p className="text-[11px] text-[var(--wr-ink-muted)]">
                      {zone.activePins} active pin(s) now
                    </p>
                  </div>
                </Popup>
              </CircleMarker>
            ))}

          {showRoutes &&
            routeLines.map((line) => {
              const dimmed = selectedVehId !== null && selectedVehId !== line.vehicleId;
              return (
                <React.Fragment
                  key={`${line.vehicleId}-${line.changed ? "flash" : "steady"}`}
                >
                  <Polyline
                    positions={line.points}
                    pathOptions={{
                      color: routeCasing,
                      weight: dimmed ? 4 : 6.5,
                      opacity: dimmed ? 0.35 : 0.85,
                    }}
                  />
                  <Polyline
                    positions={line.points}
                    pathOptions={{
                      color: line.color,
                      weight: line.changed ? 4.5 : 3.4,
                      opacity: dimmed ? 0.28 : 0.96,
                      className: line.changed ? "wr-route-changed" : undefined,
                    }}
                  />
                </React.Fragment>
              );
            })}

          {state.shelters.map((shelter) => (
            <Marker
              key={shelter.id}
              position={[shelter.lat, shelter.lng]}
              icon={createShelterIcon(shelter, theme)}
            >
              <Popup>
                <div className="space-y-1 text-xs text-[var(--wr-ink)]">
                  <p className="font-display font-semibold">{shelter.name}</p>
                  <p className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                    {shelter.bedsFree} / {shelter.bedsTotal} beds free
                  </p>
                  {shelter.tags.length > 0 && (
                    <p className="text-[11px] capitalize text-[var(--wr-ink-muted)]">
                      Eligible: {shelter.tags.join(", ")}
                    </p>
                  )}
                  <a
                    href={`?tab=shelter&id=${shelter.id}&lock=1`}
                    className="inline-block font-semibold text-[#0284C7] hover:underline dark:text-[#38BDF8]"
                  >
                    Open Shelter Kiosk →
                  </a>
                </div>
              </Popup>
            </Marker>
          ))}

          {activePins.map((pin) => {
            const hs = hotspotsById.get(pin.hotspotId);
            if (!hs) return null;
            const isUnserved = unservedSet.has(pin.id);
            const risk = computePinColdRisk(pin, weather, forecast, state.serverTime);
            const assigned = pinAssignment.get(pin.id);
            return (
              <Marker
                key={pin.id}
                position={[hs.lat, hs.lng]}
                icon={createPinIcon(pin, isUnserved, theme)}
                zIndexOffset={300}
              >
                <Popup>
                  <div className="min-w-[180px] space-y-1.5 text-xs text-[var(--wr-ink)]">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-display font-bold">{hs.name}</p>
                      <span
                        className={`font-mono-num shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          risk.level === "CRITICAL"
                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                            : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        }`}
                      >
                        Risk {risk.score}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wr-surface-muted)]">
                      <div
                        className={
                          risk.level === "CRITICAL" ? "h-full bg-[#E11D48]" : "h-full bg-[#D97706]"
                        }
                        style={{ width: `${risk.score}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--wr-ink-muted)]">
                      {pin.headcount} people · U{pin.urgency} · {risk.waitMinutes}m waiting
                    </p>
                    {assigned && (
                      <p className="font-mono-num text-[11px] font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                        {assigned.vehicleName} · ETA {assigned.etaMinutes}m
                      </p>
                    )}
                    {pin.needs.length > 0 && (
                      <p className="text-[11px] capitalize text-[var(--wr-ink-muted)]">
                        Needs: {pin.needs.join(", ")}
                      </p>
                    )}
                    {isUnserved && (
                      <p className="font-semibold text-rose-600 dark:text-rose-400">
                        Unserved (capacity / beds)
                      </p>
                    )}
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {state.vehicles.map((veh) => (
            <Marker
              key={veh.id}
              position={[veh.lat, veh.lng]}
              icon={createVehicleIcon(veh, theme, selectedVehId === veh.id)}
              zIndexOffset={500}
              eventHandlers={{
                click: () =>
                  setSelectedVehId((cur) => (cur === veh.id ? null : veh.id)),
              }}
            >
              <Popup>
                <div className="space-y-1 text-xs text-[var(--wr-ink)]">
                  <p className="font-display font-semibold">
                    {veh.name} ({veh.id})
                  </p>
                  <p className="text-[var(--wr-ink-muted)]">
                    {veh.status} · Cap {veh.capacity} · Onboard {veh.onboard.length}
                  </p>
                  <a
                    href={`?tab=driver&van=${veh.id}&lock=1`}
                    className="inline-block font-semibold text-[#0284C7] hover:underline dark:text-[#38BDF8]"
                  >
                    Open Driver View →
                  </a>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>

        {/* Floating Map Legend + Layer Toggles */}
        <div
          aria-label="Map legend and layers"
          className="pointer-events-auto absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface)] px-3 py-2 text-[11px] font-medium text-[var(--wr-ink)] shadow-lg backdrop-blur-md"
        >
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#E11D48]" />
            Critical
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0 w-0 border-x-[5px] border-b-[9px] border-x-transparent border-b-[#D97706]" />
            Urgent
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#059669]" />
            Low
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[#059669]" />
            Shelters
          </span>
          {selectedVehId && (
            <button
              type="button"
              onClick={() => setSelectedVehId(null)}
              className="rounded-md border border-[#0284C7] bg-[#0284C7]/15 px-2 py-0.5 text-[10px] font-bold text-[#0284C7] dark:text-[#38BDF8]"
            >
              Show All Vans ×
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowRoutes((v) => !v)}
            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
              showRoutes
                ? "border-[#0284C7] bg-[#0284C7]/15 text-[#0284C7] dark:text-[#38BDF8]"
                : "border-[var(--wr-border)] text-[var(--wr-ink-muted)]"
            }`}
          >
            Routes
          </button>
          <button
            type="button"
            onClick={() => setShowHotZones((v) => !v)}
            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
              showHotZones
                ? "border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-200"
                : "border-[var(--wr-border)] text-[var(--wr-ink-muted)]"
            }`}
          >
            AI Hot Zones
          </button>
        </div>
      </div>
    );
  }
);
