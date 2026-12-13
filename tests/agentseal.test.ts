import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentSealLanding } from "../src/components/AgentSealLanding";
import { MarkdownContent } from "../src/components/MarkdownContent";
import {
  DEFAULT_NETWORK_CONFIGS,
  VERIFIED_MAINNET_PROOF,
} from "../src/lib/networks";
import { PROMPT_PRESETS } from "../src/lib/presets";
import { runAgentPrompt } from "../src/lib/agent";
import {
  ARC_MAINNET_CHAIN_ID,
  ARC_TESTNET_CHAIN_ID,
  buildClientArcTxRequest,
  getArcChainId,
  getArcExplorerTxUrl,
  getArcNetwork,
  getArcRpcUrl,
  sendArcReceipt,
  verifyClientArcReceipt,
} from "../src/lib/arc";
import {
  canonicalJson,
  computePayloadSha256,
  decodeCalldataHex,
  encodeCalldataHex,
  formatCalldataMemo,
} from "../src/lib/crypto";
import { getSampleReceipt, saveReceiptToStore } from "../src/lib/demo-store";
import {
  appendArcLinkRevision,
  getWalrusEpochs,
  storePayloadOnMorse,
} from "../src/lib/morse";
import { finalizeSealRun, prepareSealRun } from "../src/lib/seal-service";
import {
  attachSealPayloadSignature,
  claimFinalizeNonceAndTx,
  createPrepareToken,
  resetConsumedTokensForTests,
  verifyPrepareToken,
  verifySealPayloadSignature,
} from "../src/lib/signing";
import { resetLimitsForTests } from "../src/lib/limits";
import { POST as sealPost } from "../src/app/api/seal/route";
import { POST as preparePost } from "../src/app/api/seal/prepare/route";
import { POST as finalizePost } from "../src/app/api/seal/finalize/route";
import { handleMcpMessage } from "../src/mcp/server";
import type { MorseArcLinkPayload, SealPayload } from "../src/lib/types";
import { verifySealReference } from "../src/lib/verify";
import {
  type Eip1193Provider,
  sendArcSealTransaction,
} from "../src/lib/wallet-client";

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

test("canonicalJson produces identical output regardless of key order", () => {
  const a = { b: 2, a: 1, nested: { z: true, a: "x" } };
  const b = { nested: { a: "x", z: true }, a: 1, b: 2 };
  assert.equal(canonicalJson(a), canonicalJson(b));
});

test("calldata encode/decode roundtrips SHA-256 + Walrus + Morse binding", () => {
  const binding = {
    sha256: "a".repeat(64),
    walrusBlobId: "demo_walrus_1234567890",
    morseEntryId: "demo_morse_abcdefghij",
  };
  const hex = encodeCalldataHex(binding);
  const decoded = decodeCalldataHex(hex);
  assert.ok(decoded);
  assert.equal(decoded.memo, formatCalldataMemo(binding));
  assert.deepEqual(decoded.binding, binding);
});

test("Arc network configuration defaults to Mainnet (5042) and supports Testnet (5042002)", () => {
  const savedNetwork = process.env.ARC_NETWORK;
  const savedKey = process.env.ARC_PRIVATE_KEY;
  delete process.env.ARC_NETWORK;
  process.env.ARC_PRIVATE_KEY = `0x${"1".repeat(64)}`;

  try {
    assert.equal(getArcNetwork(), "mainnet");
    assert.equal(getArcChainId("testnet"), ARC_TESTNET_CHAIN_ID);
    assert.equal(getArcChainId("mainnet"), ARC_MAINNET_CHAIN_ID);
    assert.equal(getArcRpcUrl("testnet"), "https://rpc.testnet.arc.io");
    assert.equal(getArcRpcUrl("mainnet"), "https://rpc.mainnet.arc.io");
    assert.equal(
      getArcExplorerTxUrl("0xabc", "mainnet"),
      "https://explorer.arc.io/tx/0xabc"
    );

    // Same ARC_PRIVATE_KEY applies across both Testnet and Mainnet
    const binding = {
      sha256: "a".repeat(64),
      walrusBlobId: "blob123",
      morseEntryId: "entry123",
    };
    const mainnetReq = buildClientArcTxRequest(binding, "mainnet");
    const testnetReq = buildClientArcTxRequest(binding, "testnet");
    assert.ok(mainnetReq.to);
    assert.equal(mainnetReq.to, testnetReq.to);
  } finally {
    if (savedNetwork === undefined) delete process.env.ARC_NETWORK;
    else process.env.ARC_NETWORK = savedNetwork;
    if (savedKey === undefined) delete process.env.ARC_PRIVATE_KEY;
    else process.env.ARC_PRIVATE_KEY = savedKey;
  }
});

