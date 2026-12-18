import React, { useState } from "react";
import { Check, Truck } from "lucide-react";
import { updatePinStatus, updateVehicleStatus } from "../lib/api";
import { FullState, Hotspot } from "../lib/schemas";

interface DriverViewProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  onActionComplete: () => void;
}

export const DriverView: React.FC<DriverViewProps> = ({
  state,
  hotspotsById,
  onActionComplete,
}) => {
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(
    state.vehicles[0]?.id ?? "V1"
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const vehicle =
    state.vehicles.find((v) => v.id === selectedVehicleId) ?? state.vehicles[0];
  const route = state.plan.routes.find((r) => r.vehicleId === vehicle?.id);
  const pinsById = new Map(state.pins.map((p) => [p.id, p]));
  const sheltersById = new Map(state.shelters.map((s) => [s.id, s]));

  const handleStopAction = async (
    pinId: string,
    status: "PICKED_UP" | "DELIVERED"
  ) => {
    if (!vehicle) return;
    setErrorMsg(null);
    setBusyKey(`${pinId}:${status}`);
    try {
      await updatePinStatus(pinId, status, vehicle.id);
      onActionComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleVehicleStatus = async (status: "IDLE" | "EN_ROUTE" | "OFFLINE") => {
    if (!vehicle) return;
    setErrorMsg(null);
    setBusyKey(`veh:${status}`);
    try {
      await updateVehicleStatus(vehicle.id, status);
      onActionComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col divide-y divide-white/10 border-x border-b border-white/10 bg-[#0F1829]">
      <section className="space-y-3 p-5 sm:p-6">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-slate-100">
            <Truck className="h-5 w-5 text-sky-300" aria-hidden="true" />
            Driver Next-Stop List
          </h2>
          <span className="font-mono-num text-xs text-sky-300">
            Plan v{state.planVersion}
          </span>
        </div>

        <label htmlFor="driver-vehicle" className="block text-xs text-slate-400">
          Active Van
        </label>
        <select
          id="driver-vehicle"
          value={vehicle?.id ?? ""}
          onChange={(e) => setSelectedVehicleId(e.target.value)}
          className="min-h-[44px] w-full rounded-md border border-white/15 bg-[#0B1220] px-3 text-sm text-slate-100"
        >
          {state.vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} ({v.id}) — {v.status} · cap {v.capacity}
            </option>
          ))}
        </select>

        {vehicle && (
          <div className="grid grid-cols-3 gap-2">
            {(["IDLE", "EN_ROUTE", "OFFLINE"] as const).map((st) => (
              <button
                key={st}
                type="button"
                disabled={busyKey !== null}
                onClick={() => handleVehicleStatus(st)}
                className={`min-h-[44px] rounded-md border text-xs font-semibold ${
                  vehicle.status === st
                    ? "border-sky-300 bg-sky-300/20 text-sky-100"
                    : "border-white/10 bg-[#0B1220] text-slate-300"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        )}
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="border-l-4 border-l-rose-400 bg-rose-500/10 p-4 text-sm text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      <section className="divide-y divide-white/10">
        {!route || route.stops.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            No stops assigned to {vehicle?.name ?? "this van"} yet.
          </div>
        ) : (
          route.stops.map((stop, idx) => {
            const pin = pinsById.get(stop.pinId);
            const locationName =
              stop.type === "pickup"
                ? hotspotsById.get(stop.hotspotId ?? "")?.name ?? stop.hotspotId
                : sheltersById.get(stop.shelterId ?? "")?.name ?? stop.shelterId;
            const actionStatus =
              stop.type === "pickup" ? "PICKED_UP" : "DELIVERED";
            const actionLabel =
              stop.type === "pickup" ? "Picked up" : "Dropped off";
            const alreadyDone =
              (stop.type === "pickup" &&
                (pin?.status === "PICKED_UP" || pin?.status === "DELIVERED")) ||
              (stop.type === "dropoff" && pin?.status === "DELIVERED");

            return (
              <div
                key={`${stop.type}-${stop.pinId}-${idx}`}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`font-mono-num font-semibold uppercase ${
                        stop.type === "pickup" ? "text-amber-300" : "text-emerald-300"
                      }`}
                    >
                      #{idx + 1} {stop.type}
                    </span>
                    <span className="font-mono-num text-slate-400">
                      ETA +{stop.etaMinutes}m · Load {stop.loadAfter}
                    </span>
                  </div>
                  <p className="font-display text-base font-semibold text-slate-100">
                    {locationName}
                  </p>
                  {pin && (
                    <p className="text-xs text-slate-400">
                      {pin.headcount} people · Urgency {pin.urgency}/3
                      {pin.needs.length > 0 ? ` · ${pin.needs.join(", ")}` : ""}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busyKey !== null || alreadyDone}
                  onClick={() => handleStopAction(stop.pinId, actionStatus)}
                  className={`flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-md px-4 text-xs font-semibold transition-colors ${
                    alreadyDone
                      ? "border border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                      : "bg-[#7DD3FC] text-[#0B1220] hover:bg-sky-200"
                  }`}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {alreadyDone ? `${actionLabel} done` : actionLabel}
                </button>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
};
