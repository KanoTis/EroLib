import { eq } from "drizzle-orm";
import type { AppConfig } from "../config.js";
import type { AppDatabase } from "../db/client.js";
import { providerAccounts, settings } from "../db/schema.js";
import { ensureProviderSession } from "../providers/ensure-session.js";
import {
  claimLoginBonus,
  fetchLoginBonus,
} from "../providers/otobanana.js";

const INITIAL_DELAY_MS = 30 * 1000;
/** Re-check the switch / recover a missed timer; no API call while waiting. */
const HEARTBEAT_MS = 30 * 60 * 1000;
/** Retry after a failed check; a success waits for the next JST midnight. */
const RETRY_MS = 30 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** Small delay after 00:00 JST so the server-side day has flipped. */
const RESET_GRACE_MS = 10 * 1000;

/**
 * Next 00:00 JST after `jstDate` (YYYY-MM-DD). The bonus API's `date` is the
 * JST day, so this is the next claimable time (the UI counts down to it).
 */
export function nextBonusAt(jstDate: string, now = Date.now()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(jstDate);
  let year: number;
  let month: number;
  let day: number;
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else {
    const jst = new Date(now + JST_OFFSET_MS);
    year = jst.getUTCFullYear();
    month = jst.getUTCMonth() + 1;
    day = jst.getUTCDate();
  }
  return Date.UTC(year, month - 1, day + 1) - JST_OFFSET_MS;
}

export interface DailyBonusJob {
  start(): void;
  stop(): void;
}

/**
 * Otobanana daily login bonus. The API exposes a JST-day `claimed_today`
 * flag and the UI counts down to 00:00 JST, so after a successful check we
 * sleep until the next reset instead of polling every 30 minutes.
 */
export function createDailyBonusJob(
  db: AppDatabase,
  config: AppConfig,
): DailyBonusJob {
  let stopped = false;
  let nextTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let inFlight: Promise<void> | null = null;
  let nextCheckAt = 0;
  let lastError = "";

  /** Toggled from the settings page; absent row means enabled. */
  async function isEnabled(): Promise<boolean> {
    const [row] = await db
      .select()
      .from(settings)
      .where(eq(settings.key, "dailyBonusEnabled"))
      .limit(1);
    return row?.value !== "0";
  }

  /** Last outcome, shown next to the settings switch. Best-effort. */
  async function record(msg: string): Promise<void> {
    const value = `${new Date().toLocaleString("sv-SE")} ${msg}`;
    try {
      await db
        .insert(settings)
        .values({ key: "dailyBonusLog", value })
        .onConflictDoUpdate({ target: settings.key, set: { value } });
    } catch {}
  }

  /** Next reset for the settings countdown; null while retrying/disabled. */
  async function setNextAt(iso: string | null): Promise<void> {
    try {
      if (!iso) {
        await db.delete(settings).where(eq(settings.key, "dailyBonusNextAt"));
        return;
      }
      await db
        .insert(settings)
        .values({ key: "dailyBonusNextAt", value: iso })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value: iso },
        });
    } catch {}
  }

  async function scheduleNext(jstDate: string): Promise<number> {
    // A stale date would otherwise schedule a tight loop.
    const resetAt = nextBonusAt(jstDate);
    const shownAt = resetAt > Date.now() ? resetAt : Date.now() + RETRY_MS;
    await setNextAt(new Date(shownAt).toISOString());
    return shownAt + RESET_GRACE_MS;
  }

  /** Returns the timestamp of the next check. */
  async function tick(): Promise<number> {
    if (!(await isEnabled())) {
      await setNextAt(null);
      return 0;
    }

    const [account] = await db
      .select()
      .from(providerAccounts)
      .where(eq(providerAccounts.provider, "otobanana"))
      .limit(1);
    if (!account) {
      await setNextAt(null);
      return Date.now() + RETRY_MS;
    }

    try {
      const session = await ensureProviderSession(db, config, account);
      const status = await fetchLoginBonus(session);
      if (status.claimedToday) {
        lastError = "";
        await record("今日已领取");
        return await scheduleNext(status.date);
      }
      const result = await claimLoginBonus(session);
      if (!result.claimed) {
        // 409 race (another client claimed first) — not an error.
        lastError = "";
        await record("今日已被其他客户端领取");
        return await scheduleNext(status.date);
      }
      const extra =
        result.weekPoints || result.monthPoints
          ? ` (+week ${result.weekPoints} / month ${result.monthPoints})`
          : "";
      console.log(
        `[daily-bonus] claimed ${result.points}pt${result.jackpot ? " JACKPOT" : ""}${extra}`,
      );
      lastError = "";
      await record(`领取成功 ${result.points}pt${result.jackpot ? " JACKPOT" : ""}${extra}`);
      return await scheduleNext(status.date);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await record(`失败：${message}`);
      await setNextAt(null);
      // Age-locked/bad credentials repeat every tick; log only on change.
      if (message !== lastError) {
        console.warn(`[daily-bonus] ${message}`);
        lastError = message;
      }
      return Date.now() + RETRY_MS;
    }
  }

  function schedule(at: number): void {
    if (nextTimer) clearTimeout(nextTimer);
    nextTimer = null;
    if (stopped || at <= 0) return;
    nextTimer = setTimeout(() => {
      void run();
    }, Math.max(0, at - Date.now()));
  }

  function run(): Promise<void> {
    if (inFlight) return inFlight;
    const runPromise = tick()
      .then((at) => {
        nextCheckAt = at;
        schedule(at);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[daily-bonus] ${message}`);
        nextCheckAt = Date.now() + RETRY_MS;
        schedule(nextCheckAt);
      })
      .finally(() => {
        inFlight = null;
      });
    inFlight = runPromise;
    return runPromise;
  }

  async function heartbeatTick(): Promise<void> {
    if (stopped || inFlight) return;
    if (!(await isEnabled())) {
      if (nextTimer) clearTimeout(nextTimer);
      nextTimer = null;
      nextCheckAt = 0;
      return;
    }
    if (Date.now() >= nextCheckAt) void run();
  }

  return {
    start() {
      if (stopped || heartbeat) return;
      nextCheckAt = Date.now() + INITIAL_DELAY_MS;
      schedule(nextCheckAt);
      heartbeat = setInterval(() => {
        void heartbeatTick();
      }, HEARTBEAT_MS);
    },
    stop() {
      stopped = true;
      if (nextTimer) clearTimeout(nextTimer);
      if (heartbeat) clearInterval(heartbeat);
      nextTimer = null;
      heartbeat = null;
    },
  };
}
