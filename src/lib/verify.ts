import { isHash } from "viem";
import {
  fetchOnChainArcBinding,
  getArcChainId,
  getArcExplorerTxUrl,
  getArcNetwork,
  getSimulatedArcTxHash,
  type OnChainArcLookup,
} from "./arc";
import { computePayloadSha256, decodeCalldataHex } from "./crypto";
import { findReceiptInStore } from "./demo-store";
import {
  fetchMorseArcBackLink,
  fetchPayloadFromWalrus,
  getMorseNetwork,
  getWalrusBlobUrl,
  verifyMorseArcBackLink,
} from "./morse";
import { findSealSigner } from "./signing";
import type {
  ChainNetwork,
  SealPayload,
  SealReceipt,
  VerifyResult,
} from "./types";

/**
 * A simulated seal lives only in the server instance that made it. The browser
 * can hand it back so another instance can still run the tamper check.
 */
export type SimulatedSnapshot = Pick<
  SealReceipt,
  | "arcTxHash"
  | "arcNetwork"
  | "calldataHex"
  | "morseRevision2BlobId"
  | "payload"
>;

const TAMPER_REASON =
  "Payload modified: recomputed SHA-256 differs from the sealed digest.";

function applyTamperOverride(
  payload: SealPayload,
  tamperedAnswer?: string
): SealPayload {
  if (tamperedAnswer === undefined) return payload;
  return {
    ...payload,
    answer: tamperedAnswer,
  };
}

function emptyResult(
  overrides: Partial<VerifyResult> &
    Pick<VerifyResult, "status" | "arcNetwork">
): VerifyResult {
  return {
    verified: overrides.status === "verified",
    mode: "demo",
    simulated: false,
    signerVerified: false,
    payloadSource: "none",
    arcTxHash: "",
    arcExplorerUrl: "",
    morseEntryId: "",
    walrusBlobId: "",
    walrusUrl: "",
    bidirectionalLock: false,
    onChainSha256: "",
    recomputedSha256: "",
    hashMatches: false,
    blobMatches: false,
    calldataMemo: "",
    ...overrides,
  };
}

/** Checks a seal that never reached a chain. It proves nothing about origin. */
function verifySimulated(
  receipt: SimulatedSnapshot & {
    arcExplorerUrl?: string;
    morseRevision2Url?: string;
    morseMode?: SealReceipt["morseMode"];
  },
  payloadSource: VerifyResult["payloadSource"],
  tamperedAnswer?: string
): VerifyResult {
  const decoded = decodeCalldataHex(receipt.calldataHex);
  const payload = applyTamperOverride(receipt.payload, tamperedAnswer);
  const recomputedSha256 = computePayloadSha256(payload);
  const hashMatches = decoded?.binding.sha256 === recomputedSha256;
  const rev2 = receipt.morseRevision2BlobId;
  const morseSimulated = (receipt.morseMode ?? "demo") === "demo";

  return emptyResult({
    status: hashMatches ? "verified" : "tampered",
    simulated: true,
    payloadSource,
    arcNetwork: receipt.arcNetwork,
    arcTxHash: receipt.arcTxHash,
    arcExplorerUrl: receipt.arcExplorerUrl ?? "",
    morseEntryId: decoded?.binding.morseEntryId ?? "",
    walrusBlobId: decoded?.binding.walrusBlobId ?? "",
    morseRevision2BlobId: rev2,
    morseRevision2Url: receipt.morseRevision2Url,
    // A real Walrus entry with a failed back-link is not locked both ways.
    bidirectionalLock: Boolean(rev2) && morseSimulated,
    onChainSha256: decoded?.binding.sha256 ?? "",
    recomputedSha256,
    hashMatches,
    blobMatches: Boolean(decoded),
    calldataMemo: decoded?.memo ?? "",
    payload,
    ...(hashMatches
      ? {}
      : { reason: decoded ? TAMPER_REASON : "Calldata could not be decoded." }),
  });
}

