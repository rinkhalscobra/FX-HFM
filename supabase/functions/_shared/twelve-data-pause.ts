import { TWELVE_DATA_PAUSED } from "../../../src/config/marketData.ts";

export { TWELVE_DATA_PAUSED };

export function twelveDataPauseResponse(): Response | null {
  if (!TWELVE_DATA_PAUSED) return null;
  return new Response(JSON.stringify({
    success: true,
    paused: true,
    updated: 0,
    provider: "Twelve Data",
  }), {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cfd-sync-token",
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function isTwelveDataUrl(value: string): boolean {
  const hostname = new URL(value).hostname.toLowerCase().replace(/\.$/, "");
  return hostname === "twelvedata.com" || hostname.endsWith(".twelvedata.com");
}
