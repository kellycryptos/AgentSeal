import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getArcChainId, getArcExplorerTxUrl, getArcNetwork } from "./arc";
import {
  canonicalJson,
  computePayloadSha256,
  encodeCalldataHex,
  formatCalldataMemo,
  sha256Hex,
} from "./crypto";
import { getMorseNetwork, getWalrusBlobUrl } from "./morse";
import { PROMPT_PRESETS } from "./presets";
import {
  attachSealPayloadSignature,
  verifySealPayloadSignature,
} from "./signing";
import type {
  ChainNetwork,
  MorseArcLinkPayload,
  SealPayload,
  SealReceipt,
} from "./types";

const STORE_PATH = join(tmpdir(), "agentseal-demo-store-v2.json");

interface StoreData {
  byTx: Record<string, SealReceipt>;
  byMorse: Record<string, string>;
  byBlob: Record<string, string>;
}

function createSampleReceipt(
  arcNetwork: ChainNetwork = getArcNetwork(),
  morseNetwork: ChainNetwork = getMorseNetwork()
): SealReceipt {
  const arcChainId = getArcChainId(arcNetwork);
  const preset = PROMPT_PRESETS[0];
  const payload: SealPayload = attachSealPayloadSignature({
    version: "agentseal.v1",
    prompt: preset.prompt,
    answer: [
      "### Top 3 Critical Risks",
      "",
      "1. **First-Depositor Share Inflation (Donation Attack)** — An attacker deposits `1 wei` of USDC and donates directly to inflate `totalAssets()`, rounding subsequent depositors to `0` shares.",
      "2. **Cross-Contract Reentrancy via External Strategy Adapter** — Unprotected external calls before queue state updates allow stale share-price re-entry.",
      "3. **Withdrawal Queue Stale Exchange Rate Arbitrage** — Queuing redemptions before `reportLoss()` lets MEV actors exit at pre-loss share prices.",
      "",
      "### Mitigations",
      "- Enforce virtual dead shares (`_decimalsOffset()`) and minimum seed deposit.",
      "- Apply `ReentrancyGuard` + Checks-Effects-Interactions across vault & adapter hooks.",
      "- Settle queued redemptions at `min(requestPrice, settlementPrice)`.",
    ].join("\n"),
    reasoning: [
      "1. **Invariant Mapping**: Checked `shares = assets * totalSupply / totalAssets` across async queue epochs.",
      "2. **Adapter Boundary**: Audited external strategy `deposit`, `harvest`, and `withdraw` callbacks.",
      "3. **MEV Timing**: Modeled loss-reporting front-running between `requestRedeem()` and `claim()`.",
    ].join("\n"),
    metadata: {
      model: "agentseal-fixture-v1",
      provider: "demo-fixture",
      timestamp: "2026-12-10T00:00:00.000Z",
      presetId: preset.id,
      promptHash: "8c2f4a9e10b7d3e2f54c9a11d2f83e7a4b6c0192d3e4f5a6b7c8d9e0f1a2b3c4",
    },
  });

  const sha256 = computePayloadSha256(payload);
  const walrusBlobId = `demo_walrus_${sha256.slice(0, 20)}`;
  const morseEntryId = `demo_morse_${sha256.slice(20, 40)}`;
  const binding = { sha256, walrusBlobId, morseEntryId };
  const calldataMemo = formatCalldataMemo(binding);
  const hashSeed =
    arcNetwork === "mainnet"
      ? `arc-demo:mainnet:${calldataMemo}`
      : `arc-demo:${calldataMemo}`;
  const arcTxHash = `0x${sha256Hex(hashSeed)}`;
  const arcExplorerUrl = getArcExplorerTxUrl(arcTxHash, arcNetwork);

  const arcLinkPayload: MorseArcLinkPayload = {
    version: "agentseal.arc-link.v1",
    sha256,
    walrusBlobId,
    morseEntryId,
    arcTxHash,
    arcChainId,
    arcNetwork,
    arcExplorerUrl,
    linkedAt: "2026-12-10T00:00:00.000Z",
  };
  const morseRevision2BlobId = `demo_walrus_rev2_${sha256Hex(canonicalJson(arcLinkPayload)).slice(0, 16)}`;

  return {
    mode: "demo",
    llmMode: "demo",
    morseMode: "demo",
    arcMode: "demo",
    arcNetwork,
    morseNetwork,
    sha256,
    morseEntryId,
    walrusBlobId,
    walrusUrl: getWalrusBlobUrl(walrusBlobId, morseNetwork),
    arcTxHash,
    arcExplorerUrl,
    arcChainId,
    calldataHex: encodeCalldataHex(binding),
    calldataMemo,
    morseRevision2Id: 1,
    morseRevision2BlobId,
    morseRevision2Url: getWalrusBlobUrl(morseRevision2BlobId, morseNetwork),
    arcLinkPayload,
    payload,
  };
}

const memoryStore: StoreData = {
  byTx: {},
  byMorse: {},
  byBlob: {},
};

let initialized = false;

function loadStore(): StoreData {
  if (!initialized) {
    initialized = true;
    try {
      if (existsSync(STORE_PATH)) {
        const parsed = JSON.parse(readFileSync(STORE_PATH, "utf8")) as StoreData;
        if (parsed && parsed.byTx && parsed.byMorse && parsed.byBlob) {
          Object.assign(memoryStore.byTx, parsed.byTx);
          Object.assign(memoryStore.byMorse, parsed.byMorse);
          Object.assign(memoryStore.byBlob, parsed.byBlob);
        }
      }
    } catch {
      // Ignore temp read failures in restricted sandboxes
    }

    const defaultArc = getArcNetwork();
    const defaultMorse = getMorseNetwork();
    const alternateArc: ChainNetwork =
      defaultArc === "mainnet" ? "testnet" : "mainnet";
    saveReceiptToStore(createSampleReceipt(alternateArc, alternateArc));
    saveReceiptToStore(createSampleReceipt(defaultArc, defaultMorse));
  }
  return memoryStore;
}

function persistStore(): void {
  try {
    writeFileSync(STORE_PATH, JSON.stringify(memoryStore), "utf8");
  } catch {
    // Best-effort persistence only
  }
}

export function saveReceiptToStore(receipt: SealReceipt): void {
  loadStore();
  const txKey = receipt.arcTxHash.toLowerCase();
  memoryStore.byTx[txKey] = receipt;
  memoryStore.byMorse[receipt.morseEntryId] = txKey;
  memoryStore.byBlob[receipt.walrusBlobId] = txKey;
  persistStore();
}

export function findReceiptInStore(query: string): SealReceipt | null {
  const store = loadStore();
  const q = query.trim();
  if (!q) return null;

  const txHit = store.byTx[q.toLowerCase()];
  if (txHit) return txHit;

  const txFromMorse = store.byMorse[q];
  if (txFromMorse && store.byTx[txFromMorse]) {
    return store.byTx[txFromMorse];
  }

  const txFromBlob = store.byBlob[q];
  if (txFromBlob && store.byTx[txFromBlob]) {
    return store.byTx[txFromBlob];
  }

  return null;
}

export function getSampleReceipt(
  arcNetwork: ChainNetwork = getArcNetwork(),
  morseNetwork: ChainNetwork = arcNetwork
): SealReceipt {
  loadStore();
  const sample = createSampleReceipt(arcNetwork, morseNetwork);
  const existing = memoryStore.byTx[sample.arcTxHash.toLowerCase()];
  if (existing && verifySealPayloadSignature(existing.payload)) {
    return existing;
  }
  saveReceiptToStore(sample);
  return sample;
}
