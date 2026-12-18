import React, { useMemo } from "react";
import L from "leaflet";
import { MapContainer, Marker, Polyline, Popup, TileLayer } from "react-leaflet";
import { FullState, Hotspot, Pin, Shelter, Vehicle } from "../lib/schemas";

interface MapViewProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  changedVehicleIds: Set<string>;
}

const DELHI_CENTER: [number, number] = [28.6358, 77.2245];
const ROUTE_COLORS: Record<string, string> = {
  V1: "#7DD3FC",
  V2: "#38BDF8",
  V3: "#C084FC",
  V4: "#2DD4BF",
  V5: "#FB7185",
};

function createPinIcon(pin: Pin, isUnserved: boolean): L.DivIcon {
  const size = Math.min(38, 22 + pin.headcount * 2);
  const half = size / 2;
  const color =
    pin.urgency === 3 ? "#F43F5E" : pin.urgency === 2 ? "#F59E0B" : "#34D399";
  const pulseClass = pin.urgency === 3 ? "wr-pin-pulse" : "";
  const ring = isUnserved
    ? `<circle cx="${half}" cy="${half}" r="${half - 1}" fill="none" stroke="#F43F5E" stroke-width="1.5" stroke-dasharray="3 2"/>`
    : "";

  let shapeSvg = "";
  if (pin.urgency === 1) {
    shapeSvg = `<circle cx="${half}" cy="${half}" r="${half - 4}" fill="${color}" stroke="#0B1220" stroke-width="2"/>`;
  } else if (pin.urgency === 2) {
    shapeSvg = `<polygon points="${half},3 ${size - 3},${size - 4} 3,${size - 4}" fill="${color}" stroke="#0B1220" stroke-width="2"/>`;
  } else {
    const pad = 4;
    shapeSvg = `<rect x="${pad}" y="${pad}" width="${size - pad * 2}" height="${size - pad * 2}" rx="2.5" fill="${color}" stroke="#0B1220" stroke-width="2"/>`;
  }

  const labelY = pin.urgency === 2 ? "62%" : "53%";
  const html = `
    <div class="${pulseClass}" style="width:${size}px;height:${size}px;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.75));">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
        ${ring}
        ${shapeSvg}
        <text x="50%" y="${labelY}" text-anchor="middle" dominant-baseline="central" fill="#0B1220" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${pin.headcount}</text>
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

function createShelterIcon(shelter: Shelter): L.DivIcon {
  const total = Math.max(1, shelter.bedsTotal);
  const freeRatio = Math.min(1, Math.max(0, shelter.bedsFree / total));
  const r = 14;
  const circ = 2 * Math.PI * r;
  const dash = (freeRatio * circ).toFixed(1);
  const ringColor = freeRatio <= 0.2 ? "#F59E0B" : "#34D399";

  const html = `
    <div style="width:38px;height:38px;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.75));">
      <svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true">
        <circle cx="19" cy="19" r="${r}" fill="#0B1220" stroke="#334155" stroke-width="3.5"/>
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="${ringColor}" stroke-width="3.5"
          stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 19 19)"/>
        <text x="19" y="19.5" text-anchor="middle" dominant-baseline="central" fill="#F8FAFC" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${shelter.bedsFree}</text>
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

function createVehicleIcon(vehicle: Vehicle): L.DivIcon {
  const color =
    vehicle.status === "OFFLINE"
      ? "#64748B"
      : ROUTE_COLORS[vehicle.id] ?? "#7DD3FC";
  const dot =
    vehicle.status === "EN_ROUTE"
      ? "#34D399"
      : vehicle.status === "IDLE"
      ? color
      : "#64748B";
  const html = `
    <div style="display:inline-flex;align-items:center;gap:5px;background:#0F1829;border:1.5px solid ${color};color:#F1F5F9;border-radius:6px;padding:2px 7px;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:600;white-space:nowrap;box-shadow:0 4px 12px rgba(2,6,23,0.75);">
      <span style="width:6px;height:6px;border-radius:9999px;background:${dot};display:inline-block;"></span>
      ${vehicle.id}
    </div>
  `;
  return L.divIcon({
    html,
    className: "wr-vehicle-marker",
    iconSize: [44, 22],
    iconAnchor: [22, 11],
  });
}

