import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveActiveCrmCompany, type CrmCompany } from '../src/lib/crmCompany.ts';

const company = (id: string, status: 'active' | 'inactive' = 'active') => ({ id, status } as CrmCompany);
test('an empty company list has no selected company, even when browser storage has an old ID', () => {
  assert.deepEqual(resolveActiveCrmCompany([], 'deleted-company', { is_platform: true }), { companies: [], companyId: '' });
});
test('a platform administrator keeps a valid active selection', () => {
  const companies = [company('first'), company('chosen')];
  assert.equal(resolveActiveCrmCompany(companies, 'chosen', { is_platform: true }).companyId, 'chosen');
});
test('inactive and deleted selections resolve only to an active company from the authorized list', () => {
  const companies = [company('inactive', 'inactive'), company('active')];
  for (const saved of ['inactive', 'deleted', null]) {
    assert.deepEqual(resolveActiveCrmCompany(companies, saved, { is_platform: true }), { companies: [companies[1]], companyId: 'active' });
  }
});
test('a company network cannot use another company saved by a platform session', () => {
  const companies = [company('other'), company('own')];
  assert.deepEqual(resolveActiveCrmCompany(companies, 'other', { is_platform: false, company_id: 'own' }), { companies: [companies[1]], companyId: 'own' });
});
test('an inactive company network has no active scope', () => {
  assert.equal(resolveActiveCrmCompany([company('own', 'inactive'), company('other')], 'own', { is_platform: false, company_id: 'own' }).companyId, '');
});
