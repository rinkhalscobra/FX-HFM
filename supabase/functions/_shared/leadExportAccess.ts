// The caller must have verified a live canonical Superior Admin context. Network
// addresses no longer grant administrator authority.
export function canExportLeads(isSuperiorAdmin: boolean, _clientIp?: string): boolean {
  return isSuperiorAdmin;
}
