"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  ExternalLink,
  Loader2,
  LogOut,
  ReceiptText,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  type NetworkRuntimeConfig,
  VERIFIED_MAINNET_PROOF,
} from "@/lib/networks";
import type { PromptPreset } from "@/lib/presets";
import type { ChainNetwork, SealReceipt, VerifyResult } from "@/lib/types";
import {
  connectEvmWallet,
  type Eip1193Provider,
  type Eip6963ProviderDetail,
  getEip6963Providers,
  getEthereumProvider,
  parseChainIdHex,
  switchOrAddArcChain,
  toArcSwitchConfig,
} from "@/lib/wallet-client";
import { AgentSealWorkspace, type ExecutionPath } from "./AgentSealWorkspace";
import { Footer } from "./Footer";

interface AgentSealLandingProps {
  presets: PromptPreset[];
  initialNetwork: ChainNetwork;
  sampleReceipts: Record<ChainNetwork, SealReceipt>;
  networkConfigs: Record<ChainNetwork, NetworkRuntimeConfig>;
}

const GITHUB_URL = "https://github.com/kellycryptos/AgentSeal";
const DOCS_URL = "https://github.com/kellycryptos/AgentSeal#readme";

const HOW_IT_WORKS_STEPS = [
  {
    step: "01",
    title: "Generate",
    description: "Run your AI agent. Capture output and canonical metadata.",
    icon: Code2,
  },
  {
    step: "02",
    title: "Store on Walrus",
    description: "Seal the canonical payload on Walrus for public retrieval.",
    icon: Database,
  },
  {
    step: "03",
    title: "Receipt on Arc",
    description: "Issue a USDC receipt on Arc with the SHA-256 fingerprint.",
    icon: ReceiptText,
  },
  {
    step: "04",
    title: "Verify",
    description: "Verify the receipt and retrieve sealed evidence anytime.",
    icon: ShieldCheck,
  },
] as const;

