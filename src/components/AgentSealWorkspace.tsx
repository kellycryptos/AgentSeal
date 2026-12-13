"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Database,
  ExternalLink,
  History,
  Link2,
  Loader2,
  Lock,
  LockOpen,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wallet,
  Zap,
} from "lucide-react";
import {
  DEFAULT_NETWORK_CONFIGS,
  getArcExplorerTxUrlForNetwork,
  type NetworkRuntimeConfig,
  VERIFIED_MAINNET_PROOF,
} from "@/lib/networks";
import type { PromptPreset } from "@/lib/presets";
import type {
  ChainNetwork,
  ExecutionMode,
  PreparedSealResponse,
  SealReceipt,
  VerifyResult,
} from "@/lib/types";
import {
  type Eip1193Provider,
  getEthereumProvider,
  sendArcSealTransaction,
} from "@/lib/wallet-client";
import { Footer } from "./Footer";
import { MarkdownContent } from "./MarkdownContent";

export type ExecutionPath = "demo" | "wallet";

interface AgentSealWorkspaceProps {
  presets: PromptPreset[];
  initialReceipt: SealReceipt;
  sampleReceipts?: Record<ChainNetwork, SealReceipt>;
  networkConfigs?: Record<ChainNetwork, NetworkRuntimeConfig>;
  embedded?: boolean;
  network?: ChainNetwork;
  onNetworkChange?: (network: ChainNetwork) => void;
  executionPath?: ExecutionPath;
  onExecutionPathChange?: (path: ExecutionPath) => void;
  walletAddress?: string | null;
  walletChainId?: number | null;
  activeProvider?: Eip1193Provider | null;
  isConnectingWallet?: boolean;
  isSwitchingNetwork?: boolean;
  onConnectWallet?: () => void;
  onDisconnectWallet?: () => void;
  onSwitchWalletNetwork?: () => void;
  onWalletChainSynced?: (chainId: number) => void;
  externalVerifyRequest?: {
    query: string;
    network: ChainNetwork;
    nonce: number;
  } | null;
}

const PIPELINE_STEPS = [
  "Agent Run",
  "Morse / Walrus v1",
  "Arc USDC Seal",
  "Morse Rev #2 Link",
] as const;

type OutputTab = "answer" | "reasoning" | "json";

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

