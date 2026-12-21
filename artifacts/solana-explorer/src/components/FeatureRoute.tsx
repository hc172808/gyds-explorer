import type { ReactNode } from "react";
import NotFound from "@/pages/NotFound";
import { useFeatureAvailability } from "@/lib/useFeatureAvailability";

export default function FeatureRoute({ featureId, children }: { featureId: string; children: ReactNode }) {
  const { isEnabled, isLoading } = useFeatureAvailability();
  if (isLoading) return <div className="min-h-[40vh]" aria-busy="true" />;
  if (!isEnabled(featureId)) return <NotFound />;
  return <>{children}</>;
}
