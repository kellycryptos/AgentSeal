<div align="center">

# AgentSeal

**Verifiable AI execution with a two-way cryptographic lock between Walrus (via Morse) and USDC settlement receipts on Arc.**

[![Arc Network](https://img.shields.io/badge/Arc-5042%20%7C%205042002-111827?style=flat-square)](https://arc.io)
[![Walrus & Morse](https://img.shields.io/badge/Walrus-Morse%20SDK%200.12-0f172a?style=flat-square)](https://docs.morsecms.xyz)
[![Next.js 16](https://img.shields.io/badge/Next.js-16.5-000000?style=flat-square)](https://nextjs.org)
[![Zero-Env Demo](https://img.shields.io/badge/Mode-Zero--Env%20Demo%20Ready-059669?style=flat-square)](#quickstart)

[Architecture](#architecture) · [Sponsor Receipt Box](#sponsor-receipt-box) · [Quickstart](#quickstart) · [Configuration](#configuration) · [API Reference](#api-reference)

</div>

---

## What is AgentSeal?

AgentSeal makes AI answers trustworthy.

Right now, if an AI gives you an answer, someone could change that answer later and you wouldn’t be able to prove what it originally said.

AgentSeal fixes that. Every time the AI runs, it locks the answer in two places:

1. It saves the full server-signed answer on **Walrus** via Morse (`26` epochs by default, extendable on Sui).
2. It also sends a small **USDC** payment on **Arc** that includes a fingerprint of that answer.

Because both places point to each other, anyone can later check whether the answer is still exactly the same. If even one word has been changed, it shows up as tampered.

So it’s basically a way to prove that an AI output hasn’t been edited after it was created.

**Live App:** [agentsealpro.vercel.app](https://agentsealpro.vercel.app) · **Verified Mainnet Proof:** [Arc Mainnet Tx](https://explorer.arc.io/tx/0x92eedaff662dc8f9c92f93e42a06704f872816a64f86cd35ce6b15b95d156c9c) · [Walrus Mainnet Blob](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/Jz18w5K0CXakQglaYXWcncjzddKLylkamq21TukAPSg)

---

## Overview

AI outputs delivered by centralized APIs can be silently altered after generation. **AgentSeal** turns every agent execution into a tamper-evident, cross-chain artifact:

1. **Deterministic Payload & Server Attestation** — Structures `{ prompt, answer, reasoning, metadata }` under `agentseal.v1`, stamps `metadata.serverSignature` (HMAC-SHA256 from the generating server), recursively sorts keys (`canonicalJson`), and computes its `SHA-256` digest.
2. **Verifiable Payload Storage (Morse / Walrus v1)** — Publishes the canonical payload to **Walrus** via `@arcadiasystems/morse-sdk` (`deletable: true` per Morse Move contract requirements, `26` epochs by default — ~1 year on Mainnet / ~26 days on Testnet, configurable up to `53` epochs and extendable on Sui), yielding `morseEntryId` and `walrusBlobId`.
3. **On-Chain Settlement Proof (Arc USDC)** — Sends a native **USDC** transaction on **Arc** (`5042002` testnet / `5042` mainnet) with `AGENTSEAL|v1|<sha256>|<walrusBlobId>|<morseEntryId>` embedded in transaction calldata — either via the rate-limited & budget-capped Server-Side route (`POST /api/seal`) or directly from a user's connected EIP-1193 browser wallet (`POST /api/seal/prepare` → `eth_sendTransaction`).
4. **Bi-Directional Back-Link (Morse Rev #2)** — Commits a second revision (`agentseal.arc-link.v1`) onto the same Morse entry containing the verified `arcTxHash`. `POST /api/seal/finalize` requires the server-signed single-use `prepareToken`, verifies the server signature and payload digest, and validates the on-chain Arc receipt's chain ID, recipient, non-zero USDC amount, and calldata before committing Revision #2.

Neither record stands in isolation: **Arc calldata commits to the Walrus payload, and Morse Revision #2 commits back to the Arc transaction.**

### Execution Modes & Network Switching

- **Testnet / Mainnet Switching:** Switch seamlessly between **Arc Testnet (`5042002`)** and **Arc Mainnet (`5042`)** in the navbar or workspace toolbar. Switching updates Arc RPC/explorer URLs and switches Morse/Walrus to the matching Sui/Walrus network.
- **Server-Side (Demo / Capped Live):** Zero-barrier path requiring no wallet extension or `.env` configuration. `POST /api/seal` executes all 4 steps server-side (using configured keys up to the daily per-IP & global spending caps, then automatically switching to clearly-labeled Demo Simulation Mode).
- **Connected Wallet (`Connect Wallet`):** Supports standard EVM wallets (MetaMask, Rabby, and EIP-6963 wallets) with connect, disconnect, and wrong-network switch prompts. The server prepares the signed AI output, Walrus v1 entry, and single-use `prepareToken` (`/api/seal/prepare`), blocking unsafe wallet payment if live Morse or an Arc recipient is unavailable. The browser wallet switches/adds Arc (`5042002` / `5042`) and signs the USDC + calldata transaction via `eth_sendTransaction`, and `/api/seal/finalize` verifies the `prepareToken`, replay nonce, server signature, and on-chain Arc receipt (chain ID, recipient, non-zero USDC value, calldata) before committing Morse Revision #2. Users can toggle freely between **Server-Side** and **Wallet (USDC)** while connected.

---

## Architecture

![AgentSeal Execution and Verification Architecture](docs/architecture.png)

### Wire Formats

**Arc Transaction Calldata (`UTF-8` encoded as `0x` hex):**

```text
AGENTSEAL|v1|<sha256>|<walrusBlobId>|<morseEntryId>
```

**Morse Revision #2 Back-Link (`agentseal.arc-link.v1`):**

```json
{
  "version": "agentseal.arc-link.v1",
  "sha256": "<64-hex>",
  "walrusBlobId": "<walrus-blob-id>",
  "morseEntryId": "<publicationId:agentseal:entryId>",
  "arcTxHash": "0x...",
  "arcChainId": 5042,
  "arcNetwork": "mainnet",
  "arcExplorerUrl": "https://explorer.arc.io/tx/0x...",
  "linkedAt": "2026-12-10T00:00:00.000Z"
}
```

### Break & Verify Tamper Detection

Inside the **Verify Seal** inspector, AgentSeal fetches the Arc transaction calldata (`tx.input`), retrieves the Walrus payload, and recomputes `SHA-256` over canonical JSON:

- **Authentic Payload** → `VERIFIED` (`hashMatches: true`, `blobMatches: true`, `bidirectionalLock: true`).
- **1-Char Mutation (`Simulate 1-Char Tamper`)** → Immediately flips to `TAMPERED`, displaying the diverging `Recomputed SHA-256` against the immutable `Arc Calldata SHA-256`.

---

## Sponsor Receipt Box

| Integration | Primitive / SDK Surface | Source Reference |
| --- | --- | --- |
| **Arc L1 (`5042` / `5042002`)** | `viem` native USDC settlement (`parseUnits(amount, 18)`), network config (`DEFAULT_NETWORK_CONFIGS`), client `buildClientArcTxRequest`, on-chain `verifyClientArcReceipt`, and RPC `getTransaction` lookup | [arc.ts](src/lib/arc.ts#L1-L536) · [networks.ts](src/lib/networks.ts#L1-L71) |
| **Morse & Walrus (`@arcadiasystems/morse-sdk`)** | `createPublication`, `createCollection`, `addEntryFromBytes` (v1), `walrus.uploadBlob` + `publishDirect` (Rev #2), Aggregator HTTP read (Testnet & Mainnet) | [morse.ts](src/lib/morse.ts#L1-L598) |
| **Canonical Hash & Calldata Codec** | Recursive `canonicalJson`, `computePayloadSha256`, `encodeCalldataHex`, `decodeCalldataHex` | [crypto.ts](src/lib/crypto.ts#L1-L84) |
| **Split Seal Orchestration & Wallet Flow** | `prepareSealRun`, `finalizeSealRun`, EIP-6963 discovery, `switchOrAddArcChain` (`wallet_addEthereumChain`) & `eth_sendTransaction` | [seal-service.ts](src/lib/seal-service.ts#L1-L256) · [wallet-client.ts](src/lib/wallet-client.ts#L1-L276) |
| **Cross-Chain Verifier** | `verifySealReference` validating Arc calldata digest, Walrus blob parity, server signature, non-zero USDC value, and tamper overrides | [verify.ts](src/lib/verify.ts#L1-L378) |
| **Multi-Provider Agent + Demo Fallback** | Auto-detects `GEMINI_API_KEY` → `OPENAI_API_KEY` → `GROQ_API_KEY` with deterministic offline fixtures | [agent.ts](src/lib/agent.ts#L1-L475) |
| **Server Signing & Spending Limits** | `signSealPayload`, `verifySealPayloadSignature`, `createPrepareToken`, `claimFinalizeNonceAndTx`, `checkRateLimit`, `consumeLiveBudget` | [signing.ts](src/lib/signing.ts#L1-L390) · [limits.ts](src/lib/limits.ts#L1-L323) |
| **MCP Agent Server** | Stdio JSON-RPC 2.0 MCP server (`seal_output`, `verify_seal`) for autonomous agents and IDEs | [server.ts](src/mcp/server.ts#L1-L282) |
| **API & Landing / Studio UI** | `/api/seal`, `/api/seal/prepare`, `/api/seal/finalize`, `/api/verify`, Testnet/Mainnet switcher, EIP-6963 wallet connect, Receipt Box, Break & Verify, and footer | [seal/route.ts](src/app/api/seal/route.ts#L1-L111) · [prepare/route.ts](src/app/api/seal/prepare/route.ts#L1-L84) · [finalize/route.ts](src/app/api/seal/finalize/route.ts#L1-L163) · [verify/route.ts](src/app/api/verify/route.ts#L1-L107) · [AgentSealLanding.tsx](src/components/AgentSealLanding.tsx#L1-L922) · [AgentSealWorkspace.tsx](src/components/AgentSealWorkspace.tsx#L1-L1468) · [Footer.tsx](src/components/Footer.tsx#L1-L82) |

### Verified Live Mainnet Receipt

Executed end-to-end across Groq LLM, Walrus Mainnet + Sui Mainnet (Morse), and Arc Mainnet (`5042`) prior to adding server-side HMAC payload signatures (stored for 3 epochs as a deletable Walrus blob; renew/extend on Sui to keep live):

| Proof Artifact | Live Mainnet Reference |
| --- | --- |
| **Arc Mainnet Settlement (`5042`)** | [`0x92eedaff...5d156c9c`](https://explorer.arc.io/tx/0x92eedaff662dc8f9c92f93e42a06704f872816a64f86cd35ce6b15b95d156c9c) |
| **Walrus Mainnet Payload (v1)** | [`Jz18w5K0...1TukAPSg`](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/Jz18w5K0CXakQglaYXWcncjzddKLylkamq21TukAPSg) |
| **Morse Entry (Sui Mainnet)** | `0xf52823deb09d43cb1ff26777111875ef55bbecc6a6da2e94dfdda56f6abd4993:agentseal:0` |
| **Morse Rev #2 Back-Link (Walrus)** | [`vr6LKPAB...2gAbR7h4`](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/vr6LKPABDx_-0VTIWWUyQmG3glInWCk1xT-2gAbR7h4) (Sui digest `F8TNMs4pK9ddctdtj68DeaCU7tmMC5cjFEYAMq3Sq2Dh`) |
| **Canonical SHA-256** | `1ad60b82bcb67338d57f94d9b1a6b7b02c7854b349ea3d3d27d771618a2131f5` |

---

## Quickstart

AgentSeal requires **zero `.env` configuration** to evaluate. When private keys or LLM keys are omitted, it runs cleanly in **Demo Mode** with pre-populated fixtures, deterministic `SHA-256` hashing, simulated receipts, and full **Break & Verify** support.

```bash
git clone https://github.com/kellycryptos/AgentSeal.git
cd AgentSeal
npm install
npm run build
npm start
```

Open `http://localhost:3000`:
1. Choose **Server-Side** for zero-wallet testing, or **Connect Wallet** to pay the Arc USDC receipt (`0.0001 USDC` by default) from your own browser wallet.
2. Select a preset (**Smart Contract Risk Audit**, **Market Thesis**, or **Protocol Summary**) or enter a custom prompt and click **Run & Seal**.
3. Inspect the 4-step pipeline, **Answer**, **Reasoning**, and **Receipt Box**.
4. Click **Verify Seal** (`VERIFIED`), then click **Simulate 1-Char Tamper** (`TAMPERED`) and **Restore Authentic** (`VERIFIED`).

---

## Configuration

Copy [`.env.example`](.env.example) to `.env.local` to switch from Demo Mode to live **Testnet** or **Mainnet** execution:

| Variable | Default | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` / `GROQ_API_KEY` | `—` | Auto-detected in that order; falls back to Demo Mode fixtures when unset |
| `LLM_MODEL` | Provider default | Optional model override (`gemini-2.5-flash`, `gpt-4o-mini`, `llama-3.3-70b-versatile`) |
| `ARC_NETWORK` | `mainnet` | `mainnet` (Chain ID `5042`) or `testnet` (Chain ID `5042002`) |
| `ARC_RPC_URL` | Network default | Overrides `https://rpc.mainnet.arc.io` or `https://rpc.testnet.arc.io` |
| `ARC_EXPLORER_URL` | Network default | Overrides `https://explorer.arc.io` or `https://explorer.testnet.arc.io` |
| `ARC_CHAIN_ID` | Network default | Optional numeric chain ID override |
| `ARC_PRIVATE_KEY` | `—` | EVM hex key funded with native USDC for gas + receipt transfer (shared across Mainnet & Testnet unless overridden) |
| `ARC_RECIPIENT_ADDRESS` | Signer address | Recipient address for the Arc receipt transfer (shared unless overridden) |
| `ARC_RECEIPT_USDC` | `0.0001` | Native USDC transfer value (18-decimal gas unit on Arc) |
| `MORSE_NETWORK` | `mainnet` | `mainnet` or `testnet` for Sui + Walrus |
| `MORSE_PRIVATE_KEY` | `—` | Bech32 `suiprivkey1...` funded with SUI + WAL (shared across Mainnet & Testnet unless overridden) |
| `MORSE_PUBLICATION_ID` | Auto-created | Existing Morse publication object ID |
| `MORSE_PUBLISHER_CAP_ID` | Auto-discovered | Existing Morse `PublisherCap` object ID |
| `WALRUS_AGGREGATOR_URL` | Network default | Overrides Walrus testnet/mainnet aggregator endpoint |
| `WALRUS_EPOCHS` | `26` | Walrus blob duration in epochs (`1–53`; `~1 yr` on mainnet, `~26 days` on testnet; deletable per Morse Move contract) |
| `AGENTSEAL_SIGNING_SECRET` | Derived | HMAC secret for signing generated payloads and `/api/seal/prepare` tokens |
| `AGENTSEAL_ALLOW_LIVE_DEMO` | `true` | Set `false` to keep `POST /api/seal` strictly in Demo Simulation Mode |
| `AGENTSEAL_DAILY_LIVE_SEAL_CAP` / `AGENTSEAL_PER_IP_DAILY_LIVE_CAP` | `25` / `5` | Daily global and per-IP caps for server-funded live runs before automatic simulation fallback |
| `AGENTSEAL_RATE_LIMIT_PER_MIN` | `10` | Per-IP rate limit per minute on `/api/seal` and `/api/seal/prepare` |

> **Mainnet & Production Note:** Public Morse entries (`addEntryFromBytes` + `publishDirect`) run on Walrus mainnet with SUI + WAL only and do not require commercial Seal key-server credentials. Generic `ARC_PRIVATE_KEY`, `ARC_RECIPIENT_ADDRESS`, `ARC_RECEIPT_USDC`, and `MORSE_PRIVATE_KEY` apply to **both** Mainnet and Testnet (ensure those addresses are funded on both networks if you want live Server-Side runs on both). For multi-instance serverless deployments (e.g., Vercel), configure `AGENTSEAL_SIGNING_SECRET` and `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` so rate limits, spending caps, and finalize replay nonces stay global across cold starts.

---

## API Reference

### `POST /api/seal`

Executes the prompt, hashes the canonical payload, stores v1 on Morse/Walrus, settles the Arc USDC calldata tx, and appends Morse Revision #2.

```json
// Request
{
  "prompt": "Audit an ERC-4626 tokenized vault...",
  "presetId": "smart-contract-audit",
  "network": "mainnet"
}
```

Returns `200 OK` with a `SealReceipt` containing `mode`, `arcNetwork`, `morseNetwork`, `sha256`, `morseEntryId`, `walrusBlobId`, `arcTxHash`, `calldataMemo`, `morseRevision2BlobId`, and `payload`.

### `POST /api/seal/prepare` & `POST /api/seal/finalize`

Split endpoints used when sealing via a connected browser wallet:

1. **`POST /api/seal/prepare`** accepts `{ prompt, presetId?, network? }`, enforces per-IP rate limits and live budget caps, runs the AI prompt, signs `payload.metadata.serverSignature`, publishes v1 to Walrus via Morse on the selected network, blocks if live Morse or Arc recipient is missing, and returns `{ llmMode, morseMode, sha256, payload, morse, arcTxRequest, prepareToken }`.
2. The client submits `arcTxRequest` (`to`, `valueHex`, `data`) on Arc (`5042002` or `5042`) via `eth_sendTransaction`.
3. **`POST /api/seal/finalize`** accepts `{ prepareToken, network?, payload, arcTxHash, warnings? }`, verifies the single-use `prepareToken` and server signature, enforces network parity, confirms on-chain via `verifyClientArcReceipt` (status, chain ID, recipient, non-zero USDC value, calldata), claims the replay nonce, appends Morse Revision #2 using server-attested `morse` metadata, and returns the completed `SealReceipt`.

### `POST /api/verify` & `GET /api/verify?query=<ref>&network=testnet|mainnet`

Verifies an `arcTxHash`, `morseEntryId`, or `walrusBlobId` against Arc calldata and Walrus payload content. Accepts optional `network` (`"testnet" | "mainnet"`) and `tamperedAnswer` string on `POST` to demonstrate live hash mismatch detection.

```json
// Request
{
  "query": "0x531627877ba35978cbfe00e33abb86933d00ae28c12fb7fa7cedf06652e56dcb",
  "network": "mainnet"
}
```

Returns `200 OK` with `verified`, `status` (`"verified" | "tampered" | "not_found"`), `bidirectionalLock`, `onChainSha256`, `recomputedSha256`, `hashMatches`, and `blobMatches`.

### MCP Server (`npm run mcp`)

AgentSeal exposes a zero-dependency stdio JSON-RPC 2.0 MCP server ([`src/mcp/server.ts`](src/mcp/server.ts)) for AI agents and IDEs with two tools:
- `seal_output` (`{ prompt, presetId?, network?, live? }`) — defaults to `live: false` (Demo Simulation Mode) unless explicitly enabled.
- `verify_seal` (`{ query, tamperedAnswer?, network? }`) — verifies Arc calldata, Walrus blob parity, server signature, and Morse Revision #2.

---

## Project Structure

```text
AgentSeal/
├── .env.example
├── docs/
│   └── architecture.png                    # Two-way cryptographic lock architecture diagram
├── next.config.ts
├── package.json
├── src/
│   ├── app/
│   │   ├── page.tsx                        # Server entry preloaded with sample receipt
│   │   └── api/
│   │       ├── seal/
│   │       │   ├── route.ts                # Server-side 4-step seal endpoint
│   │       │   ├── prepare/route.ts        # Wallet flow step 1-2: LLM + Walrus v1 + Arc tx data
│   │       │   └── finalize/route.ts       # Wallet flow step 3-4: Arc tx verify + Morse Rev #2
│   │       └── verify/route.ts             # Cross-chain & tamper verification endpoint
│   ├── components/
│   │   ├── AgentSealLanding.tsx            # Landing hero, wallet connect & demo shell
│   │   ├── AgentSealWorkspace.tsx          # 2-pane Studio UI, Receipt Box & Break-Verify
│   │   ├── Footer.tsx                      # Minimal site footer with network links
│   │   └── MarkdownContent.tsx             # Markdown renderer for agent answer & reasoning
│   └── lib/
│       ├── agent.ts                        # Multi-LLM runner + offline fixtures
│       ├── arc.ts                          # viem Arc client, tx builder & on-chain verifier
│       ├── crypto.ts                       # Canonical JSON, SHA-256 & calldata codec
│       ├── demo-store.ts                   # Zero-env receipt index & sample fixture
│       ├── limits.ts                         # Per-IP rate limiting & daily live spending caps
│       ├── morse.ts                        # Morse SDK v1 upload + Rev #2 back-link
│       ├── networks.ts                     # Default Arc + Walrus Testnet/Mainnet configs
│       ├── presets.ts                      # 3 instant judge presets
│       ├── seal-service.ts                 # Shared prepare/finalize pipeline & Zod schemas
│       ├── signing.ts                        # HMAC payload signatures, prepare tokens & replay store
│       ├── types.ts                        # Shared protocol types
│       ├── verify.ts                       # Cryptographic verification engine
│       └── wallet-client.ts                # EIP-6963/1193 Arc chain switcher & tx sender
│   └── mcp/
│       └── server.ts                         # Stdio JSON-RPC 2.0 MCP server (seal_output, verify_seal)
└── tests/
    └── agentseal.test.ts                   # 18 unit, verification, MCP & security tests
```

---

## Roadmap

- **Confidential Mode (Mysten Seal)** — Encrypt AI outputs with `@mysten/seal` threshold encryption and access control before storing payloads on Walrus, ensuring only the user or authorized parties can decrypt the output while keeping the Arc SHA-256 receipt publicly verifiable.

---

## Verification

```bash
npm run typecheck
npm test
npm run build
npm audit --omit=dev
```
