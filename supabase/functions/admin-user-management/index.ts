import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handleAccounts } from '../_shared/hfm-account-handler.ts';
// Compatibility endpoint: all actions use the canonical hierarchy.
Deno.serve(request => handleAccounts(request));
