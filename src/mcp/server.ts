import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { getArcNetwork, sendArcReceipt } from "../lib/arc";
import {
  finalizeSealRun,
  hasLiveServerKeys,
  prepareSealRun,
} from "../lib/seal-service";
import { verifySealReference } from "../lib/verify";

const SealToolArgsSchema = z.object({
  prompt: z.string().trim().min(3).max(8000),
  presetId: z.string().trim().max(80).optional(),
  network: z.enum(["testnet", "mainnet"]).optional(),
  live: z.boolean().optional(),
});

const VerifyToolArgsSchema = z.object({
  query: z.string().trim().min(6).max(256),
  tamperedAnswer: z.string().max(32000).optional(),
  network: z.enum(["testnet", "mainnet"]).optional(),
});

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const MCP_TOOLS = [
  {
    name: "seal_output",
    description:
      "Run an AI prompt, store the server-signed agentseal.v1 payload on Walrus via Morse, seal the SHA-256 + blob pointer on Arc USDC, and append Morse Revision #2.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Prompt to execute and cryptographically seal (3-8000 chars).",
        },
        presetId: {
          type: "string",
          description:
            "Optional preset ID (smart-contract-audit, market-thesis, protocol-summary).",
        },
        network: {
          type: "string",
          enum: ["testnet", "mainnet"],
          description: "Target Arc + Morse/Walrus network (defaults to configured network).",
        },
        live: {
          type: "boolean",
          description:
            "Set true to spend configured live keys (if enabled); defaults to false (Demo Simulation Mode).",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "verify_seal",
    description:
      "Verify an AgentSeal Arc transaction hash, Morse entry ID, or Walrus blob ID against Arc calldata, Walrus payload, server attestation signature, and Morse Revision #2 back-link.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Arc txHash (0x...), Morse entryId, or Walrus blobId.",
        },
        tamperedAnswer: {
          type: "string",
          description: "Optional modified answer text to demonstrate tamper detection.",
        },
        network: {
          type: "string",
          enum: ["testnet", "mainnet"],
          description: "Target Arc + Morse/Walrus network.",
        },
      },
      required: ["query"],
    },
  },
];

/** Handles a single JSON-RPC 2.0 MCP message. Returns null for notifications. */
export async function handleMcpMessage(
  req: JsonRpcRequest
): Promise<JsonRpcResponse | null> {
  if (req.id === undefined) {
    return null;
  }
  const id = req.id;

  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "agentseal-mcp", version: "0.1.0" },
      },
    };
  }

  if (req.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (req.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (req.method === "tools/call") {
    const toolName = req.params?.name;
    const args = req.params?.arguments;

    if (toolName === "seal_output") {
      const parsed = SealToolArgsSchema.safeParse(args);
      if (!parsed.success) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: parsed.error.issues[0]?.message || "Invalid seal_output arguments",
              },
            ],
          },
        };
      }

      const targetNetwork = parsed.data.network ?? getArcNetwork();
      const allowLiveEnv =
        process.env.AGENTSEAL_ALLOW_LIVE_DEMO?.trim().toLowerCase() !== "false";
      const useLive =
        Boolean(parsed.data.live) &&
        allowLiveEnv &&
        hasLiveServerKeys(targetNetwork);
      const simulateOnly = !useLive;

      const prepared = await prepareSealRun(
        parsed.data.prompt,
        parsed.data.presetId,
        targetNetwork,
        { simulateOnly }
      );
      const arcResult = await sendArcReceipt(
        {
          sha256: prepared.sha256,
          walrusBlobId: prepared.morse.walrusBlobId,
          morseEntryId: prepared.morse.morseEntryId,
        },
        prepared.arcTxRequest.network,
        { simulateOnly: simulateOnly || prepared.morse.mode !== "live" }
      );
      const receipt = await finalizeSealRun({
        llmMode: prepared.llmMode,
        payload: prepared.payload,
        sha256: prepared.sha256,
        morse: prepared.morse,
        arcResult,
        warnings: prepared.warnings,
      });

      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(receipt, null, 2),
            },
          ],
        },
      };
    }

    if (toolName === "verify_seal") {
      const parsed = VerifyToolArgsSchema.safeParse(args);
      if (!parsed.success) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: parsed.error.issues[0]?.message || "Invalid verify_seal arguments",
              },
            ],
          },
        };
      }

      const verification = await verifySealReference(
        parsed.data.query,
        parsed.data.tamperedAnswer,
        parsed.data.network
      );

      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(verification, null, 2),
            },
          ],
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unknown tool: ${String(toolName)}` },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

function startStdioServer(): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const res = await handleMcpMessage(req);
      if (res) {
        process.stdout.write(`${JSON.stringify(res)}\n`);
      }
    } catch (err) {
      const errRes: JsonRpcResponse = {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: err instanceof Error ? err.message : "Parse error",
        },
      };
      process.stdout.write(`${JSON.stringify(errRes)}\n`);
    }
  });
}

const isEntrypoint =
  process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() ===
    process.argv[1].toLowerCase();

if (isEntrypoint) {
  startStdioServer();
}
