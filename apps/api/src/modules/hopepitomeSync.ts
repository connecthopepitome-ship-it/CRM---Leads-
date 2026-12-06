import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import {
  DEFAULT_HOPEPITOME_MAPPING,
  HOPEPITOME_DEFAULTS,
  HOPEPITOME_FIELD_SPECS,
  SPREADSHEET_OWNED_FIELDS,
  addBusinessMinutes,
  extractRowByMapping,
  normalizeCompanyName,
  normalizeHopepitomeRow,
  pickOwner,
  searchTokens,
  type AssignmentRule,
  type NormalizedHopepitomeLead,
} from '@ss/domain';
import { HopepitomeSyncConfigPatchBody } from '@ss/contracts';
import type { Ctx } from '../context.js';
import type { Doc, Tx } from '../db/types.js';
import { fail } from '../http/errors.js';
import { authn, info, P, paging, rateLimit, requirePerm } from '../http/pipeline.js';
import { audit, getSettings, newId, nextCode, notify, nowIso, sha256, type ReqInfo } from '../shared/core.js';
import { GoogleAuthError, type SheetData } from '../shared/google.js';
import { actor, addActivity } from '../shared/records.js';
import { masterItems } from './masters.js';

export interface HopepitomeSyncConfig {
  spreadsheetId: string;
  worksheetName: string;
  range: string;
  syncEnabled: boolean;
  syncIntervalMinutes: number;
  mapping: Record<string, string>;
  authMode: 'service_account' | 'oauth' | 'auto';
  status: string;
  lastSyncAt: string | null;
  lastSuccessAt: string | null;
  nextSyncAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  detectedHeaders?: string[];
  lastRunStats?: HopepitomeRunStats | null;
}

export interface HopepitomeRunStats {
  totalSourceLeads: number;
  created: number;
  updated: number;
  skipped: number;
  possibleDuplicates: number;
  invalid: number;
  failed: number;
}

const INTEGRATION_ID = 'hopepitome_sheets';
const LOCK_ID = 'hopepitome_sheets';

export async function getHopepitomeConfig(ctx: Ctx): Promise<HopepitomeSyncConfig> {
  const saved = await ctx.db.get('integrations', INTEGRATION_ID);
  return {
    spreadsheetId: String(saved?.spreadsheetId || ctx.cfg.googleSheetsSpreadsheetId || HOPEPITOME_DEFAULTS.spreadsheetId),
    worksheetName: String(saved?.worksheetName || ctx.cfg.googleSheetsWorksheetName || HOPEPITOME_DEFAULTS.worksheetName),
    range: String(saved?.range || ctx.cfg.googleSheetsRange || HOPEPITOME_DEFAULTS.range),
    syncEnabled: saved?.syncEnabled !== undefined ? Boolean(saved.syncEnabled) : ctx.cfg.googleSheetsSyncEnabled,
    syncIntervalMinutes: Number(saved?.syncIntervalMinutes || ctx.cfg.googleSheetsSyncIntervalMinutes || 15),
    mapping: (saved?.mapping as Record<string, string>) ?? { ...DEFAULT_HOPEPITOME_MAPPING },
    authMode: ((saved?.authMode as string) || 'auto') as HopepitomeSyncConfig['authMode'],
    status: String(saved?.status || 'idle'),
    lastSyncAt: (saved?.lastSyncAt as string) ?? null,
    lastSuccessAt: (saved?.lastSuccessAt as string) ?? null,
    nextSyncAt: (saved?.nextSyncAt as string) ?? null,
    lastError: (saved?.lastError as string) ?? null,
    consecutiveFailures: Number(saved?.consecutiveFailures ?? 0),
    detectedHeaders: (saved?.detectedHeaders as string[]) ?? [],
    lastRunStats: (saved?.lastRunStats as HopepitomeRunStats) ?? null,
  };
}

