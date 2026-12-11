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
}

interface ProviderError {
  code?: number;
  message?: string;
}

export function getEthereumProvider(): Eip1193Provider | null {
  if (typeof window === "undefined") return null;
  const provider = (
    window as unknown as { ethereum?: Eip1193Provider }
  ).ethereum;
  return provider ?? null;
}

function getProviderErrorMessage(err: unknown, fallback: string): string {
  if (!err || typeof err !== "object") return fallback;
  const { code, message } = err as ProviderError;
  if (code === 4001) return "Transaction rejected in wallet.";
  if (typeof message === "string" && message.trim()) {
    return message.length > 140 ? `${message.slice(0, 140)}...` : message;
  }
  return fallback;
}

async function ensureArcChain(
  provider: Eip1193Provider,
  txRequest: ArcTxRequest
): Promise<void> {
  const targetChainHex = `0x${txRequest.chainId.toString(16)}`;
  const currentChainHex = (await provider.request({
    method: "eth_chainId",
  })) as string | undefined;

  if (currentChainHex?.toLowerCase() === targetChainHex.toLowerCase()) {
    return;
  }

  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: targetChainHex }],
    });
  } catch (err) {
    const code = (err as ProviderError | undefined)?.code;
    if (code !== 4902) {
      throw new Error(
        getProviderErrorMessage(
          err,
          `Switch wallet to ${txRequest.chainName} (Chain ${txRequest.chainId}) to pay.`
        )
      );
    }

    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: targetChainHex,
          chainName: txRequest.chainName,
          nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
          rpcUrls: [txRequest.rpcUrl],
          blockExplorerUrls: [txRequest.explorerBaseUrl],
        },
      ],
    });
  }
}

/**
 * Switches the connected browser wallet to Arc if needed and submits
 * the USDC + AgentSeal calldata transaction via EIP-1193.
 */
export async function sendArcSealTransaction(
  provider: Eip1193Provider,
  fromAddress: string,
  txRequest: ArcTxRequest
): Promise<string> {
  try {
    await ensureArcChain(provider, txRequest);
    const txHash = await provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: fromAddress,
          to: txRequest.to ?? fromAddress,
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
