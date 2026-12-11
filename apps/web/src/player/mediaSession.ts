import type { PlayableTrack } from "./types";

export type MediaSessionHandlerMap = Partial<Record<MediaSessionAction, MediaSessionActionHandler>>;

/** Every action this player manages; any not passed to setMediaSessionHandlers is cleared. */
const MANAGED_ACTIONS: readonly MediaSessionAction[] = [
  "play",
  "pause",
  "stop",
  "seekto",
  "seekbackward",
  "seekforward",
  "previoustrack",
  "nexttrack",
];

function supportsMediaSession(): boolean {
  return typeof navigator !== "undefined" && "mediaSession" in navigator;
}

function artistOf(track: PlayableTrack): string {
  return track.subtitle ?? (track.kind === "live" ? "直播录制" : "Erolib");
}

/** Best-effort metadata; retries without artwork if the image entry is rejected. */
export function setMediaSessionMetadata(track: PlayableTrack): void {
  if (!supportsMediaSession()) return;
  const base = { title: track.title, artist: artistOf(track) };
  const artwork: MediaImage[] = [];
  if (track.artworkUrl) {
    artwork.push({ src: track.artworkUrl });
  }
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ ...base, artwork });
  } catch {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ ...base, artwork: [] });
    } catch {
      // ignore
    }
  }
}

/** Installs `handlers` and clears every other managed action. */
export function setMediaSessionHandlers(handlers: MediaSessionHandlerMap): void {
  if (!supportsMediaSession()) return;
  for (const action of MANAGED_ACTIONS) {
    try {
      navigator.mediaSession.setActionHandler(action, handlers[action] ?? null);
    } catch {
      // Action not supported by this browser.
    }
  }
}

export function setMediaSessionPlaybackState(state: MediaSessionPlaybackState): void {
  if (!supportsMediaSession()) return;
  try {
    navigator.mediaSession.playbackState = state;
  } catch {
    // ignore
  }
}

export function setMediaSessionPositionState(duration: number, position: number, playbackRate = 1): void {
  if (!supportsMediaSession()) return;
  if (typeof navigator.mediaSession.setPositionState !== "function") return;
  // Unbounded (live) or unknown duration: nothing meaningful to report.
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: playbackRate > 0 ? playbackRate : 1,
      position: Math.max(0, Math.min(position, duration)),
    });
  } catch {
    // ignore invalid position state
  }
}

export function clearMediaSession(): void {
  if (!supportsMediaSession()) return;
  try {
    navigator.mediaSession.metadata = null;
  } catch {
    // ignore
  }
  setMediaSessionHandlers({});
  setMediaSessionPlaybackState("none");
  try {
    navigator.mediaSession.setPositionState?.();
  } catch {
    // ignore
  }
}
