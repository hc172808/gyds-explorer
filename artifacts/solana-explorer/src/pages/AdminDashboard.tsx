import { useState, useEffect, useCallback, useRef } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft, Shield, UserPlus, Trash2, Wallet, Loader2,
  CheckCircle, XCircle, RefreshCw, Settings, Network,
  Server, Wifi, WifiOff, Copy, RotateCcw, Save, Activity,
  Coins, Plus, ExternalLink, ChevronDown, ChevronUp, Zap, AlertCircle,
  CalendarClock, Clock3, ArrowDownUp,
} from "lucide-react";
import { useTokenDeploy, fetchTokenBalances, estimateTokenDeploymentFee, getTokenDeploymentNetworkError, type DeployParams, type DeployResult } from "@/lib/useTokenDeploy";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { API_BASE_URL, getStoredToken } from "@/lib/featureGateApi";
import { getStoredSession, isPrivilegedSession } from "@/lib/session";
import WalletLoginDialog from "@/components/WalletLoginDialog";
import { useNetwork } from "@/contexts/NetworkContext";
import {
  createNetworkNode,
  deleteNetworkNode,
  fetchAdminNetworkNodes,
  fetchAdminNetworkNodeHealth,
  fetchCoinSettings,
  fetchNetworkNodes,
  fetchRuntimeNodeSettings,
  fetchWalletRpcSettings,
  pingNetworkNode,
  proxyRpcUrl,
  saveRuntimeNodeSettings,
  toggleNetworkNode,
  updateNetworkNode,
  updateCoinSetting,
  type AdminNodeHealth,
  type CoinSetting,
  type NetworkNode,
  type NetworkNodeType,
} from "@/lib/networkApi";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { fetchAutoUpdateSettings, saveAutoUpdateSettings, type AutoUpdateSettings } from "@/lib/systemSettingsApi";
import RpcStatusPanel from "@/components/RpcStatusPanel";
import ManualUpdatePanel from "@/components/ManualUpdatePanel";
import WalletRpcSettings from "@/components/WalletRpcSettings";
import AdditionalNetworkRpcSettings from "@/components/AdditionalNetworkRpcSettings";
import { BrowserProvider, Contract, JsonRpcProvider, formatUnits, isAddress, parseUnits } from "ethers";
import { GYDS_CHAIN_HEX, GYDS_CHAIN_ID } from "@/lib/useTokenDeploy";
import TGYD_TEST_TOKEN_SOURCE from "@/lib/TGYDTestToken.sol?raw";
import GYDS_TOKEN_SOURCE from "@/lib/GYDSToken.sol?raw";
import { getNativeCoinForNetwork } from "@/lib/coins";
import { getEthereumProviderForAccount, switchToGydsNetwork } from "@/lib/wallet";
import { localTokenStorageKey, NETWORK_CHAIN_IDS, TESTNET_ADMIN_WALLET } from "@/lib/networkConfig";
import Swap from "./Swap";
import MainnetDexSettings from "@/components/MainnetDexSettings";
import CoinGeckoMarketSettings from "@/components/CoinGeckoMarketSettings";
import GydCollateralDraftSettings from "@/components/GydCollateralDraftSettings";
import GydReserveMonitor from "@/components/GydReserveMonitor";
import { fetchMainnetDexConfig, saveMainnetDexConfig } from "@/lib/dexSettingsApi";

const API_BASE = API_BASE_URL;

type Tab = "wallets" | "node" | "nodes" | "coins" | "tokens" | "updates" | "dex" | "markets" | "gyd";
type RpcConnectionMode = "auto" | "server" | "remote";

const RPC_CONNECTION_MODE_KEY = "gyds_rpc_connection_mode";

function storedRpcConnectionMode(fallback: RpcConnectionMode = "auto"): RpcConnectionMode {
  try {
    const value = localStorage.getItem(RPC_CONNECTION_MODE_KEY);
    return value === "server" || value === "remote" || value === "auto" ? value : fallback;
  } catch {
    return fallback;
  }
}

interface AdminWallet {
  id: number;
  walletAddress: string;
  label: string | null;
  isActive: boolean;
  createdAt: string;
}

interface RpcStatus {
  ok: boolean;
  blockNumber?: number;
  latencyMs?: number;
  error?: string;
}

function authHeaders(): HeadersInit {
  const token = getStoredToken();
  return token
    ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
    : { "Content-Type": "application/json" };
}

async function pingRpc(url: string): Promise<RpcStatus> {
  return pingNetworkNode(url);
}

