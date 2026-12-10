import { copyFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type {
  DownloadProgress,
  DownloadResult,
  ProviderAuth,
  RemoteWorkRef,
  Session,
  WorkMetadata,
} from "@erolib/shared";
import {
  fetchToFile,
  getSetCookieHeaders,
  mergeCookieHeader,
} from "./download-utils.js";
import type { Provider } from "./types.js";
import { DEFAULT_UA } from "./types.js";

const BASE = "https://otobanana.com";
const API_BASE = `${BASE}/api`;
const MIN_REQUEST_GAP_MS = 1000;
const ACCESS_COOKIE = "access_token";
const REFRESH_COOKIE = "refresh_token";
const ACCESS_TTL_SECONDS = 900;

const ApiUser = z
  .object({
    id: z.string(),
    username: z.string().nullish(),
    name: z.string().nullish(),
    avatarUrl: z.string().nullish(),
  })
  .passthrough();

const VoicePayload = z
  .object({
    id: z.string().optional(),
    durationSeconds: z.number().nullish(),
    playCount: z.number().nullish(),
    audioUrl: z.string().nullish(),
    audioUrlExpiresAt: z.string().nullish(),
    fallbackAudioUrl: z.string().nullish(),
    fallbackAudioUrlExpiresAt: z.string().nullish(),
    peaksUrl: z.string().nullish(),
    thumbnailUrl: z.string().nullish(),
  })
  .passthrough();

const SalePayload = z
  .object({
    price: z.number().nullish(),
    previewSeconds: z.number().nullish(),
    previewChars: z.number().nullish(),
  })
  .passthrough();

const VoicePostPayload = z
  .object({
    id: z.string(),
    title: z.string().nullish(),
    visibility: z.string().nullish(),
    isLocked: z.boolean().nullish(),
    price: z.number().nullish(),
    coverImageUrl: z.string().nullish(),
    authorId: z.string().nullish(),
    authorName: z.string().nullish(),
    authorUsername: z.string().nullish(),
    durationSeconds: z.number().nullish(),
  })
  .passthrough();

const PostPayload = z
  .object({
    id: z.string(),
    authorId: z.string().nullish(),
    author: ApiUser.nullish(),
    postType: z.string().nullish(),
    visibility: z.string().nullish(),
    isLocked: z.boolean().nullish(),
    sale: SalePayload.nullish(),
    status: z.string().nullish(),
    publishedAt: z.string().nullish(),
    createdAt: z.string().nullish(),
    title: z.string().nullish(),
    body: z.string().nullish(),
    voice: VoicePayload.nullish(),
    voicePost: VoicePostPayload.nullish(),
  })
  .passthrough();

const PostPage = z
  .object({
    results: z.array(z.unknown()).optional(),
    items: z.array(z.unknown()).optional(),
    nextCursor: z.string().nullish(),
    next_cursor: z.string().nullish(),
    next: z.string().nullish(),
  })
  .passthrough();

const PurchaseAuthor = z
  .object({
    id: z.string().optional(),
    username: z.string().nullish(),
    name: z.string().nullish(),
  })
  .passthrough();

const PurchaseItem = z
  .object({
    id: z.string(),
    post_id: z.string(),
    post_type: z.string().nullish(),
    title: z.string().nullish(),
    author: PurchaseAuthor.nullish(),
    state: z.string().nullish(),
    available_until: z.string().nullish(),
  })
  .passthrough();

const PurchasePage = z
  .object({
    results: z.array(z.unknown()).optional(),
    next: z.string().nullish(),
  })
  .passthrough();

const MeResponse = z
  .object({
    id: z.string(),
    username: z.string().nullish(),
    name: z.string().nullish(),
    email: z.string().nullish(),
    birthdayRequired: z.boolean().nullish(),
    birthdayRequest: z.string().nullish(),
    lockedUntil: z.string().nullish(),
  })
  .passthrough();

const LoginResponse = z
  .object({
    user: ApiUser.optional(),
    stepUpRequired: z.boolean().optional(),
    stepUpToken: z.string().optional(),
    message: z.string().optional(),
  })
  .passthrough();

type Post = z.infer<typeof PostPayload>;

export class OtobananaApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "OtobananaApiError";
  }
}

