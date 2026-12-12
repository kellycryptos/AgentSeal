import { AgentSealLanding } from "@/components/AgentSealLanding";
import {
  getArcChainId,
  getArcExplorerBaseUrl,
  getArcNetwork,
  getArcReceiptUsdcAmount,
  getArcRpcUrl,
} from "@/lib/arc";
import { getSampleReceipt } from "@/lib/demo-store";
import { getWalrusAggregatorUrl } from "@/lib/morse";
import type { NetworkRuntimeConfig } from "@/lib/networks";
import { PROMPT_PRESETS } from "@/lib/presets";
import type { ChainNetwork } from "@/lib/types";

export const dynamic = "force-dynamic";

function buildNetworkConfig(network: ChainNetwork): NetworkRuntimeConfig {
  return {
    network,
    label: network === "mainnet" ? "Mainnet" : "Testnet",
    arcChainId: getArcChainId(network),
    arcChainName: network === "mainnet" ? "Arc Mainnet" : "Arc Testnet",
    arcRpcUrl: getArcRpcUrl(network),
    arcExplorerBaseUrl: getArcExplorerBaseUrl(network),
    walrusAggregatorUrl: getWalrusAggregatorUrl(network),
    receiptUsdc: getArcReceiptUsdcAmount(network),
  };
}

export default function HomePage() {
  const initialNetwork = getArcNetwork();
  const sampleReceipts = {
    testnet: getSampleReceipt("testnet", "testnet"),
    mainnet: getSampleReceipt("mainnet", "mainnet"),
  };
  const networkConfigs = {
    testnet: buildNetworkConfig("testnet"),
    mainnet: buildNetworkConfig("mainnet"),
  };

  return (
    <AgentSealLanding
      presets={PROMPT_PRESETS}
      initialNetwork={initialNetwork}
      sampleReceipts={sampleReceipts}
      networkConfigs={networkConfigs}
    />
  );
}