function LayerPill({ label, mode }: { label: string; mode: ExecutionMode }) {
  const isLive = mode === "live";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] ${
        isLive
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-white/10 bg-white/[0.03] text-zinc-400"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isLive ? "bg-emerald-400" : "bg-amber-400"
        }`}
      />
      {label}
    </span>
  );
}

export function AgentSealWorkspace({
  presets,
  initialReceipt,
  sampleReceipts,
  networkConfigs = DEFAULT_NETWORK_CONFIGS,
  embedded = false,
  network: controlledNetwork,
  onNetworkChange,
  executionPath: controlledExecutionPath,
  onExecutionPathChange,
  walletAddress = null,
  walletChainId = null,
  activeProvider = null,
  isConnectingWallet = false,
  isSwitchingNetwork = false,
  onConnectWallet,
  onDisconnectWallet,
  onSwitchWalletNetwork,
  onWalletChainSynced,
  externalVerifyRequest = null,
}: AgentSealWorkspaceProps) {
  const [internalNetwork, setInternalNetwork] = useState<ChainNetwork>(
    initialReceipt.arcNetwork
  );
  const [internalExecutionPath, setInternalExecutionPath] =
    useState<ExecutionPath>("demo");

  const activeNetwork = controlledNetwork ?? internalNetwork;
  const executionPath = controlledExecutionPath ?? internalExecutionPath;

  const setActiveNetwork = (next: ChainNetwork) => {
    if (onNetworkChange) onNetworkChange(next);
    else setInternalNetwork(next);
  };

  const setExecutionPath = (next: ExecutionPath) => {
    if (onExecutionPathChange) onExecutionPathChange(next);
    else setInternalExecutionPath(next);
  };

  const activeNetworkConfig = networkConfigs[activeNetwork];
  const isWalletConnected = Boolean(walletAddress);
  const isWalletModeActive = executionPath === "wallet" && isWalletConnected;
  const isWrongNetwork =
    isWalletConnected &&
    walletChainId !== null &&
    walletChainId !== activeNetworkConfig.arcChainId;

  const [prompt, setPrompt] = useState(presets[0]?.prompt ?? "");
  const [activePresetId, setActivePresetId] = useState<string | undefined>(
    presets[0]?.id
  );
  const [receipt, setReceipt] = useState<SealReceipt>(initialReceipt);
  const [hasCustomSeal, setHasCustomSeal] = useState(false);
  const [history, setHistory] = useState<SealReceipt[]>([initialReceipt]);
  const [verifyQuery, setVerifyQuery] = useState(initialReceipt.arcTxHash);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  const [tamperDraft, setTamperDraft] = useState<string | null>(null);
  const [outputTab, setOutputTab] = useState<OutputTab>("answer");
  const [showApiDrawer, setShowApiDrawer] = useState(false);
  const [origin, setOrigin] = useState("https://agentsealpro.vercel.app");
  const [isSealing, setIsSealing] = useState(false);
  const [activeSealStep, setActiveSealStep] = useState<number>(-1);
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const lastVerifyNonceRef = useRef<number | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  // Keep untouched sample receipt synced with active network
  useEffect(() => {
    if (hasCustomSeal || !sampleReceipts) return;
    const nextSample = sampleReceipts[activeNetwork];
    if (!nextSample || nextSample.arcTxHash === receipt.arcTxHash) return;
    setReceipt(nextSample);
    if (
      externalVerifyRequest &&
      externalVerifyRequest.network === activeNetwork &&
      externalVerifyRequest.nonce !== lastVerifyNonceRef.current
    ) {
      return;
    }
    setVerifyQuery(nextSample.arcTxHash);
    setVerifyResult(null);
    setTamperDraft(null);
    setHistory((prev) =>
      prev.length <= 1
        ? [nextSample]
        : [nextSample, ...prev.filter((item) => item.arcTxHash !== nextSample.arcTxHash)]
    );
  }, [
    activeNetwork,
    hasCustomSeal,
    sampleReceipts,
    receipt.arcTxHash,
    externalVerifyRequest,
  ]);

  useEffect(() => {
    if (
      !externalVerifyRequest ||
      externalVerifyRequest.nonce === lastVerifyNonceRef.current
    ) {
      return;
    }
    lastVerifyNonceRef.current = externalVerifyRequest.nonce;
    setTamperDraft(null);
    setVerifyQuery(externalVerifyRequest.query);
    void executeVerify(
      externalVerifyRequest.query,
      undefined,
      externalVerifyRequest.network
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalVerifyRequest]);

  useEffect(() => {
    if (!isSealing) {
      setActiveSealStep(-1);
      return;
    }
    if (isWalletModeActive) {
      return;
    }
    setActiveSealStep(0);
    const timers = [
      setTimeout(() => setActiveSealStep(1), 900),
      setTimeout(() => setActiveSealStep(2), 2600),
      setTimeout(() => setActiveSealStep(3), 4500),
    ];
    return () => timers.forEach(clearTimeout);
  }, [isSealing, isWalletModeActive]);

  function applySealedReceipt(nextReceipt: SealReceipt) {
    setHasCustomSeal(true);
    setReceipt(nextReceipt);
    setVerifyQuery(nextReceipt.arcTxHash);
    setHistory((prev) =>
      [
        nextReceipt,
        ...prev.filter((item) => item.arcTxHash !== nextReceipt.arcTxHash),
      ].slice(0, 5)
    );
  }

  async function executeWalletSeal(
    targetPrompt: string,
    fromAddress: string,
    presetId?: string
  ) {
    const provider = activeProvider ?? getEthereumProvider();
    if (!provider) {
      setErrorMessage(
        "Browser wallet unavailable. Reconnect wallet or switch to Server-Side mode."
      );
      return;
    }

    setActiveSealStep(0);
    const prepRes = await fetch("/api/seal/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: targetPrompt,
        presetId,
        network: activeNetwork,
      }),
    });
    const prepData = await prepRes.json();
    if (!prepRes.ok) {
      setErrorMessage(prepData?.error || "Failed to prepare seal.");
      return;
    }

    const prepared = prepData as PreparedSealResponse;
    if (prepared.morse.mode !== "live" || !prepared.arcTxRequest.to) {
      setErrorMessage(
        "Live Morse storage or Arc recipient is unavailable; blocked wallet payment to protect your USDC."
      );
      return;
    }

    setActiveSealStep(2);

    const arcTxHash = await sendArcSealTransaction(
      provider,
      fromAddress,
      prepared.arcTxRequest
    );
    onWalletChainSynced?.(prepared.arcTxRequest.chainId);

    setActiveSealStep(3);
    const finRes = await fetch("/api/seal/finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prepareToken: prepared.prepareToken,
        network: prepared.arcTxRequest.network,
        llmMode: prepared.llmMode,
        payload: prepared.payload,
        morse: prepared.morse,
        arcTxHash,
        warnings: prepared.warnings,
      }),
    });
    const finData = await finRes.json();
    if (!finRes.ok) {
      setVerifyQuery(arcTxHash);
      setErrorMessage(
        `${finData?.error || "Failed to finalize seal."} (Arc Tx: ${arcTxHash})`
      );
      return;
    }

    applySealedReceipt(finData as SealReceipt);
  }

  async function executeSeal(targetPrompt: string, presetId?: string) {
    if (!targetPrompt.trim() || isSealing) return;
    setIsSealing(true);
    setErrorMessage(null);
    setVerifyResult(null);
    setTamperDraft(null);

    try {
      if (isWalletModeActive && walletAddress) {
        await executeWalletSeal(targetPrompt, walletAddress, presetId);
        return;
      }

      const res = await fetch("/api/seal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: targetPrompt,
          presetId,
          network: activeNetwork,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (typeof data?.arcTxHash === "string") {
          setVerifyQuery(data.arcTxHash);
        }
        setErrorMessage(data?.error || "Failed to seal prompt.");
        return;
      }
      applySealedReceipt(data as SealReceipt);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Network error while sealing output."
      );
    } finally {
      setIsSealing(false);
    }
  }

  async function executeVerify(
    targetQuery: string,
    tamperedAnswer?: string,
    networkOverride?: ChainNetwork
  ) {
    const trimmed = targetQuery.trim();
    if (!trimmed || isVerifying) return;
    setIsVerifying(true);
    setErrorMessage(null);
    const targetNetwork = networkOverride ?? activeNetwork;

    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          tamperedAnswer !== undefined
            ? { query: trimmed, tamperedAnswer, network: targetNetwork }
            : { query: trimmed, network: targetNetwork }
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
    const baseAnswer = verifyResult?.payload?.answer ?? receipt.payload.answer;
    const mutated = baseAnswer.endsWith(".")
      ? `${baseAnswer.slice(0, -1)}!`
      : `${baseAnswer} `;
    setTamperDraft(mutated);
    void executeVerify(verifyQuery, mutated, verifyResult?.arcNetwork);
  }

  function handleRestoreAuthentic() {
    setTamperDraft(null);
    void executeVerify(verifyQuery, undefined, verifyResult?.arcNetwork);
  }

  function handleVerifyMainnetExample() {
    if (activeNetwork !== "mainnet") {
      setActiveNetwork("mainnet");
    }
    setTamperDraft(null);
    setVerifyQuery(VERIFIED_MAINNET_PROOF.arcTxHash);
    void executeVerify(VERIFIED_MAINNET_PROOF.arcTxHash, undefined, "mainnet");
  }

  function handleSelectHistory(item: SealReceipt) {
    setHasCustomSeal(true);
    setReceipt(item);
    setPrompt(item.payload.prompt);
    setActivePresetId(item.payload.metadata.presetId);
    setVerifyQuery(item.arcTxHash);
    setVerifyResult(null);
    setTamperDraft(null);
  }

  const isTampered = verifyResult !== null && !verifyResult.verified;
  const isVerified = verifyResult !== null && verifyResult.verified;
  const receiptExplorerUrl = getArcExplorerTxUrlForNetwork(
    receipt.arcTxHash,
    receipt.arcNetwork,
    networkConfigs[receipt.arcNetwork].arcExplorerBaseUrl
  );

  const curlSealSnippet = `curl -s -X POST ${origin}/api/seal -H "Content-Type: application/json" -d '{"prompt":"Summarize Arc USDC finality","network":"${activeNetwork}"}'`;
  const curlVerifySnippet = `curl -s "${origin}/api/verify?query=${receipt.arcTxHash}&network=${receipt.arcNetwork}"`;

  return (
    <div
      className={
        embedded
          ? "flex w-full min-w-0 flex-col"
          : "mx-auto flex min-h-screen w-full max-w-6xl flex-col overflow-x-clip px-3.5 py-4 sm:px-6 sm:py-5"
      }
    >
      {/* Workspace Header / Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {!embedded && (
            <>
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-blue-500/30 bg-blue-500/10">
                <ShieldCheck className="h-4 w-4 text-blue-400" />
              </div>
              <span className="text-sm font-semibold tracking-tight text-zinc-100">
                AgentSeal
              </span>
            </>
          )}

          {/* Network Selector (Testnet / Mainnet) */}
          <div
            role="group"
            aria-label="Workspace network selector"
            className="inline-flex items-center rounded-lg border border-white/10 bg-[#090a0d] p-0.5"
          >
            {(["testnet", "mainnet"] as const).map((net) => {
              const selected = activeNetwork === net;
              return (
                <button
                  key={net}
                  type="button"
                  onClick={() => setActiveNetwork(net)}
                  className={`rounded-md px-2.5 py-0.5 font-mono text-[11px] font-medium transition ${
                    selected
                      ? net === "mainnet"
                        ? "bg-emerald-500/20 text-emerald-200"
                        : "bg-white/12 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {net === "mainnet" ? "Mainnet" : "Testnet"}
                </button>
              );
            })}
          </div>

          {/* Active Network Badge */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] ${
              activeNetwork === "mainnet"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                activeNetwork === "mainnet" ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {activeNetworkConfig.arcChainName} ·{" "}
            {activeNetworkConfig.arcChainId}
          </span>

          {/* Active Payment Mode Badge */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
              isWalletModeActive
                ? "border-blue-500/35 bg-blue-500/12 text-blue-200"
                : "border-white/10 bg-white/[0.03] text-zinc-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isWalletModeActive ? "bg-blue-400" : "bg-zinc-400"
              }`}
            />
            {isWalletModeActive && walletAddress
              ? `Wallet · ${truncateMiddle(walletAddress, 6, 4)}`
              : "Server-Side"}
          </span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <LayerPill label="LLM" mode={receipt.llmMode} />
          <LayerPill label="Morse" mode={receipt.morseMode} />
          <LayerPill label="Arc" mode={receipt.arcMode} />
          <button
            type="button"
            onClick={() => setShowApiDrawer((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition ${
              showApiDrawer
                ? "border-blue-500/40 bg-blue-500/15 text-white"
                : "border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/25 hover:text-white"
            }`}
          >
            <Terminal className="h-3 w-3" />
            API
          </button>
        </div>
      </div>

      {/* Wrong Wallet Network Prompt */}
      {isWrongNetwork && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Wallet connected to chain{" "}
              <span className="font-mono font-semibold">{walletChainId}</span>.
              Switch to{" "}
              <span className="font-semibold">
                {activeNetworkConfig.arcChainName} (
                {activeNetworkConfig.arcChainId})
              </span>{" "}
              for wallet payments.
            </span>
          </div>
          {onSwitchWalletNetwork && (
            <button
              type="button"
              onClick={onSwitchWalletNetwork}
              disabled={isSwitchingNetwork}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1 font-mono text-[11px] font-medium text-amber-100 transition hover:bg-amber-500/30 disabled:opacity-60"
            >
              {isSwitchingNetwork
                ? "Switching..."
                : `Switch to ${activeNetworkConfig.label}`}
            </button>
          )}
        </div>
      )}

      {/* Collapsible DX / AX Endpoint Strip */}
      {showApiDrawer && (
        <div className="mb-4 grid min-w-0 gap-2 rounded-xl border border-white/10 bg-[#101219] p-3 sm:grid-cols-2">
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#0a0a0f] px-3 py-2">
            <div className="min-w-0">
              <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                POST /api/seal
              </div>
              <div className="truncate font-mono text-[11px] text-zinc-200">
                {curlSealSnippet}
              </div>
            </div>
            <CopyButton value={curlSealSnippet} label="seal cURL" />
          </div>
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#0a0a0f] px-3 py-2">
            <div className="min-w-0">
              <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                GET /api/verify
              </div>
              <div className="truncate font-mono text-[11px] text-zinc-200">
                {curlVerifySnippet}
              </div>
            </div>
            <CopyButton value={curlVerifySnippet} label="verify cURL" />
          </div>
        </div>
      )}

      {/* Interactive Two-Way Cryptographic Lock Graph */}
      <section className="bg-hairline-grid relative mb-4 overflow-hidden rounded-2xl border border-white/10 bg-[#0d0f16] px-4 py-4 sm:px-5 sm:py-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {embedded ? (
            <h3 className="text-sm font-semibold tracking-tight text-zinc-100 sm:text-base">
              Two-Way Cryptographic Lock
            </h3>
          ) : (
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
              Every AI run, cryptographically locked.
            </h1>
          )}
          <div className="flex items-center gap-2 font-mono text-[11px]">
            {isSealing ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-amber-300">
                <Loader2 className="h-3 w-3 animate-spin" />
                {isWalletModeActive && activeSealStep === 2
                  ? "Confirm in Wallet"
                  : "Sealing 2-Way Lock"}
              </span>
            ) : isTampered ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/35 bg-red-500/15 px-2.5 py-0.5 text-red-300">
                <LockOpen className="h-3 w-3" />
                Hash Mismatch · Tampered
              </span>
            ) : isVerified ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-emerald-300">
                <Lock className="h-3 w-3" />
                {verifyResult.isSimulated
                  ? "Demo Proof Verified"
                  : verifyResult.bidirectionalLock
                    ? "2-Way Proof Verified"
                    : "Arc Proof Verified · Rev #2 Unlinked"}
              </span>
            ) : receipt.mode === "demo" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-zinc-300">
                <ArrowLeftRight className="h-3 w-3 text-amber-400" />
                Simulated Demo Lock
              </span>
            ) : receipt.morseRevision2Status === "failed" ||
              !receipt.morseRevision2BlobId ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-amber-300">
                <AlertTriangle className="h-3 w-3" />
                1-Way Arc Lock · Rev #2 Unlinked
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-zinc-300">
                <ArrowLeftRight className="h-3 w-3 text-emerald-400" />
                Walrus ⇄ Arc Locked
              </span>
            )}
          </div>
        </div>

        {/* 3-Node Live Lock Graph */}
        <div className="grid min-w-0 items-center gap-2.5 md:grid-cols-11">
          {/* Walrus + Morse Node */}
          <div
            className={`min-w-0 rounded-xl border bg-[#090a0d]/90 px-3.5 py-2.5 transition md:col-span-4 ${
              isTampered
                ? "border-red-500/30"
                : receipt.morseMode === "live"
                  ? "border-emerald-500/30"
                  : "border-white/10"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <Database className="h-3.5 w-3.5 text-sky-400" />
                Walrus / Morse
              </span>
              <span className="font-mono text-[10px] text-zinc-400">
                {receipt.morseNetwork} · v1 + Rev #2
              </span>
            </div>
            <div className="mt-1.5 truncate font-mono text-[11px] text-zinc-300">
              {truncateMiddle(receipt.walrusBlobId, 12, 8)}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
              {truncateMiddle(receipt.morseEntryId, 14, 10)}
            </div>
          </div>

          {/* Left Connector */}
          <div className="hidden items-center justify-center md:col-span-1 md:flex">
            <div
              className={`h-[1px] w-full ${
                isSealing
                  ? "animate-pulse bg-amber-400/70"
                  : isTampered
                    ? "bg-red-500/60"
                    : "bg-emerald-500/45"
              }`}
            />
          </div>

          {/* Center SHA-256 Digest Lock */}
          <div
            className={`flex min-w-0 items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition md:col-span-2 md:flex-col md:items-center md:text-center ${
              isSealing
                ? "border-amber-500/40 bg-amber-500/10"
                : isTampered
                  ? "border-red-500/45 bg-red-500/10"
                  : "border-emerald-500/35 bg-emerald-500/[0.08]"
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-zinc-100">
              {isSealing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
              ) : isTampered ? (
                <ShieldAlert className="h-3.5 w-3.5 text-red-400" />
              ) : (
                <Lock className="h-3.5 w-3.5 text-emerald-400" />
              )}
              SHA-256
            </span>
            <span className="font-mono text-[10px] text-zinc-300">
              {truncateMiddle(receipt.sha256, 8, 6)}
            </span>
          </div>

          {/* Right Connector */}
          <div className="hidden items-center justify-center md:col-span-1 md:flex">
            <div
              className={`h-[1px] w-full ${
                isSealing
                  ? "animate-pulse bg-amber-400/70"
                  : isTampered
                    ? "bg-red-500/60"
                    : "bg-emerald-500/45"
              }`}
            />
          </div>

          {/* Arc USDC Settlement Node */}
          <div
            className={`min-w-0 rounded-xl border bg-[#090a0d]/90 px-3.5 py-2.5 transition md:col-span-3 ${
              isTampered
                ? "border-red-500/30"
                : receipt.arcMode === "live"
                  ? "border-emerald-500/30"
                  : "border-white/10"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <Coins className="h-3.5 w-3.5 text-emerald-400" />
                Arc USDC
              </span>
              <span className="font-mono text-[10px] text-zinc-400">
                Calldata
              </span>
            </div>
            <div className="mt-1.5 truncate font-mono text-[11px] text-zinc-300">
              {truncateMiddle(receipt.arcTxHash, 10, 8)}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
              {receipt.arcNetwork === "mainnet" ? "Mainnet" : "Testnet"} · Chain{" "}
              {receipt.arcChainId}
            </div>
          </div>
        </div>
      </section>

      {errorMessage && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
          {errorMessage}
        </div>
      )}

      {/* 2-Pane Studio Workspace */}
      <div className="grid min-w-0 flex-1 gap-4 lg:grid-cols-12">
        {/* Left Pane: Prompt + Presets + Verify & Break Inspector */}
        <section className="flex min-w-0 flex-col gap-4 lg:col-span-5">
          <div className="min-w-0 rounded-xl border border-white/10 bg-[#101217] p-4">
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
              id="agent-prompt"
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

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
              {/* Payment Path Selector */}
              <div
                role="group"
                aria-label="Payment mode selector"
                className="inline-flex flex-wrap items-center rounded-lg border border-white/10 bg-[#090a0d] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setExecutionPath("demo")}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    !isWalletModeActive
                      ? "bg-white/12 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Server-Side
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isWalletConnected) {
                      setExecutionPath("wallet");
                    } else {
                      onConnectWallet?.();
                    }
                  }}
                  disabled={isConnectingWallet}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    isWalletModeActive
                      ? "bg-blue-500/25 text-blue-200"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Wallet className="h-3 w-3" />
                  {isWalletConnected
                    ? `Wallet (${activeNetworkConfig.receiptUsdc} USDC)`
                    : isConnectingWallet
                      ? "Connecting..."
                      : "Connect Wallet to Pay"}
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                {isWalletConnected && onDisconnectWallet && (
                  <button
                    type="button"
                    onClick={onDisconnectWallet}
                    className="font-mono text-[10px] text-zinc-500 transition hover:text-zinc-300"
                  >
                    Disconnect
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void executeSeal(prompt, activePresetId)}
                  disabled={isSealing || prompt.trim().length < 3}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSealing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Sealing...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      {isWalletModeActive
                        ? `Pay ${activeNetworkConfig.receiptUsdc} USDC & Seal`
                        : "Run & Seal"}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* 1-Click Verify Seal + Break & Verify Tamper Inspector */}
          <div
            id="verify-seal"
            className="min-w-0 rounded-xl border border-white/10 bg-[#101217] p-4"
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-300">
                  Verify Seal
                </span>
                <button
                  type="button"
                  onClick={handleVerifyMainnetExample}
                  disabled={isVerifying}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  <ShieldCheck className="h-3 w-3" />
                  Verify on Mainnet
                </button>
              </div>
              <span className="font-mono text-[11px] text-zinc-400">
                {activeNetworkConfig.arcChainName} ({activeNetworkConfig.arcChainId}) ⇄ Walrus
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
                      verifyResult.isSimulated ? (
                        <span className="mt-0.5 inline-block font-mono text-xs text-zinc-300">
                          {truncateMiddle(verifyResult.arcTxHash, 8, 6)}
                        </span>
                      ) : (
                        <a
                          href={verifyResult.arcExplorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs text-zinc-200 hover:underline"
                        >
                          {truncateMiddle(verifyResult.arcTxHash, 8, 6)}
                          <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" />
                        </a>
                      )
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
                        {verifyResult.isSimulated ? "DEMO VERIFIED" : "VERIFIED"}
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
                      <span className="shrink-0 text-zinc-400">
                        Arc Calldata SHA-256
                      </span>
                      <span className="min-w-0 truncate text-right text-zinc-200">
                        {truncateMiddle(verifyResult.onChainSha256, 12, 10)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0 text-zinc-400">
                        Recomputed SHA-256
                      </span>
                      <span
                        className={`min-w-0 truncate text-right ${
                          verifyResult.hashMatches
                            ? "text-emerald-300"
                            : "text-red-300"
                        }`}
                      >
                        {truncateMiddle(verifyResult.recomputedSha256, 12, 10)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0 text-zinc-400">
                        2-Way Morse Rev #2
                      </span>
                      <span
                        className={
                          verifyResult.bidirectionalLock
                            ? verifyResult.isSimulated
                              ? "text-zinc-300"
                              : "text-emerald-300"
                            : "text-amber-300"
                        }
                      >
                        {verifyResult.bidirectionalLock
                          ? verifyResult.isSimulated
                            ? "Simulated"
                            : "Locked"
                          : "Not Linked"}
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
                          void executeVerify(
                            verifyQuery,
                            next,
                            verifyResult?.arcNetwork
                          );
                        }}
                        rows={3}
                        aria-label="Tampered answer payload"
                        className="mb-2 w-full resize-none rounded border border-red-500/30 bg-[#101217] p-2 font-mono text-[11px] text-red-200 focus:outline-none"
                      />
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {tamperDraft === null ? (
                        <button
                          type="button"
                          onClick={handleSimulateTamper}
                          disabled={isVerifying}
                          className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                        >
                          <Zap className="h-3 w-3" />
                          Simulate 1-Char Tamper
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleRestoreAuthentic}
                          disabled={isVerifying}
                          className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Restore Authentic
                        </button>
                      )}
                      {verifyResult.reason && !verifyResult.verified && (
                        <span className="text-[11px] leading-snug text-red-300/90">
                          {verifyResult.reason}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Session Sealed Runs Switcher */}
          {history.length > 1 && (
            <div className="min-w-0 rounded-xl border border-white/10 bg-[#101217] p-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-300">
                <History className="h-3.5 w-3.5 text-zinc-400" />
                Session Seals
              </div>
              <div className="space-y-1.5">
                {history.map((item) => {
                  const isCurrent = item.arcTxHash === receipt.arcTxHash;
                  return (
                    <button
                      key={item.arcTxHash}
                      type="button"
                      onClick={() => handleSelectHistory(item)}
                      className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                        isCurrent
                          ? "border-emerald-500/35 bg-emerald-500/10 text-zinc-100"
                          : "border-white/[0.06] bg-[#090a0d] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {item.payload.prompt}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] ${
                          item.arcNetwork === "mainnet"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-white/[0.06] text-zinc-400"
                        }`}
                      >
                        {item.arcNetwork === "mainnet" ? "Mainnet" : "Testnet"}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-zinc-400">
                        {truncateMiddle(item.arcTxHash, 6, 4)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right Pane: 4-Step Pipeline + Sealed Output + Receipt Box */}
        <section className="flex min-w-0 flex-col gap-4 lg:col-span-7">
          {/* 4-Step Two-Way Lock Pipeline */}
          <div className="grid min-w-0 grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[#101217] p-2.5 sm:grid-cols-4">
            {PIPELINE_STEPS.map((step, idx) => {
              const isStepRunning = isSealing && activeSealStep === idx;
              const isStepDone = !isSealing || activeSealStep > idx;
              return (
                <div
                  key={step}
                  className={`flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 transition ${
                    isStepRunning
                      ? "border-amber-500/40 bg-amber-500/10"
                      : "border-white/[0.06] bg-[#090a0d]"
                  }`}
                >
                  {isStepRunning ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
                  ) : isStepDone ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/20" />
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
              );
            })}
          </div>

          {/* Sealed Output with Segmented Answer / Reasoning / Canonical JSON */}
          <div className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#101217] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
              <div className="inline-flex shrink-0 rounded-lg border border-white/10 bg-[#090a0d] p-0.5">
                {(
                  [
                    { id: "answer", label: "Answer" },
                    { id: "reasoning", label: "Reasoning" },
                    { id: "json", label: "agentseal.v1" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOutputTab(tab.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      outputTab === tab.id
                        ? "bg-white/10 text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <span className="min-w-0 truncate font-mono text-[11px] text-zinc-400">
                {receipt.payload.metadata.provider} /{" "}
                {receipt.payload.metadata.model}
              </span>
            </div>

            {outputTab === "answer" && (
              <MarkdownContent content={receipt.payload.answer} variant="answer" />
            )}

            {outputTab === "reasoning" && (
              <MarkdownContent
                content={receipt.payload.reasoning}
                variant="reasoning"
              />
            )}

            {outputTab === "json" && (
              <div className="relative min-w-0 overflow-hidden rounded-lg border border-white/10 bg-[#090a0d] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Walrus Payload
                  </span>
                  <CopyButton
                    value={JSON.stringify(receipt.payload, null, 2)}
                    label="payload JSON"
                  />
                </div>
                <pre className="max-h-72 overflow-auto font-mono text-[11px] leading-relaxed text-zinc-300">
                  {JSON.stringify(receipt.payload, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Receipt Box */}
          <div className="min-w-0 rounded-xl border border-white/10 bg-[#101217] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Link2 className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-200">
                  Receipt Box
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                    receipt.arcNetwork === "mainnet"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                  }`}
                >
                  Arc {receipt.arcNetwork === "mainnet" ? "Mainnet" : "Testnet"} ·{" "}
                  {receipt.arcChainId}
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

            <div className="grid min-w-0 gap-px overflow-hidden rounded-lg border border-white/10 bg-white/[0.06] text-xs sm:grid-cols-2">
              <div className="flex min-w-0 items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Arc Tx</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  {receipt.arcMode === "live" ? (
                    <a
                      href={receiptExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 truncate font-mono text-zinc-200 hover:underline"
                    >
                      <span className="truncate">
                        {truncateMiddle(receipt.arcTxHash, 8, 6)}
                      </span>
                      <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" />
                    </a>
                  ) : (
                    <span className="truncate font-mono text-zinc-300">
                      {truncateMiddle(receipt.arcTxHash, 8, 6)} · Simulated
                    </span>
                  )}
                  <CopyButton value={receipt.arcTxHash} label="Arc Tx" />
                </div>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Walrus v1</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  {receipt.morseMode === "live" ? (
                    <a
                      href={receipt.walrusUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 truncate font-mono text-zinc-200 hover:underline"
                    >
                      <span className="truncate">
                        {truncateMiddle(receipt.walrusBlobId, 8, 6)}
                      </span>
                      <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" />
                    </a>
                  ) : (
                    <span className="truncate font-mono text-zinc-300">
                      {truncateMiddle(receipt.walrusBlobId, 8, 6)} · Simulated
                    </span>
                  )}
                  <CopyButton value={receipt.walrusBlobId} label="Walrus v1" />
                </div>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Morse Entry</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-zinc-200">
                    {truncateMiddle(receipt.morseEntryId, 8, 6)}
                  </span>
                  <CopyButton
                    value={receipt.morseEntryId}
                    label="Morse Entry"
                  />
                </div>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Morse Rev #2</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  {receipt.morseRevision2Status === "failed" ||
                  !receipt.morseRevision2BlobId ? (
                    <span className="truncate font-mono text-amber-300">
                      Not Linked
                    </span>
                  ) : receipt.morseRevision2Status === "live" ||
                    (receipt.morseMode === "live" &&
                      !receipt.morseRevision2BlobId.startsWith(
                        "demo_walrus_rev2_"
                      )) ? (
                    <>
                      <a
                        href={receipt.morseRevision2Url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-w-0 items-center gap-1 truncate font-mono text-emerald-300 hover:underline"
                      >
                        <span className="truncate">
                          {truncateMiddle(receipt.morseRevision2BlobId, 8, 6)}
                        </span>
                        <ExternalLink className="h-3 w-3 shrink-0 text-emerald-400/80" />
                      </a>
                      <CopyButton
                        value={receipt.morseRevision2BlobId}
                        label="Morse Rev #2"
                      />
                    </>
                  ) : (
                    <>
                      <span className="truncate font-mono text-zinc-300">
                        {truncateMiddle(receipt.morseRevision2BlobId, 8, 6)} ·
                        Simulated
                      </span>
                      <CopyButton
                        value={receipt.morseRevision2BlobId}
                        label="Morse Rev #2"
                      />
                    </>
                  )}
                </div>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">SHA-256</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-zinc-200">
                    {truncateMiddle(receipt.sha256, 8, 6)}
                  </span>
                  <CopyButton value={receipt.sha256} label="SHA-256" />
                </div>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 bg-[#090a0d] px-3 py-2">
                <span className="shrink-0 text-zinc-400">Calldata</span>
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-[11px] text-zinc-300">
                    {truncateMiddle(receipt.calldataMemo, 12, 6)}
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
      </div>
      {!embedded && <Footer arcNetwork={activeNetwork} contained />}
    </div>
  );
}
