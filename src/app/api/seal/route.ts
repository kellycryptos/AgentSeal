import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  ArcSettlementError,
  getArcNetwork,
  sendArcReceipt,
} from "@/lib/arc";
import { checkRateLimit, consumeLiveBudget } from "@/lib/limits";
import {
  finalizeSealRun,
  hasLiveServerKeys,
  prepareSealRun,
  SealPromptSchema,
} from "@/lib/seal-service";

export const maxDuration = 60;

export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const rate = await checkRateLimit(req, "seal");
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: "Too many seal requests. Please retry shortly.",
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
    const hasKeys = hasLiveServerKeys(targetNetwork);
    const budget = await consumeLiveBudget(req, "demo_route", hasKeys);
    const simulateOnly = !budget.allowLive;

    const prepared = await prepareSealRun(prompt, presetId, targetNetwork, {
      simulateOnly,
    });
    const warnings = [...(prepared.warnings ?? [])];
    if (simulateOnly && hasKeys && budget.reason) {
      warnings.unshift(budget.reason);
    }

    const forceSimulatedArc = simulateOnly || prepared.morse.mode !== "live";
    if (!simulateOnly && prepared.morse.mode !== "live") {
      warnings.push(
        "Skipped live Arc settlement because Morse/Walrus live upload did not complete."
      );
    }

    const arcResult = await sendArcReceipt(
      {
        sha256: prepared.sha256,
        walrusBlobId: prepared.morse.walrusBlobId,
        morseEntryId: prepared.morse.morseEntryId,
      },
      prepared.arcTxRequest.network,
      { simulateOnly: forceSimulatedArc }
    );

    const receipt = await finalizeSealRun({
      llmMode: prepared.llmMode,
      payload: prepared.payload,
      sha256: prepared.sha256,
      morse: prepared.morse,
      arcResult,
      warnings,
    });

    return NextResponse.json(receipt, { status: 200 });
  } catch (err) {
    if (err instanceof ArcSettlementError) {
      console.error(`[api/seal] arc error requestId=${requestId}`, err);
      return NextResponse.json(
        {
          error: err.message,
          ...(err.arcTxHash
            ? {
                arcTxHash: err.arcTxHash,
                arcExplorerUrl: err.arcExplorerUrl,
              }
            : {}),
          requestId,
        },
        { status: err.timedOut ? 504 : 502 }
      );
    }
    console.error(`[api/seal] requestId=${requestId}`, err);
    return NextResponse.json(
      { error: "Failed to seal agent output", requestId },
      { status: 500 }
    );
  }
}
