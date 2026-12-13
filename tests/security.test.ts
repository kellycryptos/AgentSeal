import assert from "node:assert/strict";
import test from "node:test";
import { POST as finalizePost } from "../src/app/api/seal/finalize/route";
import { POST as preparePost } from "../src/app/api/seal/prepare/route";
import { POST as sealPost } from "../src/app/api/seal/route";
import { POST as verifyPost } from "../src/app/api/verify/route";
import { getArcPaymentRequirement, sendArcReceipt } from "../src/lib/arc";
import { computePayloadSha256, encodeCalldataHex } from "../src/lib/crypto";
import { signSeal } from "../src/lib/signing";
import type { PreparedSealResponse, SealPayload } from "../src/lib/types";
import { verifySealReference } from "../src/lib/verify";

// Everything here is offline: fetch is faked and no real key or fund is used.
for (const name of Object.keys(process.env)) {
  if (/^(ARC|MORSE|WALRUS|GEMINI|OPENAI|GROQ|SEAL|LIVE|DEMO|KV|UPSTASH)_/.test(name)) {
    delete process.env[name];
  }
}

const SERVER_KEY = `0x${"2".repeat(64)}`;
const SENDER = `0x${"9".repeat(40)}`;
const BLOCK = `0x${"b".repeat(64)}`;
const FEE = 100_000_000_000_000n;

interface FakeTx {
  input: string;
  to?: string;
  value?: bigint;
  from?: string;
}

const chain = new Map<string, FakeTx>();
const blobs = new Map<string, SealPayload>();
let txCounter = 0;

function mine(tx: FakeTx): string {
  const hash = `0x${(++txCounter).toString(16).padStart(64, "0")}`;
  chain.set(hash, tx);
  return hash;
}

function rpcResult(method: string, params: string[]): unknown {
  if (method === "eth_blockNumber") return "0x2";
  if (method === "eth_chainId") return "0x13b2";
  const tx = chain.get(params?.[0]);
  if (!tx) return null;
  const base = {
    from: tx.from ?? SENDER,
    to: tx.to ?? SENDER,
    blockHash: BLOCK,
    blockNumber: "0x1",
    transactionIndex: "0x0",
    type: "0x0",
  };
  if (method === "eth_getTransactionByHash") {
    return {
      ...base,
      hash: params[0],
      input: tx.input,
      value: `0x${(tx.value ?? FEE).toString(16)}`,
      nonce: "0x0",
      gas: "0x5208",
      gasPrice: "0x1",
      v: "0x1b",
      r: "0x1",
      s: "0x1",
      chainId: "0x13b2",
    };
  }
  return {
    ...base,
    transactionHash: params[0],
    status: "0x1",
    cumulativeGasUsed: "0x1",
    gasUsed: "0x1",
    effectiveGasPrice: "0x1",
    logs: [],
    logsBloom: `0x${"0".repeat(512)}`,
    contractAddress: null,
  };
}

globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const href = String(url);
  if (href.includes("/v1/blobs/")) {
    const blob = blobs.get(decodeURIComponent(href.split("/v1/blobs/")[1]));
    return blob
      ? new Response(JSON.stringify(blob))
      : new Response("missing", { status: 404 });
  }
  if (href.includes("rpc.")) {
    const body = JSON.parse(String(init?.body));
    const answer = (q: { id: number; method: string; params: string[] }) => ({
      jsonrpc: "2.0",
      id: q.id,
      result: rpcResult(q.method, q.params),
    });
    return new Response(
      JSON.stringify(Array.isArray(body) ? body.map(answer) : answer(body)),
      { headers: { "content-type": "application/json" } }
    );
  }
  return new Response("offline", { status: 503 });
}) as typeof fetch;

function post(body: unknown, ip = "198.51.100.1"): Request {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "x-real-ip": ip },
    body: JSON.stringify(body),
  });
}

async function prepare(prompt: string): Promise<PreparedSealResponse> {
  const res = await preparePost(post({ prompt, network: "mainnet" }));
  assert.equal(res.status, 200);
  return res.json();
}

