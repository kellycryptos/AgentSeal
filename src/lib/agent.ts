import type { AgentOutput, ExecutionMode, SealPayload } from "./types";
import { PROMPT_PRESETS } from "./presets";
import { sha256Hex } from "./crypto";
import { signSealPayload } from "./signing";

export const AGENT_SYSTEM_PROMPT = `You are AgentSeal, a high-precision analytical agent whose outputs are cryptographically sealed on-chain.
Return ONLY valid JSON with exactly two top-level string keys:
{
  "answer": "Concise, authoritative final answer in clean markdown (under 250 words).",
  "reasoning": "Structured step-by-step analytical trace supporting the answer (under 150 words)."
}
Do not wrap JSON in markdown code fences. Keep both fields crisp, technical, and self-contained.`;

interface DemoFixture {
  match: (prompt: string, presetId?: string) => boolean;
  answer: string;
  reasoning: string;
}

const DEMO_FIXTURES: DemoFixture[] = [
  {
    match: (p, id) =>
      id === "smart-contract-audit" ||
      /erc-4626|vault|reentrancy|withdrawal queue/i.test(p),
    answer: [
      "### Top 3 Critical Risks",
      "",
      "1. **First-Depositor Share Inflation (Donation Attack)** — An attacker deposits `1 wei` of USDC, transfers USDC directly to the strategy adapter or vault, and inflates `totalAssets()` before the next depositor calls `deposit()`, causing rounding down to `0` shares.",
      "2. **Cross-Contract Reentrancy via External Strategy Adapter** — If `withdraw()` or `harvest()` calls an untrusted or upgradeable adapter before updating `queuedShares` and `totalAssets` accounting, callbacks can re-enter `redeem()` using stale share prices.",
      "3. **Withdrawal Queue Stale Exchange Rate Arbitrage** — Locking shares at request time vs. fulfillment time allows MEV actors to front-run negative strategy yield events by queuing exits prior to `reportLoss()`.",
      "",
      "### Mitigations",
      "- Mint dead shares (`_decimalsOffset()` / virtual shares) on vault initialization and enforce a minimum initial deposit.",
      "- Enforce `ReentrancyGuard` across all external-facing vault & queue state transitions and follow strict Checks-Effects-Interactions.",
      "- Price queued redemptions at `min(requestPrice, settlementPrice)` so late-exiting LPs cannot offload strategy drawdowns onto remaining holders.",
    ].join("\n"),
    reasoning: [
      "1. **Invariant Mapping**: Mapped ERC-4626 share pricing (`shares = assets * totalSupply / totalAssets`) against async withdrawal queue boundaries.",
      "2. **Attack Surface Enumeration**: Evaluated external adapter boundaries (`deposit`, `harvest`, `withdraw`) for balance-of manipulation and reentrant state reads.",
      "3. **Economic Timing Check**: Checked temporal decoupling between `requestRedeem()` and `claim()` under yield-positive and loss-reporting epochs.",
    ].join("\n"),
  },
  {
    match: (p, id) =>
      id === "market-thesis" || /usdc-native|unit economics|agent commerce/i.test(p),
    answer: [
      "### Core Thesis",
      "",
      "Autonomous agent commerce requires **sub-cent deterministic settlement** paired with **cheap, verifiable execution memory**. Using USDC as native L1 gas eliminates volatile gas-token treasury management, while decentralized blob storage (Walrus + Morse) decouples heavy reasoning payloads from L1 execution state.",
      "",
      "### 18-Month Value Capture",
      "- **Settlement Layer (Arc)**: Predictable USDC-denominated fees enable per-inference micro-receipts without volatile token exposure.",
      "- **Verifiable Memory (Walrus/Morse)**: Storing full prompt/answer/reasoning payloads off-chain keeps calldata constant-size (~180 bytes) regardless of trace length.",
      "- **Compositional Trust**: Downstream agents can verify upstream reasoning hashes on-chain before consuming data or releasing escrow.",
    ].join("\n"),
    reasoning: [
      "1. **Friction Analysis**: Compared volatile native gas L1s/L2s against stablecoin-native gas for autonomous agent wallets.",
      "2. **Cost Scaling**: Evaluated calldata storage costs (~$O(1)$ hash + blob pointer) versus full trace storage on EVM (~$O(n)$).",
      "3. **Verification Loop**: Confirmed bidirectional binding between payment receipt and content-addressed blob enables trust-minimized agent-to-agent delegation.",
    ].join("\n"),
  },
  {
    match: (p, id) =>
      id === "protocol-summary" || /attestation|tampering|walrus|morse/i.test(p),
    answer: [
      "### Cryptographic Attestation Pipeline",
      "",
      "AgentSeal binds three primitives into a single verifiable execution artifact:",
      "",
      "1. **Deterministic Digest**: The structured payload (`prompt`, `answer`, `reasoning`, `metadata`) is canonicalized (sorted JSON keys) and hashed with `SHA-256`.",
      "2. **Public Storage**: The full payload is committed to **Walrus** via **Morse**, yielding a content-addressed `walrusBlobId` and `morseEntryId`.",
      "3. **On-Chain Receipt**: A **USDC** transaction on **Arc Testnet** embeds `AGENTSEAL|v1|<sha256>|<walrusBlobId>|<morseEntryId>` directly in transaction calldata.",
      "",
      "Because modifying a single byte in the stored payload changes its `SHA-256` digest, any third party can independently detect silent post-hoc tampering.",
    ].join("\n"),
    reasoning: [
      "1. **Threat Model**: Addressed silent server-side alteration of AI outputs, timestamps, or reasoning traces after user delivery.",
      "2. **Binding Mechanism**: Embedded both the content digest (`sha256`) and storage pointer (`walrusBlobId`) in one immutable EVM transaction.",
      "3. **Verification**: Re-fetching the blob and recomputing canonical `SHA-256` detects any later edit to the stored payload.",
    ].join("\n"),
  },
];