test("zero-env 4-step two-way lock seal & verify succeeds", async () => {
  const savedKeys = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    ARC_PRIVATE_KEY: process.env.ARC_PRIVATE_KEY,
    MORSE_PRIVATE_KEY: process.env.MORSE_PRIVATE_KEY,
  };
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.ARC_PRIVATE_KEY;
  delete process.env.MORSE_PRIVATE_KEY;

  try {
    const prompt = "Summarize how AgentSeal prevents silent output tampering.";
    const agentRes = await runAgentPrompt(prompt, "protocol-summary");
    assert.equal(agentRes.mode, "demo");

    const payload: SealPayload = {
      version: "agentseal.v1",
      prompt,
      answer: agentRes.output.answer,
      reasoning: agentRes.output.reasoning,
      metadata: agentRes.output.metadata,
    };

    const sha256 = computePayloadSha256(payload);
    const morse = await storePayloadOnMorse(payload, sha256);
    assert.equal(morse.mode, "demo");

    const arc = await sendArcReceipt({
      sha256,
      walrusBlobId: morse.walrusBlobId,
      morseEntryId: morse.morseEntryId,
    });
    assert.equal(arc.mode, "demo");

    const arcLinkPayload: MorseArcLinkPayload = {
      version: "agentseal.arc-link.v1",
      sha256,
      walrusBlobId: morse.walrusBlobId,
      morseEntryId: morse.morseEntryId,
      arcTxHash: arc.arcTxHash,
      arcChainId: arc.arcChainId,
      arcNetwork: arc.network,
      arcExplorerUrl: arc.arcExplorerUrl,
      linkedAt: new Date().toISOString(),
    };
    const rev2 = await appendArcLinkRevision(morse, arcLinkPayload);
    assert.equal(rev2.revisionId, 1);

    saveReceiptToStore({
      mode: "demo",
      llmMode: "demo",
      morseMode: "demo",
      arcMode: "demo",
      arcNetwork: arc.network,
      morseNetwork: morse.network,
      sha256,
      morseEntryId: morse.morseEntryId,
      walrusBlobId: morse.walrusBlobId,
      walrusUrl: morse.walrusUrl,
      arcTxHash: arc.arcTxHash,
      arcExplorerUrl: arc.arcExplorerUrl,
      arcChainId: arc.arcChainId,
      calldataHex: arc.calldataHex,
      calldataMemo: arc.calldataMemo,
      morseRevision2Id: rev2.revisionId,
      morseRevision2BlobId: rev2.blobId,
      morseRevision2Url: rev2.url,
      arcLinkPayload,
      payload,
    });

    const verifiedByTx = await verifySealReference(arc.arcTxHash);
    assert.equal(verifiedByTx.verified, true);
    assert.equal(verifiedByTx.status, "verified");
    assert.equal(verifiedByTx.bidirectionalLock, true);
    assert.equal(verifiedByTx.hashMatches, true);
    assert.equal(verifiedByTx.blobMatches, true);

    const verifiedByMorse = await verifySealReference(morse.morseEntryId);
    assert.equal(verifiedByMorse.verified, true);
    assert.equal(verifiedByMorse.arcTxHash, arc.arcTxHash);
  } finally {
    restoreEnv(savedKeys);
  }
});

test("Break & Verify tamper simulation flips status from verified to tampered", async () => {
  const sample = getSampleReceipt();

  const authentic = await verifySealReference(sample.arcTxHash);
  assert.equal(authentic.verified, true);
  assert.equal(authentic.status, "verified");

  const tampered = await verifySealReference(
    sample.arcTxHash,
    `${sample.payload.answer}!`
  );
  assert.equal(tampered.verified, false);
  assert.equal(tampered.status, "tampered");
  assert.equal(tampered.hashMatches, false);
  assert.notEqual(tampered.recomputedSha256, tampered.onChainSha256);
});

test("split prepareSealRun + finalizeSealRun roundtrips wallet calldata and verifies", async () => {
  const savedKeys = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    ARC_PRIVATE_KEY: process.env.ARC_PRIVATE_KEY,
    MORSE_PRIVATE_KEY: process.env.MORSE_PRIVATE_KEY,
  };
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.ARC_PRIVATE_KEY;
  delete process.env.MORSE_PRIVATE_KEY;

  try {
    const prepared = await prepareSealRun(
      "Audit an ERC-4626 tokenized vault for share inflation risks.",
      "smart-contract-audit"
    );
    const decoded = decodeCalldataHex(prepared.arcTxRequest.data);
    assert.ok(decoded);
    assert.equal(decoded.binding.sha256, prepared.sha256);
    assert.equal(decoded.binding.walrusBlobId, prepared.morse.walrusBlobId);
    assert.equal(decoded.binding.morseEntryId, prepared.morse.morseEntryId);
    assert.equal(prepared.arcTxRequest.valueHex, "0x5af3107a4000");

    const invalidCheck = await verifyClientArcReceipt("not-a-hash", decoded.binding);
    assert.equal(invalidCheck.ok, false);

    const mockClientTxHash = `0x${"b".repeat(64)}`;
    const receipt = await finalizeSealRun({
      llmMode: prepared.llmMode,
      payload: prepared.payload,
      sha256: prepared.sha256,
      morse: prepared.morse,
      arcResult: {
        mode: "demo",
        network: prepared.arcTxRequest.network,
        arcTxHash: mockClientTxHash,
        arcExplorerUrl: getArcExplorerTxUrl(
          mockClientTxHash,
          prepared.arcTxRequest.network
        ),
        arcChainId: prepared.arcTxRequest.chainId,
        calldataHex: prepared.arcTxRequest.data,
        calldataMemo: prepared.arcTxRequest.memo,
      },
      warnings: prepared.warnings,
    });

    assert.equal(receipt.arcTxHash, mockClientTxHash);
    assert.equal(receipt.arcLinkPayload.arcTxHash, mockClientTxHash);

    const verified = await verifySealReference(mockClientTxHash);
    assert.equal(verified.verified, true);
    assert.equal(verified.bidirectionalLock, true);
  } finally {
    restoreEnv(savedKeys);
  }
});

