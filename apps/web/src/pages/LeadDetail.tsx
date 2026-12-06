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
import { ExternalLink, Sparkles } from 'lucide-react';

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

function MarketIntelligenceTab({ lead: l }: { lead: Lead }) {
  const mapsUrl = l.company
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([l.company, l.city, l.country].filter(Boolean).join(' '))}`
    : null;
  const sourceUrls = (l.researchSources ?? '')
    .split(/[\s,;]+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));

  const extLink = (href: string | null | undefined, labelText: string, key?: string) =>
    href ? (
      <a
        key={key}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 rounded-full border border-[#DCE7D9] bg-[#F5F9F2] px-3 py-1.5 text-xs font-semibold text-[#233D2D] hover:bg-[#E3EFDF] transition-colors"
      >
        <span>{labelText}</span>
        <ExternalLink size={12} />
      </a>
    ) : null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'Total Score', val: l.qualificationScore != null ? `${l.qualificationScore} / 100` : '—' },
          { label: 'Service Fit', val: l.serviceFitScore != null ? `${l.serviceFitScore} / 30` : '—' },
          { label: 'Social Gap', val: l.socialGapScore != null ? `${l.socialGapScore} / 25` : '—' },
          { label: 'SME Fit', val: l.smeFitScore != null ? `${l.smeFitScore} / 15` : '—' },
          { label: 'Market Fit', val: l.marketFitScore != null ? `${l.marketFitScore} / 15` : '—' },
          { label: 'Contactability', val: l.contactabilityScore != null ? `${l.contactabilityScore} / 15` : '—' },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3">
            <p className="text-[11px] font-medium text-[#778477]">{s.label}</p>
            <p className="text-base font-bold text-[#202820] mt-0.5">{s.val}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {extLink(l.websiteUrl, 'Website')}
        {extLink(l.linkedinUrl, 'LinkedIn')}
        {extLink(l.instagramUrl, 'Instagram / Social')}
        {extLink(mapsUrl, 'Google Business / Maps')}
        {sourceUrls.map((url, idx) => extLink(url, `Research Source ${idx + 1}`, `${url}-${idx}`))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Qualification &amp; Research Evidence">
          <KeyValue
            columns={1}
            items={[
              ['Industry / Sector', l.industry || null],
              ['Services Required', l.servicesRequired || null],
              ['Digital Marketing Opportunity', l.digitalMarketingOpportunity || null],
              ['Recommended Next Action', l.recommendedAction || null],
              ['Research Confidence', l.researchConfidence || null],
              ['Source Lead Status', l.sourceLeadStatus || null],
              ['Last Verified Date', l.lastVerifiedDate || null],
              ['Last Synced At', l.lastSyncedAt ? dateTime(l.lastSyncedAt) : null],
            ]}
          />
          {l.qualificationEvidence && (
            <div className="mt-3 rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3">
              <p className="text-[11px] font-semibold text-[#778477] uppercase mb-1">Company Qualification Evidence</p>
              <p className="text-xs text-[#202820] whitespace-pre-wrap">{l.qualificationEvidence}</p>
            </div>
          )}
        </Card>

        <Card title="Social &amp; Market Signals">
          <KeyValue
            columns={1}
            items={[
              ['Google Business Rating', l.googleRating != null ? `${l.googleRating} ★` : null],
              ['Google Review Count', l.googleReviewCount != null ? String(l.googleReviewCount) : null],
              ['Company Size Signal', l.companySize || null],
              ['Kerala Business Connection', l.keralaConnection || null],
              ['Lead Source', l.leadSource || null],
              ['Campaign', l.campaign || null],
              ['Business Segment', l.businessSegment || null],
              ['Source URLs', l.researchSources || null],
            ]}
          />
          {l.socialMediaAuditNotes && (
            <div className="mt-3 rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3">
              <p className="text-[11px] font-semibold text-[#778477] uppercase mb-1">Social Media Audit Notes</p>
              <p className="text-xs text-[#202820] whitespace-pre-wrap">{l.socialMediaAuditNotes}</p>
            </div>
          )}
        </Card>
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
