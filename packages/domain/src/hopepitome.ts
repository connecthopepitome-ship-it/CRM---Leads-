import type { CountryCode } from 'libphonenumber-js/min';
import { isValidEmail, normaliseEmail, normalisePhone } from './phone.js';

export const HOPEPITOME_DEFAULTS = {
  spreadsheetId: '1ZFIdhTkrjjzBjabnxoeG1eSUA_4RDMSrFIbIcKGYyRk',
  worksheetName: 'Leads',
  range: 'A:AD',
  leadSource: 'Hopepitome Market Intelligence',
  leadSourceChannel: 'Google Sheets',
  campaign: 'Qatar & UAE Digital Marketing Prospecting',
  serviceProvider: 'Hopepitome',
  businessSegment: 'SME',
} as const;

export const HOPEPITOME_FIELD_SPECS = [
  { crmField: 'externalLeadId', defaultHeader: 'Lead ID', label: 'External Lead ID / Source ID', required: true },
  { crmField: 'company', defaultHeader: 'Company', label: 'Company Name', required: true },
  { crmField: 'country', defaultHeader: 'Country', label: 'Country', required: false },
  { crmField: 'city', defaultHeader: 'City / Area', label: 'City / Location', required: false },
  { crmField: 'industry', defaultHeader: 'Sector', label: 'Industry', required: false },
  { crmField: 'servicesRequired', defaultHeader: 'Services', label: 'Services Required', required: false },
  { crmField: 'qualificationEvidence', defaultHeader: 'Qualification evidence', label: 'Lead Description / Research Summary', required: false },
  { crmField: 'phone', defaultHeader: 'Public business phone', label: 'Primary Phone / Contact Numbers', required: false },
  { crmField: 'email', defaultHeader: 'Public business email', label: 'Email / Contact Emails', required: false },
  { crmField: 'websiteUrl', defaultHeader: 'Website', label: 'Website URL', required: false },
  { crmField: 'linkedinUrl', defaultHeader: 'LinkedIn URL', label: 'LinkedIn Profile', required: false },
  { crmField: 'instagramUrl', defaultHeader: 'Instagram / social URL', label: 'Instagram / Social Profile', required: false },
  { crmField: 'googleRating', defaultHeader: 'Google rating', label: 'Google Business Rating', required: false },
  { crmField: 'googleReviewCount', defaultHeader: 'Google reviews', label: 'Google Review Count', required: false },
  { crmField: 'companySize', defaultHeader: 'Company size signal', label: 'Company Size', required: false },
  { crmField: 'socialMediaAuditNotes', defaultHeader: 'Social-channel evidence', label: 'Social Media Audit Notes', required: false },
  { crmField: 'digitalMarketingOpportunity', defaultHeader: 'Social-gap classification', label: 'Digital Marketing Opportunity', required: false },
  { crmField: 'keralaConnection', defaultHeader: 'Kerala link', label: 'Kerala Business Connection', required: false },
  { crmField: 'serviceFitScore', defaultHeader: 'Service fit /30', label: 'Service Fit Score', required: false },
  { crmField: 'socialGapScore', defaultHeader: 'Social gap /25', label: 'Social Media Gap Score', required: false },
  { crmField: 'smeFitScore', defaultHeader: 'SME fit /15', label: 'SME Fit Score', required: false },
  { crmField: 'marketFitScore', defaultHeader: 'Market fit /15', label: 'Market Fit Score', required: false },
  { crmField: 'contactabilityScore', defaultHeader: 'Contactability /15', label: 'Contactability Score', required: false },
  { crmField: 'qualificationScore', defaultHeader: 'Total score', label: 'Lead Qualification Score', required: false },
  { crmField: 'leadPriority', defaultHeader: 'Priority', label: 'Lead Priority', required: false },
  { crmField: 'researchConfidence', defaultHeader: 'Research confidence', label: 'Research Confidence', required: false },
  { crmField: 'recommendedAction', defaultHeader: 'Recommended next action', label: 'Recommended Action', required: false },
  { crmField: 'sourceLeadStatus', defaultHeader: 'Lead status', label: 'Source Lead Status', required: false },
  { crmField: 'researchSources', defaultHeader: 'Source URLs', label: 'Research Sources', required: false },
  { crmField: 'lastVerifiedDate', defaultHeader: 'Last verified', label: 'Last Verified Date', required: false },
] as const;

export type HopepitomeCrmField = (typeof HOPEPITOME_FIELD_SPECS)[number]['crmField'];

