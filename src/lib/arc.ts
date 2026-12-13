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

export class ArcSettlementError extends Error {
  readonly network: ChainNetwork;
  readonly arcTxHash?: string;
  readonly arcExplorerUrl?: string;
  readonly timedOut: boolean;

  constructor(
    message: string,
    opts: {
      network: ChainNetwork;
      arcTxHash?: string;
      arcExplorerUrl?: string;
      timedOut?: boolean;
    }
  ) {
    super(message);
    this.name = "ArcSettlementError";
    this.network = opts.network;
    this.arcTxHash = opts.arcTxHash;
    this.arcExplorerUrl = opts.arcExplorerUrl;
    this.timedOut = Boolean(opts.timedOut);
  }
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

export function hasArcLiveKey(network = getArcNetwork()): boolean {
  return Boolean(getArcPrivateKey(network));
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

export function hasArcRecipient(network = getArcNetwork()): boolean {
  return Boolean(getArcRecipientAddress(network));
}

export function getArcReceiptUsdcAmount(
  network = getArcNetwork()
): string {
  const configured =
    pickArcEnv(
      network,
      "ARC_TESTNET_RECEIPT_USDC",
      "ARC_MAINNET_RECEIPT_USDC",
      "ARC_RECEIPT_USDC",
      true
    ) || DEFAULT_NETWORK_CONFIGS[network].receiptUsdc;
  const maxAllowed =
    process.env.AGENTSEAL_MAX_ARC_RECEIPT_USDC?.trim() || "0.01";
  try {
    const valWei = parseUnits(configured, 18);
    const maxWei = parseUnits(maxAllowed, 18);
    if (valWei <= BigInt(0)) return DEFAULT_NETWORK_CONFIGS[network].receiptUsdc;
    if (valWei > maxWei) return maxAllowed;
    return configured;
  } catch {
    return DEFAULT_NETWORK_CONFIGS[network].receiptUsdc;
  }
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
  options?: { simulateOnly?: boolean }
): Promise<ArcReceiptResult> {
  const chainId = getArcChainId(network);
  const calldataMemo = formatCalldataMemo(binding);
  const calldataHex = encodeCalldataHex(binding);
  const rawKey = options?.simulateOnly ? undefined : getArcPrivateKey(network);

  if (!rawKey) {
    const hashSeed =
      network === "mainnet"
        ? `arc-demo:mainnet:${calldataMemo}`
        : `arc-demo:${calldataMemo}`;
    const simulatedHash = `0x${sha256Hex(hashSeed)}`;
    return {
      mode: "demo",
      network,
      arcTxHash: simulatedHash,
      arcExplorerUrl: getArcExplorerTxUrl(simulatedHash, network),
      arcChainId: chainId,
      calldataHex,
      calldataMemo,
    };
  }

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

  let submittedHash: `0x${string}`;
  try {
    submittedHash = await walletClient.sendTransaction({
      to: recipient,
      value: parseUnits(usdcAmount, 18),
      data: calldataHex,
    });
  } catch (err) {
    throw new ArcSettlementError(
      `Arc ${network} transaction submission failed (${err instanceof Error ? err.message : "error"}).`,
      { network }
    );
  }

  const explorerUrl = getArcExplorerTxUrl(submittedHash, network);
  let txReceipt;
  try {
    txReceipt = await publicClient.waitForTransactionReceipt({
      hash: submittedHash,
      timeout: 30_000,
    });
  } catch (err) {
    throw new ArcSettlementError(
      `Arc ${network} transaction broadcast (${submittedHash}) timed out awaiting confirmation (${err instanceof Error ? err.message : "RPC timeout"}).`,
      {
        network,
        arcTxHash: submittedHash,
        arcExplorerUrl: explorerUrl,
        timedOut: true,
      }
    );
  }

  if (txReceipt.status !== "success") {
    throw new ArcSettlementError(
      `Arc ${network} transaction reverted (${submittedHash}).`,
      {
        network,
        arcTxHash: submittedHash,
        arcExplorerUrl: explorerUrl,
        timedOut: false,
      }
    );
  }

  return {
    mode: "live",
    network,
    arcTxHash: submittedHash,
    arcExplorerUrl: explorerUrl,
    arcChainId: chainId,
    calldataHex,
    calldataMemo,
  };
}

export interface OnChainArcLookup {
  arcTxHash: string;
  network: ChainNetwork;
  chainId: number;
  memo: string;
  binding: CalldataBinding;
  from: string;
  to: string | null;
  value: bigint;
}

export async function fetchOnChainArcBinding(
  txHash: string,
  network = getArcNetwork()
): Promise<OnChainArcLookup | null> {
  if (!isHash(txHash)) return null;

  const expectedChainId = getArcChainId(network);
  const rpcUrl = getArcRpcUrl(network);
  const chain = createArcChain(network);
  const publicClient = createPublicClient({
    chain,
    transport: http(rpcUrl, { timeout: 12_000, retryCount: 1, retryDelay: 300 }),
  });

  try {
    const [tx, txReceipt] = await Promise.all([
      publicClient.getTransaction({ hash: txHash }),
      publicClient.getTransactionReceipt({ hash: txHash }).catch(() => null),
    ]);
    if (!tx || !tx.input || txReceipt?.status !== "success") return null;

    if (tx.chainId !== undefined) {
      if (Number(tx.chainId) !== expectedChainId) return null;
    } else {
      const rpcChainId = await publicClient.getChainId().catch(() => null);
      if (rpcChainId !== null && rpcChainId !== expectedChainId) return null;
    }

    const decoded = decodeCalldataHex(tx.input);
    if (!decoded) return null;

    return {
      arcTxHash: tx.hash,
      network,
      chainId: expectedChainId,
      memo: decoded.memo,
      binding: decoded.binding,
      from: tx.from,
      to: tx.to,
      value: tx.value,
    };
  } catch {
    return null;
  }
}

export type ClientArcVerifyResult =
  | { ok: true; result: ArcReceiptResult }
  | { ok: false; error: string };

export interface VerifyClientArcOptions {
  expectedRecipient?: string | null;
  minAmountUsdc?: string;
}

/**
 * Waits for a user-signed Arc transaction and verifies that it succeeded,
 * ran on the expected Arc chain, paid the required USDC amount to the expected
 * recipient, and committed the expected SHA-256 + Walrus + Morse binding in calldata.
 */
export async function verifyClientArcReceipt(
  txHash: string,
  expectedBinding: CalldataBinding,
  network = getArcNetwork(),
  options?: VerifyClientArcOptions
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
    const rpcChainId = await publicClient.getChainId();
    if (rpcChainId !== chainId) {
      return {
        ok: false,
        error: `Arc RPC chain (${rpcChainId}) does not match expected ${network} chain (${chainId}).`,
      };
    }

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
    if (!tx) {
      return {
        ok: false,
        error: "Arc transaction could not be loaded from RPC.",
      };
    }
    if (tx.chainId !== undefined && Number(tx.chainId) !== chainId) {
      return {
        ok: false,
        error: `Transaction chainId (${tx.chainId}) does not match expected Arc ${network} (${chainId}).`,
      };
    }

    const expectedRecipient =
      options?.expectedRecipient !== undefined
        ? options.expectedRecipient
        : getArcRecipientAddress(network);
    if (expectedRecipient) {
      if (!tx.to || tx.to.toLowerCase() !== expectedRecipient.toLowerCase()) {
        return {
          ok: false,
          error: "Arc transaction recipient does not match configured AgentSeal address.",
        };
      }
    } else if (!tx.to) {
      return {
        ok: false,
        error: "Arc transaction is missing a valid recipient address.",
      };
    }

    const minAmountUsdc =
      options?.minAmountUsdc ?? getArcReceiptUsdcAmount(network);
    const minWei = parseUnits(minAmountUsdc, 18);
    if (tx.value < minWei) {
      return {
        ok: false,
        error: `Arc transaction value is below the required ${minAmountUsdc} USDC receipt payment.`,
      };
    }

    const decoded = tx.input ? decodeCalldataHex(tx.input) : null;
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
      decoded.binding.morseEntryId === expectedBinding.morseEntryId;

    if (!matches) {
      return {
        ok: false,
        error:
          "Arc transaction calldata does not match the prepared Walrus/SHA-256 seal.",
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
