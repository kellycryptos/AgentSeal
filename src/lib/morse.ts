import type {
  PublicationId,
  PublisherCapId,
  morseConfig as MorseConfigFn,
  KeypairAdapter as KeypairAdapterClass,
  RpcPublicationReader as RpcPublicationReaderClass,
} from "@arcadiasystems/morse-sdk";
import { canonicalJson, sha256Hex } from "./crypto";
import {
  DEFAULT_NETWORK_CONFIGS,
  getWalrusBlobUrlForNetwork,
} from "./networks";
import type {
  ChainNetwork,
  ExecutionMode,
  MorseArcLinkPayload,
  SealPayload,
} from "./types";

const COLLECTION_NAME = "agentseal";

export function getMorseNetwork(): ChainNetwork {
  return process.env.MORSE_NETWORK?.trim().toLowerCase() === "testnet"
    ? "testnet"
    : "mainnet";
}

function pickMorseEnv(
  network: ChainNetwork,
  testnetKey: string,
  mainnetKey: string,
  genericKey: string,
  allowCrossNetworkFallback = false
): string | undefined {
  const scoped =
    network === "mainnet" ? process.env[mainnetKey] : process.env[testnetKey];
  if (scoped?.trim()) return scoped.trim();
  if (allowCrossNetworkFallback || network === getMorseNetwork()) {
    const generic = process.env[genericKey];
    if (generic?.trim()) return generic.trim();
  }
  return undefined;
}

function getMorsePrivateKey(network = getMorseNetwork()): string | undefined {
  return pickMorseEnv(
    network,
    "MORSE_TESTNET_PRIVATE_KEY",
    "MORSE_MAINNET_PRIVATE_KEY",
    "MORSE_PRIVATE_KEY",
    true
  );
}

export function hasMorseLiveKey(network = getMorseNetwork()): boolean {
  return Boolean(getMorsePrivateKey(network));
}

export function getWalrusEpochs(network = getMorseNetwork()): number {
  const raw = pickMorseEnv(
    network,
    "WALRUS_TESTNET_EPOCHS",
    "WALRUS_MAINNET_EPOCHS",
    "WALRUS_EPOCHS",
    true
  );
  if (raw && /^\d+$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.min(53, parsed);
    }
  }
  return 26;
}

function getMorsePublicationId(
  network = getMorseNetwork()
): string | undefined {
  return pickMorseEnv(
    network,
    "MORSE_TESTNET_PUBLICATION_ID",
    "MORSE_MAINNET_PUBLICATION_ID",
    "MORSE_PUBLICATION_ID"
  );
}

function getMorsePublisherCapId(
  network = getMorseNetwork()
): string | undefined {
  return pickMorseEnv(
    network,
    "MORSE_TESTNET_PUBLISHER_CAP_ID",
    "MORSE_MAINNET_PUBLISHER_CAP_ID",
    "MORSE_PUBLISHER_CAP_ID"
  );
}

export function getWalrusAggregatorUrl(network = getMorseNetwork()): string {
  const override = pickMorseEnv(
    network,
    "WALRUS_TESTNET_AGGREGATOR_URL",
    "WALRUS_MAINNET_AGGREGATOR_URL",
    "WALRUS_AGGREGATOR_URL"
  )?.replace(/\/+$/, "");
  return override || DEFAULT_NETWORK_CONFIGS[network].walrusAggregatorUrl;
}

export function getWalrusUploadRelayUrl(network = getMorseNetwork()): string {
  const override = pickMorseEnv(
    network,
    "WALRUS_TESTNET_UPLOAD_RELAY_URL",
    "WALRUS_MAINNET_UPLOAD_RELAY_URL",
    "WALRUS_UPLOAD_RELAY_URL"
  )?.replace(/\/+$/, "");
  if (override) {
    if (override.toLowerCase() === "none" || override.toLowerCase() === "off") {
      return "";
    }
    return override;
  }
  return network === "mainnet"
    ? "https://upload-relay.mainnet.walrus.space"
    : "https://upload-relay.testnet.walrus.space";
}

function parseSuiEd25519Keypair(
  rawKey: string,
  Ed25519Keypair: typeof import("@mysten/sui/keypairs/ed25519").Ed25519Keypair
) {
  const trimmed = rawKey.trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmed)) {
    const hex = trimmed.replace(/^0x/i, "");
    return Ed25519Keypair.fromSecretKey(Uint8Array.from(Buffer.from(hex, "hex")));
  }
  return Ed25519Keypair.fromSecretKey(trimmed);
}

