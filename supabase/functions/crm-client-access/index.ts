import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { clients, cors, json, payload } from '../_shared/hfm-http.ts';

Deno.serve(async request => {
 if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
 if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
 try {
  const { admin, actor } = clients(request);
  const body = await payload(request);
  const { data: handoff, error } = await actor.rpc('hfm_create_handoff', { p_target: body.target_user_id });
  if (error) return json({ error: error.message }, 403);
  const { data: identity, error: identityError } = await admin.auth.admin.getUserById(body.target_user_id);
  if (identityError || !identity.user?.email) return json({ error: 'This account needs identity review by a Superior Admin' }, 409);
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: identity.user.email });
  // An email collision never authorizes deleting or merging an existing account.
  if (linkError || !link.properties?.hashed_token || link.user?.id !== body.target_user_id) {
   return json({ error: 'The selected Auth identity could not be resolved without changing existing accounts' }, 409);
  }
  return json({ token_hash: link.properties.hashed_token, client_user_id: identity.user.id, handoff });
 } catch { return json({ error: 'Client access could not be completed' }, 400); }
});
