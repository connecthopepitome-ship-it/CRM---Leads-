import {
  DEFAULT_HOPEPITOME_MAPPING,
  HOPEPITOME_DEFAULTS,
  HOPEPITOME_FIELD_SPECS,
  SPREADSHEET_OWNED_FIELDS,
  extractRowByMapping,
  isTruthySignal,
  normalizeCompanyName,
  normalizeHopepitomeRow,
  type NormalizedHopepitomeLead,
} from '../../../../packages/domain/src/hopepitome';

export interface EdgeEnv {
  DB?: any;
  GOOGLE_SERVICE_ACCOUNT_CREDENTIALS?: string;
  LEAD_SYNC_SECRET?: string;
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function uid(prefix: string): string {
  return `${prefix}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else if (ch === '\n') {
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

async function getServiceAccountAccessToken(saJson: string): Promise<string | null> {
  try {
    const raw = saJson.trim();
    const parsed = JSON.parse(raw.startsWith('{') ? raw : atob(raw)) as { client_email?: string; private_key?: string; token_uri?: string };
    if (!parsed.client_email || !parsed.private_key) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
      iss: parsed.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      aud: parsed.token_uri || 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })}`;
    const pemBody = parsed.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s+/g, '');
    const keyBytes = Uint8Array.from(atob(pemBody), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('pkcs8', keyBytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
    const sig = btoa(String.fromCharCode(...new Uint8Array(sigBuf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const r = await fetch(parsed.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
    });
    const j = (await r.json()) as { access_token?: string };
    return j.access_token ?? null;
  } catch {
    return null;
  }
}

async function fetchSheetRows(spreadsheetId: string, worksheetName: string, range: string, env: EdgeEnv) {
  if (env.GOOGLE_SERVICE_ACCOUNT_CREDENTIALS) {
    const token = await getServiceAccountAccessToken(env.GOOGLE_SERVICE_ACCOUNT_CREDENTIALS);
    if (token) {
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${worksheetName}!${range}`)}`;
      const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (r.ok) {
        const j = (await r.json()) as { values?: string[][] };
        const vals = j.values ?? [];
        return { headers: (vals[0] ?? []).map((h) => String(h).trim()), rows: vals.slice(1).map((row) => row.map(String)) };
      }
    }
  }
  const params = new URLSearchParams({ tqx: 'out:csv', sheet: worksheetName, range });
  const r = await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?${params}`, { redirect: 'follow' });
  if (!r.ok) throw new Error(`Google Sheet fetch failed (${r.status})`);
  const text = await r.text();
  if (text.trimStart().startsWith('<!DOCTYPE') || text.trimStart().startsWith('<html')) {
    throw new Error('Sheet requires authentication — share with "Anyone with the link" or configure GOOGLE_SERVICE_ACCOUNT_CREDENTIALS');
  }
  const vals = parseCsv(text);
  return { headers: (vals[0] ?? []).map((h) => String(h).trim()), rows: vals.slice(1).map((row) => row.map(String)) };
}

function validateMapping(mapping: Record<string, string>, headers: string[]) {
  const headerLower = new Set(headers.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const missingRequired: string[] = [];
  const unknownColumns: string[] = [];
  for (const spec of HOPEPITOME_FIELD_SPECS) {
    const col = mapping[spec.crmField]?.trim();
    if (spec.required && !col) missingRequired.push(spec.label);
    else if (col && headers.length > 0 && !headerLower.has(col.toLowerCase())) unknownColumns.push(`${spec.label} (${col})`);
  }
  return { valid: missingRequired.length === 0 && unknownColumns.length === 0, missingRequired, unknownColumns };
}

async function ensureConfig(db: any) {
  let row = await db.prepare("SELECT * FROM hopepitome_config WHERE id = 'hopepitome_sheets'").first();
  if (!row) {
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT OR IGNORE INTO hopepitome_config (id, spreadsheet_id, worksheet_name, range, sync_enabled, sync_interval_minutes, mapping_json, status, next_sync_at, updated_at)
       VALUES ('hopepitome_sheets', ?, ?, ?, 1, 15, ?, 'idle', ?, ?)`,
    ).bind(HOPEPITOME_DEFAULTS.spreadsheetId, HOPEPITOME_DEFAULTS.worksheetName, HOPEPITOME_DEFAULTS.range, JSON.stringify(DEFAULT_HOPEPITOME_MAPPING), now, now).run();
    row = await db.prepare("SELECT * FROM hopepitome_config WHERE id = 'hopepitome_sheets'").first();
  }
  return {
    spreadsheetId: String(row.spreadsheet_id),
    worksheetName: String(row.worksheet_name),
    range: String(row.range),
    syncEnabled: Boolean(row.sync_enabled),
    syncIntervalMinutes: Number(row.sync_interval_minutes || 15),
    mapping: JSON.parse(row.mapping_json || '{}') as Record<string, string>,
    authMode: String(row.auth_mode || 'auto'),
    status: String(row.status || 'idle'),
    lastSyncAt: row.last_sync_at ?? null,
    lastSuccessAt: row.last_success_at ?? null,
    nextSyncAt: row.next_sync_at ?? null,
    lastError: row.last_error ?? null,
    consecutiveFailures: Number(row.consecutive_failures || 0),
    detectedHeaders: row.detected_headers_json ? JSON.parse(row.detected_headers_json) : [],
    lastRunStats: row.last_run_stats_json ? JSON.parse(row.last_run_stats_json) : null,
  };
}

function ownedFieldsForD1(n: NormalizedHopepitomeLead): Record<string, unknown> {
  return {
    name: n.name, company: n.company, normalizedCompany: n.normalizedCompany, country: n.country, city: n.city,
    industry: n.industry, servicesRequired: n.servicesRequired, qualificationEvidence: n.qualificationEvidence,
    phone: n.phone, phoneRaw: n.phoneRaw, phoneValid: n.phoneValid, additionalPhones: n.additionalPhones,
    email: n.email, additionalEmails: n.additionalEmails, websiteUrl: n.websiteUrl, websiteDomain: n.websiteDomain,
    linkedinUrl: n.linkedinUrl, instagramUrl: n.instagramUrl, googleRating: n.googleRating, googleReviewCount: n.googleReviewCount,
    companySize: n.companySize, socialMediaAuditNotes: n.socialMediaAuditNotes, digitalMarketingOpportunity: n.digitalMarketingOpportunity,
    keralaConnection: n.keralaConnection, keralaConnected: n.keralaConnected, serviceFitScore: n.serviceFitScore,
    socialGapScore: n.socialGapScore, smeFitScore: n.smeFitScore, marketFitScore: n.marketFitScore,
    contactabilityScore: n.contactabilityScore, qualificationScore: n.qualificationScore, leadPriority: n.leadPriority,
    priorityLabel: n.priorityLabel, researchConfidence: n.researchConfidence, recommendedAction: n.recommendedAction,
    sourceLeadStatus: n.sourceLeadStatus, researchSources: n.researchSources, lastVerifiedDate: n.lastVerifiedDate,
    targetMarket: n.targetMarket, preferredServicePackage: n.preferredServicePackage,
  };
}

export async function runHopepitomeD1Sync(db: any, env: EdgeEnv, trigger: 'manual' | 'initial' | 'poll' | 'webhook') {
  const cfg = await ensureConfig(db);
  const now = new Date();
  const nowIso = now.toISOString();
  const lock = await db.prepare("SELECT * FROM sync_locks WHERE id = 'hopepitome_sheets'").first();
  if (lock && new Date(lock.expires_at) > now) return { skipped: 'already_running' };
  const runId = uid('hrun_');
  const lockExp = new Date(now.getTime() + 120_000).toISOString();
  await db.prepare("INSERT OR REPLACE INTO sync_locks (id, holder, expires_at) VALUES ('hopepitome_sheets', ?, ?)").bind(runId, lockExp).run();

  const stats = { totalSourceLeads: 0, created: 0, updated: 0, skipped: 0, possibleDuplicates: 0, invalid: 0, failed: 0 };
  const log = async (e: { externalLeadId?: string | null; leadId?: string | null; companyName?: string | null; operation: string; reason: string; errorDetails?: string | null }) => {
    await db.prepare(
      "INSERT INTO hopepitome_sync_logs (id, sync_run_id, external_lead_id, lead_id, company_name, operation, reason, error_details, retries, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
    ).bind(uid('hlog_'), runId, e.externalLeadId ?? null, e.leadId ?? null, e.companyName ?? null, e.operation, e.reason, e.errorDetails ?? null, new Date().toISOString()).run();
  };

  const finish = async (status: string, error: string | null = null, detectedHeaders?: string[]) => {
    const endedAt = new Date().toISOString();
    const nextSyncAt = new Date(Date.now() + Math.max(1, cfg.syncIntervalMinutes) * 60_000).toISOString();
    const failCount = status === 'failed' ? cfg.consecutiveFailures + 1 : 0;
    await db.prepare("INSERT INTO hopepitome_sync_runs (id, trigger, started_at, ended_at, status, error, retries, stats_json) VALUES (?, ?, ?, ?, ?, ?, 0, ?)").bind(runId, trigger, nowIso, endedAt, status, error, JSON.stringify(stats)).run();
    await db.prepare(
      "UPDATE hopepitome_config SET status = ?, last_sync_at = ?, last_success_at = ?, next_sync_at = ?, last_error = ?, consecutive_failures = ?, detected_headers_json = ?, last_run_stats_json = ?, updated_at = ? WHERE id = 'hopepitome_sheets'",
    ).bind(status, endedAt, status === 'ok' || status === 'partial' ? endedAt : cfg.lastSuccessAt, nextSyncAt, error, failCount, JSON.stringify(detectedHeaders ?? cfg.detectedHeaders), JSON.stringify(stats), endedAt).run();
    await db.prepare("DELETE FROM sync_locks WHERE id = 'hopepitome_sheets'").run();
    return { runId, status, error, stats };
  };

  let sheet: { headers: string[]; rows: string[][] };
  try {
    sheet = await fetchSheetRows(cfg.spreadsheetId, cfg.worksheetName, cfg.range, env);
  } catch (e) {
    const msg = (e as Error).message;
    await log({ operation: 'Failed', reason: 'SHEET_FETCH_FAILED', errorDetails: msg });
    return finish('failed', msg);
  }

  const check = validateMapping(cfg.mapping, sheet.headers);
  if (!check.valid) {
    const msg = [...check.missingRequired, ...check.unknownColumns].join('; ');
    await log({ operation: 'Failed', reason: 'HEADER_MAPPING_INVALID', errorDetails: msg });
    return finish('mapping_attention', msg, sheet.headers);
  }

  const { results: existingLeads } = await db.prepare('SELECT id, name, company, phone, email, data_json, version FROM leads WHERE deleted_at IS NULL').all();
  const byExtId = new Map<string, any>();
  for (const row of existingLeads || []) {
    let extra: any = {};
    try { extra = row.data_json ? JSON.parse(row.data_json) : {}; } catch {}
    if (extra.externalLeadId) byExtId.set(String(extra.externalLeadId), { ...row, extra });
  }

  for (const [idx, row] of sheet.rows.entries()) {
    if (!row.some((c) => String(c ?? '').trim())) continue;
    stats.totalSourceLeads++;
    const rowNumber = idx + 2;
    const raw = extractRowByMapping(sheet.headers, row, cfg.mapping);
    const norm = normalizeHopepitomeRow(raw);
    if (!norm.ok) {
      stats.invalid++; stats.failed++;
      await log({ externalLeadId: raw.externalLeadId || null, companyName: raw.company || null, operation: 'Failed', reason: norm.reason, errorDetails: `Row ${rowNumber}: ${norm.reason}` });
      continue;
    }

    const n = norm.data;
    const owned = ownedFieldsForD1(n);
    const sourceHash = await sha256Hex(JSON.stringify(owned));
    const existing = byExtId.get(n.externalLeadId);

    if (existing) {
      if (existing.extra.sourceHash === sourceHash) {
        stats.skipped++;
        await log({ externalLeadId: n.externalLeadId, leadId: existing.id, companyName: n.company, operation: 'Skipped', reason: 'UNCHANGED' });
        continue;
      }
      const nextExtra = { ...existing.extra };
      for (const f of SPREADSHEET_OWNED_FIELDS) if (f in owned) nextExtra[f] = owned[f];
      nextExtra.sourceHash = sourceHash;
      nextExtra.sourceRowReference = `Row ${rowNumber}`;
      nextExtra.lastSyncedAt = new Date().toISOString();
      nextExtra.syncStatus = 'synced';
      await db.prepare('UPDATE leads SET name = ?, company = ?, phone = ?, email = ?, city = ?, data_json = ?, updated_at = ?, version = version + 1 WHERE id = ?')
        .bind(n.name, n.company, n.phone, n.email, n.city, JSON.stringify(nextExtra), nextExtra.lastSyncedAt, existing.id).run();
      stats.updated++;
      await log({ externalLeadId: n.externalLeadId, leadId: existing.id, companyName: n.company, operation: 'Updated', reason: n.warnings.length ? `UPDATED_WITH_WARNINGS:${n.warnings.join(',')}` : 'SOURCE_CHANGED' });
      continue;
    }

    // Duplicate detection (priority 2-4)
    let dup: { id: string; company: string; reason: string } | null = null;
    for (const ex of existingLeads || []) {
      let exExtra: any = {};
      try { exExtra = ex.data_json ? JSON.parse(ex.data_json) : {}; } catch {}
      const exComp = normalizeCompanyName(ex.company || ex.name);
      const exCountry = String(exExtra.country || '').trim().toLowerCase();
      const inCountry = String(n.country || '').trim().toLowerCase();
      if (exComp && n.normalizedCompany && exComp === n.normalizedCompany && exCountry === inCountry) {
        if ((n.websiteDomain && exExtra.websiteDomain === n.websiteDomain) || !n.websiteDomain || !exExtra.websiteDomain) {
          dup = { id: ex.id, company: ex.company || ex.name, reason: 'company_country_domain' }; break;
        }
      }
      if (n.email && ex.email && String(ex.email).toLowerCase() === n.email) { dup = { id: ex.id, company: ex.company || ex.name, reason: 'email' }; break; }
      if (n.phone && ex.phone && String(ex.phone) === n.phone) { dup = { id: ex.id, company: ex.company || ex.name, reason: 'phone' }; break; }
    }
    if (dup) {
      stats.possibleDuplicates++; stats.skipped++;
      await db.prepare('INSERT INTO hopepitome_duplicates (id, sync_run_id, external_lead_id, company_name, matched_lead_id, matched_company, match_reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('hdup_'), runId, n.externalLeadId, n.company, dup.id, dup.company, dup.reason, 'pending_review', new Date().toISOString()).run();
      await log({ externalLeadId: n.externalLeadId, leadId: dup.id, companyName: n.company, operation: 'Skipped', reason: 'POSSIBLE_DUPLICATE', errorDetails: `Matched ${dup.id} via ${dup.reason}` });
      continue;
    }

    const leadId = `L-${String((existingLeads?.length || 0) + stats.created + 1).padStart(6, '0')}-${uid('').slice(0, 4)}`;
    const syncNow = new Date().toISOString();
    const dataJson = {
      ...owned,
      externalLeadId: n.externalLeadId,
      leadSource: HOPEPITOME_DEFAULTS.leadSource,
      leadSourceChannel: HOPEPITOME_DEFAULTS.leadSourceChannel,
      campaign: HOPEPITOME_DEFAULTS.campaign,
      serviceProvider: HOPEPITOME_DEFAULTS.serviceProvider,
      businessSegment: HOPEPITOME_DEFAULTS.businessSegment,
      sourceSpreadsheetId: cfg.spreadsheetId,
      sourceWorksheet: cfg.worksheetName,
      sourceRowReference: `Row ${rowNumber}`,
      sourceLastUpdated: n.lastVerifiedDate ?? syncNow,
      lastSyncedAt: syncNow,
      syncStatus: 'synced',
      sourceHash,
      duplicateReviewStatus: 'none',
    };
    await db.prepare(
      `INSERT INTO leads (id, name, company, phone, email, city, stage, sla_status, sla_due_at, data_json, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, 'new', 'pending', ?, ?, ?, ?, 1)`,
    ).bind(leadId, n.name, n.company, n.phone, n.email, n.city, new Date(Date.now() + 900_000).toISOString(), JSON.stringify(dataJson), syncNow, syncNow).run();
    stats.created++;
    await log({
      externalLeadId: n.externalLeadId,
      leadId,
      companyName: n.company,
      operation: 'Created',
      reason: n.warnings.length ? `CREATED_WITH_WARNINGS:${n.warnings.join(',')}` : 'NEW_PROSPECT',
    });
  }

  return finish(stats.failed > 0 ? 'partial' : 'ok', null, sheet.headers);
}

export async function backfillHopepitomeD1Leads(db: any): Promise<{ processed: number; cleanedPhones: number; updatedKerala: number }> {
  const { results } = await db.prepare('SELECT id, phone, email, data_json FROM leads WHERE deleted_at IS NULL').all();
  let processed = 0; let cleanedPhones = 0; let updatedKerala = 0;
  for (const row of results || []) {
    let extra: any = {};
    try { extra = row.data_json ? JSON.parse(row.data_json) : {}; } catch {}
    if (!extra.externalLeadId) continue;
    processed++;
    const nextKerala = isTruthySignal(extra.keralaConnection);
    if (extra.keralaConnected !== nextKerala) updatedKerala++;
    extra.keralaConnected = nextKerala;

    let nextPhone = row.phone;
    if (nextPhone && /^#(ERROR!|N\/A|VALUE!|REF!|NAME\?|DIV\/0!|NUM!|NULL!|SPILL!|CALC!)$/i.test(String(nextPhone).trim())) {
      nextPhone = null;
      extra.phone = null;
      extra.phoneRaw = null;
      extra.phoneValid = false;
      cleanedPhones++;
    }
    await db.prepare('UPDATE leads SET phone = ?, data_json = ? WHERE id = ?').bind(nextPhone, JSON.stringify(extra), row.id).run();
  }
  return { processed, cleanedPhones, updatedKerala };
}

export async function scheduledHopepitomeSync(db: any, env: EdgeEnv) {
  if (!db) return;
  const cfg = await ensureConfig(db);
  if (!cfg.syncEnabled || cfg.status === 'mapping_attention') return;
  if (cfg.nextSyncAt && cfg.nextSyncAt > new Date().toISOString()) return;
  await runHopepitomeD1Sync(db, env, 'poll');
}

export async function handleHopepitomeEdge(request: Request, db: any, env: EdgeEnv, path: string, method: string, authUser: any): Promise<Response | null> {
  if (path === '/hooks/hopepitome-sync' && method === 'POST') {
    const secret = env.LEAD_SYNC_SECRET;
    const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!secret || bearer !== secret) return jsonRes({ status: 401, code: 'SIGNATURE_INVALID', error: 'Invalid sync secret' }, 401);
    const out = await runHopepitomeD1Sync(db, env, 'webhook');
    return jsonRes(out, 202);
  }
  if (!path.startsWith('/admin/integrations/hopepitome')) return null;
  if (!authUser) return jsonRes({ status: 401, error: 'Unauthorized' }, 401);

  if (path === '/admin/integrations/hopepitome' && method === 'GET') {
    const cfg = await ensureConfig(db);
    const [{ results: runs }, { results: logs }, { results: duplicates }, countRow] = await Promise.all([
      db.prepare('SELECT * FROM hopepitome_sync_runs ORDER BY started_at DESC LIMIT 10').all(),
      db.prepare('SELECT * FROM hopepitome_sync_logs ORDER BY timestamp DESC LIMIT 30').all(),
      db.prepare("SELECT * FROM hopepitome_duplicates WHERE status = 'pending_review' ORDER BY created_at DESC LIMIT 20").all(),
      db.prepare("SELECT COUNT(*) as cnt FROM leads WHERE deleted_at IS NULL AND json_extract(data_json, '$.externalLeadId') IS NOT NULL").first(),
    ]);
    return jsonRes({
      config: { ...cfg, hasServiceAccount: Boolean(env.GOOGLE_SERVICE_ACCOUNT_CREDENTIALS), hasSyncSecret: Boolean(env.LEAD_SYNC_SECRET) },
      fieldSpecs: HOPEPITOME_FIELD_SPECS,
      mappingCheck: validateMapping(cfg.mapping, cfg.detectedHeaders),
      totalImported: Number(countRow?.cnt || 0),
      runs: (runs || []).map((r: any) => ({ ...r, stats: r.stats_json ? JSON.parse(r.stats_json) : null })),
      logs: (logs || []).map((l: any) => ({ id: l.id, syncRunId: l.sync_run_id, externalLeadId: l.external_lead_id, leadId: l.lead_id, companyName: l.company_name, operation: l.operation, reason: l.reason, errorDetails: l.error_details, retries: l.retries, timestamp: l.timestamp })),
      duplicates: (duplicates || []).map((d: any) => ({ id: d.id, externalLeadId: d.external_lead_id, companyName: d.company_name, matchedLeadId: d.matched_lead_id, matchedCompany: d.matched_company, matchReason: d.match_reason, createdAt: d.created_at })),
    });
  }

  if (authUser.role !== 'admin') return jsonRes({ status: 403, error: 'Forbidden' }, 403);

  if (path === '/admin/integrations/hopepitome' && method === 'PATCH') {
    const body = (await request.json().catch(() => ({}))) as any;
    const cur = await ensureConfig(db);
    const next = { ...cur, ...body, mapping: body.mapping ? { ...cur.mapping, ...body.mapping } : cur.mapping };
    await db.prepare(
      "UPDATE hopepitome_config SET spreadsheet_id = ?, worksheet_name = ?, range = ?, sync_enabled = ?, sync_interval_minutes = ?, mapping_json = ?, status = 'idle', updated_at = ? WHERE id = 'hopepitome_sheets'",
    ).bind(next.spreadsheetId, next.worksheetName, next.range, next.syncEnabled ? 1 : 0, Number(next.syncIntervalMinutes || 15), JSON.stringify(next.mapping), new Date().toISOString()).run();
    return jsonRes({ config: next });
  }

  if (path === '/admin/integrations/hopepitome/preview' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as any;
    const cur = await ensureConfig(db);
    const sheet = await fetchSheetRows(body.spreadsheetId || cur.spreadsheetId, body.worksheetName || cur.worksheetName, body.range || cur.range, env);
    const mappingCheck = validateMapping(body.mapping || cur.mapping, sheet.headers);
    await db.prepare("UPDATE hopepitome_config SET detected_headers_json = ?, updated_at = ? WHERE id = 'hopepitome_sheets'").bind(JSON.stringify(sheet.headers), new Date().toISOString()).run();
    return jsonRes({ headers: sheet.headers, rows: sheet.rows.slice(0, 5), totalRows: sheet.rows.filter((x) => x.some((c) => c.trim())).length, mappingCheck });
  }

  if (path === '/admin/integrations/hopepitome/sync' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as any;
    return jsonRes(await runHopepitomeD1Sync(db, env, body.initial ? 'initial' : 'manual'), 202);
  }

  if (path === '/admin/integrations/hopepitome/backfill' && method === 'POST') {
    return jsonRes(await backfillHopepitomeD1Leads(db));
  }

  if (path === '/admin/integrations/hopepitome/logs' && method === 'GET') {
    const u = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(u.searchParams.get('limit') || 30)));
    const offset = Math.max(0, Number(u.searchParams.get('cursor') || 0));
    const syncRunId = u.searchParams.get('syncRunId');
    const operation = u.searchParams.get('operation');
    const where: string[] = [];
    const params: any[] = [];
    if (syncRunId) { where.push('sync_run_id = ?'); params.push(syncRunId); }
    if (operation) { where.push('operation = ?'); params.push(operation); }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const { results } = await db.prepare(`SELECT * FROM hopepitome_sync_logs ${whereSql} ORDER BY timestamp DESC LIMIT ? OFFSET ?`).bind(...params, limit + 1, offset).all();
    const hasMore = (results || []).length > limit;
    const items = (results || []).slice(0, limit).map((l: any) => ({ id: l.id, syncRunId: l.sync_run_id, externalLeadId: l.external_lead_id, leadId: l.lead_id, companyName: l.company_name, operation: l.operation, reason: l.reason, errorDetails: l.error_details, retries: l.retries, timestamp: l.timestamp }));
    return jsonRes({ items, nextCursor: hasMore ? String(offset + limit) : null });
  }

  return jsonRes({ status: 404, error: 'Not found' }, 404);
}
