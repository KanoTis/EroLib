import { z } from "zod";
import { DEFAULT_UA } from "./types.js";
import { mapPool } from "../lib/utils.js";

const BASE = "https://otobanana.com";
const API_BASE = `${BASE}/api`;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ApiUser = z
  .object({
    id: z.string(),
    username: z.string().nullish(),
    name: z.string().nullish(),
    avatarUrl: z.string().nullish(),
    gender: z.string().nullish(),
    isLive: z.boolean().nullish(),
  })
  .passthrough();

const UserPage = z
  .object({
    results: z.array(ApiUser).optional(),
    items: z.array(ApiUser).optional(),
    data: z.array(ApiUser).optional(),
    next: z.string().nullish(),
    nextCursor: z.string().nullish(),
    next_cursor: z.string().nullish(),
  })
  .passthrough();

const UserProfile = z
  .object({
    id: z.string(),
    username: z.string().nullish(),
    name: z.string().nullish(),
    avatarUrl: z.string().nullish(),
  })
  .passthrough();

const MeResponse = z
  .object({
    id: z.string(),
    username: z.string().nullish(),
  })
  .passthrough();

const Livestream = z
  .object({
    id: z.string(),
    title: z.string().nullish(),
    thumbnailUrl: z.string().nullish(),
    streamerId: z.string(),
    streamerName: z.string().nullish(),
    streamerAvatarUrl: z.string().nullish(),
    streamerGender: z.string().nullish(),
    category: z.string().nullish(),
    status: z.string().nullish(),
    startedAt: z.string().nullish(),
    viewerCount: z.number().nullish(),
    visibility: z.string().nullish(),
    isLocked: z.boolean().nullish(),
  })
  .passthrough();

const LivestreamPage = z
  .object({
    items: z.array(Livestream).optional(),
    results: z.array(Livestream).optional(),
    next: z.string().nullish(),
    nextCursor: z.string().nullish(),
    next_cursor: z.string().nullish(),
  })
  .passthrough();

export interface ResolvedAuthor {
  authorId: string;
  username: string | null;
  displayName: string | null;
}

export interface UserProfileInfo extends ResolvedAuthor {
  avatarUrl: string | null;
}

export interface OnairRoom {
  roomId: string;
  authorId: string;
  username: string | null;
  displayName: string | null;
  title: string | null;
  postPtrId: string | null;
  streamService: string | null;
  isOpen: boolean;
  isAdult: boolean | null;
  listenerCount: number | null;
  roomOpenAt: string | null;
  roomCloseAt: string | null;
}

export interface FolloweeAuthor {
  authorId: string;
  username: string | null;
  displayName: string | null;
}

export interface FolloweeRecentRow {
  author: FolloweeAuthor;
  sessions: OnairRoom[];
}

function headers(cookie?: string | null): Record<string, string> {
  const out: Record<string, string> = {
    "User-Agent": DEFAULT_UA,
    Accept: "application/json",
    Origin: BASE,
    Referer: `${BASE}/`,
  };
  if (cookie?.trim()) out.Cookie = cookie.trim();
  return out;
}

async function fetchJson(
  url: string,
  cookie?: string | null,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, { headers: headers(cookie) });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/** New API streams are WebRTC; the old `stream_service` string no longer exists. */
function mapStream(raw: z.infer<typeof Livestream>): OnairRoom {
  return {
    roomId: raw.id,
    authorId: raw.streamerId,
    username: null,
    displayName: raw.streamerName?.trim() || null,
    title: raw.title?.trim() || null,
    postPtrId: null,
    streamService: "rtc",
    isOpen: raw.status === "live",
    isAdult: null,
    listenerCount:
      typeof raw.viewerCount === "number" ? raw.viewerCount : null,
    roomOpenAt: raw.startedAt ?? null,
    roomCloseAt: null,
  };
}

export function looksLikeUuid(input: string): boolean {
  return UUID_RE.test(input.trim());
}

