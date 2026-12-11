import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePlayerKeyboardShortcuts } from "./keyboard";
import {
  clearMediaSession,
  setMediaSessionHandlers,
  setMediaSessionMetadata,
  setMediaSessionPlaybackState,
  setMediaSessionPositionState,
} from "./mediaSession";
import {
  createProgressStore,
  finiteDuration,
  readBufferedEnd,
  type PlayerProgress,
  type ProgressStore,
} from "./progressStore";
import { buildOrder, neighborIndex } from "./queueOrder";
import { clearSession, loadPrefs, loadSession, savePrefs, saveSession } from "./storage";
import {
  RESTART_THRESHOLD_SECONDS,
  SKIP_BACK_SECONDS,
  SKIP_FORWARD_SECONDS,
  type PlayableTrack,
  type PlayerStatus,
  type RepeatMode,
} from "./types";

export type { PlayerProgress } from "./progressStore";

export type PlayerState = {
  track: PlayableTrack | null;
  status: PlayerStatus;
  error: string | null;
  queue: PlayableTrack[];
  queueIndex: number;
  hasNext: boolean;
  hasPrevious: boolean;
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  rate: number;
};

/** Stable for the provider's lifetime, so it is safe in effect deps. */
export type PlayerActions = {
  /** Pass a `queue` to enable next()/previous(); omit for a single-track play (queue = [track]). */
  play: (track: PlayableTrack, queue?: PlayableTrack[]) => void;
  toggle: () => void;
  pause: () => void;
  /** Resume the loaded track; after an error, reloads it at the last position. */
  resume: () => void;
  seek: (time: number) => void;
  seekBy: (deltaSeconds: number) => void;
  next: () => void;
  /** Restarts the current track once it has played > 3 s, otherwise goes back one. */
  previous: () => void;
  /** Jump to an index within the current queue (original, unshuffled order). */
  playAt: (index: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  stop: () => void;
  setRepeat: (mode: RepeatMode) => void;
  setShuffle: (on: boolean) => void;
  setRate: (rate: number) => void;
  /** Reload the current source at the last known position and play. */
  retry: () => void;
};

export type PlayerContextValue = PlayerState & PlayerActions;

const PROGRESS_INTERVAL_MS = 250;
const POSITION_STATE_INTERVAL_MS = 1000;
const SESSION_SAVE_INTERVAL_MS = 5000;
/** Short `waiting` blips (e.g. right after a seek) don't flash the loading state. */
const WAITING_DEBOUNCE_MS = 300;
const HAVE_METADATA = 1;
const HAVE_FUTURE_DATA = 3;

const PlayerActionsContext = createContext<PlayerActions | null>(null);
const PlayerStateContext = createContext<PlayerState | null>(null);
const PlayerTrackContext = createContext<PlayableTrack | null | undefined>(undefined);
const PlayerProgressContext = createContext<ProgressStore | null>(null);

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function errorName(e: unknown): string {
  return e instanceof Error ? e.name : "";
}

function audioErrorMessage(audio: HTMLAudioElement): string {
  const err = audio.error;
  if (!err) return "无法播放";
  switch (err.code) {
    case MediaError.MEDIA_ERR_ABORTED:
      return "播放已中断";
    case MediaError.MEDIA_ERR_NETWORK:
      return "网络错误，无法加载音频";
    case MediaError.MEDIA_ERR_DECODE:
      return "音频解码失败";
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
      return "不支持的音频格式或地址";
    default:
      return "无法播放";
  }
}

type Engine = {
  actions: PlayerActions;
  attach: (audio: HTMLAudioElement) => () => void;
  restoreSession: () => void;
  persistSession: () => void;
};

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [store] = useState(createProgressStore);
  const [initialPrefs] = useState(loadPrefs);

  const [track, setTrack] = useState<PlayableTrack | null>(null);
  const [status, setStatus] = useState<PlayerStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [queue, setQueue] = useState<PlayableTrack[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  const [order, setOrder] = useState<number[]>([]);
  const [volume, setVolumeState] = useState(initialPrefs.volume);
  const [muted, setMutedState] = useState(initialPrefs.muted);
  const [repeat, setRepeatState] = useState<RepeatMode>(initialPrefs.repeat);
  const [shuffle, setShuffleState] = useState(initialPrefs.shuffle);
  const [rate, setRateState] = useState(initialPrefs.rate);

  // Mirrors read by the audio listeners and the stable actions. Each one is
  // written together with its state (the apply* helpers), never during render.
  const trackRef = useRef<PlayableTrack | null>(null);
  const queueRef = useRef<PlayableTrack[]>([]);
  const queueIndexRef = useRef(-1);
  const orderRef = useRef<number[]>([]);
  const repeatRef = useRef<RepeatMode>(initialPrefs.repeat);
  const shuffleRef = useRef(initialPrefs.shuffle);
  /** Seek to apply once metadata is available (restore, retry, early seeks). */
  const pendingSeekRef = useRef<number | null>(null);
  const waitingTimerRef = useRef<number | null>(null);
  const lastPositionStateRef = useRef(0);
  const lastSessionSaveRef = useRef(0);
  const restoredRef = useRef(false);

  const engine = useMemo<Engine>(() => {
    const getAudio = () => audioRef.current;

    const applyTrack = (t: PlayableTrack | null) => {
      trackRef.current = t;
      setTrack(t);
    };
    const applyQueue = (q: PlayableTrack[], index: number, nextOrder: number[]) => {
      queueRef.current = q;
      queueIndexRef.current = index;
      orderRef.current = nextOrder;
      setQueue(q);
      setQueueIndex(index);
      setOrder(nextOrder);
    };
    const applyIndex = (index: number) => {
      queueIndexRef.current = index;
      setQueueIndex(index);
    };
    const applyOrder = (nextOrder: number[]) => {
      orderRef.current = nextOrder;
      setOrder(nextOrder);
    };

    const pushProgress = (a: HTMLAudioElement) => {
      store.set({
        // Until a pending seek lands, the element still reports 0.
        currentTime: pendingSeekRef.current ?? a.currentTime,
        duration: finiteDuration(a),
        bufferedEnd: readBufferedEnd(a),
      });
    };

    const syncPositionState = (a: HTMLAudioElement, force = false) => {
      const now = performance.now();
      if (!force && now - lastPositionStateRef.current < POSITION_STATE_INTERVAL_MS) return;
      lastPositionStateRef.current = now;
      setMediaSessionPositionState(finiteDuration(a), a.currentTime, a.playbackRate);
    };

    const persistSession = (positionOverride?: number) => {
      const t = trackRef.current;
      if (!t) return;
      lastSessionSaveRef.current = performance.now();
      saveSession({
        queue: queueRef.current,
        queueIndex: queueIndexRef.current,
        order: orderRef.current,
        position: t.kind === "vod" ? (positionOverride ?? store.get().currentTime) : 0,
      });
    };

    const clearWaiting = () => {
      if (waitingTimerRef.current != null) {
        window.clearTimeout(waitingTimerRef.current);
        waitingTimerRef.current = null;
      }
    };

    const scheduleLoading = (a: HTMLAudioElement) => {
      if (waitingTimerRef.current != null) return;
      waitingTimerRef.current = window.setTimeout(() => {
        waitingTimerRef.current = null;
        if (trackRef.current && !a.paused && !a.seeking && a.readyState < HAVE_FUTURE_DATA) {
          setStatus("loading");
        }
      }, WAITING_DEBOUNCE_MS);
    };

    const startPlayback = (a: HTMLAudioElement) => {
      setError(null);
      if (a.ended) a.currentTime = 0;
      a.play().catch((e: unknown) => {
        const name = errorName(e);
        // Superseded by pause() or a new src; that path reports its own state.
        if (name === "AbortError") return;
        // Autoplay blocked (e.g. Media Session play before any user gesture).
        if (name === "NotAllowedError") {
          setStatus("paused");
          return;
        }
        // Media errors arrive via the `error` event with a precise message.
        if (a.error) return;
        setStatus("error");
        setError("无法播放");
      });
    };

    const loadTrack = (t: PlayableTrack, startAt: number, autoplay: boolean) => {
      const a = getAudio();
      if (!a) return;
      clearWaiting();
      applyTrack(t);
      setError(null);
      pendingSeekRef.current = startAt > 0 ? startAt : null;
      store.reset(startAt);
      a.src = t.src;
      a.load();
      if (autoplay) {
        setStatus("loading");
        startPlayback(a);
      } else {
        setStatus("paused");
      }
    };

    const retry = () => {
      const t = trackRef.current;
      if (!t) return;
      loadTrack(t, t.kind === "vod" ? store.get().currentTime : 0, true);
    };

    /** Plays `t`, resuming in place if it is already the loaded track. Leaves queue state alone. */
    const startTrack = (t: PlayableTrack) => {
      const a = getAudio();
      if (!a) return;
      if (trackRef.current?.id === t.id && a.getAttribute("src")) {
        if (a.error) retry();
        else if (a.paused) startPlayback(a);
        return;
      }
      loadTrack(t, 0, true);
    };

    const playIndex = (index: number) => {
      const t = queueRef.current[index];
      if (!t) return;
      applyIndex(index);
      startTrack(t);
    };

    const seek = (time: number) => {
      const a = getAudio();
      if (!a || !trackRef.current || !Number.isFinite(time)) return;
      const d = finiteDuration(a);
      const target = d > 0 ? clamp(time, 0, d) : Math.max(0, time);
      if (a.readyState < HAVE_METADATA) {
        pendingSeekRef.current = target;
      } else {
        try {
          a.currentTime = target;
        } catch {
          // Not seekable right now.
        }
      }
      store.set({ currentTime: target });
    };

    const resume = () => {
      const a = getAudio();
      if (!a || !trackRef.current) return;
      if (a.error) retry();
      else startPlayback(a);
    };

    const pause = () => {
      getAudio()?.pause();
    };

    const next = () => {
      const i = neighborIndex(orderRef.current, queueIndexRef.current, 1, repeatRef.current);
      if (i >= 0) playIndex(i);
    };

    const previous = () => {
      if (trackRef.current?.kind === "vod" && store.get().currentTime > RESTART_THRESHOLD_SECONDS) {
        seek(0);
        return;
      }
      const i = neighborIndex(orderRef.current, queueIndexRef.current, -1, repeatRef.current);
      if (i >= 0) playIndex(i);
      else seek(0);
    };

    const setRepeat = (mode: RepeatMode) => {
      repeatRef.current = mode;
      setRepeatState(mode);
    };

    const setShuffle = (on: boolean) => {
      shuffleRef.current = on;
      setShuffleState(on);
      applyOrder(buildOrder(queueRef.current.length, queueIndexRef.current, on));
    };

    const stop = () => {
      const a = getAudio();
      clearWaiting();
      // Clear the track first so the pause/emptied events below are ignored.
      applyTrack(null);
      if (a) {
        a.pause();
        a.removeAttribute("src");
        a.load();
      }
      pendingSeekRef.current = null;
      applyQueue([], -1, []);
      setStatus("idle");
      setError(null);
      store.reset(0);
      clearSession();
      clearMediaSession();
    };

    const handleEnded = (a: HTMLAudioElement) => {
      if (!trackRef.current) return;
      const finish = () => {
        setStatus("paused");
        setMediaSessionPlaybackState("paused");
        // A finished track should start from the top after a reload.
        persistSession(0);
      };
      if (repeatRef.current === "one" || (repeatRef.current === "all" && queueRef.current.length === 1)) {
        a.currentTime = 0;
        startPlayback(a);
        return;
      }
      const i = neighborIndex(orderRef.current, queueIndexRef.current, 1, repeatRef.current);
      if (i >= 0) playIndex(i);
      else finish();
    };

    const actions: PlayerActions = {
      play: (t, q) => {
        let list = q && q.length > 0 ? q : [t];
        let index = list.findIndex((x) => x.id === t.id);
        if (index < 0) {
          list = [t, ...list];
          index = 0;
        }
        applyQueue(list, index, buildOrder(list.length, index, shuffleRef.current));
        startTrack(t);
      },
      toggle: () => {
        const a = getAudio();
        if (!a || !trackRef.current) return;
        if (a.paused) resume();
        else a.pause();
      },
      pause,
      resume,
      seek,
      seekBy: (delta) => seek(store.get().currentTime + delta),
      next,
      previous,
      playAt: (index) => {
        if (index < 0 || index >= queueRef.current.length) return;
        playIndex(index);
      },
      setVolume: (v) => {
        if (!Number.isFinite(v)) return;
        const clamped = clamp(v, 0, 1);
        setVolumeState(clamped);
        if (clamped > 0) setMutedState(false);
      },
      toggleMute: () => {
        const a = getAudio();
        if (!a) return;
        if (a.muted || a.volume === 0) {
          setMutedState(false);
          if (a.volume === 0) setVolumeState(0.5);
        } else {
          setMutedState(true);
        }
      },
      stop,
      setRepeat,
      setShuffle,
      setRate: setRateState,
      retry,
    };

    const attach = (a: HTMLAudioElement) => {
      let lastProgressPush = 0;

      const onTimeUpdate = () => {
        const now = performance.now();
        if (now - lastProgressPush >= PROGRESS_INTERVAL_MS) {
          lastProgressPush = now;
          pushProgress(a);
        }
        if (!a.paused) syncPositionState(a);
        if (now - lastSessionSaveRef.current >= SESSION_SAVE_INTERVAL_MS) persistSession();
      };
      const onBufferChange = () => store.set({ bufferedEnd: readBufferedEnd(a) });
      const onLoadedMetadata = () => {
        const pending = pendingSeekRef.current;
        pendingSeekRef.current = null;
        if (pending != null) {
          const d = finiteDuration(a);
          // Never land exactly on the end, which would fire `ended` immediately.
          const target = d > 0 ? Math.min(pending, Math.max(0, d - 1)) : pending;
          try {
            a.currentTime = target;
          } catch {
            // Not seekable (some live sources): start from the beginning.
          }
        }
        pushProgress(a);
        syncPositionState(a, true);
      };
      const onDurationChange = () => {
        pushProgress(a);
        syncPositionState(a, true);
      };
      const onPlay = () => {
        if (!trackRef.current) return;
        setError(null);
        setStatus(a.readyState >= HAVE_FUTURE_DATA ? "playing" : "loading");
        setMediaSessionPlaybackState("playing");
      };
      const onPlaying = () => {
        clearWaiting();
        if (!trackRef.current) return;
        setStatus("playing");
        setError(null);
        setMediaSessionPlaybackState("playing");
        syncPositionState(a, true);
      };
      const onWaiting = () => {
        // Seeking always buffers; that is not a stall worth showing.
        if (!trackRef.current || a.seeking) return;
        scheduleLoading(a);
      };
      const onSeeking = () => store.set({ currentTime: a.currentTime });
      const onSeeked = () => {
        pushProgress(a);
        syncPositionState(a, true);
        if (!trackRef.current || a.paused) return;
        if (a.readyState >= HAVE_FUTURE_DATA) {
          clearWaiting();
          setStatus("playing");
        } else {
          scheduleLoading(a);
        }
      };
      const onCanPlay = () => {
        if (!trackRef.current || a.paused || a.seeking) return;
        clearWaiting();
        setStatus("playing");
      };
      const onPause = () => {
        clearWaiting();
        if (!trackRef.current || a.ended) return;
        // `pause` can accompany a fatal error; keep the error state visible.
        if (a.error) return;
        setStatus("paused");
        setMediaSessionPlaybackState("paused");
        syncPositionState(a, true);
        persistSession();
      };
      const onRateChange = () => syncPositionState(a, true);
      const onEnded = () => {
        clearWaiting();
        pushProgress(a);
        handleEnded(a);
      };
      const onError = () => {
        clearWaiting();
        if (!trackRef.current || !a.getAttribute("src")) return;
        setStatus("error");
        setError(audioErrorMessage(a));
        setMediaSessionPlaybackState("paused");
      };
      const onPageHide = () => persistSession();
      const onVisibilityChange = () => {
        if (document.visibilityState === "hidden") persistSession();
      };

      const media: Array<[keyof HTMLMediaElementEventMap, () => void]> = [
        ["timeupdate", onTimeUpdate],
        ["progress", onBufferChange],
        ["loadedmetadata", onLoadedMetadata],
        ["durationchange", onDurationChange],
        ["play", onPlay],
        ["playing", onPlaying],
        ["waiting", onWaiting],
        ["seeking", onSeeking],
        ["seeked", onSeeked],
        ["canplay", onCanPlay],
        ["pause", onPause],
        ["ratechange", onRateChange],
        ["ended", onEnded],
        ["error", onError],
      ];
      for (const [type, fn] of media) a.addEventListener(type, fn);
      window.addEventListener("pagehide", onPageHide);
      document.addEventListener("visibilitychange", onVisibilityChange);

      return () => {
        for (const [type, fn] of media) a.removeEventListener(type, fn);
        window.removeEventListener("pagehide", onPageHide);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        clearWaiting();
      };
    };

    const restoreSession = () => {
      const session = loadSession();
      if (!session) return;
      const t = session.queue[session.queueIndex];
      if (!t) return;
      const restoredOrder =
        shuffleRef.current && session.order
          ? session.order
          : buildOrder(session.queue.length, session.queueIndex, shuffleRef.current);
      applyQueue(session.queue, session.queueIndex, restoredOrder);
      // Load paused at the saved position; never autoplay on reload.
      loadTrack(t, t.kind === "vod" ? session.position : 0, false);
    };

    return { actions, attach, restoreSession, persistSession: () => persistSession() };
  }, [store]);

  const { actions } = engine;

  // Wire the audio element once, then restore the last session (paused).
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return undefined;
    const detach = engine.attach(a);
    if (!restoredRef.current) {
      restoredRef.current = true;
      engine.restoreSession();
    }
    return detach;
  }, [engine]);

  useEffect(() => {
    const a = audioRef.current;
    if (a) a.volume = volume;
  }, [volume]);

  useEffect(() => {
    const a = audioRef.current;
    if (a) a.muted = muted;
  }, [muted]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    // load() resets playbackRate to defaultPlaybackRate, so set both.
    a.defaultPlaybackRate = rate;
    a.playbackRate = rate;
  }, [rate]);

  useEffect(() => {
    savePrefs({ volume, muted, repeat, shuffle, rate });
  }, [volume, muted, repeat, shuffle, rate]);

  // Persist the queue whenever it or the current item changes (position is
  // also saved periodically, on pause and on pagehide).
  useEffect(() => {
    if (track) engine.persistSession();
  }, [engine, track, queue, queueIndex, order]);

  const hasTrack = track != null;
  const hasNext = neighborIndex(order, queueIndex, 1, repeat) >= 0;
  const hasPrevious = neighborIndex(order, queueIndex, -1, repeat) >= 0;

  useEffect(() => {
    if (track) setMediaSessionMetadata(track);
  }, [track]);

  useEffect(() => {
    if (!hasTrack) {
      clearMediaSession();
      return;
    }
    setMediaSessionHandlers({
      play: () => actions.resume(),
      pause: () => actions.pause(),
      stop: () => actions.stop(),
      seekto: (details) => {
        if (details.seekTime != null) actions.seek(details.seekTime);
      },
      seekbackward: (details) => actions.seekBy(-(details.seekOffset ?? SKIP_BACK_SECONDS)),
      seekforward: (details) => actions.seekBy(details.seekOffset ?? SKIP_FORWARD_SECONDS),
      ...(hasPrevious ? { previoustrack: () => actions.previous() } : {}),
      ...(hasNext ? { nexttrack: () => actions.next() } : {}),
    });
  }, [actions, hasTrack, hasNext, hasPrevious]);

  useEffect(() => () => clearMediaSession(), []);

  usePlayerKeyboardShortcuts(actions, trackRef);

  const state = useMemo<PlayerState>(
    () => ({
      track,
      status,
      error,
      queue,
      queueIndex,
      hasNext,
      hasPrevious,
      volume,
      muted,
      repeat,
      shuffle,
      rate,
    }),
    [track, status, error, queue, queueIndex, hasNext, hasPrevious, volume, muted, repeat, shuffle, rate],
  );

  return (
    <PlayerActionsContext.Provider value={actions}>
      <PlayerProgressContext.Provider value={store}>
        <PlayerTrackContext.Provider value={track}>
          <PlayerStateContext.Provider value={state}>
            {/* Single hidden audio element for the whole app */}
            <audio ref={audioRef} preload="metadata" style={{ display: "none" }} />
            {children}
          </PlayerStateContext.Provider>
        </PlayerTrackContext.Provider>
      </PlayerProgressContext.Provider>
    </PlayerActionsContext.Provider>
  );
}

