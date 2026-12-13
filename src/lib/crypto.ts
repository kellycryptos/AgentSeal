import { createHash } from "node:crypto";
import type { SealPayload } from "./types";

const CALLDATA_PREFIX = "AGENTSEAL";
const CALLDATA_VERSION = "v1";
const SIGNED_CALLDATA_VERSION = "v2";

/**
 * Produces deterministic canonical JSON by sorting object keys recursively.
 * Ensures seal and verify compute identical SHA-256 digests.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries = keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${entries.join(",")}}`;
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function computePayloadSha256(payload: SealPayload): string {
  return sha256Hex(canonicalJson(payload));
}

export interface CalldataBinding {
  sha256: string;
  walrusBlobId: string;
  morseEntryId: string;
  /** Server signature over the seal. Present in v2 calldata. */
  signature?: string;
}

export function formatCalldataMemo(binding: CalldataBinding): string {
  return [
    CALLDATA_PREFIX,
    binding.signature ? SIGNED_CALLDATA_VERSION : CALLDATA_VERSION,
    binding.sha256.toLowerCase(),
    binding.walrusBlobId,
    binding.morseEntryId,
    ...(binding.signature ? [binding.signature] : []),
  ].join("|");
}

export function encodeCalldataHex(binding: CalldataBinding): `0x${string}` {
  const memo = formatCalldataMemo(binding);
  return `0x${Buffer.from(memo, "utf8").toString("hex")}`;
}

export function decodeCalldataHex(
  hex: string
): { memo: string; binding: CalldataBinding } | null {
  if (!hex || typeof hex !== "string") return null;
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return null;
  }
  const memo = Buffer.from(clean, "hex").toString("utf8");
  const parts = memo.split("|");
  const [prefix, version, sha256, walrusBlobId, morseEntryId, signature] =
    parts;
  const unsigned = version === CALLDATA_VERSION && parts.length === 5;
  const signed =
    version === SIGNED_CALLDATA_VERSION &&
    parts.length === 6 &&
    /^0x[0-9a-f]{130}$/i.test(signature);
  if (
    prefix !== CALLDATA_PREFIX ||
    !(unsigned || signed) ||
    !/^[0-9a-f]{64}$/i.test(sha256) ||
    !walrusBlobId ||
    !morseEntryId
  ) {
    return null;
  }
  return {
    memo,
    binding: {
      sha256: sha256.toLowerCase(),
      walrusBlobId,
      morseEntryId,
      ...(signed ? { signature } : {}),
    },
  };
}