export function normalizeUsernameInput(input: string): string {
  return input.trim().replace(/^@+/, "");
}

/** Pure helper for tests: exact username match against `/api/streamers`. */
export function pickExactUsername(
  payload: unknown,
  username: string,
): ResolvedAuthor | null {
  const parsed = UserPage.safeParse(payload);
  if (!parsed.success) return null;
  const target = username.toLowerCase();
  const hits = (parsed.data.results ?? parsed.data.items ?? parsed.data.data ?? [])
    .filter((u) => (u.username ?? "").toLowerCase() === target);
  if (hits.length !== 1) return null;
  const hit = hits[0]!;
  return {
    authorId: hit.id,
    username: hit.username?.trim() || username,
    displayName: hit.name?.trim() || null,
  };
}

/** Pure helper: map partial user search hits. */
export function mapUserSearchHits(payload: unknown): ResolvedAuthor[] {
  const parsed = UserPage.safeParse(payload);
  if (!parsed.success) return [];
  const out: ResolvedAuthor[] = [];
  for (const u of parsed.data.results ?? parsed.data.items ?? parsed.data.data ?? []) {
    const authorId = u.id?.trim();
    if (!authorId) continue;
    out.push({
      authorId,
      username: u.username?.trim() || null,
      displayName: u.name?.trim() || null,
    });
  }
  return out;
}

/** Pure helper for tests: map one livestream item to OnairRoom. */
export function parseOnairPayload(payload: unknown): OnairRoom | null {
  const parsed = Livestream.safeParse(payload);
  if (!parsed.success) return null;
  return mapStream(parsed.data);
}

interface StreamPage {
  rooms: OnairRoom[];
  next: string | null;
}

async function listStreamPage(
  url: string,
  cookie?: string | null,
): Promise<StreamPage> {
  const { status, json } = await fetchJson(url, cookie);
  if (status < 200 || status >= 300) {
    throw new Error(`Otobanana livestreams failed: HTTP ${status}`);
  }
  const parsed = LivestreamPage.safeParse(json);
  if (!parsed.success) {
    throw new Error("Otobanana livestreams invalid payload");
  }
  return {
    rooms: (parsed.data.items ?? parsed.data.results ?? []).map(mapStream),
    next: parsed.data.next ?? parsed.data.nextCursor ?? null,
  };
}

async function listStreams(
  query: URLSearchParams,
  cookie?: string | null,
): Promise<OnairRoom[]> {
  const url = `${API_BASE}/livestreams?${query.toString()}`;
  const page = await listStreamPage(url, cookie);
  return page.rooms;
}

/**
 * Partial author search for subscribe UI.
 * The new API only exposes streamer search (`/api/streamers`).
 */
export async function searchAuthors(
  query: string,
  cookie?: string | null,
  opts?: { limit?: number },
): Promise<ResolvedAuthor[]> {
  const raw = query.trim();
  if (!raw) return [];
  const limit = Math.min(Math.max(opts?.limit ?? 20, 1), 50);
  const byId = new Map<string, ResolvedAuthor>();

  if (looksLikeUuid(raw)) {
    try {
      const profile = await fetchUserProfile(raw, cookie);
      byId.set(profile.authorId, {
        authorId: profile.authorId,
        username: profile.username,
        displayName: profile.displayName,
      });
    } catch {
      // fall through to search
    }
  }

  const searchTerm = looksLikeUuid(raw) ? raw : normalizeUsernameInput(raw);
  if (searchTerm) {
    const url = `${API_BASE}/streamers?keyword=${encodeURIComponent(searchTerm)}`;
    const { status, json } = await fetchJson(url, cookie);
    if (status < 200 || status >= 300) {
      throw new Error(`Otobanana user search failed: HTTP ${status}`);
    }
    for (const hit of mapUserSearchHits(json)) {
      if (!byId.has(hit.authorId)) byId.set(hit.authorId, hit);
    }
  }

  return [...byId.values()].slice(0, limit);
}

