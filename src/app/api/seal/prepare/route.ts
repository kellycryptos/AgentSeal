import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getArcNetwork, hasArcRecipient } from "@/lib/arc";
import { checkRateLimit, consumeLiveBudget } from "@/lib/limits";
import { hasMorseLiveKey } from "@/lib/morse";
import { prepareSealRun, SealPromptSchema } from "@/lib/seal-service";

export const maxDuration = 60;

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const rate = await checkRateLimit(req, "prepare");
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: "Too many prepare requests. Please retry shortly.",
          requestId,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }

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
    const targetNetwork = network ?? getArcNetwork();

    if (!hasMorseLiveKey(targetNetwork) || !hasArcRecipient(targetNetwork)) {
      return NextResponse.json(
        {
          error:
            "Wallet sealing requires live Morse storage and an Arc recipient configured on the server. Use Server-Side (Demo) instead.",
          requestId,
        },
        { status: 409 }
      );
    }

    const budget = await consumeLiveBudget(req, "wallet_prepare", true);
    if (!budget.allowLive) {
      return NextResponse.json(
        {
          error:
            budget.reason ||
            "Daily live storage budget reached. Use Server-Side (Demo) instead.",
          requestId,
        },
        { status: 429 }
      );
    }

    const prepared = await prepareSealRun(prompt, presetId, targetNetwork, {
      requireLiveForWallet: true,
    });
    return NextResponse.json(prepared, { status: 200 });
  } catch (err) {
    console.error(`[api/seal/prepare] requestId=${requestId}`, err);
    return NextResponse.json(
      {
        error:
          err instanceof Error &&
          err.message.includes("Morse")
            ? "Live Morse/Walrus storage failed; wallet transaction was blocked to protect your USDC."
            : "Failed to prepare agent seal",
        requestId,
      },
      { status: 502 }
    );
  }
}
