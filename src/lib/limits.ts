/**
 * Caps how often the public endpoints may spend the operator's money.
 *
 * With an Upstash / Vercel KV REST store configured the counts are shared by
 * every server instance. Without one they live in memory, so each serverless
 * instance counts on its own and the cap is only approximate.
 */

const PAID_SERVICE_VAR =
  /^(GEMINI_API_KEY|OPENAI_API_KEY|GROQ_API_KEY|(ARC|MORSE)(_TESTNET|_MAINNET)?_PRIVATE_KEY)$/;

const shared = globalThis as {
  __agentsealCounters?: Map<string, { count: number; expiresAt: number }>;
};
const memory = (shared.__agentsealCounters ??= new Map());

function kvConfig(): { url: string; token: string } | null {
  const url =
    process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token =
    process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

async function kvCommand(path: string, body: unknown): Promise<unknown> {
  const kv = kvConfig()!;
  const res = await fetch(`${kv.url}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${kv.token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4_000),
  });
  if (!res.ok) throw new Error(`KV store returned ${res.status}`);
  return res.json();
}

async function increment(key: string, ttlSeconds: number): Promise<number> {
  if (kvConfig()) {
    const [incr] = (await kvCommand("/pipeline", [
      ["INCR", key],
      ["EXPIRE", key, ttlSeconds, "NX"],
    ])) as Array<{ result: number }>;
    return incr.result;
  }
  const now = Date.now();
  const entry = memory.get(key);
  if (!entry || entry.expiresAt <= now) {
    memory.set(key, { count: 1, expiresAt: now + ttlSeconds * 1000 });
    return 1;
  }
  entry.count += 1;
  return entry.count;
}

function readLimit(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  return raw && /^\d+$/.test(raw) ? Number(raw) : fallback;
}

function hasPaidServices(): boolean {
  return Object.entries(process.env).some(
    ([name, value]) => PAID_SERVICE_VAR.test(name) && Boolean(value?.trim())
  );
}

/** The no-wallet demo can be forced into simulation without touching wallet users. */
export function demoMayUseKeys(): boolean {
  return (
    !hasPaidServices() ||
    process.env.DEMO_LIVE_SEALS?.trim().toLowerCase() !== "off"
  );
}

function clientIp(req: Request): string {
  return (
    req.headers.get("x-real-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export async function takeLiveSlot(
  req: Request
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!hasPaidServices()) return { ok: true };

  const hour = new Date().toISOString().slice(0, 13);
  const day = hour.slice(0, 10);
  try {
    const mine = await increment(
      `agentseal:ip:${clientIp(req)}:${hour}`,
      3_600
    );
    if (mine > readLimit("LIVE_SEALS_PER_HOUR_PER_IP", 5)) {
      return { ok: false, reason: "Hourly live seal limit reached." };
    }
    const total = await increment(`agentseal:day:${day}`, 86_400);
    if (total > readLimit("LIVE_SEALS_PER_DAY", 50)) {
      return { ok: false, reason: "Today's live seal budget is used up." };
    }
    return { ok: true };
  } catch (err) {
    console.error("[limits]", err);
    return { ok: false, reason: "Spending limits could not be checked." };
  }
}

/** True the first time a key is claimed, so one prepared seal is finalized once. */
export async function claimOnce(key: string): Promise<boolean> {
  const name = `agentseal:claim:${key}`;
  if (kvConfig()) {
    const { result } = (await kvCommand("", [
      "SET",
      name,
      "1",
      "NX",
      "EX",
      3_600,
    ])) as { result: string | null };
    return result === "OK";
  }
  return (await increment(name, 3_600)) === 1;
}

export async function releaseClaim(key: string): Promise<void> {
  const name = `agentseal:claim:${key}`;
  if (kvConfig()) await kvCommand("", ["DEL", name]);
  else memory.delete(name);
}