/** Fetch otobanana user profile including avatar URL (best-effort). */
export async function fetchUserProfile(
  authorId: string,
  cookie?: string | null,
): Promise<UserProfileInfo> {
  const raw = authorId.trim();
  if (!raw) throw new Error("Author id is required");
  if (!looksLikeUuid(raw)) {
    throw new Error(`Author UUID required for profile lookup: ${raw}`);
  }
  const { status, json } = await fetchJson(
    `${API_BASE}/users/${encodeURIComponent(raw)}`,
    cookie,
  );
  if (status === 404) {
    throw new Error(`Author UUID not found: ${raw}`);
  }
  if (status < 200 || status >= 300) {
    throw new Error(`Otobanana user lookup failed: HTTP ${status}`);
  }
  const parsed = UserProfile.safeParse(json);
  if (!parsed.success) {
    throw new Error("Otobanana user lookup returned invalid payload");
  }
  return {
    authorId: parsed.data.id,
    username: parsed.data.username?.trim() || null,
    displayName: parsed.data.name?.trim() || null,
    avatarUrl: parsed.data.avatarUrl?.trim() || null,
  };
}

export async function resolveAuthorByInput(
  input: string,
  cookie?: string | null,
): Promise<ResolvedAuthor> {
  const raw = input.trim();
  if (!raw) throw new Error("Author input is required");

  if (looksLikeUuid(raw)) {
    const profile = await fetchUserProfile(raw, cookie);
    return {
      authorId: profile.authorId,
      username: profile.username,
      displayName: profile.displayName,
    };
  }

  const username = normalizeUsernameInput(raw);
  if (!username) throw new Error("Username is required");

  const url = `${API_BASE}/streamers?keyword=${encodeURIComponent(username)}`;
  const { status, json } = await fetchJson(url, cookie);
  if (status < 200 || status >= 300) {
    throw new Error(`Otobanana user search failed: HTTP ${status}`);
  }
  const hit = pickExactUsername(json, username);
  if (!hit) {
    throw new Error(`Username not found: ${username}`);
  }
  return hit;
}

export async function getUserOnair(
  authorId: string,
  cookie?: string | null,
): Promise<OnairRoom | null> {
  const id = authorId.trim();
  if (!looksLikeUuid(id)) return null;
  const query = new URLSearchParams({
    streamerId: id,
    status: "live",
    sort: "new",
  });
  const rooms = await listStreams(query, cookie);
  return rooms[0] ?? null;
}

export async function listFolloweeLivestreams(
  cookie: string,
): Promise<OnairRoom[]> {
  const query = new URLSearchParams({
    tier: "following",
    status: "live",
    sort: "new",
  });
  const rooms = await listStreams(query, cookie);
  const byId = new Map(rooms.map((r) => [r.roomId, r]));
  return [...byId.values()];
}

/** Resolve logged-in account UUID from the session cookie. */
export async function resolveSelfAuthorId(
  cookie: string,
  sessionUserId?: string | null,
): Promise<string> {
  if (sessionUserId && looksLikeUuid(sessionUserId)) {
    return sessionUserId;
  }
  const { status, json } = await fetchJson(`${API_BASE}/auth/me`, cookie);
  // 204 = no session cookie / logged out.
  if (status === 204 || status === 401) {
    throw new Error("Otobanana session is not logged in");
  }
  if (status < 200 || status >= 300) {
    throw new Error(`Otobanana auth/me failed: HTTP ${status}`);
  }
  const parsed = MeResponse.safeParse(json);
  if (!parsed.success) {
    throw new Error("Otobanana auth/me returned invalid payload");
  }
  return parsed.data.id;
}

