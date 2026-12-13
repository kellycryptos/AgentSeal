import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  isAddress,
  isHash,
  parseUnits,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  type CalldataBinding,
  decodeCalldataHex,
  encodeCalldataHex,
  formatCalldataMemo,
  sha256Hex,
} from "./crypto";
import {
  ARC_MAINNET_CHAIN_ID,
  ARC_TESTNET_CHAIN_ID,
  DEFAULT_NETWORK_CONFIGS,
  getArcExplorerTxUrlForNetwork,
} from "./networks";
import type { ArcTxRequest, ChainNetwork, ExecutionMode } from "./types";

export { ARC_MAINNET_CHAIN_ID, ARC_TESTNET_CHAIN_ID };

export function getArcNetwork(): ChainNetwork {
  return process.env.ARC_NETWORK?.trim().toLowerCase() === "testnet"
    ? "testnet"
    : "mainnet";
}

function pickArcEnv(
  network: ChainNetwork,
  testnetKey: string,
  mainnetKey: string,
  genericKey: string,
  allowCrossNetworkFallback = false
): string | undefined {
  const scoped =
    network === "mainnet" ? process.env[mainnetKey] : process.env[testnetKey];
  if (scoped?.trim()) return scoped.trim();
  if (allowCrossNetworkFallback || network === getArcNetwork()) {
    const generic = process.env[genericKey];
    if (generic?.trim()) return generic.trim();
  }
  return undefined;
}

export function getArcChainId(network = getArcNetwork()): number {
  const override = pickArcEnv(
    network,
    "ARC_TESTNET_CHAIN_ID",
    "ARC_MAINNET_CHAIN_ID",
    "ARC_CHAIN_ID"
  );
  if (override && /^\d+$/.test(override)) return Number(override);
  return DEFAULT_NETWORK_CONFIGS[network].arcChainId;
}

export function getArcRpcUrl(network = getArcNetwork()): string {
  return (
    pickArcEnv(
      network,
      "ARC_TESTNET_RPC_URL",
      "ARC_MAINNET_RPC_URL",
      "ARC_RPC_URL"
    ) || DEFAULT_NETWORK_CONFIGS[network].arcRpcUrl
  );
}

export function getArcExplorerBaseUrl(network = getArcNetwork()): string {
  const override = pickArcEnv(
    network,
    "ARC_TESTNET_EXPLORER_URL",
    "ARC_MAINNET_EXPLORER_URL",
    "ARC_EXPLORER_URL"
  )?.replace(/\/+$/, "");
  return override || DEFAULT_NETWORK_CONFIGS[network].arcExplorerBaseUrl;
}

export function getArcExplorerTxUrl(
  txHash: string,
  network = getArcNetwork()
): string {
  return getArcExplorerTxUrlForNetwork(
    txHash,
    network,
    getArcExplorerBaseUrl(network)
  );
}

export function createArcChain(network = getArcNetwork()) {
  const chainId = getArcChainId(network);
  const rpcUrl = getArcRpcUrl(network);
  const explorerUrl = getArcExplorerBaseUrl(network);

  return defineChain({
    id: chainId,
    name: DEFAULT_NETWORK_CONFIGS[network].arcChainName,
    nativeCurrency: {
      name: "USDC",
      symbol: "USDC",
      decimals: 18,
    },
    rpcUrls: {
      default: { http: [rpcUrl] },
    },
    blockExplorers: {
      default: { name: "Arc Explorer", url: explorerUrl },
    },
    testnet: network === "testnet",
  });
}

export interface ArcReceiptResult {
  mode: ExecutionMode;
  network: ChainNetwork;
  arcTxHash: string;
  arcExplorerUrl: string;
  arcChainId: number;
  calldataHex: string;
  calldataMemo: string;
  warning?: string;
}

