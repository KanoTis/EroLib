import { isValidOrder } from "./queueOrder";
import { PLAYBACK_RATES, type PlayableTrack, type RepeatMode } from "./types";

const PREFS_KEY = "erolib.player.prefs";
const SESSION_KEY = "erolib.player.session";

export type PlayerPrefs = {
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  rate: number;
};

export const DEFAULT_PREFS: PlayerPrefs = {
  volume: 1,
  muted: false,
  repeat: "off",
  shuffle: false,
  rate: 1,
};

/** Last queue + position, restored (paused) on reload. */
export type PlayerSession = {
  queue: PlayableTrack[];
  queueIndex: number;
  /** Play order (indices into queue); only meaningful while shuffle is on. */
  order?: number[];
  /** Seconds into queue[queueIndex]. */
  position: number;
};

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded / storage disabled: persistence is best-effort.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function loadPrefs(): PlayerPrefs {
  const raw = readJson(PREFS_KEY);
  if (!isRecord(raw)) return { ...DEFAULT_PREFS };
  const { volume, muted, repeat, shuffle, rate } = raw;
  return {
    volume:
      typeof volume === "number" && Number.isFinite(volume)
        ? Math.max(0, Math.min(1, volume))
        : DEFAULT_PREFS.volume,
    muted: typeof muted === "boolean" ? muted : DEFAULT_PREFS.muted,
    repeat: repeat === "off" || repeat === "all" || repeat === "one" ? repeat : DEFAULT_PREFS.repeat,
    shuffle: typeof shuffle === "boolean" ? shuffle : DEFAULT_PREFS.shuffle,
    rate:
      typeof rate === "number" && (PLAYBACK_RATES as readonly number[]).includes(rate)
        ? rate
        : DEFAULT_PREFS.rate,
  };
}

export function savePrefs(prefs: PlayerPrefs): void {
  writeJson(PREFS_KEY, prefs);
}

function toTrack(value: unknown): PlayableTrack | null {
  if (!isRecord(value)) return null;
  const { id, kind, provider, mediaId, title, subtitle, src, artworkUrl } = value;
  if (
    typeof id !== "string" ||
    (kind !== "vod" && kind !== "live") ||
    typeof provider !== "string" ||
    typeof mediaId !== "string" ||
    typeof title !== "string" ||
    typeof src !== "string" ||
    src === ""
  ) {
    return null;
  }
  const track: PlayableTrack = { id, kind, provider, mediaId, title, src };
  if (typeof subtitle === "string") track.subtitle = subtitle;
  if (typeof artworkUrl === "string" || artworkUrl === null) track.artworkUrl = artworkUrl;
  return track;
}

export function loadSession(): PlayerSession | null {
  const raw = readJson(SESSION_KEY);
  if (!isRecord(raw)) return null;
  const { queue: rawQueue, queueIndex, position, order } = raw;
  if (!Array.isArray(rawQueue) || rawQueue.length === 0) return null;
  const queue: PlayableTrack[] = [];
  for (const item of rawQueue) {
    const t = toTrack(item);
    // One bad entry would shift every index; drop the whole session instead.
    if (!t) return null;
    queue.push(t);
  }
  if (
    typeof queueIndex !== "number" ||
    !Number.isInteger(queueIndex) ||
    queueIndex < 0 ||
    queueIndex >= queue.length
  ) {
    return null;
  }
  return {
    queue,
    queueIndex,
    order: isValidOrder(order, queue.length) ? order : undefined,
    position: typeof position === "number" && Number.isFinite(position) && position > 0 ? position : 0,
  };
}

export function saveSession(session: PlayerSession): void {
  writeJson(SESSION_KEY, session);
}

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}