/** Paginate the followee list (cursor-based in the new API). */
export async function listFolloweeAuthors(
  cookie: string,
  selfAuthorId: string,
  opts?: { maxPages?: number },
): Promise<FolloweeAuthor[]> {
  const maxPages = opts?.maxPages ?? 50;
  const out: FolloweeAuthor[] = [];
  const seen = new Set<string>();
  let url: string | null =
    `${API_BASE}/users/${encodeURIComponent(selfAuthorId)}/following?pageSize=100`;

  for (let page = 0; url && page < maxPages; page += 1) {
    const { status, json } = await fetchJson(url, cookie);
    if (status < 200 || status >= 300) {
      throw new Error(`Otobanana followees failed: HTTP ${status}`);
    }
    const parsed = UserPage.safeParse(json);
    if (!parsed.success) {
      throw new Error("Otobanana followees invalid payload");
    }
    const rows = parsed.data.results ?? parsed.data.items ?? parsed.data.data ?? [];
    if (rows.length === 0) break;
    for (const u of rows) {
      if (seen.has(u.id)) continue;
      seen.add(u.id);
      out.push({
        authorId: u.id,
        username: u.username?.trim() || null,
        displayName: u.name?.trim() || null,
      });
    }
    const cursor =
      parsed.data.next ?? parsed.data.nextCursor ?? parsed.data.next_cursor ?? null;
    url = cursor
      ? `${API_BASE}/users/${encodeURIComponent(selfAuthorId)}/following?pageSize=100&cursor=${encodeURIComponent(cursor)}`
      : null;
  }
  return out;
}

export async function listUserRecentLivestreams(
  authorId: string,
  cookie?: string | null,
): Promise<OnairRoom[]> {
  const id = authorId.trim();
  if (!looksLikeUuid(id)) return [];
  const seen = new Map<string, OnairRoom>();
  for (const status of ["live", "ended"] as const) {
    const query = new URLSearchParams({
      streamerId: id,
      status,
      sort: "new",
    });
    const rooms = await listStreams(query, cookie);
    for (const room of rooms) {
      if (!seen.has(room.roomId)) seen.set(room.roomId, room);
    }
    if (status === "live" && seen.size > 0) break;
  }
  return [...seen.values()]
    .sort((a, b) => (b.roomOpenAt ?? "").localeCompare(a.roomOpenAt ?? ""))
    .slice(0, 10);
}

export async function listFolloweeRecentLivestreams(
  cookie: string,
  selfAuthorId: string,
  opts?: {
    maxFolloweePages?: number;
    sessionsPerAuthor?: number;
    concurrency?: number;
  },
): Promise<FolloweeRecentRow[]> {
  const followees = await listFolloweeAuthors(cookie, selfAuthorId, {
    maxPages: opts?.maxFolloweePages ?? 50,
  });
  const sessionsPerAuthor = opts?.sessionsPerAuthor ?? 5;
  const concurrency = opts?.concurrency ?? 4;
  const rows = await mapPool(followees, concurrency, async (author) => {
    try {
      const sessions = await listUserRecentLivestreams(author.authorId, cookie);
      const top = sessions.slice(0, sessionsPerAuthor).map((s) => ({
        ...s,
        username: s.username ?? author.username,
        displayName: s.displayName ?? author.displayName,
        authorId: author.authorId,
      }));
      return {
        author: {
          authorId: author.authorId,
          username: author.username ?? top[0]?.username ?? null,
          displayName: author.displayName ?? top[0]?.displayName ?? null,
        },
        sessions: top,
      };
    } catch {
      return { author, sessions: [] as OnairRoom[] };
    }
  });
  return rows.sort((a, b) => {
    const aOpen = a.sessions.some((s) => s.isOpen) ? 1 : 0;
    const bOpen = b.sessions.some((s) => s.isOpen) ? 1 : 0;
    if (aOpen !== bOpen) return bOpen - aOpen;
    const aT = a.sessions[0]?.roomOpenAt ?? "";
    const bT = b.sessions[0]?.roomOpenAt ?? "";
    return bT.localeCompare(aT);
  });
}
