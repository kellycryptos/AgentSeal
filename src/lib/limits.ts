import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BUDGET_STORE_PATH = join(tmpdir(), "agentseal-budget-v1.json");
const MAX_RATE_KEYS = 10_000;

export type RateLimitBucket = "seal" | "prepare" | "finalize" | "verify";

interface RateWindowConfig {
  limit: number;
  windowMs: number;
}

const DEFAULT_RATE_LIMITS: Record<RateLimitBucket, RateWindowConfig> = {
  seal: { limit: 10, windowMs: 60_000 },
  prepare: { limit: 10, windowMs: 60_000 },
  finalize: { limit: 20, windowMs: 60_000 },
  verify: { limit: 60, windowMs: 60_000 },
};

const memoryRateWindows = new Map<string, number[]>();

interface DailyBudgetState {
  day: string;
  globalCount: number;
  byIp: Record<string, number>;
}

let memoryBudget: DailyBudgetState = {
  day: "",
  globalCount: 0,
  byIp: {},
};
let budgetLoaded = false;

function getUtcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function getUpstashConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

async function upstashIncrWithExpire(
  key: string,
  ttlSeconds: number
): Promise<number | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", key],
        ["EXPIRE", key, ttlSeconds, "NX"],
      ]),
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ result?: number }>;
    const count = data?.[0]?.result;
    return typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 64);
  return "local";
}

function getRateConfig(bucket: RateLimitBucket): RateWindowConfig {
  const base = DEFAULT_RATE_LIMITS[bucket];
  if (bucket === "seal" || bucket === "prepare") {
    return {
      limit: parsePositiveIntEnv("AGENTSEAL_RATE_LIMIT_PER_MIN", base.limit),
      windowMs: base.windowMs,
    };
  }
  return base;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export async function checkRateLimit(
  req: Request,
  bucket: RateLimitBucket
): Promise<RateLimitResult> {
  const ip = getClientIp(req);
  const { limit, windowMs } = getRateConfig(bucket);
  if (limit <= 0) {
    return { allowed: false, limit: 0, remaining: 0, retryAfterSeconds: 60 };
  }

  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const slot = Math.floor(Date.now() / windowMs);
  const redisCount = await upstashIncrWithExpire(
    `agentseal:rl:${bucket}:${ip}:${slot}`,
    windowSeconds + 5
  );
  if (redisCount !== null) {
    const allowed = redisCount <= limit;
    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - redisCount),
      retryAfterSeconds: allowed ? 0 : windowSeconds,
    };
  }

  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (memoryRateWindows.get(key) ?? []).filter(
    (ts) => ts > cutoff
  );

  if (existing.length >= limit) {
    const oldest = existing[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - now) / 1000)
    );
    memoryRateWindows.set(key, existing);
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  if (memoryRateWindows.size >= MAX_RATE_KEYS) {
    const firstKey = memoryRateWindows.keys().next().value;
    if (firstKey) memoryRateWindows.delete(firstKey);
  }
  existing.push(now);
  memoryRateWindows.set(key, existing);

  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - existing.length),
    retryAfterSeconds: 0,
  };
}

function loadBudgetState(today: string): DailyBudgetState {
  if (!budgetLoaded) {
    budgetLoaded = true;
    try {
      if (existsSync(BUDGET_STORE_PATH)) {
        const parsed = JSON.parse(
          readFileSync(BUDGET_STORE_PATH, "utf8")
        ) as Partial<DailyBudgetState>;
        if (parsed.day === today && typeof parsed.globalCount === "number") {
          memoryBudget = {
            day: today,
            globalCount: parsed.globalCount,
            byIp: parsed.byIp ?? {},
          };
        }
      }
    } catch {
      // Ignore tmpdir read errors
    }
  }
  if (memoryBudget.day !== today) {
    memoryBudget = { day: today, globalCount: 0, byIp: {} };
  }
  return memoryBudget;
}