/** True only for seals that could not possibly refer to anything real. */
function isPurelySimulated(snapshot: SimulatedSnapshot): boolean {
  const decoded = decodeCalldataHex(snapshot.calldataHex);
  return Boolean(
    decoded &&
      decoded.binding.walrusBlobId.startsWith("demo_walrus_") &&
      decoded.binding.morseEntryId.startsWith("demo_morse_") &&
      getSimulatedArcTxHash(decoded.memo, snapshot.arcNetwork) ===
        snapshot.arcTxHash
  );
}

async function verifyOnChain(params: {
  onChain: OnChainArcLookup;
  stored: SealReceipt | null;
  entryQuery: string | null;
  backLinked: boolean;
  morseNetworkHint?: ChainNetwork;
  tamperedAnswer?: string;
}): Promise<VerifyResult> {
  const { onChain, entryQuery, tamperedAnswer } = params;
  const { binding, memo, arcTxHash, network } = onChain;
  const cached =
    findReceiptInStore(arcTxHash) ??
    findReceiptInStore(binding.walrusBlobId) ??
    params.stored;
  const morseNetwork =
    cached?.morseNetwork ?? params.morseNetworkHint ?? network;

  const [signer, livePayload] = await Promise.all([
    findSealSigner(getArcChainId(network), binding, onChain.from),
    fetchPayloadFromWalrus(binding.walrusBlobId, morseNetwork),
  ]);
  const basePayload = livePayload ?? cached?.payload;
  const payload = basePayload
    ? applyTamperOverride(basePayload, tamperedAnswer)
    : undefined;
  const recomputedSha256 = payload ? computePayloadSha256(payload) : "";
  const hashMatches = recomputedSha256 === binding.sha256.toLowerCase();
  const sameEntry = !entryQuery || binding.morseEntryId === entryQuery;

  let status: VerifyResult["status"] = "verified";
  let reason: string | undefined;
  if (payload && !hashMatches) {
    status = "tampered";
    reason =
      tamperedAnswer !== undefined
        ? TAMPER_REASON
        : "Recomputed SHA-256 does not match Arc calldata.";
  } else if (!livePayload) {
    status = "unverified";
    reason = binding.walrusBlobId.startsWith("demo_walrus_")
      ? "The payload was never stored on Walrus."
      : "The Walrus blob could not be fetched, so storage was not checked.";
  } else if (!signer) {
    status = "unverified";
    reason =
      "The hash matches, but no trusted AgentSeal key issued this seal.";
  } else if (!sameEntry) {
    status = "unverified";
    reason =
      "This entry's back-link points to a seal made for a different entry.";
  }

  const cachedBackLink =
    cached?.arcTxHash === arcTxHash &&
    !cached.morseRevision2BlobId.startsWith("demo_");
  const bidirectionalLock =
    sameEntry &&
    (params.backLinked ||
      cachedBackLink ||
      (await verifyMorseArcBackLink(
        binding.morseEntryId,
        arcTxHash,
        morseNetwork
      )));

  return emptyResult({
    status,
    mode: "live",
    signerVerified: Boolean(signer),
    ...(signer ? { signer } : {}),
    payloadSource: livePayload
      ? "walrus"
      : basePayload
        ? "server-cache"
        : "none",
    arcNetwork: network,
    arcTxHash,
    arcExplorerUrl: getArcExplorerTxUrl(arcTxHash, network),
    morseEntryId: binding.morseEntryId,
    walrusBlobId: binding.walrusBlobId,
    walrusUrl: getWalrusBlobUrl(binding.walrusBlobId, morseNetwork),
    morseRevision2BlobId: cached?.morseRevision2BlobId,
    morseRevision2Url: cached?.morseRevision2Url,
    bidirectionalLock,
    onChainSha256: binding.sha256,
    recomputedSha256,
    hashMatches,
    blobMatches: Boolean(livePayload),
    calldataMemo: memo,
    payload,
    ...(reason ? { reason } : {}),
  });
}