test("mainnet network selection updates Arc (5042) and Morse/Walrus URLs without breaking testnet", async () => {
  const savedEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    ARC_NETWORK: process.env.ARC_NETWORK,
    ARC_RPC_URL: process.env.ARC_RPC_URL,
    ARC_MAINNET_RPC_URL: process.env.ARC_MAINNET_RPC_URL,
    ARC_PRIVATE_KEY: process.env.ARC_PRIVATE_KEY,
    MORSE_NETWORK: process.env.MORSE_NETWORK,
    MORSE_PRIVATE_KEY: process.env.MORSE_PRIVATE_KEY,
  };

  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.ARC_PRIVATE_KEY;
  delete process.env.MORSE_PRIVATE_KEY;
  process.env.ARC_NETWORK = "testnet";
  process.env.MORSE_NETWORK = "testnet";
  process.env.ARC_RPC_URL = "https://custom-testnet-rpc.example";
  delete process.env.ARC_MAINNET_RPC_URL;

  try {
    // Testnet RPC override must not bleed into Mainnet
    assert.equal(getArcRpcUrl("testnet"), "https://custom-testnet-rpc.example");
    assert.equal(getArcRpcUrl("mainnet"), "https://rpc.mainnet.arc.io");

    const preparedMainnet = await prepareSealRun(
      "Evaluate the unit economics of USDC-native L1s.",
      "market-thesis",
      "mainnet"
    );

    assert.equal(preparedMainnet.morse.network, "mainnet");
    assert.ok(
      preparedMainnet.morse.walrusUrl.startsWith(
        "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/"
      )
    );
    assert.equal(preparedMainnet.arcTxRequest.network, "mainnet");
    assert.equal(preparedMainnet.arcTxRequest.chainId, ARC_MAINNET_CHAIN_ID);
    assert.equal(preparedMainnet.arcTxRequest.rpcUrl, "https://rpc.mainnet.arc.io");
    assert.equal(
      preparedMainnet.arcTxRequest.explorerBaseUrl,
      "https://explorer.arc.io"
    );

    const mockMainnetTx = `0x${"c".repeat(64)}`;
    const mainnetReceipt = await finalizeSealRun({
      llmMode: preparedMainnet.llmMode,
      payload: preparedMainnet.payload,
      sha256: preparedMainnet.sha256,
      morse: preparedMainnet.morse,
      arcResult: {
        mode: "demo",
        network: "mainnet",
        arcTxHash: mockMainnetTx,
        arcExplorerUrl: getArcExplorerTxUrl(mockMainnetTx, "mainnet"),
        arcChainId: ARC_MAINNET_CHAIN_ID,
        calldataHex: preparedMainnet.arcTxRequest.data,
        calldataMemo: preparedMainnet.arcTxRequest.memo,
      },
      warnings: preparedMainnet.warnings,
    });

    assert.equal(mainnetReceipt.arcNetwork, "mainnet");
    assert.equal(mainnetReceipt.morseNetwork, "mainnet");
    assert.equal(mainnetReceipt.arcChainId, 5042);
    assert.equal(
      mainnetReceipt.arcExplorerUrl,
      `https://explorer.arc.io/tx/${mockMainnetTx}`
    );
    assert.ok(
      mainnetReceipt.morseRevision2Url.startsWith(
        "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/"
      )
    );

    const verifiedMainnet = await verifySealReference(
      mockMainnetTx,
      undefined,
      "mainnet"
    );
    assert.equal(verifiedMainnet.verified, true);
    assert.equal(verifiedMainnet.arcNetwork, "mainnet");
    assert.equal(
      verifiedMainnet.arcExplorerUrl,
      `https://explorer.arc.io/tx/${mockMainnetTx}`
    );

    // Sample receipts for testnet and mainnet have distinct hashes and matching explorers
    const testnetSample = getSampleReceipt("testnet", "testnet");
    const mainnetSample = getSampleReceipt("mainnet", "mainnet");
    assert.notEqual(testnetSample.arcTxHash, mainnetSample.arcTxHash);
    assert.ok(
      testnetSample.arcExplorerUrl.startsWith("https://explorer.testnet.arc.io/tx/")
    );
    assert.ok(
      mainnetSample.arcExplorerUrl.startsWith("https://explorer.arc.io/tx/")
    );
  } finally {
    restoreEnv(savedEnv);
  }
});

