import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { sendArcReceipt } from "@/lib/arc";
import { decodeCalldataHex } from "@/lib/crypto";
import { demoMayUseKeys, takeLiveSlot } from "@/lib/limits";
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
    // Over the limit, the demo keeps working as a labelled simulation.
    const budget = demoMayUseKeys()
      ? await takeLiveSlot(req)
      : { ok: false as const, reason: "Live demo sealing is turned off." };
    const prepared = await prepareSealRun(prompt, presetId, network, {
      live: budget.ok,
    });

    const arcResult = await sendArcReceipt(
      decodeCalldataHex(prepared.arcTxRequest.data)!.binding,
      prepared.arcTxRequest.network,
      { live: budget.ok && !prepared.serviceFailed }
    );

    const receipt = await finalizeSealRun({
      llmMode: prepared.llmMode,
      payload: prepared.payload,
      sha256: prepared.sha256,
      morse: prepared.morse,
      arcResult,
      warnings: budget.ok
        ? prepared.warnings
        : [
            ...(prepared.warnings ?? []),
            `${budget.reason} This run is simulated: nothing was sent to Walrus or Arc.`,
          ],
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
