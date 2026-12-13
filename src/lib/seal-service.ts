import { z } from "zod";
import { runAgentPrompt } from "./agent";
import {
  type ArcReceiptResult,
  buildClientArcTxRequest,
  getArcNetwork,
  hasArcLiveKey,
} from "./arc";
import { computePayloadSha256 } from "./crypto";
import { saveReceiptToStore } from "./demo-store";
import {
  appendArcLinkRevision,
  getMorseNetwork,
  hasMorseLiveKey,
  type MorseStoreResult,
  storePayloadOnMorse,
} from "./morse";
import { createPrepareToken } from "./signing";
import type {
  ChainNetwork,
  ExecutionMode,
  MorseArcLinkPayload,
  PreparedMorseMeta,
  PreparedSealResponse,
  SealPayload,
  SealReceipt,
} from "./types";

export function hasLiveServerKeys(network: ChainNetwork = getArcNetwork()): boolean {
  const hasLlm = Boolean(
    process.env.GEMINI_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim() ||
      process.env.GROQ_API_KEY?.trim()
  );
  return hasLlm || hasMorseLiveKey(network) || hasArcLiveKey(network);
}

export const SealPromptSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Prompt must be at least 3 characters")
    .max(8000, "Prompt is too long"),
  presetId: z.string().trim().max(80).optional(),
  network: z.enum(["testnet", "mainnet"]).optional(),
});

export const SealFinalizeSchema = z.object({
  prepareToken: z.string().min(10, "Missing prepare attestation token").max(8192),
  network: z.enum(["testnet", "mainnet"]).optional(),
  llmMode: z.enum(["live", "demo"]).optional(),
  payload: z.object({
    version: z.literal("agentseal.v1"),
    prompt: z.string().min(1).max(8000),
    answer: z.string(),
    reasoning: z.string(),
    metadata: z.object({
      model: z.string().min(1),
      provider: z.string().min(1),
      timestamp: z.string().min(1),
      presetId: z.string().optional(),
      promptHash: z.string().min(1),
      serverSignature: z.string().min(1),
    }),
  }),
  morse: z
    .object({
      mode: z.enum(["live", "demo"]),
      network: z.enum(["testnet", "mainnet"]),
      morseEntryId: z.string().min(1),
      walrusBlobId: z.string().min(1),
      walrusUrl: z.string().min(1),
      numericEntryId: z.number().int().nonnegative().optional(),
      publicationId: z.string().optional(),
      publisherCapId: z.string().optional(),
    })
    .optional(),
  arcTxHash: z
    .string()
    .trim()
    .regex(/^0x[0-9a-fA-F]{64}$/, "Invalid Arc transaction hash"),
  warnings: z.array(z.string()).optional(),
});

/**
 * Steps 1 & 2: executes the agent prompt, hashes the canonical payload,
 * publishes v1 to Walrus via Morse, and returns the Arc calldata tx request
 * along with a server-signed prepareToken.
 */
