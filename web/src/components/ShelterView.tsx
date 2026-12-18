import React, { useEffect, useState } from "react";
import { BedDouble, Copy, Minus, Plus, ShieldAlert } from "lucide-react";
import { updateShelterBeds } from "../lib/api";
import { FullState } from "../lib/schemas";

interface ShelterViewProps {
  state: FullState;
  initialShelterId?: string | null;
  locked?: boolean;
  onActionComplete: () => void;
}

export const ShelterView: React.FC<ShelterViewProps> = ({
  state,
  initialShelterId = null,
  locked = false,
  onActionComplete,
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    initialShelterId || state.shelters[0]?.id || "S1"
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (initialShelterId) {
      setSelectedId(initialShelterId);
    }
  }, [initialShelterId]);

  const shelter =
    state.shelters.find((s) => s.id === selectedId) ?? state.shelters[0];

  const handleUpdate = async (
    payload: { deltaBeds?: number; bedsFree?: number; markFull?: boolean },
    note: string
  ) => {
    if (!shelter) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    try {
      await updateShelterBeds(shelter.id, payload);
      setStatusNote(note);
      onActionComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update bed count.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyKioskLink = async () => {
    if (!shelter || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "shelter");
    url.searchParams.set("id", shelter.id);
    url.searchParams.set("lock", "1");
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard blocked in insecure contexts
    }
  };

  const inboundStops = state.plan.routes.reduce((count, r) => {
    return (
      count +
      r.stops.filter(
        (st) => st.type === "dropoff" && st.shelterId === shelter?.id
      ).length
    );
  }, 0);

  const occupancyPct =
    shelter && shelter.bedsTotal > 0
      ? Math.round(((shelter.bedsTotal - shelter.bedsFree) / shelter.bedsTotal) * 100)
      : 0;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 sm:p-6">
      <section className="space-y-4 rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-surface-solid)] p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700">
              <BedDouble className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold leading-tight">
                {shelter?.name ?? "Night Shelter Kiosk"}
              </h2>
              <p className="text-xs text-[var(--wr-ink-muted)]">
                Live bed availability · {inboundStops} van drop{inboundStops === 1 ? "" : "s"} incoming
              </p>
            </div>
          </div>

          {!locked && shelter && (
            <button
              type="button"
              onClick={() => void handleCopyKioskLink()}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-2.5 text-xs font-semibold hover:border-[#0284C7]"
            >
              <Copy className="h-3.5 w-3.5 text-[#0284C7]" aria-hidden="true" />
              {copiedLink ? "Link copied" : "Kiosk link"}
            </button>
          )}
        </div>

        {!locked && state.shelters.length > 1 && (
          <div className="grid grid-cols-2 gap-2">
            {state.shelters.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedId(s.id)}
                className={`min-h-[40px] truncate rounded-xl border px-3 text-left text-xs font-semibold transition-colors ${
                  shelter?.id === s.id
                    ? "border-[#0284C7] bg-[#0284C7] text-white"
                    : "border-[var(--wr-border)] bg-[var(--wr-surface-muted)] text-[var(--wr-ink-muted)] hover:text-[var(--wr-ink)]"
                }`}
              >
                {s.name} ({s.bedsFree}/{s.bedsTotal})
              </button>
            ))}
          </div>
        )}

        {shelter && (
          <>
            <div className="rounded-2xl border border-[var(--wr-border)] bg-[var(--wr-bg)] p-6 text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--wr-ink-muted)]">
                Free Beds Right Now
              </p>
              <p
                className={`font-mono-num mt-1 text-5xl font-bold ${
                  shelter.bedsFree === 0 ? "text-rose-600" : "text-emerald-600"
                }`}
              >
                {shelter.bedsFree}
                <span className="text-xl font-medium text-[var(--wr-ink-muted)]">
                  {" "}
                  / {shelter.bedsTotal}
                </span>
              </p>
              <div className="mx-auto mt-3 h-2 max-w-xs overflow-hidden rounded-full bg-[var(--wr-surface-muted)]">
                <div
                  className={`h-full rounded-full transition-all ${
                    shelter.bedsFree === 0 ? "bg-rose-600" : "bg-[#059669]"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, occupancyPct))}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-[var(--wr-ink-muted)]">
                Open until {shelter.openUntil || "08:00"} · Updating automatically re-routes vans
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy || shelter.bedsFree === 0}
                onClick={() => void handleUpdate({ deltaBeds: -1 }, "Checked in 1 walk-in (-1 bed).")}
                className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl border border-[var(--wr-border)] bg-[var(--wr-surface-muted)] px-4 text-sm font-bold hover:border-[#0284C7] disabled:opacity-40"
              >
                <Minus className="h-4 w-4" aria-hidden="true" />
                1 Walk-in Taken
              </button>
              <button
                type="button"
                disabled={busy || shelter.bedsFree >= shelter.bedsTotal}
                onClick={() => void handleUpdate({ deltaBeds: 1 }, "Opened 1 bed (+1 bed).")}
                className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl border border-emerald-600/40 bg-emerald-500/12 px-4 text-sm font-bold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-40"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                1 Bed Freed
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy || shelter.bedsFree === 0}
                onClick={() =>
                  void handleUpdate({ markFull: true }, "Marked full — vans will divert to other shelters.")
                }
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-40"
              >
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                Mark Full (0 Beds)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void handleUpdate(
                    { bedsFree: Math.min(shelter.bedsTotal, shelter.bedsFree + 5) },
                    "Added 5 overflow cots."
                  )
                }
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-bold text-white hover:bg-[#0369A1] disabled:opacity-40"
              >
                +5 Overflow Cots
              </button>
            </div>
          </>
        )}
      </section>

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700">
          {errorMsg}
        </div>
      )}

      {statusNote && (
        <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-sm font-medium text-emerald-700">
          {statusNote}
        </div>
      )}
    </div>
  );
};
