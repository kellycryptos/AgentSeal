import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { prepareSealRun, SealPromptSchema } from "@/lib/seal-service";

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
    return NextResponse.json(prepared, { status: 200 });
  } catch (err) {
    console.error(`[api/seal/prepare] requestId=${requestId}`, err);
    return NextResponse.json(
      { error: "Failed to prepare agent seal", requestId },
      { status: 500 }
    );
  }
}