function decodeJsonStringFragment(fragment: string): string {
  try {
    return JSON.parse(`"${fragment}"`) as string;
  } catch {
    return fragment
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function parseStructuredAgentJson(
  rawText: string
): { answer: string; reasoning: string } | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const candidates = [cleaned];
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (
        typeof parsed.answer === "string" &&
        typeof parsed.reasoning === "string" &&
        parsed.answer.trim().length > 0 &&
        parsed.reasoning.trim().length > 0
      ) {
        return {
          answer: parsed.answer.trim(),
          reasoning: parsed.reasoning.trim(),
        };
      }
    } catch {
      // Try next candidate
    }
  }

  // Recover fields cleanly if an LLM response was truncated mid-JSON
  const answerMatch = cleaned.match(/"answer"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (answerMatch) {
    const answer = decodeJsonStringFragment(answerMatch[1]).trim();
    const reasoningMatch = cleaned.match(/"reasoning"\s*:\s*"((?:\\.|[^"\\])*)/);
    const reasoning = reasoningMatch
      ? decodeJsonStringFragment(reasoningMatch[1]).trim()
      : "Analytical trace truncated at model token limit.";
    if (answer.length > 0) {
      return {
        answer,
        reasoning: reasoning || "Analytical trace truncated at model token limit.",
      };
    }
  }

  return null;
}