// ── Node Settings Tab ─────────────────────────────────────────────────────────
function NodeSettingsTab() {
  const { primaryRpc, secondaryRpc, bootnodeEnode, setBootnodeEnode, resetToDefaults } = useNetwork();

  const [rpc1,  setRpc1]  = useState(primaryRpc);
  const [rpc2,  setRpc2]  = useState(secondaryRpc);
  const [boot,  setBoot]  = useState(bootnodeEnode);
  const [connectionMode, setConnectionMode] = useState<RpcConnectionMode>(storedRpcConnectionMode);
  const [savedSettings, setSavedSettings] = useState({
    primaryRpc,
    boostnodeRpc: secondaryRpc,
    bootnodeEnode,
    connectionMode: storedRpcConnectionMode(),
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [status1, setStatus1] = useState<RpcStatus | null>(null);
  const [status2, setStatus2] = useState<RpcStatus | null>(null);
  const [pinging, setPinging] = useState(false);
  const [configuredNodes, setConfiguredNodes] = useState<NetworkNode[]>([]);

  const loadConfiguredNodes = useCallback(async () => {
    try {
      const [runtimeSettings, loaded] = await Promise.all([
        fetchRuntimeNodeSettings(),
        fetchAdminNetworkNodes(),
      ]);
      setConfiguredNodes(loaded);
      const primary = loaded.find((node) => node.name === "Explorer Primary RPC");
      const secondary = loaded.find((node) => node.name === "Explorer Boost Node" || node.name === "Explorer Secondary RPC");
      const bootnode = loaded.find((node) => node.name === "Explorer Bootnode");
      const next = {
        primaryRpc: primary?.rpcUrl || runtimeSettings.primaryRpc,
        boostnodeRpc: secondary?.rpcUrl || runtimeSettings.boostnodeRpc,
        bootnodeEnode: bootnode?.enode || runtimeSettings.bootnodeEnode,
        connectionMode: storedRpcConnectionMode(runtimeSettings.connectionMode),
      };
      setRpc1(next.primaryRpc);
      setRpc2(next.boostnodeRpc);
      setBoot(next.bootnodeEnode);
      setConnectionMode(next.connectionMode);
      setSavedSettings(next);
    } catch {
      // Keep proxy-only defaults if authenticated settings are unavailable.
    }
  }, []);

  useEffect(() => { loadConfiguredNodes(); }, [loadConfiguredNodes]);

  const envConnectionMode = connectionMode === "server" ? "local" : connectionMode;
  const localRpcForEnv = connectionMode === "server" ? rpc1 : "http://127.0.0.1:8545";
  const remoteRpcForEnv = connectionMode === "server" ? rpc2 : rpc1;
  const remoteFallbackForEnv = connectionMode === "server" ? "" : rpc2;
  const ENV_SNIPPET = `# ── GYDS Node / RPC Configuration ──────────────────
GYDS_RPC_MODE=${envConnectionMode}
GYDS_LOCAL_RPC_URL=${localRpcForEnv}
GYDS_REMOTE_RPC_URL=${remoteRpcForEnv}
GYDS_REMOTE_RPC_URL_2=${remoteFallbackForEnv}
VITE_RPC_URL=/api/rpc
VITE_RPC_URL_2=/api/rpc
VITE_BOOSTNODE_RPC_URL=/api/rpc${boot ? `

# ── Bootnode (add to static-nodes.json on your geth node)
BOOTNODE_ENODE=${boot}` : ""}`;
  const NODE_ENV_SNIPPET = configuredNodes.length
    ? `${ENV_SNIPPET}

# ── Server-side node catalog (managed in Admin → Nodes) ─────────
${configuredNodes.map((node) => [
  `GYDS_NODE_${node.id}_NAME=${node.name}`,
  `GYDS_NODE_${node.id}_TYPE=${node.type}`,
  `GYDS_NODE_${node.id}_RPC_URL=${node.rpcUrl}`,
  `GYDS_NODE_${node.id}_STATUS=${node.status}`,
  `GYDS_NODE_${node.id}_ACTIVE=${node.isActive}`,
  node.enode ? `GYDS_NODE_${node.id}_ENODE=${node.enode}` : "",
].filter(Boolean).join("\n")).join("\n\n")}`
    : ENV_SNIPPET;

  const STATIC_NODES = boot
    ? `[\n  "${boot}"\n]`
    : "[]";

  useEffect(() => {
    setDirty(
      rpc1 !== savedSettings.primaryRpc
      || rpc2 !== savedSettings.boostnodeRpc
      || boot !== savedSettings.bootnodeEnode
      || connectionMode !== savedSettings.connectionMode,
    );
  }, [rpc1, rpc2, boot, connectionMode, savedSettings]);

  const save = async () => {
    setSaving(true);
    try {
      await saveRuntimeNodeSettings({ primaryRpc: rpc1.trim(), boostnodeRpc: rpc2.trim(), bootnodeEnode: boot.trim() });
      setBootnodeEnode(boot.trim());
      try {
        localStorage.setItem(RPC_CONNECTION_MODE_KEY, connectionMode);
      } catch {
        /* ignore */
      }
      await loadConfiguredNodes();
      setDirty(false);
      toast.success("Node settings saved", { description: "RPC and bootnode settings are persisted; the selected connection mode is included in the .env snippet." });
    } catch (error) {
      toast.error("Could not save node settings", { description: error instanceof Error ? error.message : "Request failed" });
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    resetToDefaults();
    try {
      localStorage.removeItem(RPC_CONNECTION_MODE_KEY);
    } catch {
      /* ignore */
    }
    try {
      const defaults = await fetchRuntimeNodeSettings();
      setRpc1(defaults.primaryRpc);
      setRpc2(defaults.boostnodeRpc);
      setBoot(defaults.bootnodeEnode);
      setConnectionMode(defaults.connectionMode);
      toast("Loaded server environment defaults");
    } catch {
      toast.error("Could not load server defaults");
    }
  };

  const testConnections = useCallback(async () => {
    setPinging(true);
    setStatus1(null);
    setStatus2(null);
    const [s1, s2] = await Promise.all([
      pingRpc(rpc1.trim()),
      pingRpc(rpc2.trim()),
    ]);
    setStatus1(s1);
    setStatus2(s2);
    setPinging(false);
  }, [rpc1, rpc2]);

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => toast.success(`Copied ${label}`));
  };

  const RpcStatusBadge = ({ s }: { s: RpcStatus | null }) => {
    if (!s) return null;
    return s.ok ? (
      <span className="inline-flex items-center gap-1 text-xs text-primary">
        <Wifi className="w-3 h-3" /> {s.latencyMs}ms · block {s.blockNumber?.toLocaleString()}
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-xs text-destructive">
        <WifiOff className="w-3 h-3" /> {s.error}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      <RpcStatusPanel />
      <WalletRpcSettings />
      <AdditionalNetworkRpcSettings />

      {/* RPC Endpoints */}
      <div className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Network className="w-4 h-4 text-primary" /> RPC Endpoints
          </h2>
          <Button variant="outline" size="sm" onClick={testConnections} disabled={pinging} className="gap-1.5 text-xs h-7">
            {pinging ? <Loader2 className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3" />}
            Test connections
          </Button>
        </div>

        <div className="mb-4 rounded-lg border border-primary/20 bg-primary/5 p-3">
          <label className="mb-1.5 block text-xs font-medium">Connection target</label>
          <select
            value={connectionMode}
            onChange={(event) => setConnectionMode(event.target.value as RpcConnectionMode)}
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          >
            <option value="auto">Automatic — this server first, then remote fallbacks</option>
            <option value="server">This server — use the local node only</option>
            <option value="remote">Remote nodes — use the configured public RPCs</option>
          </select>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            The selected mode is included in the .env snippet below. Local mode is intended for a node installed on the same server as the API.
          </p>
          <p className="mt-2 text-[11px] text-muted-foreground">
            For a separately hosted web UI, build with <code>VITE_API_BASE_URL</code> set to this API server and allow the UI origin with <code>CORS_ALLOWED_ORIGINS</code> on the API server.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">
              {connectionMode === "server" ? "Server-local RPC URL" : "Primary / remote RPC URL"}
            </label>
            <Input
              aria-label="Primary RPC URL"
              value={rpc1}
              onChange={(e) => setRpc1(e.target.value)}
              placeholder={connectionMode === "server" ? "http://127.0.0.1:8545" : "https://your-mainnet-rpc.example"}
              className="font-mono text-xs"
            />
            {status1 && <div className="mt-1.5"><RpcStatusBadge s={status1} /></div>}
          </div>
          <div>
           <label className="text-xs text-muted-foreground mb-1.5 block">Remote fallback / boost RPC URL</label>
            <Input
              aria-label="Fallback RPC URL"
              value={rpc2}
              onChange={(e) => setRpc2(e.target.value)}
              placeholder="https://your-fallback-rpc.example"
              className="font-mono text-xs"
            />
            {status2 && <div className="mt-1.5"><RpcStatusBadge s={status2} /></div>}
          </div>
        </div>
      </div>

      {/* Bootnode / Peer Config */}
      <div className="bg-card border border-border rounded-xl p-5">
          <h2 className="text-sm font-semibold flex items-center gap-2 mb-1">
           <Server className="w-4 h-4 text-primary" /> Bootnode / Full Node Enode
        </h2>
        <p className="text-xs text-muted-foreground mb-3">
          The enode URL of your full node or bootnode. Paste this into your geth node's
          <code className="mx-1 px-1 py-0.5 rounded bg-secondary font-mono text-[11px]">static-nodes.json</code>
          to make your LITE / VALIDATOR node connect to it automatically.
        </p>
        <Input
          value={boot}
          onChange={(e) => setBoot(e.target.value)}
          placeholder="enode://PUBKEY@IP:30303"
          className="font-mono text-xs"
        />
        {boot && (
          <div className="mt-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs text-muted-foreground">static-nodes.json content</span>
              <button
                onClick={() => copy(STATIC_NODES, "static-nodes.json")}
                className="text-xs text-primary hover:underline flex items-center gap-1"
              >
                <Copy className="w-3 h-3" /> Copy
              </button>
            </div>
            <pre className="text-[11px] font-mono bg-secondary/60 border border-border rounded-lg px-3 py-2 overflow-x-auto text-muted-foreground">
              {STATIC_NODES}
            </pre>
            <p className="text-xs text-muted-foreground mt-2">
              On your server: paste this into{" "}
              <code className="px-1 py-0.5 rounded bg-secondary font-mono text-[11px]">/var/lib/gyds/geth/static-nodes.json</code>,
              then run <code className="px-1 py-0.5 rounded bg-secondary font-mono text-[11px]">gyds-restart</code>.
            </p>
          </div>
        )}
      </div>

      {/* Save / Reset */}
      <div className="flex items-center gap-2">
        <Button onClick={save} disabled={!dirty || saving} className="gap-2">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Save Settings
        </Button>
        <Button variant="ghost" size="sm" onClick={reset} className="gap-1.5 text-muted-foreground text-xs">
          <RotateCcw className="w-3 h-3" /> Reset to defaults
        </Button>
        {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>

      {/* .env Snippet */}
      <div className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-muted-foreground">.env / deploy config snippet</h2>
          <button
           onClick={() => copy(NODE_ENV_SNIPPET, ".env snippet")}
            className="text-xs text-primary hover:underline flex items-center gap-1"
          >
            <Copy className="w-3 h-3" /> Copy
          </button>
        </div>
        <p className="text-xs text-muted-foreground mb-2">
          Paste these into your server's <code className="font-mono">.env</code> file at{" "}
          <code className="font-mono text-[11px]">/var/www/gyds-explorer/.env</code>, then rebuild the frontend.
        </p>
        <pre className="text-[11px] font-mono bg-secondary/60 border border-border rounded-lg px-3 py-2.5 overflow-x-auto text-muted-foreground whitespace-pre">
          {NODE_ENV_SNIPPET}
        </pre>
        <div className="mt-3 p-3 rounded-lg bg-secondary/40 border border-border">
          <p className="text-xs text-muted-foreground font-semibold mb-1">After updating .env on the server:</p>
          <pre className="text-[11px] font-mono text-muted-foreground whitespace-pre">{`cd /var/www/gyds-explorer
npm run build
sudo systemctl reload nginx`}</pre>
        </div>
      </div>

    </div>
  );
}

// ── Network Nodes Tab ─────────────────────────────────────────────────────────
type NodeConnectionMode = "server" | "remote";

function isServerLocalRpc(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

function NodesTab() {
  const [nodes, setNodes] = useState<NetworkNode[]>([]);
  const [healthById, setHealthById] = useState<Record<number, AdminNodeHealth>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    name: "",
    type: "full" as NetworkNodeType,
    connectionMode: "" as NodeConnectionMode | "",
    rpcUrl: "",
    enode: "",
  });
  const nodesRequestInFlight = useRef(false);

  const loadNodes = useCallback(async (silent = false) => {
    if (nodesRequestInFlight.current) return;
    nodesRequestInFlight.current = true;
    if (!silent) setLoading(true);
    try {
      const [loadedNodes, liveHealth] = await Promise.all([
        fetchAdminNetworkNodes(),
        fetchAdminNetworkNodeHealth(),
      ]);
      setNodes(loadedNodes);
      setHealthById(Object.fromEntries(liveHealth.map((health) => [health.id, health])));
    } catch (error) {
      if (!silent) {
        toast.error("Could not load network nodes", { description: error instanceof Error ? error.message : "API unavailable" });
      }
    } finally {
      nodesRequestInFlight.current = false;
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNodes();
    const interval = window.setInterval(() => { void loadNodes(true); }, 5000);
    return () => window.clearInterval(interval);
  }, [loadNodes]);

  const saveNode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.connectionMode) {
      toast.error("Choose whether this node runs on the API server or a remote server");
      return;
    }
    if (!form.name.trim() || !form.rpcUrl.trim()) {
      toast.error("Name and RPC URL are required");
      return;
    }
    setSaving(true);
    try {
      const input = {
        name: form.name.trim(),
        type: form.type,
        rpcUrl: form.rpcUrl.trim(),
        enode: form.enode.trim() || null,
        isActive: editingId ? nodes.find((node) => node.id === editingId)?.isActive ?? true : true,
      };
      if (editingId) await updateNetworkNode(editingId, input);
      else await createNetworkNode({ ...input, status: "disconnected" });
      setEditingId(null);
      setForm({ name: "", type: "full", connectionMode: "", rpcUrl: "", enode: "" });
      toast.success(editingId ? "Network node updated" : "Network node added", {
        description: form.enode.trim()
          ? "The supplied enode URL was saved."
          : form.type === "boot"
            ? "The boot node enode URL was discovered."
            : "The RPC endpoint was saved; enode access is not needed for RPC queries.",
      });
      loadNodes();
    } catch (error) {
      toast.error("Could not add node", { description: error instanceof Error ? error.message : "Request failed" });
    } finally {
      setSaving(false);
    }
  };

  const beginEdit = (node: NetworkNode) => {
    setEditingId(node.id);
    setForm({
      name: node.name,
      type: node.type,
      connectionMode: isServerLocalRpc(node.rpcUrl) ? "server" : "remote",
      rpcUrl: node.rpcUrl,
      enode: node.enode || "",
    });
  };

  const toggle = async (node: NetworkNode) => {
    try {
      await toggleNetworkNode(node.id, !node.isActive);
      toast(node.isActive ? "Node disabled" : "Node enabled", {
        description: node.isActive ? undefined : "Live health will confirm the connection within 5 seconds.",
      });
      loadNodes();
    } catch (error) {
      toast.error("Could not change node connection", { description: error instanceof Error ? error.message : "Request failed" });
    }
  };

  const remove = async (node: NetworkNode) => {
    if (!confirm(`Remove ${node.name}?`)) return;
    try {
      await deleteNetworkNode(node.id);
      toast.success("Node removed");
      loadNodes();
    } catch (error) {
      toast.error("Could not remove node", { description: error instanceof Error ? error.message : "Request failed" });
    }
  };

  return (
    <div className="space-y-5">
      <form onSubmit={saveNode} className="rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex items-center gap-2">
          <Network className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">{editingId ? "Edit network node" : "Add network node"}</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Node name" />
          <select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as NetworkNodeType })} className="h-10 rounded-md border border-border bg-background px-3 text-sm">
            <option value="main">Main node</option>
            <option value="full">Full node</option>
            <option value="lite">Lite node</option>
            <option value="rpc">RPC node</option>
            <option value="boost">Boost node</option>
            <option value="validator">Validator node</option>
            <option value="boot">Boot node</option>
          </select>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">Where is this node running?</label>
            <select
              required
              value={form.connectionMode}
              onChange={(event) => {
                const connectionMode = event.target.value as NodeConnectionMode;
                const currentUrlIsLocal = isServerLocalRpc(form.rpcUrl);
                const rpcUrl = connectionMode === "server"
                  ? currentUrlIsLocal ? form.rpcUrl : "http://127.0.0.1:8545"
                  : currentUrlIsLocal ? "" : form.rpcUrl;
                setForm({ ...form, connectionMode, rpcUrl });
              }}
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
            >
              <option value="" disabled>Choose where the API server reaches this node</option>
              <option value="server">Same server as the API (localhost)</option>
              <option value="remote">Different server (remote RPC URL)</option>
            </select>
          </div>
          <div>
            <Input
              value={form.rpcUrl}
              onChange={(event) => setForm({ ...form, rpcUrl: event.target.value })}
              placeholder={!form.connectionMode ? "Choose node location first" : form.connectionMode === "server" ? "http://127.0.0.1:8545" : "https://rpc.example.com"}
              disabled={!form.connectionMode}
              className="font-mono text-xs"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              {form.connectionMode === "server"
                ? "Use localhost only when the node runs on the same machine as the API server."
                : form.connectionMode === "remote"
                  ? "Enter an HTTP(S) RPC URL reachable by the API server; the browser does not contact the node directly."
                  : "Choose where the API server should connect to this node."}
            </p>
          </div>
           <div>
             <Input value={form.enode} onChange={(event) => setForm({ ...form, enode: event.target.value })} placeholder={form.type === "boot" ? "Leave blank to auto-detect enode" : "Optional enode URL"} className="font-mono text-xs" />
             <p className="mt-1 text-[11px] text-muted-foreground">
               Enode is optional for RPC access. Boot nodes require one; other nodes can be added when <code className="rounded bg-secondary px-1">admin_nodeInfo</code> is disabled.
             </p>
           </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={saving || !form.connectionMode} className="gap-2">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {editingId ? "Save node" : "Add node"}</Button>
            {editingId && <Button type="button" variant="ghost" onClick={() => { setEditingId(null); setForm({ name: "", type: "full", connectionMode: "", rpcUrl: "", enode: "" }); }}>Cancel</Button>}
          </div>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border bg-secondary/30 px-5 py-3">
          <div><h2 className="text-sm font-semibold">Configured nodes</h2><p className="text-xs text-muted-foreground">The API checks active nodes every five seconds and retries disconnected nodes automatically.</p></div>
          <Button variant="ghost" size="sm" onClick={() => { void loadNodes(); }} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
        </div>
        {loading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div> : nodes.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-muted-foreground">No nodes configured yet.</p>
        ) : nodes.map((node) => {
            const health = healthById[node.id];
            const connected = health?.connected ?? node.status === "connected";
            const enode = health?.enode || node.enode;
            return (
              <div key={node.id} className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4 last:border-0">
                <span className={`h-2.5 w-2.5 rounded-full ${node.isActive && connected ? "bg-primary" : node.isActive ? "bg-destructive" : "bg-muted-foreground"}`} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-medium">{node.name}</p><span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] uppercase text-muted-foreground">{node.type}</span><span className={`rounded px-1.5 py-0.5 text-[11px] ${!node.isActive ? "bg-secondary text-muted-foreground" : connected ? "bg-primary/10 text-primary" : "bg-destructive/10 text-destructive"}`}>{!node.isActive ? "Disabled" : connected ? "Connected" : "Disconnected"}</span><span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">{health?.syncing === true ? `Syncing ${health.syncCurrentBlock?.toLocaleString() ?? "…"} / ${health.syncHighestBlock?.toLocaleString() ?? "…"}` : health?.syncing === false ? "Synced" : "Sync unknown"}</span></div>
                  <p className="break-all font-mono text-xs text-muted-foreground">RPC: {node.rpcUrl}</p>
                  <p className="break-all font-mono text-[11px] text-muted-foreground">IP / host: {health?.ip || "Not reported"} · peers: {health?.peerCount ?? "Unavailable"} · head: {health?.blockNumber?.toLocaleString() ?? "Unavailable"} · chain: {health?.chainId ?? "Unavailable"}</p>
                  {enode && <p className="break-all font-mono text-[11px] text-muted-foreground">Enode: {enode}</p>}
                  {health?.error && <p className="text-[11px] text-destructive">{health.error}</p>}
                  {health?.checkedAt && <p className="text-[10px] text-muted-foreground">Checked {new Date(health.checkedAt).toLocaleTimeString()}</p>}
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => beginEdit(node)} className="gap-1.5 text-xs"><Settings className="h-3.5 w-3.5" /> Edit</Button>
                  <Button variant="ghost" size="sm" onClick={() => toggle(node)} className="text-xs">{node.isActive ? "Disable" : "Enable"}</Button>
                  <Button variant="ghost" size="sm" onClick={() => remove(node)} className="text-destructive hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
}

// ── Coin Settings Tab ──────────────────────────────────────────────────────────
function CoinSettingsTab() {
  const [coins, setCoins] = useState<CoinSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const loadCoins = useCallback(async () => {
    setLoading(true);
    try {
      setCoins(await fetchCoinSettings());
    } catch (error) {
      toast.error("Could not load coin settings", { description: error instanceof Error ? error.message : "API unavailable" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadCoins(); }, [loadCoins]);

  const updateField = (symbol: string, field: keyof CoinSetting, value: string | number | null) => {
    setCoins((current) => current.map((coin) => coin.symbol === symbol ? { ...coin, [field]: value } : coin));
  };

  const save = async (coin: CoinSetting) => {
    setSaving(coin.symbol);
    try {
      await updateCoinSetting(coin.symbol, {
        name: coin.name.trim(),
        decimals: Number(coin.decimals),
        contractAddress: coin.contractAddress?.trim() || null,
        logoUrl: coin.logoUrl?.trim() || null,
        description: coin.description.trim(),
      });
      toast.success(`${coin.symbol} settings saved`);
    } catch (error) {
      toast.error("Could not save coin settings", { description: error instanceof Error ? error.message : "Request failed" });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold">Coin information</h2><p className="text-xs text-muted-foreground">These public values power the About Coins page and wallet labels.</p></div><Button variant="ghost" size="sm" onClick={loadCoins} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button></div>
      {loading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div> : coins.length === 0 ? <p className="rounded-xl border border-border bg-card px-5 py-12 text-center text-sm text-muted-foreground">No coin settings found.</p> : coins.map((coin) => (
        <div key={coin.symbol} className="rounded-xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center gap-3"><Coins className="h-5 w-5 text-primary" /><div><h3 className="font-semibold">{coin.symbol}</h3><p className="text-xs text-muted-foreground">Public coin metadata</p></div></div>
          <div className="grid gap-4 md:grid-cols-2">
            <div><label className="mb-1.5 block text-xs text-muted-foreground">Name</label><Input value={coin.name} onChange={(event) => updateField(coin.symbol, "name", event.target.value)} /></div>
            <div><label className="mb-1.5 block text-xs text-muted-foreground">Symbol</label><Input value={coin.symbol} disabled className="font-mono" /></div>
            <div><label className="mb-1.5 block text-xs text-muted-foreground">Decimals</label><Input type="number" min={0} max={36} value={coin.decimals} onChange={(event) => updateField(coin.symbol, "decimals", Number(event.target.value))} /></div>
            <div><label className="mb-1.5 block text-xs text-muted-foreground">ERC-20 contract address</label><Input value={coin.contractAddress || ""} onChange={(event) => updateField(coin.symbol, "contractAddress", event.target.value)} placeholder="0x… (leave empty for native coin)" className="font-mono text-xs" /></div>
            <div><label className="mb-1.5 block text-xs text-muted-foreground">Logo URL</label><Input value={coin.logoUrl || ""} onChange={(event) => updateField(coin.symbol, "logoUrl", event.target.value)} placeholder="/assets/gyds-logo.png" className="font-mono text-xs" /></div>
            <div className="md:col-span-2"><label className="mb-1.5 block text-xs text-muted-foreground">About text</label><Textarea value={coin.description} onChange={(event) => updateField(coin.symbol, "description", event.target.value)} rows={4} placeholder="Describe this coin for the public About Coins page." /></div>
          </div>
          <div className="mt-4 flex justify-end"><Button onClick={() => save(coin)} disabled={saving === coin.symbol} className="gap-2">{saving === coin.symbol ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save {coin.symbol}</Button></div>
        </div>
      ))}
    </div>
  );
}

// ── Admin Wallets Tab ─────────────────────────────────────────────────────────
function AdminWalletsTab() {
  const [wallets, setWallets] = useState<AdminWallet[]>([]);
  const [loading, setLoading] = useState(true);
  const [newAddress, setNewAddress] = useState("");
  const [newLabel, setNewLabel]     = useState("");
  const [adding, setAdding]         = useState(false);

  const fetchWallets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/admin/wallets`, { headers: authHeaders() });
      if (!res.ok) {
        if (res.status === 401) { toast.error("Session expired — please login again."); return; }
        throw new Error("Failed to fetch wallets");
      }
      setWallets(await res.json());
    } catch (e: unknown) {
      toast.error("Error", { description: e instanceof Error ? e.message : "Failed to load wallets" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchWallets(); }, [fetchWallets]);

  const addWallet = async () => {
    if (!newAddress || !/^0x[a-fA-F0-9]{40}$/.test(newAddress)) {
      toast.error("Invalid address", { description: "Enter a valid 0x... address." });
      return;
    }
    setAdding(true);
    try {
      const res = await fetch(`${API_BASE}/admin/wallets`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ walletAddress: newAddress, label: newLabel || null }),
      });
      if (!res.ok) { const e = await res.json(); throw new Error(e.error || "Failed to add wallet"); }
      toast.success("Wallet added", { description: `${newAddress.slice(0, 10)}...` });
      setNewAddress(""); setNewLabel("");
      fetchWallets();
    } catch (e: unknown) {
      toast.error("Error", { description: e instanceof Error ? e.message : "Failed to add" });
    } finally {
      setAdding(false);
    }
  };

  const removeWallet = async (id: number, address: string) => {
    if (!confirm(`Remove admin wallet ${address.slice(0, 10)}...?`)) return;
    try {
      const res = await fetch(`${API_BASE}/admin/wallets/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!res.ok) { const e = await res.json(); throw new Error(e.error || "Failed to remove"); }
      toast.success("Wallet removed");
      fetchWallets();
    } catch (e: unknown) {
      toast.error("Error", { description: e instanceof Error ? e.message : "Failed to remove" });
    }
  };

  const toggleWallet = async (id: number, currentActive: boolean) => {
    try {
      const res = await fetch(`${API_BASE}/admin/wallets/${id}/toggle`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ isActive: !currentActive }),
      });
      if (!res.ok) throw new Error("Failed to toggle");
      fetchWallets();
      toast(currentActive ? "Wallet deactivated" : "Wallet activated");
    } catch { toast.error("Failed to update wallet status"); }
  };

  return (
    <div className="space-y-5">
      {/* Add New Wallet */}
      <div className="bg-card border border-border rounded-xl p-5">
        <h2 className="text-sm font-semibold mb-3 flex items-center gap-2">
          <UserPlus className="w-4 h-4" /> Add Admin Wallet
        </h2>
        <div className="flex flex-col sm:flex-row gap-3">
          <Input
            placeholder="0x... wallet address"
            value={newAddress}
            onChange={(e) => setNewAddress(e.target.value)}
            className="font-mono text-xs flex-1"
          />
          <Input
            placeholder="Label (optional)"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            className="text-xs sm:w-40"
          />
          <Button onClick={addWallet} disabled={adding} className="gap-2">
            {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            Add
          </Button>
        </div>
      </div>

      {/* Wallets List */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-border bg-secondary/30 flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Wallet className="w-4 h-4" /> Authorized Admin Wallets
            <span className="text-muted-foreground font-normal">({wallets.length})</span>
          </h2>
          <Button variant="ghost" size="sm" onClick={fetchWallets} disabled={loading}>
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : wallets.length === 0 ? (
          <div className="px-5 py-12 text-center text-muted-foreground text-sm">
            No admin wallets configured. Add one above.
          </div>
        ) : (
          wallets.map((w) => (
            <div key={w.id} className="flex items-center gap-3 px-5 py-4 border-b border-border last:border-0 hover:bg-secondary/30 transition-colors">
              {w.isActive
                ? <CheckCircle className="w-4 h-4 text-primary shrink-0" />
                : <XCircle    className="w-4 h-4 text-muted-foreground shrink-0" />}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-mono break-all">{w.walletAddress}</p>
                <div className="flex items-center gap-2 mt-0.5">
                  {w.label && <span className="text-xs text-muted-foreground">{w.label}</span>}
                  <span className="text-xs text-muted-foreground">Added {new Date(w.createdAt).toLocaleDateString()}</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button variant="ghost" size="sm" onClick={() => toggleWallet(w.id, w.isActive)} className="text-xs">
                  {w.isActive ? "Deactivate" : "Activate"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => removeWallet(w.id, w.walletAddress)} className="text-destructive hover:text-destructive">
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ── Tokens Tab ────────────────────────────────────────────────────────────────


interface DeployedToken {
  address: string;
  name: string;
  symbol: string;
  supply: string;
  decimals: number;
  deployedAt: string;
  transactionHash?: string;
  deployerAddress?: string;
  deploymentBlock?: number | null;
  sourceVerificationStatus?: "unverified";
  description?: string;
  category?: string;
  logoUrl?: string | null;
}

type TokenMetadata = { description: string; category: string; logoUrl: string | null };

const TOKEN_CATEGORIES = ["Currency", "Community", "DeFi", "Gaming", "Infrastructure", "Other"] as const;

const GYD_ADMIN_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function owner() view returns (address)",
  "function mintable() view returns (bool)",
  "function supportsRawMint() view returns (bool)",
  "function mintRaw(address to, uint256 rawAmount)",
  "function mint(address to, uint256 amount)",
];

interface GydContractInfo {
  symbol: string;
  decimals: number;
  totalSupply: bigint;
  owner: string;
  mintable: boolean;
  supportsRawMint: boolean;
}

function GydMintPanel({ rpcUrl }: { rpcUrl: string }) {
  const { network, networkType } = useNetwork();
  const [contractAddress, setContractAddress] = useState("");
  const [contractInfo, setContractInfo] = useState<GydContractInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [minting, setMinting] = useState(false);
  const [txHash, setTxHash] = useState("");
  const session = getStoredSession();
  const isAuthorizedSession = Boolean(session && isPrivilegedSession(session));
  const isOwnerSession = Boolean(
    isAuthorizedSession &&
    contractInfo &&
    session?.walletAddress.toLowerCase() === contractInfo.owner.toLowerCase(),
  );

  const loadContract = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      if (networkType !== "mainnet" || network.chainId !== NETWORK_CHAIN_IDS.mainnet) {
        setContractInfo(null);
        setLoadError("GYD minting is available only on GYDS Mainnet.");
        return;
      }
      const settings = await fetchCoinSettings();
      const setting = settings.find((coin) => coin.symbol.toUpperCase() === "GYD");
      const address = setting?.contractAddress?.trim() || "";
      setContractAddress(address);
      if (!address) {
        setContractInfo(null);
        return;
      }
      if (!isAddress(address)) throw new Error("The GYD contract address in Admin → Coins is invalid.");

      const contract = new Contract(address, GYD_ADMIN_ABI, new JsonRpcProvider(rpcUrl, undefined, { batchMaxCount: 1 }));
      const [symbol, decimals, totalSupply, owner, mintable] = await Promise.all([
        contract.symbol(),
        contract.decimals(),
        contract.totalSupply(),
        contract.owner(),
        contract.mintable(),
      ]);
      let supportsRawMint = false;
      try {
        supportsRawMint = Boolean(await contract.supportsRawMint());
      } catch {
        // Older deployments do not expose the raw-unit mint capability marker.
      }
      if (String(symbol).toUpperCase() !== "GYD" || Number(decimals) !== 6) {
        throw new Error("The configured GYD contract must report symbol GYD and use 6 decimals.");
      }
      setContractInfo({
        symbol: String(symbol),
        decimals: Number(decimals),
        totalSupply: BigInt(totalSupply),
        owner: String(owner),
        mintable: Boolean(mintable),
        supportsRawMint,
      });
    } catch (error) {
      setContractInfo(null);
      setLoadError(error instanceof Error ? error.message : "Could not read the GYD contract.");
    } finally {
      setLoading(false);
    }
  }, [network.chainId, networkType, rpcUrl]);

  useEffect(() => { void loadContract(); }, [loadContract]);

  const handleMint = async () => {
    if (networkType !== "mainnet" || network.chainId !== NETWORK_CHAIN_IDS.mainnet) {
      toast.error("GYD minting is available only on GYDS Mainnet.");
      return;
    }
    const currentSession = getStoredSession();
    if (!currentSession || !isPrivilegedSession(currentSession)) {
      toast.error("Sign in with an authorized admin wallet before minting.");
      return;
    }
    if (!contractAddress || !contractInfo) {
      toast.error("Deploy and register the GYD contract before minting.");
      return;
    }
    if (currentSession.walletAddress.toLowerCase() !== contractInfo.owner.toLowerCase()) {
      toast.error("This admin wallet is not the on-chain GYD owner.");
      return;
    }
    if (!contractInfo.mintable) {
      toast.error("This GYD contract was deployed with minting disabled.");
      return;
    }
    if (!isAddress(recipient) || recipient.toLowerCase() === "0x0000000000000000000000000000000000000000") {
      toast.error("Enter a valid, non-zero recipient wallet address.");
      return;
    }
    if (!amount.trim()) {
      toast.error("Enter the amount of GYD to mint.");
      return;
    }

    let rawAmount: bigint;
    try {
      rawAmount = parseUnits(amount.trim(), contractInfo.decimals);
    } catch {
      toast.error(`Enter a valid amount with no more than ${contractInfo.decimals} decimal places.`);
      return;
    }
    if (rawAmount <= 0n) {
      toast.error("Mint amount must be greater than zero.");
      return;
    }
    if (!contractInfo.supportsRawMint && !/^\d+$/.test(amount.trim())) {
      toast.error("This older GYD contract only supports minting whole tokens.");
      return;
    }

    const amountLabel = `${amount.trim()} GYD`;
    if (!window.confirm(`Mint ${amountLabel} to ${recipient}? This action changes the token supply. It does not verify reserves or maintain the GYD peg.`)) {
      return;
    }

    const ethereum = await getEthereumProviderForAccount(currentSession.walletAddress);
    if (!ethereum) {
      toast.error("Unlock the authorized admin wallet used for this session before minting.");
      return;
    }

    setMinting(true);
    setTxHash("");
    try {
      let browserProvider = new BrowserProvider(ethereum);
      await browserProvider.send("eth_requestAccounts", []);
      let signer = await browserProvider.getSigner();
      let signerAddress = await signer.getAddress();
      if (signerAddress.toLowerCase() !== currentSession.walletAddress.toLowerCase()) {
        throw new Error("Connect the same wallet used for this admin session.");
      }

      const network = await browserProvider.getNetwork();
      if (network.chainId !== GYDS_CHAIN_ID) {
        await switchToGydsNetwork(ethereum, (await fetchWalletRpcSettings("mainnet")).rpcUrls);
        browserProvider = new BrowserProvider(ethereum);
        signer = await browserProvider.getSigner();
        signerAddress = await signer.getAddress();
      }
      if (signerAddress.toLowerCase() !== currentSession.walletAddress.toLowerCase()) {
        throw new Error("The connected wallet changed. Reconnect the authenticated admin wallet.");
      }
      if ((await browserProvider.getNetwork()).chainId !== GYDS_CHAIN_ID) {
        throw new Error("Switch your wallet to GYDS Network (chain ID 198282).");
      }

      const contract = new Contract(contractAddress, GYD_ADMIN_ABI, signer);
      const [owner, mintable, symbol, decimals] = await Promise.all([
        contract.owner(),
        contract.mintable(),
        contract.symbol(),
        contract.decimals(),
      ]);
      if (String(owner).toLowerCase() !== currentSession.walletAddress.toLowerCase()) {
        throw new Error("The on-chain GYD owner does not match this admin wallet.");
      }
      if (!Boolean(mintable) || String(symbol).toUpperCase() !== "GYD" || Number(decimals) !== 6) {
        throw new Error("The registered contract is no longer a mintable six-decimal GYD token.");
      }

      const tx = contractInfo.supportsRawMint
        ? await contract.mintRaw(recipient, rawAmount)
        : await contract.mint(recipient, BigInt(amount.trim()));
      setTxHash(tx.hash);
      await tx.wait();
      toast.success("GYD mint confirmed", { description: `${amountLabel} sent to ${recipient}` });
      setAmount("");
      await loadContract();
    } catch (error: any) {
      toast.error("GYD mint failed", {
        description: error?.shortMessage || error?.reason || error?.message || "Transaction was not completed.",
      });
    } finally {
      setMinting(false);
    }
  };

  return (
    <section className="rounded-xl border border-amber-500/30 bg-card overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-amber-500/20 bg-amber-500/5">
        <Shield className="w-4 h-4 text-amber-500" />
        <h2 className="font-semibold text-sm">Admin-approved GYD minting</h2>
        <span className="ml-auto text-xs text-muted-foreground">Owner wallet required</span>
      </div>
      <div className="p-5 space-y-4">
        <p className="text-sm text-muted-foreground">
          GYD uses 6 decimals. Minting creates new tokens and does not verify collateral, reserves, swaps, or the stablecoin peg.
        </p>
        {loading ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading GYD contract…</p>
        ) : loadError ? (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{loadError}</div>
        ) : !contractAddress ? (
          <div className="rounded-lg border border-border bg-secondary/20 p-3 text-sm text-muted-foreground">
            No GYD contract is registered yet. Use the GYD preset above to deploy a mintable six-decimal contract, then it will appear here.
          </div>
        ) : contractInfo ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2 rounded-lg border border-border bg-secondary/20 p-3 text-xs">
              <p><span className="text-muted-foreground">Contract:</span> <code className="break-all">{contractAddress}</code></p>
              <p><span className="text-muted-foreground">Owner:</span> <code className="break-all">{contractInfo.owner}</code></p>
              <p><span className="text-muted-foreground">Total supply:</span> {formatUnits(contractInfo.totalSupply, contractInfo.decimals)} GYD</p>
              <p><span className="text-muted-foreground">Minting:</span> {contractInfo.mintable ? "Enabled" : "Disabled"}</p>
            </div>
            {!isAuthorizedSession ? (
              <p className="text-sm text-destructive">An authorized admin session is required.</p>
            ) : !isOwnerSession ? (
              <p className="text-sm text-amber-600">The signed-in admin wallet is not the on-chain owner of this GYD contract.</p>
            ) : !contractInfo.mintable ? (
              <p className="text-sm text-destructive">Minting is disabled in this contract and cannot be enabled from this screen.</p>
            ) : (
              <div className="space-y-3">
                {!contractInfo.supportsRawMint && (
                  <p className="text-xs text-amber-600">Legacy contract detected: only whole-token mint amounts are supported.</p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Recipient wallet</label>
                    <Input value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder="0x…" className="font-mono" />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Amount in GYD</label>
                    <Input type="number" min="0" step={contractInfo.supportsRawMint ? "0.000001" : "1"} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder={contractInfo.supportsRawMint ? "e.g. 125.50" : "Whole tokens only"} />
                  </div>
                </div>
                <Button onClick={handleMint} disabled={minting || !isOwnerSession} className="gap-2">
                  {minting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Coins className="w-4 h-4" />}
                  {minting ? "Minting…" : "Mint GYD"}
                </Button>
                <Button variant="outline" size="sm" disabled={loading || minting} onClick={() => void loadContract()} className="ml-2 gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh supply
                </Button>
                {txHash && <p className="text-xs text-muted-foreground break-all">Transaction: {txHash}</p>}
              </div>
            )}
          </>
        ) : null}
      </div>
    </section>
  );
}

function TokensTab() {
  const { network, networkType } = useNetwork();
  const rpcUrl = networkType === "custom"
    ? network.rpcEndpoints[0] || ""
    : proxyRpcUrl(undefined, networkType);

  // Form state
  const [tokenName,     setTokenName]     = useState("My GYDS Token");
  const [tokenSymbol,   setTokenSymbol]   = useState("MGT");
  const [tokenDecimals, setTokenDecimals] = useState("6");
  const [tokenSupply,   setTokenSupply]   = useState("1000000");
  const [tokenMaxSupply, setTokenMaxSupply] = useState("1000000");
  const [tokenDescription, setTokenDescription] = useState("A custom token issued on GYDSChain.");
  const [tokenCategory, setTokenCategory] = useState<(typeof TOKEN_CATEGORIES)[number]>("Community");
  const [tokenLogoUrl, setTokenLogoUrl] = useState("");
  const [mintable,      setMintable]      = useState(false);
  const [pendingTokenMetadata, setPendingTokenMetadata] = useState<TokenMetadata | null>(null);
  const [pendingDeployment, setPendingDeployment] = useState<DeployParams | null>(null);
  const [deploymentEstimate, setDeploymentEstimate] = useState<{ gasLimit: string; estimatedNativeFee: string } | null>(null);
  const [pendingNetwork, setPendingNetwork] = useState<{ networkType: string; chainId: number | null; name: string } | null>(null);
  const [estimatingDeployment, setEstimatingDeployment] = useState(false);
  const [confirmingDeployment, setConfirmingDeployment] = useState(false);
  const [showCode,      setShowCode]      = useState(false);
  const [showManual,    setShowManual]    = useState(false);
  const applyTgydPreset = () => {
    setTokenName("TGYD");
    setTokenSymbol("TGYD");
    setTokenDecimals("6");
    setTokenSupply("5000");
    setTokenMaxSupply("1000000");
    setMintable(true);
    toast.success("TGYD Testnet preset applied: 5,000 initial supply, 1,000,000 cap");
  };

  // Deploy hook
  const { deploy, reset: resetDeploy, status: deployStatus, txHash, contractAddress, error: deployError } = useTokenDeploy(
    rpcUrl,
    network.chainId,
    network.name,
    networkType,
  );

  // Deployed tokens registry (localStorage)
  const tokenStorageKey = localTokenStorageKey();
  const [deployedTokens, setDeployedTokens] = useState<DeployedToken[]>(() => {
    try { return JSON.parse(localStorage.getItem(tokenStorageKey) || "[]"); }
    catch { return []; }
  });
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(tokenStorageKey) || "[]");
      setDeployedTokens(Array.isArray(saved) ? saved : []);
    } catch {
      setDeployedTokens([]);
    }
  }, [tokenStorageKey]);
  const [newTokenAddr,  setNewTokenAddr]  = useState("");
  const [newTokenLabel, setNewTokenLabel] = useState("");

  const solidityCode = tokenSymbol.trim().toUpperCase() === "TGYD"
    ? TGYD_TEST_TOKEN_SOURCE
    : GYDS_TOKEN_SOURCE;

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => toast.success(`${label} copied!`));
  };

  const saveTokenToRegistry = (result: DeployResult, metadata: TokenMetadata) => {
    const entry: DeployedToken = {
      address:    result.contractAddress,
      name:       result.name,
      symbol:     result.symbol,
      supply:     result.supply,
      decimals:   result.decimals,
      deployedAt: result.deployedAt,
      transactionHash: result.txHash,
      deployerAddress: result.deployer,
      deploymentBlock: result.deploymentBlock,
      sourceVerificationStatus: "unverified",
      description: metadata.description,
      category: metadata.category,
      logoUrl: metadata.logoUrl,
    };
    const updated = [entry, ...deployedTokens.filter((t) => t.address !== result.contractAddress)];
    setDeployedTokens(updated);
    localStorage.setItem(tokenStorageKey, JSON.stringify(updated));
  };

  const publishTokenSettings = async (result: DeployResult, metadata: TokenMetadata) => {
    try {
      await updateCoinSetting(result.symbol, {
        name: result.name,
        decimals: result.decimals,
        contractAddress: result.contractAddress,
        logoUrl: metadata.logoUrl,
        description: metadata.description,
      });
      toast.success(`${result.symbol} was added to the shared token catalog`);
    } catch (error) {
      toast.error("Token deployed, but shared catalog update failed", {
        description: error instanceof Error ? error.message : "Save the contract in Admin → Coins.",
      });
    }

    if (networkType === "mainnet" && network.chainId === 198282) {
      try {
        const config = await fetchMainnetDexConfig();
        const exists = config.tokens.some((token) => token.address.toLowerCase() === result.contractAddress.toLowerCase());
        if (!exists) {
          if (config.tokens.length >= 50) throw new Error("The Mainnet DEX token list is full. Remove an unused entry in Admin → Mainnet DEX first.");
          await saveMainnetDexConfig({
            ...config,
            tokens: [...config.tokens, { address: result.contractAddress, symbol: result.symbol, decimals: result.decimals }],
          });
        }
        toast.info("Added to Mainnet DEX price tracking. Quotes begin after the router is enabled and this token has liquidity.");
      } catch (error) {
        toast.error("Token deployed, but DEX price tracking could not be configured", {
          description: error instanceof Error ? error.message : "Add this contract in Admin → Mainnet DEX.",
        });
      }
    }
  };

  const handleDeploy = async () => {
    if (!tokenName.trim() || !tokenSymbol.trim()) {
      toast.error("Token name and symbol are required.");
      return;
    }
    if (tokenName.trim().length > 64 || tokenSymbol.trim().length > 10) {
      toast.error("Token name must be at most 64 characters and symbol at most 10 characters.");
      return;
    }
    const description = tokenDescription.trim();
    if (!description || description.length > 1000) {
      toast.error("Add a token description of 1–1,000 characters.");
      return;
    }
    let logoUrl: string | null = null;
    if (tokenLogoUrl.trim()) {
      try {
        const parsedLogoUrl = new URL(tokenLogoUrl.trim());
        if (parsedLogoUrl.protocol !== "https:" || tokenLogoUrl.trim().length > 2048) throw new Error();
        logoUrl = parsedLogoUrl.toString();
      } catch {
        toast.error("Logo URL must be a public HTTPS image URL under 2,048 characters.");
        return;
      }
    }
    const metadata: TokenMetadata = { description, category: tokenCategory, logoUrl };
    const symbol = tokenSymbol.trim().toUpperCase();
    if (symbol === "GYD") {
      toast.error("GYD cannot be deployed from the generic token builder. Use the reviewed collateral-backed protocol deployment flow.");
      return;
    }
    const networkError = getTokenDeploymentNetworkError(symbol, networkType, network.chainId);
    if (networkError) {
      toast.error(networkError);
      return;
    }
    const isTgyd = symbol === "TGYD";
    if (!/^\d+$/.test(tokenSupply) || BigInt(tokenSupply || "0") <= 0n) {
      toast.error("Initial supply must be a positive whole number.");
      return;
    }
    if (mintable && (!/^\d+$/.test(tokenMaxSupply) || BigInt(tokenMaxSupply) < BigInt(tokenSupply) || BigInt(tokenMaxSupply) <= 0n)) {
      toast.error("Maximum supply must be a whole-token amount at least as large as the initial supply.");
      return;
    }
    const decimals = Number(tokenDecimals);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
      toast.error("Decimals must be a whole number from 0 to 18.");
      return;
    }
    if (isTgyd && (
      networkType !== "testnet" ||
      network.chainId !== 198281 ||
      tokenName.trim() !== "TGYD" ||
      decimals !== 6 ||
      tokenSupply !== "5000" ||
      !mintable
    )) {
      toast.error("Use the TGYD Testnet preset: 5,000 initial tokens, 6 decimals, and a hard 1,000,000-token cap.");
      return;
    }
    const session = getStoredSession();
    if (!session || !isPrivilegedSession(session)) {
      toast.error("Sign in with an authorized admin wallet before deploying tokens.");
      return;
    }
    if (isTgyd && session.walletAddress.toLowerCase() !== TESTNET_ADMIN_WALLET) {
      toast.error("Connect the configured Testnet admin wallet before deploying TGYD.");
      return;
    }

    const params: DeployParams = {
      name: tokenName.trim(),
      symbol: tokenSymbol.trim(),
      decimals,
      initialSupply: tokenSupply,
      mintable,
      maxSupply: isTgyd ? "1000000" : mintable ? tokenMaxSupply : tokenSupply,
      expectedDeployer: session.walletAddress,
    };
    setEstimatingDeployment(true);
    try {
      const estimate = await estimateTokenDeploymentFee(params, rpcUrl);
      setDeploymentEstimate(estimate);
      setPendingTokenMetadata(metadata);
      setPendingNetwork({ networkType, chainId: network.chainId, name: network.name });
      setPendingDeployment(params);
    } catch (error) {
      toast.error("Could not estimate deployment gas", {
        description: error instanceof Error ? error.message : "Check the selected GYDS RPC and retry.",
      });
    } finally {
      setEstimatingDeployment(false);
    }
  };

  const confirmDeployment = async () => {
    if (!pendingDeployment || !pendingNetwork || !deploymentEstimate || !pendingTokenMetadata) return;
    const metadata = pendingTokenMetadata;
    if (pendingNetwork.networkType !== networkType || pendingNetwork.chainId !== network.chainId) {
      setPendingDeployment(null);
      setDeploymentEstimate(null);
      setPendingNetwork(null);
      setPendingTokenMetadata(null);
      toast.error("The selected network changed. Review and estimate the deployment again.");
      return;
    }

    setConfirmingDeployment(true);
    setPendingDeployment(null);
    let result: DeployResult | null = null;
    try {
      result = await deploy(pendingDeployment);
    } catch (error) {
      toast.error("Deployment could not be submitted", {
        description: error instanceof Error ? error.message : "Wallet or RPC request failed.",
      });
    } finally {
      setConfirmingDeployment(false);
      setDeploymentEstimate(null);
      setPendingNetwork(null);
      setPendingTokenMetadata(null);
    }
    if (!result) return;

    saveTokenToRegistry(result, metadata);
    if (result.symbol.trim().toUpperCase() === "TGYD") {
      toast.info("TGYD was saved to the Testnet-only token registry; Mainnet settings were not changed.");
    } else {
      await publishTokenSettings(result, metadata);
    }
    toast.success(`${result.name} (${result.symbol}) deployed at ${result.contractAddress.slice(0, 10)}…`);
  };

  const addToken = () => {
    if (!newTokenAddr.startsWith("0x") || newTokenAddr.length !== 42) {
      toast.error("Enter a valid 0x contract address (42 chars).");
      return;
    }
    const entry: DeployedToken = {
      address:    newTokenAddr.trim(),
      name:       newTokenLabel || "Unknown Token",
      symbol:     "",
      supply:     "",
      decimals:   6,
      deployedAt: new Date().toISOString(),
    };
    const updated = [entry, ...deployedTokens];
    setDeployedTokens(updated);
    localStorage.setItem(tokenStorageKey, JSON.stringify(updated));
    setNewTokenAddr("");
    setNewTokenLabel("");
    toast.success("Token address saved.");
  };

  const removeToken = (addr: string) => {
    const updated = deployedTokens.filter((t) => t.address !== addr);
    setDeployedTokens(updated);
    localStorage.setItem(tokenStorageKey, JSON.stringify(updated));
  };

  const isDeploying = ["connecting","switching","deploying","confirming"].includes(deployStatus);

  const deployStepLabels: Record<string, string> = {
    connecting:  "Connecting to MetaMask…",
    switching:   `Switching to ${network.name}…`,
    deploying:   "Sending transaction…",
    confirming:  "Waiting for confirmation…",
    success:     "Deployed!",
    error:       "Deployment failed",
  };

  const nativeCoin = getNativeCoinForNetwork(networkType);
  const walletNetworkName = networkType === "custom" ? "Custom Network" : `GYDS ${network.name}`;
  const metaMaskSetup = `Network name:  ${walletNetworkName}
RPC URL:       ${rpcUrl}
Chain ID:      ${network.chainId ?? "Check the custom RPC"}
Currency:      ${nativeCoin.symbol}`;

  return (
    <div className="space-y-6">
      {/* Token Builder */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-border bg-secondary/30">
          <Coins className="w-4 h-4 text-primary" />
          <h2 className="font-semibold text-sm">ERC-20 Token Builder</h2>
        </div>
        <div className="p-5 space-y-5">
          <p className="text-sm text-muted-foreground">
            Configure an ERC-20 token and deploy it to the selected GYDS network directly with your connected wallet. There is no app fee; the network still charges gas.
          </p>
          <p role="note" className="rounded-lg border border-border bg-secondary/20 p-3 text-sm text-muted-foreground">
            GYD cannot be created from the generic token builder. Protocol issuance requires the reviewed collateral-backed deployment flow.
          </p>
          {networkType === "testnet" && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="flex-1">
                <p className="text-sm font-medium">TGYD Testnet token</p>
                <p className="text-xs text-muted-foreground">5,000 initial TGYD to the configured admin wallet; immutable 1,000,000 TGYD maximum supply.</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={applyTgydPreset}>Use TGYD preset</Button>
            </div>
          )}

          {/* Token params grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="token-name" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Token Name</label>
              <Input id="token-name" value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="My GYDS Token" maxLength={64} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="token-symbol" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Symbol</label>
              <Input id="token-symbol" value={tokenSymbol} onChange={(e) => setTokenSymbol(e.target.value.toUpperCase())} placeholder="MGT" maxLength={10} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="token-decimals" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Decimals</label>
              <Input id="token-decimals" type="number" min={0} max={18} value={tokenDecimals} onChange={(e) => setTokenDecimals(e.target.value)} placeholder="6" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="token-initial-supply" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Initial Supply (whole tokens)</label>
              <Input id="token-initial-supply" type="number" min={tokenSymbol.trim().toUpperCase() === "GYD" ? 0 : 1} step={1} value={tokenSupply} onChange={(e) => setTokenSupply(e.target.value)} placeholder="1000000" />
            </div>
            {mintable && tokenSymbol.trim().toUpperCase() !== "TGYD" && (
              <div className="space-y-1.5">
                <label htmlFor="token-maximum-supply" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Hard Maximum Supply (whole tokens)</label>
                <Input id="token-maximum-supply" type="number" min={tokenSupply || 1} step={1} value={tokenMaxSupply} onChange={(e) => setTokenMaxSupply(e.target.value)} placeholder="1000000" />
                <p className="text-xs text-muted-foreground">The contract rejects every mint that would exceed this immutable ceiling.</p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="token-description" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Description</label>
              <Textarea id="token-description" value={tokenDescription} onChange={(event) => setTokenDescription(event.target.value)} maxLength={1000} rows={3} placeholder="Describe the token and its intended use" />
              <p className="text-xs text-muted-foreground">Stored as off-chain token metadata; it is not embedded in the ERC-20 contract.</p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="token-category" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Category</label>
              <select id="token-category" value={tokenCategory} onChange={(event) => setTokenCategory(event.target.value as (typeof TOKEN_CATEGORIES)[number])} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground">
                {TOKEN_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="token-logo-url" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Logo URL (optional)</label>
              <Input id="token-logo-url" type="url" value={tokenLogoUrl} onChange={(event) => setTokenLogoUrl(event.target.value)} maxLength={2048} placeholder="https://…" />
              <p className="text-xs text-muted-foreground">Use a public HTTPS image. It is displayed as metadata, not verified by this app.</p>
            </div>
          </div>

          {/* Mintable toggle */}
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-secondary/20">
            <button
              type="button"
              role="switch"
              aria-checked={mintable}
              aria-label="Allow the token owner to mint additional tokens"
              onClick={() => setMintable((m) => !m)}
              className={`relative w-10 h-5 rounded-full transition-colors ${mintable ? "bg-primary" : "bg-muted"}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${mintable ? "translate-x-5" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium">Mintable</p>
              <p className="text-xs text-muted-foreground">The contract owner alone can mint, and the contract enforces the immutable maximum supply.</p>
            </div>
          </div>

          {/* Summary */}
          <div className="rounded-lg bg-secondary/30 border border-border p-4 space-y-1">
            <p className="text-xs font-mono text-muted-foreground">Token summary</p>
            <p className="text-sm font-mono">
              <span className="text-primary">{tokenName || "—"}</span>
              {" "}({tokenSymbol || "—"}) · {tokenDecimals} decimals ·{" "}
              {Number(tokenSupply || 0).toLocaleString()} initial supply
              {mintable ? ` · owner minting · cap ${Number(tokenSymbol.trim().toUpperCase() === "TGYD" ? 1000000 : tokenMaxSupply || 0).toLocaleString()}` : " · fixed supply"}
            </p>
            <p className="text-xs text-muted-foreground">
              Raw total supply: {tokenSupply && tokenDecimals
                ? (BigInt(tokenSupply || 0) * 10n ** BigInt(tokenDecimals || 6)).toString()
                : "—"} units
            </p>
          </div>

          {/* Solidity code */}
          <div>
            <button
              onClick={() => setShowCode((s) => !s)}
              className="flex items-center gap-2 text-sm font-medium text-primary hover:underline mb-2"
            >
              {showCode ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              {showCode ? "Hide" : "Show"} Solidity contract code
            </button>
            {showCode && (
              <div className="relative">
                <pre className="text-xs font-mono bg-secondary/50 border border-border rounded-lg p-4 overflow-auto max-h-80 leading-relaxed">
                  {solidityCode}
                </pre>
                <Button
                  variant="ghost" size="sm"
                  onClick={() => copyText(solidityCode, "Solidity contract")}
                  className="absolute top-2 right-2 h-7 text-xs gap-1"
                >
                  <Copy className="w-3 h-3" /> Copy
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      <GydMintPanel rpcUrl={proxyRpcUrl(undefined, "mainnet")} />

      {/* Deploy on GYDS Chain */}
      <div className="rounded-xl border border-primary/40 bg-card overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-primary/20 bg-primary/5">
          <Zap className="w-4 h-4 text-primary" />
          <h2 className="font-semibold text-sm">Deploy on GYDS Chain</h2>
          <span className="ml-auto text-xs text-muted-foreground bg-secondary px-2 py-0.5 rounded">Requires an EVM wallet</span>
        </div>
        <div className="p-5 space-y-4">
          <p className="text-sm text-muted-foreground">
            Deploy the token above to the selected GYDS network. Your browser wallet will add that network if needed.
          </p>
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">
            No app or platform fee is charged for creating the ERC-20. Deployment still needs native {nativeCoin.symbol} for network gas on {network.name}
            {network.chainId === null ? "" : ` (chain ID ${network.chainId})`}. Fund the same admin wallet on this network first;
            token balances such as GYD or tUSDT cannot pay gas.
          </div>

          {/* Status display */}
          {deployStatus === "idle" && !pendingDeployment && (
            <Button
              onClick={handleDeploy}
              disabled={estimatingDeployment}
              className="w-full gap-2 h-11 text-sm font-semibold"
            >
              {estimatingDeployment ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
              {estimatingDeployment ? "Estimating deployment gas…" : `Review ${tokenName || "Token"} (${tokenSymbol || "???"})`}
            </Button>
          )}

          {deployStatus === "idle" && pendingDeployment && deploymentEstimate && pendingNetwork && (
            <section aria-labelledby="deployment-review-title" className="rounded-lg border border-primary/30 bg-primary/5 p-4">
              <h3 id="deployment-review-title" className="text-sm font-semibold">Review before deployment</h3>
              <dl className="mt-3 grid gap-x-5 gap-y-2 text-xs sm:grid-cols-2">
                <div><dt className="text-muted-foreground">Token</dt><dd className="font-medium">{pendingDeployment.name} ({pendingDeployment.symbol}) · ERC-20</dd></div>
                <div><dt className="text-muted-foreground">Network</dt><dd>{pendingNetwork.name} · chain {pendingNetwork.chainId}</dd></div>
                <div><dt className="text-muted-foreground">Initial supply</dt><dd>{pendingDeployment.initialSupply} tokens · {pendingDeployment.decimals} decimals</dd></div>
                <div><dt className="text-muted-foreground">Maximum supply</dt><dd>{pendingDeployment.maxSupply} tokens</dd></div>
                <div><dt className="text-muted-foreground">Initial distribution</dt><dd>100% to the deploying wallet</dd></div>
                <div><dt className="text-muted-foreground">Category</dt><dd>{pendingTokenMetadata?.category}</dd></div>
                <div className="sm:col-span-2"><dt className="text-muted-foreground">Description</dt><dd>{pendingTokenMetadata?.description}</dd></div>
                <div><dt className="text-muted-foreground">Creator / owner</dt><dd className="break-all font-mono">{pendingDeployment.expectedDeployer}</dd></div>
                <div><dt className="text-muted-foreground">Estimated gas</dt><dd>{deploymentEstimate.gasLimit} gas · ~{deploymentEstimate.estimatedNativeFee} {nativeCoin.symbol}</dd></div>
              </dl>
              <div role="note" className="mt-3 rounded-md border border-border bg-background/70 p-3 text-xs leading-relaxed text-muted-foreground">
                <p>Owner minting: {pendingDeployment.mintable ? `enabled up to the immutable ${pendingDeployment.maxSupply}-token cap` : "disabled permanently"}. Holders can burn their own tokens. Transfer fee: 0%. This contract has no pause, blacklist, or address-based transfer restrictions; ownership only controls the disclosed mint function.</p>
                <p className="mt-2">The gas cost is an estimate from the selected RPC and may change. Your wallet will show the final transaction and require its own approval. This contract template has not been independently audited.</p>
              </div>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button variant="outline" disabled={confirmingDeployment} onClick={() => { setPendingDeployment(null); setDeploymentEstimate(null); setPendingNetwork(null); setPendingTokenMetadata(null); }}>Cancel</Button>
                <Button disabled={confirmingDeployment} onClick={() => void confirmDeployment()}>
                  {confirmingDeployment ? "Waiting for wallet…" : "Confirm and continue to wallet"}
                </Button>
              </div>
            </section>
          )}

          {isDeploying && (
            <div className="flex flex-col items-center gap-3 py-6">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
              <p className="text-sm font-medium">{deployStepLabels[deployStatus]}</p>
              {txHash && (
                <p className="text-xs font-mono text-muted-foreground break-all text-center">
                  Tx: {txHash}
                </p>
              )}
            </div>
          )}

          {deployStatus === "success" && contractAddress && (
            <div className="rounded-lg border border-primary/40 bg-primary/5 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <CheckCircle className="w-5 h-5 text-primary shrink-0" />
                <p className="text-sm font-semibold text-primary">Token deployed successfully!</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">Contract address</p>
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono bg-secondary px-2 py-1 rounded flex-1 break-all">{contractAddress}</code>
                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0" onClick={() => copyText(contractAddress, "Contract address")}>
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                  <Link to={`/address/${contractAddress}`}>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0">
                      <ExternalLink className="w-3.5 h-3.5" />
                    </Button>
                  </Link>
                </div>
              </div>
              {txHash && (
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">Transaction hash</p>
                  <div className="flex items-center gap-2">
                    <code className="text-xs font-mono bg-secondary px-2 py-1 rounded flex-1 break-all">{txHash}</code>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0" onClick={() => copyText(txHash, "Tx hash")}>
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                    <Link to={`/tx/${txHash}`}>
                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0">
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Button>
                    </Link>
                  </div>
                </div>
              )}
              <p className="text-xs text-muted-foreground">✓ Saved to Deployed Tokens Registry below</p>
              <Button variant="outline" size="sm" onClick={resetDeploy} className="gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Deploy another token
              </Button>
            </div>
          )}

          {deployStatus === "error" && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 space-y-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-destructive">Deployment failed</p>
                  <p className="text-xs text-muted-foreground mt-1">{deployError}</p>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={resetDeploy} className="gap-1.5">
                <RotateCcw className="w-3.5 h-3.5" /> Try again
              </Button>
            </div>
          )}

          {/* MetaMask network config (always visible) */}
          <div className="rounded-lg border border-border bg-secondary/20 p-3 space-y-1.5">
            <p className="text-xs text-muted-foreground font-medium">Add the selected GYDS network to your wallet manually if needed:</p>
            <div className="relative">
              <pre className="text-xs font-mono bg-secondary/50 rounded p-2 overflow-auto">{metaMaskSetup}</pre>
              <Button variant="ghost" size="sm" onClick={() => copyText(metaMaskSetup, "MetaMask config")}
                className="absolute top-1 right-1 h-6 text-xs gap-1">
                <Copy className="w-3 h-3" /> Copy
              </Button>
            </div>
          </div>

          {/* Manual deployment fallback */}
          <div>
            <button
              onClick={() => setShowManual((s) => !s)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {showManual ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              {showManual ? "Hide" : "Show"} manual deployment options (Remix / geth console / deploy-token.js)
            </button>
            {showManual && (
              <div className="mt-3 space-y-4 pl-3 border-l border-border">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Remix IDE</p>
                  <p className="text-xs text-muted-foreground">
                    Open{" "}
                    <a href="https://remix.ethereum.org" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline inline-flex items-center gap-0.5">
                      remix.ethereum.org <ExternalLink className="w-3 h-3" />
                    </a>
                    , paste the Solidity code above, compile with 0.8.20+, connect your browser wallet → Injected Provider, deploy.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Server-side (deploy-token.js)</p>
                  <div className="relative">
                    <pre className="text-xs font-mono bg-secondary/50 border border-border rounded p-3 overflow-auto">{`cd /var/www/gyds-explorer
node deploy-token.js \\
  --name "${tokenName || "My GYDS Token"}" \\
  --symbol "${tokenSymbol || "MGT"}" \\
  --supply ${tokenSupply || "1000000"} \\
  --decimals ${tokenDecimals || "6"} \\
  --private-key 0xYOUR_PRIVATE_KEY`}</pre>
                    <Button variant="ghost" size="sm"
                      onClick={() => copyText(`node deploy-token.js --name "${tokenName}" --symbol "${tokenSymbol}" --supply ${tokenSupply} --decimals ${tokenDecimals} --private-key 0xYOUR_KEY`, "deploy command")}
                      className="absolute top-1.5 right-1.5 h-6 text-xs gap-1">
                      <Copy className="w-3 h-3" /> Copy
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Deployed Tokens Registry */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-border bg-secondary/30">
          <Activity className="w-4 h-4 text-primary" />
          <h2 className="font-semibold text-sm">Deployed Tokens Registry</h2>
          <span className="ml-auto text-xs text-muted-foreground">Saved locally in your browser</span>
        </div>
        <div className="p-5 space-y-4">
          {/* Add token */}
          <div className="flex gap-2">
            <Input
              value={newTokenLabel}
              onChange={(e) => setNewTokenLabel(e.target.value)}
              placeholder="Token name / label"
              className="w-40 shrink-0"
            />
            <Input
              value={newTokenAddr}
              onChange={(e) => setNewTokenAddr(e.target.value)}
              placeholder="0x contract address"
              className="font-mono text-xs flex-1"
            />
            <Button onClick={addToken} size="sm" className="gap-1 shrink-0">
              <Plus className="w-3.5 h-3.5" /> Add
            </Button>
          </div>

          {/* Token list */}
          {deployedTokens.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">
              No tokens registered yet. Deploy a token and paste its contract address here.
            </p>
          ) : (
            <div className="space-y-2">
              {deployedTokens.map((t) => (
                <div key={t.address} className="flex items-center gap-3 p-3 rounded-lg border border-border bg-secondary/20">
                  <Coins className="w-4 h-4 text-primary shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">{t.name}</p>
                    <p className="text-xs font-mono text-muted-foreground break-all">{t.address}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Deployed {new Date(t.deployedAt).toLocaleDateString()}</p>
                    {t.deployerAddress && <p className="text-xs font-mono text-muted-foreground break-all">Deployer: {t.deployerAddress}</p>}
                    {t.deploymentBlock !== undefined && <p className="text-xs text-muted-foreground">Block: {t.deploymentBlock ?? "Unavailable"}</p>}
                    {t.transactionHash && <Link to={`/tx/${t.transactionHash}`} className="text-xs text-primary hover:underline">View deployment transaction</Link>}
                    {t.sourceVerificationStatus && <p className="text-xs text-muted-foreground">Source verification: {t.sourceVerificationStatus}</p>}
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0"
                      onClick={() => copyText(t.address, "Address")}>
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                    <Link to={`/address/${t.address}`}>
                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0">
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Button>
                    </Link>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                      onClick={() => removeToken(t.address)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AutoUpdateSettingsTab() {
  const [settings, setSettings] = useState<AutoUpdateSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSettings(await fetchAutoUpdateSettings());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load update settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toggle = async (enabled: boolean) => {
    setSaving(true);
    try {
      const next = await saveAutoUpdateSettings(enabled);
      setSettings(next);
      toast.success(enabled ? "Automatic updates enabled" : "Automatic updates disabled");
    } catch (saveError) {
      toast.error("Could not save automatic update setting", {
        description: saveError instanceof Error ? saveError.message : "Request failed",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2.5 text-primary">
            <CalendarClock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold">Automatic software updates</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              On the 15th, upgrade Ubuntu packages, pull the latest Git code, rebuild the explorer and API, restart services, and check health. The server will not reboot automatically.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className={`text-sm font-medium ${settings?.enabled ? "text-primary" : "text-muted-foreground"}`}>
            {loading ? "Loading" : settings?.enabled ? "On" : "Off"}
          </span>
          <Switch
            checked={settings?.enabled ?? false}
            onCheckedChange={toggle}
            disabled={loading || saving || !settings?.schedulerInstalled}
            aria-label="Enable monthly automatic software updates"
          />
        </div>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="flex items-center gap-3 rounded-lg border border-border bg-background/50 p-3">
          <Clock3 className="h-4 w-4 text-primary" />
          <div>
            <p className="text-xs text-muted-foreground">Scheduled time</p>
            <p className="text-sm font-medium">{settings?.schedule ?? "15th of each month at 03:00"}</p>
            <p className="text-xs text-muted-foreground">{settings?.timeZone ?? "America/Guyana"} time</p>
          </div>
        </div>
        <div className="rounded-lg border border-border bg-background/50 p-3">
          <p className="text-xs text-muted-foreground">Scheduler status</p>
          <p className="mt-1 text-sm font-medium">
            {loading ? "Checking…" : settings?.schedulerInstalled ? "Installed on this server" : "Not installed"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {settings?.schedulerInstalled
              ? settings.updatedAt
                ? `Last setting change: ${new Date(settings.updatedAt).toLocaleString()}`
                : "Updates are off until you enable them."
              : "Run sudo ./update.sh on the Ubuntu server to install the timer."}
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {!settings?.schedulerInstalled && !loading && (
        <p className="mt-4 text-xs text-muted-foreground">
          The schedule runs server-side; the switch stays unavailable until the Ubuntu timer has been installed.
        </p>
      )}
    </section>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
const AdminDashboard = () => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("node");
  const navigate = useNavigate();

  useEffect(() => {
    const session = getStoredSession();
    if (!session) {
      setIsAuthenticated(false);
      return;
    }
    if (!isPrivilegedSession(session)) {
      navigate("/dashboard", { replace: true });
      return;
    }
    setIsAuthenticated(true);
  }, [navigate]);

  if (!isAuthenticated) {
    return (
      <div className="container mx-auto px-4 py-8">
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <Link to="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary mb-6">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <Shield className="w-12 h-12 text-muted-foreground" />
            <h1 className="text-2xl font-bold">Admin Dashboard</h1>
              <p className="text-muted-foreground text-sm text-center max-w-md">
                Connect your authorized GYDS wallet to manage nodes, coin information, and admin wallets.
            </p>
            <WalletLoginDialog
              onLoginSuccess={() => setIsAuthenticated(true)}
            />
          </div>
        </motion.div>
      </div>
    );
  }

  const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "node",    label: "Node Settings",  icon: <Settings className="w-3.5 h-3.5" /> },
    { id: "nodes",   label: "Network Nodes",  icon: <Network  className="w-3.5 h-3.5" /> },
    { id: "coins",   label: "Coins",          icon: <Coins    className="w-3.5 h-3.5" /> },
    { id: "tokens",  label: "Tokens",         icon: <Coins    className="w-3.5 h-3.5" /> },
    { id: "dex",     label: "DEX / GYD",      icon: <ArrowDownUp className="w-3.5 h-3.5" /> },
    { id: "gyd",     label: "GYD Backing",    icon: <Shield className="w-3.5 h-3.5" /> },
    { id: "markets", label: "Market Data",    icon: <Activity className="w-3.5 h-3.5" /> },
    { id: "updates", label: "Auto Updates",   icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: "wallets", label: "Admin Wallets",  icon: <Shield   className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="container mx-auto px-4 py-8">
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <Link to="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary mb-6">
          <ArrowLeft className="w-4 h-4" /> Back
        </Link>

        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 rounded-lg bg-primary/10">
            <Shield className="w-6 h-6 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">Admin Dashboard</h1>
            <p className="text-xs text-muted-foreground mt-0.5">Configure node connections and manage admin access</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex w-full flex-wrap gap-1 rounded-lg border border-border bg-secondary/50 p-1 mb-6 sm:w-fit">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-md text-sm font-medium transition-all ${
                activeTab === tab.id
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "node"    && <NodeSettingsTab />}
        {activeTab === "nodes"   && <NodesTab />}
        {activeTab === "coins"   && <CoinSettingsTab />}
        {activeTab === "tokens"  && <TokensTab />}
        {activeTab === "dex"     && <><MainnetDexSettings /><Swap adminMode /></>}
        {activeTab === "gyd"     && <div className="flex flex-col gap-5"><GydCollateralDraftSettings /><GydReserveMonitor /></div>}
        {activeTab === "markets" && <CoinGeckoMarketSettings />}
        {activeTab === "updates" && (
          <>
            <AutoUpdateSettingsTab />
            <ManualUpdatePanel />
          </>
        )}
        {activeTab === "wallets" && <AdminWalletsTab />}
      </motion.div>
    </div>
  );
};

export default AdminDashboard;