export function validateHopepitomeMapping(mapping: Record<string, string>, headers: string[]) {
  const headerLower = new Set(headers.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const missingRequired: string[] = [];
  const unknownColumns: string[] = [];

  for (const spec of HOPEPITOME_FIELD_SPECS) {
    const col = mapping[spec.crmField]?.trim();
    if (spec.required && !col) {
      missingRequired.push(spec.label);
    } else if (col && headers.length > 0 && !headerLower.has(col.toLowerCase())) {
      unknownColumns.push(`${spec.label} (${col})`);
    }
  }
  return {
    valid: missingRequired.length === 0 && unknownColumns.length === 0,
    missingRequired,
    unknownColumns,
  };
}

export function hopepitomeLeadTokens(l: Record<string, unknown>): string[] {
  return searchTokens({
    names: [
      l.name as string,
      l.company as string,
      l.country as string,
      l.city as string,
      l.industry as string,
      l.servicesRequired as string,
      l.digitalMarketingOpportunity as string,
      l.keralaConnection as string,
      l.websiteDomain as string,
      l.leadPriority as string,
    ],
    phones: [l.phone as string, l.phoneRaw as string],
    emails: [l.email as string],
    codes: [l.id as string, l.externalLeadId as string],
  });
}

function buildSpreadsheetOwnedPatch(n: NormalizedHopepitomeLead): Record<string, unknown> {
  return {
    name: n.name,
    company: n.company,
    normalizedCompany: n.normalizedCompany,
    country: n.country,
    city: n.city,
    industry: n.industry,
    servicesRequired: n.servicesRequired,
    qualificationEvidence: n.qualificationEvidence,
    phone: n.phone,
    phoneRaw: n.phoneRaw,
    phoneValid: n.phoneValid,
    additionalPhones: n.additionalPhones,
    email: n.email,
    additionalEmails: n.additionalEmails,
    websiteUrl: n.websiteUrl,
    websiteDomain: n.websiteDomain,
    linkedinUrl: n.linkedinUrl,
    instagramUrl: n.instagramUrl,
    googleRating: n.googleRating,
    googleReviewCount: n.googleReviewCount,
    companySize: n.companySize,
    socialMediaAuditNotes: n.socialMediaAuditNotes,
    digitalMarketingOpportunity: n.digitalMarketingOpportunity,
    keralaConnection: n.keralaConnection,
    keralaConnected: n.keralaConnected,
    serviceFitScore: n.serviceFitScore,
    socialGapScore: n.socialGapScore,
    smeFitScore: n.smeFitScore,
    marketFitScore: n.marketFitScore,
    contactabilityScore: n.contactabilityScore,
    qualificationScore: n.qualificationScore,
    leadPriority: n.leadPriority,
    priorityLabel: n.priorityLabel,
    researchConfidence: n.researchConfidence,
    recommendedAction: n.recommendedAction,
    sourceLeadStatus: n.sourceLeadStatus,
    researchSources: n.researchSources,
    lastVerifiedDate: n.lastVerifiedDate,
    targetMarket: n.targetMarket,
    preferredServicePackage: n.preferredServicePackage,
  };
}

function isTransientError(err: unknown): boolean {
  if (err instanceof GoogleAuthError) return false;
  const msg = String((err as Error)?.message ?? '').toLowerCase();
  return msg.includes('429') || msg.includes('rate') || msg.includes('timeout') || msg.includes('econnreset') || msg.includes('unavailable') || msg.includes('network');
}

async function readSheetWithRetry(
  ctx: Ctx,
  spreadsheetId: string,
  worksheetName: string,
  range: string,
  maxRetries = 3,
): Promise<{ sheet: SheetData; retries: number }> {
  let retries = 0;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const sheet = await ctx.google.readSheet(spreadsheetId, worksheetName, 1, range);
      return { sheet, retries };
    } catch (e) {
      if (attempt < maxRetries && isTransientError(e)) {
        retries++;
        const delayMs = ctx.cfg.env === 'test' ? 5 : 250 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw e;
    }
  }
  throw new Error('Unreachable');
}

