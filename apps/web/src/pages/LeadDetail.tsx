/** SCR-004 Lead detail, SCR-009 convert (FR-033, FR-035, FR-036, FR-081 offline cache). */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { del, get, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { cachePut, cacheGet } from '../lib/outbox';
import { dateTime, formatSla, getStageLabel, label, money, relative } from '../lib/format';
import { ActionBar, Timeline } from '../features/engagement';
import { useAction, useOptions, type Lead } from '../features/hooks';
import { StageDialog } from '../features/StageDialog';
import { Badge, Banner, Button, Card, Dialog, EmptyState, ErrorState, KeyValue, LinkButton, PageHeader, Select, Skeleton, toast } from '../ui';
import { errorToast } from '../ui/toast';
import {
  Award, BarChart3, Briefcase, Building2, CheckCircle2, ExternalLink,
  Globe, Lightbulb, Link2, PhoneCall, ShieldCheck, Sparkles, Star, TrendingUp,
} from 'lucide-react';

export default function LeadDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const { perm, can, mode } = useAuth();
  const qc = useQueryClient();
  const stages = useOptions('pipelineStages');
  const sources = useOptions('leadSources');
  const products = useOptions('products');
  const [offline, setOffline] = useState(false);

  const usersQ = useQuery({
    queryKey: ['users'],
    queryFn: () => get<any>('/admin/users').then((r) => (Array.isArray(r) ? r : r?.items || [])),
    enabled: mode === 'team',
  });

  const reassign = useAction(
    (userId: string) => {
      const u = (usersQ.data || []).find((x: any) => x.id === userId);
      return patch(`/leads/${id}`, { assignedUserId: userId || null, assignedTo: u?.fullName || u?.name || null });
    },
    [['lead', id], ['leads'], ['notifications']],
    () => toast('Lead reassigned successfully')
  );
  const q = useQuery({
    queryKey: ['lead', id],
    queryFn: async () => {
      try {
        const l = await get<Lead>(`/leads/${id}`);
        void cachePut(`lead:${id}`, l);
        setOffline(false);
        return l;
      } catch (e) {
        const cached = await cacheGet<Lead>(`lead:${id}`);
        if (cached && !navigator.onLine) {
          setOffline(true);
          return cached;
        }
        throw e;
      }
    },
    enabled: Boolean(id && id !== 'undefined'),
  });
  const [stageTo, setStageTo] = useState<string | null>(null);
  const [convert, setConvert] = useState(params.get('convert') === '1');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'intelligence'>('overview');
  useEffect(() => setConvert(params.get('convert') === '1'), [params]);
  const reopen = useAction(() => post(`/leads/${id}/reopen`), [['lead', id], ['timeline', id]], () => toast('Lead reopened'));
  const fuQ = useQuery({ queryKey: ['follow-ups', 'lead', id], queryFn: () => get<{ items: any[] }>(`/follow-ups?recordType=lead&recordId=${id}&status=pending`), enabled: Boolean(id) });
  const pendingFus = (fuQ.data?.items ?? [])
    .filter((f: any) => f.status === 'pending')
    .sort((a: any, b: any) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  const nextFu = pendingFus[0];

  if (q.isLoading) return <Skeleton rows={6} />;
  const is404 = !q.data || (q.error as any)?.status === 404 || (q.error as any)?.code === 'NOT_FOUND';
  if (is404) {
    return (
      <EmptyState
        title="Lead not found"
        description="The requested lead does not exist or has been removed."
        action={<LinkButton to="/leads">Back to leads</LinkButton>}
      />
    );
  }
  if (q.error) return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  const l = q.data;
  if (l.mergedIntoId) return <Navigate to={`/leads/${l.mergedIntoId}`} replace />;
  const closed = ['won', 'lost', 'junk'].includes(l.stage);
  const stageOptions = stages.data?.length ? stages.data : [
    { id: 'stg-1', key: 'new', label: 'New' },
    { id: 'stg-2', key: 'contacted', label: 'Contacted' },
    { id: 'stg-3', key: 'interested', label: 'Interested' },
    { id: 'stg-4', key: 'quotation_sent', label: 'Quotation Sent' },
    { id: 'stg-5', key: 'negotiation', label: 'Negotiation' },
    { id: 'stg-6', key: 'won', label: 'Won' },
    { id: 'stg-7', key: 'lost', label: 'Lost' },
  ];
  const isContactedOrClosed = (l.stage && l.stage !== 'new') || l.slaStatus === 'met';
  const sla = isContactedOrClosed
    ? { text: 'Met SLA', tone: 'success' as const }
    : formatSla(l.slaStatus, l.slaDueAt);

  return (
    <>
      <PageHeader back="/leads" title={l.name} subtitle={[l.company, l.city].filter(Boolean).join(' · ')} actions={<>
        {can('quote', 'create') && !closed && <LinkButton to={`/sales/quotes/new?partyType=lead&partyId=${l.id}`}>New quote</LinkButton>}
        {!closed && <Button variant="primary" onClick={() => setConvert(true)}>Convert to customer</Button>}
        {closed && perm('lead:reopen') && <Button variant="secondary" busy={reopen.isPending} onClick={() => reopen.mutate(undefined)}>Reopen</Button>}
        <LinkButton to={`/leads/${l.id}/edit`} variant="ghost">Edit</LinkButton>
        <Button variant="ghost" className="text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => setConfirmDelete(true)}>Delete</Button>
      </>} />
      {offline && <div className="mb-3"><Banner tone="warning">Offline — showing this lead as last synced.</Banner></div>}
      {nextFu && (() => {
        const isOverdue = new Date(nextFu.dueAt).getTime() < Date.now();
        return (
          <div className="mb-3">
            <Banner tone={isOverdue ? 'danger' : 'info'}>
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  <b>Next follow-up:</b> {String(nextFu.type).toUpperCase()} on {dateTime(nextFu.dueAt)} {nextFu.note && `— ${nextFu.note}`}
                </span>
                {isOverdue && (
                  <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white uppercase">
                    Overdue
                  </span>
                )}
              </div>
            </Banner>
          </div>
        );
      })()}
      {l.customerId && <div className="mb-3"><Banner tone="success" action={<LinkButton to={`/customers/${l.customerId}`} variant="ghost">Open customer</LinkButton>}>{l.stage === 'won' ? 'Converted to a customer.' : 'This person is an existing customer.'}</Banner></div>}
      {(l.externalLeadId || l.leadSource === 'Hopepitome Market Intelligence') && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CFE5CB] bg-[#F5F9F2] px-3.5 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#233D2D] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase">
              <Sparkles size={11} /> HOPEPITOME MARKET RESEARCH
            </span>
            {l.externalLeadId && <Badge tone="neutral">ID: {l.externalLeadId}</Badge>}
            {l.leadPriority && (
              <Badge tone={l.leadPriority === 'A' ? 'success' : l.leadPriority === 'B' ? 'warning' : 'neutral'}>
                Priority {l.leadPriority} — {l.priorityLabel || (l.leadPriority === 'A' ? 'High-priority prospect' : l.leadPriority === 'B' ? 'Verify and contact' : 'Lower priority / nurture')}
              </Badge>
            )}
            {l.qualificationScore != null && <Badge tone="info">Score: {l.qualificationScore}/100</Badge>}
          </div>
          {l.duplicateReviewStatus === 'pending_review' && (
            <Badge tone="warning">Potential duplicate flagged ({l.possibleDuplicateOf})</Badge>
          )}
        </div>
      )}
      <div className="mb-4"><ActionBar rec={{ recordType: 'lead', recordId: l.id, name: l.name, company: l.company || null, phone: l.phone || null, additionalPhones: l.additionalPhones, email: l.email, address: l.city }} /></div>
      <div className="mb-4 flex items-center gap-2 border-b border-[#DCE7D9] pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${activeTab === 'overview' ? 'bg-[#233D2D] text-white' : 'text-[#778477] hover:bg-[#F5F9F2] hover:text-[#202820]'}`}
        >
          Overview &amp; Timeline
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('intelligence')}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${activeTab === 'intelligence' ? 'bg-[#233D2D] text-white' : 'text-[#778477] hover:bg-[#F5F9F2] hover:text-[#202820]'}`}
        >
          Market Intelligence
        </button>
      </div>
      {activeTab === 'intelligence' ? (
        <MarketIntelligenceTab lead={l} />
      ) : (
      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <Timeline recordType="lead" recordId={l.id} />
        <div className="flex flex-col gap-4">
          <Card title="Details">
            <div className="mb-3 flex items-center justify-between gap-2">
              <label className="text-sm font-medium text-slate-700" htmlFor="stage">Stage</label>
              <div className="flex items-center gap-2">
                <Badge status={l.stage}>{getStageLabel(l.stage)}</Badge>
                {!closed && (
                  <Select id="stage" value={l.stage} onChange={(e) => setStageTo(e.target.value)} className="text-xs py-1">
                    {stageOptions.map((s) => <option key={s.id} value={String(s.key)}>{s.label}</option>)}
                  </Select>
                )}
              </div>
            </div>
            <KeyValue columns={1} items={([
              mode === 'team'
                ? [
                    'Assigned to',
                    perm('lead:assign') ? (
                      <select
                        value={(l as any).assignedUserId || ''}
                        onChange={(e) => reassign.mutate(e.target.value)}
                        className="text-xs p-1 rounded border border-[#DCE7D9] bg-white font-medium max-w-[150px] truncate"
                      >
                        <option value="">Unassigned</option>
                        {(usersQ.data || [])
                          .filter((u: any) => u.status === 'active')
                          .map((u: any) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName || u.name}
                            </option>
                          ))}
                      </select>
                    ) : (
                      (l as any).assignedTo || 'Unassigned'
                    ),
                  ]
                : null,
              [
                'Phone',
                l.phone ? (
                  <div className="flex flex-col gap-0.5">
                    <span className="whitespace-nowrap font-medium">{l.phone}</span>
                    {l.additionalPhones?.map((p, idx) => (
                      <span key={`${p}-${idx}`} className="whitespace-nowrap text-xs text-[#778477]">{p}</span>
                    ))}
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <span>—</span>
                    <Badge tone="warning">Phone needs verification</Badge>
                  </span>
                ),
              ],
              [
                'Email',
                l.email ? (
                  <div className="flex flex-col gap-0.5">
                    <span className="break-all">{l.email}</span>
                    {l.additionalEmails?.map((em, idx) => (
                      <span key={`${em}-${idx}`} className="break-all text-xs text-[#778477]">{em}</span>
                    ))}
                  </div>
                ) : null,
              ],
              ['Address', l.address || null],
              ['Location', [l.city, l.state, l.pincode, l.country].filter(Boolean).join(', ') || null],
              ['Lead Source', (l as any).sourceLabel || sources.data?.find((s) => s.id === (l as any).sourceId || s.key === (l as any).sourceId)?.label || (l as any).sourceId || null],
              ['Product Interest', (l as any).productLabel || products.data?.find((p) => p.id === (l as any).interestProductId)?.label || (l as any).interestProductId || null],
              ['Territory', (l as any).territoryLabel || null],
              ['First-contact SLA', <Badge key="s" tone={isContactedOrClosed ? 'success' : sla.tone} status={isContactedOrClosed ? 'met' : l.slaStatus}>{sla.text}</Badge>],
              ['Next follow-up', nextFu ? `${String(nextFu.type).toUpperCase()} on ${dateTime(nextFu.dueAt)}` : (l.nextFollowUpAt ? dateTime(l.nextFollowUpAt) : null)],
              ['Expected value', l.expectedValue ? <span className="whitespace-nowrap font-mono font-semibold text-[#233D2D]">{money(l.expectedValue)}</span> : null],
              ['Consent', label(l.consentBasis)],
              ['Created', <span className="whitespace-nowrap">{dateTime(l.createdAt)}</span>],
            ] as any[]).filter(Boolean)} />
            {!!l.tags?.length && <div className="mt-3 flex flex-wrap gap-1">{l.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
            {l.notes && <p className="mt-3 whitespace-pre-wrap text-sm">{l.notes}</p>}
          </Card>
          <Link to={`/settings/audit?recordType=lead&recordId=${l.id}`} className="text-sm text-primary hover:underline">View change history</Link>
        </div>
      </div>
      )}
      {stageTo && <StageDialog lead={l} to={stageTo} onClose={() => setStageTo(null)} />}
      {convert && <ConvertDialog lead={l} onClose={() => { setConvert(false); nav(`/leads/${l.id}`, { replace: true }); }} />}
      {confirmDelete && (
        <Dialog
          open
          onClose={() => setConfirmDelete(false)}
          title="Delete Lead"
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button>
              <Button
                variant="danger"
                busy={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await del(`/leads/${l.id}`);
                    void qc.invalidateQueries({ queryKey: ['follow-ups'] });
                    void qc.invalidateQueries({ queryKey: ['leads'] });
                    toast('Lead deleted successfully');
                    nav('/leads', { replace: true });
                  } catch (e) {
                    errorToast(e);
                    setDeleting(false);
                  }
                }}
              >
                Delete
              </Button>
            </>
          }
        >
          <p className="text-sm">Are you sure you want to delete lead <b>{l.name}</b>? This action will remove the lead and preserve an audit log.</p>
        </Dialog>
      )}
    </>
  );
}

function BrandIcon({ kind }: { kind: 'website' | 'linkedin' | 'instagram' | 'maps' | 'source' }) {
  if (kind === 'linkedin') {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <rect width="24" height="24" rx="5" fill="#0A66C2" />
        <path fill="#fff" d="M7.5 9.5H5v9h2.5v-9zM6.25 5.5a1.45 1.45 0 1 0 0 2.9 1.45 1.45 0 0 0 0-2.9zM19 13.1c0-2.4-1.3-3.8-3.3-3.8-1.3 0-2.1.7-2.4 1.3V9.5H10.9v9h2.5v-4.7c0-1.2.6-2 1.7-2 1 0 1.5.7 1.5 2v4.7H19v-5.4z" />
      </svg>
    );
  }
  if (kind === 'instagram') {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id="ig-grad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FD5949" />
            <stop offset="50%" stopColor="#D6249F" />
            <stop offset="100%" stopColor="#285AEB" />
          </linearGradient>
        </defs>
        <rect width="24" height="24" rx="6" fill="url(#ig-grad)" />
        <rect x="6" y="6" width="12" height="12" rx="3.5" fill="none" stroke="#fff" strokeWidth="1.7" />
        <circle cx="12" cy="12" r="2.8" fill="none" stroke="#fff" strokeWidth="1.7" />
        <circle cx="15.8" cy="8.2" r="0.9" fill="#fff" />
      </svg>
    );
  }
  if (kind === 'maps') {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <path fill="#EA4335" d="M12 2a7 7 0 0 0-7 7c0 2.38 1.19 4.47 3 5.74L12 22l4-7.26A7 7 0 0 0 12 2z" />
        <path fill="#4285F4" d="M12 2a7 7 0 0 1 7 7c0 1.44-.43 2.78-1.18 3.9L12 9V2z" />
        <path fill="#FBBC04" d="M5.18 12.9A6.97 6.97 0 0 1 5 9c0-2.17.99-4.11 2.54-5.39L12 9l-6.82 3.9z" />
        <path fill="#34A853" d="M12 22l4-7.26c.73-.52 1.35-1.16 1.82-1.84L12 9l-4 5.74L12 22z" />
        <circle cx="12" cy="9" r="2.6" fill="#fff" />
      </svg>
    );
  }
  if (kind === 'website') return <Globe size={15} className="shrink-0 text-[#0284C7]" />;
  return <Link2 size={14} className="shrink-0 text-[#6366F1]" />;
}

function MarketIntelligenceTab({ lead: l }: { lead: Lead }) {
  const mapsUrl = l.company
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([l.company, l.city, l.country].filter(Boolean).join(' '))}`
    : null;
  const sourceUrls = (l.researchSources ?? '')
    .split(/[\s,;|]+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));

  const scoreCards = [
    {
      label: 'Total Score',
      score: l.qualificationScore,
      max: 100,
      icon: Award,
      bg: 'bg-gradient-to-br from-[#233D2D] to-[#345B43]',
      text: 'text-white',
      subText: 'text-[#CFE5CB]',
      barBg: 'bg-white/20',
      barFill: 'bg-[#7CE3A1]',
      iconBox: 'bg-white/15 text-[#7CE3A1]',
    },
    {
      label: 'Service Fit',
      score: l.serviceFitScore,
      max: 30,
      icon: Briefcase,
      bg: 'bg-white border border-emerald-200/80',
      text: 'text-[#1E293B]',
      subText: 'text-emerald-700',
      barBg: 'bg-emerald-100',
      barFill: 'bg-emerald-500',
      iconBox: 'bg-emerald-50 text-emerald-600',
    },
    {
      label: 'Social Gap',
      score: l.socialGapScore,
      max: 25,
      icon: TrendingUp,
      bg: 'bg-white border border-amber-200/80',
      text: 'text-[#1E293B]',
      subText: 'text-amber-700',
      barBg: 'bg-amber-100',
      barFill: 'bg-amber-500',
      iconBox: 'bg-amber-50 text-amber-600',
    },
    {
      label: 'SME Fit',
      score: l.smeFitScore,
      max: 15,
      icon: Building2,
      bg: 'bg-white border border-blue-200/80',
      text: 'text-[#1E293B]',
      subText: 'text-blue-700',
      barBg: 'bg-blue-100',
      barFill: 'bg-blue-500',
      iconBox: 'bg-blue-50 text-blue-600',
    },
    {
      label: 'Market Fit',
      score: l.marketFitScore,
      max: 15,
      icon: Globe,
      bg: 'bg-white border border-violet-200/80',
      text: 'text-[#1E293B]',
      subText: 'text-violet-700',
      barBg: 'bg-violet-100',
      barFill: 'bg-violet-500',
      iconBox: 'bg-violet-50 text-violet-600',
    },
    {
      label: 'Contactability',
      score: l.contactabilityScore,
      max: 15,
      icon: PhoneCall,
      bg: 'bg-white border border-cyan-200/80',
      text: 'text-[#1E293B]',
      subText: 'text-cyan-700',
      barBg: 'bg-cyan-100',
      barFill: 'bg-cyan-500',
      iconBox: 'bg-cyan-50 text-cyan-600',
    },
  ];

  const extLink = (
    href: string | null | undefined,
    labelText: string,
    kind: 'website' | 'linkedin' | 'instagram' | 'maps' | 'source',
    key?: string,
  ) =>
    href ? (
      <a
        key={key}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2 rounded-xl border border-[#DCE7D9] bg-white px-3.5 py-2 text-xs font-semibold text-[#202820] shadow-2xs hover:border-[#3D7952]/50 hover:bg-[#F5F9F2] transition-all"
      >
        <BrandIcon kind={kind} />
        <span>{labelText}</span>
        <ExternalLink size={12} className="text-[#778477]" />
      </a>
    ) : null;

  const hostLabel = (url: string, idx: number) => {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return `Research Source ${idx + 1}`;
    }
  };

  const confidenceTone =
    String(l.researchConfidence || '').toLowerCase().includes('high')
      ? 'success'
      : String(l.researchConfidence || '').toLowerCase().includes('medium')
        ? 'warning'
        : 'neutral';

  return (
    <div className="space-y-4">
      {/* Multicolor Score Breakdown Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {scoreCards.map((s) => {
          const Icon = s.icon;
          const pct = s.score != null ? Math.max(0, Math.min(100, Math.round((Number(s.score) / s.max) * 100))) : 0;
          return (
            <div key={s.label} className={`rounded-2xl p-3.5 shadow-2xs ${s.bg}`}>
              <div className="flex items-center justify-between gap-2">
                <p className={`text-[11px] font-semibold ${s.subText}`}>{s.label}</p>
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${s.iconBox}`}>
                  <Icon size={14} strokeWidth={2.2} />
                </span>
              </div>
              <p className={`mt-2 text-lg font-bold tracking-tight ${s.text}`}>
                {s.score != null ? (
                  <>
                    {s.score} <span className="text-xs font-medium opacity-70">/ {s.max}</span>
                  </>
                ) : (
                  '—'
                )}
              </p>
              <div className={`mt-2.5 h-1.5 w-full overflow-hidden rounded-full ${s.barBg}`}>
                <div className={`h-full rounded-full transition-all ${s.barFill}`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Real Brand Logo External Links */}
      <div className="flex flex-wrap items-center gap-2">
        {extLink(l.websiteUrl, 'Website', 'website', 'website')}
        {extLink(l.linkedinUrl, 'LinkedIn', 'linkedin', 'linkedin')}
        {extLink(l.instagramUrl, 'Instagram / Social', 'instagram', 'instagram')}
        {extLink(mapsUrl, 'Google Business / Maps', 'maps', 'maps')}
        {sourceUrls.map((url, idx) => extLink(url, hostLabel(url, idx), 'source', `${url}-${idx}`))}
      </div>

      {/* Professionally Aligned Two-Column Insights */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Left Column: Qualification & Research Evidence */}
        <div className="rounded-2xl border border-[#DCE7D9] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#DCE7D9]/70 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                <ShieldCheck size={16} />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#202820]">Qualification &amp; Research Evidence</h3>
                <p className="text-[11px] text-[#778477]">Commercial fit &amp; outreach readiness</p>
              </div>
            </div>
            {l.researchConfidence && (
              <Badge tone={confidenceTone}>{l.researchConfidence} Confidence</Badge>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Industry / Sector</p>
              <p className="mt-1 font-semibold text-[#202820]">{l.industry || '—'}</p>
            </div>
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Digital Marketing Opportunity</p>
              <p className="mt-1 font-semibold text-amber-800">{l.digitalMarketingOpportunity || '—'}</p>
            </div>
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Source Lead Status</p>
              <p className="mt-1 font-semibold text-[#202820]">{l.sourceLeadStatus || '—'}</p>
            </div>
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Verified / Last Synced</p>
              <p className="mt-1 font-semibold text-[#202820]">
                {l.lastVerifiedDate || '—'}
                {l.lastSyncedAt && <span className="block text-[10px] font-normal text-[#778477] mt-0.5">Synced {dateTime(l.lastSyncedAt)}</span>}
              </p>
            </div>
          </div>

          {l.servicesRequired && (
            <div className="rounded-xl border border-[#DCE7D9] bg-slate-50/70 p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#647464] mb-1">Services Required</p>
              <p className="text-xs leading-relaxed text-[#202820] text-left">{l.servicesRequired}</p>
            </div>
          )}

          {l.recommendedAction && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3.5">
              <div className="flex items-center gap-1.5 text-sky-800 mb-1">
                <Lightbulb size={14} className="shrink-0" />
                <p className="text-[11px] font-bold uppercase tracking-wide">Recommended Next Action</p>
              </div>
              <p className="text-xs leading-relaxed font-medium text-sky-950 text-left">{l.recommendedAction}</p>
            </div>
          )}

          {l.qualificationEvidence && (
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3.5">
              <div className="flex items-center gap-1.5 text-emerald-800 mb-1">
                <CheckCircle2 size={14} className="shrink-0" />
                <p className="text-[11px] font-bold uppercase tracking-wide">Company Qualification Evidence</p>
              </div>
              <p className="text-xs leading-relaxed text-[#202820] whitespace-pre-wrap text-left">{l.qualificationEvidence}</p>
            </div>
          )}
        </div>

        {/* Right Column: Social & Market Signals */}
        <div className="rounded-2xl border border-[#DCE7D9] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#DCE7D9]/70 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-700 border border-amber-200/70">
                <BarChart3 size={16} />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#202820]">Social &amp; Market Signals</h3>
                <p className="text-[11px] text-[#778477]">Reputation, presence &amp; attribution</p>
              </div>
            </div>
            {l.googleRating != null && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">
                <Star size={13} className="fill-amber-400 text-amber-500" />
                <span>{l.googleRating}</span>
                {l.googleReviewCount != null && <span className="font-normal text-amber-700">({l.googleReviewCount} reviews)</span>}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Kerala Business Connection</p>
              <p className={`mt-1 font-semibold ${l.keralaConnected ? 'text-emerald-700' : 'text-[#202820]'}`}>
                {l.keralaConnection || '—'}
              </p>
            </div>
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Business Segment</p>
              <p className="mt-1 font-semibold text-[#202820]">{l.businessSegment || 'SME'}</p>
            </div>
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Lead Source</p>
              <p className="mt-1 font-semibold text-[#202820]">{l.leadSource || 'Hopepitome Market Intelligence'}</p>
            </div>
            <div className="rounded-xl bg-[#F5F9F2] p-3 border border-[#DCE7D9]/70">
              <p className="text-[11px] font-medium text-[#778477]">Campaign</p>
              <p className="mt-1 font-semibold text-[#202820]">{l.campaign || '—'}</p>
            </div>
          </div>

          {l.companySize && (
            <div className="rounded-xl border border-[#DCE7D9] bg-slate-50/70 p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#647464] mb-1">Company Size Signal</p>
              <p className="text-xs leading-relaxed text-[#202820] text-left">{l.companySize}</p>
            </div>
          )}

          {l.socialMediaAuditNotes && (
            <div className="rounded-xl border border-violet-200/80 bg-violet-50/50 p-3.5">
              <div className="flex items-center gap-1.5 text-violet-800 mb-1">
                <BarChart3 size={14} className="shrink-0" />
                <p className="text-[11px] font-bold uppercase tracking-wide">Social Media Audit Notes</p>
              </div>
              <p className="text-xs leading-relaxed text-[#202820] whitespace-pre-wrap text-left">{l.socialMediaAuditNotes}</p>
            </div>
          )}

          {sourceUrls.length > 0 && (
            <div className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2]/60 p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#647464] mb-1.5">Verified Source URLs</p>
              <div className="space-y-1">
                {sourceUrls.map((url, idx) => (
                  <a
                    key={`detail-${url}-${idx}`}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 text-xs text-[#233D2D] hover:underline break-all text-left"
                  >
                    <ExternalLink size={11} className="shrink-0 text-[#3D7952]" />
                    <span>{url}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ConvertDialog({ lead, onClose }: { lead: Lead; onClose(): void }) {
  const nav = useNavigate();
  const dup = useQuery({ queryKey: ['dup', lead.id], queryFn: () => post<{ matches: { type: string; id: string | null; name: string }[] }>('/leads/check-duplicate', { phone: lead.phone, email: lead.email }) });
  const customerMatch = dup.data?.matches?.find((m) => m.type === 'customer');
  const [mode, setMode] = useState<'new' | 'link'>('new');
  useEffect(() => {
    if (customerMatch || lead.customerId) setMode('link');
  }, [customerMatch, lead.customerId]);
  const m = useAction(() => post<{ customerId: string }>(`/leads/${lead.id}/convert`, { mode, customerId: lead.customerId ?? customerMatch?.id ?? undefined }), [['lead', lead.id], ['leads']], (r) => {
    toast('Converted to customer');
    nav(`/customers/${r.customerId}`);
  });
  return (
    <Dialog open onClose={onClose} title="Convert to customer" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={m.isPending} onClick={() => m.mutate(undefined)}>Convert</Button></>}>
      {(customerMatch || lead.customerId) ? (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1">This phone or email belongs to an existing customer{customerMatch ? `: ${customerMatch.name}` : ''}.</legend>
          <label className="flex min-h-touch items-center gap-2"><input type="radio" checked={mode === 'link'} onChange={() => setMode('link')} /> Link to the existing customer</label>
          <label className="flex min-h-touch items-center gap-2"><input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> Create a new customer</label>
        </fieldset>
      ) : <p className="text-sm">A customer and contact will be created from this lead. History and open follow-ups move with it.</p>}
    </Dialog>
  );
}
