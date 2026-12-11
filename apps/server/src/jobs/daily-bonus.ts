import { eq } from "drizzle-orm";
import type { AppConfig } from "../config.js";
import type { AppDatabase } from "../db/client.js";
import { providerAccounts, settings } from "../db/schema.js";
import { ensureProviderSession } from "../providers/ensure-session.js";
import {
  claimLoginBonus,
  fetchLoginBonus,
} from "../providers/otobanana.js";

const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const INITIAL_DELAY_MS = 30 * 1000;

export interface DailyBonusJob {
  start(): void;
  stop(): void;
}

/**
 * Otobanana daily login bonus. The API exposes a JST-day `claimed_today`
 * flag, so a periodic status check is safer than scheduling at a fixed hour
 * (server timezone, missed ticks, restarts).
 */
export function createDailyBonusJob(
  db: AppDatabase,
  config: AppConfig,
): DailyBonusJob {
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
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

  async function tick(): Promise<void> {
    if (!(await isEnabled())) return;
    const [account] = await db
      .select()
      .from(providerAccounts)
      .where(eq(providerAccounts.provider, "otobanana"))
      .limit(1);
    if (!account) return;

    try {
      const session = await ensureProviderSession(db, config, account);
      const status = await fetchLoginBonus(session);
      if (status.claimedToday) {
        lastError = "";
        return;
      }
      const result = await claimLoginBonus(session);
      if (!result.claimed) {
        // 409 race (another client claimed first) — not an error.
        lastError = "";
        return;
      }
      const extra =
        result.weekPoints || result.monthPoints
          ? ` (+week ${result.weekPoints} / month ${result.monthPoints})`
          : "";
      console.log(
        `[daily-bonus] claimed ${result.points}pt${result.jackpot ? " JACKPOT" : ""}${extra}`,
      );
      lastError = "";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Age-locked/bad credentials repeat every tick; log only on change.
      if (message !== lastError) {
        console.warn(`[daily-bonus] ${message}`);
        lastError = message;
      }
    }
  }

  function run(): Promise<void> {
    if (inFlight) return inFlight;
    const runPromise = tick().finally(() => {
      inFlight = null;
    });
    inFlight = runPromise;
    return runPromise;
  }

  return {
    start() {
      if (stopped || timer) return;
      initialTimer = setTimeout(() => {
        void run();
      }, INITIAL_DELAY_MS);
      timer = setInterval(() => {
        void run();
      }, CHECK_INTERVAL_MS);
    },
    stop() {
      stopped = true;
      if (initialTimer) clearTimeout(initialTimer);
      if (timer) clearInterval(timer);
      initialTimer = null;
      timer = null;
    },
  };
}
