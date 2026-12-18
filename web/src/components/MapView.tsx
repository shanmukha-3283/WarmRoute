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
  V3: "#A78BFA",
  V4: "#2DD4BF",
  V5: "#F472B6",
};

function createPinIcon(pin: Pin, isUnserved: boolean): L.DivIcon {
  const size = Math.min(38, 20 + pin.headcount * 2);
  const half = size / 2;
  const color =
    pin.urgency === 3 ? "#F43F5E" : pin.urgency === 2 ? "#F59E0B" : "#34D399";
  const pulseClass = pin.urgency === 3 ? "wr-pin-pulse" : "";
  const ring = isUnserved
    ? `<circle cx="${half}" cy="${half}" r="${half - 1}" fill="none" stroke="#F43F5E" stroke-width="1.5" stroke-dasharray="3 2"/>`
    : "";

  let shapeSvg = "";
  if (pin.urgency === 1) {
    shapeSvg = `<circle cx="${half}" cy="${half}" r="${half - 4}" fill="${color}" fill-opacity="0.9" stroke="#0B1220" stroke-width="2"/>`;
  } else if (pin.urgency === 2) {
    shapeSvg = `<polygon points="${half},3 ${size - 3},${size - 4} 3,${size - 4}" fill="${color}" fill-opacity="0.92" stroke="#0B1220" stroke-width="2"/>`;
  } else {
    const pad = 4;
    shapeSvg = `<rect x="${pad}" y="${pad}" width="${size - pad * 2}" height="${size - pad * 2}" rx="2" fill="${color}" fill-opacity="0.95" stroke="#0B1220" stroke-width="2"/>`;
  }

  const html = `
    <div class="${pulseClass}" style="width:${size}px;height:${size}px;position:relative;display:flex;align-items:center;justify-content:center;">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
        ${ring}
        ${shapeSvg}
      </svg>
      <span style="position:absolute;font-size:10px;font-weight:700;color:#0B1220;line-height:1;">${pin.headcount}</span>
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
  const used = Math.max(0, total - shelter.bedsFree);
  const ratio = Math.min(1, used / total);
  const r = 14;
  const circ = 2 * Math.PI * r;
  const dash = (ratio * circ).toFixed(1);
  const ringColor = ratio > 0.85 ? "#F59E0B" : "#34D399";

  const html = `
    <div style="width:36px;height:36px;position:relative;display:flex;align-items:center;justify-content:center;">
      <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="${r}" fill="#0B1220" fill-opacity="0.92" stroke="#243554" stroke-width="4"/>
        <circle cx="18" cy="18" r="${r}" fill="none" stroke="${ringColor}" stroke-width="4"
          stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 18 18)"/>
      </svg>
      <span style="position:absolute;font-size:9px;font-weight:700;color:#E6EEF8;">${shelter.bedsFree}</span>
    </div>
  `;
  return L.divIcon({
    html,
    className: "wr-shelter-marker",
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

function createVehicleIcon(vehicle: Vehicle): L.DivIcon {
  const color = vehicle.status === "OFFLINE" ? "#64748B" : ROUTE_COLORS[vehicle.id] ?? "#7DD3FC";
  const html = `
    <div style="background:#0B1220;border:2px solid ${color};color:${color};border-radius:6px;padding:2px 6px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);">
      ${vehicle.id}
    </div>
  `;
  return L.divIcon({
    html,
    className: "wr-vehicle-marker",
    iconSize: [34, 22],
    iconAnchor: [17, 11],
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
      <div className="relative h-[55vh] min-h-[420px] w-full overflow-hidden bg-[#0B1220] lg:h-full">
        <MapContainer
          center={DELHI_CENTER}
          zoom={12}
          style={{ height: "100%", width: "100%" }}
          className="h-full w-full"
          zoomControl={true}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>'
            url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
          />

          {routeLines.map((line) => (
            <Polyline
              key={`${line.vehicleId}-${line.changed ? "flash" : "steady"}`}
              positions={line.points}
              pathOptions={{
                color: line.color,
                weight: line.changed ? 5 : 3,
                opacity: 0.9,
                className: line.changed ? "wr-route-changed" : undefined,
              }}
            />
          ))}

          {state.shelters.map((shelter) => (
            <Marker
              key={shelter.id}
              position={[shelter.lat, shelter.lng]}
              icon={createShelterIcon(shelter)}
            >
              <Popup>
                <div className="text-xs text-slate-900">
                  <p className="font-semibold">{shelter.name}</p>
                  <p>
                    Beds free: {shelter.bedsFree} / {shelter.bedsTotal}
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
              >
                <Popup>
                  <div className="text-xs text-slate-900 space-y-1">
                    <p className="font-semibold">{hs.name}</p>
                    <p>
                      People: {pin.headcount} | Urgency: {pin.urgency}/3 |{" "}
                      {pin.status}
                    </p>
                    {pin.needs.length > 0 && (
                      <p>Needs: {pin.needs.join(", ")}</p>
                    )}
                    {isUnserved && (
                      <p className="font-semibold text-rose-600">
                        Currently unserved (capacity/beds)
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
            >
              <Popup>
                <div className="text-xs text-slate-900">
                  <p className="font-semibold">
                    {veh.name} ({veh.id})
                  </p>
                  <p>
                    Status: {veh.status} | Capacity: {veh.capacity} | Onboard:{" "}
                    {veh.onboard.length}
                  </p>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>

        {/* Accessible Shape + Color Legend */}
        <div
          aria-label="Map legend"
          className="pointer-events-auto absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-3 rounded-lg border border-sky-300/20 bg-[#0B1220]/90 px-3 py-2 text-xs text-slate-200 backdrop-blur"
        >
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-xs bg-[#F43F5E]" />
            Square: Critical (3)
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-0 w-0 border-x-[6px] border-b-[11px] border-x-transparent border-b-[#F59E0B]"
            />
            Triangle: Urgent (2)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-full bg-[#34D399]" />
            Circle: Safe/Low (1)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-full border-2 border-[#34D399]" />
            Ring: Shelter beds
          </span>
        </div>
      </div>
    );
  }
);
