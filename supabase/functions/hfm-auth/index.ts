import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handleAuth } from '../_shared/hfm-auth-handler.ts';
Deno.serve(request => handleAuth(request));