export const DEFAULT_HOPEPITOME_MAPPING: Record<HopepitomeCrmField, string> = Object.fromEntries(
  HOPEPITOME_FIELD_SPECS.map((s) => [s.crmField, s.defaultHeader]),
) as Record<HopepitomeCrmField, string>;

/** Fields owned by the Google Sheet (safe to update on sync). CRM-owned fields (stage, ownerId, notes, follow-ups, etc.) are never in this list. */
export const SPREADSHEET_OWNED_FIELDS: readonly string[] = [
  'name',
  'company',
  'country',
  'city',
  'industry',
  'servicesRequired',
  'qualificationEvidence',
  'phone',
  'phoneRaw',
  'phoneValid',
  'email',
  'websiteUrl',
  'websiteDomain',
  'linkedinUrl',
  'instagramUrl',
  'googleRating',
  'googleReviewCount',
  'companySize',
  'socialMediaAuditNotes',
  'digitalMarketingOpportunity',
  'keralaConnection',
  'keralaConnected',
  'additionalPhones',
  'additionalEmails',
  'serviceFitScore',
  'socialGapScore',
  'smeFitScore',
  'marketFitScore',
  'contactabilityScore',
  'qualificationScore',
  'leadPriority',
  'priorityLabel',
  'researchConfidence',
  'recommendedAction',
  'sourceLeadStatus',
  'researchSources',
  'lastVerifiedDate',
  'targetMarket',
  'preferredServicePackage',
  'sourceLastUpdated',
] as const;

export function priorityDisplayLabel(priority: string | null | undefined): string {
  const p = String(priority ?? '').trim().toUpperCase();
  if (p === 'A' || p.startsWith('A ') || p.includes('PRIORITY A')) return 'High-priority prospect';
  if (p === 'B' || p.startsWith('B ') || p.includes('PRIORITY B')) return 'Verify and contact';
  if (p === 'C' || p.startsWith('C ') || p.includes('PRIORITY C')) return 'Lower priority / nurture';
  return p || 'Unclassified';
}

export function normalizePriorityCode(priority: string | null | undefined): 'A' | 'B' | 'C' | null {
  const p = String(priority ?? '').trim().toUpperCase();
  if (!p) return null;
  if (p === 'A' || p.startsWith('A ') || p.includes('PRIORITY A') || p === 'HIGH') return 'A';
  if (p === 'B' || p.startsWith('B ') || p.includes('PRIORITY B') || p === 'MEDIUM') return 'B';
  if (p === 'C' || p.startsWith('C ') || p.includes('PRIORITY C') || p === 'LOW') return 'C';
  return null;
}

const COMPANY_SUFFIXES = /\b(llc|l\.l\.c|wll|w\.l\.l|pvt\.?\s*ltd\.?|private\s+limited|ltd\.?|limited|inc\.?|corp\.?|corporation|co\.?|fzco|fze|fz-llc|fzc|spc|est\.?|establishment|group|services|solutions)\b/gi;

export function normalizeCompanyName(name: string | null | undefined): string {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(COMPANY_SUFFIXES, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeWebsiteDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  let s = String(url).trim().toLowerCase();
  if (!s || ['n/a', 'na', 'none', '-', 'nil'].includes(s)) return null;
  if (!/^https?:\/\//.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\./, '').trim();
    return host || null;
  } catch {
    const cleaned = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0]?.trim();
    return cleaned && cleaned.includes('.') ? cleaned : null;
  }
}

export function normalizeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const s = String(url).trim();
  if (!s || ['n/a', 'na', 'none', '-', 'nil'].includes(s.toLowerCase())) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.includes('.')) return `https://${s}`;
  return s;
}

export function countryHintFromName(country: string | null | undefined): CountryCode {
  const c = String(country ?? '').trim().toLowerCase();
  if (c.includes('qatar') || c === 'qa') return 'QA';
  if (c.includes('uae') || c.includes('united arab emirates') || c === 'ae' || c.includes('dubai') || c.includes('abu dhabi')) return 'AE';
  return 'IN';
}

