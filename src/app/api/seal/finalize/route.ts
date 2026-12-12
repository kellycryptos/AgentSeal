import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { verifyClientArcReceipt } from "@/lib/arc";
import { computePayloadSha256 } from "@/lib/crypto";
import { finalizeSealRun, SealFinalizeSchema } from "@/lib/seal-service";

export const maxDuration = 60;

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const body = await req.json().catch(() => null);
    const parsed = SealFinalizeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid finalize payload",
          requestId,
        },
        { status: 400 }
      );
    }

    const { network, llmMode, payload, morse, arcTxHash, warnings } =
      parsed.data;
    const sha256 = computePayloadSha256(payload);
    const arcNetwork = network ?? morse.network;

    const arcCheck = await verifyClientArcReceipt(
      arcTxHash,
      {
        sha256,
        walrusBlobId: morse.walrusBlobId,
        morseEntryId: morse.morseEntryId,
      },
      arcNetwork
    );

    if (!arcCheck.ok) {
      return NextResponse.json(
        { error: arcCheck.error, requestId },
        { status: 400 }
      );
    }

    const receipt = await finalizeSealRun({
      llmMode,
      payload,
      sha256,
      morse,
      arcResult: arcCheck.result,
      warnings,
    });

    return NextResponse.json(receipt, { status: 200 });
  } catch (err) {
    console.error(`[api/seal/finalize] requestId=${requestId}`, err);
    return NextResponse.json(
      { error: "Failed to finalize agent seal", requestId },
      { status: 500 }
    );
  }
}
