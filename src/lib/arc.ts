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
import type { ArcTxRequest, ChainNetwork, ExecutionMode } from "./types";

export const ARC_TESTNET_CHAIN_ID = 5042002;
export const ARC_MAINNET_CHAIN_ID = 5042;

export function getArcNetwork(): ChainNetwork {
  return process.env.ARC_NETWORK?.trim().toLowerCase() === "mainnet"
    ? "mainnet"
    : "testnet";
}

export function getArcChainId(network = getArcNetwork()): number {
  const override = process.env.ARC_CHAIN_ID?.trim();
  if (override && /^\d+$/.test(override)) return Number(override);
  return network === "mainnet" ? ARC_MAINNET_CHAIN_ID : ARC_TESTNET_CHAIN_ID;
}

export function getArcRpcUrl(network = getArcNetwork()): string {
  const override = process.env.ARC_RPC_URL?.trim();
  if (override) return override;
  return network === "mainnet"
    ? "https://rpc.mainnet.arc.io"
    : "https://rpc.testnet.arc.io";
}

export function getArcExplorerBaseUrl(network = getArcNetwork()): string {
  const override = process.env.ARC_EXPLORER_URL?.trim().replace(/\/+$/, "");
  if (override) return override;
  return network === "mainnet"
    ? "https://explorer.arc.io"
    : "https://explorer.testnet.arc.io";
}

export function getArcExplorerTxUrl(
  txHash: string,
  network = getArcNetwork()
): string {
  return `${getArcExplorerBaseUrl(network)}/tx/${txHash}`;
}

export function createArcChain(network = getArcNetwork()) {
  const chainId = getArcChainId(network);
  const rpcUrl = getArcRpcUrl(network);
  const explorerUrl = getArcExplorerBaseUrl(network);

  return defineChain({
    id: chainId,
    name: network === "mainnet" ? "Arc" : "Arc Testnet",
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

function getArcRecipientAddress(): string | null {
  const configured = process.env.ARC_RECIPIENT_ADDRESS?.trim();
  if (configured && isAddress(configured)) {
    return configured;
  }
  const rawKey = process.env.ARC_PRIVATE_KEY?.trim();
  if (rawKey) {
    try {
      return privateKeyToAccount(normalizePrivateKey(rawKey)).address;
    } catch {
      return null;
    }
  }
  return null;
}

function getArcReceiptUsdcAmount(): string {
  return process.env.ARC_RECEIPT_USDC?.trim() || "0.0001";
}

/** Builds the EVM transaction request parameters for client-wallet Arc USDC settlement. */
export function buildClientArcTxRequest(binding: CalldataBinding): ArcTxRequest {
  const network = getArcNetwork();
  const chainId = getArcChainId(network);
  const amountUsdc = getArcReceiptUsdcAmount();

  return {
    chainId,
    chainName: network === "mainnet" ? "Arc" : "Arc Testnet",
    network,
    rpcUrl: getArcRpcUrl(network),
    explorerBaseUrl: getArcExplorerBaseUrl(network),
    to: getArcRecipientAddress(),
    valueHex: toHex(parseUnits(amountUsdc, 18)),
    amountUsdc,
    data: encodeCalldataHex(binding),
    memo: formatCalldataMemo(binding),
  };
}

export async function sendArcReceipt(
  binding: CalldataBinding
): Promise<ArcReceiptResult> {
  const network = getArcNetwork();
  const chainId = getArcChainId(network);
  const calldataMemo = formatCalldataMemo(binding);
  const calldataHex = encodeCalldataHex(binding);
  const rawKey = process.env.ARC_PRIVATE_KEY?.trim();

  if (!rawKey) {
    const simulatedHash = `0x${sha256Hex(`arc-demo:${calldataMemo}`)}`;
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

  try {
    const rpcUrl = getArcRpcUrl(network);
    const chain = createArcChain(network);
    const account = privateKeyToAccount(normalizePrivateKey(rawKey));
    const configuredRecipient = process.env.ARC_RECIPIENT_ADDRESS?.trim();
    const recipient =
      configuredRecipient && isAddress(configuredRecipient)
        ? configuredRecipient
        : account.address;
    const usdcAmount = process.env.ARC_RECEIPT_USDC?.trim() || "0.0001";

    const publicClient = createPublicClient({
      chain,
      transport: http(rpcUrl, { timeout: 15_000 }),
    });
    const walletClient = createWalletClient({
      account,
      chain,
      transport: http(rpcUrl, { timeout: 15_000 }),
    });

    const hash = await walletClient.sendTransaction({
      to: recipient,
      value: parseUnits(usdcAmount, 18),
      data: calldataHex,
    });

    await publicClient.waitForTransactionReceipt({
      hash,
      timeout: 30_000,
    });

    return {
      mode: "live",
      network,
      arcTxHash: hash,
      arcExplorerUrl: getArcExplorerTxUrl(hash, network),
      arcChainId: chainId,
      calldataHex,
      calldataMemo,
    };
  } catch (err) {
    const simulatedHash = `0x${sha256Hex(`arc-demo:${calldataMemo}`)}`;
    return {
      mode: "demo",
      network,
      arcTxHash: simulatedHash,
      arcExplorerUrl: getArcExplorerTxUrl(simulatedHash, network),
      arcChainId: chainId,
      calldataHex,
      calldataMemo,
      warning: `Arc ${network} settlement failed (${err instanceof Error ? err.message : "error"}); used Demo Mode receipt.`,
    };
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
  txHash: string
): Promise<OnChainArcLookup | null> {
  if (!isHash(txHash)) return null;

  const network = getArcNetwork();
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
  expectedBinding: CalldataBinding
): Promise<ClientArcVerifyResult> {
  if (!isHash(txHash)) {
    return { ok: false, error: "Invalid Arc transaction hash." };
  }

  const network = getArcNetwork();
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