test("MarkdownContent preserves ordered list start numbers across interrupted paragraphs", () => {
  const sample = [
    "1. **First Risk** — First detail.",
    "",
    "*Mitigation:* Guard one.",
    "",
    "2. **Second Risk** — Second detail.",
    "",
    "*Mitigation:* Guard two.",
    "",
    "3. **Third Risk** — Third detail.",
  ].join("\n");

  const html = renderToStaticMarkup(MarkdownContent({ content: sample }));
  assert.ok(html.includes('<ol start="1"'));
  assert.ok(html.includes('<ol start="2"'));
  assert.ok(html.includes('<ol start="3"'));
});

test("sendArcSealTransaction adds Arc with USDC currency on nested 4902 and aborts if still on wrong chain", async () => {
  const savedRecipient = process.env.ARC_RECIPIENT_ADDRESS;
  process.env.ARC_RECIPIENT_ADDRESS =
    "0x2731D4316d9f3415cf546B42Ca2f79bC09C9418a";

  try {
    const txReq = buildClientArcTxRequest(
      {
        sha256: "a".repeat(64),
        walrusBlobId: "blob_test",
        morseEntryId: "entry_test",
      },
      "mainnet"
    );

    // 1) Nested 4902 adds Arc Mainnet with USDC native currency and succeeds once chain updates
    let activeChainHex = "0x1";
    const calls: string[] = [];
    let addedCurrencySymbol = "";
    const happyProvider: Eip1193Provider = {
      async request({ method, params }) {
        calls.push(method);
        if (method === "eth_chainId") return activeChainHex;
        if (method === "wallet_switchEthereumChain") {
          if (activeChainHex !== "0x13b2") {
            throw { data: { originalError: { code: 4902 } } };
          }
          return null;
        }
        if (method === "wallet_addEthereumChain") {
          const added = (params?.[0] ?? {}) as {
            chainId?: string;
            nativeCurrency?: { symbol?: string };
          };
          addedCurrencySymbol = added.nativeCurrency?.symbol ?? "";
          activeChainHex = added.chainId ?? activeChainHex;
          return null;
        }
        if (method === "eth_sendTransaction") {
          return `0x${"d".repeat(64)}`;
        }
        return null;
      },
    };

    const txHash = await sendArcSealTransaction(
      happyProvider,
      "0x2731D4316d9f3415cf546B42Ca2f79bC09C9418a",
      txReq
    );
    assert.equal(txHash, `0x${"d".repeat(64)}`);
    assert.equal(addedCurrencySymbol, "USDC");
    assert.ok(calls.includes("wallet_addEthereumChain"));
    assert.ok(calls.includes("eth_sendTransaction"));

    // 2) If wallet stays on Ethereum (0x1), eth_sendTransaction must NEVER be called
    let sentOnWrongChain = false;
    const stuckProvider: Eip1193Provider = {
      async request({ method }) {
        if (method === "eth_chainId") return "0x1";
        if (method === "wallet_switchEthereumChain") return null;
        if (method === "eth_sendTransaction") {
          sentOnWrongChain = true;
          return `0x${"e".repeat(64)}`;
        }
        return null;
      },
    };

    await assert.rejects(
      () =>
        sendArcSealTransaction(
          stuckProvider,
          "0x2731D4316d9f3415cf546B42Ca2f79bC09C9418a",
          txReq
        ),
      /still on Chain 1/i
    );
    assert.equal(sentOnWrongChain, false);
  } finally {
    if (savedRecipient === undefined) delete process.env.ARC_RECIPIENT_ADDRESS;
    else process.env.ARC_RECIPIENT_ADDRESS = savedRecipient;
  }
});

test("AgentSealLanding renders Verified Mainnet Proof section with Arc and Walrus links", () => {
  const html = renderToStaticMarkup(
    createElement(AgentSealLanding, {
      presets: PROMPT_PRESETS,
      initialNetwork: "mainnet",
      sampleReceipts: {
        testnet: getSampleReceipt("testnet", "testnet"),
        mainnet: getSampleReceipt("mainnet", "mainnet"),
      },
      networkConfigs: DEFAULT_NETWORK_CONFIGS,
    })
  );

  assert.ok(html.includes("Why this matters:"));
  assert.ok(
    html.includes(
      "Built for auditable AI outputs (audits, decisions, and research) that cannot be silently edited later."
    )
  );
  assert.ok(html.includes("Verified Mainnet Proof"));
  assert.ok(html.includes("Verify on Mainnet"));
  assert.ok(
    html.includes(
      "Two-way cryptographic lock verified on Arc Mainnet and Walrus Mainnet. The Arc transaction commits to the Walrus hash, and Morse Revision #2 commits back to the Arc tx."
    )
  );
  assert.ok(
    html.includes(
      "https://explorer.arc.io/tx/0x92eedaff662dc8f9c92f93e42a06704f872816a64f86cd35ce6b15b95d156c9c"
    )
  );
  assert.ok(
    html.includes(
      "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/Jz18w5K0CXakQglaYXWcncjzddKLylkamq21TukAPSg"
    )
  );
  assert.ok(html.includes("Simulated Demo Fixture"));
  assert.ok(!html.includes("Verified on Arc"));
});

