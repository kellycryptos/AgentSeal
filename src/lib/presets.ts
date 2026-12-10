export interface PromptPreset {
  id: string;
  label: string;
  prompt: string;
}

export const PROMPT_PRESETS: PromptPreset[] = [
  {
    id: "smart-contract-audit",
    label: "Smart Contract Risk Audit",
    prompt:
      "Audit an ERC-4626 tokenized vault that accepts USDC deposits, delegates yield to an external strategy adapter, and uses a 24-hour withdrawal queue. Identify the top 3 critical economic or reentrancy risks and concrete mitigations.",
  },
  {
    id: "market-thesis",
    label: "Market Thesis",
    prompt:
      "Evaluate the unit economics and settlement moat of USDC-native Layer 1 blockchains paired with verifiable decentralized blob storage for autonomous AI agent commerce over the next 18 months.",
  },
  {
    id: "protocol-summary",
    label: "Protocol Summary",
    prompt:
      "Summarize how cryptographic attestation combining deterministic payload hashing, Walrus blob permanence via Morse, and EVM calldata receipts eliminates silent AI output tampering.",
  },
];
