"use client";

import { useEffect, useState } from "react";
import {
  BookOpen,
  Database,
  ReceiptText,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { PromptPreset } from "@/lib/presets";
import type { SealReceipt } from "@/lib/types";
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
    step: 1,
    title: "Generate",
    description: "Run your AI agent. Get the output and metadata.",
    icon: Sparkles,
  },
  {
    step: 2,
    title: "Store on Walrus",
    description:
      "We store a cryptographic record on Walrus for immutable availability.",
    icon: Database,
  },
  {
    step: 3,
    title: "Receipt on Arc",
    description:
      "A USDC-backed receipt is issued on Arc as on-chain proof of the run.",
    icon: ReceiptText,
  },
  {
    step: 4,
    title: "Verify",
    description:
      "Anyone can verify the receipt and retrieve the sealed output from Walrus.",
    icon: ShieldCheck,
  },
] as const;

function GitHubMark({ className = "h-4 w-4" }: { className?: string }) {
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

function truncateAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function AgentSealLanding({
  presets,
  initialReceipt,
}: AgentSealLandingProps) {
  const [executionPath, setExecutionPath] = useState<ExecutionPath>("demo");
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletNotice, setWalletNotice] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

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
          "Wallet disconnected. Continuing with Server-Side (Demo)."
        );
      }
    };

    provider.on("accountsChanged", handleAccountsChanged);
    return () => provider.removeListener?.("accountsChanged", handleAccountsChanged);
  }, []);

  function scrollToDemo() {
    document.getElementById("demo")?.scrollIntoView({ behavior: "smooth" });
  }

  async function handleConnectWallet() {
    setWalletNotice(null);
    const provider = getEthereumProvider();

    if (!provider) {
      setExecutionPath("demo");
      setWalletNotice(
        "No browser wallet detected. Continuing with Server-Side (Demo)."
      );
      scrollToDemo();
      return;
    }

    if (walletAddress) {
      setExecutionPath("wallet");
      setWalletNotice(
        `Connected ${truncateAddress(walletAddress)} — Run & Seal pays Arc USDC from your wallet.`
      );
      scrollToDemo();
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
          `Connected ${truncateAddress(firstAccount)} — Run & Seal pays Arc USDC from your wallet.`
        );
        scrollToDemo();
      } else {
        setExecutionPath("demo");
        setWalletNotice("No wallet account selected. Using Server-Side (Demo).");
      }
    } catch {
      setExecutionPath("demo");
      setWalletNotice(
        "Wallet connection cancelled. Continuing with Server-Side (Demo)."
      );
    } finally {
      setIsConnecting(false);
    }
  }

  function handleUseDemo() {
    setExecutionPath("demo");
    setWalletNotice(null);
    scrollToDemo();
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#0a0a0f] text-[#f4f4f6]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0a0a0f]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <a
            href="#"
            className="inline-flex items-center gap-2.5 text-sm font-semibold tracking-tight text-white transition hover:opacity-90"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/30 bg-gradient-to-b from-blue-500/20 to-blue-500/5 shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]">
              <ShieldCheck className="h-4 w-4 text-blue-400" />
            </span>
            <span className="text-[15px] font-semibold tracking-tight">
              AgentSeal
            </span>
          </a>

          <nav className="flex items-center gap-3.5 sm:gap-4">
            <a
              href={DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition hover:text-zinc-100"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Docs
            </a>
            <span className="h-4 w-px bg-white/10" aria-hidden="true" />
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#12151f] px-3.5 py-1.5 text-xs font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-white/25 hover:bg-[#171b28]"
            >
              <GitHubMark className="h-3.5 w-3.5" />
              GitHub
            </a>
          </nav>
        </div>
      </header>

      <main className="relative flex-1">
        {/* Atmospheric Hero & Architecture Backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[720px] overflow-hidden"
        >
          <div className="bg-hairline-grid absolute inset-0 opacity-70 [mask-image:radial-gradient(ellipse_85%_65%_at_50%_18%,#000_25%,transparent_100%)]" />
          <div className="absolute -top-24 left-1/2 h-[420px] w-[760px] -translate-x-1/2 rounded-full bg-blue-500/[0.11] blur-[110px]" />
          <div className="absolute right-[10%] top-12 h-[240px] w-[360px] rounded-full bg-sky-400/[0.06] blur-[90px]" />
        </div>

        {/* Hero Section */}
        <section className="relative mx-auto w-full max-w-6xl px-4 pb-14 pt-16 sm:px-6 sm:pb-20 sm:pt-24">
          <div className="max-w-2xl">
            <h1 className="bg-gradient-to-b from-white via-white to-zinc-300 bg-clip-text text-5xl font-bold leading-[1.02] tracking-[-0.035em] text-transparent sm:text-6xl lg:text-[4.5rem]">
              AgentSeal
            </h1>
            <p className="mt-4 text-xl font-medium tracking-[-0.015em] text-zinc-200 sm:text-2xl lg:text-[1.65rem]">
              Every AI run, cryptographically locked.
            </p>
            <p className="mt-4 max-w-[36rem] text-[15px] leading-[1.65] text-zinc-400 sm:text-base">
              AgentSeal makes AI outputs verifiable by cryptographically sealing
              each run, storing the evidence on Walrus, and issuing a
              tamper-proof receipt on Arc.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={() => void handleConnectWallet()}
                disabled={isConnecting}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#3b82f6] to-[#2563eb] px-5 py-2.5 text-sm font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_28px_-6px_rgba(37,99,235,0.65)] transition hover:-translate-y-px hover:from-[#60a5fa] hover:to-[#3b82f6] active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {walletAddress && executionPath === "wallet"
                  ? `Connected (${truncateAddress(walletAddress)})`
                  : isConnecting
                    ? "Connecting..."
                    : "Connect Wallet"}
              </button>

              <button
                type="button"
                onClick={handleUseDemo}
                aria-pressed={executionPath === "demo"}
                className={`inline-flex items-center justify-center gap-2.5 rounded-lg border px-5 py-2.5 text-sm font-medium backdrop-blur-sm transition ${
                  executionPath === "demo"
                    ? "border-blue-400/40 bg-[#121624]/90 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_0_24px_-8px_rgba(59,130,246,0.45)] hover:border-blue-400/60 hover:bg-[#161b2c]"
                    : "border-white/[0.12] bg-[#10121a]/80 text-zinc-300 hover:border-white/25 hover:bg-[#141824] hover:text-white"
                }`}
              >
                {executionPath === "demo" && (
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-blue-400" />
                  </span>
                )}
                <span>Use Server-Side (Demo)</span>
              </button>
            </div>

            {walletNotice && (
              <p className="mt-3.5 font-mono text-xs text-blue-300/90">
                {walletNotice}
              </p>
            )}
          </div>
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="relative mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6 sm:pb-28"
        >
          <h2 className="mb-9 text-center text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
            How it works
          </h2>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS_STEPS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="group relative flex flex-col items-center overflow-hidden rounded-xl border border-white/[0.08] bg-gradient-to-b from-[#131724]/95 to-[#0d1018]/95 px-6 pb-7 pt-10 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition duration-200 hover:-translate-y-1 hover:border-blue-500/35 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_16px_36px_-14px_rgba(59,130,246,0.32)]"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-blue-500/[0.06] to-transparent opacity-0 transition duration-200 group-hover:opacity-100"
                  />
                  <span className="absolute left-3.5 top-3.5 inline-flex h-5 w-5 items-center justify-center rounded-md bg-blue-500 font-mono text-[11px] font-semibold text-white shadow-[0_2px_10px_rgba(59,130,246,0.45)]">
                    {item.step}
                  </span>
                  <div className="mb-4 flex h-13 w-13 items-center justify-center rounded-2xl border border-blue-400/20 bg-gradient-to-b from-blue-500/15 to-blue-500/[0.03] shadow-[0_0_24px_-6px_rgba(59,130,246,0.35)] transition duration-200 group-hover:scale-105 group-hover:border-blue-400/35">
                    <Icon className="h-6 w-6 text-blue-400" strokeWidth={1.75} />
                  </div>
                  <h3 className="text-[15px] font-semibold tracking-tight text-zinc-100">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Live Demo Workspace */}
        <section
          id="demo"
          className="relative mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-20 pt-14 sm:px-6 sm:pt-16"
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
