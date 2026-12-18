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
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
      <section className="rounded-2xl border border-sky-300/20 bg-[#111B2E] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-slate-100">
            <Truck className="h-5 w-5 text-sky-300" />
            Driver Next-Stop List
          </h2>
          <span className="text-xs text-slate-300">Plan v{state.planVersion}</span>
        </div>

        <label htmlFor="driver-vehicle" className="block text-xs text-slate-300">
          Select Vehicle
        </label>
        <select
          id="driver-vehicle"
          value={vehicle?.id ?? ""}
          onChange={(e) => setSelectedVehicleId(e.target.value)}
          className="min-h-[44px] w-full rounded-xl border border-slate-600 bg-[#0B1220] px-3 text-sm text-slate-100"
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
                className={`min-h-[44px] rounded-xl border text-xs font-semibold ${
                  vehicle.status === st
                    ? "border-sky-300 bg-sky-300/20 text-sky-100"
                    : "border-slate-700 bg-[#0B1220] text-slate-300"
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
          className="rounded-xl border border-rose-400/40 bg-rose-500/15 p-3 text-sm text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      <section className="space-y-3">
        {!route || route.stops.length === 0 ? (
          <div className="rounded-2xl border border-slate-700 bg-[#111B2E] p-6 text-center text-sm text-slate-300">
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
                className="rounded-2xl border border-slate-700/80 bg-[#111B2E] p-4"
              >
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-semibold uppercase ${
                      stop.type === "pickup"
                        ? "bg-amber-500/20 text-amber-200"
                        : "bg-emerald-500/20 text-emerald-200"
                    }`}
                  >
                    Stop {idx + 1} · {stop.type}
                  </span>
                  <span className="font-medium text-sky-200">
                    ETA +{stop.etaMinutes} min · Load after: {stop.loadAfter}
                  </span>
                </div>
                <p className="font-display text-base font-semibold text-slate-100">
                  {locationName}
                </p>
                {pin && (
                  <p className="mt-1 text-xs text-slate-300">
                    Headcount: {pin.headcount} · Urgency {pin.urgency}/3
                    {pin.needs.length > 0 ? ` · Needs: ${pin.needs.join(", ")}` : ""}
                  </p>
                )}

                <button
                  type="button"
                  disabled={busyKey !== null || alreadyDone}
                  onClick={() => handleStopAction(stop.pinId, actionStatus)}
                  className={`mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition ${
                    alreadyDone
                      ? "border border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                      : "bg-[#7DD3FC] text-[#0B1220] hover:bg-sky-300"
                  }`}
                >
                  <Check className="h-4 w-4" />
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