async function callGemini(
  prompt: string,
  apiKey: string,
  model: string
): Promise<{ answer: string; reasoning: string; model: string }> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: AGENT_SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(25_000),
    }
  );
  if (!res.ok) {
    throw new Error(`Gemini API returned ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  const parsed = parseStructuredAgentJson(text);
  if (!parsed) {
    return {
      answer: text.trim() || "No response text returned.",
      reasoning: "Model returned unstructured output; wrapped verbatim.",
      model,
    };
  }
  return { ...parsed, model };
}

async function requestOpenAiChat(
  url: string,
  apiKey: string,
  model: string,
  prompt: string,
  useJsonFormat: boolean
): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 4096,
      ...(useJsonFormat ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: AGENT_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  });
}

async function callOpenAiCompatible(
  url: string,
  apiKey: string,
  model: string,
  prompt: string
): Promise<{ answer: string; reasoning: string; model: string }> {
  let res = await requestOpenAiChat(url, apiKey, model, prompt, true);
  // Reasoning models on OpenAI-compatible providers (e.g. Groq gpt-oss) can 400 on strict json_object mode
  if (res.status === 400) {
    res = await requestOpenAiChat(url, apiKey, model, prompt, false);
  }
  if (!res.ok) {
    throw new Error(`LLM API returned ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content ?? "";
  const parsed = parseStructuredAgentJson(text);
  if (!parsed) {
    return {
      answer: text.trim() || "No response text returned.",
      reasoning: "Model returned unstructured output; wrapped verbatim.",
      model,
    };
  }
  return { ...parsed, model };
}

function runDemoAgent(prompt: string, presetId?: string): {
  answer: string;
  reasoning: string;
  model: string;
  provider: string;
} {
  const matched = DEMO_FIXTURES.find((f) => f.match(prompt, presetId));
  if (matched) {
    return {
      answer: matched.answer,
      reasoning: matched.reasoning,
      model: "agentseal-fixture-v1",
      provider: "demo-fixture",
    };
  }

  const trimmed = prompt.trim();
  const promptHashShort = sha256Hex(trimmed).slice(0, 10);
  return {
    answer: [
      `### Sealed Analysis (\`${promptHashShort}\`)`,
      "",
      `Evaluated prompt: *"${trimmed.slice(0, 180)}${trimmed.length > 180 ? "..." : ""}"*`,
      "",
      "- **Primary Finding**: Deterministic execution requires binding the canonical payload digest (`SHA-256`) to both content-addressed blob storage (Walrus via Morse) and settlement calldata (Arc Testnet).",
      "- **Verification Path**: Recomputing `SHA-256` over the retrieved Walrus payload confirms bit-exact integrity against the on-chain Arc receipt.",
    ].join("\n"),
    reasoning: [
      "1. **Input Normalization**: Normalized prompt whitespace and computed prompt digest for deterministic audit tracking.",
      "2. **Structured Synthesis**: Generated self-contained `answer` and `reasoning` fields suitable for canonical JSON serialization.",
      "3. **Seal Readiness**: Prepared payload schema `agentseal.v1` for Walrus persistence and Arc calldata commitment.",
    ].join("\n"),
    model: "agentseal-fixture-v1",
    provider: "demo-fixture",
  };
}

function stampAgentOutput(
  prompt: string,
  answer: string,
  reasoning: string,
  metadata: AgentOutput["metadata"]
): AgentOutput {
  const payload: SealPayload = {
    version: "agentseal.v1",
    prompt,
    answer,
    reasoning,
    metadata,
  };
  const serverSignature = signSealPayload(payload);
  return {
    answer,
    reasoning,
    metadata: {
      ...metadata,
      serverSignature,
    },
  };
}

export async function runAgentPrompt(
  prompt: string,
  presetId?: string,
  options?: { simulateOnly?: boolean }
): Promise<{ output: AgentOutput; mode: ExecutionMode; warning?: string }> {
  const normalizedPrompt = prompt.trim();
  const promptHash = sha256Hex(normalizedPrompt);
  const timestamp = new Date().toISOString();

  if (options?.simulateOnly) {
    const demo = runDemoAgent(normalizedPrompt, presetId);
    return {
      mode: "demo",
      output: stampAgentOutput(normalizedPrompt, demo.answer, demo.reasoning, {
        model: demo.model,
        provider: demo.provider,
        timestamp,
        presetId,
        promptHash,
      }),
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const customModel = process.env.LLM_MODEL?.trim();

  if (geminiKey) {
    try {
      const model = customModel || "gemini-2.5-flash";
      const result = await callGemini(normalizedPrompt, geminiKey, model);
      return {
        mode: "live",
        output: stampAgentOutput(
          normalizedPrompt,
          result.answer,
          result.reasoning,
          {
            model: result.model,
            provider: "gemini",
            timestamp,
            presetId,
            promptHash,
          }
        ),
      };
    } catch (err) {
      const demo = runDemoAgent(normalizedPrompt, presetId);
      return {
        mode: "demo",
        warning: `Gemini call failed (${err instanceof Error ? err.message : "error"}); used Demo Mode fallback.`,
        output: stampAgentOutput(
          normalizedPrompt,
          demo.answer,
          demo.reasoning,
          {
            model: demo.model,
            provider: demo.provider,
            timestamp,
            presetId,
            promptHash,
          }
        ),
      };
    }
  }

  if (openaiKey) {
    try {
      const model = customModel || "gpt-4o-mini";
      const result = await callOpenAiCompatible(
        "https://api.openai.com/v1/chat/completions",
        openaiKey,
        model,
        normalizedPrompt
      );
      return {
        mode: "live",
        output: stampAgentOutput(
          normalizedPrompt,
          result.answer,
          result.reasoning,
          {
            model: result.model,
            provider: "openai",
            timestamp,
            presetId,
            promptHash,
          }
        ),
      };
    } catch (err) {
      const demo = runDemoAgent(normalizedPrompt, presetId);
      return {
        mode: "demo",
        warning: `OpenAI call failed (${err instanceof Error ? err.message : "error"}); used Demo Mode fallback.`,
        output: stampAgentOutput(
          normalizedPrompt,
          demo.answer,
          demo.reasoning,
          {
            model: demo.model,
            provider: demo.provider,
            timestamp,
            presetId,
            promptHash,
          }
        ),
      };
    }
  }

  if (groqKey) {
    try {
      const model = customModel || "openai/gpt-oss-20b";
      const result = await callOpenAiCompatible(
        "https://api.groq.com/openai/v1/chat/completions",
        groqKey,
        model,
        normalizedPrompt
      );
      return {
        mode: "live",
        output: stampAgentOutput(
          normalizedPrompt,
          result.answer,
          result.reasoning,
          {
            model: result.model,
            provider: "groq",
            timestamp,
            presetId,
            promptHash,
          }
        ),
      };
    } catch (err) {
      const demo = runDemoAgent(normalizedPrompt, presetId);
      return {
        mode: "demo",
        warning: `Groq call failed (${err instanceof Error ? err.message : "error"}); used Demo Mode fallback.`,
        output: stampAgentOutput(
          normalizedPrompt,
          demo.answer,
          demo.reasoning,
          {
            model: demo.model,
            provider: demo.provider,
            timestamp,
            presetId,
            promptHash,
          }
        ),
      };
    }
  }

  const demo = runDemoAgent(normalizedPrompt, presetId);
  return {
    mode: "demo",
    output: stampAgentOutput(normalizedPrompt, demo.answer, demo.reasoning, {
      model: demo.model,
      provider: demo.provider,
      timestamp,
      presetId,
      promptHash,
    }),
  };
}
