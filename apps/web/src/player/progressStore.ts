export type PlayerProgress = {
  /** Seconds. Reflects a committed seek immediately, before the element reports it. */
  currentTime: number;
  /** Seconds; 0 while unknown or for unbounded (live) streams. */
  duration: number;
  /** End (seconds) of the buffered range containing currentTime; 0 when none. */
  bufferedEnd: number;
};

export type ProgressStore = {
  get: () => PlayerProgress;
  set: (patch: Partial<PlayerProgress>) => void;
  reset: (currentTime?: number) => void;
  subscribe: (listener: () => void) => () => void;
};

/**
 * Tiny external store for the high-frequency playback position. Read through
 * useSyncExternalStore so only progress consumers re-render on each tick; the
 * provider throttles writes.
 */
export function createProgressStore(): ProgressStore {
  let snapshot: PlayerProgress = { currentTime: 0, duration: 0, bufferedEnd: 0 };
  const listeners = new Set<() => void>();

  const emit = (next: PlayerProgress) => {
    if (
      next.currentTime === snapshot.currentTime &&
      next.duration === snapshot.duration &&
      next.bufferedEnd === snapshot.bufferedEnd
    ) {
      return;
    }
    snapshot = next;
    for (const listener of listeners) listener();
  };

  return {
    get: () => snapshot,
    set: (patch) => emit({ ...snapshot, ...patch }),
    reset: (currentTime = 0) => emit({ currentTime, duration: 0, bufferedEnd: 0 }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function finiteDuration(media: HTMLMediaElement): number {
  const d = media.duration;
  return Number.isFinite(d) && d > 0 ? d : 0;
}

export function readBufferedEnd(media: HTMLMediaElement): number {
  const { buffered, currentTime } = media;
  for (let i = 0; i < buffered.length; i += 1) {
    if (currentTime >= buffered.start(i) - 0.25 && currentTime <= buffered.end(i) + 0.25) {
      return buffered.end(i);
    }
  }
  return 0;
}
