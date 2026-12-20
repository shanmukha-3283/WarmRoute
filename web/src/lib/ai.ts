import {
  ForecastResponse,
  FullState,
  Hotspot,
  Pin,
  Shelter,
  Vehicle,
  VehicleRoute,
} from "./schemas";
import { DelhiWeather } from "./weather";

export interface PinRiskAssessment {
  score: number; // 0-100
  level: "CRITICAL" | "HIGH" | "MODERATE";
  waitMinutes: number;
  factors: string[];
}

export interface FleetBriefing {
  coverageScore: number; // 0-100
  activePins: number;
  criticalCount: number;
  maxWaitMin: number;
  avgEtaMin: number;
  headline: string;
  priorityAction: string;
}

export interface ShelterPrediction {
  incomingPeople: number;
  incomingStops30m: number;
  incomingStops60m: number;
  projectedFreeAfter: number;
  estimatedMinutesToFull: number | null;
  mismatchPins: number;
  advisory: string;
}

export function formatWaitDuration(minutes: number): string {
  if (minutes < 120) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function pinWaitMinutes(reportedAt: string, serverTime?: string): number {
  const created = Date.parse(reportedAt);
  if (!Number.isFinite(created)) return 0;
  const nowMs = serverTime && Number.isFinite(Date.parse(serverTime))
    ? Date.parse(serverTime)
    : Date.now();
  return Math.max(0, Math.round((nowMs - created) / 60000));
}

export function computePinColdRisk(
  pin: Pin,
  weather: DelhiWeather | null,
  forecast: ForecastResponse | null,
  serverTime?: string
): PinRiskAssessment {
  const waitMinutes = pinWaitMinutes(pin.reportedAt, serverTime);
  const factors: string[] = [];

  const base = pin.urgency === 3 ? 42 : pin.urgency === 2 ? 26 : 12;
  factors.push(`Urgency ${pin.urgency}/3`);

  const vulnBonus =
    (pin.needs.includes("medical") ? 18 : 0) +
    (pin.needs.includes("child") ? 14 : 0) +
    (pin.needs.includes("elderly") ? 12 : 0);
  if (pin.needs.includes("medical")) factors.push("Medical");
  if (pin.needs.includes("child")) factors.push("Child");
  if (pin.needs.includes("elderly")) factors.push("Elderly");

  const tempC = forecast?.weather.feelsLikeC ?? forecast?.weather.tempC ?? weather?.minTempC ?? 10;
  const tempBonus = Math.max(0, Math.min(18, Math.round((16 - tempC) * 1.4)));
  if (forecast?.weather.fog) factors.push("Fog exposure");
  if (tempC <= 10) factors.push(`${tempC}°C chill`);

  const waitBonus = Math.min(20, Math.round(waitMinutes * 0.45));
  if (waitMinutes >= 20) factors.push(`Waiting ${waitMinutes}m`);

  const score = Math.max(10, Math.min(99, base + vulnBonus + tempBonus + waitBonus));
  const level: PinRiskAssessment["level"] =
    score >= 72 ? "CRITICAL" : score >= 50 ? "HIGH" : "MODERATE";

  return { score, level, waitMinutes, factors };
}

export function computeFleetBriefing(
  state: FullState,
  weather: DelhiWeather | null,
  forecast: ForecastResponse | null
): FleetBriefing {
  const active = state.pins.filter(
    (p) => p.status === "OPEN" || p.status === "ASSIGNED" || p.status === "PICKED_UP"
  );
  const criticalCount = active.filter((p) => p.urgency === 3).length;
  const maxWaitMin = active.reduce(
    (mx, p) => Math.max(mx, pinWaitMinutes(p.reportedAt, state.serverTime)),
    0
  );

  const pickupEtas: number[] = [];
  for (const r of state.plan.routes) {
    for (const st of r.stops) {
      if (st.type === "pickup") pickupEtas.push(st.etaMinutes);
    }
  }
  const avgEtaMin = pickupEtas.length
    ? Math.round(pickupEtas.reduce((a, b) => a + b, 0) / pickupEtas.length)
    : 0;

  const unserved = state.plan.unserved.length;
  const coverageScore = active.length === 0
    ? 100
    : Math.max(0, Math.min(100, Math.round(((active.length - unserved) / active.length) * 100)));

  const coldest = forecast?.weather.feelsLikeC ?? weather?.minTempC;
  let headline = "Fleet balanced across Delhi night sectors.";
  let priorityAction = "Monitor live arrivals and keep vans on duty.";

  if (unserved > 0) {
    headline = `${unserved} ${unserved === 1 ? "pin" : "pins"} awaiting beds or van capacity.`;
    priorityAction = "Approve blanket relief or open overflow cots at the nearest shelter.";
  } else if (criticalCount > 0 && maxWaitMin >= 25) {
    headline = `${criticalCount} critical ${criticalCount === 1 ? "pin" : "pins"}; longest wait is ${formatWaitDuration(maxWaitMin)}.`;
    priorityAction = "Verify nearest van ETA or escalate via Coordinator Inbox.";
  } else if (forecast?.recommendedStaging && state.vehicles.some((v) => v.status === "IDLE")) {
    headline = `Idle capacity ready; highest cold-wave risk at ${forecast.recommendedStaging.name}.`;
    priorityAction = `Stage an idle van near ${forecast.recommendedStaging.name} (${forecast.monteCarlo?.stagingConfidence ?? 50}% MC confidence).`;
  } else if (coldest !== undefined && coldest <= 10) {
    headline = `Cold stress advisory (${coldest}°C feels-like) with ${active.length} active pins.`;
    priorityAction = "Prioritize elderly, child, and medical pickups first.";
  }

  return {
    coverageScore,
    activePins: active.length,
    criticalCount,
    maxWaitMin,
    avgEtaMin,
    headline,
    priorityAction,
  };
}

export function computeShelterForecast(
  shelter: Shelter,
  state: FullState
): ShelterPrediction {
  const pinsById = new Map(state.pins.map((p) => [p.id, p]));
  let incomingPeople = 0;
  let incomingStops30m = 0;
  let incomingStops60m = 0;
  let mismatchPins = 0;
  let earliestFullEta: number | null = null;

  const incomingEvents: { eta: number; count: number }[] = [];
  for (const r of state.plan.routes) {
    for (const st of r.stops) {
      if (st.type === "dropoff" && st.shelterId === shelter.id) {
        const pin = pinsById.get(st.pinId);
        if (!pin || pin.status === "DELIVERED" || pin.status === "CANCELLED") continue;
        incomingPeople += pin.headcount;
        if (st.etaMinutes <= 30) incomingStops30m += 1;
        if (st.etaMinutes <= 60) incomingStops60m += 1;
        incomingEvents.push({ eta: st.etaMinutes, count: pin.headcount });

        const reqTags = pin.needs.filter((n) => n === "medical" || n === "child" || n === "elderly");
        if (
          reqTags.length > 0 &&
          !shelter.tags.includes("general") &&
          !reqTags.some((t) => shelter.tags.includes(t) || (t === "child" && shelter.tags.includes("family")))
        ) {
          mismatchPins += 1;
        }
        if (
          shelter.tags.length === 1 &&
          shelter.tags[0] === "general" &&
          pin.needs.includes("medical")
        ) {
          mismatchPins += 1;
        }
      }
    }
  }

  incomingEvents.sort((a, b) => a.eta - b.eta);
  let remaining = shelter.bedsFree;
  for (const ev of incomingEvents) {
    remaining -= ev.count;
    if (remaining <= 0 && earliestFullEta === null) {
      earliestFullEta = ev.eta;
      break;
    }
  }

  const projectedFreeAfter = Math.max(0, shelter.bedsFree - incomingPeople);
  let advisory = "Capacity healthy for incoming patrol drops.";
  if (shelter.bedsFree === 0) {
    advisory = "Marked full — OR-Tools is diverting vans to alternate shelters.";
  } else if (earliestFullEta !== null) {
    advisory = `Projected full in ~${earliestFullEta} min based on queued vans. Ready overflow cots.`;
  } else if (mismatchPins > 0) {
    advisory = `${mismatchPins} incoming medical/priority ${mismatchPins === 1 ? "pin" : "pins"} may need referral desk support.`;
  } else if (projectedFreeAfter <= 5) {
    advisory = "Buffer dropping under 5 beds — prepare standby bedding.";
  }

  return {
    incomingPeople,
    incomingStops30m,
    incomingStops60m,
    projectedFreeAfter,
    estimatedMinutesToFull: earliestFullEta,
    mismatchPins,
    advisory,
  };
}

export function computeStopPrepKit(
  pin: Pin | undefined,
  lang: "en" | "hi" = "en"
): string[] {
  if (!pin) {
    return lang === "hi"
      ? ["लोगों की संख्या जाँचें", "शेल्टर में बेड जाँचें"]
      : ["Verify headcount", "Check shelter availability"];
  }
  const n = Math.max(1, pin.headcount);
  if (lang === "hi") {
    const items: string[] = [`${n} कंबल साथ रखें`];
    if (pin.needs.includes("medical")) items.push("मेडिकल जाँच — बेहोश होने पर 112 पर कॉल करें");
    if (pin.needs.includes("child")) items.push("बच्चे के लिए सुरक्षित सीट व फैमिली बेड");
    if (pin.needs.includes("elderly")) items.push("बुज़ुर्ग की चढ़ने में मदद करें");
    if (pin.needs.includes("food")) items.push("गर्म खाना / पानी का पैक");
    if (pin.urgency === 3) items.push("उच्च प्राथमिकता — देरी न करें");
    return items;
  }
  const items: string[] = [`Bring ${n} ${n === 1 ? "blanket" : "blankets"}`];
  if (pin.needs.includes("medical")) items.push("Medical check — call 112 if unresponsive");
  if (pin.needs.includes("child")) items.push("Child-safe seat & family bay");
  if (pin.needs.includes("elderly")) items.push("Assist boarding (mobility care)");
  if (pin.needs.includes("food")) items.push("Hot meal / water pack");
  if (pin.urgency === 3) items.push("Priority dispatch — do not defer");
  return items;
}

export function computeVolunteerSafetyCard(
  needs: string[],
  urgency: number,
  weather: DelhiWeather | null
): { title: string; tips: string[]; call112: boolean } {
  const call112 = urgency === 3 && needs.includes("medical");
  const tips: string[] = [];
  if (call112) {
    tips.push("If unconscious, shivering severely, or injured, call 112 immediately.");
  }
  if (needs.includes("child") || needs.includes("elderly")) {
    tips.push("Keep them sheltered from wind behind a wall or portico until the van arrives.");
  }
  tips.push("Offer dry cardboard or cloth under them to block ground chill; give warm water if alert.");
  if (weather && weather.minTempC <= 10) {
    tips.push(`Delhi minimum forecast is ${weather.minTempC}°C — keep head and feet covered.`);
  }
  return {
    title: call112 ? "Immediate Medical Precaution" : "While Waiting for the Van",
    tips: tips.slice(0, 3),
    call112,
  };
}

export function buildBilingualBrief(
  vehicle: Vehicle | undefined,
  route: VehicleRoute | undefined,
  hotspotsById: Map<string, Hotspot>,
  sheltersById: Map<string, Shelter>,
  lang: "en" | "hi"
): string {
  if (!vehicle) return lang === "hi" ? "कोई वैन नहीं चुनी गई।" : "No vehicle selected.";
  const stops = route?.stops ?? [];
  if (stops.length === 0) {
    return lang === "hi"
      ? `${vehicle.name}: अभी कोई स्टॉप नहीं है। स्टैंडबाय पर रहें।`
      : `${vehicle.name}: no stops queued right now. Hold on standby.`;
  }
  const first = stops[0];
  const locName =
    first.type === "pickup"
      ? hotspotsById.get(first.hotspotId ?? "")?.name ?? first.hotspotId ?? (lang === "hi" ? "पिकअप स्थान" : "pickup point")
      : sheltersById.get(first.shelterId ?? "")?.name ?? first.shelterId ?? (lang === "hi" ? "रैन बसेरा" : "night shelter");
  if (lang === "hi") {
    const action = first.type === "pickup" ? "पिकअप" : "ड्रॉप-ऑफ़";
    return `${vehicle.name}: कुल ${stops.length} स्टॉप (${route?.totalMinutes ?? 0} मिनट)। अगला ${action}: ${locName}, लगभग ${first.etaMinutes} मिनट में।`;
  }
  return `${vehicle.name}: ${stops.length} ${stops.length === 1 ? "stop" : "stops"} queued (${route?.totalMinutes ?? 0} min total). Next ${first.type} at ${locName} in ${first.etaMinutes} min.`;
}