export const MapView: React.FC<MapViewProps> = React.memo(
  ({ state, hotspotsById, changedVehicleIds }) => {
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

    const unservedSet = useMemo(
      () => new Set(state.plan.unserved),
      [state.plan.unserved]
    );

    const activePins = useMemo(
      () =>
        state.pins.filter(
          (p) => p.status !== "DELIVERED" && p.status !== "CANCELLED"
        ),
      [state.pins]
    );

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
            color: ROUTE_COLORS[route.vehicleId] ?? "#7DD3FC",
            changed: changedVehicleIds.has(route.vehicleId),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
    }, [state.plan.routes, vehiclesById, hotspotsById, sheltersById, changedVehicleIds]);

    return (
      <div className="wr-dark-basemap relative h-[55vh] min-h-[420px] w-full overflow-hidden bg-[#0B1220] lg:h-full">
        <MapContainer
          center={DELHI_CENTER}
          zoom={12}
          style={{ height: "100%", width: "100%" }}
          className="h-full w-full"
          zoomControl={true}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {routeLines.map((line) => (
            <React.Fragment key={`${line.vehicleId}-${line.changed ? "flash" : "steady"}`}>
              <Polyline
                positions={line.points}
                pathOptions={{
                  color: "#0B1220",
                  weight: 6,
                  opacity: 0.75,
                }}
              />
              <Polyline
                positions={line.points}
                pathOptions={{
                  color: line.color,
                  weight: line.changed ? 4.5 : 2.75,
                  opacity: 0.95,
                  className: line.changed ? "wr-route-changed" : undefined,
                }}
              />
            </React.Fragment>
          ))}

          {state.shelters.map((shelter) => (
            <Marker
              key={shelter.id}
              position={[shelter.lat, shelter.lng]}
              icon={createShelterIcon(shelter)}
            >
              <Popup>
                <div className="space-y-0.5 text-xs text-slate-100">
                  <p className="font-display font-semibold">{shelter.name}</p>
                  <p className="font-mono-num text-emerald-300">
                    {shelter.bedsFree} / {shelter.bedsTotal} beds free
                  </p>
                </div>
              </Popup>
            </Marker>
          ))}

          {activePins.map((pin) => {
            const hs = hotspotsById.get(pin.hotspotId);
            if (!hs) return null;
            const isUnserved = unservedSet.has(pin.id);
            return (
              <Marker
                key={pin.id}
                position={[hs.lat, hs.lng]}
                icon={createPinIcon(pin, isUnserved)}
                zIndexOffset={300}
              >
                <Popup>
                  <div className="space-y-1 text-xs text-slate-100">
                    <p className="font-display font-semibold">{hs.name}</p>
                    <p className="text-slate-300">
                      {pin.headcount} people · Urgency {pin.urgency}/3 · {pin.status}
                    </p>
                    {pin.needs.length > 0 && (
                      <p className="text-sky-200">Needs: {pin.needs.join(", ")}</p>
                    )}
                    {isUnserved && (
                      <p className="font-semibold text-rose-400">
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
              icon={createVehicleIcon(veh)}
              zIndexOffset={500}
            >
              <Popup>
                <div className="space-y-0.5 text-xs text-slate-100">
                  <p className="font-display font-semibold">
                    {veh.name} ({veh.id})
                  </p>
                  <p className="text-slate-300">
                    {veh.status} · Capacity {veh.capacity} · Onboard {veh.onboard.length}
                  </p>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>

        {/* Minimal Floating Map Key */}
        <div
          aria-label="Map legend"
          className="pointer-events-auto absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md border border-white/15 bg-[#0B1220]/90 px-3 py-1.5 text-[11px] text-slate-200 backdrop-blur-md"
        >
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#F43F5E]" />
            Critical (3)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0 w-0 border-x-[5px] border-b-[9px] border-x-transparent border-b-[#F59E0B]" />
            Urgent (2)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#34D399]" />
            Low (1)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[#34D399]" />
            Shelter beds
          </span>
        </div>
      </div>
    );
  }
);
