import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { HOPEPITOME_DEFAULTS, HOPEPITOME_FIELD_SPECS } from '@ss/domain';
import { pollHopepitomeSyncJob, runHopepitomeSync } from '../src/modules/hopepitomeSync.js';
import { setup } from './helpers.js';

const HEADERS = HOPEPITOME_FIELD_SPECS.map((s) => s.defaultHeader);

function makeRow(i: number, overrides: Partial<Record<string, string>> = {}): string[] {
  const isQatar = i % 2 === 1;
  const country = isQatar ? 'Qatar' : 'UAE';
  const city = isQatar ? 'Doha' : 'Dubai';
  const phone = isQatar ? `+9745550${String(1000 + i)}` : `+9715050${String(1000 + i)}`;
  const values: Record<string, string> = {
    'Lead ID': `HPT-${String(i).padStart(3, '0')}`,
    'Company': `Gulf Horizon ${i} LLC`,
    'Country': country,
    'City / Area': city,
    'Sector': i % 3 === 0 ? 'Travel & Tourism' : i % 3 === 1 ? 'Visa Services' : 'Company Formation',
    'Services': 'Social Media Management, Performance Ads',
    'Qualification evidence': `Strong SME fit in ${city} with active storefront`,
    'Public business phone': phone,
    'Public business email': `info@gulfhorizon${i}.com`,
    'Website': `https://www.gulfhorizon${i}.com`,
    'LinkedIn URL': `https://linkedin.com/company/gulfhorizon${i}`,
    'Instagram / social URL': `https://instagram.com/gulfhorizon${i}`,
    'Google rating': '4.6',
    'Google reviews': '128',
    'Company size signal': '15-30 employees',
    'Social-channel evidence': 'Last post 4 months ago; low engagement',
    'Social-gap classification': 'Weak social media presence',
    'Kerala link': i % 2 === 1 ? 'Yes - Kerala founder' : 'No',
    'Service fit /30': '25',
    'Social gap /25': '20',
    'SME fit /15': '13',
    'Market fit /15': '14',
    'Contactability /15': '13',
    'Total score': '85',
    'Priority': i <= 10 ? 'A' : i <= 20 ? 'B' : 'C',
    'Research confidence': 'High',
    'Recommended next action': 'Send WhatsApp + LinkedIn intro',
    'Lead status': 'Qualified',
    'Source URLs': `https://gulfhorizon${i}.com/about`,
    'Last verified': '2026-12-01',
    ...overrides,
  };
  return HEADERS.map((h) => values[h] ?? '');
}

async function setupWithSheet(rows: string[][], mode: 'solo' | 'team' = 'solo') {
  const env = await setup({ mode });
  env.google.sheets.set(`${HOPEPITOME_DEFAULTS.spreadsheetId}/Leads`, {
    headers: HEADERS,
    rows,
    editable: false,
  });
  return env;
}

