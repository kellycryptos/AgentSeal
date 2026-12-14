import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson } from "./crypto";
import type {
  ChainNetwork,
  ExecutionMode,
  PreparedMorseMeta,
  SealPayload,
} from "./types";

const EPHEMERAL_SECRET_PATH = join(tmpdir(), "agentseal-demo-signing-v1.key");
const CONSUMED_REPLAY_PATH = join(tmpdir(), "agentseal-consumed-tokens-v1.json");
const PREPARE_TTL_SECONDS = 15 * 60;
const CONSUMED_TTL_MS = 24 * 60 * 60 * 1000;

let memoryEphemeralSecret: Buffer | null = null;
const memoryConsumedJti = new Map<string, number>();
const memoryConsumedTx = new Map<string, number>();
let consumedLoaded = false;

function getConfiguredKeyMaterial(): string[] {
  const envKeys = [
    process.env.MORSE_PRIVATE_KEY,
    process.env.MORSE_MAINNET_PRIVATE_KEY,
    process.env.MORSE_TESTNET_PRIVATE_KEY,
    process.env.ARC_PRIVATE_KEY,
    process.env.ARC_MAINNET_PRIVATE_KEY,
    process.env.ARC_TESTNET_PRIVATE_KEY,
  ];
  return envKeys.map((v) => v?.trim() ?? "").filter(Boolean);
}

function getOrCreateEphemeralSecret(): Buffer {
  if (memoryEphemeralSecret) return memoryEphemeralSecret;
  try {
    if (existsSync(EPHEMERAL_SECRET_PATH)) {
      const hex = readFileSync(EPHEMERAL_SECRET_PATH, "utf8").trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        memoryEphemeralSecret = Buffer.from(hex, "hex");
        return memoryEphemeralSecret;
      }
    }
    const generated = randomBytes(32);
    writeFileSync(EPHEMERAL_SECRET_PATH, generated.toString("hex"), {
      encoding: "utf8",
      mode: 0o600,
    });
    memoryEphemeralSecret = generated;
    return generated;
  } catch {
    memoryEphemeralSecret = randomBytes(32);
    return memoryEphemeralSecret;
  }
}

function getSigningSecret(): Buffer {
  const explicit = process.env.AGENTSEAL_SIGNING_SECRET?.trim();
  if (explicit) {
    return createHash("sha256")
      .update("agentseal:explicit-secret:v1:")
      .update(explicit)
      .digest();
  }

  const material = getConfiguredKeyMaterial();
  if (material.length > 0) {
    const hash = createHash("sha256").update("agentseal:derived-secret:v1:");
    for (const item of material) {
      hash.update(item).update("\0");
    }
    return hash.digest();
  }

  return getOrCreateEphemeralSecret();
}

function stripSignature(payload: SealPayload): SealPayload {
  const { serverSignature: _ignored, ...restMetadata } = payload.metadata;
  return {
    version: payload.version,
    prompt: payload.prompt,
    answer: payload.answer,
    reasoning: payload.reasoning,
    metadata: restMetadata,
  };
}

/** Signs canonical SealPayload fields (excluding serverSignature) with the server key. */
export function signSealPayload(payload: SealPayload): string {
  const unsigned = stripSignature(payload);
  return createHmac("sha256", getSigningSecret())
    .update("agentseal.payload.v1:")
    .update(canonicalJson(unsigned))
    .digest("hex");
}

/** Returns a SealPayload stamped with metadata.serverSignature. */
export function attachSealPayloadSignature(payload: SealPayload): SealPayload {
  const serverSignature = signSealPayload(payload);
  return {
    ...payload,
    metadata: {
      ...payload.metadata,
      serverSignature,
    },
  };
}

/** Verifies that a SealPayload was generated and signed by this AgentSeal server. */
export function verifySealPayloadSignature(payload: SealPayload): boolean {
  const sig = payload?.metadata?.serverSignature;
  if (typeof sig !== "string" || !/^[0-9a-f]{64}$/i.test(sig)) {
    return false;
  }
  const expected = signSealPayload(payload);
  const actualBuf = Buffer.from(sig.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expected.toLowerCase(), "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export interface PrepareTokenClaims {
  v: 1;
  jti: string;
  iat: number;
  exp: number;
  network: ChainNetwork;
  llmMode: ExecutionMode;
  sha256: string;
  arcTo: string | null;
  arcAmountUsdc: string;
  morse: PreparedMorseMeta;
}

function hmacBase64Url(encodedPayload: string): string {
  return createHmac("sha256", getSigningSecret())
    .update("agentseal.prepare.v1:")
    .update(encodedPayload)
    .digest("base64url");
}

/** Creates a short-lived, server-signed attestation token binding /prepare to /finalize. */
export function createPrepareToken(params: {
  network: ChainNetwork;
  llmMode: ExecutionMode;
  sha256: string;
  arcTo: string | null;
  arcAmountUsdc: string;
  morse: PreparedMorseMeta;
  ttlSeconds?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const claims: PrepareTokenClaims = {
    v: 1,
    jti: randomUUID(),
    iat: now,
    exp: now + (params.ttlSeconds ?? PREPARE_TTL_SECONDS),
    network: params.network,
    llmMode: params.llmMode,
    sha256: params.sha256.toLowerCase(),
    arcTo: params.arcTo,
    arcAmountUsdc: params.arcAmountUsdc,
    morse: params.morse,
  };
  const encoded = Buffer.from(JSON.stringify(claims), "utf8").toString(
    "base64url"
  );
  const sig = hmacBase64Url(encoded);
  return `${encoded}.${sig}`;
}

export type PrepareTokenVerifyResult =
  | { ok: true; claims: PrepareTokenClaims }
  | { ok: false; error: string };

export function verifyPrepareToken(token: string): PrepareTokenVerifyResult {
  if (!token || typeof token !== "string") {
    return { ok: false, error: "Missing prepare attestation token." };
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: "Malformed prepare attestation token." };
  }
  const [encoded, providedSig] = parts;
  const expectedSig = hmacBase64Url(encoded);

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, error: "Invalid prepare attestation signature." };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as Partial<PrepareTokenClaims>;
    const now = Math.floor(Date.now() / 1000);
    if (
      parsed.v !== 1 ||
      typeof parsed.jti !== "string" ||
      !parsed.jti ||
      typeof parsed.exp !== "number" ||
      (parsed.network !== "testnet" && parsed.network !== "mainnet") ||
      (parsed.llmMode !== "live" && parsed.llmMode !== "demo") ||
      typeof parsed.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/i.test(parsed.sha256) ||
      typeof parsed.arcAmountUsdc !== "string" ||
      !parsed.morse ||
      typeof parsed.morse.morseEntryId !== "string" ||
      typeof parsed.morse.walrusBlobId !== "string"
    ) {
      return { ok: false, error: "Invalid prepare attestation claims." };
    }
    if (parsed.exp <= now) {
      return {
        ok: false,
        error: "Prepare attestation token expired. Please re-run and seal.",
      };
    }
    return { ok: true, claims: parsed as PrepareTokenClaims };
  } catch {
    return { ok: false, error: "Corrupted prepare attestation token." };
  }
}