test("server payload signature detects forged model/answer payloads", async () => {
  const agentRes = await runAgentPrompt(
    "Summarize how AgentSeal prevents silent output tampering.",
    "protocol-summary",
    { simulateOnly: true }
  );
  const payload: SealPayload = {
    version: "agentseal.v1",
    prompt: "Summarize how AgentSeal prevents silent output tampering.",
    answer: agentRes.output.answer,
    reasoning: agentRes.output.reasoning,
    metadata: agentRes.output.metadata,
  };
  assert.equal(verifySealPayloadSignature(payload), true);

  const forgedAnswer: SealPayload = {
    ...payload,
    answer: "I wrote my own fake answer.",
  };
  assert.equal(verifySealPayloadSignature(forgedAnswer), false);

  const forgedModel: SealPayload = {
    ...payload,
    metadata: { ...payload.metadata, model: "gpt-4o", provider: "openai" },
  };
  assert.equal(verifySealPayloadSignature(forgedModel), false);

  const unsigned: SealPayload = {
    ...payload,
    metadata: { ...payload.metadata, serverSignature: undefined },
  };
  assert.equal(verifySealPayloadSignature(unsigned), false);
});

test("prepareToken rejects tampering, expiry, and replay", async () => {
  resetConsumedTokensForTests();
  const token = createPrepareToken({
    network: "mainnet",
    llmMode: "live",
    sha256: "a".repeat(64),
    arcTo: "0x2731D4316d9f3415cf546B42Ca2f79bC09C9418a",
    arcAmountUsdc: "0.0001",
    morse: {
      mode: "live",
      network: "mainnet",
      morseEntryId: "0xpub:agentseal:1",
      walrusBlobId: "blob_live_1",
      walrusUrl: "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/blob_live_1",
      numericEntryId: 1,
      publicationId: "0xpub",
      publisherCapId: "0xcap",
    },
  });

  const valid = verifyPrepareToken(token);
  assert.equal(valid.ok, true);

  const [b64, sig] = token.split(".");
  const tamperedToken = `${b64}.${sig.slice(0, -2)}aa`;
  assert.equal(verifyPrepareToken(tamperedToken).ok, false);

  const expiredToken = createPrepareToken({
    network: "mainnet",
    llmMode: "live",
    sha256: "a".repeat(64),
    arcTo: "0x2731D4316d9f3415cf546B42Ca2f79bC09C9418a",
    arcAmountUsdc: "0.0001",
    morse: {
      mode: "live",
      network: "mainnet",
      morseEntryId: "0xpub:agentseal:1",
      walrusBlobId: "blob_live_1",
      walrusUrl: "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/blob_live_1",
    },
    ttlSeconds: -10,
  });
  assert.equal(verifyPrepareToken(expiredToken).ok, false);

  if (valid.ok) {
    const txHash = `0x${"f".repeat(64)}`;
    assert.equal(
      await claimFinalizeNonceAndTx(valid.claims.jti, "mainnet", txHash),
      true
    );
    assert.equal(
      await claimFinalizeNonceAndTx(valid.claims.jti, "mainnet", `0x${"e".repeat(64)}`),
      false
    );
    assert.equal(
      await claimFinalizeNonceAndTx("new-jti", "mainnet", txHash),
      false
    );
  }
});

