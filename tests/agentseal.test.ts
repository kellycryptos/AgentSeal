import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { runAgentPrompt } from "../src/lib/agent";
import {
  ARC_MAINNET_CHAIN_ID,
  ARC_TESTNET_CHAIN_ID,
  getArcChainId,
  getArcExplorerTxUrl,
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

test("Arc network configuration supports both Testnet (5042002) and Mainnet (5042)", () => {
  assert.equal(getArcChainId("testnet"), ARC_TESTNET_CHAIN_ID);
  assert.equal(getArcChainId("mainnet"), ARC_MAINNET_CHAIN_ID);
  assert.equal(getArcRpcUrl("testnet"), "https://rpc.testnet.arc.io");
  assert.equal(getArcRpcUrl("mainnet"), "https://rpc.mainnet.arc.io");
  assert.equal(
    getArcExplorerTxUrl("0xabc", "mainnet"),
    "https://explorer.arc.io/tx/0xabc"
  );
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