describe('Hopepitome Google Sheets Lead Research Sync', () => {
  it('Test 1 & Test 2: initial import of 25 prospects + repeated sync skips unchanged rows with zero duplicates', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => makeRow(i + 1));
    const env = await setupWithSheet(rows);

    const r1 = await env.admin.post('/admin/integrations/hopepitome/sync', { initial: true });
    expect(r1.status).toBe(202);
    expect(r1.body.status).toBe('ok');
    expect(r1.body.stats).toMatchObject({
      totalSourceLeads: 25,
      created: 25,
      updated: 0,
      skipped: 0,
      possibleDuplicates: 0,
      failed: 0,
    });

    const leads = env.db.dump('leads');
    expect(leads).toHaveLength(25);
    const first = leads.find((l) => l.externalLeadId === 'HPT-001')!;
    expect(first).toBeTruthy();
    expect(first.company).toBe('Gulf Horizon 1 LLC');
    expect(first.country).toBe('Qatar');
    expect(first.qualificationScore).toBe(85);
    expect(first.leadPriority).toBe('A');
    expect(first.priorityLabel).toBe('High-priority prospect');
    expect(first.leadSource).toBe('Hopepitome Market Intelligence');
    expect(first.leadSourceChannel).toBe('Google Sheets');
    expect(first.campaign).toBe('Qatar & UAE Digital Marketing Prospecting');

    // Test 2 — Repeated synchronization without sheet changes
    const r2 = await env.admin.post('/admin/integrations/hopepitome/sync', {});
    expect(r2.status).toBe(202);
    expect(r2.body.stats).toMatchObject({
      totalSourceLeads: 25,
      created: 0,
      updated: 0,
      skipped: 25,
      failed: 0,
    });
    expect(env.db.dump('leads')).toHaveLength(25);
  });

  it('Test 3 & Test 4: new lead insertion + existing lead modification preserves CRM-owned fields', async () => {
    const rows = [makeRow(1), makeRow(2)];
    const env = await setupWithSheet(rows);

    await runHopepitomeSync(env.ctx, 'initial');
    const lead1Before = env.db.dump('leads').find((l) => l.externalLeadId === 'HPT-001')!;

    // Sales executive updates CRM-owned fields: stage -> contacted, adds sales notes
    await env.admin.post(`/leads/${lead1Before.id}/stage`, { stage: 'contacted' });
    await env.admin.patch(`/leads/${lead1Before.id}`, { notes: 'Called founder, interested in Q1 retainer' });

    // Sheet changes: email, Instagram URL, qualification evidence + adds HPT-003
    const sheet = env.google.sheets.get(`${HOPEPITOME_DEFAULTS.spreadsheetId}/Leads`)!;
    sheet.rows[0] = makeRow(1, {
      'Public business email': 'founder@gulfhorizon1.com',
      'Instagram / social URL': 'https://instagram.com/gulfhorizon1_official',
      'Qualification evidence': 'Updated evidence: launched new Doha branch',
    });
    sheet.rows.push(makeRow(3));

    const res = (await runHopepitomeSync(env.ctx, 'poll')) as { stats: { created: number; updated: number; skipped: number } };
    expect(res.stats).toMatchObject({ created: 1, updated: 1, skipped: 1 });
    expect(env.db.dump('leads')).toHaveLength(3);

    const lead1After = env.db.dump('leads').find((l) => l.externalLeadId === 'HPT-001')!;
    // Spreadsheet-owned fields updated
    expect(lead1After.email).toBe('founder@gulfhorizon1.com');
    expect(lead1After.instagramUrl).toBe('https://instagram.com/gulfhorizon1_official');
    expect(lead1After.qualificationEvidence).toBe('Updated evidence: launched new Doha branch');
    // CRM-owned fields preserved!
    expect(lead1After.stage).toBe('contacted');
    expect(lead1After.notes).toBe('Called founder, interested in Q1 retainer');
    expect(lead1After.ownerId).toBe(lead1Before.ownerId);
  });

  it('Test 5: duplicate detection flags potential duplicate by website+country without auto-creating', async () => {
    const rows = [makeRow(1)];
    const env = await setupWithSheet(rows);
    await runHopepitomeSync(env.ctx, 'initial');

    // Add a second record with different Lead ID but same website + country
    const sheet = env.google.sheets.get(`${HOPEPITOME_DEFAULTS.spreadsheetId}/Leads`)!;
    sheet.rows.push(makeRow(99, {
      'Lead ID': 'HPT-DUP-099',
      'Company': 'Gulf Horizon International',
      'Country': 'Qatar',
      'Website': 'https://gulfhorizon1.com/contact',
      'Public business phone': '+97455509999',
      'Public business email': 'other@gulfhorizon1.com',
    }));

    const res = (await runHopepitomeSync(env.ctx, 'poll')) as { stats: { created: number; possibleDuplicates: number } };
    expect(res.stats.created).toBe(0);
    expect(res.stats.possibleDuplicates).toBe(1);
    expect(env.db.dump('leads')).toHaveLength(1);
    expect(env.db.dump('hopepitomeDuplicates')).toHaveLength(1);
    expect(env.db.dump('leads')[0]!.duplicateReviewStatus).toBe('pending_review');
  });

  it('Test 6: failure recovery logs failure, leaves CRM untouched, and resumes when credentials recover', async () => {
    const env = await setupWithSheet([makeRow(1)]);
    await runHopepitomeSync(env.ctx, 'initial');
    expect(env.db.dump('leads')).toHaveLength(1);

    env.google.failAuth = true;
    const failedRes = (await runHopepitomeSync(env.ctx, 'poll')) as { status: string; error: string };
    expect(failedRes.status).toBe('failed');
    expect(failedRes.error).toContain('invalid_grant');
    expect(env.db.dump('leads')).toHaveLength(1);

    // Restore credentials and add new row
    env.google.failAuth = false;
    env.google.sheets.get(`${HOPEPITOME_DEFAULTS.spreadsheetId}/Leads`)!.rows.push(makeRow(2));
    const recovered = (await runHopepitomeSync(env.ctx, 'poll')) as { status: string; stats: { created: number } };
    expect(recovered.status).toBe('ok');
    expect(recovered.stats.created).toBe(1);
    expect(env.db.dump('leads')).toHaveLength(2);
  });

  it('Test 7: RBAC blocks non-admin users from integration config & protects webhook endpoint', async () => {
    const env = await setupWithSheet([makeRow(1)], 'team');
    const { agent: execAgent } = await env.createUser('hopepitome_exec', 'sales_exec');

    const getRes = await execAgent.get('/admin/integrations/hopepitome');
    expect(getRes.status).toBe(403);
    const patchRes = await execAgent.patch('/admin/integrations/hopepitome', { syncIntervalMinutes: 5 });
    expect(patchRes.status).toBe(403);
    const syncRes = await execAgent.post('/admin/integrations/hopepitome/sync', {});
    expect(syncRes.status).toBe(403);

    // Webhook without secret fails
    const hookFail = await request(env.app).post('/api/v1/hooks/hopepitome-sync').send({});
    expect(hookFail.status).toBe(401);
  });

  it('Intelligent qualification filters & partial failure isolation work end-to-end', async () => {
    const rows = [
      makeRow(1, { 'Priority': 'A - High priority', 'Country': 'Qatar', 'Kerala link': 'Verified Kerala office in Malappuram' }),
      makeRow(2, { 'Priority': 'A - High priority', 'Country': 'UAE', 'Kerala link': 'No verified Kerala link', 'Public business phone': '#ERROR!' }),
      makeRow(3, { 'Lead ID': '', 'Company': 'Broken Row Without ID' }), // invalid row
    ];
    const env = await setupWithSheet(rows);

    const res = (await runHopepitomeSync(env.ctx, 'initial')) as { status: string; stats: { created: number; invalid: number; failed: number } };
    expect(res.status).toBe('partial');
    expect(res.stats).toMatchObject({ created: 2, invalid: 1, failed: 1 });

    // #ERROR! phone formula should not be stored as phoneRaw
    const hpt2 = env.db.dump('leads').find((l) => l.externalLeadId === 'HPT-002')!;
    expect(hpt2.phone).toBeNull();
    expect(hpt2.phoneRaw).toBeNull();

    const qatarA = await env.admin.get('/leads?segment=high_priority_qatar');
    expect(qatarA.status).toBe(200);
    expect(qatarA.body.items).toHaveLength(1);
    expect(qatarA.body.items[0].externalLeadId).toBe('HPT-001');

    const uaeA = await env.admin.get('/leads?segment=high_priority_uae');
    expect(uaeA.status).toBe(200);
    expect(uaeA.body.items).toHaveLength(1);
    expect(uaeA.body.items[0].externalLeadId).toBe('HPT-002');

    const kerala = await env.admin.get('/leads?segment=kerala_connected');
    expect(kerala.body.items).toHaveLength(1);
    expect(kerala.body.items[0].externalLeadId).toBe('HPT-001');

    // Scheduled poller runs when due
    const polled = await pollHopepitomeSyncJob(env.ctx);
    expect(polled).toBe(0); // nextSyncAt is in the future right after sync
  });
});
