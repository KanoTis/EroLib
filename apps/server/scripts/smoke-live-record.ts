/**
 * Phase 2 smoke: login → find open realtime room → record ~20s → check ogg.
 *
 * Usage:
 *   OTOBANANA_EMAIL=... OTOBANANA_PASSWORD=... pnpm --filter @erolib/server exec tsx scripts/smoke-live-record.ts
 */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { loadConfig } from "../src/config.js";
import { createDb, migrate } from "../src/db/client.js";
import { liveRecordJobs } from "../src/db/schema.js";
import { createLiveRecorder } from "../src/jobs/live-recorder.js";
import {
  getSetCookieHeaders,
  mergeCookieHeader,
} from "../src/providers/download-utils.js";
import { ensureStorageRoots, liveMediaDir } from "../src/storage/paths.js";

const EMAIL = process.env.OTOBANANA_EMAIL;
const PASSWORD = process.env.OTOBANANA_PASSWORD;
if (!EMAIL || !PASSWORD) {
  throw new Error("Set OTOBANANA_EMAIL and OTOBANANA_PASSWORD");
}

const RECORD_MS = Number(process.env.SMOKE_RECORD_MS ?? "25000");
const API = "https://otobanana.com";

async function signIn(): Promise<string> {
  const res = await fetch(`${API}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Origin: API,
      Referer: `${API}/auth/signin`,
    },
    body: JSON.stringify({ loginId: EMAIL, password: PASSWORD }),
  });
  const raw: unknown = await res.json();
  if (!res.ok) {
    throw new Error(`login failed: ${res.status} ${JSON.stringify(raw)}`);
  }
  const cookie = mergeCookieHeader(undefined, getSetCookieHeaders(res));
  if (!/access_token=/.test(cookie)) throw new Error("no access_token cookie");
  return cookie;
}

async function pickRoom(cookie: string): Promise<{
  roomId: string;
  authorId: string;
  title: string | null;
}> {
  const res = await fetch(
    `${API}/api/livestreams?status=live&sort=viewers&pageSize=1`,
    {
      headers: {
        Cookie: cookie,
        Accept: "application/json",
        Origin: API,
      },
    },
  );
  const body: unknown = await res.json();
  const data =
    body &&
    typeof body === "object" &&
    Array.isArray((body as { results?: unknown }).results)
      ? (body as { results: Record<string, unknown>[] }).results
      : [];
  const live = data.find((r) => typeof r.id === "string");
  if (!live) throw new Error("no live stream");
  const id = String(live.id);
  const detail = await fetch(`${API}/api/livestreams/${id}`, {
    headers: { Cookie: cookie, Accept: "application/json", Origin: API },
  });
  const room = (await detail.json()) as Record<string, unknown>;
  console.log("picked stream", id, "room", room.roomId, "title", live.title);
  return {
    roomId: id,
    authorId: typeof live.streamerId === "string" ? live.streamerId : "",
    title: typeof live.title === "string" ? live.title : null,
  };
}

async function main(): Promise<void> {
  const config = loadConfig();
  await ensureStorageRoots({
    dataDir: config.dataDir,
    mediaDir: config.mediaDir,
    cacheDir: config.cacheDir,
  });
  const { db, client } = createDb(config.dataDir);
  await migrate(client);

  const cookie = await signIn();
  console.log("signed in");
  const room = await pickRoom(cookie);

  const now = new Date()
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, "");
  await db.delete(liveRecordJobs).where(eq(liveRecordJobs.roomId, room.roomId));

  const inserted = await db
    .insert(liveRecordJobs)
    .values({
      provider: "otobanana",
      authorId: room.authorId,
      roomId: room.roomId,
      postPtrId: null,
      streamService: "rtc",
      title: room.title,
      state: "pending_media",
      startedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  const job = inserted[0];
  if (!job) throw new Error("insert job failed");
  console.log("job id", job.id);

  const recorder = createLiveRecorder(db, config);
  await recorder.ensureStarted(job, cookie);
  console.log(`recording for ${RECORD_MS}ms...`);
  await new Promise((r) => setTimeout(r, RECORD_MS));
  await recorder.stop(job.id, "shutdown");
  await recorder.stopAll();

  const [finalJob] = await db
    .select()
    .from(liveRecordJobs)
    .where(eq(liveRecordJobs.id, job.id))
    .limit(1);
  console.log("final state", finalJob?.state, "error", finalJob?.error);
  console.log("mediaRelPath", finalJob?.mediaRelPath);

  const dir = liveMediaDir(
    config.mediaDir,
    "otobanana",
    room.authorId,
    room.roomId,
  );
  try {
    const files = await readdir(dir);
    for (const f of files) {
      const s = await stat(path.join(dir, f));
      console.log("file", f, s.size, "bytes");
    }
  } catch {
    console.log("no output dir", dir);
  }

  client.close();
  if (finalJob?.state === "completed" && finalJob.mediaRelPath) {
    console.log("SMOKE OK");
    process.exit(0);
  }
  try {
    const s = await stat(path.join(dir, "audio.ogg"));
    if (s.size > 0) {
      console.log("SMOKE PARTIAL OK (file written, size=", s.size, ")");
      process.exit(0);
    }
  } catch {
    // fallthrough
  }
  console.error("SMOKE FAIL");
  process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
