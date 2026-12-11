import type {
  AuthorPublic,
  AuthorSearchHit,
  DownloadJobPublic,
  LiveFolloweeHistoryPublic,
  LiveMediaPublic,
  LiveOnairPublic,
  LiveRecordJobPublic,
  LiveSubscriptionPublic,
  ProviderAccountPublic,
  SettingsPublic,
  SubscriptionImportResult,
  SyncRunPublic,
  WorkPublic,
} from "@erolib/shared";

async function errorMessage(res: Response): Promise<string> {
  let message = res.statusText;
  try {
    const body: unknown = await res.json();
    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
    ) {
      message = body.error;
    }
  } catch {
    // ignore
  }
  return message || `HTTP ${res.status}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(path, { ...init, credentials: "include", headers });
  if (!res.ok) throw new Error(await errorMessage(res));
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const api = {
  authStatus: () =>
    request<{
      authEnabled: boolean;
      authenticated: boolean;
      username: string | null;
    }>("/api/auth/status"),
  login: (username: string, password: string) =>
    request<{ ok: boolean }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () =>
    request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  settings: () => request<SettingsPublic>("/api/settings"),
  updateSettings: (body: {
    syncIntervalHours?: number;
    recentDays?: number;
    dailyBonusEnabled?: boolean;
  }) =>
    request<{ ok: boolean }>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  providers: () => request<ProviderAccountPublic[]>("/api/providers"),
  createProvider: (body: unknown) =>
    request<ProviderAccountPublic>("/api/providers", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchProvider: (id: number, body: unknown) =>
    request<ProviderAccountPublic>(`/api/providers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteProvider: (id: number) =>
    request<{ ok: boolean }>(`/api/providers/${id}`, { method: "DELETE" }),
  testProvider: (id: number) =>
    request<{ ok: boolean; error?: string }>(`/api/providers/${id}/test`, {
      method: "POST",
    }),
  sync: (provider?: string) =>
    request<{ ok: boolean }>("/api/sync", {
      method: "POST",
      body: JSON.stringify(provider ? { provider } : {}),
    }),
  syncRuns: () => request<SyncRunPublic[]>("/api/sync/runs"),
  works: (params?: {
    q?: string;
    status?: string;
    provider?: string;
    authorId?: string;
    sort?: string;
    limit?: number;
    offset?: number;
  }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set("q", params.q);
    if (params?.status) sp.set("status", params.status);
    if (params?.provider) sp.set("provider", params.provider);
    if (params?.authorId) sp.set("authorId", params.authorId);
    if (params?.sort) sp.set("sort", params.sort);
    if (params?.limit != null) sp.set("limit", String(params.limit));
    if (params?.offset != null) sp.set("offset", String(params.offset));
    const qs = sp.toString();
    return request<WorkPublic[]>(`/api/works${qs ? `?${qs}` : ""}`);
  },
  work: (provider: string, workId: string) =>
    request<WorkPublic>(`/api/works/${provider}/${workId}`),
  retryWork: (provider: string, workId: string) =>
    request<{ ok: boolean }>(`/api/works/${provider}/${workId}/retry`, {
      method: "POST",
    }),
  refreshMetadata: (provider: string, workId: string) =>
    request<{ ok: boolean; warning?: string }>(
      `/api/works/${provider}/${workId}/refresh-metadata`,
      { method: "POST" },
    ),
  refreshAllMetadata: (onProgress: (line: { done?: boolean; refreshed?: number; failed?: number; skipped?: number; total?: number; provider?: string; workId?: string; ok?: boolean; error?: string; warning?: string }) => void) =>
    fetch("/api/works/refresh-all-metadata", {
      method: "POST",
      credentials: "include",
    }).then(async (res) => {
      if (!res.ok) throw new Error(await errorMessage(res));
      if (!res.body) throw new Error("Empty response body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try { onProgress(JSON.parse(line)); } catch { /* skip */ }
        }
      }
      if (buf.trim()) {
        try { onProgress(JSON.parse(buf)); } catch { /* skip */ }
      }
    }),
  jobs: () => request<DownloadJobPublic[]>("/api/jobs"),
  liveSubscriptions: () =>
    request<LiveSubscriptionPublic[]>("/api/live/subscriptions"),
  searchAuthors: (provider: string, q: string) =>
    request<AuthorSearchHit[]>(
      `/api/authors/search?provider=${encodeURIComponent(provider)}&q=${encodeURIComponent(q)}`,
    ),
  getAuthor: (provider: string, authorId: string) =>
    request<AuthorPublic>(
      `/api/authors/${encodeURIComponent(provider)}/${encodeURIComponent(authorId)}`,
    ),
  authorAvatarUrl: (provider: string, authorId: string) =>
    `/api/authors/${encodeURIComponent(provider)}/${encodeURIComponent(authorId)}/avatar`,
  addLiveSubscription: (body: {
    input?: string;
    authorId?: string;
    username?: string | null;
    displayName?: string | null;
    provider?: string;
    syncWorks?: boolean;
    enabled?: boolean;
  }) =>
    request<LiveSubscriptionPublic>("/api/live/subscriptions", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  importFolloweeSubscriptions: () =>
    request<SubscriptionImportResult>(
      "/api/live/subscriptions/import-followees",
      { method: "POST" },
    ),
  patchLiveSubscription: (
    id: number,
    body: { enabled?: boolean; syncWorks?: boolean },
  ) =>
    request<LiveSubscriptionPublic>(`/api/live/subscriptions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteLiveSubscription: (id: number) =>
    request<{ ok: boolean }>(`/api/live/subscriptions/${id}`, {
      method: "DELETE",
    }),
  liveFollowees: () => request<LiveOnairPublic[]>("/api/live/followees"),
  liveFolloweeHistory: () =>
    request<LiveFolloweeHistoryPublic>("/api/live/followees/history"),
  syncLiveFolloweeHistory: () =>
    request<{
      ok: boolean;
      syncedAt: string | null;
      lastError: string | null;
      syncing: boolean;
    }>("/api/live/followees/history/sync", { method: "POST" }),
  liveJobs: () => request<LiveRecordJobPublic[]>("/api/live/jobs"),
  deleteLiveJob: (id: number) =>
    request<{ ok: boolean }>(`/api/live/jobs/${id}`, { method: "DELETE" }),
  livePoll: () =>
    request<{ ok: boolean }>("/api/live/poll", { method: "POST" }),
  liveMedia: (params?: {
    q?: string;
    provider?: string;
    authorId?: string;
    sort?: string;
    limit?: number;
    offset?: number;
  }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set("q", params.q);
    if (params?.provider) sp.set("provider", params.provider);
    if (params?.authorId) sp.set("authorId", params.authorId);
    if (params?.sort) sp.set("sort", params.sort);
    if (params?.limit != null) sp.set("limit", String(params.limit));
    if (params?.offset != null) sp.set("offset", String(params.offset));
    const qs = sp.toString();
    return request<LiveMediaPublic[]>(
      `/api/live/media${qs ? `?${qs}` : ""}`,
    );
  },
  deleteLiveMedia: (provider: string, roomId: string) =>
    request<{ ok: boolean }>(
      `/api/live/media/${encodeURIComponent(provider)}/${encodeURIComponent(roomId)}`,
      { method: "DELETE" },
    ),
  liveAudioUrl: (provider: string, roomId: string) =>
    `/api/live/media/${encodeURIComponent(provider)}/${encodeURIComponent(roomId)}/audio`,
  audioUrl: (provider: string, workId: string) =>
    `/api/works/${provider}/${workId}/audio`,
  coverUrl: (provider: string, workId: string) =>
    `/api/works/${provider}/${workId}/cover`,
};
