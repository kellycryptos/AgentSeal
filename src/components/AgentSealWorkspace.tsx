"use client";

import { useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import type { PromptPreset } from "@/lib/presets";
import type { SealReceipt, VerifyResult } from "@/lib/types";
import { MarkdownContent } from "./MarkdownContent";

interface AgentSealWorkspaceProps {
  presets: PromptPreset[];
  initialReceipt: SealReceipt;
}

const PIPELINE_STEPS = [
  "Agent Run",
  "Morse / Walrus v1",
  "Arc USDC Seal",
  "Morse Rev #2 Link",
] as const;

function truncateMiddle(value: string, head = 12, tail = 10): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard unavailable in restricted context
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={`Copy ${label}`}
      title={copied ? `Copied ${label}` : `Copy ${label}`}
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-white/10 text-zinc-400 transition hover:border-white/25 hover:text-zinc-100"
    >
      {copied ? (
        <Check className="h-3 w-3 text-emerald-400" />
      ) : (
        <Copy className="h-3 w-3" />
      )}
    </button>
  );
}

export function AgentSealWorkspace({
  presets,
  initialReceipt,
}: AgentSealWorkspaceProps) {
  const [prompt, setPrompt] = useState(presets[0]?.prompt ?? "");
  const [activePresetId, setActivePresetId] = useState<string | undefined>(
    presets[0]?.id
  );
  const [receipt, setReceipt] = useState<SealReceipt>(initialReceipt);
  const [verifyQuery, setVerifyQuery] = useState(initialReceipt.arcTxHash);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  const [tamperDraft, setTamperDraft] = useState<string | null>(null);
  const [isSealing, setIsSealing] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function executeSeal(targetPrompt: string, presetId?: string) {
    if (!targetPrompt.trim() || isSealing) return;
    setIsSealing(true);
    setErrorMessage(null);
    setVerifyResult(null);
    setTamperDraft(null);

    try {
      const res = await fetch("/api/seal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: targetPrompt, presetId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(data?.error || "Failed to seal prompt.");
        return;
      }
      const nextReceipt = data as SealReceipt;
      setReceipt(nextReceipt);
      setVerifyQuery(nextReceipt.arcTxHash);
    } catch {
      setErrorMessage("Network error while sealing output.");
    } finally {
      setIsSealing(false);
    }
  }

  async function executeVerify(targetQuery: string, tamperedAnswer?: string) {
    const trimmed = targetQuery.trim();
    if (!trimmed || isVerifying) return;
    setIsVerifying(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          tamperedAnswer !== undefined
            ? { query: trimmed, tamperedAnswer }
            : { query: trimmed }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(data?.error || "Verification request failed.");
        return;
      }
      setVerifyResult(data as VerifyResult);
    } catch {
      setErrorMessage("Network error while verifying seal.");
    } finally {
      setIsVerifying(false);
    }
  }

  function handlePresetClick(preset: PromptPreset) {
    setPrompt(preset.prompt);
    setActivePresetId(preset.id);
    setErrorMessage(null);
  }

  function handleSimulateTamper() {
    const baseAnswer = receipt.payload.answer;
    const mutated = baseAnswer.endsWith(".")
      ? `${baseAnswer.slice(0, -1)}!`
      : `${baseAnswer} `;
    setTamperDraft(mutated);
    void executeVerify(verifyQuery, mutated);
  }

  function handleRestoreAuthentic() {
    setTamperDraft(null);
    void executeVerify(verifyQuery);
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-4 sm:px-6 sm:py-5">
      {/* Minimal Header */}
      <header className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-white/5">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-zinc-100">
            AgentSeal
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-0.5 font-mono text-[11px] text-zinc-300">
            Arc {receipt.arcNetwork === "mainnet" ? "Mainnet" : "Testnet"} ·{" "}
            {receipt.arcChainId}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              receipt.mode === "live"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                receipt.mode === "live" ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {receipt.mode === "live" ? "Live" : "Demo Mode"}
          </span>
        </div>
      </header>

      {errorMessage && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
          {errorMessage}
        </div>
      )}

      {/* 2-Pane Studio Workspace */}
      <main className="grid flex-1 gap-4 lg:grid-cols-12">
        {/* Left Pane: Prompt + Presets + Verify & Break Inspector */}
        <section className="flex flex-col gap-4 lg:col-span-5">
          <div className="rounded-xl border border-white/10 bg-[#101217] p-4">
            <div className="mb-3 flex flex-wrap gap-1.5">
              {presets.map((preset) => {
                const isActive = activePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePresetClick(preset)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                      isActive
                        ? "border-white/25 bg-white/10 text-white"
                        : "border-white/10 bg-white/[0.02] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <textarea
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setActivePresetId(undefined);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void executeSeal(prompt, activePresetId);
                }
              }}
              rows={5}
              aria-label="Agent prompt"
              placeholder="Enter prompt..."
              className="w-full resize-none rounded-lg border border-white/10 bg-[#090a0d] p-3 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
            />

            <div className="mt-3 flex items-center justify-end">
              <button
                type="button"
                onClick={() => void executeSeal(prompt, activePresetId)}
                disabled={isSealing || prompt.trim().length < 3}
                className="inline-flex items-center gap-2 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSealing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Sealing...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    Run &amp; Seal
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 1-Click Verify Seal + Break & Verify Tamper Inspector */}
          <div className="rounded-xl border border-white/10 bg-[#101217] p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wider text-zinc-300">
                Verify Seal
              </span>
              <span className="font-mono text-[11px] text-zinc-400">
                Arc {receipt.arcChainId} ⇄ Walrus
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={verifyQuery}
                title={verifyQuery}
                onChange={(e) => setVerifyQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setTamperDraft(null);
                    void executeVerify(verifyQuery);
                  }
                }}
                aria-label="Arc txHash or Morse entryId"
                placeholder="0x... Arc txHash or Morse entryId"
                className="min-w-0 flex-1 text-ellipsis rounded-lg border border-white/10 bg-[#090a0d] px-3 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setTamperDraft(null);
                  void executeVerify(verifyQuery);
                }}
                disabled={isVerifying || verifyQuery.trim().length < 6}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white/10 disabled:opacity-50"
              >
                {isVerifying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Verify
              </button>
            </div>

            {verifyResult && (
              <div className="mt-3 rounded-lg border border-white/10 bg-[#090a0d] p-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-zinc-400">Arc Tx Hash</div>
                    {verifyResult.arcTxHash ? (
                      <a
                        href={verifyResult.arcExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs text-zinc-200 hover:underline"
                      >
                        {truncateMiddle(verifyResult.arcTxHash, 8, 6)}
                        <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" />
                      </a>
                    ) : (
                      <div className="mt-0.5 font-mono text-xs text-zinc-400">
                        —
                      </div>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="text-[11px] text-zinc-400">
                      Walrus / Morse
                    </div>
                    <div className="mt-0.5 truncate font-mono text-xs text-zinc-200">
                      {verifyResult.walrusBlobId
                        ? truncateMiddle(verifyResult.walrusBlobId, 10, 6)
                        : "—"}
                    </div>
                  </div>

                  <div className="flex items-center sm:justify-end">
                    {verifyResult.verified ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        VERIFIED
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/15 px-2.5 py-1 text-xs font-semibold text-red-300">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        {verifyResult.status === "not_found"
                          ? "NOT FOUND"
                          : "TAMPERED"}
                      </span>
                    )}
                  </div>
                </div>

                {verifyResult.onChainSha256 && (
                  <div className="mt-3 space-y-1 border-t border-white/10 pt-2.5 font-mono text-[11px] text-zinc-300">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-400">Arc Calldata SHA-256</span>
                      <span className="truncate text-zinc-200">
                        {truncateMiddle(verifyResult.onChainSha256, 14, 12)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-400">Recomputed SHA-256</span>
                      <span
                        className={`truncate ${
                          verifyResult.hashMatches
                            ? "text-emerald-300"
                            : "text-red-300"
                        }`}
                      >
                        {truncateMiddle(verifyResult.recomputedSha256, 14, 12)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-400">2-Way Morse Rev #2</span>
                      <span
                        className={
                          verifyResult.bidirectionalLock
                            ? "text-emerald-300"
                            : "text-zinc-400"
                        }
                      >
                        {verifyResult.bidirectionalLock ? "Locked" : "—"}
                      </span>
                    </div>
                  </div>
                )}

                {verifyResult.status !== "not_found" && (
                  <div className="mt-3 border-t border-white/10 pt-2.5">
                    {tamperDraft !== null && (
                      <textarea
                        value={tamperDraft}
                        onChange={(e) => {
                          const next = e.target.value;
                          setTamperDraft(next);
                          void executeVerify(verifyQuery, next);
                        }}
                        rows={3}
                        aria-label="Tampered answer payload"
                        className="mb-2 w-full resize-none rounded border border-red-500/30 bg-[#101217] p-2 font-mono text-[11px] text-red-200 focus:outline-none"
                      />
                    )}
                    <div className="flex items-center justify-between gap-2">
                      {tamperDraft === null ? (
                        <button
                          type="button"
                          onClick={handleSimulateTamper}
                          disabled={isVerifying}
                          className="inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                        >
                          <Zap className="h-3 w-3" />
                          Simulate 1-Char Tamper
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleRestoreAuthentic}
                          disabled={isVerifying}
                          className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Restore Authentic
                        </button>
                      )}
                      {verifyResult.reason && !verifyResult.verified && (
                        <span className="truncate text-[11px] text-red-300/90">
                          {verifyResult.reason}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right Pane: 4-Step Pipeline + Sealed Output + Receipt Box */}
        <section className="flex flex-col gap-4 lg:col-span-7">
          {/* 4-Step Two-Way Lock Pipeline */}
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[#101217] p-2.5 sm:grid-cols-4">
            {PIPELINE_STEPS.map((step, idx) => (
              <div
                key={step}
                className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-[#090a0d] px-2.5 py-1.5"
              >
                {isSealing ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-zinc-300" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                )}
                <div className="min-w-0">
                  <div className="font-mono text-[10px] text-zinc-400">
                    0{idx + 1}
                  </div>
                  <div className="truncate text-[11px] font-medium text-zinc-200">
                    {step}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Sealed Output */}
          <div className="rounded-xl border border-white/10 bg-[#101217] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5">
              <span className="text-xs font-medium uppercase tracking-wider text-zinc-300">
                Answer
              </span>
              <span className="font-mono text-[11px] text-zinc-400">
                {receipt.payload.metadata.provider} /{" "}
                {receipt.payload.metadata.model}
              </span>
            </div>

            <MarkdownContent content={receipt.payload.answer} variant="answer" />

            <div className="mt-4 border-t border-white/10 pt-3">
              <div className="mb-2 text-xs font-medium uppercase tracking-wider text-zinc-300">
                Reasoning
              </div>
              <MarkdownContent
                content={receipt.payload.reasoning}
                variant="reasoning"
              />
            </div>
          </div>

          {/* Receipt Box */}
          <div className="rounded-xl border border-white/10 bg-[#101217] p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-300">
                  Receipt Box
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  <Link2 className="h-2.5 w-2.5 text-emerald-400" />
                  2-Way Lock
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTamperDraft(null);
                  setVerifyQuery(receipt.arcTxHash);
                  void executeVerify(receipt.arcTxHash);
                }}
                disabled={isVerifying}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Verify Seal
              </button>
            </div>

            <div className="grid gap-px overflow-hidden rounded-lg border border-white/10 bg-white/[0.07] text-xs sm:grid-cols-2">
              <div className="flex items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Arc Tx</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <a
                    href={receipt.arcExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 truncate font-mono text-zinc-200 hover:underline"
                  >
                    {truncateMiddle(receipt.arcTxHash, 8, 6)}
                    <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" />
                  </a>
                  <CopyButton value={receipt.arcTxHash} label="Arc Tx" />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Walrus v1 Blob</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <a
                    href={receipt.walrusUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 truncate font-mono text-zinc-200 hover:underline"
                  >
                    {truncateMiddle(receipt.walrusBlobId, 10, 6)}
                    <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" />
                  </a>
                  <CopyButton
                    value={receipt.walrusBlobId}
                    label="Walrus v1 Blob"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Morse Entry</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-zinc-200">
                    {truncateMiddle(receipt.morseEntryId, 10, 6)}
                  </span>
                  <CopyButton
                    value={receipt.morseEntryId}
                    label="Morse Entry"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Morse Rev #2</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <a
                    href={receipt.morseRevision2Url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 truncate font-mono text-emerald-300 hover:underline"
                  >
                    {truncateMiddle(receipt.morseRevision2BlobId, 10, 6)}
                    <ExternalLink className="h-3 w-3 shrink-0 text-emerald-400/80" />
                  </a>
                  <CopyButton
                    value={receipt.morseRevision2BlobId}
                    label="Morse Rev #2"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">SHA-256</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-zinc-200">
                    {truncateMiddle(receipt.sha256, 10, 8)}
                  </span>
                  <CopyButton value={receipt.sha256} label="SHA-256" />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Calldata</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-[11px] text-zinc-300">
                    {truncateMiddle(receipt.calldataMemo, 14, 8)}
                  </span>
                  <CopyButton value={receipt.calldataMemo} label="Calldata" />
                </div>
              </div>
            </div>

            {receipt.warnings && receipt.warnings.length > 0 && (
              <div className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-300/90">
                {receipt.warnings.join(" ")}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
