import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { runAgentPrompt } from "@/lib/agent";
import { sendArcReceipt } from "@/lib/arc";
import { computePayloadSha256 } from "@/lib/crypto";
import { saveReceiptToStore } from "@/lib/demo-store";
import { appendArcLinkRevision, storePayloadOnMorse } from "@/lib/morse";
import type {
  ExecutionMode,
  MorseArcLinkPayload,
  SealPayload,
  SealReceipt,
} from "@/lib/types";

export const maxDuration = 60;

const SealRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Prompt must be at least 3 characters")
    .max(8000, "Prompt is too long"),
  presetId: z.string().trim().max(80).optional(),
});

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const body = await req.json().catch(() => null);
    const parsed = SealRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid request payload",
          requestId,
        },
        { status: 400 }
      );
    }

    const { prompt, presetId } = parsed.data;
    const warnings: string[] = [];

    // 1) Run agent prompt -> structured output + canonical SHA-256
    const agentResult = await runAgentPrompt(prompt, presetId);
    if (agentResult.warning) warnings.push(agentResult.warning);

    const payload: SealPayload = {
      version: "agentseal.v1",
      prompt,
      answer: agentResult.output.answer,
      reasoning: agentResult.output.reasoning,
      metadata: agentResult.output.metadata,
    };
    const sha256 = computePayloadSha256(payload);

    // 2) Publish v1 (Revision #0) to Walrus via Morse
    const morseResult = await storePayloadOnMorse(payload, sha256);
    if (morseResult.warning) warnings.push(morseResult.warning);

    // 3) Settle Arc USDC receipt tx with SHA-256 + Walrus/Morse binding in calldata
    const arcResult = await sendArcReceipt({
      sha256,
      walrusBlobId: morseResult.walrusBlobId,
      morseEntryId: morseResult.morseEntryId,
    });
    if (arcResult.warning) warnings.push(arcResult.warning);

    // 4) Commit Revision #2 onto Morse recording the Arc txHash back on Walrus/Sui
    const arcLinkPayload: MorseArcLinkPayload = {
      version: "agentseal.arc-link.v1",
      sha256,
      walrusBlobId: morseResult.walrusBlobId,
      morseEntryId: morseResult.morseEntryId,
      arcTxHash: arcResult.arcTxHash,
      arcChainId: arcResult.arcChainId,
      arcNetwork: arcResult.network,
      arcExplorerUrl: arcResult.arcExplorerUrl,
      linkedAt: new Date().toISOString(),
    };
    const rev2Result = await appendArcLinkRevision(morseResult, arcLinkPayload);
    if (rev2Result.warning) warnings.push(rev2Result.warning);

    const overallMode: ExecutionMode =
      agentResult.mode === "live" &&
      morseResult.mode === "live" &&
      arcResult.mode === "live"
        ? "live"
        : "demo";

    const receipt: SealReceipt = {
      mode: overallMode,
      llmMode: agentResult.mode,
      morseMode: morseResult.mode,
      arcMode: arcResult.mode,
      arcNetwork: arcResult.network,
      morseNetwork: morseResult.network,
      sha256,
      morseEntryId: morseResult.morseEntryId,
      walrusBlobId: morseResult.walrusBlobId,
      walrusUrl: morseResult.walrusUrl,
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

    return NextResponse.json(receipt, { status: 200 });
  } catch (err) {
    console.error(`[seal:${requestId}]`, err);
    return NextResponse.json(
      { error: "Unable to seal execution", requestId },
      { status: 500 }
    );
  }
}
