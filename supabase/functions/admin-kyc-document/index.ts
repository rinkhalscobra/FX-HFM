import { clients } from '../_shared/hfm-http.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.39.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const errorResponse = (message: string, status: number) => new Response(JSON.stringify({ error: message }), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return errorResponse("Method not allowed", 405);
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return errorResponse("Server configuration is incomplete", 500);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { actor } = clients(request);
  const { data: access, error: accessError } = await actor.rpc('hfm_context');
  if (accessError || !access || access.role === 'client') return errorResponse('Active staff access required', 403);
  const body = await request.json().catch(() => ({})) as { path?: string };
  const path = body.path?.trim() || "";
  if (!path || path.length > 500 || path.startsWith("/") || path.includes("..") || path.includes("\\")) {
    return errorResponse("Invalid document path", 400);
  }
  const targetUserId = path.split("/")[0];
  const { data: allowed, error: scopeError } = await actor.rpc('hfm_can_read', { p_target: targetUserId });
  if (scopeError || !allowed) return errorResponse('Document is outside your assignments', 403);
  const { data: document, error } = await admin.storage.from("kyc-documents").download(path);
  if (error || !document) return errorResponse("Document unavailable", 404);
  const safeTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
  const contentType = safeTypes.has(document.type) ? document.type : "application/octet-stream";
  return new Response(document, {
    headers: {
      ...cors,
      "Content-Type": contentType,
      "Content-Disposition": contentType === "application/octet-stream" ? "attachment" : "inline",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
