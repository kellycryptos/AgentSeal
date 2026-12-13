import { z } from "zod";
import { runAgentPrompt } from "./agent";
import {
  type ArcReceiptResult,
  buildClientArcTxRequest,
  getArcChainId,
  getArcNetwork,
} from "./arc";
import { computePayloadSha256 } from "./crypto";
import { saveReceiptToStore } from "./demo-store";
import { issueTicket, signSeal } from "./signing";
import {
  appendArcLinkRevision,
  getMorseNetwork,
  type MorseStoreResult,
  storePayloadOnMorse,
} from "./morse";
import type {
  ChainNetwork,
  ExecutionMode,
  MorseArcLinkPayload,
  PreparedMorseMeta,
  PreparedSealResponse,
  SealPayload,
  SealReceipt,
} from "./types";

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
  network: z.enum(["testnet", "mainnet"]),
  signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
  issuedAt: z.number().int().positive(),
  ticket: z.string().regex(/^[0-9a-f]{64}$/),
  llmMode: z.enum(["live", "demo"]),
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
    }),
  }),
  morse: z.object({
    mode: z.enum(["live", "demo"]),
    network: z.enum(["testnet", "mainnet"]),
    morseEntryId: z.string().min(1),
    walrusBlobId: z.string().min(1),
    walrusUrl: z.string().min(1),
    numericEntryId: z.number().int().nonnegative().optional(),
    publicationId: z.string().optional(),
    publisherCapId: z.string().optional(),
  }),
  arcTxHash: z
    .string()
    .trim()
    .regex(/^0x[0-9a-fA-F]{64}$/, "Invalid Arc transaction hash"),
  warnings: z.array(z.string().max(500)).max(5).optional(),
});

/**
 * Steps 1 & 2: executes the agent prompt, hashes the canonical payload,
 * publishes v1 to Walrus via Morse, and returns the Arc calldata tx request.
 */
export async function prepareSealRun(
  prompt: string,
  presetId?: string,
  network?: ChainNetwork,
  options: { live?: boolean } = {}
): Promise<PreparedSealResponse> {
  const warnings: string[] = [];
  const arcNetwork = network ?? getArcNetwork();
  const morseNetwork = network ?? getMorseNetwork();

  const agentResult = await runAgentPrompt(prompt, presetId, options);
  if (agentResult.warning) warnings.push(agentResult.warning);

  const payload: SealPayload = {
    version: "agentseal.v1",
    prompt,
    answer: agentResult.output.answer,
    reasoning: agentResult.output.reasoning,
    metadata: agentResult.output.metadata,
  };
  const sha256 = computePayloadSha256(payload);

  // A fallback answer must never be written to a chain as if the model said it.
  const morseResult = await storePayloadOnMorse(payload, sha256, morseNetwork, {
    live: options.live !== false && !agentResult.warning,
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

  const binding = {
    sha256,
    walrusBlobId: morse.walrusBlobId,
    morseEntryId: morse.morseEntryId,
  };
  const signature = await signSeal(getArcChainId(arcNetwork), binding);
  const arcTxRequest = buildClientArcTxRequest(
    { ...binding, signature },
    arcNetwork
  );
  const issuedAt = Date.now();
  const ticket = issueTicket({
    arcNetwork,
    llmMode: agentResult.mode,
    sha256,
    signature,
    issuedAt,
    morse,
  });

  return {
    llmMode: agentResult.mode,
    morseMode: morse.mode,
    sha256,
    payload,
    morse,
    arcTxRequest,
    signature,
    issuedAt,
    ticket,
    ...(agentResult.warning || morseResult.warning
      ? { serviceFailed: true }
      : {}),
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

  // Never write a simulated transaction hash to real storage.
  const rev2Result = await appendArcLinkRevision(
    arcResult.mode === "live"
      ? morseStoreInput
      : { ...morseStoreInput, mode: "demo" },
    arcLinkPayload
  );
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
    ...(rev2Result.digest ? { morseRevision2Digest: rev2Result.digest } : {}),
    arcLinkPayload,
    payload,
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  saveReceiptToStore(receipt);
  return receipt;
}
