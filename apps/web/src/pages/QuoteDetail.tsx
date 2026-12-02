/** SCR-011 Quote detail: status, preview, send (WhatsApp/email/link), approval, revisions, create invoice (FR-053 – FR-059). */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, get, post } from '../lib/api';
import { useAppConfig } from '../lib/appConfig';
import { useAuth } from '../lib/auth';
import { date, money, relative } from '../lib/format';
import { useAction } from '../features/hooks';
import { DocPreview } from '../features/DocPreview';
import { Badge, Banner, Button, Card, Dialog, EmptyState, ErrorState, Field, LinkButton, Skeleton, Table, Textarea, toast } from '../ui';
import { errorToast } from '../ui/toast';
import { 
  ArrowLeft, Copy, FileText, Send, Edit, Plus, Trash2, 
  Calendar, User, CheckCircle2, RotateCcw, AlertCircle, Download 
} from 'lucide-react';
import { downloadDocPdf, sharePdfViaWhatsApp } from '../lib/pdfShare';

interface QuoteLine {
  id: string;
  kind?: string;
  description: string;
  hsnSac?: string | null;
  qty: number;
  rate: number;
  discountPct?: number | null;
  taxRatePct?: number;
  taxCategory?: string | null;
  amount: number;
  total?: number;
  unit?: string;
}

interface Quote {
  id: string;
  displayNumber: string | null;
  status: string;
  revision: number;
  partyType: string;
  partyId: string;
  partyName: string;
  customerId: string | null;
  ownerId: string;
  date: string;
  validUntil: string;
  totals: {
    grandTotal: number;
    subTotal?: number;
    taxable?: number;
    cgst?: number;
    sgst?: number;
    igst?: number;
    discountTotal?: number;
    maxDiscountPct?: number;
  };
  lines?: QuoteLine[];
  maxDiscountPct: number;
  viewCount: number;
  lastViewedAt: string | null;
  isLatest: boolean;
  orderId: string | null;
  orderNumber?: string | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  approval: { decision: string | null; comment: string | null; byName?: string } | null;
  response: { type: string; name: string | null; comment: string | null; at: string; onBehalf?: boolean } | null;
  revisions: { id: string; revision: number; status: string; displayNumber: string | null; grandTotal: number }[];
  pdf: { status: string };
  version: number;
}