function GitHubMark({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

function truncateMiddle(value: string, head = 8, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function AgentSealLanding({
  presets,
  initialNetwork,
  sampleReceipts,
  networkConfigs,
}: AgentSealLandingProps) {
  const [activeNetwork, setActiveNetwork] =
    useState<ChainNetwork>(initialNetwork);
  const [executionPath, setExecutionPath] = useState<ExecutionPath>("demo");
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [activeProvider, setActiveProvider] =
    useState<Eip1193Provider | null>(null);
  const [walletChoices, setWalletChoices] = useState<Eip6963ProviderDetail[]>(
    []
  );
  const [showWalletPicker, setShowWalletPicker] = useState(false);
  const [walletNotice, setWalletNotice] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSwitchingChain, setIsSwitchingChain] = useState(false);

  const [isCardVerifying, setIsCardVerifying] = useState(false);
  const [cardVerifyResult, setCardVerifyResult] = useState<VerifyResult | null>(
    null
  );
  const [externalVerifyRequest, setExternalVerifyRequest] = useState<{
    query: string;
    network: ChainNetwork;
    nonce: number;
  } | null>(null);

  const activeConfig = networkConfigs[activeNetwork];
  const activeSampleReceipt = sampleReceipts[activeNetwork];
  const isWrongNetwork =
    Boolean(walletAddress) &&
    walletChainId !== null &&
    walletChainId !== activeConfig.arcChainId;

  // Prime EIP-6963 provider discovery on mount
  useEffect(() => {
    getEip6963Providers();
  }, []);

  // Listen to wallet account & chain changes
  useEffect(() => {
    if (!activeProvider?.on) return;

    const handleAccountsChanged = (accountsArg: unknown) => {
      const accounts = Array.isArray(accountsArg)
        ? (accountsArg as string[])
        : [];
      const next = accounts[0] ?? null;
      if (!next) {
        setWalletAddress(null);
        setWalletChainId(null);
        setActiveProvider(null);
        setExecutionPath("demo");
        setWalletNotice("Wallet disconnected — using Server-Side mode.");
      } else {
        setWalletAddress(next);
      }
    };

    const handleChainChanged = (chainHexArg: unknown) => {
      const parsed = parseChainIdHex(chainHexArg);
      setWalletChainId(parsed);
      setWalletNotice(null);
    };

    activeProvider.on("accountsChanged", handleAccountsChanged);
    activeProvider.on("chainChanged", handleChainChanged);

    return () => {
      activeProvider.removeListener?.(
        "accountsChanged",
        handleAccountsChanged
      );
      activeProvider.removeListener?.("chainChanged", handleChainChanged);
    };
  }, [activeProvider]);

  function scrollToDemo(focusPrompt = false) {
    document.getElementById("demo")?.scrollIntoView({ behavior: "smooth" });
    if (focusPrompt) {
      setTimeout(() => {
        document.getElementById("agent-prompt")?.focus({ preventScroll: true });
      }, 450);
    }
  }

  async function connectWithProvider(provider: Eip1193Provider) {
    setShowWalletPicker(false);
    setWalletNotice(null);
    setIsConnecting(true);

    try {
      const { address, chainId } = await connectEvmWallet(provider);
      setActiveProvider(provider);
      setWalletAddress(address);
      setWalletChainId(chainId);
      setExecutionPath("wallet");

      if (chainId !== activeConfig.arcChainId) {
        try {
          const switchedId = await switchOrAddArcChain(
            provider,
            toArcSwitchConfig(activeConfig)
          );
          setWalletChainId(switchedId);
        } catch {
          setWalletNotice(
            `Connected ${truncateMiddle(address, 6, 4)} — switch wallet to ${activeConfig.arcChainName} (${activeConfig.arcChainId}) to pay.`
          );
        }
      }
    } catch (err) {
      setExecutionPath("demo");
      setWalletNotice(
        err instanceof Error
          ? err.message
          : "Wallet request dismissed — continuing with Server-Side mode."
      );
    } finally {
      setIsConnecting(false);
    }
  }

  async function handleConnectWallet() {
    setWalletNotice(null);
    const eip6963 = getEip6963Providers();
    if (eip6963.length > 1) {
      setWalletChoices(eip6963);
      setShowWalletPicker((prev) => !prev);
      return;
    }

    const provider = eip6963[0]?.provider ?? getEthereumProvider();
    if (!provider) {
      setExecutionPath("demo");
      setWalletNotice(
        "No browser wallet detected — running in Server-Side mode."
      );
      return;
    }

    await connectWithProvider(provider);
  }

  function handleDisconnectWallet() {
    setWalletAddress(null);
    setWalletChainId(null);
    setActiveProvider(null);
    setExecutionPath("demo");
    setShowWalletPicker(false);
    setWalletNotice(null);
  }

  async function handleSwitchWalletNetwork(targetNetwork = activeNetwork) {
    if (!activeProvider) return;
    const targetConfig = networkConfigs[targetNetwork];
    setIsSwitchingChain(true);
    setWalletNotice(null);

    try {
      const nextChainId = await switchOrAddArcChain(
        activeProvider,
        toArcSwitchConfig(targetConfig)
      );
      setWalletChainId(nextChainId);
    } catch (err) {
      setWalletNotice(
        err instanceof Error
          ? err.message
          : `Switch wallet to ${targetConfig.arcChainName} (${targetConfig.arcChainId}).`
      );
    } finally {
      setIsSwitchingChain(false);
    }
  }

  async function handleSelectNetwork(nextNetwork: ChainNetwork) {
    if (nextNetwork === activeNetwork) return;
    setActiveNetwork(nextNetwork);
    setCardVerifyResult(null);
    setWalletNotice(null);

    if (walletAddress && activeProvider) {
      const targetConfig = networkConfigs[nextNetwork];
      if (walletChainId !== targetConfig.arcChainId) {
        await handleSwitchWalletNetwork(nextNetwork);
      }
    }
  }

  async function handleCardVerify() {
    if (isCardVerifying) return;
    setIsCardVerifying(true);
    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: activeSampleReceipt.arcTxHash,
          network: activeNetwork,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as VerifyResult;
        setCardVerifyResult(data);
      }
    } catch {
      // Keep UI responsive; user can inspect full verifier below
    } finally {
      setIsCardVerifying(false);
    }
  }

  async function handleVerifyMainnetProof() {
    if (activeNetwork !== "mainnet") {
      await handleSelectNetwork("mainnet");
    }
    setExternalVerifyRequest({
      query: VERIFIED_MAINNET_PROOF.arcTxHash,
      network: "mainnet",
      nonce: Date.now(),
    });
    document
      .getElementById("verify-seal")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const samplePromptLine =
    activeSampleReceipt.payload.prompt.length > 36
      ? `${activeSampleReceipt.payload.prompt.slice(0, 36)}...`
      : activeSampleReceipt.payload.prompt;

  return (
    <div className="flex min-h-screen flex-col bg-[#07080d] text-[#f4f4f6]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07080d]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-2.5 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <a
              href="#"
              className="inline-flex shrink-0 items-center gap-2.5 text-sm font-semibold tracking-tight text-white transition hover:opacity-90"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/30 bg-gradient-to-b from-blue-500/25 to-indigo-500/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
                <ShieldCheck className="h-4 w-4 text-blue-400" />
              </span>
              <span className="text-[15px] font-semibold tracking-tight">
                AgentSeal
              </span>
            </a>

            {/* Always-visible Active Network Badge */}
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                activeNetwork === "mainnet"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activeNetwork === "mainnet"
                    ? "bg-emerald-400"
                    : "bg-amber-400"
                }`}
              />
              <span>{activeConfig.label}</span>
              <span className="hidden text-zinc-400 md:inline">
                · {activeConfig.arcChainId}
              </span>
            </span>
          </div>

          <nav className="relative flex items-center gap-2 sm:gap-2.5">
            {/* Testnet / Mainnet Selector */}
            <div
              role="group"
              aria-label="Network selector"
              className="hidden items-center rounded-lg border border-white/10 bg-[#0d1018] p-0.5 sm:inline-flex"
            >
              {(["testnet", "mainnet"] as const).map((net) => {
                const selected = activeNetwork === net;
                return (
                  <button
                    key={net}
                    type="button"
                    onClick={() => void handleSelectNetwork(net)}
                    className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition ${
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

            <a
              href={DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-400 transition hover:text-zinc-100 md:inline-flex"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Docs
            </a>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/25 hover:text-white sm:inline-flex"
            >
              <GitHubMark className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">GitHub</span>
            </a>

            {walletAddress ? (
              <div className="flex items-center gap-1.5">
                {isWrongNetwork && (
                  <button
                    type="button"
                    onClick={() => void handleSwitchWalletNetwork()}
                    disabled={isSwitchingChain}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 font-mono text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-60"
                  >
                    <AlertTriangle className="h-3 w-3" />
                    <span className="hidden sm:inline">
                      {isSwitchingChain
                        ? "Switching..."
                        : `Switch to ${activeConfig.label}`}
                    </span>
                    <span className="sm:hidden">Switch</span>
                  </button>
                )}

                <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 font-mono text-xs text-zinc-100">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isWrongNetwork ? "bg-amber-400" : "bg-emerald-400"
                    }`}
                  />
                  {truncateMiddle(walletAddress, 5, 4)}
                </span>

                <button
                  type="button"
                  onClick={handleDisconnectWallet}
                  title="Disconnect wallet"
                  aria-label="Disconnect wallet"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-red-400/40 hover:bg-red-500/10 hover:text-red-200"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Disconnect</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleConnectWallet()}
                disabled={isConnecting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#3b82f6] to-[#2563eb] px-3.5 py-1.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_16px_-4px_rgba(37,99,235,0.65)] transition hover:from-[#60a5fa] hover:to-[#3b82f6] disabled:opacity-60"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>{isConnecting ? "Connecting..." : "Connect Wallet"}</span>
              </button>
            )}

            {/* Multi-wallet EIP-6963 Picker */}
            {showWalletPicker && walletChoices.length > 1 && !walletAddress && (
              <div className="absolute right-0 top-12 z-40 w-56 rounded-xl border border-white/15 bg-[#0f121a] p-1.5 shadow-2xl">
                {walletChoices.map((choice) => (
                  <button
                    key={choice.info.uuid}
                    type="button"
                    onClick={() => void connectWithProvider(choice.provider)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/10"
                  >
                    {choice.info.icon ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={choice.info.icon}
                        alt=""
                        className="h-4 w-4 rounded-sm"
                      />
                    ) : (
                      <Wallet className="h-4 w-4 text-blue-400" />
                    )}
                    <span className="truncate">{choice.info.name}</span>
                  </button>
                ))}
              </div>
            )}
          </nav>
        </div>
      </header>

      <main className="relative flex-1">
        {/* Refined Atmospheric Grid & Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[760px] overflow-hidden"
        >
          <div className="bg-hairline-grid absolute inset-0 opacity-75 [mask-image:radial-gradient(ellipse_80%_60%_at_50%_18%,#000_25%,transparent_100%)]" />
          <div className="absolute -top-28 left-1/2 h-[420px] w-[780px] -translate-x-1/2 rounded-full bg-blue-500/[0.12] blur-[120px]" />
          <div className="absolute left-1/2 top-24 h-[260px] w-[500px] -translate-x-1/2 rounded-full bg-indigo-500/[0.08] blur-[100px]" />
        </div>

        {/* Hero Section */}
        <section className="relative mx-auto flex w-full max-w-6xl flex-col items-center px-4 pb-12 pt-14 text-center sm:px-6 sm:pb-16 sm:pt-20">
          <h1 className="mx-auto max-w-4xl break-words text-3xl font-extrabold uppercase leading-[1.06] tracking-[-0.03em] text-white sm:text-5xl lg:text-[4.25rem]">
            EVERY AI RUN,{" "}
            <span className="bg-gradient-to-r from-sky-300 via-blue-400 to-indigo-400 bg-clip-text text-transparent drop-shadow-[0_0_28px_rgba(96,165,250,0.35)]">
              CRYPTOGRAPHICALLY
            </span>{" "}
            LOCKED.
          </h1>

          <p className="mx-auto mt-5 max-w-xl text-sm leading-relaxed text-zinc-400 sm:text-base">
            AgentSeal makes AI outputs verifiable by cryptographically sealing
            each run, storing the evidence on Walrus, and issuing
            tamper-evident receipts on Arc.
          </p>

          <p className="mx-auto mt-2.5 max-w-xl text-xs leading-relaxed text-zinc-400/90 sm:text-[13px]">
            <span className="font-medium text-zinc-200">Why this matters:</span>{" "}
            Built for auditable AI outputs (audits, decisions, and research) that
            cannot be silently edited later.
          </p>

          {/* Primary & Secondary CTAs */}
          <div className="mt-8 flex w-full max-w-md flex-col items-stretch justify-center gap-3 sm:w-auto sm:max-w-none sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => scrollToDemo(true)}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#3b82f6] to-[#2563eb] px-6 py-2.5 text-sm font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_28px_-6px_rgba(37,99,235,0.68)] transition hover:-translate-y-px hover:from-[#60a5fa] hover:to-[#3b82f6] active:translate-y-0"
            >
              Seal Your First Agent
            </button>

            <button
              type="button"
              onClick={() => scrollToDemo(false)}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.14] bg-[#10131e]/90 px-5 py-2.5 text-sm font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-blue-400/40 hover:bg-[#141827] hover:text-white"
            >
              Explore Live Demo
            </button>

            <a
              href={DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] px-4 py-2.5 text-sm font-medium text-zinc-300 transition hover:border-white/20 hover:bg-white/[0.05] hover:text-white"
            >
              View Docs
            </a>
          </div>

          {/* Powered By Badge */}
          <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#0d1018]/90 px-3.5 py-1 text-xs text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-400" />
            <span>Powered by Arc &amp; Walrus Protocol</span>
          </div>

          {walletNotice && (
            <p className="mt-3 font-mono text-xs text-blue-300/90">
              {walletNotice}
            </p>
          )}
        </section>

        {/* Verified Mainnet Proof */}
        <section
          aria-label="Verified Mainnet Proof"
          className="relative mx-auto w-full max-w-6xl px-4 pb-10 sm:px-6 sm:pb-12"
        >
          <div className="rounded-xl border border-emerald-500/25 bg-gradient-to-b from-emerald-500/[0.07] via-[#0d121a] to-[#0b0d14] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_32px_-16px_rgba(16,185,129,0.28)] sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Verified
                </span>
                <h2 className="text-sm font-semibold tracking-tight text-white sm:text-base">
                  Verified Mainnet Proof
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono text-[11px] text-emerald-300/80">
                  Arc Mainnet · Walrus Mainnet
                </span>
                <button
                  type="button"
                  onClick={() => void handleVerifyMainnetProof()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 hover:text-white"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Verify on Mainnet
                </button>
              </div>
            </div>

            <p className="mt-2.5 text-xs leading-relaxed text-zinc-300 sm:text-sm">
              Two-way cryptographic lock verified on Arc Mainnet and Walrus
              Mainnet. The Arc transaction commits to the Walrus hash, and Morse
              Revision #2 commits back to the Arc tx.
            </p>

            <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
              <a
                href={VERIFIED_MAINNET_PROOF.arcExplorerUrl}
                target="_blank"
                rel="noreferrer"
                className="group flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#07080d]/90 px-3.5 py-2.5 transition hover:border-emerald-400/40 hover:bg-[#0b1018]"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-zinc-400">
                    Arc Mainnet Transaction
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs text-zinc-100 group-hover:text-emerald-300">
                    {truncateMiddle(VERIFIED_MAINNET_PROOF.arcTxHash, 12, 10)}
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition group-hover:text-emerald-300" />
              </a>

              <a
                href={VERIFIED_MAINNET_PROOF.walrusBlobUrl}
                target="_blank"
                rel="noreferrer"
                className="group flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#07080d]/90 px-3.5 py-2.5 transition hover:border-emerald-400/40 hover:bg-[#0b1018]"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-zinc-400">
                    Walrus Mainnet Blob
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs text-zinc-100 group-hover:text-emerald-300">
                    {truncateMiddle(
                      VERIFIED_MAINNET_PROOF.walrusBlobId,
                      12,
                      10
                    )}
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition group-hover:text-emerald-300" />
              </a>
            </div>
          </div>
        </section>

        {/* Visual Flow Diagram: AI Agent Output -> Walrus Storage -> Arc On-Chain Receipt */}
        <section
          aria-label="Cryptographic sealing flow"
          className="relative mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6 sm:pb-20"
        >
          <div className="grid items-center gap-0 lg:grid-cols-12">
            {/* Node 1: AI Agent Output */}
            <div className="rounded-xl border border-white/[0.09] bg-gradient-to-b from-[#111522] to-[#0b0d14] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] lg:col-span-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-tight text-zinc-100">
                  AI Agent Output
                </span>
                <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                  {activeSampleReceipt.payload.metadata.provider} /{" "}
                  {activeSampleReceipt.payload.metadata.model}
                </span>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#07080d] p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                <div>{"{"}</div>
                <div className="pl-3">
                  <span className="text-blue-300">&quot;task&quot;</span>:{" "}
                  <span className="text-zinc-200">
                    &quot;{samplePromptLine}&quot;
                  </span>
                  ,
                </div>
                <div className="pl-3">
                  <span className="text-blue-300">&quot;version&quot;</span>:{" "}
                  <span className="text-emerald-300">
                    &quot;{activeSampleReceipt.payload.version}&quot;
                  </span>
                  ,
                </div>
                <div className="pl-3">
                  <span className="text-blue-300">&quot;sha256&quot;</span>:{" "}
                  <span className="text-indigo-300">
                    &quot;{truncateMiddle(activeSampleReceipt.sha256, 8, 6)}&quot;
                  </span>
                </div>
                <div>{"}"}</div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  {activeSampleReceipt.mode === "live"
                    ? `VERIFIED RUN #${activeSampleReceipt.arcChainId}`
                    : `SIMULATED DEMO #${activeSampleReceipt.arcChainId}`}
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  canonicalJson
                </span>
              </div>
            </div>

            {/* Center Connector & Walrus Storage Node */}
            <div className="flex flex-col items-center justify-center lg:col-span-2 lg:flex-row">
              {/* Mobile vertical connector */}
              <div className="flex h-7 w-px flex-col items-center justify-center bg-gradient-to-b from-blue-500/60 to-blue-400/20 lg:hidden">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-400 shadow-[0_0_8px_rgba(96,165,250,0.9)]" />
              </div>

              {/* Desktop horizontal connector left */}
              <div className="hidden h-px flex-1 items-center justify-center bg-gradient-to-r from-blue-500/50 to-blue-400/20 lg:flex">
                <ArrowRight className="h-3 w-3 text-blue-400/80" />
              </div>

              <div className="flex flex-col items-center rounded-xl border border-blue-400/25 bg-[#0e121e] px-3.5 py-2.5 text-center shadow-[0_0_28px_-8px_rgba(59,130,246,0.4)]">
                <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-100">
                  <Cpu className="h-3.5 w-3.5 text-blue-400" />
                  Walrus Storage
                </div>
                <span className="mt-0.5 font-mono text-[10px] text-zinc-400">
                  Content-Addressed
                </span>
              </div>

              {/* Desktop horizontal connector right */}
              <div className="hidden h-px flex-1 items-center justify-center bg-gradient-to-r from-blue-400/20 to-indigo-400/50 lg:flex">
                <ArrowRight className="h-3 w-3 text-indigo-400/80" />
              </div>

              {/* Mobile vertical connector */}
              <div className="flex h-7 flex-col items-center justify-center lg:hidden">
                <div className="h-full w-px bg-gradient-to-b from-blue-400/30 to-indigo-400/60" />
                <ArrowDown className="-mt-1 h-3 w-3 text-indigo-400/80" />
              </div>
            </div>

            {/* Node 3: Tamper-Evident Receipt (Arc On-Chain Receipt) */}
            <div className="rounded-xl border border-blue-500/25 bg-gradient-to-b from-[#111524] to-[#0b0d15] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_12px_32px_-16px_rgba(59,130,246,0.35)] lg:col-span-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold tracking-tight text-zinc-100">
                    Tamper-Evident Receipt
                  </div>
                  <div className="font-mono text-[10px] text-zinc-400">
                    {activeConfig.arcChainName} On-Chain Receipt
                  </div>
                </div>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/25 bg-blue-500/15">
                  <Award className="h-4 w-4 text-blue-400" />
                </span>
              </div>

              <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-[#07080d] p-3 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-500">Arc Tx</span>
                  {activeSampleReceipt.arcMode === "live" ? (
                    <a
                      href={activeSampleReceipt.arcExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-zinc-200 hover:text-blue-300 hover:underline"
                    >
                      {truncateMiddle(activeSampleReceipt.arcTxHash, 8, 6)}
                      <ExternalLink className="h-2.5 w-2.5 text-zinc-500" />
                    </a>
                  ) : (
                    <span className="text-zinc-300">
                      {truncateMiddle(activeSampleReceipt.arcTxHash, 8, 6)} ·
                      Simulated
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-500">Walrus ID</span>
                  {activeSampleReceipt.morseMode === "live" ? (
                    <a
                      href={activeSampleReceipt.walrusUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-zinc-200 hover:text-blue-300 hover:underline"
                    >
                      {truncateMiddle(activeSampleReceipt.walrusBlobId, 10, 6)}
                      <ExternalLink className="h-2.5 w-2.5 text-zinc-500" />
                    </a>
                  ) : (
                    <span className="text-zinc-300">
                      {truncateMiddle(activeSampleReceipt.walrusBlobId, 10, 6)}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-500">Status</span>
                  <span className="inline-flex items-center gap-1.5 text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    {cardVerifyResult?.verified
                      ? cardVerifyResult.mode === "live"
                        ? "Verified on Arc"
                        : "Demo Verified (Simulated)"
                      : activeSampleReceipt.mode === "live"
                        ? "Cryptographically Sealed"
                        : "Simulated Demo Fixture"}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleCardVerify()}
                disabled={isCardVerifying}
                className={`mt-3 flex w-full items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition ${
                  cardVerifyResult?.verified
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                    : "border-white/12 bg-white/[0.04] text-zinc-100 hover:border-blue-400/40 hover:bg-blue-500/10"
                }`}
              >
                {isCardVerifying ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Verifying Receipt...
                  </>
                ) : cardVerifyResult?.verified ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {cardVerifyResult.mode === "live"
                      ? "Receipt Verified · Hash Matches"
                      : "Demo Verified · Simulated Match"}
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 text-blue-400" />
                    Verify Receipt
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* How It Works (Compact 4-Card Strip) */}
        <section
          id="how-it-works"
          className="relative mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6 sm:pb-20"
        >
          <h2 className="mb-5 text-base font-semibold tracking-tight text-zinc-100 sm:text-lg">
            How It Works
          </h2>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS_STEPS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="group flex items-start gap-3.5 rounded-xl border border-white/[0.08] bg-[#0d1018]/95 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition duration-150 hover:-translate-y-0.5 hover:border-blue-500/35 hover:bg-[#111522]"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-400/20 bg-blue-500/10 text-blue-400 transition group-hover:border-blue-400/35 group-hover:bg-blue-500/15">
                    <Icon className="h-4.5 w-4.5" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] font-semibold text-blue-400">
                        {item.step}
                      </span>
                      <h3 className="text-sm font-semibold tracking-tight text-zinc-100">
                        {item.title}
                      </h3>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                      {item.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Live Demo Workspace */}
        <section
          id="demo"
          className="relative mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-20 pt-12 sm:px-6 sm:pt-14"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent sm:inset-x-6"
          />
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-tight text-zinc-100 sm:text-lg">
              Live Demo
            </h2>
            <span className="font-mono text-[11px] text-zinc-500">
              Walrus ⇄ {activeConfig.arcChainName}
            </span>
          </div>

          <AgentSealWorkspace
            presets={presets}
            initialReceipt={activeSampleReceipt}
            sampleReceipts={sampleReceipts}
            networkConfigs={networkConfigs}
            embedded
            network={activeNetwork}
            onNetworkChange={(next) => void handleSelectNetwork(next)}
            executionPath={executionPath}
            onExecutionPathChange={setExecutionPath}
            walletAddress={walletAddress}
            walletChainId={walletChainId}
            activeProvider={activeProvider}
            isConnectingWallet={isConnecting}
            isSwitchingNetwork={isSwitchingChain}
            onConnectWallet={() => void handleConnectWallet()}
            onDisconnectWallet={handleDisconnectWallet}
            onSwitchWalletNetwork={() => void handleSwitchWalletNetwork()}
            onWalletChainSynced={setWalletChainId}
            externalVerifyRequest={externalVerifyRequest}
          />
        </section>
      </main>

      <Footer arcNetwork={activeNetwork} showDemoLink />
    </div>
  );
}
