import { AgentSealLanding } from "@/components/AgentSealLanding";
import { getSampleReceipt } from "@/lib/demo-store";
import { PROMPT_PRESETS } from "@/lib/presets";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const initialReceipt = getSampleReceipt();

  return (
    <AgentSealLanding
      presets={PROMPT_PRESETS}
      initialReceipt={initialReceipt}
    />
  );
}