async function findPotentialDuplicate(
  t: Tx,
  n: NormalizedHopepitomeLead,
): Promise<{ lead: Doc; reason: string } | null> {
  // Priority 2: Normalized company name + country + website domain
  const allLeads = await t.query('leads', { limit: 10_000 });
  for (const existing of allLeads.items) {
    if (existing.deletedAt || existing.stage === 'merged') continue;
    const exCompany = normalizeCompanyName(String(existing.company || existing.name || ''));
    const exCountry = String(existing.country || '').trim().toLowerCase();
    const inCountry = String(n.country || '').trim().toLowerCase();
    const exDomain = existing.websiteDomain ? String(existing.websiteDomain).toLowerCase() : null;

    if (exCompany && n.normalizedCompany && exCompany === n.normalizedCompany && exCountry === inCountry) {
      if (n.websiteDomain && exDomain && n.websiteDomain === exDomain) {
        return { lead: existing, reason: 'company_country_domain' };
      }
      if (!n.websiteDomain || !exDomain) {
        return { lead: existing, reason: 'company_country' };
      }
    }
    if (n.websiteDomain && exDomain && n.websiteDomain === exDomain && exCountry === inCountry) {
      return { lead: existing, reason: 'website_country' };
    }
  }

  // Priority 3: Business email
  if (n.email) {
    const keyDoc = await t.get('contactKeys', `e:${n.email}`);
    if (keyDoc?.leadId) {
      const l = await t.get('leads', String(keyDoc.leadId));
      if (l && !l.deletedAt) return { lead: l, reason: 'email' };
    }
  }

  // Priority 4: Business phone
  if (n.phone) {
    const keyDoc = await t.get('contactKeys', `p:${n.phone}`);
    if (keyDoc?.leadId) {
      const l = await t.get('leads', String(keyDoc.leadId));
      if (l && !l.deletedAt) return { lead: l, reason: 'phone' };
    }
  }

  return null;
}

async function pickLeadOwner(ctx: Ctx, t: Tx, n: NormalizedHopepitomeLead, fallbackUserId: string): Promise<string> {
  const settings = await getSettings(ctx, t);
  const users = (await t.query('users', { where: [['status', '==', 'active']], limit: 200 })).items.filter(
    (u) => !u.isSupport && ['sales_exec', 'sales_manager', 'admin'].includes(String(u.role)),
  );
  if (!users.length) return fallbackUserId;
  const territories = settings.mode.mode === 'team' ? await masterItems(ctx, 'territories') : [];
  const rules: AssignmentRule[] = territories.map((m) => ({
    id: m.id,
    type: 'territory',
    ...(m.data as object),
    userIds: (m.data as { userIds?: string[] }).userIds ?? [],
  }));
  const state = (await t.get('leads_meta', 'assign')) ?? { lastIndexByRule: {} };
  const res = pickOwner({
    mode: settings.mode.mode,
    soloUserId: settings.mode.soloUserId ?? users.find((u) => u.role === 'admin')?.id ?? fallbackUserId,
    defaultOwnerId: settings.assignment.defaultOwnerId ?? users.find((u) => u.role === 'admin')?.id ?? fallbackUserId,
    strategy: settings.assignment.strategy,
    rules,
    users: users
      .filter((u) => u.role !== 'admin' || settings.mode.mode === 'solo' || users.length === 1)
      .map((u) => ({ id: u.id, active: true, openLeads: 0 })),
    lastIndexByRule: (state.lastIndexByRule as Record<string, number>) ?? {},
    lead: { city: n.city, sourceId: 'hopepitome_sheets' },
  });
  t.set('leads_meta', 'assign', { lastIndexByRule: res.lastIndexByRule });
  return res.ownerId;
}

