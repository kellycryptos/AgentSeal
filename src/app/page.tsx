import { AgentSealWorkspace } from "@/components/AgentSealWorkspace";
import { getSampleReceipt } from "@/lib/demo-store";
import { PROMPT_PRESETS } from "@/lib/presets";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const initialReceipt = getSampleReceipt();

  return (
    <AgentSealWorkspace
      presets={PROMPT_PRESETS}
      initialReceipt={initialReceipt}
    />
  );
}