function missingProvider(hook: string): Error {
  return new Error(`${hook} must be used within PlayerProvider`);
}

/** Stable actions only; never re-renders because of playback changes. */
export function usePlayerActions(): PlayerActions {
  const ctx = useContext(PlayerActionsContext);
  if (!ctx) throw missingProvider("usePlayerActions");
  return ctx;
}

/** Track/queue/status/prefs; no per-tick progress. */
export function usePlayerState(): PlayerState {
  const ctx = useContext(PlayerStateContext);
  if (!ctx) throw missingProvider("usePlayerState");
  return ctx;
}

/** Only the current track; for shells that just need to know whether to mount the bars. */
export function usePlayerTrack(): PlayableTrack | null {
  const ctx = useContext(PlayerTrackContext);
  if (ctx === undefined) throw missingProvider("usePlayerTrack");
  return ctx;
}

/** State + actions (compatible with the previous API, minus currentTime/duration). */
export function usePlayer(): PlayerContextValue {
  const state = usePlayerState();
  const actions = usePlayerActions();
  return useMemo(() => ({ ...state, ...actions }), [state, actions]);
}

function useProgressStore(hook: string): ProgressStore {
  const store = useContext(PlayerProgressContext);
  if (!store) throw missingProvider(hook);
  return store;
}

/** currentTime / duration / bufferedEnd; re-renders up to ~4x per second while playing. */
export function usePlayerProgress(): PlayerProgress {
  const store = useProgressStore("usePlayerProgress");
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/**
 * Derived progress value; re-renders only when the selected value changes
 * (Object.is). The selector must return a primitive, e.g.
 * `usePlayerProgressSelector((p) => Math.floor(p.currentTime))`.
 */
export function usePlayerProgressSelector<T extends string | number | boolean | null>(
  select: (p: PlayerProgress) => T,
): T {
  const store = useProgressStore("usePlayerProgressSelector");
  const getSnapshot = () => select(store.get());
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
