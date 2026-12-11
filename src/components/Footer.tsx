import { ShieldCheck } from "lucide-react";
import type { ChainNetwork } from "@/lib/types";

interface FooterProps {
  arcNetwork?: ChainNetwork;
  showDemoLink?: boolean;
  contained?: boolean;
}

interface FooterLink {
  label: string;
  href: string;
  external?: boolean;
}

const GITHUB_URL = "https://github.com/kellycryptos/AgentSeal";
const MORSE_DOCS_URL = "https://docs.morsecms.xyz";
const WALRUS_URL = "https://www.walrus.xyz";

/** Minimal site footer linking to the demo, repository, and underlying networks. */
export function Footer({
  arcNetwork = "testnet",
  showDemoLink = false,
  contained = false,
}: FooterProps) {
  const arcExplorerUrl =
    arcNetwork === "mainnet"
      ? "https://explorer.arc.io"
      : "https://explorer.testnet.arc.io";

  const links: FooterLink[] = [
    ...(showDemoLink ? [{ label: "Demo", href: "#demo" }] : []),
    { label: "GitHub", href: GITHUB_URL, external: true },
    { label: "Arc Explorer", href: arcExplorerUrl, external: true },
    { label: "Morse", href: MORSE_DOCS_URL, external: true },
    { label: "Walrus", href: WALRUS_URL, external: true },
  ];

  const inner = (
    <div
      className={
        contained
          ? "flex flex-wrap items-center justify-between gap-4 py-5 text-xs text-zinc-500"
          : "mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs text-zinc-500 sm:px-6"
      }
    >
      <div className="flex items-center gap-2 text-zinc-400">
        <ShieldCheck className="h-3.5 w-3.5 text-blue-400" />
        <span className="font-medium text-zinc-200">AgentSeal</span>
        <span className="text-zinc-600" aria-hidden="true">
          ·
        </span>
        <span className="text-zinc-500">© 2026</span>
      </div>

      <nav aria-label="Footer" className="flex flex-wrap items-center gap-5">
        {links.map((link) => (
          <a
            key={link.label}
            href={link.href}
            {...(link.external
              ? { target: "_blank", rel: "noreferrer" }
              : undefined)}
            className="transition hover:text-zinc-200"
          >
            {link.label}
          </a>
        ))}
      </nav>
    </div>
  );

  return (
    <footer
      className={
        contained
          ? "mt-6 border-t border-white/[0.08]"
          : "border-t border-white/[0.08] bg-[#0a0a0f]"
      }
    >
      {inner}
    </footer>
  );
}