function createWalrusWriteAdapter(
  morse: typeof import("@arcadiasystems/morse-sdk"),
  network: ChainNetwork,
  suiClient: InstanceType<typeof import("@mysten/sui/grpc").SuiGrpcClient>,
  keypair: ReturnType<typeof parseSuiEd25519Keypair>
) {
  const relayHost = getWalrusUploadRelayUrl(network);
  return morse.DefaultWalrusWriteAdapter.fromConfig(
    {
      network,
      suiClient,
      ...(relayHost
        ? {
            uploadRelay: {
              host: relayHost,
              sendTip: { max: 20_000_000 },
            },
          }
        : {}),
    },
    keypair
  );
}

export function getWalrusBlobUrl(
  walrusBlobId: string,
  network = getMorseNetwork()
): string {
  return getWalrusBlobUrlForNetwork(
    walrusBlobId,
    network,
    getWalrusAggregatorUrl(network)
  );
}

export interface MorseStoreResult {
  mode: ExecutionMode;
  network: ChainNetwork;
  morseEntryId: string;
  walrusBlobId: string;
  walrusUrl: string;
  numericEntryId?: number;
  publicationId?: string;
  publisherCapId?: string;
  warning?: string;
}

export interface MorseRevision2Result {
  mode: ExecutionMode;
  failed?: boolean;
  revisionId: number;
  blobId: string;
  url: string;
  digest?: string;
  warning?: string;
}

interface CachedPublicationContext {
  address: string;
  network: ChainNetwork;
  publicationId: PublicationId;
  publisherCapId: PublisherCapId;
}

const cachedContexts = new Map<string, CachedPublicationContext>();

async function resolvePublicationContext(
  adapter: KeypairAdapterClass,
  reader: RpcPublicationReaderClass,
  config: ReturnType<typeof MorseConfigFn>,
  network: ChainNetwork,
  address: string
): Promise<{ publicationId: PublicationId; publisherCapId: PublisherCapId }> {
  const {
    createCollection,
    createPublication,
    StorageMode,
    toPublicationId,
    toPublisherCapId,
    toSuiAddress,
  } = await import("@arcadiasystems/morse-sdk");

  const envPubId = getMorsePublicationId(network);
  const envCapId = getMorsePublisherCapId(network);

  if (envPubId && envCapId) {
    return {
      publicationId: toPublicationId(envPubId),
      publisherCapId: toPublisherCapId(envCapId),
    };
  }

  const cacheKey = `${network}:${address}`;
  const cached = cachedContexts.get(cacheKey);
  if (cached) {
    return {
      publicationId: cached.publicationId,
      publisherCapId: cached.publisherCapId,
    };
  }

  const capsPage = await reader.listPublisherCapsOwnedBy(toSuiAddress(address), {
    limit: 10,
  });

  for (const cap of capsPage.results) {
    if (envPubId && cap.publicationId !== envPubId) continue;
    const revoked = await reader.isPublisherCapRevoked(
      cap.publicationId,
      cap.id
    );
    if (revoked) continue;

    const pub = await reader.getPublication(cap.publicationId);
    const hasCollection = pub.collections.some(
      (c) => c.name === COLLECTION_NAME
    );
    if (!hasCollection) {
      await createCollection(adapter, config, {
        publicationId: cap.publicationId,
        publisherCapId: cap.id,
        name: COLLECTION_NAME,
        storageMode: StorageMode.Blob,
      });
    }

    cachedContexts.set(cacheKey, {
      address,
      network,
      publicationId: cap.publicationId,
      publisherCapId: cap.id,
    });
    return {
      publicationId: cap.publicationId,
      publisherCapId: cap.id,
    };
  }

  const created = await createPublication(adapter, config, {
    name: "AgentSeal Registry",
    slug: `agentseal-${Date.now()}`,
  });

  await createCollection(adapter, config, {
    publicationId: created.publicationId,
    publisherCapId: created.publisherCapId,
    name: COLLECTION_NAME,
    storageMode: StorageMode.Blob,
  });

  cachedContexts.set(cacheKey, {
    address,
    network,
    publicationId: created.publicationId,
    publisherCapId: created.publisherCapId,
  });

  return {
    publicationId: created.publicationId,
    publisherCapId: created.publisherCapId,
  };
}