export function parseOptionalNumber(val: string | null | undefined): number | null {
  if (val == null) return null;
  const s = String(val).trim();
  if (!s || ['n/a', 'na', 'none', '-', 'nil'].includes(s.toLowerCase())) return null;
  // Handle "24 / 30" or "24/30" or "4.5" or "1,234"
  const match = s.replace(/,/g, '').match(/^-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = Number(match[0]);
  return Number.isFinite(n) ? n : null;
}

export function isTruthySignal(val: string | null | undefined): boolean {
  const s = String(val ?? '').trim();
  if (!s) return false;
  if (/^\s*no\b/i.test(s)) return false;
  return /verified/i.test(s);
}

const SHEET_ERROR_PATTERN = /^#(ERROR!|N\/A|VALUE!|REF!|NAME\?|DIV\/0!|NUM!|NULL!|SPILL!|CALC!)$/i;
function isSheetPlaceholderOrError(val: string): boolean {
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  return !lower || ['n/a', 'na', 'none', '-', 'nil'].includes(lower) || SHEET_ERROR_PATTERN.test(trimmed);
}

function stripContactLabel(part: string): string {
  return part
    .replace(/^(?:kerala|whatsapp|wa|mobile|mob|office|tel|phone|landline|qatar|uae|dubai|doha|india|alt|secondary|primary)\s*[:\-–]\s*/i, '')
    .replace(/\((?:whatsapp|wa|kerala|office|mob|mobile)\)/gi, '')
    .trim();
}

export interface NormalizedHopepitomeLead {
  externalLeadId: string;
  name: string;
  company: string;
  normalizedCompany: string;
  country: string | null;
  city: string | null;
  industry: string | null;
  servicesRequired: string | null;
  qualificationEvidence: string | null;
  phone: string | null;
  phoneRaw: string | null;
  phoneValid: boolean;
  additionalPhones: string[];
  email: string | null;
  emailRaw: string | null;
  emailValid: boolean;
  additionalEmails: string[];
  websiteUrl: string | null;
  websiteDomain: string | null;
  linkedinUrl: string | null;
  instagramUrl: string | null;
  googleRating: number | null;
  googleReviewCount: number | null;
  companySize: string | null;
  socialMediaAuditNotes: string | null;
  digitalMarketingOpportunity: string | null;
  keralaConnection: string | null;
  keralaConnected: boolean;
  serviceFitScore: number | null;
  socialGapScore: number | null;
  smeFitScore: number | null;
  marketFitScore: number | null;
  contactabilityScore: number | null;
  qualificationScore: number | null;
  leadPriority: 'A' | 'B' | 'C' | null;
  priorityLabel: string;
  researchConfidence: string | null;
  recommendedAction: string | null;
  sourceLeadStatus: string | null;
  researchSources: string | null;
  lastVerifiedDate: string | null;
  targetMarket: string | null;
  preferredServicePackage: string | null;
  warnings: string[];
}

export function extractRowByMapping(
  headers: string[],
  row: string[],
  mapping: Record<string, string>,
): Record<string, string> {
  const headerIndex = new Map<string, number>();
  headers.forEach((h, i) => {
    const key = h.trim().toLowerCase();
    if (key && !headerIndex.has(key)) headerIndex.set(key, i);
  });
  const out: Record<string, string> = {};
  for (const [crmField, colHeader] of Object.entries(mapping)) {
    if (!colHeader) continue;
    const idx = headerIndex.get(colHeader.trim().toLowerCase());
    if (idx !== undefined) out[crmField] = String(row[idx] ?? '').trim();
  }
  return out;
}

export function normalizeHopepitomeRow(
  raw: Record<string, string>,
): { ok: true; data: NormalizedHopepitomeLead } | { ok: false; reason: string } {
  const externalLeadId = (raw.externalLeadId ?? '').trim();
  if (!externalLeadId) return { ok: false, reason: 'MISSING_LEAD_ID' };
  const company = (raw.company ?? '').trim();
  if (!company) return { ok: false, reason: 'MISSING_COMPANY' };

  const country = (raw.country ?? '').trim() || null;
  const hint = countryHintFromName(country);
  const warnings: string[] = [];

  const phoneRawInput = (raw.phone ?? '').trim();
  let phone: string | null = null;
  let phoneRaw: string | null = null;
  let phoneValid = false;
  const additionalPhones: string[] = [];
  if (SHEET_ERROR_PATTERN.test(phoneRawInput)) {
    warnings.push('INVALID_PHONE');
  } else if (!isSheetPlaceholderOrError(phoneRawInput)) {
    const candidates = phoneRawInput.split(/[;\n|]+/).map(stripContactLabel).filter(Boolean);
    const seenPhones = new Set<string>();
    for (const cand of candidates) {
      // If a single segment still has comma-separated numbers, split if needed
      const subParts = cand.includes(',') ? cand.split(',').map(stripContactLabel).filter(Boolean) : [cand];
      for (const sub of subParts) {
        const p = normalisePhone(sub, hint);
        if (p?.valid && p.e164 && !seenPhones.has(p.e164)) {
          seenPhones.add(p.e164);
          if (!phone) {
            phone = p.e164;
            phoneValid = true;
          } else {
            additionalPhones.push(p.e164);
          }
        }
      }
    }
    if (!phoneValid) {
      phoneRaw = phoneRawInput;
      warnings.push('INVALID_PHONE');
    }
  }

  const emailRawInput = (raw.email ?? '').trim();
  let email: string | null = null;
  let emailRaw: string | null = null;
  let emailValid = false;
  const additionalEmails: string[] = [];
  if (SHEET_ERROR_PATTERN.test(emailRawInput)) {
    warnings.push('INVALID_EMAIL');
  } else if (!isSheetPlaceholderOrError(emailRawInput)) {
    const candidates = emailRawInput.split(/[;,\s]+/).map(stripContactLabel).filter((s) => s.includes('@'));
    const seenEmails = new Set<string>();
    for (const cand of candidates) {
      const e = normaliseEmail(cand);
      if (isValidEmail(e) && e && !seenEmails.has(e)) {
        seenEmails.add(e);
        if (!email) {
          email = e;
          emailValid = true;
        } else {
          additionalEmails.push(e);
        }
      }
    }
    if (!emailValid) {
      emailRaw = emailRawInput;
      warnings.push('INVALID_EMAIL');
    }
  }

  const leadPriority = normalizePriorityCode(raw.leadPriority);
  const websiteUrl = normalizeUrl(raw.websiteUrl);
  const websiteDomain = normalizeWebsiteDomain(raw.websiteUrl);
  const serviceFitScore = parseOptionalNumber(raw.serviceFitScore);
  const socialGapScore = parseOptionalNumber(raw.socialGapScore);
  const smeFitScore = parseOptionalNumber(raw.smeFitScore);
  const marketFitScore = parseOptionalNumber(raw.marketFitScore);
  const contactabilityScore = parseOptionalNumber(raw.contactabilityScore);
  const totalRaw = parseOptionalNumber(raw.qualificationScore);
  const computedSum =
    serviceFitScore !== null || socialGapScore !== null || smeFitScore !== null || marketFitScore !== null || contactabilityScore !== null
      ? (serviceFitScore ?? 0) + (socialGapScore ?? 0) + (smeFitScore ?? 0) + (marketFitScore ?? 0) + (contactabilityScore ?? 0)
      : null;

  return {
    ok: true,
    data: {
      externalLeadId,
      name: company.slice(0, 120),
      company,
      normalizedCompany: normalizeCompanyName(company),
      country,
      city: (raw.city ?? '').trim() || null,
      industry: (raw.industry ?? '').trim() || null,
      servicesRequired: (raw.servicesRequired ?? '').trim() || null,
      qualificationEvidence: (raw.qualificationEvidence ?? '').trim() || null,
      phone,
      phoneRaw,
      phoneValid,
      additionalPhones,
      email,
      emailRaw,
      emailValid,
      additionalEmails,
      websiteUrl,
      websiteDomain,
      linkedinUrl: normalizeUrl(raw.linkedinUrl),
      instagramUrl: normalizeUrl(raw.instagramUrl),
      googleRating: parseOptionalNumber(raw.googleRating),
      googleReviewCount: parseOptionalNumber(raw.googleReviewCount),
      companySize: (raw.companySize ?? '').trim() || null,
      socialMediaAuditNotes: (raw.socialMediaAuditNotes ?? '').trim() || null,
      digitalMarketingOpportunity: (raw.digitalMarketingOpportunity ?? '').trim() || null,
      keralaConnection: (raw.keralaConnection ?? '').trim() || null,
      keralaConnected: isTruthySignal(raw.keralaConnection),
      serviceFitScore,
      socialGapScore,
      smeFitScore,
      marketFitScore,
      contactabilityScore,
      qualificationScore: totalRaw ?? computedSum,
      leadPriority,
      priorityLabel: priorityDisplayLabel(leadPriority ?? raw.leadPriority),
      researchConfidence: (raw.researchConfidence ?? '').trim() || null,
      recommendedAction: (raw.recommendedAction ?? '').trim() || null,
      sourceLeadStatus: (raw.sourceLeadStatus ?? '').trim() || null,
      researchSources: (raw.researchSources ?? '').trim() || null,
      lastVerifiedDate: (raw.lastVerifiedDate ?? '').trim() || null,
      targetMarket: country,
      preferredServicePackage: (raw.servicesRequired ?? '').trim() || null,
      warnings,
    },
  };
}
