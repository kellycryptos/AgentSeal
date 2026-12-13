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

1. It saves the full answer on **Walrus** for a paid storage period.
2. It also sends a small **USDC** payment on **Arc** that includes a fingerprint of that answer.

Because both places point to each other, anyone can later check whether the answer is still exactly the same. If even one word has been changed, it shows up as tampered.

So it’s basically a way to prove that an AI output hasn’t been edited after it was created.

**Live App:** [agentsealpro.vercel.app](https://agentsealpro.vercel.app) · **Verified Mainnet Proof:** [Arc Mainnet Tx](https://explorer.arc.io/tx/0x92eedaff662dc8f9c92f93e42a06704f872816a64f86cd35ce6b15b95d156c9c) · [Walrus Mainnet Blob](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/Jz18w5K0CXakQglaYXWcncjzddKLylkamq21TukAPSg)

---

## Overview

AI outputs delivered by centralized APIs can be silently altered after generation. **AgentSeal** turns every agent execution into a tamper-evident, cross-chain artifact:

1. **Deterministic Payload & Digest** — Structures `{ prompt, answer, reasoning, metadata }` under `agentseal.v1`, recursively sorts keys (`canonicalJson`), and computes its `SHA-256` digest.
2. **Public Payload Storage (Morse / Walrus v1)** — Publishes the canonical payload to **Walrus** via `@arcadiasystems/morse-sdk`, yielding `morseEntryId` and `walrusBlobId`.
3. **On-Chain Settlement Proof (Arc USDC)** — Sends a native **USDC** transaction on **Arc** (`5042002` testnet / `5042` mainnet) with `AGENTSEAL|v2|<sha256>|<walrusBlobId>|<morseEntryId>|<signature>` embedded in transaction calldata — either via the server relayer / Demo Mode (`POST /api/seal`) or directly from a user's connected EIP-1193 browser wallet (`POST /api/seal/prepare` → `eth_sendTransaction`).
4. **Bi-Directional Back-Link (Morse Rev #2)** — Commits a second revision (`agentseal.arc-link.v1`) onto the same Morse entry containing the verified `arcTxHash` (`POST /api/seal/finalize` requires the signed ticket from `/prepare`, then checks the on-chain calldata, amount and recipient before linking).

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
AGENTSEAL|v2|<sha256>|<walrusBlobId>|<morseEntryId>|<signature>
```

`signature` is a `personal_sign` signature by the server's signing key over these lines:

```text
AgentSeal seal v2
<arcChainId>
<sha256>
<walrusBlobId>
<morseEntryId>
```

Unsigned `v1` calldata still verifies when a trusted wallet sent the transaction.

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

- **Authentic Payload** → `VERIFIED` (`hashMatches: true`, `blobMatches: true`, `signerVerified: true`).
- **Matching hash, unknown issuer or unreadable Walrus blob** → `NOT VERIFIED`.
- **Simulated demo run** → `VERIFIED · SIMULATED`. This exercises the tamper check and proves nothing about origin.
- **1-Char Mutation (`Simulate 1-Char Tamper`)** → Immediately flips to `TAMPERED`, displaying the diverging `Recomputed SHA-256` against the immutable `Arc Calldata SHA-256`.

---

## What a Seal Proves

A `VERIFIED` live seal shows that this AgentSeal server issued the payload, that it has not changed since, and that it was committed to Arc no later than that transaction's block.

It relies on the server operator. It does not prove that a particular AI model produced the answer, because model providers do not sign their responses. Storage also ends: Walrus blobs are deletable and last only for the paid epochs (`WALRUS_EPOCHS`).

### Spending protection

The demo is open to anyone, so server-funded seals are capped per visitor and per day. Past the cap, the demo keeps working as a clearly labelled simulation and wallet users are told before they pay. Connect a Vercel KV or Upstash store for the caps to hold across serverless instances, and keep only small balances in the server wallets.

---

## Sponsor Receipt Box

| Integration | Primitive / SDK Surface | Source Reference |
| --- | --- | --- |
| **Arc L1 (`5042` / `5042002`)** | `viem` native USDC settlement (`parseUnits(amount, 18)`), network config (`DEFAULT_NETWORK_CONFIGS`), client `buildClientArcTxRequest`, on-chain `verifyClientArcReceipt`, and RPC `getTransaction` lookup | [arc.ts](src/lib/arc.ts#L20-L405) · [networks.ts](src/lib/networks.ts#L1-L57) |
| **Morse & Walrus (`@arcadiasystems/morse-sdk`)** | `createPublication`, `createCollection`, `addEntryFromBytes` (v1), `walrus.uploadBlob` + `publishDirect` (Rev #2), Aggregator HTTP read (Testnet & Mainnet) | [morse.ts](src/lib/morse.ts#L22-L542) |
| **Canonical Hash & Calldata Codec** | Recursive `canonicalJson`, `computePayloadSha256`, `encodeCalldataHex`, `decodeCalldataHex` | [crypto.ts](src/lib/crypto.ts#L11-L84) |
| **Split Seal Orchestration & Wallet Flow** | `prepareSealRun`, `finalizeSealRun`, EIP-6963 discovery, `switchOrAddArcChain` (`wallet_addEthereumChain`) & `eth_sendTransaction` | [seal-service.ts](src/lib/seal-service.ts#L73-L208) · [wallet-client.ts](src/lib/wallet-client.ts#L46-L233) |
| **Cross-Chain Verifier** | `verifySealReference` validating Arc calldata digest, Walrus blob parity, and tamper overrides | [verify.ts](src/lib/verify.ts#L101-L326) |
| **Multi-Provider Agent + Demo Fallback** | Auto-detects `GEMINI_API_KEY` → `OPENAI_API_KEY` → `GROQ_API_KEY` with deterministic offline fixtures | [agent.ts](src/lib/agent.ts#L281-L433) |
| **API & Landing / Studio UI** | `/api/seal`, `/api/seal/prepare`, `/api/seal/finalize`, `/api/verify`, Testnet/Mainnet switcher, EIP-6963 wallet connect, Receipt Box, Break & Verify, and footer | [seal/route.ts](src/app/api/seal/route.ts#L12-L56) · [prepare/route.ts](src/app/api/seal/prepare/route.ts#L7-L32) · [finalize/route.ts](src/app/api/seal/finalize/route.ts#L9-L63) · [verify/route.ts](src/app/api/verify/route.ts#L18-L78) · [AgentSealLanding.tsx](src/components/AgentSealLanding.tsx#L92-L798) · [AgentSealWorkspace.tsx](src/components/AgentSealWorkspace.tsx#L120-L1320) · [Footer.tsx](src/components/Footer.tsx#L20-L82) |

### Verified Live Mainnet Receipt

Executed end-to-end across Groq LLM, Walrus Mainnet + Sui Mainnet (Morse), and Arc Mainnet (`5042`):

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
| `ARC_NETWORK` | `mainnet` | `mainnet` (Chain ID `5042`) or `testnet` (Chain ID `5042002`) |
| `ARC_RPC_URL` | Network default | Overrides `https://rpc.mainnet.arc.io` or `https://rpc.testnet.arc.io` |
| `ARC_EXPLORER_URL` | Network default | Overrides `https://explorer.arc.io` or `https://explorer.testnet.arc.io` |
| `ARC_CHAIN_ID` | Network default | Optional numeric chain ID override |
| `ARC_PRIVATE_KEY` | `—` | EVM hex key funded with native USDC for gas + receipt transfer (shared across Mainnet & Testnet unless overridden) |
| `ARC_RECIPIENT_ADDRESS` | Signer address | Recipient address for the Arc receipt transfer (shared unless overridden) |
| `ARC_RECEIPT_USDC` | `0.0001` | Native USDC transfer value (18-decimal gas unit on Arc) |
| `SEAL_SIGNING_KEY` | `ARC_PRIVATE_KEY` | Signs every seal |
| `SEAL_TRUSTED_SIGNERS` | `—` | Extra trusted addresses, such as old keys |
| `DEMO_LIVE_SEALS` | `on` | `off` makes the no-wallet demo always simulate |
| `LIVE_SEALS_PER_HOUR_PER_IP` | `5` | Server-funded seals per visitor |
| `LIVE_SEALS_PER_DAY` | `50` | Server-funded seals per day, `0` to stop them |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | `—` | Shared counter store for the caps |
| `WALRUS_EPOCHS` | `13` mainnet, `30` testnet | Paid storage period |
| `MORSE_NETWORK` | `mainnet` | `mainnet` or `testnet` for Sui + Walrus |
| `MORSE_PRIVATE_KEY` | `—` | Bech32 `suiprivkey1...` funded with SUI + WAL (shared across Mainnet & Testnet unless overridden) |
| `MORSE_PUBLICATION_ID` | Auto-created | Existing Morse publication object ID |
| `MORSE_PUBLISHER_CAP_ID` | Auto-discovered | Existing Morse `PublisherCap` object ID |
| `WALRUS_AGGREGATOR_URL` | Network default | Overrides Walrus testnet/mainnet aggregator endpoint |

> **Mainnet Note:** Public Morse entries (`addEntryFromBytes` + `publishDirect`) run on Walrus mainnet with SUI + WAL only and do not require commercial Seal key-server credentials. Generic `ARC_PRIVATE_KEY`, `ARC_RECIPIENT_ADDRESS`, `ARC_RECEIPT_USDC`, and `MORSE_PRIVATE_KEY` work on **both** Mainnet and Testnet automatically; network-scoped overrides (`ARC_TESTNET_*`, `ARC_MAINNET_*`, `MORSE_TESTNET_*`, `MORSE_MAINNET_*`, `WALRUS_TESTNET_*`, `WALRUS_MAINNET_*`) remain supported in [`.env.example`](.env.example) when you want separate keys, RPC URLs, or Sui object IDs per network.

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

1. **`POST /api/seal/prepare`** accepts `{ prompt, presetId?, network? }`, runs the AI prompt, hashes `agentseal.v1`, publishes v1 to Walrus via Morse on the selected network, and returns `{ llmMode, morseMode, sha256, payload, morse, arcTxRequest }`.
The response also includes `signature`, `issuedAt` and `ticket`, which expire after 30 minutes.
2. The client submits `arcTxRequest` (`to`, `valueHex`, `data`) on Arc (`5042002` or `5042`) via `eth_sendTransaction`.
3. **`POST /api/seal/finalize`** accepts `{ network, llmMode, payload, morse, signature, issuedAt, ticket, arcTxHash, warnings? }`, rejects anything `/prepare` did not issue, confirms on-chain via `verifyClientArcReceipt` that the Arc transaction succeeded with matching calldata, amount and recipient, appends Morse Revision #2, and returns the completed `SealReceipt`.

### `POST /api/verify` & `GET /api/verify?query=<ref>&network=testnet|mainnet`

Verifies an `arcTxHash`, `morseEntryId`, or `walrusBlobId` against Arc calldata and Walrus payload content. Accepts optional `network` (`"testnet" | "mainnet"`) and `tamperedAnswer` string on `POST` to demonstrate live hash mismatch detection.

```json
// Request
{
  "query": "0x531627877ba35978cbfe00e33abb86933d00ae28c12fb7fa7cedf06652e56dcb",
  "network": "mainnet"
}
```

Returns `200 OK` with `verified`, `status` (`"verified" | "tampered" | "unverified" | "not_found"`), `simulated`, `signerVerified`, `payloadSource`, `bidirectionalLock`, `onChainSha256`, `recomputedSha256`, `hashMatches`, and `blobMatches`.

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
│       ├── networks.ts                     # Default Arc + Walrus Testnet/Mainnet configs
│       ├── presets.ts                      # 3 instant judge presets
│       ├── seal-service.ts                 # Shared prepare/finalize pipeline & Zod schemas
│       ├── types.ts                        # Shared protocol types
│       ├── verify.ts                       # Cryptographic verification engine
│       └── wallet-client.ts                # EIP-6963/1193 Arc chain switcher & tx sender
└── tests/
    └── agentseal.test.ts                   # Unit & end-to-end verification tests
│   └── security.test.ts                    # Forgery, payment, replay & spending-limit tests
```

---

## Verification

```bash
npm run typecheck
npm test
npm run build
npm audit --omit=dev
```
