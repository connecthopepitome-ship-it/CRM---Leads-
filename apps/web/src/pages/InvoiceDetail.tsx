/** SCR-015 Invoice detail + SCR-019 credit note (FR-063 – FR-069). */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { renderTemplate } from '@ss/domain';
import { api, get, post } from '../lib/api';
import { useAppConfig } from '../lib/appConfig';
import { useAuth } from '../lib/auth';
import { currencySymbol, date, money } from '../lib/format';
import { DocPreview } from '../features/DocPreview';
import { useAction, useOptions } from '../features/hooks';
import { Badge, Banner, Button, Card, Dialog, EmptyState, ErrorState, Field, LinkButton, SelectField, Skeleton, Table, Textarea, toast } from '../ui';
import { errorToast } from '../ui/toast';
import { 
  ArrowLeft, Copy, FileText, CreditCard, Calendar, 
  MapPin, Building2, Send, RotateCcw, AlertTriangle, Download 
} from 'lucide-react';
import { downloadDocPdf, sharePdfViaWhatsApp } from '../lib/pdfShare';

interface InvoiceLine {
  id?: string;
  kind?: string;
  description: string;
  qty: number;
  rate?: number;
  taxRatePct?: number;
  amount?: number;
  total?: number;
  unit?: string;
}

interface Invoice {
  id: string;
  type: string;
  number: string | null;
  status: string;
  customerId: string;
  customerName: string;
  date: string;
  dueDate: string;
  totals: {
    grandTotal: number;
    subTotal?: number;
    taxable?: number;
    cgst?: number;
    sgst?: number;
    igst?: number;
    roundOff?: number;
    discountTotal?: number;
  };
  paid: number;
  credited: number;
  balanceDue: number;
  lines: InvoiceLine[];
  creditNotes: {
    id: string;
    number: string;
    amount: number;
    reason: string;
    date?: string;
    taxable?: number;
    taxableAmount?: number;
    cgst?: number;
    sgst?: number;
    igst?: number;
  }[];
  allocations: { paymentId: string | null; amount: number }[];
  cancelledByNumber?: string;
  convertedToId?: string;
  quoteId?: string | null;
  quoteNumber?: string | null;
  orderId?: string | null;
  orderNumber?: string | null;
  pdf: { status: string };
  version: number;
}

