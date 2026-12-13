import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SealFinalizeSchema } from "@/lib/seal-service";
import { verifySealReference } from "@/lib/verify";

export const maxDuration = 60;

const VerifyRequestSchema = z.object({
  query: z
    .string()
    .trim()
    .min(6, "Provide an Arc txHash, Morse entryId, or Walrus blobId")
    .max(256, "Reference is too long"),
  tamperedAnswer: z.string().max(32000).optional(),
  network: z.enum(["testnet", "mainnet"]).optional(),
  simulatedReceipt: z
    .object({
      arcTxHash: z.string().max(80),
      arcNetwork: z.enum(["testnet", "mainnet"]),
      calldataHex: z.string().max(2000),
      morseRevision2BlobId: z.string().max(200),
      payload: SealFinalizeSchema.shape.payload,
    })
    .optional(),
});

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const body = await req.json().catch(() => null);
    const parsed = VerifyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid verification query",
          requestId,
        },
        { status: 400 }
      );
    }

    const result = await verifySealReference(
      parsed.data.query,
      parsed.data.tamperedAnswer,
      parsed.data.network,
      parsed.data.simulatedReceipt
    );
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error(`[verify:${requestId}]`, err);
    return NextResponse.json(
      { error: "Unable to verify seal", requestId },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  const requestId = randomUUID();
  try {
    const { searchParams } = new URL(req.url);
    const query = searchParams.get("query") ?? "";
    const network = searchParams.get("network") ?? undefined;
    const parsed = VerifyRequestSchema.safeParse({ query, network });
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid verification query",
          requestId,
        },
        { status: 400 }
      );
    }

    const result = await verifySealReference(
      parsed.data.query,
      undefined,
      parsed.data.network
    );
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error(`[verify:${requestId}]`, err);
    return NextResponse.json(
      { error: "Unable to verify seal", requestId },
      { status: 500 }
    );
  }
}
