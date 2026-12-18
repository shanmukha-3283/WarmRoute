import React, { useEffect, useState } from "react";
import { Check, Radio, Truck } from "lucide-react";
import { fetchBriefing, updatePinStatus, updateVehicleStatus } from "../lib/api";
import { DriverBrief, FullState, Hotspot } from "../lib/schemas";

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
  const [briefs, setBriefs] = useState<DriverBrief[]>([]);

  useEffect(() => {
    void fetchBriefing()
      .then((res) => setBriefs(res.briefs))
      .catch(() => {});
  }, [state.planVersion]);

  const vehicle =
    state.vehicles.find((v) => v.id === selectedVehicleId) ?? state.vehicles[0];
  const route = state.plan.routes.find((r) => r.vehicleId === vehicle?.id);
  const pinsById = new Map(state.pins.map((p) => [p.id, p]));
  const sheltersById = new Map(state.shelters.map((s) => [s.id, s]));
  const crewBrief = briefs.find((b) => b.vehicleId === vehicle?.id);

  const onboardPeople = (vehicle?.onboard ?? []).reduce(
    (sum, pid) => sum + (pinsById.get(pid)?.headcount ?? 1),
    0
  );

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
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 sm:p-6">
      <section className="space-y-4 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold">
            <Truck className="h-5 w-5 text-[#0284C7]" aria-hidden="true" />
            Driver Next-Stop Card
          </h2>
          <span className="font-mono-num text-xs font-semibold text-[#0284C7]">
            Plan v{state.planVersion}
          </span>
        </div>

        <div>
          <label htmlFor="driver-vehicle" className="mb-1 block text-xs font-semibold text-[var(--wr-ink-muted)]">
            Active Van
          </label>
          <select
            id="driver-vehicle"
            value={vehicle?.id ?? ""}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-[var(--wr-border)] bg-[var(--wr-bg)] px-3 text-sm"
          >
            {state.vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.id}) — {v.status} · cap {v.capacity}
              </option>
            ))}
          </select>
        </div>

        {vehicle && (
          <>
            <div className="flex items-center justify-between rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)]/60 px-3.5 py-2.5 text-xs">
              <span className="font-medium text-[var(--wr-ink-muted)]">Seat Load</span>
              <span className="font-mono-num font-bold">
                {onboardPeople} / {vehicle.capacity} seats occupied
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(["IDLE", "EN_ROUTE", "OFFLINE"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => handleVehicleStatus(st)}
                  className={`min-h-[44px] rounded-xl border text-xs font-bold ${
                    vehicle.status === st
                      ? "border-[#0284C7] bg-[#0284C7]/15 text-[#0284C7]"
                      : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)]"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </>
        )}

        {crewBrief && (
          <div className="rounded-xl border border-[#0284C7]/30 bg-[#0284C7]/8 p-3.5 text-xs">
            <p className="mb-1 flex items-center gap-1.5 font-display font-bold text-[#0284C7]">
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              Crew Radio Brief
            </p>
            <p className="leading-relaxed">{crewBrief.text}</p>
          </div>
        )}
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700"
        >
          {errorMsg}
        </div>
      )}

      <section className="space-y-3">
        {!route || route.stops.length === 0 ? (
          <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-8 text-center text-sm text-[var(--wr-ink-muted)]">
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
                className="flex flex-col gap-3 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`font-mono-num rounded-md px-2 py-0.5 font-bold uppercase ${
                        stop.type === "pickup"
                          ? "bg-amber-500/15 text-amber-700"
                          : "bg-emerald-500/15 text-emerald-700"
                      }`}
                    >
                      #{idx + 1} {stop.type}
                    </span>
                    <span className="font-mono-num text-[var(--wr-ink-muted)]">
                      ETA +{stop.etaMinutes}m · Load {stop.loadAfter}
                    </span>
                  </div>
                  <p className="font-display text-base font-bold">{locationName}</p>
                  {pin && (
                    <p className="text-xs text-[var(--wr-ink-muted)]">
                      {pin.headcount} people · Urgency {pin.urgency}/3
                      {pin.needs.length > 0 ? ` · ${pin.needs.join(", ")}` : ""}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busyKey !== null || alreadyDone}
                  onClick={() => handleStopAction(stop.pinId, actionStatus)}
                  className={`flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold transition-colors ${
                    alreadyDone
                      ? "border border-emerald-500/30 bg-emerald-500/15 text-emerald-700"
                      : "bg-[#0284C7] text-white hover:bg-[#0369A1]"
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