export async function runHopepitomeSync(
  ctx: Ctx,
  trigger: 'manual' | 'initial' | 'poll' | 'webhook',
  ri: ReqInfo = { principal: null, actorOverride: 'system' },
) {
  const cfg = await getHopepitomeConfig(ctx);
  const now = ctx.clock.now();
  const leaseOk = await ctx.db.tx(async (t) => {
    const lock = await t.get('syncLocks', LOCK_ID);
    if (lock && new Date(String(lock.expiresAt)) > now) return false;
    t.set('syncLocks', LOCK_ID, { holder: newId('hrun_'), expiresAt: new Date(now.getTime() + 120_000).toISOString() });
    return true;
  });
  if (!leaseOk) return { skipped: 'already_running' as const };

  const runId = newId('hrun_');
  const stats: HopepitomeRunStats = {
    totalSourceLeads: 0,
    created: 0,
    updated: 0,
    skipped: 0,
    possibleDuplicates: 0,
    invalid: 0,
    failed: 0,
  };
  let retries = 0;

  const writeLog = (
    t: Tx,
    entry: {
      externalLeadId?: string | null;
      leadId?: string | null;
      companyName?: string | null;
      operation: 'Created' | 'Updated' | 'Skipped' | 'Failed';
      reason: string;
      errorDetails?: string | null;
      retries?: number;
    },
  ) => {
    t.create('hopepitomeSyncLogs', newId('hlog_'), {
      syncRunId: runId,
      externalLeadId: entry.externalLeadId ?? null,
      leadId: entry.leadId ?? null,
      companyName: entry.companyName ?? null,
      operation: entry.operation,
      reason: entry.reason,
      errorDetails: entry.errorDetails ?? null,
      retries: entry.retries ?? 0,
      timestamp: nowIso(ctx),
    });
  };

  const finish = async (status: 'ok' | 'partial' | 'mapping_attention' | 'failed', error: string | null = null, detectedHeaders?: string[]) => {
    const endedAt = nowIso(ctx);
    const consecutiveFailures = status === 'failed' ? cfg.consecutiveFailures + 1 : 0;
    const nextSyncAt = new Date(ctx.clock.now().getTime() + Math.max(1, cfg.syncIntervalMinutes) * 60_000).toISOString();
    await ctx.db.tx(async (t) => {
      t.set('hopepitomeSyncRuns', runId, {
        id: runId,
        trigger,
        startedAt: now.toISOString(),
        endedAt,
        status,
        error,
        retries,
        stats,
      });
      t.set('integrations', INTEGRATION_ID, {
        ...cfg,
        status,
        lastSyncAt: endedAt,
        lastSuccessAt: status === 'ok' || status === 'partial' ? endedAt : cfg.lastSuccessAt,
        nextSyncAt,
        lastError: error,
        consecutiveFailures,
        detectedHeaders: detectedHeaders ?? cfg.detectedHeaders ?? [],
        lastRunStats: stats,
        updatedAt: endedAt,
      });
      t.delete('syncLocks', LOCK_ID);
      if (status === 'failed' || status === 'mapping_attention') {
        notify(ctx, t, await usersWithRoleFallback(ctx, 'admin'), 'N-010', `Hopepitome Sheet sync ${status}: ${error ?? 'check mapping'}`, '/settings/hopepitome', []);
      }
    });
    return { runId, status, error, retries, stats };
  };

  let sheet: SheetData;
  try {
    const res = await readSheetWithRetry(ctx, cfg.spreadsheetId, cfg.worksheetName, cfg.range);
    sheet = res.sheet;
    retries = res.retries;
  } catch (e) {
    const msg = (e as Error).message || 'Failed to read Google Sheet';
    await ctx.db.tx(async (t) => {
      writeLog(t, { operation: 'Failed', reason: e instanceof GoogleAuthError ? 'GOOGLE_AUTH_FAILED' : 'SHEET_FETCH_FAILED', errorDetails: msg, retries });
    });
    return finish('failed', msg);
  }

  const validation = validateHopepitomeMapping(cfg.mapping, sheet.headers);
  if (!validation.valid) {
    const msg = [
      validation.missingRequired.length ? `Missing required mapping: ${validation.missingRequired.join(', ')}` : '',
      validation.unknownColumns.length ? `Missing sheet headers: ${validation.unknownColumns.join(', ')}` : '',
    ].filter(Boolean).join('; ');
    await ctx.db.tx(async (t) => {
      writeLog(t, { operation: 'Failed', reason: 'HEADER_MAPPING_INVALID', errorDetails: msg, retries });
    });
    return finish('mapping_attention', msg, sheet.headers);
  }

  const sources = await masterItems(ctx, 'leadSources');
  const sourceId = sources.find((s) => s.key === 'sheet' || s.key === 'hopepitome')?.id ?? 'hopepitome_sheets';
  const settings = await getSettings(ctx);
  const who = actor(ri.principal);

  for (const [idx, row] of sheet.rows.entries()) {
    if (!row.some((c) => String(c ?? '').trim())) continue;
    stats.totalSourceLeads++;
    const rowNumber = idx + 2;
    const raw = extractRowByMapping(sheet.headers, row, cfg.mapping);
    const norm = normalizeHopepitomeRow(raw);

    if (!norm.ok) {
      stats.invalid++;
      stats.failed++;
      await ctx.db.tx(async (t) => {
        writeLog(t, {
          externalLeadId: raw.externalLeadId || null,
          companyName: raw.company || null,
          operation: 'Failed',
          reason: norm.reason,
          errorDetails: `Row ${rowNumber}: ${norm.reason}`,
        });
      });
      continue;
    }

    const n = norm.data;
    const ownedPayload = buildSpreadsheetOwnedPatch(n);
    const sourceHash = sha256(JSON.stringify(ownedPayload));

    try {
      await ctx.db.tx(async (t) => {
        const extKey = await t.get('externalLeadKeys', n.externalLeadId);
        if (extKey?.leadId) {
          const existing = await t.get('leads', String(extKey.leadId));
          if (existing && !existing.deletedAt) {
            if (existing.sourceHash === sourceHash) {
              stats.skipped++;
              writeLog(t, {
                externalLeadId: n.externalLeadId,
                leadId: existing.id,
                companyName: n.company,
                operation: 'Skipped',
                reason: 'UNCHANGED',
              });
              return;
            }
            const syncNow = nowIso(ctx);
            const patch: Record<string, unknown> = {};
            for (const f of SPREADSHEET_OWNED_FIELDS) {
              if (f in ownedPayload) patch[f] = ownedPayload[f];
            }
            patch.normalizedCompany = ownedPayload.normalizedCompany;
            patch.sourceHash = sourceHash;
            patch.sourceRowReference = `Row ${rowNumber}`;
            patch.sourceLastUpdated = n.lastVerifiedDate ?? syncNow;
            patch.lastSyncedAt = syncNow;
            patch.syncStatus = 'synced';
            patch.updatedAt = syncNow;
            patch.version = Number(existing.version ?? 0) + 1;
            const merged = { ...existing, ...patch };
            patch.searchTokens = hopepitomeLeadTokens(merged);
            t.update('leads', existing.id, patch);
            if (n.phone && !(await t.get('contactKeys', `p:${n.phone}`))) {
              t.set('contactKeys', `p:${n.phone}`, { leadId: existing.id, updatedAt: syncNow });
            }
            if (n.email && !(await t.get('contactKeys', `e:${n.email}`))) {
              t.set('contactKeys', `e:${n.email}`, { leadId: existing.id, updatedAt: syncNow });
            }
            addActivity(ctx, t, {
              recordType: 'lead',
              recordId: existing.id,
              ownerId: String(existing.ownerId),
              type: 'system',
              note: `Research data updated from Google Sheets (${n.externalLeadId})`,
              meta: { source: 'hopepitome_sheets', syncRunId: runId },
              ...who,
            });
            audit(ctx, t, ri, { action: 'lead.sheet_update', recordType: 'lead', recordId: existing.id, before: existing, after: merged, meta: { syncRunId: runId } });
            stats.updated++;
            writeLog(t, {
              externalLeadId: n.externalLeadId,
              leadId: existing.id,
              companyName: n.company,
              operation: 'Updated',
              reason: n.warnings.length ? `UPDATED_WITH_WARNINGS:${n.warnings.join(',')}` : 'SOURCE_CHANGED',
            });
            return;
          }
        }

        // Duplicate detection for new Lead IDs
        const dup = await findPotentialDuplicate(t, n);
        if (dup) {
          stats.possibleDuplicates++;
          stats.skipped++;
          const syncNow = nowIso(ctx);
          t.set('hopepitomeDuplicates', newId('hdup_'), {
            syncRunId: runId,
            externalLeadId: n.externalLeadId,
            companyName: n.company,
            matchedLeadId: dup.lead.id,
            matchedCompany: dup.lead.company ?? dup.lead.name,
            matchReason: dup.reason,
            status: 'pending_review',
            createdAt: syncNow,
          });
          t.update('leads', dup.lead.id, {
            duplicateReviewStatus: 'pending_review',
            possibleDuplicateOf: n.externalLeadId,
            updatedAt: syncNow,
          });
          writeLog(t, {
            externalLeadId: n.externalLeadId,
            leadId: dup.lead.id,
            companyName: n.company,
            operation: 'Skipped',
            reason: 'POSSIBLE_DUPLICATE',
            errorDetails: `Matched existing lead ${dup.lead.id} (${dup.lead.company ?? dup.lead.name}) via ${dup.reason}`,
          });
          return;
        }

        // Create new lead
        const syncNow = nowIso(ctx);
        const id = await nextCode(t, 'lead', 'L-', 6);
        const ownerId = await pickLeadOwner(ctx, t, n, who.userId);
        const slaDueAt = addBusinessMinutes(new Date(syncNow), settings.sla.minutes, settings.sla.calendar).toISOString();

        // DB-level uniqueness claim on externalLeadId
        t.create('externalLeadKeys', n.externalLeadId, { leadId: id, createdAt: syncNow });

        const lead: Record<string, unknown> = {
          id,
          ...ownedPayload,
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
          possibleDuplicateOf: null,
          sourceId,
          consentBasis: 'imported_by_business',
          consentAt: syncNow,
          capturedBy: who.userId,
          stage: 'new',
          stageReasonId: null,
          stageChangedAt: syncNow,
          ownerId,
          labels: n.warnings.includes('INVALID_PHONE') ? ['check_number', 'hopepitome_research'] : ['hopepitome_research'],
          tags: [n.country, n.leadPriority ? `Priority ${n.leadPriority}` : null].filter(Boolean),
          enquiryAt: syncNow,
          slaDueAt,
          firstContactAt: null,
          slaStatus: 'pending',
          nextFollowUpAt: null,
          noAnswerStreak: 0,
          expectedValue: null,
          notes: null,
          customerId: null,
          mergedIntoId: null,
          convertedAt: null,
          junkAt: null,
          createdAt: syncNow,
          createdBy: who.userId,
          updatedAt: syncNow,
          updatedBy: who.userId,
          version: 1,
        };
        lead.searchTokens = hopepitomeLeadTokens(lead);
        t.create('leads', id, lead);

        if (n.phone && !(await t.get('contactKeys', `p:${n.phone}`))) {
          t.set('contactKeys', `p:${n.phone}`, { leadId: id, updatedAt: syncNow });
        }
        if (n.email && !(await t.get('contactKeys', `e:${n.email}`))) {
          t.set('contactKeys', `e:${n.email}`, { leadId: id, updatedAt: syncNow });
        }

        addActivity(ctx, t, {
          recordType: 'lead',
          recordId: id,
          ownerId,
          type: 'system',
          note: `Lead imported from ${HOPEPITOME_DEFAULTS.leadSource} (${n.externalLeadId})`,
          meta: { sourceId, externalLeadId: n.externalLeadId, syncRunId: runId },
          ...who,
        });
        audit(ctx, t, ri, { action: 'lead.create', recordType: 'lead', recordId: id, after: lead, meta: { source: 'hopepitome_sheets', syncRunId: runId } });
        stats.created++;
        writeLog(t, {
          externalLeadId: n.externalLeadId,
          leadId: id,
          companyName: n.company,
          operation: 'Created',
          reason: n.warnings.length ? `CREATED_WITH_WARNINGS:${n.warnings.join(',')}` : 'NEW_PROSPECT',
        });
      });
    } catch (e) {
      stats.failed++;
      await ctx.db.tx(async (t) => {
        writeLog(t, {
          externalLeadId: n.externalLeadId,
          companyName: n.company,
          operation: 'Failed',
          reason: 'DB_ERROR',
          errorDetails: (e as Error).message,
        });
      });
    }
  }

  return finish(stats.failed > 0 ? 'partial' : 'ok', null, sheet.headers);
}