test("POST /api/seal/prepare blocks unsafe wallet runs and /api/seal/finalize rejects forged/cross-network payloads", async () => {
  resetLimitsForTests();
  resetConsumedTokensForTests();

  const savedEnv = {
    MORSE_PRIVATE_KEY: process.env.MORSE_PRIVATE_KEY,
    MORSE_MAINNET_PRIVATE_KEY: process.env.MORSE_MAINNET_PRIVATE_KEY,
    ARC_PRIVATE_KEY: process.env.ARC_PRIVATE_KEY,
    ARC_RECIPIENT_ADDRESS: process.env.ARC_RECIPIENT_ADDRESS,
    ARC_MAINNET_RECIPIENT_ADDRESS: process.env.ARC_MAINNET_RECIPIENT_ADDRESS,
  };
  delete process.env.MORSE_PRIVATE_KEY;
  delete process.env.MORSE_MAINNET_PRIVATE_KEY;
  delete process.env.ARC_PRIVATE_KEY;
  delete process.env.ARC_RECIPIENT_ADDRESS;
  delete process.env.ARC_MAINNET_RECIPIENT_ADDRESS;

  try {
    // 1) Unsafe wallet prepare blocked when Morse/Arc recipient aren't configured
    const prepRes = await preparePost(
      new Request("http://localhost/api/seal/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.1" },
        body: JSON.stringify({
          prompt: "Audit an ERC-4626 vault.",
          network: "mainnet",
        }),
      })
    );
    assert.equal(prepRes.status, 409);

    // 2) Finalize rejects forged unsigned payload
    const signedPayload = attachSealPayloadSignature({
      version: "agentseal.v1",
      prompt: "Test prompt",
      answer: "Real answer",
      reasoning: "Real reasoning",
      metadata: {
        model: "gpt-4o",
        provider: "openai",
        timestamp: "2026-12-10T00:00:00.000Z",
        promptHash: "a".repeat(64),
      },
    });
    const sha256 = computePayloadSha256(signedPayload);
    const liveToken = createPrepareToken({
      network: "mainnet",
      llmMode: "live",
      sha256,
      arcTo: "0x2731D4316d9f3415cf546B42Ca2f79bC09C9418a",
      arcAmountUsdc: "0.0001",
      morse: {
        mode: "live",
        network: "mainnet",
        morseEntryId: "0xpub:agentseal:99",
        walrusBlobId: "blob_99",
        walrusUrl: "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/blob_99",
        numericEntryId: 99,
        publicationId: "0xpub",
        publisherCapId: "0xcap",
      },
    });

    // Cross-network attempt (prepared mainnet, finalize claims testnet) -> 400
    const crossNetRes = await finalizePost(
      new Request("http://localhost/api/seal/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.2" },
        body: JSON.stringify({
          prepareToken: liveToken,
          network: "testnet",
          payload: signedPayload,
          arcTxHash: `0x${"a".repeat(64)}`,
        }),
      })
    );
    assert.equal(crossNetRes.status, 400);
    const crossNetJson = (await crossNetRes.json()) as { error: string };
    assert.match(crossNetJson.error, /Network mismatch/i);

    // Mutated payload against valid prepareToken -> 400
    const tamperedPayload = { ...signedPayload, answer: "Forged answer" };
    const forgedFinRes = await finalizePost(
      new Request("http://localhost/api/seal/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.2" },
        body: JSON.stringify({
          prepareToken: liveToken,
          network: "mainnet",
          payload: tamperedPayload,
          arcTxHash: `0x${"a".repeat(64)}`,
        }),
      })
    );
    assert.equal(forgedFinRes.status, 400);
  } finally {
    restoreEnv(savedEnv);
  }
});

test("POST /api/seal enforces rate limits and switches to Demo Simulation when live cap is disabled", async () => {
  resetLimitsForTests();
  const savedAllow = process.env.AGENTSEAL_ALLOW_LIVE_DEMO;
  const savedRate = process.env.AGENTSEAL_RATE_LIMIT_PER_MIN;
  process.env.AGENTSEAL_ALLOW_LIVE_DEMO = "false";
  process.env.AGENTSEAL_RATE_LIMIT_PER_MIN = "2";

  try {
    const reqInit = () =>
      new Request("http://localhost/api/seal", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.42" },
        body: JSON.stringify({
          prompt: "Summarize AgentSeal security guarantees.",
          network: "mainnet",
        }),
      });

    const r1 = await sealPost(reqInit());
    assert.equal(r1.status, 200);
    const body1 = (await r1.json()) as { mode: string };
    assert.equal(body1.mode, "demo");

    const r2 = await sealPost(reqInit());
    assert.equal(r2.status, 200);

    const r3 = await sealPost(reqInit());
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get("Retry-After"));
  } finally {
    if (savedAllow === undefined) delete process.env.AGENTSEAL_ALLOW_LIVE_DEMO;
    else process.env.AGENTSEAL_ALLOW_LIVE_DEMO = savedAllow;
    if (savedRate === undefined) delete process.env.AGENTSEAL_RATE_LIMIT_PER_MIN;
    else process.env.AGENTSEAL_RATE_LIMIT_PER_MIN = savedRate;
  }
});

