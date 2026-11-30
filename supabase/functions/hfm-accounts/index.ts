import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handleAccounts } from '../_shared/hfm-account-handler.ts';
Deno.serve(request => handleAccounts(request));
