import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentSealLanding } from "../src/components/AgentSealLanding";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { DEFAULT_NETWORK_CONFIGS } from "../src/lib/networks";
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
  storePayloadOnMorse,
} from "../src/lib/morse";
import { finalizeSealRun, prepareSealRun } from "../src/lib/seal-service";
import type { MorseArcLinkPayload, SealPayload } from "../src/lib/types";
import { verifySealReference } from "../src/lib/verify";
import {
  type Eip1193Provider,
  sendArcSealTransaction,
} from "../src/lib/wallet-client";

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
    Object.assign(process.env, savedKeys);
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
    Object.assign(process.env, savedKeys);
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
    Object.assign(process.env, savedEnv);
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

  assert.ok(html.includes("Verified Mainnet Proof"));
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
});