export async function verifySealReference(
  query: string,
  tamperedAnswer?: string,
  network?: ChainNetwork,
  snapshot?: SimulatedSnapshot
): Promise<VerifyResult> {
  const trimmed = query.trim();
  const arcNetwork = network ?? getArcNetwork();
  const morseNetwork = network ?? getMorseNetwork();
  const stored = findReceiptInStore(trimmed);

  if (stored?.arcMode === "demo") {
    return verifySimulated(stored, "server-cache", tamperedAnswer);
  }
  if (
    !stored &&
    snapshot?.arcTxHash === trimmed &&
    isPurelySimulated(snapshot)
  ) {
    return verifySimulated(snapshot, "browser-copy", tamperedAnswer);
  }

  let txHash = isHash(trimmed) ? trimmed : (stored?.arcTxHash ?? null);
  let entryQuery: string | null = null;
  let backLinked = false;
  let linkArcNetwork: ChainNetwork | undefined;
  let linkMorseNetwork: ChainNetwork | undefined;

  // A Morse entryId resolves to its Arc transaction through Revision #2.
  if (
    !isHash(trimmed) &&
    !trimmed.startsWith("demo_morse_") &&
    trimmed.split(":").length === 3
  ) {
    entryQuery = trimmed;
    const other: ChainNetwork =
      morseNetwork === "mainnet" ? "testnet" : "mainnet";
    for (const candidate of [morseNetwork, other]) {
      const backLink = await fetchMorseArcBackLink(trimmed, candidate);
      if (backLink && isHash(backLink.arcTxHash)) {
        txHash = backLink.arcTxHash;
        backLinked = true;
        linkArcNetwork = backLink.arcNetwork;
        linkMorseNetwork = candidate;
        break;
      }
    }
  }

  if (txHash && isHash(txHash)) {
    const first = linkArcNetwork ?? stored?.arcNetwork ?? arcNetwork;
    let onChain = await fetchOnChainArcBinding(txHash, first);
    if (!onChain && !stored) {
      onChain = await fetchOnChainArcBinding(
        txHash,
        first === "mainnet" ? "testnet" : "mainnet"
      );
    }
    if (onChain) {
      return verifyOnChain({
        onChain,
        stored,
        entryQuery,
        backLinked,
        morseNetworkHint: linkMorseNetwork,
        tamperedAnswer,
      });
    }
  }

  if (stored) {
    const payload = applyTamperOverride(stored.payload, tamperedAnswer);
    const recomputedSha256 = computePayloadSha256(payload);
    const hashMatches = recomputedSha256 === stored.sha256;
    return emptyResult({
      status: hashMatches ? "unverified" : "tampered",
      mode: stored.mode,
      payloadSource: "server-cache",
      arcNetwork: stored.arcNetwork,
      arcTxHash: stored.arcTxHash,
      arcExplorerUrl: stored.arcExplorerUrl,
      morseEntryId: stored.morseEntryId,
      walrusBlobId: stored.walrusBlobId,
      walrusUrl: stored.walrusUrl,
      onChainSha256: stored.sha256,
      recomputedSha256,
      hashMatches,
      calldataMemo: stored.calldataMemo,
      payload,
      reason: hashMatches
        ? "The Arc transaction could not be read, so nothing on-chain was checked."
        : TAMPER_REASON,
    });
  }

  return emptyResult({
    status: "not_found",
    arcNetwork,
    arcTxHash: isHash(trimmed) ? trimmed : "",
    arcExplorerUrl: isHash(trimmed)
      ? getArcExplorerTxUrl(trimmed, arcNetwork)
      : "",
    reason:
      "No matching Arc transaction calldata or Morse/Walrus entry was found.",
  });
}
