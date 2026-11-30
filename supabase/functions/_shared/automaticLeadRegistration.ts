import type { SupabaseClient } from "npm:@supabase/supabase-js@2.39.0";

// Phone-country routing is no longer an authorization to create an Auth identity
// or move an existing account. Keep imported leads intact for explicit assignment.
// The signup/CRM provisioning flows validate the live agent case number instead.
export async function automaticallyRegisterRoutedLeads(
 _admin: SupabaseClient, _companyId: string, leadIds: Iterable<string>,
 _legacyManagersByOffice?: Map<string, string>,
) {
 return { registered: 0, existing: 0, failed: 0, skipped: new Set(leadIds).size };
}