export default function QuoteDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { user, perm } = useAuth();
  const q = useQuery({ queryKey: ['quote', id], queryFn: () => get<Quote>(`/quotes/${id}`), enabled: Boolean(id && id !== 'undefined') });
  const [approval, setApproval] = useState<null | 'approve' | 'reject'>(null);
  const [comment, setComment] = useState('');
  const [onBehalf, setOnBehalf] = useState(false);
  const [pendingConvertAction, setPendingConvertAction] = useState<'order' | 'invoice' | null>(null);
  const [isConverting, setIsConverting] = useState(false);
  const [gstinError, setGstinError] = useState<string | null>(null);
  const inv = ['quote', id];
  const cfg = useAppConfig().data;
  const isTaxReg = cfg?.gstRegistered !== false;

  const send = useAction((channel: string) => post<{ status: string; number?: string; shareUrl?: string; waUrl?: string }>(`/quotes/${id}/send`, { channel }), [inv, ['sales']], (r) => {
    if (r.status === 'pending_approval') return toast('Sent for discount approval', 'info');
    if (r.waUrl) window.open(r.waUrl, '_blank', 'noopener');
    else if (r.shareUrl) void navigator.clipboard?.writeText(r.shareUrl).then(() => toast(`Sent as ${r.number} — link copied`));
    else toast(`Sent as ${r.number}`);
  });

  const decide = useAction(() => post(`/quotes/${id}/approval`, { decision: approval, comment }), [inv], () => {
    toast(approval === 'approve' ? 'Approved' : 'Returned to draft');
    setApproval(null);
  });

  const revise = useAction(() => post<{ id: string }>(`/quotes/${id}/revise`), [inv], (r) => nav(`/sales/quotes/${r.id}/edit`));

  const markAccepted = useAction(() => post(`/quotes/${id}/accept`), [inv, ['sales']], () => toast('Quote marked as accepted'));
  const markRejected = useAction(() => post(`/quotes/${id}/reject`), [inv, ['sales']], () => toast('Quote marked as rejected'));
  const createOrder = useAction((overrideCustId?: string) => post<{ id: string }>(`/quotes/${id}/create-order`, overrideCustId ? { customerId: overrideCustId } : {}), [inv, ['sales']], (r) => {
    toast('Sales order created');
    nav(`/sales/orders/${r.id}`);
  });

  const createInvoice = async (note?: string, overrideCustId?: string) => {
    try {
      const payload: any = {};
      if (note) payload.onBehalfNote = note;
      if (overrideCustId) payload.customerId = overrideCustId;
      const r = await post<{ id: string }>(`/quotes/${id}/create-invoice`, payload);
      nav(`/sales/invoices/${r.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ACCEPT_ON_BEHALF_NOTE_REQUIRED') setOnBehalf(true);
      else if (e instanceof ApiError && (e.code === 'COMPANY_GSTIN_REQUIRED' || String(e.message || '').includes('GSTIN'))) {
        const detail = e.message && !/^company gstin required$/i.test(e.message)
          ? e.message
          : 'Your company GSTIN is missing or still using a placeholder. Please configure a valid GSTIN in Settings > Company before issuing a tax invoice.';
        setGstinError(detail);
      } else errorToast(e);
    }
  };

  const handleCreateOrder = () => {
    const quote = q.data;
    if (quote?.partyType === 'lead' && !quote?.customerId) {
      setPendingConvertAction('order');
      return;
    }
    createOrder.mutate(undefined);
  };

  const handleCreateInvoice = (note?: string) => {
    const quote = q.data;
    if (quote?.partyType === 'lead' && !quote?.customerId) {
      setPendingConvertAction('invoice');
      return;
    }
    void createInvoice(note);
  };

  const convertLeadAndProceed = async () => {
    const quote = q.data;
    if (!quote?.partyId) return;
    setIsConverting(true);
    try {
      const res = await post<{ customerId: string }>(`/leads/${quote.partyId}/convert`, { mode: 'create' });
      toast('Lead converted to customer successfully');
      await q.refetch();
      if (pendingConvertAction === 'order') {
        const ord = await post<{ id: string }>(`/quotes/${id}/create-order`, { customerId: res.customerId });
        toast('Sales order created');
        nav(`/sales/orders/${ord.id}`);
      } else if (pendingConvertAction === 'invoice') {
        const invRes = await post<{ id: string }>(`/quotes/${id}/create-invoice`, { customerId: res.customerId });
        toast('Invoice created');
        nav(`/sales/invoices/${invRes.id}`);
      }
    } catch (err: any) {
      if (err instanceof ApiError && (err.code === 'COMPANY_GSTIN_REQUIRED' || String(err.message || '').includes('GSTIN'))) {
        setGstinError(err.message || err.title || 'Company GSTIN is required in Settings > Company before issuing a tax invoice.');
      } else {
        errorToast(err);
      }
    } finally {
      setIsConverting(false);
      setPendingConvertAction(null);
    }
  };

  const copyLink = async () => {
    try {
      const r = await post<{ url: string }>('/share-links', { documentType: 'quote', documentId: id });
      await navigator.clipboard.writeText(r.url);
      toast('Customer link copied');
    } catch (e) {
      errorToast(e);
    }
  };

  const openPdf = () => {
    window.open(`/api/v1/documents/quote/${id}/pdf`, '_blank', 'noopener');
  };

  const handleDownloadPdf = async () => {
    await downloadDocPdf('quote', id, q.data?.displayNumber || 'Draft');
  };

  const handleSendWhatsApp = async () => {
    const d = q.data;
    if (!d) return;
    if (d.status === 'draft') {
      await post(`/quotes/${id}/send`, { channel: 'whatsapp' }).catch(() => {});
      await q.refetch();
    }
    await sharePdfViaWhatsApp({
      type: 'quote',
      id,
      docNumber: d.displayNumber || 'Draft',
      partyName: d.partyName,
    });
  };

  const remove = async () => {
    if (!confirm('Delete this draft?')) return;
    await api(`/quotes/${id}`, { method: 'DELETE' }).then(() => nav('/sales')).catch(errorToast);
  };

  if (q.isLoading) return <Skeleton rows={6} />;
  const is404 = !q.data || (q.error as any)?.status === 404 || (q.error as any)?.code === 'NOT_FOUND';
  if (is404) {
    return (
      <EmptyState
        title="Quotation not found"
        description="The requested quotation does not exist or has been removed."
        action={<LinkButton to="/sales?tab=quotes">Back to quotations</LinkButton>}
      />
    );
  }
  if (q.error) return <ErrorState error={q.error} retry={() => void q.refetch()} />;

  const d = q.data;
  const editable = ['draft', 'approved'].includes(d.status);
  const sent = ['sent', 'viewed', 'changes_requested', 'rejected', 'expired'].includes(d.status);

  const subTotal = d.totals?.subTotal ?? d.totals?.taxable ?? Math.round((d.totals?.grandTotal ?? 0) / 1.18);
  const taxable = d.totals?.taxable ?? subTotal;
  const discountTotal = d.totals?.discountTotal ?? 0;
  const cgst = d.totals?.cgst ?? 0;
  const sgst = d.totals?.sgst ?? 0;
  const igst = d.totals?.igst ?? 0;
  const grandTotal = d.totals?.grandTotal ?? 0;

  const lines = (d.lines ?? []).filter((l) => l.kind !== 'heading');

  return (
    <div className="space-y-5 pb-16">
      {/* Back Link */}
      <div>
        <Link
          to="/sales?tab=quotes"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3D7952] hover:text-[#233D2D] transition-colors group"
        >
          <ArrowLeft size={14} className="transition-transform group-hover:-translate-x-0.5" />
          <span>Back to Quotations</span>
        </Link>
      </div>

      {/* Header & Responsive Actions */}
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 border-b border-[#DCE7D9]/60 pb-5">
        <div className="w-full md:w-auto min-w-0 max-w-full">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477]">
              Commercial Quotation
            </span>
            <Badge status={d.status} />
          </div>

          <h1
            className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#202820] font-mono whitespace-nowrap sm:whitespace-normal break-normal max-w-full"
          >
            {d.displayNumber ?? 'Draft Quotation'}
          </h1>

          <p className="text-xs sm:text-sm text-[#778477] mt-1 font-medium">
            Recipient: <span className="font-bold text-[#202820]">{d.partyName}</span>
          </p>
        </div>

        {/* Desktop Actions (Visible on >= md) */}
        <div className="hidden md:flex flex-wrap items-center gap-2">
          {editable && <LinkButton to={`/sales/quotes/${id}/edit`} variant="secondary">Edit</LinkButton>}
          {editable && (
            <Button onClick={() => void handleSendWhatsApp()} className="bg-[#25D366] hover:bg-[#20bd5a] text-white">
              <Send size={14} className="mr-1.5" />
              <span>Send PDF via WhatsApp</span>
            </Button>
          )}
          {editable && <Button variant="secondary" busy={send.isPending} onClick={() => send.mutate('link')}>Send & copy link</Button>}
          {d.status === 'pending_approval' && perm('quote:approve') && (d.ownerId !== user?.id || user?.role === 'admin') && (
            <>
              <Button onClick={() => setApproval('approve')}>Approve</Button>
              <Button variant="secondary" onClick={() => setApproval('reject')}>Reject</Button>
            </>
          )}
          {sent && (
            <>
              <Button busy={markAccepted.isPending} onClick={() => markAccepted.mutate(undefined)} className="bg-[#3D7952] text-white hover:bg-[#2F5E3F]">
                Mark accepted
              </Button>
              <Button variant="secondary" busy={markRejected.isPending} onClick={() => markRejected.mutate(undefined)} className="text-rose-600 hover:bg-rose-50">
                Mark rejected
              </Button>
            </>
          )}
          {d.status === 'accepted' && !d.orderId && (
            <Button busy={createOrder.isPending} onClick={handleCreateOrder} className="bg-[#233D2D] text-white hover:bg-[#1a2e22]">
              Create sales order
            </Button>
          )}
          {sent && d.isLatest && <Button variant="secondary" busy={revise.isPending} onClick={() => revise.mutate(undefined)}>Revise</Button>}
          <Button variant="secondary" onClick={() => void handleDownloadPdf()} className="flex items-center gap-1.5 font-medium">
            <Download size={14} className="text-[#3D7952]" />
            <span>Download PDF</span>
          </Button>
          <Button variant="secondary" onClick={openPdf} className="flex items-center gap-1.5 font-medium">
            <FileText size={14} className="text-[#3D7952]" />
            <span>Print PDF</span>
          </Button>
          {sent && <Button variant="ghost" onClick={() => void copyLink()}>Copy link</Button>}
          {(d.status === 'accepted' || (sent && d.isLatest)) && perm('invoice:create') && (
            <Button onClick={() => handleCreateInvoice()} className="bg-[#3D7952] text-white">
              Create invoice
            </Button>
          )}
          {d.status === 'draft' && d.revision === 0 && (
            <Button variant="ghost" onClick={() => void remove()} className="text-rose-600 hover:bg-rose-50">
              Delete draft
            </Button>
          )}
        </div>
      </div>

      {/* Mobile Actions (Visible on < md) */}
      <div className="flex flex-col gap-2.5 md:hidden">
        {editable && (
          <Button
            onClick={() => void handleSendWhatsApp()}
            className="w-full justify-center bg-[#25D366] hover:bg-[#20bd5a] text-white py-2.5 font-bold shadow-xs text-xs"
          >
            <Send size={14} className="mr-1.5" />
            <span>Send PDF via WhatsApp</span>
          </Button>
        )}

        <div className="grid grid-cols-2 gap-2">
          {editable && (
            <LinkButton
              to={`/sales/quotes/${id}/edit`}
              variant="secondary"
              className="w-full justify-center text-xs py-2 font-semibold"
            >
              <Edit size={13} className="mr-1.5 text-[#3D7952]" />
              <span>Edit Quote</span>
            </LinkButton>
          )}
          <Button
            variant="secondary"
            onClick={() => void handleDownloadPdf()}
            className="w-full justify-center text-xs py-2 font-semibold"
          >
            <Download size={13} className="mr-1.5 text-[#3D7952]" />
            <span>Download PDF</span>
          </Button>
          <Button
            variant="secondary"
            onClick={openPdf}
            className="w-full justify-center text-xs py-2 font-semibold"
          >
            <FileText size={13} className="mr-1.5 text-[#3D7952]" />
            <span>Print PDF</span>
          </Button>
          <Button
            variant="secondary"
            onClick={() => void copyLink()}
            className="w-full justify-center text-xs py-2 font-semibold"
          >
            <Copy size={13} className="mr-1.5 text-[#3D7952]" />
            <span>Copy Link</span>
          </Button>
        </div>

        {sent && (
          <div className="grid grid-cols-2 gap-2">
            <Button
              busy={markAccepted.isPending}
              onClick={() => markAccepted.mutate(undefined)}
              className="w-full justify-center bg-[#3D7952] text-white py-2.5 text-xs font-bold shadow-xs"
            >
              Mark Accepted
            </Button>
            <Button
              variant="secondary"
              busy={markRejected.isPending}
              onClick={() => markRejected.mutate(undefined)}
              className="w-full justify-center text-rose-600 border border-rose-200 bg-white hover:bg-rose-50 py-2.5 text-xs font-bold shadow-xs"
            >
              Mark Rejected
            </Button>
          </div>
        )}

        {d.status === 'accepted' && !d.orderId && (
          <Button
            busy={createOrder.isPending}
            onClick={handleCreateOrder}
            className="w-full justify-center bg-[#233D2D] text-white py-2.5 text-xs font-bold shadow-xs"
          >
            Create Sales Order
          </Button>
        )}

        {(d.status === 'accepted' || (sent && d.isLatest)) && perm('invoice:create') && (
          <Button
            onClick={() => handleCreateInvoice()}
            className="w-full justify-center bg-[#3D7952] text-white py-2.5 text-xs font-bold shadow-xs"
          >
            Create Invoice
          </Button>
        )}

        {sent && d.isLatest && (
          <Button
            variant="secondary"
            busy={revise.isPending}
            onClick={() => revise.mutate(undefined)}
            className="w-full justify-center py-2 text-xs font-semibold"
          >
            Create Revision
          </Button>
        )}

        {d.status === 'draft' && d.revision === 0 && (
          <Button
            variant="ghost"
            onClick={() => void remove()}
            className="w-full justify-center text-xs py-2 text-rose-600 border border-rose-200 bg-white hover:bg-rose-50"
          >
            <Trash2 size={13} className="mr-1.5" />
            <span>Delete Draft</span>
          </Button>
        )}
      </div>

      {d.status === 'pending_approval' && (
        <Banner tone="warning">Waiting for discount approval ({Math.round(d.maxDiscountPct)}% discount).</Banner>
      )}
      {d.approval?.decision === 'reject' && d.status === 'draft' && (
        <Banner tone="danger">Approval rejected{d.approval.comment ? `: ${d.approval.comment}` : ''}.</Banner>
      )}
      {d.response && (
        <Banner tone={d.response.type === 'accept' ? 'success' : 'warning'}>
          {d.response.onBehalf ? 'Accepted on customer’s behalf' : `Customer ${d.response.type === 'accept' ? `accepted (signed “${d.response.name}”)` : d.response.type === 'changes' ? 'requested changes' : 'rejected'}`}
          {d.response.comment ? `: “${d.response.comment}”` : ''} · {relative(d.response.at)}
        </Banner>
      )}
      {d.status === 'superseded' && (
        <Banner tone="info">A newer revision replaced this quotation.</Banner>
      )}

      {/* Linked Documents Banners */}
      {(d.orderId || d.invoiceId) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {d.orderId && (
            <div className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3.5 flex items-center justify-between shadow-2xs">
              <div className="min-w-0 pr-2">
                <span className="block text-[10px] uppercase font-bold tracking-wider text-[#778477]">Linked Sales Order</span>
                <span className="font-mono font-bold text-sm text-[#202820] truncate block">{d.orderNumber || d.orderId}</span>
              </div>
              <LinkButton to={`/sales/orders/${d.orderId}`} variant="secondary" className="text-xs py-1.5 shrink-0 font-semibold">
                View Order
              </LinkButton>
            </div>
          )}
          {d.invoiceId && (
            <div className="rounded-xl border border-[#DCE7D9] bg-[#EAF5E8] p-3.5 flex items-center justify-between shadow-2xs">
              <div className="min-w-0 pr-2">
                <span className="block text-[10px] uppercase font-bold tracking-wider text-[#3D7952]">Linked Invoice</span>
                <span className="font-mono font-bold text-sm text-[#202820] truncate block">{d.invoiceNumber || d.invoiceId}</span>
              </div>
              <LinkButton to={`/sales/invoices/${d.invoiceId}`} variant="primary" className="text-xs py-1.5 shrink-0 font-semibold bg-[#3D7952]">
                View Invoice
              </LinkButton>
            </div>
          )}
        </div>
      )}

      {/* Customer / Recipient Information Card */}
      <Card title="Client Information">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Client / Party
            </span>
            <span className="font-bold text-sm text-[#202820] block">
              {d.partyName}
            </span>
            <span className="text-[11px] text-[#778477] font-medium capitalize mt-0.5 block">
              Type: {d.partyType}
            </span>
          </div>

          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Quotation Date
            </span>
            <div className="flex items-center gap-1.5 text-[#202820] font-semibold">
              <Calendar size={13} className="text-[#3D7952]" />
              <span>{date(d.date)}</span>
            </div>
          </div>

          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Valid Until
            </span>
            <div className="flex items-center gap-1.5 text-[#202820] font-semibold">
              <Calendar size={13} className="text-[#3D7952]" />
              <span>{date(d.validUntil)}</span>
            </div>
          </div>
        </div>
      </Card>

      {/* Main Content Grid: Line items + Summary */}
      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-5">
          <Card title="Line Items">
            {lines.length === 0 ? (
              <p className="text-xs text-[#778477]">No line items specified.</p>
            ) : (
              <>
                {/* Mobile Line Item Cards */}
                <div className="space-y-3 md:hidden">
                  {lines.map((l, idx) => {
                    if (l.kind === 'heading') {
                      return (
                        <div
                          key={l.id ?? idx}
                          className="rounded-xl bg-[#E8EFE5] border border-[#CFE5CB] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-[#1E3A2B]"
                        >
                          {l.description || 'Section Heading'}
                        </div>
                      );
                    }
                    const qtyVal = Number(l.qty) || 0;
                    const lRate = l.rate != null ? Number(l.rate) : (l.amount && qtyVal ? Math.round(l.amount / qtyVal) : 0);
                    const lAmount = Number(l.amount ?? l.total ?? 0);
                    const taxLabel = l.taxCategory === 'exempt' ? 'Exempt' : (l.taxCategory === 'nil_rated' ? 'Nil Rated' : `GST ${l.taxRatePct ?? 18}%`);

                    return (
                      <div
                        key={l.id ?? idx}
                        className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-bold text-[#202820] text-sm">
                            {l.description || '—'}
                          </span>
                          <span className="rounded-full bg-[#E3EFDF] border border-[#CFE5CB] px-2 py-0.5 text-[10px] font-bold text-[#233D2D] shrink-0">
                            {taxLabel}
                          </span>
                        </div>

                        {l.hsnSac && (
                          <div className="text-[11px] text-[#778477] font-mono">
                            HSN/SAC: {l.hsnSac}
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#DCE7D9]/60 text-[#778477]">
                          <div>
                            <span className="block text-[10px] uppercase font-bold">Qty:</span>
                            <span className="font-semibold text-[#202820]">{qtyVal} {l.unit ?? 'Nos'}</span>
                          </div>
                          <div>
                            <span className="block text-[10px] uppercase font-bold">Rate:</span>
                            <span className="font-mono font-semibold text-[#202820]">{money(lRate)}</span>
                          </div>
                        </div>

                        {l.discountPct ? (
                          <div className="flex items-center justify-between text-xs text-emerald-700">
                            <span>Discount:</span>
                            <span>{l.discountPct}%</span>
                          </div>
                        ) : null}

                        <div className="flex items-center justify-between pt-1 border-t border-[#DCE7D9]/60 font-bold">
                          <span className="text-[#778477]">Line Total:</span>
                          <span className="font-mono text-sm text-[#3D7952]">{money(lAmount)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block w-full max-w-full min-w-0 overflow-x-auto rounded-2xl border border-white/80 bg-white/75 backdrop-blur-md shadow-xs">
                  <table className="w-full text-sm min-w-[500px]">
                    <thead className="bg-[#F5F9F2]/75 backdrop-blur-xs text-left text-xs font-semibold uppercase tracking-wider text-[#778477] border-b border-[#DCE7D9]/70">
                      <tr>
                        <th className="px-4 py-3">Item / Description</th>
                        <th className="px-4 py-3">HSN/SAC</th>
                        <th className="px-4 py-3 text-right">Qty</th>
                        <th className="px-4 py-3 text-right">Rate</th>
                        <th className="px-4 py-3 text-right">Disc.</th>
                        <th className="px-4 py-3 text-right">GST</th>
                        <th className="px-4 py-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE7D9]/50">
                      {lines.map((l, i) => {
                        if (l.kind === 'heading') {
                          return (
                            <tr key={l.id ?? i} className="bg-[#E8EFE5]/70">
                              <td colSpan={7} className="px-4 py-2.5 font-bold text-xs uppercase tracking-wider text-[#1E3A2B]">
                                {l.description || 'Section Heading'}
                              </td>
                            </tr>
                          );
                        }
                        const qtyVal = Number(l.qty) || 0;
                        const rateVal = l.rate != null ? Number(l.rate) : (l.amount && qtyVal ? Math.round(l.amount / qtyVal) : 0);
                        const discVal = l.discountPct ? `${l.discountPct}%` : '—';
                        const taxVal = l.taxCategory === 'exempt' ? 'Exempt' : (l.taxCategory === 'nil_rated' ? 'Nil' : `${l.taxRatePct ?? 18}%`);
                        const amtVal = Number(l.amount ?? l.total ?? 0);
                        return (
                          <tr key={l.id ?? i} className="glass-table-row">
                            <td className="px-4 py-3 font-medium text-[#202820]">{l.description || '—'}</td>
                            <td className="px-4 py-3 font-mono text-xs text-[#778477]">{l.hsnSac || '—'}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{qtyVal} {l.unit ?? 'Nos'}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">{money(rateVal)}</td>
                            <td className="px-4 py-3 text-right text-xs tabular-nums text-slate-500">{discVal}</td>
                            <td className="px-4 py-3 text-right tabular-nums text-xs font-semibold">{taxVal}</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-[#202820]">{money(amtVal)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          {/* Desktop Preview */}
          <div className="hidden md:block">
            <DocPreview type="quote" id={id} version={d.version} />
          </div>
        </div>

        {/* Summary Card */}
        <div className="flex flex-col gap-5">
          <Card title="Quotation Summary">
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between text-[#778477]">
                <span>{isTaxReg ? 'Net Taxable Value' : 'Subtotal'}</span>
                <span className="font-mono font-semibold text-[#202820]">{money(taxable || subTotal)}</span>
              </div>

              {isTaxReg && ((d.totals as any)?.exemptTotal || 0) > 0 && (
                <div className="flex items-center justify-between text-[#778477]">
                  <span>Exempt / Nil / Non-GST</span>
                  <span className="font-mono font-medium text-[#202820]">{money((d.totals as any).exemptTotal)}</span>
                </div>
              )}

              {discountTotal > 0 && (
                <div className="flex items-center justify-between text-[#3D7952]">
                  <span>Discount Applied</span>
                  <span className="font-mono font-semibold">-{money(discountTotal)}</span>
                </div>
              )}

              {isTaxReg && cgst > 0 && (
                <div className="flex items-center justify-between text-[#778477]">
                  <span>CGST (9%)</span>
                  <span className="font-mono font-medium text-[#202820]">{money(cgst)}</span>
                </div>
              )}

              {isTaxReg && sgst > 0 && (
                <div className="flex items-center justify-between text-[#778477]">
                  <span>SGST (9%)</span>
                  <span className="font-mono font-medium text-[#202820]">{money(sgst)}</span>
                </div>
              )}

              {isTaxReg && igst > 0 && (
                <div className="flex items-center justify-between text-[#778477]">
                  <span>IGST (18%)</span>
                  <span className="font-mono font-medium text-[#202820]">{money(igst)}</span>
                </div>
              )}

              {/* Total Highlight */}
              <div className="flex items-center justify-between border-t border-[#DCE7D9] pt-2 font-bold text-sm text-[#202820]">
                <span>Grand Total</span>
                <span className="font-mono text-base text-[#3D7952]">{money(grandTotal)}</span>
              </div>

              <div className="flex items-center justify-between text-[#778477] pt-1">
                <span>Customer Views</span>
                <span className="font-medium text-[#202820]">
                  {d.viewCount ? `${d.viewCount} times` : 'Not viewed yet'}
                </span>
              </div>

              {/* PDF Output Actions */}
              <div className="mt-4 pt-3 border-t border-[#DCE7D9] space-y-2">
                <span className="block text-[10px] uppercase font-bold text-[#778477]">PDF Output Document</span>
                <div className="grid grid-cols-2 gap-2">
                  <Button size="sm" variant="secondary" onClick={() => void handleDownloadPdf()} className="w-full justify-center text-xs font-semibold">
                    <Download size={13} className="mr-1 text-[#3D7952]" />
                    Download PDF
                  </Button>
                  <Button size="sm" variant="ghost" onClick={openPdf} className="w-full justify-center text-xs font-semibold">
                    <FileText size={13} className="mr-1 text-[#3D7952]" />
                    Print / View
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          {/* Revision History */}
          {d.revisions && d.revisions.length > 0 && (
            <Card title="Revision History">
              <ul className="text-xs space-y-2">
                {d.revisions.map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-1 border-b border-[#DCE7D9]/40 last:border-0">
                    <Link to={`/sales/quotes/${r.id}`} className="font-bold text-[#3D7952] hover:underline">
                      R{r.revision} {r.displayNumber ?? '(draft)'}
                    </Link>
                    <div className="flex items-center gap-2">
                      <Badge status={r.status} />
                      <span className="font-mono font-semibold text-[#202820]">{money(r.grandTotal ?? 0)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {/* Approval Dialog */}
      <Dialog
        open={!!approval}
        onClose={() => setApproval(null)}
        title={approval === 'approve' ? 'Approve quotation discount' : 'Return quotation to draft'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setApproval(null)}>Cancel</Button>
            <Button
              variant={approval === 'approve' ? 'primary' : 'danger'}
              busy={decide.isPending}
              onClick={() => decide.mutate(undefined)}
            >
              {approval === 'approve' ? 'Confirm Approval' : 'Return to Draft'}
            </Button>
          </div>
        }
      >
        <Field label="Comment">
          {(fid) => <Textarea id={fid} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional note for audit history" />}
        </Field>
      </Dialog>

      {/* Convert Lead to Customer Dialog */}
      {pendingConvertAction && (
        <Dialog
          open
          onClose={() => setPendingConvertAction(null)}
          title="Convert lead to customer first?"
          footer={
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={() => setPendingConvertAction(null)}>Cancel</Button>
              <Button busy={isConverting} onClick={() => void convertLeadAndProceed()} className="bg-[#3D7952] text-white">
                Convert & Proceed
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="text-[#202820]">
              This quotation was prepared for lead <strong className="text-[#3D7952]">{d.partyName}</strong>. A quote can only be converted into a {pendingConvertAction === 'order' ? 'sales order' : 'commercial invoice'} for a registered customer account.
            </p>
            <div className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[#778477]">Party Entity:</span>
                <span className="font-bold text-[#202820]">{d.partyName}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#778477]">Action to Perform:</span>
                <span className="font-semibold text-[#3D7952]">Convert to customer & issue {pendingConvertAction === 'order' ? 'sales order' : 'invoice'}</span>
              </div>
            </div>
            <p className="text-xs text-[#778477]">
              Click <strong>Convert & Proceed</strong> to register the customer record and continue automatically.
            </p>
          </div>
        </Dialog>
      )}

      <Dialog
        open={!!gstinError}
        onClose={() => setGstinError(null)}
        title="Company GSTIN Required"
        footer={
          <>
            <Button variant="secondary" onClick={() => setGstinError(null)}>Cancel</Button>
            <Button onClick={() => { setGstinError(null); nav('/settings/company'); }}>Go to Settings &gt; Company</Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">{gstinError}</p>
      </Dialog>
    </div>
  );
}
