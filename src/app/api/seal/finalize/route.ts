import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { verifyClientArcReceipt } from "@/lib/arc";
import { computePayloadSha256 } from "@/lib/crypto";
import { checkRateLimit } from "@/lib/limits";
import { finalizeSealRun, SealFinalizeSchema } from "@/lib/seal-service";
import {
  claimFinalizeNonceAndTx,
  isFinalizeAlreadyConsumed,
  verifyPrepareToken,
  verifySealPayloadSignature,
} from "@/lib/signing";

export const maxDuration = 60;

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const rate = await checkRateLimit(req, "finalize");
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: "Too many finalize requests. Please retry shortly.",
          requestId,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }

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

    const { prepareToken, network, payload, arcTxHash, warnings } = parsed.data;

    const tokenCheck = verifyPrepareToken(prepareToken);
    if (!tokenCheck.ok) {
      return NextResponse.json(
        { error: tokenCheck.error, requestId },
        { status: 400 }
      );
    }
    const { claims } = tokenCheck;

    if (network && network !== claims.network) {
      return NextResponse.json(
        {
          error: `Network mismatch: prepared on ${claims.network}, cannot finalize on ${network}.`,
          requestId,
        },
        { status: 400 }
      );
    }

    if (claims.morse.mode !== "live" || !claims.arcTo) {
      return NextResponse.json(
        {
          error: "Prepare token is not eligible for live on-chain finalization.",
          requestId,
        },
        { status: 400 }
      );
    }

    if (!verifySealPayloadSignature(payload)) {
      return NextResponse.json(
        {
          error: "Invalid or missing AgentSeal server payload signature.",
          requestId,
        },
        { status: 400 }
      );
    }

    const sha256 = computePayloadSha256(payload);
    if (sha256.toLowerCase() !== claims.sha256.toLowerCase()) {
      return NextResponse.json(
        {
          error: "Payload digest does not match server-signed prepare token.",
          requestId,
        },
        { status: 400 }
      );
    }

    if (
      await isFinalizeAlreadyConsumed(claims.jti, claims.network, arcTxHash)
    ) {
      return NextResponse.json(
        {
          error: "This prepared seal or Arc transaction has already been finalized.",
          requestId,
        },
        { status: 409 }
      );
    }

    const arcCheck = await verifyClientArcReceipt(
      arcTxHash,
      {
        sha256: claims.sha256,
        walrusBlobId: claims.morse.walrusBlobId,
        morseEntryId: claims.morse.morseEntryId,
      },
      claims.network,
      {
        expectedRecipient: claims.arcTo,
        minAmountUsdc: claims.arcAmountUsdc,
      }
    );

    if (!arcCheck.ok) {
      return NextResponse.json(
        { error: arcCheck.error, requestId },
        { status: 400 }
      );
    }

    const claimed = await claimFinalizeNonceAndTx(
      claims.jti,
      claims.network,
      arcTxHash
    );
    if (!claimed) {
      return NextResponse.json(
        {
          error: "This prepared seal or Arc transaction has already been finalized.",
          requestId,
        },
        { status: 409 }
      );
    }

    // Use ONLY server-attested claims.morse and claims.llmMode, never browser-supplied metadata
    const receipt = await finalizeSealRun({
      llmMode: claims.llmMode,
      payload,
      sha256: claims.sha256,
      morse: claims.morse,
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
