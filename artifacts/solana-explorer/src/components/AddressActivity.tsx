import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useNetwork } from "@/contexts/NetworkContext";
import { API_BASE_URL } from "@/lib/apiBase";
import { formatUnitsRaw, weiToGyds } from "@/lib/coins";
import { fetchTokenDetails } from "@/lib/tokenDetails";

interface Movement {
  hash: string;
  block: number;
  from: string;
  to: string | null;
  amount: string;
  token: string | null;
}

interface Activity {
  indexedThrough: number;
  items: Movement[];
}

const INDEXED_CHAIN_ID = 198282;
const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;

async function fetchActivity(address: string): Promise<Activity> {
  const response = await fetch(`${API_BASE_URL}/address-activity?address=${address}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Activity is not available. Check the indexer on the server.");
  return (await response.json()) as Activity;
}

function Amount({ item }: { item: Movement }) {
  const token = useQuery({
    queryKey: ["activity-token", item.token],
    queryFn: () => fetchTokenDetails(item.token!, INDEXED_CHAIN_ID),
    enabled: Boolean(item.token),
    staleTime: Infinity,
    retry: false,
  });
  if (!item.token) return <>{weiToGyds(item.amount)} GYDS</>;
  return (
    <Link to={`/address/${item.token}`} className="text-primary">
      {token.data
        ? `${formatUnitsRaw(item.amount, token.data.decimals)} ${token.data.symbol}`
        : `Token ${short(item.token)}`}
    </Link>
  );
}

export default function AddressActivity({ address }: { address: string }) {
  const { network } = useNetwork();
  const indexed = network.chainId === INDEXED_CHAIN_ID;
  const activity = useQuery({
    queryKey: ["address-activity", address],
    queryFn: () => fetchActivity(address),
    enabled: indexed,
    refetchInterval: 10000,
    retry: false,
  });

  if (!indexed) return null;

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden mb-8">
      <div className="px-5 py-4 border-b border-border flex flex-wrap justify-between gap-2">
        <h2 className="font-semibold text-sm">Activity</h2>
        {activity.data && (
          <p className="text-xs text-muted-foreground">Recorded up to block {activity.data.indexedThrough}</p>
        )}
      </div>
      {activity.isLoading ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">Loading activity…</p>
      ) : activity.isError ? (
        <p role="alert" className="px-5 py-4 text-sm text-muted-foreground">{activity.error.message}</p>
      ) : !activity.data?.items.length ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">No activity recorded for this address yet.</p>
      ) : (
        <ul>
          {activity.data.items.map((item, index) => {
            const sent = item.from.toLowerCase() === address.toLowerCase();
            const other = sent ? item.to : item.from;
            return (
              <li key={`${item.hash}-${index}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm border-b border-border last:border-0">
                <span className="w-20 text-muted-foreground">{sent ? "Sent" : "Received"}</span>
                <span className="font-mono"><Amount item={item} /></span>
                <span className="text-muted-foreground">
                  {sent ? "to" : "from"}{" "}
                  {other ? <Link to={`/address/${other}`} className="font-mono text-primary">{short(other)}</Link> : "new contract"}
                </span>
                <Link to={`/tx/${item.hash}`} className="sm:ml-auto font-mono text-primary">{short(item.hash)}</Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
