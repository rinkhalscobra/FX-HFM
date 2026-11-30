import assert from "node:assert/strict";
import test from "node:test";
import { canExportLeads } from "../supabase/functions/_shared/leadExportAccess.ts";

test("lead export is available to a verified Superior Admin", () => {
  assert.equal(canExportLeads(true), true);
});

test("network addresses do not override the verified hierarchy", () => {
  assert.equal(canExportLeads(true, "92.246.87.144"), true);
  assert.equal(canExportLeads(true, ""), true);
});

test("lead export is denied to non-Superior accounts on every IP", () => {
  assert.equal(canExportLeads(false, "46.166.172.116"), false);
  assert.equal(canExportLeads(false, ""), false);
});
