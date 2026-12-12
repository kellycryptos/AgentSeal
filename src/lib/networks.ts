import type { ChainNetwork } from "./types";

export const ARC_TESTNET_CHAIN_ID = 5042002;
export const ARC_MAINNET_CHAIN_ID = 5042;

export interface NetworkRuntimeConfig {
  network: ChainNetwork;
  label: string;
  arcChainId: number;
  arcChainName: string;
  arcRpcUrl: string;
  arcExplorerBaseUrl: string;
  walrusAggregatorUrl: string;
  receiptUsdc: string;
}

export const DEFAULT_NETWORK_CONFIGS: Record<
  ChainNetwork,
  NetworkRuntimeConfig
> = {
  testnet: {
    network: "testnet",
    label: "Testnet",
    arcChainId: ARC_TESTNET_CHAIN_ID,
    arcChainName: "Arc Testnet",
    arcRpcUrl: "https://rpc.testnet.arc.io",
    arcExplorerBaseUrl: "https://explorer.testnet.arc.io",
    walrusAggregatorUrl: "https://aggregator.walrus-testnet.walrus.space",
    receiptUsdc: "0.0001",
  },
  mainnet: {
    network: "mainnet",
    label: "Mainnet",
    arcChainId: ARC_MAINNET_CHAIN_ID,
    arcChainName: "Arc Mainnet",
    arcRpcUrl: "https://rpc.mainnet.arc.io",
    arcExplorerBaseUrl: "https://explorer.arc.io",
    walrusAggregatorUrl: "https://aggregator.walrus-mainnet.walrus.space",
    receiptUsdc: "0.0001",
  },
};

export function getArcExplorerTxUrlForNetwork(
  txHash: string,
  network: ChainNetwork,
  explorerBaseUrl = DEFAULT_NETWORK_CONFIGS[network].arcExplorerBaseUrl
): string {
  return `${explorerBaseUrl.replace(/\/+$/, "")}/tx/${txHash}`;
}

export function getWalrusBlobUrlForNetwork(
  walrusBlobId: string,
  network: ChainNetwork,
  aggregatorUrl = DEFAULT_NETWORK_CONFIGS[network].walrusAggregatorUrl
): string {
  return `${aggregatorUrl.replace(/\/+$/, "")}/v1/blobs/${encodeURIComponent(walrusBlobId)}`;
}
