import { isHash } from "viem";
import {
  fetchOnChainArcBinding,
  getArcExplorerTxUrl,
  getArcNetwork,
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
import { VERIFIED_MAINNET_PROOF } from "./networks";
import { verifySealPayloadSignature } from "./signing";
import type {
  ChainNetwork,
  MorseArcLinkPayload,
  SealPayload,
  SealReceipt,
  VerifyResult,
} from "./types";

export interface VerifyDependencies {
  fetchOnChainArcBinding?: (
    txHash: string,
    network: ChainNetwork
  ) => Promise<OnChainArcLookup | null>;
  fetchPayloadFromWalrus?: (
    walrusBlobId: string,
    network: ChainNetwork
  ) => Promise<SealPayload | null>;
  fetchMorseArcBackLink?: (
    morseEntryId: string,
    network: ChainNetwork
  ) => Promise<MorseArcLinkPayload | null>;
  verifyMorseArcBackLink?: (
    morseEntryId: string,
    expectedArcTxHash: string,
    network: ChainNetwork,
    expectedBinding?: { sha256: string; walrusBlobId: string }
  ) => Promise<boolean>;
}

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

function verifyFromStoredDemoReceipt(
  receipt: SealReceipt,
  tamperedAnswer?: string
): VerifyResult {
  const decoded = decodeCalldataHex(receipt.calldataHex);
  const candidatePayload = applyTamperOverride(receipt.payload, tamperedAnswer);
  const recomputedSha256 = computePayloadSha256(candidatePayload);
  const serverAttested = verifySealPayloadSignature(candidatePayload);

  if (!decoded) {
    return {
      verified: false,
      status: "tampered",
      mode: "demo",
      isSimulated: true,
      serverAttested,
      arcNetwork: receipt.arcNetwork,
      arcTxHash: receipt.arcTxHash,
      arcExplorerUrl: receipt.arcExplorerUrl,
      morseEntryId: receipt.morseEntryId,
      walrusBlobId: receipt.walrusBlobId,
      walrusUrl: receipt.walrusUrl,
      morseRevision2BlobId: receipt.morseRevision2BlobId,
      morseRevision2Url: receipt.morseRevision2Url,
      bidirectionalLock: false,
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
    receipt.morseRevision2Status !== "failed" &&
      receipt.morseRevision2BlobId &&
      receipt.arcLinkPayload?.arcTxHash?.toLowerCase() ===
        receipt.arcTxHash.toLowerCase()
  );
  const verified = hashMatches && blobMatches && serverAttested;

  let reason: string | undefined;
  if (!verified) {
    if (tamperedAnswer !== undefined && !hashMatches) {
      reason =
        "Payload modified: recomputed SHA-256 differs from immutable Arc calldata.";
    } else if (!serverAttested) {
      reason =
        "Missing or invalid AgentSeal server attestation signature.";
    } else {
      reason = "Digest or blob pointer mismatch.";
    }
  }

  return {
    verified,
    status: verified ? "verified" : "tampered",
    mode: "demo",
    isSimulated: true,
    serverAttested,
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
    ...(reason ? { reason } : {}),
  };
}

export async function verifySealReference(
  query: string,
  tamperedAnswer?: string,
  network?: ChainNetwork,
  deps?: VerifyDependencies
): Promise<VerifyResult> {
  const getArcBinding = deps?.fetchOnChainArcBinding ?? fetchOnChainArcBinding;
  const getWalrusPayload =
    deps?.fetchPayloadFromWalrus ?? fetchPayloadFromWalrus;
  const getBackLink = deps?.fetchMorseArcBackLink ?? fetchMorseArcBackLink;
  const checkBackLink = deps?.verifyMorseArcBackLink ?? verifyMorseArcBackLink;

  const trimmed = query.trim();
  const arcNetwork = network ?? getArcNetwork();
  const morseNetwork = network ?? getMorseNetwork();
  const alternateArcNetwork: ChainNetwork =
    arcNetwork === "mainnet" ? "testnet" : "mainnet";
  const alternateMorseNetwork: ChainNetwork =
    morseNetwork === "mainnet" ? "testnet" : "mainnet";

  // 1) Resolve live Arc txHash directly, via Morse Revision #2, or via stored live receipt
  let resolvedTxHash: string | null = isHash(trimmed) ? trimmed : null;
  let preloadedBackLink: MorseArcLinkPayload | null = null;
  let hintedArcNetwork: ChainNetwork = arcNetwork;
  let hintedMorseNetwork: ChainNetwork = morseNetwork;

  if (
    !resolvedTxHash &&
    !trimmed.startsWith("demo_morse_") &&
    trimmed.split(":").length === 3
  ) {
    let backLink = await getBackLink(trimmed, morseNetwork);
    if (!backLink) {
      backLink = await getBackLink(trimmed, alternateMorseNetwork);
      if (backLink) {
        hintedMorseNetwork = alternateMorseNetwork;
      }
    }
    if (backLink && isHash(backLink.arcTxHash)) {
      resolvedTxHash = backLink.arcTxHash;
      hintedArcNetwork = backLink.arcNetwork;
      preloadedBackLink = backLink;
    }
  }

  const stored = findReceiptInStore(trimmed);
  if (stored && !preloadedBackLink) {
    hintedArcNetwork = stored.arcNetwork;
    hintedMorseNetwork = stored.morseNetwork;
    if (!resolvedTxHash && stored.arcMode === "live" && isHash(stored.arcTxHash)) {
      resolvedTxHash = stored.arcTxHash;
    }
  }

  if (resolvedTxHash) {
    let onChain = await getArcBinding(resolvedTxHash, hintedArcNetwork);
    if (!onChain && !stored) {
      onChain = await getArcBinding(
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

      const backLinkValidPromise = preloadedBackLink
        ? Promise.resolve(
            preloadedBackLink.arcTxHash.toLowerCase() ===
              arcTxHash.toLowerCase() &&
              preloadedBackLink.sha256.toLowerCase() ===
                binding.sha256.toLowerCase() &&
              preloadedBackLink.walrusBlobId === binding.walrusBlobId &&
              preloadedBackLink.morseEntryId === binding.morseEntryId
          )
        : checkBackLink(binding.morseEntryId, arcTxHash, resolvedMorseNet, {
            sha256: binding.sha256,
            walrusBlobId: binding.walrusBlobId,
          });

      const [livePayload, onChainBackLink] = await Promise.all([
        getWalrusPayload(binding.walrusBlobId, resolvedMorseNet),
        backLinkValidPromise,
      ]);

      // Never pass cached local payload as live-verified when Walrus is unreachable or missing
      if (!livePayload) {
        return {
          verified: false,
          status: "not_found",
          mode: "live",
          isSimulated: false,
          serverAttested: false,
          arcNetwork: onChain.network,
          arcTxHash,
          arcExplorerUrl: getArcExplorerTxUrl(arcTxHash, onChain.network),
          morseEntryId: binding.morseEntryId,
          walrusBlobId: binding.walrusBlobId,
          walrusUrl: getWalrusBlobUrl(binding.walrusBlobId, resolvedMorseNet),
          bidirectionalLock: onChainBackLink,
          onChainSha256: binding.sha256,
          recomputedSha256: "",
          hashMatches: false,
          blobMatches: false,
          calldataMemo: memo,
          reason:
            "Found Arc receipt on-chain, but the Walrus blob could not be fetched.",
        };
      }

      const candidatePayload = applyTamperOverride(livePayload, tamperedAnswer);
      const recomputedSha256 = computePayloadSha256(candidatePayload);
      const hashMatches =
        binding.sha256.toLowerCase() === recomputedSha256.toLowerCase();
      const serverAttested = verifySealPayloadSignature(candidatePayload);
      const isPinnedMainnetProof =
        onChain.network === "mainnet" &&
        arcTxHash.toLowerCase() ===
          VERIFIED_MAINNET_PROOF.arcTxHash.toLowerCase() &&
        binding.sha256.toLowerCase() ===
          VERIFIED_MAINNET_PROOF.sha256.toLowerCase() &&
        binding.walrusBlobId === VERIFIED_MAINNET_PROOF.walrusBlobId &&
        binding.morseEntryId === VERIFIED_MAINNET_PROOF.morseEntryId &&
        recomputedSha256.toLowerCase() ===
          VERIFIED_MAINNET_PROOF.sha256.toLowerCase();
      const attestedOk = serverAttested || isPinnedMainnetProof;
      const paymentOk = onChain.value > BigInt(0);
      const blobMatches = true;
      const verified = hashMatches && blobMatches && attestedOk && paymentOk;

      let reason: string | undefined;
      if (!verified) {
        if (tamperedAnswer !== undefined && !hashMatches) {
          reason =
            "Payload modified: recomputed SHA-256 differs from immutable Arc calldata.";
        } else if (!attestedOk) {
          reason =
            "Missing or invalid AgentSeal server attestation signature — payload was not attested by this server.";
        } else if (!paymentOk) {
          reason =
            "Arc transaction transferred 0 USDC; a non-zero USDC receipt payment is required.";
        } else {
          reason = "Recomputed SHA-256 does not match Arc calldata.";
        }
      }

      return {
        verified,
        status: verified ? "verified" : "tampered",
        mode: "live",
        isSimulated: false,
        serverAttested,
        arcNetwork: onChain.network,
        arcTxHash,
        arcExplorerUrl: getArcExplorerTxUrl(arcTxHash, onChain.network),
        morseEntryId: binding.morseEntryId,
        walrusBlobId: binding.walrusBlobId,
        walrusUrl: getWalrusBlobUrl(binding.walrusBlobId, resolvedMorseNet),
        ...(onChainBackLink &&
        storedFallback?.morseRevision2BlobId &&
        !storedFallback.morseRevision2BlobId.startsWith("demo_walrus_rev2_")
          ? {
              morseRevision2BlobId: storedFallback.morseRevision2BlobId,
              morseRevision2Url: storedFallback.morseRevision2Url,
            }
          : {}),
        bidirectionalLock: onChainBackLink,
        onChainSha256: binding.sha256,
        recomputedSha256,
        hashMatches,
        blobMatches,
        calldataMemo: memo,
        payload: candidatePayload,
        ...(reason ? { reason } : {}),
      };
    }
  }

  // 2) Check local receipt index (Demo Simulation Mode only; never pass unreachable live receipts)
  if (stored) {
    if (stored.arcMode === "live") {
      return {
        verified: false,
        status: "not_found",
        mode: "live",
        isSimulated: false,
        serverAttested: false,
        arcNetwork: stored.arcNetwork,
        arcTxHash: stored.arcTxHash,
        arcExplorerUrl: getArcExplorerTxUrl(stored.arcTxHash, stored.arcNetwork),
        morseEntryId: stored.morseEntryId,
        walrusBlobId: stored.walrusBlobId,
        walrusUrl: stored.walrusUrl,
        bidirectionalLock: false,
        onChainSha256: stored.sha256,
        recomputedSha256: "",
        hashMatches: false,
        blobMatches: false,
        calldataMemo: stored.calldataMemo,
        reason:
          "Live Arc transaction could not be confirmed on-chain.",
      };
    }

    return verifyFromStoredDemoReceipt(stored, tamperedAnswer);
  }

  // 3) Not found
  return {
    verified: false,
    status: "not_found",
    mode: "demo",
    isSimulated: true,
    serverAttested: false,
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
