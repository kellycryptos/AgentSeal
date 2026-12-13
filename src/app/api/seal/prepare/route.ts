import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { takeLiveSlot } from "@/lib/limits";
import { prepareSealRun, SealPromptSchema } from "@/lib/seal-service";
import { canIssueLastingSeals } from "@/lib/signing";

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
    if (!canIssueLastingSeals()) {
      return NextResponse.json(
        {
          error:
            "Wallet sealing needs SEAL_SIGNING_KEY on this server. You have not been charged.",
          requestId,
        },
        { status: 503 }
      );
    }
    const budget = await takeLiveSlot(req);
    if (!budget.ok) {
      return NextResponse.json(
        {
          error: `${budget.reason} You have not been charged. Use Server-Side (Demo) instead.`,
          requestId,
        },
        { status: 429 }
      );
    }
    const prepared = await prepareSealRun(prompt, presetId, network);
    if (prepared.serviceFailed) {
      return NextResponse.json(
        {
          error: `${prepared.warnings?.join(" ")} You have not been charged.`,
          requestId,
        },
        { status: 502 }
      );
    }
    return NextResponse.json(prepared, { status: 200 });
  } catch (err) {
    console.error(`[api/seal/prepare] requestId=${requestId}`, err);
    return NextResponse.json(
      { error: "Failed to prepare agent seal", requestId },
      { status: 500 }
    );
  }
}
