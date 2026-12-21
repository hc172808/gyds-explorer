import { useEffect, useState } from "react";
import useSWR, { mutate } from "swr";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { fetchCoinGeckoAdminConfig, saveCoinGeckoConfig, type CoinGeckoAssetConfig, type CustomMarketApiConfig, type MarketProvider } from "@/lib/coinGeckoMarketApi";

const EMPTY_CUSTOM_API: CustomMarketApiConfig = {
  urlTemplate: "",
  apiKeyHeader: "Authorization",
  apiKeyPrefix: "Bearer ",
  pricePath: "",
  change24hPath: "",
  marketCapPath: "",
  volume24hPath: "",
  asOfPath: "",
};

const PROVIDERS: Array<{ id: MarketProvider; label: string }> = [
  { id: "coingecko", label: "CoinGecko" },
  { id: "coinmarketcap", label: "CoinMarketCap" },
  { id: "custom", label: "Custom API" },
];

export default function CoinGeckoMarketSettings() {
  const [assets, setAssets] = useState<CoinGeckoAssetConfig[]>([]);
  const [customApi, setCustomApi] = useState<CustomMarketApiConfig>(EMPTY_CUSTOM_API);
  const [saving, setSaving] = useState(false);
  const { data, error, isLoading } = useSWR("admin-coingecko-config", fetchCoinGeckoAdminConfig);

  useEffect(() => {
    if (data) {
      setAssets(data.assets.map((asset) => ({ ...asset, provider: asset.provider || "coingecko" })));
      setCustomApi(data.customApi || EMPTY_CUSTOM_API);
    }
  }, [data]);

  useEffect(() => {
    if (error) toast.error("Could not load market settings", { description: error instanceof Error ? error.message : "API unavailable" });
  }, [error]);

  const updateAsset = (index: number, key: keyof CoinGeckoAssetConfig, value: string) => {
    setAssets((current) => current.map((asset, assetIndex) => assetIndex === index ? { ...asset, [key]: value } : asset));
  };

  const addAsset = () => setAssets((current) => [...current, {
    assetKey: "",
    name: "",
    symbol: "",
    coinGeckoId: "",
    provider: "coingecko",
    vsCurrency: "usd",
  }]);

  const save = async () => {
    setSaving(true);
    try {
      const config = await saveCoinGeckoConfig(assets, customApi);
      setAssets(config.assets);
      setCustomApi(config.customApi);
      await Promise.all([
        mutate("admin-coingecko-config", config, { revalidate: false }),
        mutate("coingecko-config"),
      ]);
      toast.success("Market provider mappings saved");
    } catch (saveError) {
      toast.error("Could not save market settings", { description: saveError instanceof Error ? saveError.message : "Request failed" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Market data integrations</CardTitle>
        <CardDescription>Choose a source per asset: CoinGecko, CoinMarketCap, or your own HTTPS market API. Live quotes are fetched server-side.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <Alert>
          <AlertTitle>Provider credentials stay server-side</AlertTitle>
          <AlertDescription>
            CoinGecko: <code>COINGECKO_API_KEY</code> ({data?.credentialStatus?.coingecko ? "configured" : "not configured"}); CoinMarketCap: <code>COINMARKETCAP_API_KEY</code> ({data?.credentialStatus?.coinmarketcap ? "configured" : "not configured"}); Custom API bearer token: <code>CUSTOM_MARKET_API_KEY</code> ({data?.credentialStatus?.custom ? "configured" : "optional"}). Set these in the API server&apos;s environment; keys are never stored here or sent to browsers.
          </AlertDescription>
        </Alert>
        {isLoading ? <p role="status" className="text-sm text-muted-foreground">Loading market data settings…</p> : null}
        {error ? <Alert variant="destructive"><AlertTitle>Settings unavailable</AlertTitle><AlertDescription>{error.message}</AlertDescription></Alert> : null}
        {!isLoading && assets.length === 0 && <p className="text-sm text-muted-foreground">No assets are mapped yet. Add a mapping to enable live market data for an explorer asset.</p>}
        <FieldGroup className="gap-4">
          {assets.map((asset, index) => (
            <fieldset key={`${asset.assetKey}:${index}`} className="flex flex-col gap-4 rounded-lg border border-border p-4">
              <legend className="px-1 text-sm font-medium">Market asset {index + 1}</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`cg-name-${index}`}>Display name</FieldLabel>
                  <Input id={`cg-name-${index}`} value={asset.name} maxLength={60} onChange={(event) => updateAsset(index, "name", event.target.value)} placeholder="GYDS" />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`cg-symbol-${index}`}>Display symbol</FieldLabel>
                  <Input id={`cg-symbol-${index}`} value={asset.symbol} maxLength={20} onChange={(event) => updateAsset(index, "symbol", event.target.value)} placeholder="GYDS" />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`cg-key-${index}`}>Explorer asset key</FieldLabel>
                  <Input id={`cg-key-${index}`} value={asset.assetKey} onChange={(event) => updateAsset(index, "assetKey", event.target.value)} placeholder="native:gyds, symbol:gyd, or 0x contract" className="font-mono text-xs" />
                  <FieldDescription>Use the native symbol, token symbol, or exact contract address.</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`cg-provider-${index}`}>Market provider</FieldLabel>
                  <select id={`cg-provider-${index}`} value={asset.provider} onChange={(event) => updateAsset(index, "provider", event.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
                    {PROVIDERS.map((provider) => <option key={provider.id} value={provider.id}>{provider.label}</option>)}
                  </select>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`cg-id-${index}`}>{asset.provider === "coingecko" ? "CoinGecko coin ID" : asset.provider === "coinmarketcap" ? "CoinMarketCap numeric ID" : "Custom API asset ID"}</FieldLabel>
                  <Input id={`cg-id-${index}`} value={asset.coinGeckoId} maxLength={120} onChange={(event) => updateAsset(index, "coinGeckoId", event.target.value)} placeholder={asset.provider === "coingecko" ? "bitcoin" : asset.provider === "coinmarketcap" ? "1" : "provider asset ID"} className="font-mono" />
                  <FieldDescription>{asset.provider === "coingecko" ? "CoinGecko ID, not the ticker symbol." : asset.provider === "coinmarketcap" ? "Numeric ID from the CoinMarketCap listing." : "Inserted into the custom URL template as {id}."}</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`cg-currency-${index}`}>Quote currency</FieldLabel>
                  <Input id={`cg-currency-${index}`} value={asset.vsCurrency} maxLength={10} onChange={(event) => updateAsset(index, "vsCurrency", event.target.value)} placeholder="usd" />
                </Field>
                <div className="flex items-end justify-end">
                  <Button type="button" variant="outline" onClick={() => setAssets((current) => current.filter((_, assetIndex) => assetIndex !== index))} aria-label={`Remove ${asset.name || `asset ${index + 1}`}`}>
                    <Trash2 data-icon="inline-start" />Remove asset
                  </Button>
                </div>
              </div>
            </fieldset>
          ))}
        </FieldGroup>
        <section className="flex flex-col gap-4 rounded-lg border border-border p-4" aria-labelledby="custom-market-heading">
          <div>
            <h3 id="custom-market-heading" className="text-sm font-semibold">Custom market API</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Provide an HTTPS JSON endpoint. The service substitutes <code>{"{id}"}</code> and optional <code>{"{currency}"}</code> values, resolves the host, rejects private networks and redirects, and keeps any bearer credential on the server.</p>
          </div>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="custom-market-url">HTTPS URL template</FieldLabel>
              <Input id="custom-market-url" value={customApi.urlTemplate} onChange={(event) => setCustomApi((current) => ({ ...current, urlTemplate: event.target.value }))} placeholder="https://api.example.com/v1/price?id={id}&currency={currency}" className="font-mono text-xs" />
              <FieldDescription>Public HTTPS host on port 443 only. Use <code>{"{id}"}</code> for the mapped ID.</FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="custom-market-key-header">API key header name</FieldLabel>
                <Input id="custom-market-key-header" value={customApi.apiKeyHeader} onChange={(event) => setCustomApi((current) => ({ ...current, apiKeyHeader: event.target.value }))} placeholder="Authorization or X-API-Key" />
              </Field>
              <Field>
                <FieldLabel htmlFor="custom-market-key-prefix">API key value prefix</FieldLabel>
                <Input id="custom-market-key-prefix" value={customApi.apiKeyPrefix} onChange={(event) => setCustomApi((current) => ({ ...current, apiKeyPrefix: event.target.value }))} placeholder="Bearer " />
                <FieldDescription>Use an empty value for a raw key, or <code>Bearer </code> for bearer auth.</FieldDescription>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {(["pricePath", "change24hPath", "marketCapPath", "volume24hPath", "asOfPath"] as const).map((key) => (
                <Field key={key}>
                  <FieldLabel htmlFor={`custom-market-${key}`}>{({ pricePath: "Price field path", change24hPath: "24-hour change path", marketCapPath: "Market cap path", volume24hPath: "24-hour volume path", asOfPath: "Timestamp path" })[key]}</FieldLabel>
                  <Input id={`custom-market-${key}`} value={customApi[key]} onChange={(event) => setCustomApi((current) => ({ ...current, [key]: event.target.value }))} placeholder={key === "pricePath" ? "data.price" : "data.change24h"} className="font-mono" />
                </Field>
              ))}
            </div>
          </FieldGroup>
        </section>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="outline" onClick={addAsset} disabled={isLoading || saving || assets.length >= 60}>
            <Plus data-icon="inline-start" />Add asset
          </Button>
          <Button type="button" onClick={() => void save()} disabled={isLoading || saving || Boolean(error)}>
            {saving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}
            {saving ? "Saving…" : "Save market mappings"}
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">Provider IDs and listings are not proof that an asset is official. Verify each ID before saving. CoinGecko mappings include historical charts; CoinMarketCap and custom mappings currently provide live quotes only. Missing or invalid listings remain unavailable rather than being estimated.</p>
      </CardContent>
    </Card>
  );
}