export async function storePayloadOnMorse(
  payload: SealPayload,
  sha256: string,
  network = getMorseNetwork(),
  options?: { simulateOnly?: boolean; allowDemoFallback?: boolean }
): Promise<MorseStoreResult> {
  const rawKey = options?.simulateOnly ? undefined : getMorsePrivateKey(network);

  if (!rawKey) {
    const walrusBlobId = `demo_walrus_${sha256.slice(0, 20)}`;
    const morseEntryId = `demo_morse_${sha256Hex(`morse:${sha256}`).slice(0, 20)}`;
    return {
      mode: "demo",
      network,
      morseEntryId,
      walrusBlobId,
      walrusUrl: getWalrusBlobUrl(walrusBlobId, network),
    };
  }

  try {
    const [{ SuiGrpcClient }, { Ed25519Keypair }, morse] = await Promise.all([
      import("@mysten/sui/grpc"),
      import("@mysten/sui/keypairs/ed25519"),
      import("@arcadiasystems/morse-sdk"),
    ]);

    const config = morse.morseConfig({ network });
    const client = new SuiGrpcClient({ network, baseUrl: config.rpcUrl });
    const keypair = parseSuiEd25519Keypair(rawKey, Ed25519Keypair);
    const address = keypair.toSuiAddress();
    const adapter = new morse.KeypairAdapter(keypair, client);
    const reader = morse.RpcPublicationReader.fromMorseConfig(config, client);

    const { publicationId, publisherCapId } = await resolvePublicationContext(
      adapter,
      reader,
      config,
      network,
      address
    );

    const walrus = createWalrusWriteAdapter(morse, network, client, keypair);
    const epochs = getWalrusEpochs(network);

    const bytes = new TextEncoder().encode(canonicalJson(payload));
    const entry = await morse.addEntryFromBytes(adapter, config, {
      walrus,
      publicationId,
      publisherCapId,
      collectionName: COLLECTION_NAME,
      name: `seal-${sha256.slice(0, 12)}`,
      bytes,
      contentType: "application/json",
      // Morse Move contracts require deletable: true
      upload: { epochs, deletable: true },
    });

    const morseEntryId = `${publicationId}:${COLLECTION_NAME}:${entry.entryId}`;
    return {
      mode: "live",
      network,
      morseEntryId,
      walrusBlobId: entry.blobId,
      walrusUrl: getWalrusBlobUrl(entry.blobId, network),
      numericEntryId: entry.entryId,
      publicationId,
      publisherCapId,
    };
  } catch (err) {
    if (options?.allowDemoFallback === false) {
      throw new Error(
        `Morse ${network} upload failed (${err instanceof Error ? err.message : "error"})`
      );
    }
    const walrusBlobId = `demo_walrus_${sha256.slice(0, 20)}`;
    const morseEntryId = `demo_morse_${sha256Hex(`morse:${sha256}`).slice(0, 20)}`;
    return {
      mode: "demo",
      network,
      morseEntryId,
      walrusBlobId,
      walrusUrl: getWalrusBlobUrl(walrusBlobId, network),
      warning: `Morse ${network} upload failed (${err instanceof Error ? err.message : "error"}); used Demo Mode blob reference.`,
    };
  }
}

/**
 * Step 4 (Two-Way Cryptographic Lock):
 * Commits Revision #2 onto the same Morse entry, recording the Arc txHash back on Walrus/Sui.
 */
export async function appendArcLinkRevision(
  storeResult: MorseStoreResult,
  linkPayload: MorseArcLinkPayload
): Promise<MorseRevision2Result> {
  const network = storeResult.network;
  const linkHash = sha256Hex(canonicalJson(linkPayload));

  if (storeResult.mode !== "live") {
    const demoBlobId = `demo_walrus_rev2_${linkHash.slice(0, 16)}`;
    return {
      mode: "demo",
      revisionId: 1,
      blobId: demoBlobId,
      url: getWalrusBlobUrl(demoBlobId, network),
    };
  }

  const rawKey = getMorsePrivateKey(network);
  if (
    !rawKey ||
    storeResult.numericEntryId === undefined ||
    !storeResult.publicationId ||
    !storeResult.publisherCapId
  ) {
    return {
      mode: "demo",
      failed: true,
      revisionId: 0,
      blobId: "",
      url: "",
      warning:
        "Morse Revision #2 back-link could not be written (missing server Morse credentials or entry metadata).",
    };
  }

  try {
    const [{ SuiGrpcClient }, { Ed25519Keypair }, morse] = await Promise.all([
      import("@mysten/sui/grpc"),
      import("@mysten/sui/keypairs/ed25519"),
      import("@arcadiasystems/morse-sdk"),
    ]);

    const config = morse.morseConfig({ network });
    const client = new SuiGrpcClient({ network, baseUrl: config.rpcUrl });
    const keypair = parseSuiEd25519Keypair(rawKey, Ed25519Keypair);
    const adapter = new morse.KeypairAdapter(keypair, client);
    const walrus = createWalrusWriteAdapter(morse, network, client, keypair);
    const epochs = getWalrusEpochs(network);

    const bytes = new TextEncoder().encode(canonicalJson(linkPayload));
    const uploaded = await walrus.uploadBlob(bytes, {
      epochs,
      deletable: true,
    });

    const rev = await morse.publishDirect(adapter, config, {
      publicationId: morse.toPublicationId(storeResult.publicationId),
      publisherCapId: morse.toPublisherCapId(storeResult.publisherCapId),
      collectionName: COLLECTION_NAME,
      entryId: storeResult.numericEntryId,
      blobObjectId: uploaded.blobObjectId,
      contentType: "application/json",
    });

    return {
      mode: "live",
      revisionId: rev.revisionId,
      blobId: uploaded.blobId,
      url: getWalrusBlobUrl(uploaded.blobId, network),
      digest: rev.digest,
    };
  } catch (err) {
    return {
      mode: "demo",
      failed: true,
      revisionId: 0,
      blobId: "",
      url: "",
      warning: `Morse Revision #2 back-link failed (${err instanceof Error ? err.message : "error"}); two-way lock is incomplete.`,
    };
  }
}

