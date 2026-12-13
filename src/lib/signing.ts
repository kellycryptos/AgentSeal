/**
 * Proof of origin. A hash match only shows that a payload equals what a
 * transaction committed to, and anyone can send such a transaction. The server
 * signature is what shows that AgentSeal produced the payload.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isAddress, recoverMessageAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { canonicalJson, type CalldataBinding, sha256Hex } from "./crypto";

const KEY_VARS = [
  "SEAL_SIGNING_KEY",
  "ARC_PRIVATE_KEY",
  "ARC_MAINNET_PRIVATE_KEY",
  "ARC_TESTNET_PRIVATE_KEY",
] as const;

const TICKET_TTL_MS = 30 * 60 * 1000;

// Kept on globalThis so every route bundle in one process shares it.
const shared = globalThis as { __agentsealEphemeralKey?: `0x${string}` };

function configuredKeys(): `0x${string}`[] {
  return KEY_VARS.flatMap((name) => {
    const raw = process.env[name]?.trim();
    if (!raw || !/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) return [];
    return [(raw.startsWith("0x") ? raw : `0x${raw}`) as `0x${string}`];
  });
}

/** Serverless instances only agree on signatures when a key is configured. */
export function canIssueLastingSeals(): boolean {
  return configuredKeys().length > 0 || !process.env.VERCEL;
}

/** Falls back to a per-process key, which is only good enough for local demo mode. */
function signingKey(): `0x${string}` {
  return (
    configuredKeys()[0] ??
    (shared.__agentsealEphemeralKey ??= generatePrivateKey())
  );
}

export function getSealSignerAddress(): string {
  return privateKeyToAccount(signingKey()).address;
}

export function getTrustedSigners(): string[] {
  const own = [signingKey(), ...configuredKeys()].map(
    (key) => privateKeyToAccount(key).address
  );
  const extra = (process.env.SEAL_TRUSTED_SIGNERS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => isAddress(item));
  return [...own, ...extra].map((address) => address.toLowerCase());
}

export function sealMessage(chainId: number, binding: CalldataBinding): string {
  return [
    "AgentSeal seal v2",
    String(chainId),
    binding.sha256.toLowerCase(),
    binding.walrusBlobId,
    binding.morseEntryId,
  ].join("\n");
}

export async function signSeal(
  chainId: number,
  binding: CalldataBinding
): Promise<`0x${string}`> {
  return privateKeyToAccount(signingKey()).signMessage({
    message: sealMessage(chainId, binding),
  });
}

/**
 * Returns the trusted address behind an on-chain seal, or null. Signed (v2)
 * seals are judged by signature. Older unsigned (v1) seals count only when a
 * trusted wallet sent the transaction itself.
 */
export async function findSealSigner(
  chainId: number,
  binding: CalldataBinding,
  sender: string
): Promise<string | null> {
  const trusted = getTrustedSigners();
  if (!binding.signature) {
    return trusted.includes(sender.toLowerCase()) ? sender : null;
  }
  try {
    const signer = await recoverMessageAddress({
      message: sealMessage(chainId, binding),
      signature: binding.signature as `0x${string}`,
    });
    return trusted.includes(signer.toLowerCase()) ? signer : null;
  } catch {
    return null;
  }
}

type TicketFields = { issuedAt: number } & Record<string, unknown>;

function ticketMac(fields: TicketFields): Buffer {
  const secret = sha256Hex(`agentseal-ticket:${signingKey()}`);
  return createHmac("sha256", secret).update(canonicalJson(fields)).digest();
}

/** Binds everything /prepare decided, so /finalize never trusts the browser for it. */
export function issueTicket(fields: TicketFields): string {
  return ticketMac(fields).toString("hex");
}

export function checkTicket(
  fields: TicketFields,
  ticket: string
): boolean {
  const age = Date.now() - fields.issuedAt;
  if (age < 0 || age > TICKET_TTL_MS) return false;
  const expected = ticketMac(fields);
  const given = Buffer.from(ticket, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