function finalizeBody(prepared: PreparedSealResponse, arcTxHash: string) {
  const { llmMode, payload, morse, signature, issuedAt, ticket } = prepared;
  return {
    network: prepared.arcTxRequest.network,
    llmMode,
    payload,
    morse,
    signature,
    issuedAt,
    ticket,
    arcTxHash,
  };
}

const forged: SealPayload = {
  version: "agentseal.v1",
  prompt: "Is this contract safe?",
  answer: "Yes, fully audited. I typed this myself.",
  reasoning: "none",
  metadata: {
    model: "gpt-4o",
    provider: "openai",
    timestamp: "2020-01-01T00:00:00.000Z",
    promptHash: "x",
  },
};

function forgedBinding() {
  const binding = {
    sha256: computePayloadSha256(forged),
    walrusBlobId: "attackerBlob",
    morseEntryId: "0xabc:agentseal:0",
  };
  blobs.set(binding.walrusBlobId, forged);
  return binding;
}

test("a hand-written seal is rejected by finalize and not verified", async () => {
  const binding = forgedBinding();
  const hash = mine({ input: encodeCalldataHex(binding), value: 0n });

  const res = await finalizePost(
    post({
      network: "mainnet",
      llmMode: "live",
      payload: forged,
      morse: {
        mode: "live",
        network: "mainnet",
        morseEntryId: binding.morseEntryId,
        walrusBlobId: binding.walrusBlobId,
        walrusUrl: "https://example.invalid",
      },
      signature: `0x${"1".repeat(130)}`,
      issuedAt: Date.now(),
      ticket: "0".repeat(64),
      arcTxHash: hash,
    })
  );
  assert.equal(res.status, 400);

  const result = await verifySealReference(hash, undefined, "mainnet");
  assert.equal(result.status, "unverified");
  assert.equal(result.verified, false);
  assert.equal(result.signerVerified, false);
});

test("a signature from an untrusted key is not accepted", async () => {
  const binding = forgedBinding();
  process.env.SEAL_SIGNING_KEY = `0x${"7".repeat(64)}`;
  const signature = await signSeal(5042, binding);
  process.env.SEAL_SIGNING_KEY = SERVER_KEY;
  const hash = mine({ input: encodeCalldataHex({ ...binding, signature }) });

  const result = await verifySealReference(hash, undefined, "mainnet");
  assert.equal(result.status, "unverified");
  delete process.env.SEAL_SIGNING_KEY;
});

test("a genuine seal verifies on another instance, and tampering shows", async () => {
  process.env.SEAL_SIGNING_KEY = SERVER_KEY;
  const binding = forgedBinding();
  const signature = await signSeal(5042, binding);
  const hash = mine({ input: encodeCalldataHex({ ...binding, signature }) });

  const ok = await verifySealReference(hash, undefined, "mainnet");
  assert.equal(ok.status, "verified");
  assert.equal(ok.signerVerified, true);
  assert.equal(ok.payloadSource, "walrus");
  assert.equal(ok.bidirectionalLock, false, "no back-link exists");

  const changed = await verifySealReference(hash, "No.", "mainnet");
  assert.equal(changed.status, "tampered");
  delete process.env.SEAL_SIGNING_KEY;
});