export async function fetchPayloadFromWalrus(
  walrusBlobId: string,
  network = getMorseNetwork()
): Promise<SealPayload | null> {
  if (!walrusBlobId || walrusBlobId.startsWith("demo_walrus_")) {
    return null;
  }

  try {
    const res = await fetch(getWalrusBlobUrl(walrusBlobId, network), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;

    const json = (await res.json()) as Partial<SealPayload>;
    if (
      json &&
      json.version === "agentseal.v1" &&
      typeof json.prompt === "string" &&
      typeof json.answer === "string" &&
      typeof json.reasoning === "string" &&
      json.metadata &&
      typeof json.metadata.timestamp === "string"
    ) {
      return json as SealPayload;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchMorseArcBackLink(
  morseEntryId: string,
  network = getMorseNetwork()
): Promise<MorseArcLinkPayload | null> {
  if (!morseEntryId || morseEntryId.startsWith("demo_morse_")) {
    return null;
  }

  const parts = morseEntryId.split(":");
  if (parts.length !== 3) return null;
  const [rawPubId, collectionName, rawEntryId] = parts;
  const numericEntryId = Number(rawEntryId);
  if (
    !rawPubId.startsWith("0x") ||
    !collectionName ||
    !Number.isInteger(numericEntryId) ||
    numericEntryId < 0
  ) {
    return null;
  }

  try {
    const [{ SuiGrpcClient }, morse] = await Promise.all([
      import("@mysten/sui/grpc"),
      import("@arcadiasystems/morse-sdk"),
    ]);

    const config = morse.morseConfig({ network });
    const client = new SuiGrpcClient({ network, baseUrl: config.rpcUrl });
    const reader = morse.RpcPublicationReader.fromMorseConfig(config, client);
    const entry = await reader.getEntry(
      morse.toPublicationId(rawPubId),
      collectionName,
      numericEntryId,
      AbortSignal.timeout(15_000)
    );

    const backLinkRevisions = [...entry.revisions]
      .filter((rev) => rev.id >= 1)
      .sort((a, b) => b.id - a.id);
    if (backLinkRevisions.length === 0) return null;

    const aggregator = morse.HttpAggregatorReadAdapter.fromConfig({
      aggregatorUrl: getWalrusAggregatorUrl(network),
      suiClient: client,
    });

    for (const rev of backLinkRevisions) {
      const bytes = await aggregator.readBlobRef(rev.blobRef, {
        signal: AbortSignal.timeout(15_000),
      });
      const parsed = JSON.parse(
        new TextDecoder().decode(bytes)
      ) as Partial<MorseArcLinkPayload>;
      if (
        parsed?.version === "agentseal.arc-link.v1" &&
        typeof parsed.arcTxHash === "string"
      ) {
        return parsed as MorseArcLinkPayload;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifyMorseArcBackLink(
  morseEntryId: string,
  expectedArcTxHash: string,
  network = getMorseNetwork(),
  expectedBinding?: { sha256: string; walrusBlobId: string }
): Promise<boolean> {
  const link = await fetchMorseArcBackLink(morseEntryId, network);
  if (!link) return false;
  if (link.arcTxHash.toLowerCase() !== expectedArcTxHash.toLowerCase()) {
    return false;
  }
  if (link.morseEntryId !== morseEntryId) return false;
  if (expectedBinding) {
    if (
      link.sha256.toLowerCase() !== expectedBinding.sha256.toLowerCase() ||
      link.walrusBlobId !== expectedBinding.walrusBlobId
    ) {
      return false;
    }
  }
  return true;
}
