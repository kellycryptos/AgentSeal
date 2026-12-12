"use client";

import { useEffect, useState } from "react";
import {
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
  ReceiptText,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import type { PromptPreset } from "@/lib/presets";
import type { SealReceipt, VerifyResult } from "@/lib/types";
import { getEthereumProvider } from "@/lib/wallet-client";
import { AgentSealWorkspace, type ExecutionPath } from "./AgentSealWorkspace";
import { Footer } from "./Footer";

interface AgentSealLandingProps {
  presets: PromptPreset[];
  initialReceipt: SealReceipt;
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
    description: "Seal the canonical payload on Walrus for immutable storage.",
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
  initialReceipt,
}: AgentSealLandingProps) {
  const [executionPath, setExecutionPath] = useState<ExecutionPath>("demo");
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletNotice, setWalletNotice] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const [isCardVerifying, setIsCardVerifying] = useState(false);
  const [cardVerifyResult, setCardVerifyResult] = useState<VerifyResult | null>(
    null
  );

  useEffect(() => {
    const provider = getEthereumProvider();
    if (!provider?.on || !provider?.removeListener) return;

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? accounts : [];
      const next = typeof list[0] === "string" ? list[0] : null;
      setWalletAddress(next);
      if (!next) {
        setExecutionPath("demo");
        setWalletNotice(
          "Wallet disconnected — continuing with Server-Side (Demo)."
        );
      } else {
        setWalletNotice(
          `Connected ${truncateMiddle(next, 6, 4)} — Run & Seal pays Arc USDC from your wallet.`
        );
      }
    };

    provider.on("accountsChanged", handleAccountsChanged);
    return () => provider.removeListener?.("accountsChanged", handleAccountsChanged);
  }, []);

  function scrollToDemo(focusPrompt = false) {
    document.getElementById("demo")?.scrollIntoView({ behavior: "smooth" });
    if (focusPrompt) {
      setTimeout(() => {
        document.getElementById("agent-prompt")?.focus({ preventScroll: true });
      }, 450);
    }
  }

  async function handleConnectWallet() {
    setWalletNotice(null);
    const provider = getEthereumProvider();

    if (!provider) {
      setExecutionPath("demo");
      setWalletNotice(
        "No browser wallet detected — running in Server-Side (Demo) mode."
      );
      return;
    }

    if (walletAddress) {
      setExecutionPath("wallet");
      setWalletNotice(
        `Connected ${truncateMiddle(walletAddress, 6, 4)} — Run & Seal pays Arc USDC from your wallet.`
      );
      scrollToDemo(false);
      return;
    }

    setIsConnecting(true);
    try {
      const accounts = (await provider.request({
        method: "eth_requestAccounts",
      })) as string[] | undefined;
      const firstAccount = accounts?.[0];
      if (firstAccount) {
        setWalletAddress(firstAccount);
        setExecutionPath("wallet");
        setWalletNotice(
          `Connected ${truncateMiddle(firstAccount, 6, 4)} — Run & Seal pays Arc USDC from your wallet.`
        );
      } else {
        setExecutionPath("demo");
        setWalletNotice("No account selected — using Server-Side (Demo).");
      }
    } catch {
      setExecutionPath("demo");
      setWalletNotice(
        "Wallet request dismissed — continuing with Server-Side (Demo)."
      );
    } finally {
      setIsConnecting(false);
    }
  }

  async function handleCardVerify() {
    if (isCardVerifying) return;
    setIsCardVerifying(true);
    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: initialReceipt.arcTxHash }),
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

  const samplePromptLine =
    initialReceipt.payload.prompt.length > 36
      ? `${initialReceipt.payload.prompt.slice(0, 36)}...`
      : initialReceipt.payload.prompt;

  return (
    <div className="flex min-h-screen flex-col bg-[#07080d] text-[#f4f4f6]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07080d]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <a
              href="#"
              className="inline-flex items-center gap-2.5 text-sm font-semibold tracking-tight text-white transition hover:opacity-90"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/30 bg-gradient-to-b from-blue-500/25 to-indigo-500/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
                <ShieldCheck className="h-4 w-4 text-blue-400" />
              </span>
              <span className="text-[15px] font-semibold tracking-tight">
                AgentSeal
              </span>
            </a>
            <span className="hidden rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline-flex">
              Arc {initialReceipt.arcNetwork === "mainnet" ? "Mainnet" : "Testnet"}
            </span>
          </div>

          <nav className="flex items-center gap-2.5 sm:gap-3">
            <a
              href={DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:text-zinc-100 sm:inline-flex"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Docs
            </a>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/25 hover:text-white"
            >
              <GitHubMark className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">GitHub</span>
            </a>
            <button
              type="button"
              onClick={() => void handleConnectWallet()}
              disabled={isConnecting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#3b82f6] to-[#2563eb] px-3.5 py-1.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_16px_-4px_rgba(37,99,235,0.65)] transition hover:from-[#60a5fa] hover:to-[#3b82f6] disabled:opacity-60"
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>
                {walletAddress && executionPath === "wallet"
                  ? truncateMiddle(walletAddress, 5, 4)
                  : isConnecting
                    ? "Connecting..."
                    : "Connect Wallet"}
              </span>
            </button>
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
          <h1 className="mx-auto max-w-4xl text-4xl font-extrabold uppercase leading-[1.04] tracking-[-0.03em] text-white sm:text-6xl lg:text-[4.25rem]">
            EVERY AI RUN,{" "}
            <span className="bg-gradient-to-r from-sky-300 via-blue-400 to-indigo-400 bg-clip-text text-transparent drop-shadow-[0_0_28px_rgba(96,165,250,0.35)]">
              CRYPTOGRAPHICALLY
            </span>{" "}
            LOCKED.
          </h1>

          <p className="mx-auto mt-5 max-w-xl text-sm leading-relaxed text-zinc-400 sm:text-base">
            AgentSeal makes AI outputs verifiable by cryptographically sealing
            each run, storing immutable evidence on Walrus, and issuing
            tamper-proof receipts on Arc.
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
                  {initialReceipt.payload.metadata.provider} /{" "}
                  {initialReceipt.payload.metadata.model}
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
                    &quot;{initialReceipt.payload.version}&quot;
                  </span>
                  ,
                </div>
                <div className="pl-3">
                  <span className="text-blue-300">&quot;sha256&quot;</span>:{" "}
                  <span className="text-indigo-300">
                    &quot;{truncateMiddle(initialReceipt.sha256, 8, 6)}&quot;
                  </span>
                </div>
                <div>{"}"}</div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  VERIFIED RUN #{initialReceipt.arcChainId}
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
                  Immutable Blob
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

            {/* Node 3: Tamper-Proof Receipt (Arc On-Chain Receipt) */}
            <div className="rounded-xl border border-blue-500/25 bg-gradient-to-b from-[#111524] to-[#0b0d15] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_12px_32px_-16px_rgba(59,130,246,0.35)] lg:col-span-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold tracking-tight text-zinc-100">
                    Tamper-Proof Receipt
                  </div>
                  <div className="font-mono text-[10px] text-zinc-400">
                    Arc On-Chain Receipt
                  </div>
                </div>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/25 bg-blue-500/15">
                  <Award className="h-4 w-4 text-blue-400" />
                </span>
              </div>

              <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-[#07080d] p-3 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-500">Arc Tx</span>
                  <a
                    href={initialReceipt.arcExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-zinc-200 hover:text-blue-300 hover:underline"
                  >
                    {truncateMiddle(initialReceipt.arcTxHash, 8, 6)}
                    <ExternalLink className="h-2.5 w-2.5 text-zinc-500" />
                  </a>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-500">Walrus ID</span>
                  <a
                    href={initialReceipt.walrusUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-zinc-200 hover:text-blue-300 hover:underline"
                  >
                    {truncateMiddle(initialReceipt.walrusBlobId, 10, 6)}
                    <ExternalLink className="h-2.5 w-2.5 text-zinc-500" />
                  </a>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-500">Status</span>
                  <span className="inline-flex items-center gap-1.5 text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    {cardVerifyResult?.verified
                      ? "Verified on Arc"
                      : "Cryptographically Sealed"}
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
                    Receipt Verified · Hash Matches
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
              Walrus ⇄ Arc
            </span>
          </div>

          <AgentSealWorkspace
            presets={presets}
            initialReceipt={initialReceipt}
            embedded
            executionPath={executionPath}
            walletAddress={walletAddress}
          />
        </section>
      </main>

      <Footer arcNetwork={initialReceipt.arcNetwork} showDemoLink />
    </div>
  );
}
