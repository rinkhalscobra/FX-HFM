import { createClient } from "npm:@supabase/supabase-js@2.39.0";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json",
      "Cache-Control": "no-store, private",
    },
  });
export const clients = (request: Request) => {
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  if (!url || !serviceKey || !anonKey)
    throw new Error("Server configuration is incomplete");
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  return {
    admin: createClient(url, serviceKey, options),
    anonymous: createClient(url, anonKey, options),
    actor: createClient(url, anonKey, {
      ...options,
      global: {
        headers: { Authorization: request.headers.get("Authorization") || "" },
      },
    }),
  };
};
// Only call after Auth has verified the token or returned it from password login.
export function sessionId(token: string): string {
  const claims = JSON.parse(
    atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
  );
  if (typeof claims.session_id !== "string")
    throw new Error("An Auth session is required");
  return claims.session_id;
}
export async function payload(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > 16384)
    throw new Error("Request is too large");
  return await request.json();
}