function persistBudgetState(): void {
  try {
    writeFileSync(BUDGET_STORE_PATH, JSON.stringify(memoryBudget), "utf8");
  } catch {
    // Best-effort persistence only
  }
}

export interface LiveAllowanceResult {
  allowLive: boolean;
  reason?: string;
  remainingGlobal: number;
  remainingIp: number;
}

export type LiveSurface = "demo_route" | "wallet_prepare";

export async function consumeLiveBudget(
  req: Request,
  surface: LiveSurface,
  hasLiveServerKeys: boolean
): Promise<LiveAllowanceResult> {
  if (!hasLiveServerKeys) {
    return {
      allowLive: false,
      reason: "Server live keys are not configured; running in Demo Mode.",
      remainingGlobal: 0,
      remainingIp: 0,
    };
  }

  if (
    surface === "demo_route" &&
    process.env.AGENTSEAL_ALLOW_LIVE_DEMO?.trim().toLowerCase() === "false"
  ) {
    return {
      allowLive: false,
      reason:
        "Server-side live demo spending is disabled; executed in Demo Simulation Mode.",
      remainingGlobal: 0,
      remainingIp: 0,
    };
  }

  const globalCap = parsePositiveIntEnv("AGENTSEAL_DAILY_LIVE_SEAL_CAP", 25);
  const perIpCap = parsePositiveIntEnv("AGENTSEAL_PER_IP_DAILY_LIVE_CAP", 5);
  if (globalCap <= 0 || perIpCap <= 0) {
    return {
      allowLive: false,
      reason:
        "Daily live server-funded seal cap reached; switched to Demo Simulation Mode.",
      remainingGlobal: 0,
      remainingIp: 0,
    };
  }

  const ip = getClientIp(req);
  const today = getUtcDayKey();

  const cfg = getUpstashConfig();
  if (cfg) {
    const ipCount = await upstashIncrWithExpire(
      `agentseal:budget:ip:${today}:${ip}`,
      90_000
    );
    // A visitor already over their own cap must not drain the shared budget.
    const globalCount =
      ipCount !== null && ipCount <= perIpCap
        ? await upstashIncrWithExpire(
            `agentseal:budget:global:${today}`,
            90_000
          )
        : 0;
    if (globalCount !== null && ipCount !== null) {
      if (globalCount > globalCap || ipCount > perIpCap) {
        return {
          allowLive: false,
          reason:
            "Daily live server-funded seal cap reached; switched to Demo Simulation Mode.",
          remainingGlobal: Math.max(0, globalCap - globalCount),
          remainingIp: Math.max(0, perIpCap - ipCount),
        };
      }
      return {
        allowLive: true,
        remainingGlobal: Math.max(0, globalCap - globalCount),
        remainingIp: Math.max(0, perIpCap - ipCount),
      };
    }
  }

  const state = loadBudgetState(today);
  const currentIp = state.byIp[ip] ?? 0;
  if (state.globalCount >= globalCap || currentIp >= perIpCap) {
    return {
      allowLive: false,
      reason:
        "Daily live server-funded seal cap reached; switched to Demo Simulation Mode.",
      remainingGlobal: Math.max(0, globalCap - state.globalCount),
      remainingIp: Math.max(0, perIpCap - currentIp),
    };
  }

  state.globalCount += 1;
  state.byIp[ip] = currentIp + 1;
  persistBudgetState();

  return {
    allowLive: true,
    remainingGlobal: Math.max(0, globalCap - state.globalCount),
    remainingIp: Math.max(0, perIpCap - state.byIp[ip]),
  };
}

export function resetLimitsForTests(): void {
  memoryRateWindows.clear();
  memoryBudget = { day: "", globalCount: 0, byIp: {} };
  budgetLoaded = false;
  try {
    if (existsSync(BUDGET_STORE_PATH)) {
      writeFileSync(
        BUDGET_STORE_PATH,
        JSON.stringify({ day: "", globalCount: 0, byIp: {} })
      );
    }
  } catch {
    // Ignore
  }
}
