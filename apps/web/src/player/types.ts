export type PlayableTrack = {
  /** Stable key, e.g. `vod:koekoe:123` / `live:otobanana:room` */
  id: string;
  kind: "vod" | "live";
  provider: string;
  /** workId (vod) or roomId (live) */
  mediaId: string;
  title: string;
  /** Author / room label */
  subtitle?: string;
  /** api.audioUrl | api.liveAudioUrl */
  src: string;
  /** api.coverUrl when cover exists */
  artworkUrl?: string | null;
};

export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "error";

/** off: stop at queue end · all: wrap the queue · one: loop the current track */
export type RepeatMode = "off" | "all" | "one";

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

/** Rewind / fast-forward steps shared by the buttons, keyboard and Media Session. */
export const SKIP_BACK_SECONDS = 5;
export const SKIP_FORWARD_SECONDS = 30;

/** previous() restarts the current track instead once it has played longer than this. */
export const RESTART_THRESHOLD_SECONDS = 3;
