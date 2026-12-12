import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { sendArcReceipt } from "@/lib/arc";
import {
  finalizeSealRun,
  prepareSealRun,
  SealPromptSchema,
} from "@/lib/seal-service";

export const maxDuration = 60;

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const body = await req.json().catch(() => null);
    const parsed = SealPromptSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid request payload",
          requestId,
        },
        { status: 400 }
      );
    }

    const { prompt, presetId, network } = parsed.data;
    const prepared = await prepareSealRun(prompt, presetId, network);

    const arcResult = await sendArcReceipt(
      {
        sha256: prepared.sha256,
        walrusBlobId: prepared.morse.walrusBlobId,
        morseEntryId: prepared.morse.morseEntryId,
      },
      prepared.arcTxRequest.network
    );

    const receipt = await finalizeSealRun({
      llmMode: prepared.llmMode,
      payload: prepared.payload,
      sha256: prepared.sha256,
      morse: prepared.morse,
      arcResult,
      warnings: prepared.warnings,
    });

    return NextResponse.json(receipt, { status: 200 });
  } catch (err) {
    console.error(`[api/seal] requestId=${requestId}`, err);
    return NextResponse.json(
      { error: "Failed to seal agent output", requestId },
      { status: 500 }
    );
  }
}
