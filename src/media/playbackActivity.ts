const DEFAULT_IDLE_SETTLE_MS = 200;

let playingActive = false;
let scrubbingActive = false;
let busyState = false;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function clearSettleTimer(): void {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
}

export function isPlaybackBusy(): boolean {
  return busyState;
}

export function setPlaybackBusy(
  patch: { playing?: boolean; scrubbing?: boolean },
  settleMs = DEFAULT_IDLE_SETTLE_MS,
): void {
  if (patch.playing !== undefined) playingActive = patch.playing;
  if (patch.scrubbing !== undefined) scrubbingActive = patch.scrubbing;
  const nextBusy = playingActive || scrubbingActive;
  if (nextBusy) {
    clearSettleTimer();
    if (!busyState) {
      busyState = true;
      emit();
    }
    return;
  }
  if (!busyState) return;
  clearSettleTimer();
  if (settleMs <= 0) {
    busyState = false;
    emit();
    return;
  }
  settleTimer = setTimeout(() => {
    settleTimer = null;
    if (!playingActive && !scrubbingActive && busyState) {
      busyState = false;
      emit();
    }
  }, settleMs);
}

export function subscribePlaybackActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetPlaybackActivityForTests(): void {
  clearSettleTimer();
  playingActive = false;
  scrubbingActive = false;
  busyState = false;
}
