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

1. It saves the full answer permanently on **Walrus**.
2. It also sends a small **USDC** payment on **Arc** that includes a fingerprint of that answer.

Because both places point to each other, anyone can later check whether the answer is still exactly the same. If even one word has been changed, it shows up as tampered.

So it’s basically a way to prove that an AI output hasn’t been edited after it was created.

**Try it:** [agentsealpro.vercel.app](https://agentsealpro.vercel.app)

---

## Overview

AI outputs delivered by centralized APIs can be silently altered after generation. **AgentSeal** turns every agent execution into a tamper-evident, cross-chain artifact:

1. **Deterministic Payload & Digest** — Structures `{ prompt, answer, reasoning, metadata }` under `agentseal.v1`, recursively sorts keys (`canonicalJson`), and computes its `SHA-256` digest.
2. **Immutable Payload Storage (Morse / Walrus v1)** — Publishes the canonical payload to **Walrus** via `@arcadiasystems/morse-sdk`, yielding `morseEntryId` and `walrusBlobId`.
3. **On-Chain Settlement Proof (Arc USDC)** — Sends a native **USDC** transaction on **Arc** (`5042002` testnet / `5042` mainnet) with `AGENTSEAL|v1|<sha256>|<walrusBlobId>|<morseEntryId>` embedded in transaction calldata — either via the server relayer / Demo Mode (`POST /api/seal`) or directly from a user's connected EIP-1193 browser wallet (`POST /api/seal/prepare` → `eth_sendTransaction`).
4. **Bi-Directional Back-Link (Morse Rev #2)** — Commits a second revision (`agentseal.arc-link.v1`) onto the same Morse entry containing the verified `arcTxHash` (`POST /api/seal/finalize` verifies the on-chain Arc calldata before linking).

Neither record stands in isolation: **Arc calldata commits to the Walrus payload, and Morse Revision #2 commits back to the Arc transaction.**

### Execution Modes & Network Switching

- **Testnet / Mainnet Switching:** Switch seamlessly between **Arc Testnet (`5042002`)** and **Arc Mainnet (`5042`)** in the navbar or workspace toolbar. Switching updates Arc RPC/explorer URLs and switches Morse/Walrus to the matching Sui/Walrus network.
- **Use Server-Side (Demo) (Default):** Zero-barrier path requiring no wallet extension or `.env` configuration. `POST /api/seal` executes all 4 steps server-side (using configured keys or deterministic offline demo fixtures).
- **Connected Wallet (`Connect Wallet`):** Supports standard EVM wallets (MetaMask, Rabby, and EIP-6963 wallets) with connect, disconnect, and wrong-network switch prompts. The server prepares the AI output and Walrus v1 entry (`/api/seal/prepare`), the browser wallet switches/adds Arc (`5042002` / `5042`) and signs the USDC + calldata transaction via `eth_sendTransaction`, and `/api/seal/finalize` confirms the Arc tx receipt and calldata on-chain before committing Morse Revision #2. Users can toggle freely between **Use Server-Side (Demo)** and **Wallet (USDC)** while connected.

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
| **Arc L1 (`5042` / `5042002`)** | `viem` native USDC settlement (`parseUnits(amount, 18)`), client `buildClientArcTxRequest`, on-chain `verifyClientArcReceipt`, and RPC `getTransaction` lookup | [src/lib/arc.ts](src/lib/arc.ts#L20-L339) |
| **Morse & Walrus (`@arcadiasystems/morse-sdk`)** | `createPublication`, `createCollection`, `addEntryFromBytes` (v1), `walrus.uploadBlob` + `publishDirect` (Rev #2), Aggregator HTTP read | [src/lib/morse.ts](src/lib/morse.ts#L160-L477) |
| **Canonical Hash & Calldata Codec** | Recursive `canonicalJson`, `computePayloadSha256`, `encodeCalldataHex`, `decodeCalldataHex` | [src/lib/crypto.ts](src/lib/crypto.ts#L11-L84) |
| **Split Seal Orchestration & Wallet Flow** | `prepareSealRun`, `finalizeSealRun`, EIP-1193 chain switch/add (`wallet_addEthereumChain`) & `eth_sendTransaction` | [seal-service.ts](src/lib/seal-service.ts#L65-L194) · [wallet-client.ts](src/lib/wallet-client.ts#L20-L114) |
| **Cross-Chain Verifier** | `verifySealReference` validating Arc calldata digest, Walrus blob parity, and tamper overrides | [src/lib/verify.ts](src/lib/verify.ts#L101-L277) |
| **Multi-Provider Agent + Demo Fallback** | Auto-detects `GEMINI_API_KEY` → `OPENAI_API_KEY` → `GROQ_API_KEY` with deterministic offline fixtures | [src/lib/agent.ts](src/lib/agent.ts#L281-L433) |
| **API & Landing / Studio UI** | `/api/seal`, `/api/seal/prepare`, `/api/seal/finalize`, `/api/verify`, landing shell, 4-step pipeline, Receipt Box, Break & Verify, and footer | [seal/route.ts](src/app/api/seal/route.ts#L12-L53) · [prepare/route.ts](src/app/api/seal/prepare/route.ts#L7-L30) · [finalize/route.ts](src/app/api/seal/finalize/route.ts#L9-L55) · [verify/route.ts](src/app/api/verify/route.ts#L17-L71) · [AgentSealLanding.tsx](src/components/AgentSealLanding.tsx#L78-L566) · [AgentSealWorkspace.tsx](src/components/AgentSealWorkspace.tsx#L112-L1069) · [Footer.tsx](src/components/Footer.tsx#L20-L82) |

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
1. Choose **Use Server-Side (Demo)** for zero-wallet testing, or **Connect Wallet** to pay the Arc USDC receipt (`0.0001 USDC` by default) from your own browser wallet.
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
| `ARC_NETWORK` | `testnet` | `testnet` (Chain ID `5042002`) or `mainnet` (Chain ID `5042`) |
| `ARC_RPC_URL` | Network default | Overrides `https://rpc.testnet.arc.io` or `https://rpc.mainnet.arc.io` |
| `ARC_EXPLORER_URL` | Network default | Overrides `https://explorer.testnet.arc.io` or `https://explorer.arc.io` |
| `ARC_CHAIN_ID` | Network default | Optional numeric chain ID override |
| `ARC_PRIVATE_KEY` | `—` | EVM hex key funded with native USDC for gas + receipt transfer |
| `ARC_RECIPIENT_ADDRESS` | Signer address | Recipient address for the Arc receipt transfer |
| `ARC_RECEIPT_USDC` | `0.0001` | Native USDC transfer value (18-decimal gas unit on Arc) |
| `MORSE_NETWORK` | `testnet` | `testnet` or `mainnet` for Sui + Walrus |
| `MORSE_PRIVATE_KEY` | `—` | Bech32 `suiprivkey1...` funded with SUI + WAL |
| `MORSE_PUBLICATION_ID` | Auto-created | Existing Morse publication object ID |
| `MORSE_PUBLISHER_CAP_ID` | Auto-discovered | Existing Morse `PublisherCap` object ID |
| `WALRUS_AGGREGATOR_URL` | Network default | Overrides Walrus testnet/mainnet aggregator endpoint |

> **Mainnet Note:** Public Morse entries (`addEntryFromBytes` + `publishDirect`) run on Walrus mainnet with SUI + WAL only and do not require commercial Seal key-server credentials. Network-scoped overrides (`ARC_TESTNET_*`, `ARC_MAINNET_*`, `MORSE_TESTNET_*`, `MORSE_MAINNET_*`, `WALRUS_TESTNET_*`, `WALRUS_MAINNET_*`) are also supported in [`.env.example`](.env.example) so live Testnet and Mainnet keys can coexist cleanly when switching in the UI.

---

## API Reference

### `POST /api/seal`

Executes the prompt, hashes the canonical payload, stores v1 on Morse/Walrus, settles the Arc USDC calldata tx, and appends Morse Revision #2.

```json
// Request
{
  "prompt": "Audit an ERC-4626 tokenized vault...",
  "presetId": "smart-contract-audit"
}
```

Returns `200 OK` with a `SealReceipt` containing `mode`, `arcNetwork`, `morseNetwork`, `sha256`, `morseEntryId`, `walrusBlobId`, `arcTxHash`, `calldataMemo`, `morseRevision2BlobId`, and `payload`.

### `POST /api/seal/prepare` & `POST /api/seal/finalize`

Split endpoints used when sealing via a connected browser wallet:

1. **`POST /api/seal/prepare`** accepts `{ prompt, presetId? }`, runs the AI prompt, hashes `agentseal.v1`, publishes v1 to Walrus via Morse, and returns `{ llmMode, morseMode, sha256, payload, morse, arcTxRequest }`.
2. The client submits `arcTxRequest` (`to`, `valueHex`, `data`) on Arc (`5042002` or `5042`) via `eth_sendTransaction`.
3. **`POST /api/seal/finalize`** accepts `{ llmMode, payload, morse, arcTxHash, warnings? }`, recomputes `sha256`, confirms on-chain via `verifyClientArcReceipt` that the Arc transaction succeeded with matching calldata, appends Morse Revision #2, and returns the completed `SealReceipt`.

### `POST /api/verify` & `GET /api/verify?query=<ref>`

Verifies an `arcTxHash`, `morseEntryId`, or `walrusBlobId` against Arc calldata and Walrus payload content. Accepts an optional `tamperedAnswer` string on `POST` to demonstrate live hash mismatch detection.

```json
// Request
{
  "query": "0x531627877ba35978cbfe00e33abb86933d00ae28c12fb7fa7cedf06652e56dcb"
}
```

Returns `200 OK` with `verified`, `status` (`"verified" | "tampered" | "not_found"`), `bidirectionalLock`, `onChainSha256`, `recomputedSha256`, `hashMatches`, and `blobMatches`.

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
│       ├── morse.ts                        # Morse SDK v1 upload + Rev #2 back-link
│       ├── presets.ts                      # 3 instant judge presets
│       ├── seal-service.ts                 # Shared prepare/finalize pipeline & Zod schemas
│       ├── types.ts                        # Shared protocol types
│       ├── verify.ts                       # Cryptographic verification engine
│       └── wallet-client.ts                # EIP-1193 Arc chain switcher & tx sender
└── tests/
    └── agentseal.test.ts                   # 6 unit & end-to-end verification tests
```

---

## Verification

```bash
npm run typecheck
npm test
npm run build
```