export async function prepareSealRun(
  prompt: string,
  presetId?: string,
  network?: ChainNetwork,
  options?: { simulateOnly?: boolean; requireLiveForWallet?: boolean }
): Promise<PreparedSealResponse> {
  const warnings: string[] = [];
  const normalizedPrompt = prompt.trim();
  const arcNetwork = network ?? getArcNetwork();
  const morseNetwork = network ?? getMorseNetwork();

  const agentResult = await runAgentPrompt(normalizedPrompt, presetId, {
    simulateOnly: options?.simulateOnly,
  });
  if (agentResult.warning) warnings.push(agentResult.warning);

  const payload: SealPayload = {
    version: "agentseal.v1",
    prompt: normalizedPrompt,
    answer: agentResult.output.answer,
    reasoning: agentResult.output.reasoning,
    metadata: agentResult.output.metadata,
  };
  const sha256 = computePayloadSha256(payload);

  const morseResult = await storePayloadOnMorse(payload, sha256, morseNetwork, {
    simulateOnly: options?.simulateOnly,
    allowDemoFallback: !options?.requireLiveForWallet,
  });
  if (morseResult.warning) warnings.push(morseResult.warning);

  const morse: PreparedMorseMeta = {
    mode: morseResult.mode,
    network: morseResult.network,
    morseEntryId: morseResult.morseEntryId,
    walrusBlobId: morseResult.walrusBlobId,
    walrusUrl: morseResult.walrusUrl,
    ...(morseResult.numericEntryId !== undefined
      ? { numericEntryId: morseResult.numericEntryId }
      : {}),
    ...(morseResult.publicationId
      ? { publicationId: morseResult.publicationId }
      : {}),
    ...(morseResult.publisherCapId
      ? { publisherCapId: morseResult.publisherCapId }
      : {}),
  };

  const arcTxRequest = buildClientArcTxRequest(
    {
      sha256,
      walrusBlobId: morse.walrusBlobId,
      morseEntryId: morse.morseEntryId,
    },
    arcNetwork
  );

  if (options?.requireLiveForWallet) {
    if (morse.mode !== "live") {
      throw new Error(
        "Live Morse/Walrus storage is unavailable; cannot prepare a paid wallet seal."
      );
    }
    if (!arcTxRequest.to) {
      throw new Error(
        "Arc recipient address is not configured on the server; cannot prepare a paid wallet seal."
      );
    }
  }

  const prepareToken = createPrepareToken({
    network: arcNetwork,
    llmMode: agentResult.mode,
    sha256,
    arcTo: arcTxRequest.to,
    arcAmountUsdc: arcTxRequest.amountUsdc,
    morse,
  });

  return {
    llmMode: agentResult.mode,
    morseMode: morse.mode,
    sha256,
    payload,
    morse,
    arcTxRequest,
    prepareToken,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/**
 * Step 4: commits Morse Revision #2 referencing the settled Arc transaction
 * and persists the completed two-way SealReceipt.
 */
export async function finalizeSealRun(params: {
  llmMode: ExecutionMode;
  payload: SealPayload;
  sha256: string;
  morse: PreparedMorseMeta;
  arcResult: ArcReceiptResult;
  warnings?: string[];
}): Promise<SealReceipt> {
  const { llmMode, payload, sha256, morse, arcResult } = params;
  const warnings = [...(params.warnings ?? [])];
  if (arcResult.warning) warnings.push(arcResult.warning);

  const arcLinkPayload: MorseArcLinkPayload = {
    version: "agentseal.arc-link.v1",
    sha256,
    walrusBlobId: morse.walrusBlobId,
    morseEntryId: morse.morseEntryId,
    arcTxHash: arcResult.arcTxHash,
    arcChainId: arcResult.arcChainId,
    arcNetwork: arcResult.network,
    arcExplorerUrl: arcResult.arcExplorerUrl,
    linkedAt: new Date().toISOString(),
  };

  const morseStoreInput: MorseStoreResult = {
    mode: morse.mode,
    network: morse.network,
    morseEntryId: morse.morseEntryId,
    walrusBlobId: morse.walrusBlobId,
    walrusUrl: morse.walrusUrl,
    numericEntryId: morse.numericEntryId,
    publicationId: morse.publicationId,
    publisherCapId: morse.publisherCapId,
  };

  const rev2Result = await appendArcLinkRevision(morseStoreInput, arcLinkPayload);
  if (rev2Result.warning) warnings.push(rev2Result.warning);

  const overallMode: ExecutionMode =
    llmMode === "live" && morse.mode === "live" && arcResult.mode === "live"
      ? "live"
      : "demo";

  const receipt: SealReceipt = {
    mode: overallMode,
    llmMode,
    morseMode: morse.mode,
    arcMode: arcResult.mode,
    arcNetwork: arcResult.network,
    morseNetwork: morse.network,
    sha256,
    morseEntryId: morse.morseEntryId,
    walrusBlobId: morse.walrusBlobId,
    walrusUrl: morse.walrusUrl,
    arcTxHash: arcResult.arcTxHash,
    arcExplorerUrl: arcResult.arcExplorerUrl,
    arcChainId: arcResult.arcChainId,
    calldataHex: arcResult.calldataHex,
    calldataMemo: arcResult.calldataMemo,
    morseRevision2Id: rev2Result.revisionId,
    morseRevision2BlobId: rev2Result.blobId,
    morseRevision2Url: rev2Result.url,
    morseRevision2Status: rev2Result.failed ? "failed" : rev2Result.mode,
    ...(rev2Result.digest ? { morseRevision2Digest: rev2Result.digest } : {}),
    arcLinkPayload,
    payload,
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  saveReceiptToStore(receipt);
  return receipt;
}
