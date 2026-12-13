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

export const VERIFIED_MAINNET_PROOF = {
  arcTxHash:
    "0x92eedaff662dc8f9c92f93e42a06704f872816a64f86cd35ce6b15b95d156c9c",
  arcExplorerUrl:
    "https://explorer.arc.io/tx/0x92eedaff662dc8f9c92f93e42a06704f872816a64f86cd35ce6b15b95d156c9c",
  walrusBlobId: "Jz18w5K0CXakQglaYXWcncjzddKLylkamq21TukAPSg",
  walrusBlobUrl:
    "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/Jz18w5K0CXakQglaYXWcncjzddKLylkamq21TukAPSg",
  morseEntryId:
    "0xf52823deb09d43cb1ff26777111875ef55bbecc6a6da2e94dfdda56f6abd4993:agentseal:0",
  sha256:
    "1ad60b82bcb67338d57f94d9b1a6b7b02c7854b349ea3d3d27d771618a2131f5",
} as const;
