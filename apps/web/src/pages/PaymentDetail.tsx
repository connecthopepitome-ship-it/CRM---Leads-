/** SCR-018 Payment detail / receipt + reverse (FR-072, FR-073). */
import { useQuery } from '@tanstack/react-query';
import { Download, RotateCcw, Share2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatCurrency } from '@ss/domain';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, getActiveCurrency, money } from '../lib/format';
import { DocPreview } from '../features/DocPreview';
import { useAction } from '../features/hooks';
import { Badge, Banner, Button, Card, Dialog, EmptyState, ErrorState, Field, KeyValue, LinkButton, PageHeader, Skeleton, Textarea, toast } from '../ui';
import { errorToast } from '../ui/toast';

interface Payment {
  id: string;
  receiptNo: string;
  customerId: string;
  customerName: string;
  date: string;
  amount: number;
  tdsAmount: number;
  mode: string;
  reference: string | null;
  status: string;
  allocations: { invoiceId: string; number: string; amount: number }[];
  advance: number;
  reversal: { reason: string; byName: string; at: string } | null;
  version: number;
  currency?: string;
  exchangeRate?: number;
  baseAmount?: number;
  exchangeDiff?: number;
}

export default function PaymentDetail() {
  const { id = '' } = useParams();
  const { perm } = useAuth();
  const q = useQuery({ queryKey: ['payment', id], queryFn: () => get<Payment>(`/payments/${id}`), enabled: Boolean(id && id !== 'undefined') });
  const [rev, setRev] = useState(false);
  const [reason, setReason] = useState('');
  const reverse = useAction(() => post(`/payments/${id}/reverse`, { reason }), [['payment', id], ['invoice'], ['upi'], ['sales'], ['customer'], ['customers']], () => {
    toast('Payment reversed');
    setRev(false);
  });

  const downloadPdf = () => {
    window.open(`/api/v1/documents/receipt/${id}/pdf`, '_blank', 'noopener');
  };

  const share = async () => {
    try {
      const r = await post<{ url: string }>('/share-links', { documentType: 'receipt', documentId: id });
      const receiptNo = q.data?.receiptNo ?? 'Receipt';
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({ title: `Payment Receipt ${receiptNo}`, url: r.url });
          return;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
        }
      }
      await navigator.clipboard.writeText(r.url);
      toast('Receipt link copied');
    } catch (e) {
      errorToast(e);
    }
  };

  if (q.isLoading) return <Skeleton rows={5} />;
  const is404 = !q.data || (q.error as any)?.status === 404 || (q.error as any)?.code === 'NOT_FOUND';
  if (is404) {
    return (
      <EmptyState
        title="Payment not found"
        description="The requested payment receipt does not exist or has been removed."
        action={<LinkButton to="/sales?tab=payments">Back to payments</LinkButton>}
      />
    );
  }
  if (q.error) return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  const p = q.data;
  return (
    <div className="overflow-x-hidden space-y-4">
      <PageHeader
        back="/sales?tab=payments"
        title={<span className={p.status === 'reversed' ? 'line-through text-slate-400' : ''}>{`Receipt ${p.receiptNo ?? '—'}`}</span>}
        subtitle={
          <>
            <Link to={`/customers/${p.customerId}`} className="text-primary hover:underline">
              {p.customerName ?? 'Customer'}
            </Link>{' '}
            · <Badge status={p.status ?? 'active'} />
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={downloadPdf} className="min-h-[44px] md:min-h-0 gap-1.5 text-xs">
          <Download size={14} />
          <span>Download PDF</span>
        </Button>
        <Button variant="secondary" onClick={() => void share()} className="min-h-[44px] md:min-h-0 gap-1.5 text-xs">
          <Share2 size={14} />
          <span>Share receipt</span>
        </Button>
        {p.status === 'active' && perm('payment:reverse') && (
          <Button variant="danger" onClick={() => setRev(true)} className="min-h-[44px] md:min-h-0 gap-1.5 text-xs">
            <RotateCcw size={14} />
            <span>Reverse payment</span>
          </Button>
        )}
      </div>

      {p.reversal && <div className="mb-3"><Banner tone="danger">Reversed by {p.reversal.byName}: {p.reversal.reason}</Banner></div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <DocPreview type="receipt" id={id} version={p.version} responsiveScale />
        <Card title="Details">
          <KeyValue
            items={[
              ['Amount', formatCurrency(p.amount ?? 0, p.currency || 'INR')],
              ...(p.currency && p.currency !== 'INR' && p.exchangeRate && p.exchangeRate !== 1
                ? ([[`Base Amount (${getActiveCurrency()})`, `${money(p.baseAmount ?? Math.round((p.amount ?? 0) * p.exchangeRate), getActiveCurrency())} (Rate: ${p.exchangeRate})`]] as [string, any][])
                : []),
              ...(p.exchangeDiff
                ? ([['Realized Forex Diff', `${p.exchangeDiff > 0 ? '+' : ''}${money(p.exchangeDiff, getActiveCurrency())}`]] as [string, any][])
                : []),
              ['TDS', p.tdsAmount ? formatCurrency(p.tdsAmount, p.currency || 'INR') : '—'],
              ['Date', date(p.date)],
              ['Mode', (p.mode ?? 'NEFT').toUpperCase()],
              ['Reference', p.reference],
              ['Advance kept', p.advance ? formatCurrency(p.advance, p.currency || 'INR') : '—'],
            ]}
          />
          <h3 className="mt-3 text-sm font-semibold">Applied to</h3>
          <ul className="text-sm">
            {(p.allocations ?? []).map((a) => (
              <li key={a.invoiceId} className="flex justify-between py-1">
                <Link to={`/sales/invoices/${a.invoiceId}`} className="text-primary hover:underline">
                  {a.number}
                </Link>
                <span>{formatCurrency(a.amount, p.currency || 'INR')}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Dialog
        open={rev}
        sheet
        onClose={() => setRev(false)}
        title="Reverse this payment?"
        footer={
          <div className="flex w-full justify-end gap-2.5" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
            <Button variant="secondary" onClick={() => setRev(false)} className="min-h-[44px] flex-1 md:flex-none">
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={reason.trim().length < 3}
              busy={reverse.isPending}
              onClick={() => reverse.mutate(undefined)}
              className="min-h-[44px] flex-1 md:flex-none"
            >
              Reverse payment
            </Button>
          </div>
        }
      >
        <p className="mb-3 text-sm">Invoice balances and their UPI QR amounts are restored, and the receipt is marked cancelled.</p>
        <Field label="Reason" required>
          {(fid) => (
            <Textarea
              id={fid}
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Cheque bounced"
              className="text-base md:text-sm min-h-[88px]"
            />
          )}
        </Field>
      </Dialog>
    </div>
  );
}
