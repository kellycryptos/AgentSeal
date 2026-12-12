import { isHash } from "viem";
import {
  fetchOnChainArcBinding,
  getArcExplorerTxUrl,
  getArcNetwork,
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
import type {
  ChainNetwork,
  SealPayload,
  SealReceipt,
  VerifyResult,
} from "./types";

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

function verifyFromStoredReceipt(
  receipt: SealReceipt,
  tamperedAnswer?: string
): VerifyResult {
  const decoded = decodeCalldataHex(receipt.calldataHex);
  const candidatePayload = applyTamperOverride(receipt.payload, tamperedAnswer);
  const recomputedSha256 = computePayloadSha256(candidatePayload);

  if (!decoded) {
    return {
      verified: false,
      status: "tampered",
      mode: receipt.mode,
      arcNetwork: receipt.arcNetwork,
      arcTxHash: receipt.arcTxHash,
      arcExplorerUrl: receipt.arcExplorerUrl,
      morseEntryId: receipt.morseEntryId,
      walrusBlobId: receipt.walrusBlobId,
      walrusUrl: receipt.walrusUrl,
      morseRevision2BlobId: receipt.morseRevision2BlobId,
      morseRevision2Url: receipt.morseRevision2Url,
      bidirectionalLock: Boolean(receipt.morseRevision2BlobId),
      onChainSha256: "",
      recomputedSha256,
      hashMatches: false,
      blobMatches: false,
      calldataMemo: receipt.calldataMemo,
      payload: candidatePayload,
      reason: "Stored Arc calldata could not be decoded.",
    };
  }

  const hashMatches =
    decoded.binding.sha256.toLowerCase() === recomputedSha256.toLowerCase();
  const blobMatches = decoded.binding.walrusBlobId === receipt.walrusBlobId;
  const bidirectionalLock = Boolean(
    receipt.morseRevision2BlobId &&
      receipt.arcLinkPayload?.arcTxHash?.toLowerCase() ===
        receipt.arcTxHash.toLowerCase()
  );
  const verified = hashMatches && blobMatches;

  return {
    verified,
    status: verified ? "verified" : "tampered",
    mode: receipt.mode,
    arcNetwork: receipt.arcNetwork,
    arcTxHash: receipt.arcTxHash,
    arcExplorerUrl: receipt.arcExplorerUrl,
    morseEntryId: decoded.binding.morseEntryId,
    walrusBlobId: decoded.binding.walrusBlobId,
    walrusUrl: receipt.walrusUrl,
    morseRevision2BlobId: receipt.morseRevision2BlobId,
    morseRevision2Url: receipt.morseRevision2Url,
    bidirectionalLock,
    onChainSha256: decoded.binding.sha256,
    recomputedSha256,
    hashMatches,
    blobMatches,
    calldataMemo: decoded.memo,
    payload: candidatePayload,
    ...(verified
      ? {}
      : {
          reason:
            tamperedAnswer !== undefined
              ? "Payload modified: recomputed SHA-256 differs from immutable Arc calldata."
              : "Digest or blob pointer mismatch.",
        }),
  };
}

export async function verifySealReference(
  query: string,
  tamperedAnswer?: string,
  network?: ChainNetwork
): Promise<VerifyResult> {
  const trimmed = query.trim();
  const arcNetwork = network ?? getArcNetwork();
  const morseNetwork = network ?? getMorseNetwork();
  const alternateArcNetwork: ChainNetwork =
    arcNetwork === "mainnet" ? "testnet" : "mainnet";
  const alternateMorseNetwork: ChainNetwork =
    morseNetwork === "mainnet" ? "testnet" : "mainnet";

  // 1) Resolve live Arc txHash directly, or via Morse Revision #2 if given a Morse entryId
  let resolvedTxHash: string | null = isHash(trimmed) ? trimmed : null;
  let preloadedBackLink = false;
  let hintedArcNetwork: ChainNetwork = arcNetwork;
  let hintedMorseNetwork: ChainNetwork = morseNetwork;

  if (
    !resolvedTxHash &&
    !trimmed.startsWith("demo_morse_") &&
    trimmed.split(":").length === 3
  ) {
    let backLink = await fetchMorseArcBackLink(trimmed, morseNetwork);
    if (!backLink) {
      backLink = await fetchMorseArcBackLink(trimmed, alternateMorseNetwork);
      if (backLink) {
        hintedMorseNetwork = alternateMorseNetwork;
      }
    }
    if (backLink && isHash(backLink.arcTxHash)) {
      resolvedTxHash = backLink.arcTxHash;
      hintedArcNetwork = backLink.arcNetwork;
      preloadedBackLink = true;
    }
  }

  const stored = findReceiptInStore(trimmed);
  if (stored && !preloadedBackLink) {
    hintedArcNetwork = stored.arcNetwork;
    hintedMorseNetwork = stored.morseNetwork;
  }

  if (resolvedTxHash) {
    let onChain = await fetchOnChainArcBinding(
      resolvedTxHash,
      hintedArcNetwork
    );
    if (!onChain && !stored) {
      onChain = await fetchOnChainArcBinding(
        resolvedTxHash,
        hintedArcNetwork === arcNetwork ? alternateArcNetwork : arcNetwork
      );
    }

    if (onChain) {
      const { binding, memo, arcTxHash } = onChain;
      const storedFallback = findReceiptInStore(binding.walrusBlobId) ?? stored;
      const resolvedMorseNet =
        storedFallback?.morseNetwork ??
        (preloadedBackLink ? hintedMorseNetwork : onChain.network);
      const [livePayload, onChainBackLink] = await Promise.all([
        fetchPayloadFromWalrus(binding.walrusBlobId, resolvedMorseNet),
        preloadedBackLink || storedFallback?.morseRevision2BlobId
          ? Promise.resolve(true)
          : verifyMorseArcBackLink(
              binding.morseEntryId,
              arcTxHash,
              resolvedMorseNet
            ),
      ]);
      const basePayload = livePayload ?? storedFallback?.payload;

      if (!basePayload) {
        return {
          verified: false,
          status: "not_found",
          mode: "live",
          arcNetwork: onChain.network,
          arcTxHash,
          arcExplorerUrl: getArcExplorerTxUrl(arcTxHash, onChain.network),
          morseEntryId: binding.morseEntryId,
          walrusBlobId: binding.walrusBlobId,
          walrusUrl: getWalrusBlobUrl(binding.walrusBlobId, resolvedMorseNet),
          bidirectionalLock: false,
          onChainSha256: binding.sha256,
          recomputedSha256: "",
          hashMatches: false,
          blobMatches: false,
          calldataMemo: memo,
          reason:
            "Found Arc receipt on-chain, but the Walrus blob could not be fetched.",
        };
      }

      const candidatePayload = applyTamperOverride(basePayload, tamperedAnswer);
      const recomputedSha256 = computePayloadSha256(candidatePayload);
      const hashMatches =
        binding.sha256.toLowerCase() === recomputedSha256.toLowerCase();
      const blobMatches = Boolean(livePayload || storedFallback);
      const verified = hashMatches && blobMatches;

      return {
        verified,
        status: verified ? "verified" : "tampered",
        mode: livePayload ? "live" : "demo",
        arcNetwork: onChain.network,
        arcTxHash,
        arcExplorerUrl: getArcExplorerTxUrl(arcTxHash, onChain.network),
        morseEntryId: binding.morseEntryId,
        walrusBlobId: binding.walrusBlobId,
        walrusUrl: getWalrusBlobUrl(binding.walrusBlobId, resolvedMorseNet),
        morseRevision2BlobId: storedFallback?.morseRevision2BlobId,
        morseRevision2Url: storedFallback?.morseRevision2Url,
        bidirectionalLock: Boolean(
          storedFallback?.morseRevision2BlobId || onChainBackLink
        ),
        onChainSha256: binding.sha256,
        recomputedSha256,
        hashMatches,
        blobMatches,
        calldataMemo: memo,
        payload: candidatePayload,
        ...(verified
          ? {}
          : {
              reason:
                tamperedAnswer !== undefined
                  ? "Payload modified: recomputed SHA-256 differs from immutable Arc calldata."
                  : "Recomputed SHA-256 does not match Arc calldata.",
            }),
      };
    }
  }

  // 2) Check local receipt index (Demo Mode + cached live receipts)
  if (stored) {
    if (stored.arcMode === "live") {
      const onChain = await fetchOnChainArcBinding(
        stored.arcTxHash,
        stored.arcNetwork
      );
      if (onChain) {
        const fetchedPayload =
          (await fetchPayloadFromWalrus(
            onChain.binding.walrusBlobId,
            stored.morseNetwork
          )) ?? stored.payload;
        const candidatePayload = applyTamperOverride(
          fetchedPayload,
          tamperedAnswer
        );
        const recomputedSha256 = computePayloadSha256(candidatePayload);
        const hashMatches =
          onChain.binding.sha256.toLowerCase() ===
          recomputedSha256.toLowerCase();
        const blobMatches =
          onChain.binding.walrusBlobId === stored.walrusBlobId;
        const verified = hashMatches && blobMatches;

        return {
          verified,
          status: verified ? "verified" : "tampered",
          mode: "live",
          arcNetwork: onChain.network,
          arcTxHash: onChain.arcTxHash,
          arcExplorerUrl: getArcExplorerTxUrl(onChain.arcTxHash, onChain.network),
          morseEntryId: onChain.binding.morseEntryId,
          walrusBlobId: onChain.binding.walrusBlobId,
          walrusUrl: getWalrusBlobUrl(
            onChain.binding.walrusBlobId,
            stored.morseNetwork
          ),
          morseRevision2BlobId: stored.morseRevision2BlobId,
          morseRevision2Url: stored.morseRevision2Url,
          bidirectionalLock: Boolean(stored.morseRevision2BlobId),
          onChainSha256: onChain.binding.sha256,
          recomputedSha256,
          hashMatches,
          blobMatches,
          calldataMemo: onChain.memo,
          payload: candidatePayload,
          ...(verified
            ? {}
            : {
                reason:
                  tamperedAnswer !== undefined
                    ? "Payload modified: recomputed SHA-256 differs from immutable Arc calldata."
                    : "Digest or blob pointer mismatch.",
              }),
        };
      }
    }

    return verifyFromStoredReceipt(stored, tamperedAnswer);
  }

  // 3) Not found
  return {
    verified: false,
    status: "not_found",
    mode: "demo",
    arcNetwork,
    arcTxHash: isHash(trimmed) ? trimmed : "",
    arcExplorerUrl: isHash(trimmed)
      ? getArcExplorerTxUrl(trimmed, arcNetwork)
      : "",
    morseEntryId: "",
    walrusBlobId: "",
    walrusUrl: "",
    bidirectionalLock: false,
    onChainSha256: "",
    recomputedSha256: "",
    hashMatches: false,
    blobMatches: false,
    calldataMemo: "",
    reason:
      "No matching Arc transaction calldata or Morse/Walrus entry was found.",
  };
}