test("verifySealReference rejects unsigned blobs, 0-USDC txs, unreachable Walrus, and unlinked Rev #2", async () => {
  const fakePayloadUnsigned: SealPayload = {
    version: "agentseal.v1",
    prompt: "Fake prompt",
    answer: "Fake GPT-4o answer",
    reasoning: "Fake reasoning",
    metadata: {
      model: "gpt-4o",
      provider: "openai",
      timestamp: "2026-12-10T00:00:00.000Z",
      promptHash: "a".repeat(64),
    },
  };
  const unsignedSha = computePayloadSha256(fakePayloadUnsigned);
  const signedPayload = attachSealPayloadSignature(fakePayloadUnsigned);
  const signedSha = computePayloadSha256(signedPayload);
  const txHash = `0x${"1".repeat(64)}`;
  const morseEntryId = "0xpub:agentseal:7";
  const walrusBlobId = "live_blob_abc";

  // 1) Self-authored unsigned payload with matching Arc sha256 MUST fail
  const unsignedResult = await verifySealReference(txHash, undefined, "mainnet", {
    fetchOnChainArcBinding: async () => ({
      arcTxHash: txHash,
      network: "mainnet",
      chainId: 5042,
      memo: formatCalldataMemo({ sha256: unsignedSha, walrusBlobId, morseEntryId }),
      binding: { sha256: unsignedSha, walrusBlobId, morseEntryId },
      from: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      value: BigInt("100000000000000"),
    }),
    fetchPayloadFromWalrus: async () => fakePayloadUnsigned,
    verifyMorseArcBackLink: async () => true,
  });
  assert.equal(unsignedResult.verified, false);
  assert.equal(unsignedResult.status, "tampered");
  assert.equal(unsignedResult.serverAttested, false);

  // 2) 0-USDC transaction MUST fail even with signed payload
  const zeroValueResult = await verifySealReference(txHash, undefined, "mainnet", {
    fetchOnChainArcBinding: async () => ({
      arcTxHash: txHash,
      network: "mainnet",
      chainId: 5042,
      memo: formatCalldataMemo({ sha256: signedSha, walrusBlobId, morseEntryId }),
      binding: { sha256: signedSha, walrusBlobId, morseEntryId },
      from: "0x1111111111111111111111111111111111111111",
      to: "0x1111111111111111111111111111111111111111",
      value: BigInt(0),
    }),
    fetchPayloadFromWalrus: async () => signedPayload,
    verifyMorseArcBackLink: async () => true,
  });
  assert.equal(zeroValueResult.verified, false);
  assert.equal(zeroValueResult.status, "tampered");

  // 3) Unreachable Walrus MUST NOT pass cached payload as verified
  saveReceiptToStore({
    mode: "live",
    llmMode: "live",
    morseMode: "live",
    arcMode: "live",
    arcNetwork: "mainnet",
    morseNetwork: "mainnet",
    sha256: signedSha,
    morseEntryId,
    walrusBlobId,
    walrusUrl: "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/live_blob_abc",
    arcTxHash: txHash,
    arcExplorerUrl: `https://explorer.arc.io/tx/${txHash}`,
    arcChainId: 5042,
    calldataHex: encodeCalldataHex({ sha256: signedSha, walrusBlobId, morseEntryId }),
    calldataMemo: formatCalldataMemo({ sha256: signedSha, walrusBlobId, morseEntryId }),
    morseRevision2Id: 1,
    morseRevision2BlobId: "demo_walrus_rev2_stale",
    morseRevision2Url: "",
    arcLinkPayload: {
      version: "agentseal.arc-link.v1",
      sha256: signedSha,
      walrusBlobId,
      morseEntryId,
      arcTxHash: txHash,
      arcChainId: 5042,
      arcNetwork: "mainnet",
      arcExplorerUrl: `https://explorer.arc.io/tx/${txHash}`,
      linkedAt: "2026-12-10T00:00:00.000Z",
    },
    payload: signedPayload,
  });

  const unreachableWalrusResult = await verifySealReference(txHash, undefined, "mainnet", {
    fetchOnChainArcBinding: async () => ({
      arcTxHash: txHash,
      network: "mainnet",
      chainId: 5042,
      memo: formatCalldataMemo({ sha256: signedSha, walrusBlobId, morseEntryId }),
      binding: { sha256: signedSha, walrusBlobId, morseEntryId },
      from: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      value: BigInt("100000000000000"),
    }),
    fetchPayloadFromWalrus: async () => null,
    verifyMorseArcBackLink: async () => false,
  });
  assert.equal(unreachableWalrusResult.verified, false);
  assert.equal(unreachableWalrusResult.blobMatches, false);
  assert.equal(unreachableWalrusResult.bidirectionalLock, false);

  // 4) Valid live Walrus + Arc tx with missing Rev #2 must show bidirectionalLock: false
  const noRev2Result = await verifySealReference(txHash, undefined, "mainnet", {
    fetchOnChainArcBinding: async () => ({
      arcTxHash: txHash,
      network: "mainnet",
      chainId: 5042,
      memo: formatCalldataMemo({ sha256: signedSha, walrusBlobId, morseEntryId }),
      binding: { sha256: signedSha, walrusBlobId, morseEntryId },
      from: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      value: BigInt("100000000000000"),
    }),
    fetchPayloadFromWalrus: async () => signedPayload,
    verifyMorseArcBackLink: async () => false,
  });
  assert.equal(noRev2Result.verified, true);
  assert.equal(noRev2Result.bidirectionalLock, false);
  assert.equal(noRev2Result.isSimulated, false);
});

test("getWalrusEpochs defaults to 26 and clamps between 1 and 53", () => {
  const saved = process.env.WALRUS_EPOCHS;
  delete process.env.WALRUS_EPOCHS;
  try {
    assert.equal(getWalrusEpochs("mainnet"), 26);
    process.env.WALRUS_EPOCHS = "53";
    assert.equal(getWalrusEpochs("mainnet"), 53);
    process.env.WALRUS_EPOCHS = "999";
    assert.equal(getWalrusEpochs("mainnet"), 53);
  } finally {
    if (saved === undefined) delete process.env.WALRUS_EPOCHS;
    else process.env.WALRUS_EPOCHS = saved;
  }
});