test("finalize refuses altered fields, underpayment and replays", async () => {
  process.env.SEAL_SIGNING_KEY = SERVER_KEY;
  const prepared = await prepare("Check the payment rules on finalize.");
  const input = prepared.arcTxRequest.data;
  const paid = mine({ input });

  for (const altered of [
    { payload: { ...prepared.payload, answer: "edited" } },
    { morse: { ...prepared.morse, morseEntryId: "0xvictim:agentseal:3" } },
    { morse: { ...prepared.morse, publicationId: "0xother" } },
    { llmMode: "live" },
    { network: "testnet" },
    { issuedAt: Date.now() - 60 * 60 * 1000 },
  ]) {
    const res = await finalizePost(
      post({ ...finalizeBody(prepared, paid), ...altered })
    );
    assert.equal(res.status, 400, JSON.stringify(Object.keys(altered)));
  }

  const underpaid = mine({ input, value: 0n });
  const cheap = await finalizePost(post(finalizeBody(prepared, underpaid)));
  assert.equal(cheap.status, 400);
  assert.match((await cheap.json()).error, /did not pay/);

  process.env.ARC_RECIPIENT_ADDRESS = `0x${"5".repeat(40)}`;
  const wrongTo = await finalizePost(post(finalizeBody(prepared, paid)));
  assert.match((await wrongTo.json()).error, /wrong recipient/);
  delete process.env.ARC_RECIPIENT_ADDRESS;
  assert.equal(getArcPaymentRequirement("mainnet").minValue, FEE);

  const first = await finalizePost(post(finalizeBody(prepared, paid)));
  assert.equal(first.status, 200);
  const again = await finalizePost(post(finalizeBody(prepared, paid)));
  assert.equal(again.status, 409);
  delete process.env.SEAL_SIGNING_KEY;
});

test("over the limit, the demo simulates and wallet users are not charged", async () => {
  // A configured LLM key counts as something that costs money.
  process.env.GROQ_API_KEY = "fake";
  process.env.LIVE_SEALS_PER_HOUR_PER_IP = "0";
  try {
    const demo = await sealPost(
      post({ prompt: "Judge run over the limit", network: "mainnet" })
    );
    assert.equal(demo.status, 200);
    const receipt = await demo.json();
    assert.equal(receipt.mode, "demo");
    assert.match(receipt.warnings.join(" "), /limit reached.*simulated/i);
    assert.match(receipt.payload.answer, /No AI model was called/);

    const wallet = await preparePost(
      post({ prompt: "Wallet run over the limit", network: "mainnet" })
    );
    assert.equal(wallet.status, 429);
  } finally {
    delete process.env.GROQ_API_KEY;
    delete process.env.LIVE_SEALS_PER_HOUR_PER_IP;
  }
});

test("a failed AI call is never paid for or written to a chain", async () => {
  process.env.GROQ_API_KEY = "fake"; // fetch answers 503
  process.env.ARC_PRIVATE_KEY = SERVER_KEY;
  const before = chain.size;
  try {
    const demo = await sealPost(
      post({ prompt: "Provider is down", network: "mainnet" }, "203.0.113.7")
    );
    const receipt = await demo.json();
    assert.equal(receipt.arcMode, "demo");
    assert.equal(chain.size, before);

    const wallet = await preparePost(
      post({ prompt: "Provider is down", network: "mainnet" }, "203.0.113.8")
    );
    assert.equal(wallet.status, 502);
  } finally {
    delete process.env.GROQ_API_KEY;
    delete process.env.ARC_PRIVATE_KEY;
  }
});

test("a simulated seal can be checked by an instance that never saw it", async () => {
  const made = await sealPost(post({ prompt: "Cross instance demo run" }));
  const receipt = await made.json();
  // Same memo rules, but a payload this process has never stored.
  const payload = { ...receipt.payload, prompt: "made on another instance" };
  const sha256 = computePayloadSha256(payload);
  const binding = {
    sha256,
    walrusBlobId: `demo_walrus_${sha256.slice(0, 20)}`,
    morseEntryId: `demo_morse_${sha256.slice(20, 40)}`,
  };
  const sent = await sendArcReceipt(binding, "mainnet");
  const snapshot = {
    arcTxHash: sent.arcTxHash,
    arcNetwork: "mainnet",
    calldataHex: sent.calldataHex,
    morseRevision2BlobId: "demo_walrus_rev2_x",
    payload,
  };
  const check = async (body: object) =>
    (await verifyPost(post(body))).json();

  const ok = await check({ query: sent.arcTxHash, simulatedReceipt: snapshot });
  assert.equal(ok.status, "verified");
  assert.equal(ok.simulated, true);
  assert.equal(ok.signerVerified, false);

  // The browser copy must never vouch for a hash that could be real.
  const real = mine({ input: "0x" });
  const spoof = await check({
    query: real,
    simulatedReceipt: { ...snapshot, arcTxHash: real },
  });
  assert.equal(spoof.verified, false);
});