async function usersWithRoleFallback(ctx: Ctx, role: string): Promise<string[]> {
  const users = await ctx.db.query('users', { where: [['role', '==', role], ['status', '==', 'active']], limit: 50 });
  return users.items.map((u) => u.id);
}

export async function pollHopepitomeSyncJob(ctx: Ctx): Promise<number> {
  const cfg = await getHopepitomeConfig(ctx);
  if (!cfg.syncEnabled || cfg.status === 'mapping_attention') return 0;
  const nowIsoStr = ctx.clock.now().toISOString();
  if (cfg.nextSyncAt && cfg.nextSyncAt > nowIsoStr) return 0;
  await runHopepitomeSync(ctx, 'poll');
  return 1;
}

export function hopepitomeRoutes(ctx: Ctx): Router {
  const r = Router();

  // Secure webhook / callback endpoint for automated lead-generation pipeline completion
  r.post('/hooks/hopepitome-sync', rateLimit('hopepitome-hook', 30, (req) => req.ip ?? 'x'), async (req, res) => {
    const secret = ctx.cfg.leadSyncSecret;
    if (!secret) fail('SIGNATURE_INVALID', 'LEAD_SYNC_SECRET not configured');

    const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? '';
    const sig = String(req.header('x-sync-signature') ?? '');
    const ts = Number(req.body?.ts ?? req.header('x-sync-timestamp') ?? 0);

    let authorized = false;
    if (bearer && bearer.length === secret.length && timingSafeEqual(Buffer.from(bearer), Buffer.from(secret))) {
      authorized = true;
    } else if (sig && ts && Math.abs(Date.now() - ts) <= 5 * 60_000) {
      const expected = createHmac('sha256', secret).update(`hopepitome.${ts}`).digest('hex');
      if (sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
        authorized = true;
      }
    }
    if (!authorized) fail('SIGNATURE_INVALID');

    const result = await runHopepitomeSync(ctx, 'webhook');
    res.status(202).json(result);
  });

  r.use('/admin/integrations/hopepitome', authn);

  r.get('/admin/integrations/hopepitome', requirePerm('settings:read'), async (_req, res) => {
    const cfg = await getHopepitomeConfig(ctx);
    const [runs, logs, duplicates, totalImported] = await Promise.all([
      ctx.db.query('hopepitomeSyncRuns', { orderBy: [['startedAt', 'desc']], limit: 10 }),
      ctx.db.query('hopepitomeSyncLogs', { orderBy: [['timestamp', 'desc']], limit: 30 }),
      ctx.db.query('hopepitomeDuplicates', { where: [['status', '==', 'pending_review']], orderBy: [['createdAt', 'desc']], limit: 20 }),
      ctx.db.count('externalLeadKeys'),
    ]);
    const mappingCheck = validateHopepitomeMapping(cfg.mapping, cfg.detectedHeaders ?? []);
    res.json({
      config: {
        ...cfg,
        hasServiceAccount: Boolean(ctx.cfg.googleServiceAccountCredentials),
        hasSyncSecret: Boolean(ctx.cfg.leadSyncSecret),
      },
      fieldSpecs: HOPEPITOME_FIELD_SPECS,
      mappingCheck,
      totalImported,
      runs: runs.items,
      logs: logs.items,
      duplicates: duplicates.items,
    });
  });

  r.patch('/admin/integrations/hopepitome', requirePerm('settings:write'), async (req, res) => {
    const body = HopepitomeSyncConfigPatchBody.parse(req.body);
    const cur = await getHopepitomeConfig(ctx);
    const next: HopepitomeSyncConfig = {
      ...cur,
      ...body,
      mapping: body.mapping ? { ...cur.mapping, ...body.mapping } : cur.mapping,
    };
    if (body.syncEnabled && next.detectedHeaders?.length) {
      const check = validateHopepitomeMapping(next.mapping, next.detectedHeaders);
      if (!check.valid) fail('VALIDATION_FAILED', `Invalid mapping: ${[...check.missingRequired, ...check.unknownColumns].join(', ')}`);
    }
    const now = nowIso(ctx);
    await ctx.db.tx(async (t) => {
      t.set('integrations', INTEGRATION_ID, { ...next, status: 'idle', updatedAt: now });
      audit(ctx, t, info(req), { action: 'hopepitome.config_update', recordType: 'integration', recordId: INTEGRATION_ID, after: { spreadsheetId: next.spreadsheetId, worksheetName: next.worksheetName, syncEnabled: next.syncEnabled, syncIntervalMinutes: next.syncIntervalMinutes } });
    });
    res.json({ config: next });
  });

  r.post('/admin/integrations/hopepitome/preview', requirePerm('settings:write'), async (req, res) => {
    const cur = await getHopepitomeConfig(ctx);
    const spreadsheetId = String(req.body?.spreadsheetId || cur.spreadsheetId);
    const worksheetName = String(req.body?.worksheetName || cur.worksheetName);
    const range = String(req.body?.range || cur.range);
    const sheet = await ctx.google.readSheet(spreadsheetId, worksheetName, 1, range);
    const mapping = (req.body?.mapping as Record<string, string>) ?? cur.mapping;
    const mappingCheck = validateHopepitomeMapping(mapping, sheet.headers);
    await ctx.db.tx(async (t) => {
      t.set('integrations', INTEGRATION_ID, { ...cur, detectedHeaders: sheet.headers, updatedAt: nowIso(ctx) });
    });
    res.json({ headers: sheet.headers, rows: sheet.rows.slice(0, 5), totalRows: sheet.rows.filter((x) => x.some((c) => c.trim())).length, mappingCheck });
  });

  r.post('/admin/integrations/hopepitome/sync', requirePerm('settings:write'), async (req, res) => {
    const trigger = req.body?.initial ? 'initial' : 'manual';
    const result = await runHopepitomeSync(ctx, trigger, info(req));
    res.status(202).json(result);
  });

  r.get('/admin/integrations/hopepitome/runs', requirePerm('settings:read'), async (req, res) => {
    res.json(await ctx.db.query('hopepitomeSyncRuns', { orderBy: [['startedAt', 'desc']], ...paging(req) }));
  });

  r.get('/admin/integrations/hopepitome/logs', requirePerm('settings:read'), async (req, res) => {
    const where: [string, '==', unknown][] = [];
    if (req.query.syncRunId) where.push(['syncRunId', '==', String(req.query.syncRunId)]);
    if (req.query.operation) where.push(['operation', '==', String(req.query.operation)]);
    res.json(await ctx.db.query('hopepitomeSyncLogs', { where, orderBy: [['timestamp', 'desc']], ...paging(req) }));
  });

  return r;
}