test("Pinned Mainnet Proof verifies live binding without serverSignature and flags 1-char tampering", async () => {
  const realMainnetBlobRes = await fetch(VERIFIED_MAINNET_PROOF.walrusBlobUrl).catch(
    () => null
  );
  if (realMainnetBlobRes?.ok) {
    const liveVerified = await verifySealReference(
      VERIFIED_MAINNET_PROOF.arcTxHash,
      undefined,
      "mainnet"
    );
    assert.equal(liveVerified.verified, true);
    assert.equal(liveVerified.status, "verified");
    assert.equal(liveVerified.bidirectionalLock, true);
    assert.equal(liveVerified.hashMatches, true);
    assert.ok(liveVerified.payload);

    const liveTampered = await verifySealReference(
      VERIFIED_MAINNET_PROOF.arcTxHash,
      `${liveVerified.payload.answer}!`,
      "mainnet"
    );
    assert.equal(liveTampered.verified, false);
    assert.equal(liveTampered.status, "tampered");
    assert.equal(liveTampered.hashMatches, false);
    return;
  }

  // Offline fallback check for pinned proof tampering logic
  const fallbackPayload: SealPayload = {
    version: "agentseal.v1",
    prompt: "Offline pinned check",
    answer: "Authentic answer.",
    reasoning: "Deterministic reasoning.",
    metadata: {
      model: "openai/gpt-oss-20b",
      provider: "groq",
      timestamp: "2026-12-13T04:50:31.413Z",
      presetId: "smart-contract-audit",
      promptHash: "a".repeat(64),
    },
  };
  const binding = {
    sha256: VERIFIED_MAINNET_PROOF.sha256,
    walrusBlobId: VERIFIED_MAINNET_PROOF.walrusBlobId,
    morseEntryId: VERIFIED_MAINNET_PROOF.morseEntryId,
  };
  const tampered = await verifySealReference(
    VERIFIED_MAINNET_PROOF.arcTxHash,
    `${fallbackPayload.answer}!`,
    "mainnet",
    {
      fetchOnChainArcBinding: async () => ({
        arcTxHash: VERIFIED_MAINNET_PROOF.arcTxHash,
        network: "mainnet",
        chainId: ARC_MAINNET_CHAIN_ID,
        memo: formatCalldataMemo(binding),
        binding,
        from: "0x1111111111111111111111111111111111111111",
        to: "0x2222222222222222222222222222222222222222",
        value: BigInt("100000000000000"),
      }),
      fetchPayloadFromWalrus: async () => fallbackPayload,
      verifyMorseArcBackLink: async () => true,
    }
  );
  assert.equal(tampered.verified, false);
  assert.equal(tampered.status, "tampered");
  assert.equal(tampered.hashMatches, false);
});

test("MCP server lists seal_output & verify_seal and executes simulated seal + tamper verify", async () => {
  const initRes = await handleMcpMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
  });
  assert.ok(initRes?.result);

  const listRes = await handleMcpMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  const tools = (listRes?.result as { tools: Array<{ name: string }> }).tools;
  assert.deepEqual(
    tools.map((t) => t.name),
    ["seal_output", "verify_seal"]
  );

  const sealRes = await handleMcpMessage({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "seal_output",
      arguments: {
        prompt: "Audit an ERC-4626 vault via MCP.",
        presetId: "smart-contract-audit",
        network: "mainnet",
        live: false,
      },
    },
  });
  const sealText = (
    sealRes?.result as { content: Array<{ text: string }> }
  ).content[0].text;
  const receipt = JSON.parse(sealText) as {
    mode: string;
    arcTxHash: string;
    payload: { answer: string };
  };
  assert.equal(receipt.mode, "demo");

  const verifyOkRes = await handleMcpMessage({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "verify_seal",
      arguments: { query: receipt.arcTxHash, network: "mainnet" },
    },
  });
  const verifyOk = JSON.parse(
    (verifyOkRes?.result as { content: Array<{ text: string }> }).content[0].text
  ) as { verified: boolean; isSimulated: boolean };
  assert.equal(verifyOk.verified, true);
  assert.equal(verifyOk.isSimulated, true);

  const verifyTamperedRes = await handleMcpMessage({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "verify_seal",
      arguments: {
        query: receipt.arcTxHash,
        tamperedAnswer: `${receipt.payload.answer}!`,
        network: "mainnet",
      },
    },
  });
  const verifyTampered = JSON.parse(
    (verifyTamperedRes?.result as { content: Array<{ text: string }> }).content[0]
      .text
  ) as { verified: boolean; status: string };
  assert.equal(verifyTampered.verified, false);
  assert.equal(verifyTampered.status, "tampered");
});