export default function InvoiceDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { perm, can } = useAuth();
  const cfg = useAppConfig().data;
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => get<Invoice>(`/invoices/${id}`), enabled: Boolean(id && id !== 'undefined') });
  const upi = useQuery({
    queryKey: ['upi', id, q.data?.balanceDue],
    queryFn: () =>
      get<{
        uri: string | null;
        vpa?: string;
        payeeName?: string;
        amount: number;
        qrSvg: string | null;
        paid: boolean;
        bank?: { bankName: string; accountNo: string; ifsc: string; branch: string };
      }>(`/invoices/${id}/upi`),
    enabled: !!q.data && q.data.status !== 'draft',
  });
  const cust = useQuery({ queryKey: ['customer', q.data?.customerId], queryFn: () => get<any>(`/customers/${q.data!.customerId}`), enabled: !!q.data?.customerId });
  const templates = useOptions('messageTemplates');
  const [cn, setCn] = useState(false);
  const [cnInitialReissue, setCnInitialReissue] = useState(false);
  const issue = useAction(() => api(`/invoices/${id}/issue`, { method: 'POST', body: {}, headers: { 'If-Match': String(q.data?.version) } }), [['invoice', id], ['sales']], () => toast('Invoice issued'));
  const convert = useAction(() => post<{ id: string }>(`/invoices/${id}/convert`), [['invoice', id]], (r) => nav(`/sales/invoices/${r.id}`));

  const share = async (via: 'whatsapp' | 'copy') => {
    try {
      if (via === 'copy') {
        const r = await post<{ url: string }>('/share-links', { documentType: 'invoice', documentId: id });
        await navigator.clipboard.writeText(r.url);
        return toast('Invoice link copied');
      }
      const c = await get<{ contacts: { phone: string | null; name: string; isPrimary: boolean }[] }>(`/customers/${q.data!.customerId}`).catch(() => null);
      const contact = c?.contacts?.find((x) => x.isPrimary && x.phone) ?? c?.contacts?.find((x) => x.phone);
      await sharePdfViaWhatsApp({
        type: 'invoice',
        id,
        docNumber: q.data?.number ?? 'INV',
        partyName: contact?.name || q.data?.customerName,
        partyPhone: contact?.phone,
        balanceDueText: ((q.data?.balanceDue ?? 0) / 100).toFixed(2),
      });
    } catch (e) {
      errorToast(e);
    }
  };

  const openPdf = () => {
    window.open(`/api/v1/documents/invoice/${id}/pdf`, '_blank', 'noopener');
  };

  const handleDownloadPdf = async () => {
    await downloadDocPdf('invoice', id, q.data?.number ?? 'INV');
  };

  if (q.isLoading) return <Skeleton rows={6} />;
  const is404 = !q.data || (q.error as any)?.status === 404 || (q.error as any)?.code === 'NOT_FOUND';
  if (is404) {
    return (
      <EmptyState
        title="Invoice not found"
        description="The requested invoice does not exist or has been removed."
        action={<LinkButton to="/sales?tab=invoices">Back to invoices</LinkButton>}
      />
    );
  }
  if (q.error) return <ErrorState error={q.error} retry={() => void q.refetch()} />;

  const i = q.data;
  const isTaxReg = cfg?.gstRegistered !== false;
  const cData = cust.data;
  const draft = i.status === 'draft';
  const live = ['issued', 'partly_paid'].includes(i.status);

  const subTotal = i.totals?.subTotal ?? i.totals?.taxable ?? Math.round((i.totals?.grandTotal ?? 0) / 1.18);
  const taxable = i.totals?.taxable ?? subTotal;
  const discountTotal = i.totals?.discountTotal ?? 0;
  const cgst = i.totals?.cgst ?? 0;
  const sgst = i.totals?.sgst ?? 0;
  const igst = i.totals?.igst ?? 0;
  const grandTotal = i.totals?.grandTotal ?? 0;
  const paid = i.paid ?? 0;
  const balanceDue = i.balanceDue ?? (grandTotal - paid);

  const lines = (i.lines ?? []).filter((l) => l.kind !== 'heading');

  return (
    <div className="space-y-5 pb-16">
      {/* Back Link */}
      <div>
        <Link
          to="/sales?tab=invoices"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3D7952] hover:text-[#233D2D] transition-colors group"
        >
          <ArrowLeft size={14} className="transition-transform group-hover:-translate-x-0.5" />
          <span>Back to Invoices</span>
        </Link>
      </div>

      {/* ============================================================== */}
      {/* PHASE 3: REBUILT INVOICE HEADER & RESPONSIVE ACTIONS */}
      {/* ============================================================== */}
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 border-b border-[#DCE7D9]/60 pb-5">
        <div className="w-full md:w-auto min-w-0 max-w-full">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477]">
              {!isTaxReg
                ? (cfg?.unregisteredInvoiceTitle || 'Invoice')
                : i.type === 'proforma'
                ? 'Proforma Invoice'
                : i.type === 'bill_of_supply'
                ? 'Bill of Supply'
                : i.type === 'export_invoice'
                ? 'Export Invoice'
                : 'Tax Invoice'}
            </span>
            <Badge status={i.status} />
            {!isTaxReg && (
              <span className="text-[11px] font-medium text-[#778477]">
                · Supplier not registered under GST — no GST charged
              </span>
            )}
          </div>

          <h1
            className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#202820] font-mono whitespace-nowrap sm:whitespace-normal break-normal max-w-full"
          >
            {i.number ?? `Draft ${i.type === 'proforma' ? 'proforma' : 'invoice'}`}
          </h1>

          <p className="text-xs sm:text-sm text-[#778477] mt-1 font-medium">
            Recipient: <Link className="font-bold text-[#3D7952] hover:underline" to={`/customers/${i.customerId}`}>{i.customerName}</Link>
          </p>

          {i.quoteId && (
            <p className="text-xs sm:text-sm text-[#778477] mt-0.5 font-medium">
              From quotation <Link className="font-bold text-[#3D7952] hover:underline" to={`/sales/quotes/${i.quoteId}`}>{i.quoteNumber || 'Quotation'}</Link>
            </p>
          )}

          {i.orderId && (
            <p className="text-xs sm:text-sm text-[#778477] mt-0.5 font-medium">
              From order <Link className="font-bold text-[#3D7952] hover:underline" to={`/sales/orders/${i.orderId}`}>{i.orderNumber || 'Sales Order'}</Link>
            </p>
          )}
        </div>

        {/* Desktop Action Buttons (Visible only on >= md screens) */}
        <div className="hidden md:flex flex-wrap items-center gap-2">
          {draft && perm('invoice:issue') && (
            <Button busy={issue.isPending} onClick={() => issue.mutate(undefined)}>
              Issue invoice
            </Button>
          )}
          {!draft && (
            <Button onClick={() => void share('whatsapp')} className="bg-[#25D366] hover:bg-[#20bd5a] text-white">
              <Send size={14} className="mr-1.5" />
              <span>Send PDF via WhatsApp</span>
            </Button>
          )}
          <Button variant="secondary" onClick={() => void handleDownloadPdf()} className="flex items-center gap-1.5 font-medium">
            <Download size={14} className="text-[#3D7952]" />
            <span>Download PDF</span>
          </Button>
          <Button variant="secondary" onClick={openPdf} className="flex items-center gap-1.5 font-medium">
            <FileText size={14} className="text-[#3D7952]" />
            <span>Print PDF</span>
          </Button>
          {!draft && <Button variant="ghost" onClick={() => void share('copy')}>Copy link</Button>}
          {live && i.type !== 'proforma' && can('payment', 'create') && (
            <LinkButton to={`/sales/payments/new?customerId=${i.customerId}&invoiceId=${i.id}&amount=${balanceDue}`} variant="primary">
              Record payment
            </LinkButton>
          )}
          {!draft && i.type !== 'proforma' && i.status !== 'cancelled' && perm('invoice:credit') && (
            <>
              <Button variant="ghost" onClick={() => { setCnInitialReissue(false); setCn(true); }}>Credit note</Button>
              <Button variant="secondary" onClick={() => { setCnInitialReissue(true); setCn(true); }}>Cancel & Reissue</Button>
            </>
          )}
          {i.type === 'proforma' && i.status === 'issued' && perm('invoice:create') && (
            <Button variant="secondary" busy={convert.isPending} onClick={() => convert.mutate(undefined)}>
              Convert to invoice
            </Button>
          )}
        </div>
      </div>

      {/* Mobile Responsive Action Rows (Visible only on < md screens) */}
      <div className="flex flex-col gap-2.5 md:hidden">
        {!draft && (
          <Button
            onClick={() => void share('whatsapp')}
            className="w-full justify-center bg-[#25D366] hover:bg-[#20bd5a] text-white py-2.5 font-bold shadow-xs text-xs"
          >
            <Send size={14} className="mr-1.5" />
            <span>Send PDF via WhatsApp</span>
          </Button>
        )}

        <div className="grid grid-cols-2 gap-2">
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
          {!draft && (
            <Button
              variant="secondary"
              onClick={() => void share('copy')}
              className="w-full justify-center text-xs py-2 font-semibold"
            >
              <Copy size={13} className="mr-1.5 text-[#3D7952]" />
              <span>Copy Link</span>
            </Button>
          )}
        </div>

        {live && i.type !== 'proforma' && can('payment', 'create') && (
          <LinkButton
            to={`/sales/payments/new?customerId=${i.customerId}&invoiceId=${i.id}&amount=${balanceDue}`}
            variant="primary"
            className="w-full justify-center py-2.5 text-xs font-bold shadow-xs"
          >
            <CreditCard size={14} className="mr-1.5" />
            <span>Record Payment</span>
          </LinkButton>
        )}

        {!draft && i.type !== 'proforma' && i.status !== 'cancelled' && perm('invoice:credit') && (
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="ghost"
              onClick={() => { setCnInitialReissue(false); setCn(true); }}
              className="w-full justify-center text-xs py-2 text-[#778477] border border-[#DCE7D9] bg-white hover:bg-[#F5F9F2]"
            >
              <RotateCcw size={13} className="mr-1.5" />
              <span>Credit Note</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => { setCnInitialReissue(true); setCn(true); }}
              className="w-full justify-center text-xs py-2 text-indigo-700 border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-100 font-semibold"
            >
              <RotateCcw size={13} className="mr-1.5" />
              <span>Cancel & Reissue</span>
            </Button>
          </div>
        )}

        {draft && perm('invoice:issue') && (
          <Button
            busy={issue.isPending}
            onClick={() => issue.mutate(undefined)}
            className="w-full justify-center bg-[#3D7952] text-white py-2.5 text-xs font-bold shadow-xs"
          >
            Issue Invoice
          </Button>
        )}

        {i.type === 'proforma' && i.status === 'issued' && perm('invoice:create') && (
          <Button
            variant="secondary"
            busy={convert.isPending}
            onClick={() => convert.mutate(undefined)}
            className="w-full justify-center py-2 text-xs font-semibold"
          >
            Convert to Invoice
          </Button>
        )}
      </div>

      {i.cancelledByNumber && (
        <Banner tone="danger">Cancelled by {i.cancelledByNumber}.</Banner>
      )}
      {i.convertedToId && (
        <Banner tone="info">
          Converted — <Link className="underline font-bold" to={`/sales/invoices/${i.convertedToId}`}>open the invoice</Link>.
        </Banner>
      )}
      {i.pdf?.status === 'failed' && (
        <Banner
          tone="warning"
          action={
            <Button size="sm" onClick={() => void post(`/invoices/${id}/pdf`).then(() => toast('Regenerating PDF', 'info'))}>
              Regenerate PDF
            </Button>
          }
        >
          PDF generation failed.
        </Banner>
      )}

      {/* ============================================================== */}
      {/* PHASE 3: CUSTOMER INFORMATION FULL-WIDTH CARD */}
      {/* ============================================================== */}
      <Card title="Customer Information">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Customer Name
            </span>
            <Link
              to={`/customers/${i.customerId}`}
              className="font-bold text-sm text-[#202820] hover:text-[#3D7952] hover:underline block"
            >
              {i.customerName}
            </Link>
            {cData?.code && (
              <span className="text-[11px] font-mono text-[#778477] mt-0.5 block">
                Code: {cData.code}
              </span>
            )}
          </div>

          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              GSTIN & Tax Identifiers
            </span>
            <span className="font-mono font-semibold text-[#202820] block">
              {cData?.gstin || 'Not registered / Unregistered consumer'}
            </span>
            {cData?.phone && (
              <span className="text-[11px] font-mono text-[#778477] mt-0.5 block">
                Phone: {cData.phone}
              </span>
            )}
          </div>

          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Billing Address
            </span>
            <div className="flex items-start gap-1.5 text-[#202820]">
              <MapPin size={13} className="text-[#3D7952] shrink-0 mt-0.5" />
              <span>{cData?.address || cData?.city || 'Bengaluru, Karnataka, India'}</span>
            </div>
          </div>

          <div className="pt-2 border-t border-[#DCE7D9]/60 md:border-0 md:pt-0">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Invoice Date
            </span>
            <div className="flex items-center gap-1.5 text-[#202820] font-semibold">
              <Calendar size={13} className="text-[#3D7952]" />
              <span>{date(i.date)}</span>
            </div>
          </div>

          <div className="pt-2 border-t border-[#DCE7D9]/60 md:border-0 md:pt-0">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Payment Due Date
            </span>
            <div className="flex items-center gap-1.5 text-[#202820] font-semibold">
              <Calendar size={13} className="text-[#3D7952]" />
              <span>{date(i.dueDate)}</span>
            </div>
          </div>

          <div className="pt-2 border-t border-[#DCE7D9]/60 md:border-0 md:pt-0">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block mb-1">
              Payment Status
            </span>
            <Badge status={i.status} />
          </div>
        </div>
      </Card>

      {/* Main Content Grid: Line Items + Summary */}
      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-5">
          {/* ============================================================== */}
          {/* PHASE 3: LINE ITEMS (Mobile Cards + Desktop Table) */}
          {/* ============================================================== */}
          <Card title="Line Items">
            {lines.length === 0 ? (
              <p className="text-xs text-[#778477]">No line items specified.</p>
            ) : (
              <>
                {/* Mobile Line Item Cards (Visible on < md) */}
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

                {/* Desktop Table (Visible on >= md) */}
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
                      {lines.map((l, idx) => {
                        if (l.kind === 'heading') {
                          return (
                            <tr key={l.id ?? idx} className="bg-[#E8EFE5]/70">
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
                          <tr key={l.id ?? idx} className="glass-table-row">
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

          {/* Desktop PDF Preview Frame */}
          <div className="hidden md:block">
            <DocPreview type="invoice" id={id} version={i.version} />
          </div>
        </div>

        {/* ============================================================== */}
        {/* PHASE 3: INVOICE SUMMARY CARD */}
        {/* ============================================================== */}
        <div className="flex flex-col gap-5">
          <Card title="Invoice Summary">
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between text-[#778477]">
                <span>{isTaxReg ? 'Net Taxable Value' : 'Subtotal'}</span>
                <span className="font-mono font-semibold text-[#202820]">{money(taxable || subTotal)}</span>
              </div>

              {isTaxReg && ((i.totals as any)?.exemptTotal || 0) > 0 && (
                <div className="flex items-center justify-between text-[#778477]">
                  <span>Exempt / Nil / Non-GST</span>
                  <span className="font-mono font-medium text-[#202820]">{money((i.totals as any).exemptTotal)}</span>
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
                <span>Amount Paid</span>
                <span className="font-mono font-medium text-[#202820]">{money(paid)}</span>
              </div>

              {i.credited > 0 && (
                <div className="flex items-center justify-between text-[#D66B68]">
                  <span>Credited Amount</span>
                  <span className="font-mono font-medium">-{money(i.credited)}</span>
                </div>
              )}

              {/* Balance Due */}
              <div className="flex items-center justify-between border-t border-[#DCE7D9]/60 pt-2 font-bold">
                <span className="text-[#202820]">Balance Due</span>
                <span className={`font-mono text-sm ${balanceDue > 0 ? 'text-[#D99A45]' : 'text-[#3D7952]'}`}>
                  {money(balanceDue)}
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

          {upi.data && (
            <Card title="Payment & Bank Details">
              <div className="space-y-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#778477] mb-2">UPI Payment</div>
                  {upi.data.paid ? (
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="success">PAID VIA UPI</Badge>
                      {upi.data.vpa && <span className="font-mono text-xs text-[#202820]">{upi.data.vpa}</span>}
                    </div>
                  ) : upi.data.qrSvg ? (
                    <div className="flex flex-col items-center gap-2 text-xs">
                      <div className="w-36 rounded-xl bg-white p-2 border border-[#DCE7D9]" dangerouslySetInnerHTML={{ __html: upi.data.qrSvg }} role="img" aria-label={`UPI QR code for ${money(upi.data.amount)}`} />
                      <span className="font-mono font-bold text-[#202820]">{money(upi.data.amount)}</span>
                      {upi.data.vpa && <span className="font-mono text-[11px] text-[#778477]">{upi.data.vpa}</span>}
                    </div>
                  ) : (
                    <p className="text-xs text-[#778477]">Add a UPI ID in Settings &gt; Masters to show QR payments.</p>
                  )}
                </div>

                {upi.data.bank && (
                  <div className="border-t border-[#DCE7D9]/60 pt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#778477] mb-2">Bank Transfer (NEFT / RTGS)</div>
                    <dl className="space-y-1 text-xs">
                      <div className="flex justify-between gap-2">
                        <dt className="text-[#778477]">Bank</dt>
                        <dd className="font-semibold text-[#202820] text-right">{upi.data.bank.bankName}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[#778477]">A/c No.</dt>
                        <dd className="font-mono font-semibold text-[#202820] text-right">{upi.data.bank.accountNo}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[#778477]">IFSC</dt>
                        <dd className="font-mono font-semibold text-[#202820] text-right">{upi.data.bank.ifsc}</dd>
                      </div>
                      {upi.data.bank.branch && (
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#778477]">Branch</dt>
                          <dd className="text-[#202820] text-right">{upi.data.bank.branch}</dd>
                        </div>
                      )}
                    </dl>
                  </div>
                )}
              </div>
            </Card>
          )}

          {!!i.creditNotes?.length && (
            <Card title="Credit Notes">
              <ul className="text-xs space-y-3">
                {i.creditNotes.map((c: any) => (
                  <li key={c.id} className="py-2 border-b border-[#DCE7D9]/40 last:border-0">
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#202820]">{c.number}</span>
                          {c.date && <span className="text-[#778477] font-mono text-[11px]">({c.date})</span>}
                        </div>
                        <p className="text-[#778477] text-[11px] mt-0.5">{c.reason || 'Credit adjustment'}</p>
                      </div>
                      <div className="text-right">
                        <span className="font-mono font-bold text-[#D66B68]">-{money(c.amount)}</span>
                        <div className="mt-1">
                          <a
                            href={`/api/v1/documents/credit-note/${c.id}/pdf`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-[#3D7952] hover:underline font-medium"
                          >
                            <FileText size={12} />
                            View PDF
                          </a>
                        </div>
                      </div>
                    </div>
                    {((c.taxable ?? c.taxableAmount ?? 0) > 0 || (c.cgst ?? 0) > 0 || (c.igst ?? 0) > 0) && (
                      <div className="mt-1.5 flex flex-wrap gap-2 text-[10px] text-[#778477] bg-[#F5F9F2] px-2 py-1 rounded">
                        <span>Taxable: {money(c.taxable ?? c.taxableAmount ?? 0)}</span>
                        {((c.cgst ?? 0) > 0 || (c.sgst ?? 0) > 0) && (
                          <>
                            <span>CGST: {money(c.cgst ?? 0)}</span>
                            <span>SGST: {money(c.sgst ?? 0)}</span>
                          </>
                        )}
                        {(c.igst ?? 0) > 0 && <span>IGST: {money(c.igst)}</span>}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {cn && <CreditNoteDialog invoice={i} initialReissue={cnInitialReissue} onClose={() => setCn(false)} />}
    </div>
  );
}

function CreditNoteDialog({ invoice, initialReissue = false, onClose }: { invoice: Invoice; initialReissue?: boolean; onClose(): void }) {
  const nav = useNavigate();
  const [mode, setMode] = useState<'full' | 'amount'>('full');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState(initialReissue ? 'Cancelled for correction and re-issue' : '');
  const [reissue, setReissue] = useState(initialReissue);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async () => {
    setBusy(true);
    try {
      await post(`/invoices/${invoice.id}/credit-notes`, {
        mode,
        amount: mode === 'amount' ? Math.round(Number(amount) * 100) : undefined,
        reason: reason.trim() || (reissue ? 'Cancelled for correction and re-issue' : 'Credit adjustment'),
      });
      if (reissue && mode === 'full') {
        const cust = await get<any>(`/customers/${invoice.customerId}`).catch(() => null);
        const newInv = await post<{ id: string }>('/invoices', {
          customerId: invoice.customerId,
          lines: (invoice.lines || []).map((l: any) => ({
            description: l.description,
            hsn: l.hsn,
            qty: l.qty,
            rate: l.rate,
            discountPct: l.discountPct,
            taxCategory: l.taxCategory,
            taxRate: l.taxRate,
          })),
          currency: cust?.currency || invoice.currency,
          placeOfSupply: (cust as any)?.stateCode || (cust?.country === 'IN' ? '29' : '96'),
          type: 'tax_invoice',
        });
        toast('Invoice cancelled and re-issued as draft');
        onClose();
        nav(`/sales/invoices/${newInv.id}`);
      } else {
        toast('Credit note issued');
        onClose();
      }
    } catch (e) {
      errorToast(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={reissue ? "Cancel with Credit Note & Reissue" : "Issue a Credit Note"}
      footer={
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            disabled={!reason.trim() || (mode === 'amount' && !(Number(amount) > 0))}
            busy={busy}
            onClick={() => void handleSubmit()}
          >
            {reissue ? 'Cancel & Reissue Draft' : 'Issue Credit Note'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <SelectField
          label="Credit Option"
          value={mode}
          onChange={(e) => {
            const val = e.target.value as 'full' | 'amount';
            setMode(val);
            if (val === 'amount') setReissue(false);
          }}
          options={[
            { value: 'full', label: `Full invoice (cancels it) — ${money((invoice.totals?.grandTotal ?? 0) - (invoice.credited ?? 0))}` },
            { value: 'amount', label: 'An amount' },
          ]}
        />
        {mode === 'amount' && (
          <Field label={`Amount to credit (${currencySymbol((invoice as any).currency)})`} required>
            {(fid) => (
              <input
                id={fid}
                type="number"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-[#DCE7D9] bg-white px-3 py-2 text-xs"
              />
            )}
          </Field>
        )}
        {mode === 'full' && (
          <label className="flex items-start gap-2 text-xs font-semibold text-slate-700 cursor-pointer pt-1 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
            <input
              type="checkbox"
              checked={reissue}
              onChange={(e) => {
                setReissue(e.target.checked);
                if (e.target.checked && !reason) {
                  setReason('Cancelled for correction and re-issue');
                }
              }}
              className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <div className="text-[11px] leading-tight text-slate-600 font-normal">
              <span className="font-semibold text-slate-900 block">Cancel with credit note & reissue</span>
              Automatically clone to a new draft invoice with the customer's latest tax/currency settings.
            </div>
          </label>
        )}
        <Field label="Reason" required>
          {(fid) => (
            <Textarea
              id={fid}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Rate adjustment or billing correction"
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}
