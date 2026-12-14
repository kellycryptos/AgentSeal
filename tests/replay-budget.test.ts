import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { consumeLiveBudget } from "../src/lib/limits";
import { claimFinalizeNonceAndTx } from "../src/lib/signing";

test("parallel finalize requests can claim a prepared seal only once", async () => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  const jti = randomUUID();
  const tx = `0x${randomUUID().replace(/-/g, "").padEnd(64, "0")}`;
  const results = await Promise.all(
    Array.from({ length: 15 }, () =>
      claimFinalizeNonceAndTx(jti, "mainnet", tx)
    )
  );
  assert.equal(results.filter(Boolean).length, 1);
});

test("a visitor over their own cap does not drain the shared budget", async () => {
  const counts = new Map<string, number>();
  const realFetch = globalThis.fetch;
  process.env.UPSTASH_REDIS_REST_URL = "https://kv.invalid";
  process.env.UPSTASH_REDIS_REST_TOKEN = "fake";
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const commands = JSON.parse(String(init?.body)) as string[][];
    return new Response(
      JSON.stringify(
        commands.map(([op, key]) => {
          if (op !== "INCR") return { result: 1 };
          counts.set(key, (counts.get(key) ?? 0) + 1);
          return { result: counts.get(key) };
        })
      )
    );
  }) as typeof fetch;

  const ask = (ip: string) =>
    consumeLiveBudget(
      new Request("http://localhost", { headers: { "x-forwarded-for": ip } }),
      "demo_route",
      true
    );

  try {
    let granted = 0;
    for (let i = 0; i < 40; i++) {
      if ((await ask("203.0.113.5")).allowLive) granted++;
    }
    assert.equal(granted, 5);
    assert.equal((await ask("192.0.2.1")).allowLive, true);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});
