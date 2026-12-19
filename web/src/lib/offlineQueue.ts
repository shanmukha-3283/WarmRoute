import { CreatePinInput } from "./schemas";

const QUEUE_KEY = "warmroute_offline_pin_queue_v1";

export interface QueuedPinReport {
  id: string;
  queuedAt: string;
  input: CreatePinInput;
}

export function loadOfflineQueue(): QueuedPinReport[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: QueuedPinReport[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function enqueueOfflinePin(input: CreatePinInput): QueuedPinReport[] {
  const next: QueuedPinReport[] = [
    ...loadOfflineQueue(),
    {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      queuedAt: new Date().toISOString(),
      input,
    },
  ];
  saveOfflineQueue(next);
  return next;
}
