import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowLeft, CheckCircle, Loader2, LogOut, RefreshCw, Shield, ToggleLeft, XCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import WalletLoginDialog from "@/components/WalletLoginDialog";
import { fetchFeatureGates, toggleFeatureGate, getAdminInfo, clearStoredToken, getStoredToken, type FeatureGate } from "@/lib/featureGateApi";

const FeatureGates = () => {
  const queryClient = useQueryClient();
  const [adminWallet, setAdminWallet] = useState<string | null>(null);
  const [adminLabel, setAdminLabel] = useState("");
  const [features, setFeatures] = useState<FeatureGate[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadFeatures = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const gates = await fetchFeatureGates();
      setFeatures(gates);
    } catch (error) {
      setFeatures([]);
      setLoadError(error instanceof Error ? error.message : "Could not load feature settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  const verifyAdmin = useCallback(async () => {
    if (!getStoredToken()) return;
    const info = await getAdminInfo();
    if (!info || (info.role !== "admin" && info.role !== "founder")) {
      setAdminWallet(null);
      setAdminLabel("");
      setFeatures([]);
      return;
    }
    setAdminWallet(info.walletAddress);
    setAdminLabel(info.label);
    await loadFeatures();
  }, [loadFeatures]);

  useEffect(() => { void verifyAdmin(); }, [verifyAdmin]);

  const handleToggle = async (feature: FeatureGate) => {
    setSavingId(feature.id);
    try {
      await toggleFeatureGate(feature.id, !feature.status);
      await queryClient.invalidateQueries({ queryKey: ["enabled-feature-ids"] });
      await loadFeatures();
      toast.success(feature.status ? "Feature disabled for non-admins" : "Feature enabled for non-admins", {
        description: feature.name,
      });
    } catch (error) {
      toast.error("Could not update feature", {
        description: error instanceof Error ? error.message : "The server rejected the change.",
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleLogin = async (walletAddress: string, label: string | null) => {
    setAdminWallet(walletAddress);
    setAdminLabel(label ?? "");
    await verifyAdmin();
  };

  const handleLogout = () => {
    clearStoredToken();
    setAdminWallet(null);
    setAdminLabel("");
    setFeatures([]);
    toast("Admin session ended");
  };

  return (
    <div className="container mx-auto px-4 py-8">
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <Link to="/" className="mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary">
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-primary/10 p-2"><ToggleLeft className="h-6 w-6 text-primary" /></div>
            <div>
              <h1 className="text-2xl font-bold">Feature Access</h1>
              <p className="text-sm text-muted-foreground">Control which modules non-admins can discover and use.</p>
            </div>
          </div>

          {adminWallet ? (
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/10 px-3 py-1.5">
                <Shield className="h-3.5 w-3.5 text-primary" />
                <span className="text-xs font-medium text-primary">{adminLabel || `${adminWallet!.slice(0, 6)}…${adminWallet!.slice(-4)}`}</span>
              </div>
              <Button variant="ghost" size="sm" onClick={handleLogout} className="gap-1 text-xs text-muted-foreground">
                <LogOut className="h-3.5 w-3.5" /> Logout
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void loadFeatures()} disabled={loading} aria-label="Refresh feature settings">
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </div>
          ) : <WalletLoginDialog onLoginSuccess={(address, label) => { void handleLogin(address, label); }} />}
        </div>

        {!adminWallet ? (
          <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
            Sign in with an authorized admin wallet to view or change feature access settings.
          </div>
        ) : loadError ? (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive">{loadError}</div>
        ) : loading && features.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading access settings…</div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            {features.map((feature) => (
              <div key={feature.id} className="flex items-center gap-4 border-b border-border px-5 py-4 last:border-0">
                {feature.status ? <CheckCircle className="h-5 w-5 shrink-0 text-primary" /> : <XCircle className="h-5 w-5 shrink-0 text-muted-foreground" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{feature.name}</p>
                  <p className="text-xs text-muted-foreground">{feature.description}</p>
                </div>
                <span className="hidden text-xs text-muted-foreground sm:inline">{feature.status ? "Visible to non-admins" : "Hidden from non-admins"}</span>
                <Switch
                  checked={feature.status}
                  disabled={savingId !== null}
                  onCheckedChange={() => void handleToggle(feature)}
                  aria-label={`${feature.status ? "Hide" : "Show"} ${feature.name} for non-admins`}
                />
              </div>
            ))}
            {!features.length && <p className="p-5 text-sm text-muted-foreground">No configurable features are available.</p>}
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default FeatureGates;
