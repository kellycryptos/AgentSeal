import type { NetworkRuntimeConfig } from "./networks";
import type { ArcTxRequest } from "./types";

export interface Eip1193Provider {
  request: (args: {
    method: string;
    params?: unknown[];
  }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (
    event: string,
    listener: (...args: unknown[]) => void
  ) => void;
  isMetaMask?: boolean;
  isRabby?: boolean;
  providers?: Eip1193Provider[];
}

export interface Eip6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

export interface Eip6963ProviderDetail {
  info: Eip6963ProviderInfo;
  provider: Eip1193Provider;
}

interface ProviderError {
  code?: number;
  message?: string;
  data?: { originalError?: { code?: number; message?: string } };
  cause?: { code?: number; message?: string };
}

export interface ArcChainSwitchConfig {
  chainId: number;
  chainName: string;
  rpcUrl: string;
  explorerBaseUrl: string;
}

const discoveredEip6963 = new Map<string, Eip6963ProviderDetail>();
let eip6963Initialized = false;

function initEip6963Discovery() {
  if (typeof window === "undefined" || eip6963Initialized) return;
  eip6963Initialized = true;

  window.addEventListener("eip6963:announceProvider", (event: Event) => {
    const detail = (event as CustomEvent<Eip6963ProviderDetail>).detail;
    if (detail?.info?.uuid && detail?.provider) {
      discoveredEip6963.set(detail.info.uuid, detail);
    }
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

/** Returns all discovered EIP-6963 wallet providers (MetaMask, Rabby, etc.). */
export function getEip6963Providers(): Eip6963ProviderDetail[] {
  initEip6963Discovery();
  return Array.from(discoveredEip6963.values());
}

export function getEthereumProvider(): Eip1193Provider | null {
  if (typeof window === "undefined") return null;
  initEip6963Discovery();
  const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  if (eth) return eth;
  const firstAnnounced = discoveredEip6963.values().next().value;
  return firstAnnounced?.provider ?? null;
}

export function parseChainIdHex(chainIdHex: unknown): number | null {
  if (typeof chainIdHex === "number" && Number.isFinite(chainIdHex)) {
    return chainIdHex;
  }
  if (typeof chainIdHex !== "string" || !chainIdHex.trim()) return null;
  const trimmed = chainIdHex.trim();
  const parsed = trimmed.startsWith("0x")
    ? Number.parseInt(trimmed, 16)
    : Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function getWalletChainId(
  provider: Eip1193Provider
): Promise<number | null> {
  try {
    const raw = await provider.request({ method: "eth_chainId" });
    return parseChainIdHex(raw);
  } catch {
    return null;
  }
}

export async function connectEvmWallet(
  provider: Eip1193Provider
): Promise<{ address: string; chainId: number | null }> {
  const accounts = (await provider.request({
    method: "eth_requestAccounts",
  })) as string[] | undefined;

  const address = accounts?.[0];
  if (!address) {
    throw new Error("No wallet account selected.");
  }

  const chainId = await getWalletChainId(provider);
  return { address, chainId };
}

function getProviderErrorMessage(err: unknown, fallback: string): string {
  if (!err || typeof err !== "object") return fallback;
  const { code, message } = err as ProviderError;
  if (code === 4001) return "Request rejected in wallet.";
  if (typeof message === "string" && message.trim()) {
    return message.length > 140 ? `${message.slice(0, 140)}...` : message;
  }
  return fallback;
}

function isMissingChainError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const typed = err as ProviderError;
  const codes = [
    typed.code,
    typed.data?.originalError?.code,
    typed.cause?.code,
  ];
  if (codes.includes(4902)) return true;

  const messages = [
    typed.message,
    typed.data?.originalError?.message,
    typed.cause?.message,
  ];
  return messages.some(
    (msg) =>
      typeof msg === "string" &&
      /unrecognized chain|unknown chain|not been added|try adding the chain/i.test(
        msg
      )
  );
}

export function toArcSwitchConfig(
  networkConfig: NetworkRuntimeConfig
): ArcChainSwitchConfig {
  return {
    chainId: networkConfig.arcChainId,
    chainName: networkConfig.arcChainName,
    rpcUrl: networkConfig.arcRpcUrl,
    explorerBaseUrl: networkConfig.arcExplorerBaseUrl,
  };
}

export async function switchOrAddArcChain(
  provider: Eip1193Provider,
  chainConfig: ArcChainSwitchConfig
): Promise<number> {
  const targetChainHex = `0x${chainConfig.chainId.toString(16)}`;
  const currentChainId = await getWalletChainId(provider);

  if (currentChainId === chainConfig.chainId) {
    return chainConfig.chainId;
  }

  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: targetChainHex }],
    });
  } catch (err) {
    if (!isMissingChainError(err)) {
      throw new Error(
        getProviderErrorMessage(
          err,
          `Switch wallet to ${chainConfig.chainName} (Chain ${chainConfig.chainId}).`
        )
      );
    }

    try {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: targetChainHex,
            chainName: chainConfig.chainName,
            nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
            rpcUrls: [chainConfig.rpcUrl],
            blockExplorerUrls: [chainConfig.explorerBaseUrl],
          },
        ],
      });
    } catch (addErr) {
      throw new Error(
        getProviderErrorMessage(
          addErr,
          `Could not add ${chainConfig.chainName} (Chain ${chainConfig.chainId}) to wallet.`
        )
      );
    }
  }

  let confirmedChainId = await getWalletChainId(provider);
  if (confirmedChainId !== chainConfig.chainId) {
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: targetChainHex }],
      });
      confirmedChainId = await getWalletChainId(provider);
    } catch {
      // Handled by the strict check below
    }
  }

  if (confirmedChainId !== null && confirmedChainId !== chainConfig.chainId) {
    throw new Error(
      `Wallet is still on Chain ${confirmedChainId}. Switch to ${chainConfig.chainName} (Chain ${chainConfig.chainId}) to pay in USDC.`
    );
  }

  return chainConfig.chainId;
}

/**
 * Switches the connected browser wallet to the target Arc network if needed
 * and submits the USDC + AgentSeal calldata transaction via EIP-1193.
 */
export async function sendArcSealTransaction(
  provider: Eip1193Provider,
  fromAddress: string,
  txRequest: ArcTxRequest
): Promise<string> {
  try {
    const activeChainId = await switchOrAddArcChain(provider, txRequest);
    const verifiedChainId = await getWalletChainId(provider);
    if (verifiedChainId !== null && verifiedChainId !== activeChainId) {
      throw new Error(
        `Wallet stayed on Chain ${verifiedChainId} instead of ${txRequest.chainName} (${txRequest.chainId}).`
      );
    }

    if (!txRequest.to) {
      throw new Error(
        "Missing Arc recipient address on server; cannot submit wallet payment."
      );
    }

    const txHash = await provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: fromAddress,
          to: txRequest.to,
          value: txRequest.valueHex,
          data: txRequest.data,
        },
      ],
    });

    if (typeof txHash !== "string" || !txHash.startsWith("0x")) {
      throw new Error("Wallet did not return a valid transaction hash.");
    }
    return txHash;
  } catch (err) {
    throw new Error(
      getProviderErrorMessage(err, "Wallet transaction failed.")
    );
  }
}