function loadConsumedStore(): void {
  if (consumedLoaded) return;
  consumedLoaded = true;
  try {
    if (!existsSync(CONSUMED_REPLAY_PATH)) return;
    const raw = JSON.parse(readFileSync(CONSUMED_REPLAY_PATH, "utf8")) as {
      jti?: Record<string, number>;
      tx?: Record<string, number>;
    };
    const now = Date.now();
    for (const [k, exp] of Object.entries(raw.jti ?? {})) {
      if (typeof exp === "number" && exp > now) memoryConsumedJti.set(k, exp);
    }
    for (const [k, exp] of Object.entries(raw.tx ?? {})) {
      if (typeof exp === "number" && exp > now) memoryConsumedTx.set(k, exp);
    }
  } catch {
    // Ignore tmpdir read errors
  }
}

function persistConsumedStore(): void {
  try {
    const now = Date.now();
    for (const [k, exp] of memoryConsumedJti) {
      if (exp <= now) memoryConsumedJti.delete(k);
    }
    for (const [k, exp] of memoryConsumedTx) {
      if (exp <= now) memoryConsumedTx.delete(k);
    }
    writeFileSync(
      CONSUMED_REPLAY_PATH,
      JSON.stringify({
        jti: Object.fromEntries(memoryConsumedJti),
        tx: Object.fromEntries(memoryConsumedTx),
      }),
      "utf8"
    );
  } catch {
    // Best-effort persistence only
  }
}

function getUpstashConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

async function upstashSetNx(
  key: string,
  ttlSeconds: number
): Promise<boolean | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(
      `${cfg.url}/set/${encodeURIComponent(key)}/1/EX/${ttlSeconds}/NX`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.token}` },
        signal: AbortSignal.timeout(3_000),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: string | null };
    return json.result === "OK";
  } catch {
    return null;
  }
}

async function upstashExists(key: string): Promise<boolean | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/exists/${encodeURIComponent(key)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: number };
    return (json.result ?? 0) > 0;
  } catch {
    return null;
  }
}

export async function isFinalizeAlreadyConsumed(
  jti: string,
  network: ChainNetwork,
  arcTxHash: string
): Promise<boolean> {
  loadConsumedStore();
  const now = Date.now();
  const txKey = `${network}:${arcTxHash.toLowerCase()}`;

  const jtiExp = memoryConsumedJti.get(jti);
  if (jtiExp && jtiExp > now) return true;
  const txExp = memoryConsumedTx.get(txKey);
  if (txExp && txExp > now) return true;

  const [remoteJti, remoteTx] = await Promise.all([
    upstashExists(`agentseal:used-jti:${jti}`),
    upstashExists(`agentseal:used-tx:${txKey}`),
  ]);
  return Boolean(remoteJti || remoteTx);
}

/** Atomically claims a prepare jti and Arc txHash so finalize cannot be replayed. */
export async function claimFinalizeNonceAndTx(
  jti: string,
  network: ChainNetwork,
  arcTxHash: string
): Promise<boolean> {
  loadConsumedStore();
  const now = Date.now();
  const txKey = `${network}:${arcTxHash.toLowerCase()}`;

  const existingJti = memoryConsumedJti.get(jti);
  const existingTx = memoryConsumedTx.get(txKey);
  if (
    (existingJti && existingJti > now) ||
    (existingTx && existingTx > now)
  ) {
    return false;
  }

  // Reserve before the first await, so parallel requests cannot all pass.
  const exp = now + CONSUMED_TTL_MS;
  memoryConsumedJti.set(jti, exp);
  memoryConsumedTx.set(txKey, exp);

  const [jtiSet, txSet] = await Promise.all([
    upstashSetNx(`agentseal:used-jti:${jti}`, 86_400),
    upstashSetNx(`agentseal:used-tx:${txKey}`, 86_400),
  ]);
  if (jtiSet === false || txSet === false) {
    return false;
  }

  persistConsumedStore();
  return true;
}

export function resetConsumedTokensForTests(): void {
  memoryConsumedJti.clear();
  memoryConsumedTx.clear();
  consumedLoaded = false;
  try {
    if (existsSync(CONSUMED_REPLAY_PATH)) {
      writeFileSync(CONSUMED_REPLAY_PATH, JSON.stringify({ jti: {}, tx: {} }));
    }
  } catch {
    // Ignore
  }
}
