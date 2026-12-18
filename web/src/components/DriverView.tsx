import React, { useEffect, useState } from "react";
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
  Truck,
  UserX,
} from "lucide-react";
import {
  fetchBriefing,
  updatePinStatus,
  updateShelterBeds,
  updateVehicleStatus,
} from "../lib/api";
import { DriverBrief, FullState, Hotspot } from "../lib/schemas";

interface DriverViewProps {
  state: FullState;
  hotspotsById: Map<string, Hotspot>;
  initialVehicleId?: string | null;
  locked?: boolean;
  onActionComplete: () => void;
}

export const DriverView: React.FC<DriverViewProps> = ({
  state,
  hotspotsById,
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
  const [briefs, setBriefs] = useState<DriverBrief[]>([]);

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
  const pinsById = new Map(state.pins.map((p) => [p.id, p]));
  const sheltersById = new Map(state.shelters.map((s) => [s.id, s]));
  const crewBrief = briefs.find((b) => b.vehicleId === vehicle?.id);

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

  const handleStopAction = async (
    pinId: string,
    status: "PICKED_UP" | "DELIVERED" | "BLANKET_DROPPED" | "NOT_FOUND"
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

  const handleMarkShelterFull = async (shelterId: string) => {
    setErrorMsg(null);
    setBusyKey(`shelter:${shelterId}`);
    try {
      await updateShelterBeds(shelterId, { markFull: true });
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
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  const seatPct =
    vehicle && vehicle.capacity > 0
      ? Math.min(100, Math.round((onboardPeople / vehicle.capacity) * 100))
      : 0;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 sm:p-6">
      {/* Compact Shift Header */}
      <section className="space-y-3 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0284C7]/12 text-[#0284C7]">
              <Truck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold leading-tight">
                {vehicle ? vehicle.name : "Driver Shift"}
              </h2>
              <p className="text-xs text-[var(--wr-ink-muted)]">
                {vehicle?.status === "OFFLINE"
                  ? "On Break · No new pickups"
                  : pendingStops.length > 0
                  ? `${pendingStops.length} active stop${pendingStops.length > 1 ? "s" : ""}`
                  : "On Duty · Standing by"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!locked && (
              <button
                type="button"
                onClick={() => void handleCopyDriverLink()}
                className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-xs font-semibold hover:border-[#0284C7]"
              >
                <Copy className="h-3.5 w-3.5 text-[#0284C7]" aria-hidden="true" />
                {copiedLink ? "Link copied" : "Van link"}
              </button>
            )}
            <button
              type="button"
              disabled={busyKey !== null || !vehicle}
              onClick={() => void handleDutyToggle(vehicle?.status !== "OFFLINE")}
              className={`min-h-[38px] rounded-lg px-3 text-xs font-bold transition-colors ${
                vehicle?.status === "OFFLINE"
                  ? "bg-[#059669] text-white"
                  : "border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)] hover:border-amber-500/50 hover:text-amber-700"
              }`}
            >
              {vehicle?.status === "OFFLINE" ? "Go On Duty" : "Take Break"}
            </button>
          </div>
        </div>

        {/* Van Selector (hidden when URL is locked for a specific driver) */}
        {!locked && state.vehicles.length > 1 && (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {state.vehicles.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedVehicleId(v.id)}
                className={`min-h-[38px] rounded-lg border px-2 text-xs font-semibold transition-colors ${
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

        {/* Seat Load Bar */}
        {vehicle && (
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-[var(--wr-ink-muted)]">Seats filled</span>
              <span className="font-mono-num font-bold">
                {onboardPeople} / {vehicle.capacity} seats
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wr-surface-muted)]">
              <div
                className="h-full rounded-full bg-[#0284C7] transition-all"
                style={{ width: `${seatPct}%` }}
              />
            </div>
          </div>
        )}

        {crewBrief && (
          <div className="flex items-start gap-2 rounded-xl border border-[#0284C7]/25 bg-[#0284C7]/8 px-3 py-2.5 text-xs">
            <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0284C7]" aria-hidden="true" />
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

      {/* Hero NEXT STOP Card */}
      {!nextStop ? (
        <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-8 text-center shadow-sm">
          <p className="font-display text-base font-bold">
            No pending stops for {vehicle?.name ?? "this van"}
          </p>
          <p className="mt-1 text-xs text-[var(--wr-ink-muted)]">
            New pickups appear here automatically when dispatch updates.
          </p>
        </section>
      ) : (
        (() => {
          const pin = pinsById.get(nextStop.pinId);
          const loc = resolveStopLocation(nextStop);
          const isPickup = nextStop.type === "pickup";
          const actionStatus = isPickup ? "PICKED_UP" : "DELIVERED";
          const actionLabel = isPickup ? "Confirm Picked Up" : "Confirm Dropped Off";
          const mapsUrl =
            loc.lat !== undefined && loc.lng !== undefined
              ? `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`
              : null;

          return (
            <section
              aria-label="Next stop"
              className="space-y-4 rounded-2xl border-2 border-[#0284C7] bg-[var(--wr-surface-solid)] p-5 shadow-md"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold uppercase tracking-wide ${
                    isPickup
                      ? "bg-amber-500/15 text-amber-800"
                      : "bg-emerald-500/15 text-emerald-800"
                  }`}
                >
                  {isPickup ? "Next · Pick Up" : "Next · Drop at Shelter"}
                </span>
                <span className="font-mono-num text-xs font-bold text-[#0284C7]">
                  ETA {nextStop.etaMinutes} min
                </span>
              </div>

              <div>
                <h3 className="font-display text-2xl font-bold leading-snug">
                  {loc.name}
                </h3>
                {pin && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md bg-[var(--wr-surface-muted)] px-2.5 py-1 font-semibold">
                      {pin.headcount} {pin.headcount === 1 ? "person" : "people"}
                    </span>
                    {pin.urgency === 3 && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2.5 py-1 font-bold text-rose-700">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        Priority / Urgent
                      </span>
                    )}
                    {pin.needs.map((need) => (
                      <span
                        key={need}
                        className="rounded-md border border-[var(--wr-border)] px-2 py-0.5 capitalize text-[var(--wr-ink-muted)]"
                      >
                        {need}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {mapsUrl && (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-4 text-sm font-semibold text-[var(--wr-ink)] hover:border-[#0284C7]"
                  >
                    <Navigation className="h-4 w-4 text-[#0284C7]" aria-hidden="true" />
                    Open Maps
                  </a>
                )}
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleStopAction(nextStop.pinId, actionStatus)}
                  className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white shadow-sm transition-colors disabled:opacity-50 ${
                    isPickup
                      ? "bg-[#0284C7] hover:bg-[#0369A1]"
                      : "bg-[#059669] hover:bg-[#047857]"
                  } ${mapsUrl ? "" : "sm:col-span-2"}`}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {busyKey === `${nextStop.pinId}:${actionStatus}` ? "Saving…" : actionLabel}
                </button>
              </div>

              {/* Realistic Field Exception Actions */}
              <div className="border-t border-[var(--wr-border)] pt-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--wr-ink-muted)]">
                  Field Exception / Alternate Outcome
                </p>
                {isPickup ? (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void handleStopAction(nextStop.pinId, "BLANKET_DROPPED")
                      }
                      className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold hover:border-amber-500 disabled:opacity-50"
                    >
                      <PackageCheck className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                      Gave Blanket Only
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleStopAction(nextStop.pinId, "NOT_FOUND")}
                      className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-3 text-xs font-semibold hover:border-rose-500 disabled:opacity-50"
                    >
                      <UserX className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                      Person Not Found
                    </button>
                  </div>
                ) : (
                  nextStop.shelterId && (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void handleMarkShelterFull(nextStop.shelterId as string)
                      }
                      className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      Shelter Turned Full — Re-route Van
                    </button>
                  )
                )}
              </div>
            </section>
          );
        })()
      )}

      {/* Collapsible Upcoming Stops Queue */}
      {remainingStops.length > 0 && (
        <section className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] shadow-sm">
          <button
            type="button"
            onClick={() => setShowQueue((v) => !v)}
            className="flex min-h-[46px] w-full items-center justify-between px-4 text-xs font-bold text-[var(--wr-ink-muted)]"
          >
            <span>Upcoming stops ({remainingStops.length})</span>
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
                    className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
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