function errorCode(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const data = (raw as Record<string, unknown>).data;
  if (data && typeof data === "object") {
    const code = (data as Record<string, unknown>).code;
    if (typeof code === "string") return code;
  }
  return "";
}

function cookieValue(header: string, name: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`, "i").exec(header);
  if (!m?.[1]) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

function noteAccessExpiry(session: Session, setCookies: string[]): void {
  const sc = setCookies.find((c) =>
    new RegExp(`^${ACCESS_COOKIE}=`).test(c),
  );
  if (!sc) return;
  const maxAge = /Max-Age=(\d+)/i.exec(sc)?.[1];
  const seconds = maxAge ? Number.parseInt(maxAge, 10) : ACCESS_TTL_SECONDS;
  session.data.accessTokenExpiresAt = new Date(
    Date.now() + seconds * 1000,
  ).toISOString();
}

async function renameSafe(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest);
  } catch {
    await copyFile(src, dest);
    await rm(src, { force: true });
  }
}

function errorDetail(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const obj = raw as Record<string, unknown>;
  const data = obj.data;
  const message =
    typeof obj.message === "string"
      ? obj.message
      : data && typeof data === "object" && typeof (data as Record<string, unknown>).message === "string"
        ? String((data as Record<string, unknown>).message)
        : "";
  const code =
    data && typeof data === "object" && typeof (data as Record<string, unknown>).code === "string"
      ? String((data as Record<string, unknown>).code)
      : "";
  return [code, message].filter(Boolean).join(": ");
}

function requireCookie(session: Session): string {
  const cookie = session.data.cookieHeader;
  if (typeof cookie !== "string" || !cookie.trim()) {
    throw new Error("Missing Otobanana cookie session");
  }
  return cookie;
}

function rememberCookies(session: Session, res: Response): void {
  const setCookies = getSetCookieHeaders(res);
  const merged = mergeCookieHeader(requireCookieSafe(session), setCookies);
  if (merged) session.data.cookieHeader = merged;
  noteAccessExpiry(session, setCookies);
}

function hasSessionCookie(session: Session): boolean {
  const cookie = requireCookieSafe(session);
  return Boolean(
    cookieValue(cookie, ACCESS_COOKIE) || cookieValue(cookie, REFRESH_COOKIE),
  );
}

function requireCookieSafe(session: Session): string {
  return typeof session.data.cookieHeader === "string"
    ? session.data.cookieHeader
    : "";
}

/** Exchange the refresh cookie for a fresh access cookie (tokens rotate). */
async function refreshSession(session: Session): Promise<void> {
  const cookie = requireCookieSafe(session);
  if (!cookieValue(cookie, REFRESH_COOKIE)) {
    throw new OtobananaApiError(
      401,
      "no_refresh_token",
      "Otobanana session expired (no refresh token); re-save the account",
    );
  }
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": DEFAULT_UA,
      Accept: "application/json",
      Origin: BASE,
      Referer: `${BASE}/`,
      Cookie: cookie,
    },
    body: "{}",
    redirect: "manual",
  });
  const setCookies = getSetCookieHeaders(res);
  const merged = mergeCookieHeader(cookie, setCookies);
  if (merged) session.data.cookieHeader = merged;
  noteAccessExpiry(session, setCookies);
  await res.text().catch(() => "");
  if (!res.ok) {
    throw new OtobananaApiError(
      res.status,
      "refresh_failed",
      `Otobanana session refresh failed: HTTP ${res.status}`,
    );
  }
}

/**
 * Refresh before the 15-minute access cookie expires. With an unknown expiry
 * (cookie pasted from a browser) refresh only when the access cookie is gone.
 */
async function ensureAccess(session: Session): Promise<void> {
  const cookie = requireCookieSafe(session);
  // Anonymous public reads carry no session cookies at all.
  if (!cookieValue(cookie, ACCESS_COOKIE) && !cookieValue(cookie, REFRESH_COOKIE)) {
    return;
  }
  const raw = session.data.accessTokenExpiresAt;
  const expiresAt = typeof raw === "string" ? Date.parse(raw) : Number.NaN;
  if (Number.isFinite(expiresAt)) {
    if (expiresAt - Date.now() > 60_000) return;
    await refreshSession(session);
    return;
  }
  if (!cookieValue(requireCookieSafe(session), ACCESS_COOKIE)) {
    await refreshSession(session);
  }
}

function jsonHeaders(cookie: string): Record<string, string> {
  return {
    "User-Agent": DEFAULT_UA,
    Accept: "application/json",
    Origin: BASE,
    Referer: `${BASE}/`,
    ...(cookie ? { Cookie: cookie } : {}),
  };
}

async function apiFetch(
  session: Session,
  url: string,
  init?: RequestInit,
): Promise<Response> {
  await ensureAccess(session);
  const run = (): Promise<Response> =>
    fetch(url, {
      ...init,
      headers: {
        ...jsonHeaders(requireCookieSafe(session)),
        ...(init?.headers as Record<string, string> | undefined),
      },
      redirect: "follow",
    });
  let res = await run();
  if (res.status === 401) {
    const raw: unknown = await res.clone().json().catch(() => null);
    if (errorCode(raw) === "invalid_access_token") {
      await refreshSession(session);
      res = await run();
    }
  }
  rememberCookies(session, res);
  return res;
}

async function apiGetJson(session: Session, url: string): Promise<unknown> {
  const res = await apiFetch(session, url);
  if (!res.ok) {
    const raw: unknown = await res.json().catch(() => null);
    const code = errorCode(raw);
    if (code === "age_locked") {
      throw new OtobananaApiError(
        res.status,
        code,
        "Otobanana account is age-locked: open otobanana.com, set birthday / confirm adult, then re-test the account",
      );
    }
    throw new OtobananaApiError(
      res.status,
      code,
      `Otobanana API ${res.status}: ${errorDetail(raw) || url}`,
    );
  }
  return res.json();
}

async function fetchMe(
  session: Session,
): Promise<z.infer<typeof MeResponse> | null> {
  if (!requireCookieSafe(session).trim()) return null;
  const res = await apiFetch(session, `${API_BASE}/auth/me`);
  if (res.status === 204) return null;
  if (!res.ok) return null;
  const raw: unknown = await res.json().catch(() => null);
  const parsed = MeResponse.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function postToRef(raw: unknown): RemoteWorkRef | null {
  const parsed = PostPayload.safeParse(raw);
  if (!parsed.success) return null;
  const post = parsed.data;
  if (post.status && post.status !== "published") return null;
  // Only voice posts are downloadable; liked lists can contain messages.
  if (post.postType && post.postType !== "voice") return null;
  return {
    provider: "otobanana",
    workId: post.id,
    authorId: post.authorId ?? post.author?.id ?? post.voicePost?.authorId ?? null,
    title: post.title ?? post.voicePost?.title ?? undefined,
    authorName:
      post.author?.name ??
      post.author?.username ??
      post.voicePost?.authorName ??
      undefined,
  };
}

/**
 * Parse a `/api/posts` or `/api/me/liked-posts` page.
 * DRF `next` is a bare keyset cursor (pass it back as `?cursor=`), not a URL.
 * The recommended feed uses the same field name with its own format.
 */
export function parsePostList(raw: unknown): {
  refs: RemoteWorkRef[];
  nextCursor: string | null;
} {
  const page = PostPage.safeParse(raw);
  if (!page.success) return { refs: [], nextCursor: null };
  const items = page.data.results ?? page.data.items ?? [];
  const refs: RemoteWorkRef[] = [];
  for (const item of items) {
    const ref = postToRef(item);
    if (ref) refs.push(ref);
  }
  return {
    refs,
    nextCursor:
      page.data.next ?? page.data.nextCursor ?? page.data.next_cursor ?? null,
  };
}

/** Add/replace the cursor query param on a list URL. */
export function withCursor(url: string, cursor: string): string {
  const u = new URL(url);
  u.searchParams.set("cursor", cursor);
  return u.toString();
}

function assertAdult(me: { birthdayRequired?: boolean | null; lockedUntil?: string | null }): void {
  if (me.birthdayRequired) {
    throw new Error(
      "Otobanana account is age-locked (birthday not set): open otobanana.com, confirm adult, then re-test the account",
    );
  }
  if (me.lockedUntil && Date.parse(me.lockedUntil) > Date.now()) {
    throw new Error(
      `Otobanana account is age-restricted until ${me.lockedUntil}`,
    );
  }
}

/** Parse a purchase list page (`/api/zeroto/otobanana/me/purchases`). */
export function parsePurchaseList(raw: unknown): {
  refs: RemoteWorkRef[];
  nextCursor: string | null;
} {
  const page = PurchasePage.safeParse(raw);
  if (!page.success) return { refs: [], nextCursor: null };
  const refs: RemoteWorkRef[] = [];
  for (const item of page.data.results ?? []) {
    const parsed = PurchaseItem.safeParse(item);
    if (!parsed.success) continue;
    const row = parsed.data;
    // `gone` = grace window over (deleted/withdrawn, no longer readable).
    if (row.state === "gone") continue;
    if (row.post_type && row.post_type !== "voice") continue;
    refs.push({
      provider: "otobanana",
      workId: row.post_id,
      authorId: row.author?.id ?? null,
      title: row.title ?? undefined,
      authorName: row.author?.name ?? row.author?.username ?? undefined,
    });
  }
  return { refs, nextCursor: page.data.next ?? null };
}

function pickAudioUrl(post: Post): string | null {
  // MP3 fallback first: it is directly downloadable; HLS is fMP4 and needs
  // init-segment support we do not implement here.
  return (
    post.voice?.fallbackAudioUrl?.trim() ||
    (post.voice?.audioUrl?.trim().toLowerCase().endsWith(".m3u8")
      ? null
      : post.voice?.audioUrl?.trim()) ||
    null
  );
}

export function parsePostMetadata(
  raw: unknown,
  workIdFallback: string,
): WorkMetadata {
  const post = PostPayload.parse(raw);
  const workId = post.id || workIdFallback;
  const voice = post.voice;
  const audioUrl = pickAudioUrl(post);
  if (!audioUrl) {
    const price = post.sale?.price ?? post.voicePost?.price ?? null;
    if (post.isLocked || post.visibility === "purchased") {
      throw new Error(
        `Otobanana post ${workId} is locked (paid content${price != null ? `, ${price} pt` : ""})`,
      );
    }
    throw new Error(`Otobanana post ${workId} missing audio URL`);
  }
  const author = post.author;
  return {
    provider: "otobanana",
    workId,
    authorId: post.authorId ?? author?.id ?? post.voicePost?.authorId ?? null,
    authorName:
      author?.name ??
      author?.username ??
      post.voicePost?.authorName ??
      undefined,
    title: post.title ?? post.voicePost?.title ?? workId,
    description: post.body ?? undefined,
    durationSeconds: voice?.durationSeconds ?? post.voicePost?.durationSeconds ?? null,
    audioUrl,
    coverUrl:
      voice?.thumbnailUrl?.trim() ||
      post.voicePost?.coverImageUrl?.trim() ||
      null,
    sourceUrl: `${BASE}/voiceposts/${workId}`,
    createdAt: post.publishedAt ?? post.createdAt ?? null,
    extra: {
      ...(post.visibility ? { visibility: post.visibility } : {}),
      ...(post.sale?.price != null ? { price: post.sale.price } : {}),
      ...(voice?.audioUrl ? { hlsUrl: voice.audioUrl } : {}),
      ...(voice?.peaksUrl ? { peaksUrl: voice.peaksUrl } : {}),
    },
  };
}

const LoginBonusStatusPayload = z
  .object({
    date: z.string(),
    claimed_today: z.boolean(),
    claimed_days: z.array(z.number()).optional(),
    week_points: z.number().optional(),
    month_points: z.number().optional(),
    phone: z
      .object({
        points: z.number().optional(),
        verified: z.boolean().optional(),
        claimed: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const LoginBonusClaimPayload = z
  .object({
    kind: z.string().optional(),
    points: z.number().optional(),
    gacha_points: z.number().optional(),
    jackpot: z.boolean().optional(),
    week_points: z.number().optional(),
    month_points: z.number().optional(),
  })
  .passthrough();

export interface LoginBonusStatus {
  date: string;
  claimedToday: boolean;
  claimedDays: number[];
  weekPoints: number;
  monthPoints: number;
  phonePoints: number;
  phoneVerified: boolean;
}

export type LoginBonusClaim =
  | { claimed: false; alreadyClaimed: true }
  | {
      claimed: true;
      points: number;
      gachaPoints: number;
      jackpot: boolean;
      weekPoints: number;
      monthPoints: number;
    };

/** Daily login bonus status (JST date; `claimedToday` is authoritative). */
export async function fetchLoginBonus(session: Session): Promise<LoginBonusStatus> {
  const raw = await apiGetJson(
    session,
    `${API_BASE}/zeroto/otobanana/login-bonus`,
  );
  const p = LoginBonusStatusPayload.parse(raw);
  return {
    date: p.date,
    claimedToday: p.claimed_today,
    claimedDays: p.claimed_days ?? [],
    weekPoints: p.week_points ?? 0,
    monthPoints: p.month_points ?? 0,
    phonePoints: p.phone?.points ?? 0,
    phoneVerified: p.phone?.verified ?? false,
  };
}

/** Claim today's login bonus. 409 = already claimed (safe no-op). */
export async function claimLoginBonus(session: Session): Promise<LoginBonusClaim> {
  const res = await apiFetch(
    session,
    `${API_BASE}/zeroto/otobanana/login-bonus/claim`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  const raw: unknown = await res.json().catch(() => null);
  if (res.status === 409) {
    return { claimed: false, alreadyClaimed: true };
  }
  if (!res.ok) {
    const code = errorCode(raw);
    if (code === "age_locked") {
      throw new OtobananaApiError(
        res.status,
        code,
        "Otobanana account is age-locked: open otobanana.com, set birthday / confirm adult, then re-test the account",
      );
    }
    throw new OtobananaApiError(
      res.status,
      code,
      `Otobanana login bonus failed: HTTP ${res.status} ${errorDetail(raw)}`.trim(),
    );
  }
  const p = LoginBonusClaimPayload.parse(raw);
  return {
    claimed: true,
    points: p.points ?? p.gacha_points ?? 0,
    gachaPoints: p.gacha_points ?? p.points ?? 0,
    jackpot: p.jackpot ?? false,
    weekPoints: p.week_points ?? 0,
    monthPoints: p.month_points ?? 0,
  };
}

/**
 * Bought posts stay readable through the purchases endpoint even after the
 * author deletes the post or withdraws (grace window from the unlock time).
 * Response: { post: Post, state, available_until, unlocked_at }.
 */
async function fetchPurchasedPost(
  session: Session,
  workId: string,
): Promise<unknown> {
  const raw = await apiGetJson(
    session,
    `${API_BASE}/zeroto/otobanana/me/purchases/${encodeURIComponent(workId)}`,
  );
  if (raw && typeof raw === "object") {
    const post = (raw as Record<string, unknown>).post;
    if (post && typeof post === "object") return post;
  }
  return raw;
}

/** Read userId/username already cached on the session. */
function rememberUser(session: Session, me: { id: string; username?: string | null }): void {
  session.data.userId = me.id;
  if (me.username) session.data.username = me.username;
}

export const otobananaProvider: Provider = {
  id: "otobanana",

  async login(auth: ProviderAuth): Promise<Session> {
    if (auth.mode === "twitter") {
      throw new Error("Otobanana does not support Twitter login");
    }
    if (auth.mode === "cookie") {
      const cookieHeader = auth.cookieHeader?.trim();
      if (!cookieHeader) throw new Error("Cookie header required");
      const session: Session = {
        provider: "otobanana",
        data: { cookieHeader },
      };
      let me = await fetchMe(session);
      if (!me) {
        // Browser may have dropped the 15-min access cookie; refresh cookie
        // alone is enough to mint a new pair.
        try {
          await refreshSession(session);
          me = await fetchMe(session);
        } catch {
          me = null;
        }
      }
      if (!me) {
        throw new Error(
          "Otobanana cookie session invalid (paste browser Cookie header from otobanana.com)",
        );
      }
      assertAdult(me);
      rememberUser(session, me);
      return session;
    }
    const loginId = auth.username?.trim();
    const password = auth.password;
    if (!loginId || !password) {
      throw new Error("Email/username and password required");
    }

    const res = await fetch(`${API_BASE}/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": DEFAULT_UA,
        Accept: "application/json",
        Origin: BASE,
        Referer: `${BASE}/auth/signin`,
      },
      body: JSON.stringify({ loginId, password }),
      redirect: "manual",
    });
    const setCookies = getSetCookieHeaders(res);
    const cookieHeader = mergeCookieHeader(undefined, setCookies);
    const raw: unknown = await res.json().catch(() => null);
    // A 3xx is tolerated only if the Set-Cookie session actually works.
    const redirected = res.status >= 300 && res.status < 400;
    if (!res.ok && !redirected) {
      const detail = errorDetail(raw);
      throw new Error(
        detail
          ? `Otobanana login failed: HTTP ${res.status} — ${detail}`
          : `Otobanana login failed: HTTP ${res.status}`,
      );
    }
    const login = LoginResponse.safeParse(raw);
    if (login.success && login.data.stepUpRequired) {
      throw new Error(
        "Otobanana login requires 2-step verification in the browser; log in there and paste the Cookie instead",
      );
    }
    const session: Session = {
      provider: "otobanana",
      data: { cookieHeader },
    };
    noteAccessExpiry(session, setCookies);
    const me = await fetchMe(session);
    if (!me) {
      throw new Error(
        "Otobanana login succeeded but the session cookie was not accepted",
      );
    }
    assertAdult(me);
    rememberUser(session, me);
    return session;
  },

  async isSessionValid(session: Session): Promise<boolean> {
    if (!requireCookieSafe(session).trim()) return false;
    try {
      let me = await fetchMe(session);
      if (!me) {
        await refreshSession(session);
        me = await fetchMe(session);
      }
      if (!me) return false;
      rememberUser(session, me);
      // Age-locked accounts can still log in; content endpoints will say why.
      return true;
    } catch {
      return false;
    }
  },

  async *listFavorites(session: Session): AsyncIterable<RemoteWorkRef> {
    requireCookie(session);
    const seen = new Set<string>();
    const base = `${API_BASE}/me/liked-posts?pageSize=100`;
    let url: string | null = base;
    for (let guard = 0; url && guard < 200; guard += 1) {
      const raw = await apiGetJson(session, url);
      const page = parsePostList(raw);
      if (page.refs.length === 0) break;
      for (const ref of page.refs) {
        if (seen.has(ref.workId)) continue;
        seen.add(ref.workId);
        yield ref;
      }
      url = page.nextCursor ? withCursor(base, page.nextCursor) : null;
    }
  },

  async *listPurchases(session: Session): AsyncIterable<RemoteWorkRef> {
    requireCookie(session);
    const seen = new Set<string>();
    const base = `${API_BASE}/zeroto/otobanana/me/purchases?pageSize=100`;
    let url: string | null = base;
    for (let guard = 0; url && guard < 200; guard += 1) {
      const raw = await apiGetJson(session, url);
      const page = parsePurchaseList(raw);
      if (page.refs.length === 0) break;
      for (const ref of page.refs) {
        if (seen.has(ref.workId)) continue;
        seen.add(ref.workId);
        yield ref;
      }
      url = page.nextCursor ? withCursor(base, page.nextCursor) : null;
    }
  },

  async *listAuthorWorks(
    session: Session,
    authorId: string,
  ): AsyncIterable<RemoteWorkRef> {
    // Public endpoint: works without a cookie, but uses it when present.
    const author = authorId.trim();
    if (!author) throw new Error("Otobanana authorId required");

    const seen = new Set<string>();
    const base =
      `${API_BASE}/posts?pageSize=100&postType=voice&author=` +
      encodeURIComponent(author);
    let url: string | null = base;
    for (let guard = 0; url && guard < 200; guard += 1) {
      const raw = await apiGetJson(session, url);
      const page = parsePostList(raw);
      if (page.refs.length === 0) break;
      for (const ref of page.refs) {
        if (seen.has(ref.workId)) continue;
        seen.add(ref.workId);
        yield ref.authorId ? ref : { ...ref, authorId: author };
      }
      url = page.nextCursor ? withCursor(base, page.nextCursor) : null;
    }
  },

  async getWork(session: Session, workId: string): Promise<WorkMetadata> {
    const id = encodeURIComponent(workId);
    const sessionCookie = hasSessionCookie(session);
    let raw: unknown;
    try {
      raw = await apiGetJson(session, `${API_BASE}/posts/${id}`);
    } catch (err) {
      // Deleted/withdrawn posts 404; a purchase keeps them readable for 7 days.
      if (
        sessionCookie &&
        err instanceof OtobananaApiError &&
        err.status === 404
      ) {
        try {
          const purchased = await fetchPurchasedPost(session, workId);
          return parsePostMetadata(purchased, workId);
        } catch {
          throw err;
        }
      }
      throw err;
    }
    try {
      return parsePostMetadata(raw, workId);
    } catch (err) {
      if (
        sessionCookie &&
        err instanceof Error &&
        /is locked/.test(err.message)
      ) {
        try {
          const purchased = await fetchPurchasedPost(session, workId);
          return parsePostMetadata(purchased, workId);
        } catch {
          throw err;
        }
      }
      throw err;
    }
  },

  async download(
    session: Session,
    work: WorkMetadata,
    cacheDir: string,
    onProgress?: (p: DownloadProgress) => void,
  ): Promise<DownloadResult> {
    const cookie = requireCookieSafe(session);
    const headers: Record<string, string> = {};
    if (cookie) headers.Cookie = cookie;

    const audioTmp = path.join(cacheDir, "audio.download");
    const audio = await fetchToFile({
      url: work.audioUrl,
      destPath: audioTmp,
      headers,
      onProgress,
    });
    const audioExt = audio.ext === "bin" ? "mp3" : audio.ext;
    const audioFinal = path.join(cacheDir, `audio.${audioExt}`);
    await renameSafe(audio.path, audioFinal);

    let coverPath: string | null = null;
    if (work.coverUrl) {
      try {
        const coverTmp = path.join(cacheDir, "cover.download");
        const cover = await fetchToFile({
          url: work.coverUrl,
          destPath: coverTmp,
          headers,
        });
        const coverExt = cover.ext === "bin" ? "jpg" : cover.ext;
        coverPath = path.join(cacheDir, `cover.${coverExt}`);
        await renameSafe(cover.path, coverPath);
      } catch {
        coverPath = null;
      }
    }

    return {
      audioPath: audioFinal,
      audioExt,
      coverPath,
      checksumSha256: audio.sha256,
      bytes: audio.bytes,
      meta: work,
    };
  },
};

// Keeps a tiny pause between paged list requests; the new API tolerates
// bursts but the site still rate-limits aggressive crawls.
export const OTOBANANA_REQUEST_GAP_MS = MIN_REQUEST_GAP_MS;