function normalizePrivateKey(raw: string): `0x${string}` {
  const trimmed = raw.trim();
  return (trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`) as `0x${string}`;
}

function getArcPrivateKey(network = getArcNetwork()): string | undefined {
  return pickArcEnv(
    network,
    "ARC_TESTNET_PRIVATE_KEY",
    "ARC_MAINNET_PRIVATE_KEY",
    "ARC_PRIVATE_KEY",
    true
  );
}

function getArcRecipientAddress(
  network = getArcNetwork()
): `0x${string}` | null {
  const configured = pickArcEnv(
    network,
    "ARC_TESTNET_RECIPIENT_ADDRESS",
    "ARC_MAINNET_RECIPIENT_ADDRESS",
    "ARC_RECIPIENT_ADDRESS",
    true
  );
  if (configured && isAddress(configured)) {
    return configured as `0x${string}`;
  }
  const rawKey = getArcPrivateKey(network);
  if (rawKey) {
    try {
      return privateKeyToAccount(normalizePrivateKey(rawKey)).address;
    } catch {
      return null;
    }
  }
  return null;
}

export function getArcReceiptUsdcAmount(
  network = getArcNetwork()
): string {
  return (
    pickArcEnv(
      network,
      "ARC_TESTNET_RECEIPT_USDC",
      "ARC_MAINNET_RECEIPT_USDC",
      "ARC_RECEIPT_USDC",
      true
    ) || DEFAULT_NETWORK_CONFIGS[network].receiptUsdc
  );
}

/** Stand-in hash for a run that sends nothing. It exists on no chain. */
export function getSimulatedArcTxHash(
  memo: string,
  network: ChainNetwork
): string {
  return `0x${sha256Hex(network === "mainnet" ? `arc-demo:mainnet:${memo}` : `arc-demo:${memo}`)}`;
}

/** What a wallet-paid receipt must actually pay before it is accepted. */
export function getArcPaymentRequirement(network = getArcNetwork()) {
  return {
    to: getArcRecipientAddress(network),
    minValue: parseUnits(getArcReceiptUsdcAmount(network), 18),
  };
}

/** Builds the EVM transaction request parameters for client-wallet Arc USDC settlement. */
export function buildClientArcTxRequest(
  binding: CalldataBinding,
  network = getArcNetwork()
): ArcTxRequest {
  const chainId = getArcChainId(network);
  const amountUsdc = getArcReceiptUsdcAmount(network);

  return {
    chainId,
    chainName: DEFAULT_NETWORK_CONFIGS[network].arcChainName,
    network,
    rpcUrl: getArcRpcUrl(network),
    explorerBaseUrl: getArcExplorerBaseUrl(network),
    to: getArcRecipientAddress(network),
    valueHex: toHex(parseUnits(amountUsdc, 18)),
    amountUsdc,
    data: encodeCalldataHex(binding),
    memo: formatCalldataMemo(binding),
  };
}

export async function sendArcReceipt(
  binding: CalldataBinding,
  network = getArcNetwork(),
  options: { live?: boolean } = {}
): Promise<ArcReceiptResult> {
  const chainId = getArcChainId(network);
  const calldataMemo = formatCalldataMemo(binding);
  const calldataHex = encodeCalldataHex(binding);
  const rawKey = getArcPrivateKey(network);

  const receiptFor = (
    mode: ExecutionMode,
    arcTxHash: string,
    warning?: string
  ): ArcReceiptResult => ({
    mode,
    network,
    arcTxHash,
    arcExplorerUrl: getArcExplorerTxUrl(arcTxHash, network),
    arcChainId: chainId,
    calldataHex,
    calldataMemo,
    ...(warning ? { warning } : {}),
  });

  const simulated = (warning?: string) =>
    receiptFor(
      "demo",
      getSimulatedArcTxHash(calldataMemo, network),
      warning
    );

  if (!rawKey || options.live === false) return simulated();

  // Once a hash exists, money may have moved, so it must never be discarded.
  let sentHash: `0x${string}` | undefined;
  try {
    const rpcUrl = getArcRpcUrl(network);
    const chain = createArcChain(network);
    const account = privateKeyToAccount(normalizePrivateKey(rawKey));
    const recipient = getArcRecipientAddress(network) ?? account.address;
    const usdcAmount = getArcReceiptUsdcAmount(network);

    const publicClient = createPublicClient({
      chain,
      transport: http(rpcUrl, { timeout: 15_000 }),
    });
    const walletClient = createWalletClient({
      account,
      chain,
      transport: http(rpcUrl, { timeout: 15_000 }),
    });

    sentHash = await walletClient.sendTransaction({
      to: recipient,
      value: parseUnits(usdcAmount, 18),
      data: calldataHex,
    });

    const txReceipt = await publicClient.waitForTransactionReceipt({
      hash: sentHash,
      timeout: 30_000,
    });
    if (txReceipt.status !== "success") {
      return simulated(
        `Arc transaction ${sentHash} reverted, so this run is not sealed on-chain.`
      );
    }

    return receiptFor("live", sentHash);
  } catch (err) {
    if (sentHash) {
      return receiptFor(
        "live",
        sentHash,
        "Arc transaction was sent but not confirmed yet. Verify it again shortly."
      );
    }
    return simulated(
      `Arc ${network} settlement failed (${err instanceof Error ? err.message : "error"}); used Demo Mode receipt.`
    );
  }
}

export interface OnChainArcLookup {
  arcTxHash: string;
  network: ChainNetwork;
  memo: string;
  binding: CalldataBinding;
  from: string;
  to: string | null;
}

export async function fetchOnChainArcBinding(
  txHash: string,
  network = getArcNetwork()
): Promise<OnChainArcLookup | null> {
  if (!isHash(txHash)) return null;

  try {
    const rpcUrl = getArcRpcUrl(network);
    const chain = createArcChain(network);
    const publicClient = createPublicClient({
      chain,
      transport: http(rpcUrl, { timeout: 10_000 }),
    });

    const [tx, txReceipt] = await Promise.all([
      publicClient.getTransaction({ hash: txHash }),
      publicClient.getTransactionReceipt({ hash: txHash }).catch(() => null),
    ]);
    if (!tx || !tx.input || txReceipt?.status !== "success") return null;

    const decoded = decodeCalldataHex(tx.input);
    if (!decoded) return null;

    return {
      arcTxHash: tx.hash,
      network,
      memo: decoded.memo,
      binding: decoded.binding,
      from: tx.from,
      to: tx.to,
    };
  } catch {
    return null;
  }
}

export type ClientArcVerifyResult =
  | { ok: true; result: ArcReceiptResult }
  | { ok: false; error: string };

/**
 * Waits for a user-signed Arc transaction and verifies that it succeeded
 * and committed the expected SHA-256 + Walrus + Morse binding in calldata.
 */
export async function verifyClientArcReceipt(
  txHash: string,
  expectedBinding: CalldataBinding,
  network = getArcNetwork(),
  payment = getArcPaymentRequirement(network)
): Promise<ClientArcVerifyResult> {
  if (!isHash(txHash)) {
    return { ok: false, error: "Invalid Arc transaction hash." };
  }

  const chainId = getArcChainId(network);
  const rpcUrl = getArcRpcUrl(network);
  const chain = createArcChain(network);
  const publicClient = createPublicClient({
    chain,
    transport: http(rpcUrl, { timeout: 15_000 }),
  });

  try {
    const txReceipt = await publicClient.waitForTransactionReceipt({
      hash: txHash,
      timeout: 30_000,
    });
    if (txReceipt.status !== "success") {
      return {
        ok: false,
        error: "Arc transaction reverted and was not sealed.",
      };
    }

    const tx = await publicClient.getTransaction({ hash: txHash });
    const decoded = tx?.input ? decodeCalldataHex(tx.input) : null;
    if (!decoded) {
      return {
        ok: false,
        error: "Arc transaction calldata is missing a valid AgentSeal binding.",
      };
    }

    const matches =
      decoded.binding.sha256.toLowerCase() ===
        expectedBinding.sha256.toLowerCase() &&
      decoded.binding.walrusBlobId === expectedBinding.walrusBlobId &&
      decoded.binding.morseEntryId === expectedBinding.morseEntryId &&
      decoded.binding.signature === expectedBinding.signature;

    if (!matches) {
      return {
        ok: false,
        error:
          "Arc transaction calldata does not match the prepared Walrus/SHA-256 seal.",
      };
    }

    if (tx.value < payment.minValue) {
      return { ok: false, error: "Arc transaction did not pay the receipt fee." };
    }
    if (payment.to && tx.to?.toLowerCase() !== payment.to.toLowerCase()) {
      return {
        ok: false,
        error: "Arc transaction paid the wrong recipient.",
      };
    }

    return {
      ok: true,
      result: {
        mode: "live",
        network,
        arcTxHash: tx.hash,
        arcExplorerUrl: getArcExplorerTxUrl(tx.hash, network),
        arcChainId: chainId,
        calldataHex: encodeCalldataHex(decoded.binding),
        calldataMemo: decoded.memo,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `Could not confirm Arc transaction (${err instanceof Error ? err.message : "RPC timeout"}).`,
    };
  }
}
