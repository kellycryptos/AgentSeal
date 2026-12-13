export type ExecutionMode = "live" | "demo";
export type ChainNetwork = "testnet" | "mainnet";

export interface AgentMetadata {
  model: string;
  provider: string;
  timestamp: string;
  presetId?: string;
  promptHash: string;
}

export interface AgentOutput {
  answer: string;
  reasoning: string;
  metadata: AgentMetadata;
}

export interface SealPayload {
  version: "agentseal.v1";
  prompt: string;
  answer: string;
  reasoning: string;
  metadata: AgentMetadata;
}

export interface MorseArcLinkPayload {
  version: "agentseal.arc-link.v1";
  sha256: string;
  walrusBlobId: string;
  morseEntryId: string;
  arcTxHash: string;
  arcChainId: number;
  arcNetwork: ChainNetwork;
  arcExplorerUrl: string;
  linkedAt: string;
}

export interface ArcTxRequest {
  chainId: number;
  chainName: string;
  network: ChainNetwork;
  rpcUrl: string;
  explorerBaseUrl: string;
  to: string | null;
  valueHex: `0x${string}`;
  amountUsdc: string;
  data: `0x${string}`;
  memo: string;
}

export interface PreparedMorseMeta {
  mode: ExecutionMode;
  network: ChainNetwork;
  morseEntryId: string;
  walrusBlobId: string;
  walrusUrl: string;
  numericEntryId?: number;
  publicationId?: string;
  publisherCapId?: string;
}

export interface PreparedSealResponse {
  llmMode: ExecutionMode;
  morseMode: ExecutionMode;
  sha256: string;
  payload: SealPayload;
  morse: PreparedMorseMeta;
  arcTxRequest: ArcTxRequest;
  /** Server signature that goes into the Arc calldata. */
  signature: string;
  issuedAt: number;
  /** Proves to /finalize that these values came from /prepare unchanged. */
  ticket: string;
  /** A live service failed, so this run must not be paid for. */
  serviceFailed?: boolean;
  warnings?: string[];
}

export interface SealReceipt {
  mode: ExecutionMode;
  llmMode: ExecutionMode;
  morseMode: ExecutionMode;
  arcMode: ExecutionMode;
  arcNetwork: ChainNetwork;
  morseNetwork: ChainNetwork;
  sha256: string;
  morseEntryId: string;
  walrusBlobId: string;
  walrusUrl: string;
  arcTxHash: string;
  arcExplorerUrl: string;
  arcChainId: number;
  calldataHex: string;
  calldataMemo: string;
  morseRevision2Id: number;
  morseRevision2BlobId: string;
  morseRevision2Url: string;
  morseRevision2Digest?: string;
  arcLinkPayload: MorseArcLinkPayload;
  payload: SealPayload;
  warnings?: string[];
}

export interface VerifyResult {
  verified: boolean;
  status: "verified" | "tampered" | "unverified" | "not_found";
  mode: ExecutionMode;
  /** Nothing was written to Arc, so this only checks a stored copy. */
  simulated: boolean;
  /** A trusted AgentSeal key issued the seal. */
  signerVerified: boolean;
  signer?: string;
  payloadSource: "walrus" | "server-cache" | "browser-copy" | "none";
  arcNetwork: ChainNetwork;
  arcTxHash: string;
  arcExplorerUrl: string;
  morseEntryId: string;
  walrusBlobId: string;
  walrusUrl: string;
  morseRevision2BlobId?: string;
  morseRevision2Url?: string;
  bidirectionalLock: boolean;
  onChainSha256: string;
  recomputedSha256: string;
  hashMatches: boolean;
  blobMatches: boolean;
  calldataMemo: string;
  payload?: SealPayload;
  reason?: string;
}
