import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getArcChainId, verifyClientArcReceipt } from "@/lib/arc";
import { computePayloadSha256 } from "@/lib/crypto";
import { claimOnce, releaseClaim } from "@/lib/limits";
import { finalizeSealRun, SealFinalizeSchema } from "@/lib/seal-service";
import { checkTicket } from "@/lib/signing";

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

    const {
      network,
      llmMode,
      payload,
      morse,
      arcTxHash,
      warnings,
      signature,
      issuedAt,
      ticket,
    } = parsed.data;
    const sha256 = computePayloadSha256(payload);
    const issuedHere = checkTicket(
      { arcNetwork: network, llmMode, sha256, signature, issuedAt, morse },
      ticket
    );
    if (!issuedHere) {
      return NextResponse.json(
        {
          error:
            "This seal was not issued by this server, was changed, or has expired.",
          requestId,
        },
        { status: 400 }
      );
    }

    const claim = `${getArcChainId(network)}:${sha256}`;
    if (!(await claimOnce(claim))) {
      return NextResponse.json(
        { error: "This seal has already been finalized.", requestId },
        { status: 409 }
      );
    }

    let receipt;
    try {
      const arcCheck = await verifyClientArcReceipt(
        arcTxHash,
        {
          sha256,
          walrusBlobId: morse.walrusBlobId,
          morseEntryId: morse.morseEntryId,
          signature,
        },
        network
      );

      if (!arcCheck.ok) {
        await releaseClaim(claim);
        return NextResponse.json(
          { error: arcCheck.error, requestId },
          { status: 400 }
        );
      }

      receipt = await finalizeSealRun({
        llmMode,
        payload,
        sha256,
        morse,
        arcResult: arcCheck.result,
        warnings,
      });
    } catch (err) {
      await releaseClaim(claim);
      throw err;
    }

    return NextResponse.json(receipt, { status: 200 });
  } catch (err) {
    console.error(`[api/seal/finalize] requestId=${requestId}`, err);
    return NextResponse.json(
      { error: "Failed to finalize agent seal", requestId },
      { status: 500 }
    );
  }
}
