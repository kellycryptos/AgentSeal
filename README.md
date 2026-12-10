# AgentSeal

> **Verifiable AI execution with a two-way cryptographic lock between Walrus (via Morse) and USDC settlement receipts on Arc.**

## Sponsor Receipt Box

| Track / Integration | Specific SDK & Primitive Used | Source Location |
| --- | --- | --- |
| **Arc Testnet (`5042002`) & Mainnet (`5042`)** | `viem` native USDC receipt transaction with embedded calldata (`AGENTSEAL\|v1\|<sha256>\|<walrusBlobId>\|<morseEntryId>`) & RPC tx verification | [src/lib/arc.ts](src/lib/arc.ts#L20-L214) |
| **Morse / Walrus Two-Way Lock (`@arcadiasystems/morse-sdk`)** | `addEntryFromBytes` (v1 payload), `walrus.uploadBlob` + `publishDirect` (Revision #2 Arc tx back-link), & Walrus Aggregator fetch | [src/lib/morse.ts](src/lib/morse.ts#L168-L356) |
| **Cryptographic Binding & Break-Verify** | Canonical JSON `SHA-256` digest, calldata codec, and tamper-detecting verifier | [src/lib/crypto.ts](src/lib/crypto.ts#L11-L78), [src/lib/verify.ts](src/lib/verify.ts#L99-L220) |
| **Multi-Provider Agent + Zero-Env Fallback** | Auto-detects `GEMINI_API_KEY` → `OPENAI_API_KEY` → `GROQ_API_KEY`, falling back cleanly to deterministic offline fixtures | [src/lib/agent.ts](src/lib/agent.ts#L227-L348) |
| **API & Minimal Studio UI** | `POST /api/seal`, `POST \| GET /api/verify`, 4-step pipeline, Receipt Box, and Break & Verify tamper demo | [src/app/api/seal/route.ts](src/app/api/seal/route.ts#L25-L115), [src/app/api/verify/route.ts](src/app/api/verify/route.ts#L15-L62), [src/components/AgentSealWorkspace.tsx](src/components/AgentSealWorkspace.tsx#L49-L447) |

## 15-Second Quickstart (Zero `.env` Required)

AgentSeal boots out-of-the-box in **Demo Mode** with pre-populated data and deterministic simulated sealing when no `.env` keys are provided.

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`:
1. Click any preset (**Smart Contract Risk Audit**, **Market Thesis**, or **Protocol Summary**) or enter a prompt and click **Run & Seal**.
2. Inspect the 4-step pipeline, **Answer**, **Reasoning**, and **Receipt Box** (`Arc Tx`, `Walrus v1 Blob`, `Morse Entry`, `Morse Rev #2`, `SHA-256`, `Calldata`).
3. Click **Verify Seal** → see **`VERIFIED`**, then click **Simulate 1-Char Tamper** to watch it flip immediately to **`TAMPERED`**.

## Two-Way Cryptographic Lock

1. **Agent Run**: `runAgentPrompt` produces `{ answer, reasoning, metadata }` and computes canonical `SHA-256`.
2. **Morse / Walrus v1**: `storePayloadOnMorse` stores the full `agentseal.v1` payload on Walrus via Morse → `morseEntryId` + `walrusBlobId`.
3. **Arc USDC Seal**: `sendArcReceipt` settles a native USDC transaction on Arc embedding `AGENTSEAL|v1|<sha256>|<walrusBlobId>|<morseEntryId>` in transaction calldata → `arcTxHash`.
4. **Morse Rev #2 Link**: `appendArcLinkRevision` commits Revision #2 onto the same `morseEntryId` recording the `arcTxHash` back on Walrus/Sui.

## Mainnet & Testnet Configuration (Optional)

Copy `.env.example` to `.env.local`:

- **Testnet (default)**: `ARC_NETWORK=testnet` (Chain ID `5042002`, `https://rpc.testnet.arc.io`) + `MORSE_NETWORK=testnet`
- **Mainnet Bonus**: `ARC_NETWORK=mainnet` (Chain ID `5042`, `https://rpc.mainnet.arc.io`) + `MORSE_NETWORK=mainnet`
- Keys: `GEMINI_API_KEY` / `OPENAI_API_KEY` / `GROQ_API_KEY`, `ARC_PRIVATE_KEY`, and `MORSE_PRIVATE_KEY`

## 120-Second Demo Video Shot-by-Shot Script

- **0:00 – 0:15 (Hook)**: *"AI outputs can be silently edited after generation. AgentSeal turns every AI execution into a two-way cryptographic lock between Walrus and Arc."*
- **0:15 – 0:45 (Live Run & Seal)**: Click **Smart Contract Risk Audit** → show the 4-step pipeline completing (`Agent Run` → `Morse/Walrus v1` → `Arc USDC Seal` → `Morse Rev #2 Link`).
- **0:45 – 1:15 (Two-Way Proof)**: Open the **Receipt Box** → show `Arc Tx` calldata (`AGENTSEAL|v1|<sha256>|<walrusBlobId>|<morseEntryId>`) and `Morse Rev #2` pointing back to the Arc tx.
- **1:15 – 1:45 (Break & Verify)**: Click **Verify Seal** (`VERIFIED` green badge) → click **Simulate 1-Char Tamper** → watch the badge flip immediately to **`TAMPERED`** with mismatched SHA-256 hashes → click **Restore Authentic** (`VERIFIED`).
- **1:45 – 2:00 (Close)**: Highlight mainnet readiness (`ARC_NETWORK=mainnet`, `MORSE_NETWORK=mainnet`) and zero-config Demo Mode fallback.

## Verification

```bash
npm run typecheck
npm test
npm run build
```
