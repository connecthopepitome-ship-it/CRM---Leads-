/** SCR-017 Record payment (FR-070 – FR-072): allocation preview, UTR check, idempotency key per form. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CURRENCIES, formatCurrency, normaliseRef } from '@ss/domain';
import { ApiError, get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { currencySymbol, date, getActiveCurrency, money, toPaise, today, uid } from '../lib/format';
import { useOptions } from '../features/hooks';
import { Banner, Button, Field, PageHeader, SelectField, Table, Textarea, TextField, toast } from '../ui';
import { errorToast } from '../ui/toast';
import { IndianRupee, Receipt, RotateCcw, ShieldCheck, User } from 'lucide-react';

interface Open {
  id: string;
  number: string;
  dueDate: string;
  balance: number;
}

interface UtrCheckResult {
  usedBy?: string | null;
  receiptId?: string | null;
  receiptNo?: string | null;
  amount?: number | null;
  date?: string | null;
  currency?: string | null;
  reversedUsedBy?: string | null;
  reversedReceiptId?: string | null;
  reversedReceiptNo?: string | null;
}

function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/,/g, '').replace(/[^\d.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length === 1) return parts[0] ?? '';
  return `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}`;
}

function parseStrictPaise(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const val = Math.round(Number(s) * 100);
  return Number.isFinite(val) ? val : null;
}

export default function PaymentForm() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { perm } = useAuth();
  const banks = useOptions('bankAccounts');

  const [customerId, setCustomerId] = useState(params.get('customerId') ?? '');
  const [search, setSearch] = useState('');
  const customers = useQuery({
    queryKey: ['cust-pick', search],
    queryFn: () => get<{ items: { id: string; displayName: string; code?: string; phone?: string }[] }>(`/customers?limit=50${search.trim().length >= 1 ? `&q=${encodeURIComponent(search.trim())}` : ''}`),
  });

  const selectedCustQuery = useQuery({
    queryKey: ['customer-detail-pick', customerId],
    queryFn: () => get<any>(`/customers/${customerId}`),
    enabled: !!customerId,
  });

  const targetInvoiceId = params.get('invoiceId');
  const targetInvoiceQuery = useQuery({
    queryKey: ['target-invoice', targetInvoiceId],
    queryFn: () => get<any>(`/invoices/${targetInvoiceId}`),
    enabled: !!targetInvoiceId,
  });

  const [f, setF] = useState(() => {
    const pAmt = params.get('amount');
    let amt = '';
    if (pAmt && !isNaN(Number(pAmt)) && Number(pAmt) > 0) {
      amt = String(Number(pAmt) / 100);
    }
    return {
      date: today(),
      amount: amt,
      currency: 'INR',
      exchangeRate: '1.00',
      mode: 'neft',
      reference: '',
      bankAccountId: '',
      tds: '',
      tdsSection: '',
      note: '',
    };
  });

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [manual, setManual] = useState<Record<string, string> | null>(null);
  const [utrInfo, setUtrInfo] = useState<UtrCheckResult | null>(null);
  const [override, setOverride] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const idemKey = useMemo(() => uid(), []);
  const utrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const customerSelectRef = useRef<HTMLDivElement>(null);
  const amountRef = useRef<HTMLDivElement>(null);
  const dateRef = useRef<HTMLDivElement>(null);
  const referenceRef = useRef<HTMLDivElement>(null);
  const tdsRef = useRef<HTMLDivElement>(null);
  const tdsSectionRef = useRef<HTMLDivElement>(null);

  const markTouched = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setServerErrors((prev) => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
    setF((x) => ({ ...x, [k]: e.target.value }));
  };

  useEffect(() => {
    if (!f.bankAccountId && banks.data?.length) {
      setF((prev) => ({ ...prev, bankAccountId: banks.data![0]!.id }));
    }
  }, [banks.data, f.bankAccountId]);

  const resetForm = () => {
    setCustomerId('');
    setSearch('');
    setF({
      date: today(),
      amount: '',
      currency: 'INR',
      exchangeRate: '1.00',
      mode: 'neft',
      reference: '',
      bankAccountId: banks.data?.[0]?.id ?? '',
      tds: '',
      tdsSection: '',
      note: '',
    });
    setTouched({});
    setError(null);
    setServerErrors({});
    setUtrInfo(null);
    setOverride('');
    toast('Form reset');
  };

  useEffect(() => {
    if (selectedCustQuery.data?.currency) {
      const cur = selectedCustQuery.data.currency;
      setF((prev) => ({
        ...prev,
        currency: cur,
        exchangeRate: cur === 'INR' ? '1.00' : (prev.exchangeRate === '1.00' ? (cur === 'USD' ? '84.00' : (cur === 'AED' ? '22.80' : '1.00')) : prev.exchangeRate),
      }));
    }
  }, [selectedCustQuery.data]);

  useEffect(() => {
    if (targetInvoiceQuery.data) {
      if (!f.amount) {
        const bal = targetInvoiceQuery.data.balanceDue ?? (targetInvoiceQuery.data.grandTotal - (targetInvoiceQuery.data.paidAmount || 0));
        if (bal > 0) {
          setF((prev) => ({ ...prev, amount: String(bal / 100) }));
        }
      }
      if (targetInvoiceQuery.data.currency) {
        setF((prev) => ({
          ...prev,
          currency: targetInvoiceQuery.data.currency,
          exchangeRate: targetInvoiceQuery.data.exchangeRate ? String(targetInvoiceQuery.data.exchangeRate) : prev.exchangeRate,
        }));
      }
    }
  }, [targetInvoiceQuery.data]);

  const amountPaise = useMemo(() => parseStrictPaise(f.amount), [f.amount]);
  const tdsPaise = useMemo(() => (f.tds.trim() === '' ? 0 : parseStrictPaise(f.tds)), [f.tds]);
  const netPaise = amountPaise !== null && tdsPaise !== null ? amountPaise - tdsPaise : 0;

  const preview = useQuery({
    queryKey: ['pay-preview', customerId, amountPaise ?? 0, tdsPaise ?? 0, targetInvoiceId],
    queryFn: () =>
      post<{ open: Open[]; plan: { allocations?: { invoiceId: string; amount: number }[]; advance?: number; error?: string } }>(
        '/payments/preview',
        { customerId, amount: amountPaise ?? 0, tdsAmount: tdsPaise ?? 0, allocation: { mode: 'auto', preferInvoiceId: targetInvoiceId ?? undefined } }
      ).catch(() => ({
        open: [],
        plan: {
          allocations: [],
          advance: 0,
        },
      })),
    enabled: !!customerId,
  });

  useEffect(() => {
    const inv = params.get('invoiceId');
    const o = preview.data?.open?.find((x) => x.id === inv);
    if (o && !f.amount && o.balance > 0) setF((x) => ({ ...x, amount: String(o.balance / 100) }));
  }, [preview.data]);

  const checkUtr = (refValue: string) => {
    if (utrTimerRef.current) clearTimeout(utrTimerRef.current);
    const norm = normaliseRef(refValue);
    if (!norm || f.mode === 'cash') {
      setUtrInfo(null);
      return;
    }
    utrTimerRef.current = setTimeout(async () => {
      try {
        const r = await get<UtrCheckResult>(`/payments/utr-check?ref=${encodeURIComponent(norm)}`);
        setUtrInfo(r ?? null);
      } catch {
        setUtrInfo(null);
      }
    }, 400);
  };

  useEffect(() => () => {
    if (utrTimerRef.current) clearTimeout(utrTimerRef.current);
  }, []);

  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!customerId) errs.customerId = 'Select a customer';

    if (f.amount.trim() === '' || amountPaise === null || amountPaise <= 0) {
      errs.amount = 'Enter an amount greater than 0';
    }
    if (f.tds.trim() !== '') {
      if (tdsPaise === null || tdsPaise < 0) {
        errs.tds = "TDS can't be equal to or more than the amount received";
      } else if (amountPaise !== null && amountPaise > 0 && tdsPaise >= amountPaise) {
        errs.tds = "TDS can't be equal to or more than the amount received";
      }
    }
    if ((tdsPaise ?? 0) > 0 && !f.tdsSection.trim()) {
      errs.tdsSection = 'Enter the TDS section, e.g. 194J';
    }
    if (!f.date || f.date > today()) {
      errs.date = 'Receipt date cannot be in the future';
    }
    const normUtr = normaliseRef(f.reference);
    if (f.mode !== 'cash') {
      if (!normUtr) {
        errs.reference = 'Enter UTR / reference';
      } else if (utrInfo?.usedBy && !override.trim()) {
        const amtLabel = utrInfo.amount != null ? formatCurrency(utrInfo.amount, utrInfo.currency || 'INR') : '';
        const dtLabel = utrInfo.date ? date(utrInfo.date) : '';
        const extra = [amtLabel, dtLabel].filter(Boolean).join(', ');
        errs.reference = `UTR already used on ${utrInfo.receiptNo || utrInfo.usedBy}${extra ? ` (${extra})` : ''}`;
      }
    }
    if (banks.data?.length && !f.bankAccountId) {
      errs.bankAccountId = 'Select a company bank account';
    }
    return { ...errs, ...serverErrors };
  }, [customerId, f, amountPaise, tdsPaise, utrInfo, override, banks.data, serverErrors]);

  const firstInvalidKey = useMemo(() => {
    const order = ['customerId', 'amount', 'date', 'reference', 'bankAccountId', 'tds', 'tdsSection'];
    return order.find((k) => fieldErrors[k]) ?? null;
  }, [fieldErrors]);

  const firstInvalidReason = firstInvalidKey ? fieldErrors[firstInvalidKey]! : null;
  const isFormValid = !firstInvalidKey && netPaise > 0;

  const focusFirstInvalid = () => {
    setTouched({
      customerId: true,
      amount: true,
      date: true,
      reference: true,
      bankAccountId: true,
      tds: true,
      tdsSection: true,
    });
    const refMap: Record<string, React.RefObject<HTMLDivElement>> = {
      customerId: customerSelectRef,
      amount: amountRef,
      date: dateRef,
      reference: referenceRef,
      tds: tdsRef,
      tdsSection: tdsSectionRef,
    };
    const container = firstInvalidKey ? refMap[firstInvalidKey]?.current : null;
    if (container) {
      container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const input = container.querySelector<HTMLElement>('input, select, textarea');
      input?.focus({ preventScroll: true });
    }
  };

  const submit = async () => {
    if (busy) return;
    if (!isFormValid) {
      focusFirstInvalid();
      return;
    }
    setBusy(true);
    setError(null);
    setServerErrors({});
    try {
      const normRef = f.mode === 'cash' && !f.reference.trim() ? null : normaliseRef(f.reference);
      const body = {
        customerId,
        date: f.date,
        amount: amountPaise!,
        currency: f.currency,
        exchangeRate: Number(f.exchangeRate) || 1,
        mode: f.mode,
        reference: normRef,
        bankAccountId: f.bankAccountId || null,
        tdsAmount: tdsPaise ?? 0,
        tdsSection: f.tdsSection.trim() || null,
        note: f.note.trim() || null,
        utrOverrideReason: override.trim() || null,
        allocation: manual
          ? { mode: 'manual', items: Object.entries(manual).filter(([, v]) => toPaise(v) > 0).map(([invoiceId, v]) => ({ invoiceId, amount: toPaise(v) })) }
          : { mode: 'auto', preferInvoiceId: params.get('invoiceId') ?? undefined },
      };
      const p = await post<{ id: string; receiptNo: string }>('/payments', body, { 'Idempotency-Key': idemKey });
      if (!p?.id) throw new Error('Server returned invalid payment record without an ID');
      void qc.invalidateQueries();
      toast(`Payment saved — receipt ${p.receiptNo}`);
      nav(`/sales/payments/${p.id}`);
    } catch (e: any) {
      const err = e as ApiError;
      if (err.body?.errors && typeof err.body.errors === 'object') {
        setServerErrors(err.body.errors as Record<string, string>);
      }
      if (err.code === 'UTR_DUPLICATE') {
        setUtrInfo({
          usedBy: String(err.body?.usedBy ?? 'another receipt'),
          receiptNo: String(err.body?.usedBy ?? ''),
          receiptId: (err.body?.receiptId as string) ?? null,
          amount: (err.body?.amount as number) ?? null,
          date: (err.body?.date as string) ?? null,
        });
        setError(err.title);
      } else {
        const msg = err?.title || err?.message || 'Failed to record payment';
        setError(msg);
        errorToast(e);
      }
    } finally {
      setBusy(false);
    }
  };

  const plan = preview.data?.plan;
  const customerList = useMemo(() => {
    const list = [...(customers.data?.items ?? [])];
    if (customerId && selectedCustQuery.data) {
      const exists = list.some((c) => c.id === customerId);
      if (!exists) {
        list.unshift({
          id: customerId,
          displayName: selectedCustQuery.data.displayName || selectedCustQuery.data.display_name || 'Selected Customer',
        });
      }
    }
    return list;
  }, [customers.data?.items, customerId, selectedCustQuery.data]);

  const mobileSearchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return (customers.data?.items ?? [])
      .filter((c) => c.displayName.toLowerCase().includes(q) || (c.code ?? '').toLowerCase().includes(q) || (c.phone ?? '').includes(q))
      .slice(0, 6);
  }, [customers.data?.items, search]);

  const shownError = (key: string) => (touched[key] || serverErrors[key] ? fieldErrors[key] : null);

  return (
    <div className="payment-form-scope mx-auto max-w-6xl space-y-6 pb-40 md:pb-12 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader back="/sales?tab=payments" title="Record Inward Payment" />
        <Button variant="secondary" size="sm" onClick={resetForm} className="self-start sm:self-auto min-h-[44px] md:min-h-0">
          <RotateCcw className="h-3.5 w-3.5 mr-1" />
          Reset form
        </Button>
      </div>

      {error && <Banner tone="danger">{error}</Banner>}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Form Cards (7 Cols) */}
        <div className="space-y-6 lg:col-span-7">
          {/* SECTION 1: Customer Selection (Blue Accent) */}
          <div ref={customerSelectRef} className="overflow-hidden rounded-2xl border border-slate-200/90 border-l-4 border-l-blue-600 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/50 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-blue-700 shadow-2xs">
                  <User className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">Customer Identification</h3>
                  <p className="text-xs text-slate-500">Select the paying customer or search existing ledger.</p>
                </div>
              </div>
              <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 border border-blue-200/60">
                Payer
              </span>
            </div>

            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <TextField
                  label="Search Customer Ledger"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Type name, phone or code…"
                />
                {search.trim().length > 0 && (
                  <div className="md:hidden rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                    {mobileSearchResults.length > 0 ? (
                      mobileSearchResults.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setCustomerId(c.id);
                            setSearch('');
                          }}
                          className="flex w-full min-h-[44px] items-center justify-between border-b border-slate-100 last:border-b-0 px-3.5 py-2 text-left text-sm hover:bg-blue-50 active:bg-blue-100"
                        >
                          <span className="font-semibold text-slate-900 truncate">{c.displayName}</span>
                          {c.code && <span className="ml-2 shrink-0 font-mono text-xs text-slate-500">{c.code}</span>}
                        </button>
                      ))
                    ) : (
                      <div className="px-3.5 py-3 text-xs text-slate-500">No customers match</div>
                    )}
                  </div>
                )}
              </div>
              <SelectField
                label="Paying Customer"
                required
                value={customerId}
                error={shownError('customerId')}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  markTouched('customerId');
                }}
                placeholder="Choose customer…"
                options={customerList.map((c) => ({ value: c.id, label: c.displayName }))}
              />
            </div>
            {customerId && selectedCustQuery.data && (
              <div className="px-5 pb-4 pt-0">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 rounded-lg bg-blue-50/70 border border-blue-100/90 px-3.5 py-2.5 text-xs text-blue-900">
                  <div className="flex flex-col md:flex-row md:items-center gap-1 md:gap-2 min-w-0">
                    <span className="font-bold md:font-semibold truncate">
                      {selectedCustQuery.data.displayName || selectedCustQuery.data.display_name}
                    </span>
                    <div className="flex items-center gap-2 text-slate-600">
                      {selectedCustQuery.data.code && <span className="text-blue-700 font-mono">{selectedCustQuery.data.code}</span>}
                      {selectedCustQuery.data.code && selectedCustQuery.data.phone && <span>·</span>}
                      {selectedCustQuery.data.phone && <span className="font-mono">{selectedCustQuery.data.phone}</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomerId('')}
                    className="w-full md:w-auto min-h-[44px] md:min-h-0 flex items-center justify-center md:justify-end rounded-lg md:rounded-none border border-blue-200 md:border-0 bg-white md:bg-transparent px-3 md:px-0 text-xs md:text-[11px] text-blue-700 hover:text-blue-900 font-semibold md:font-medium hover:underline cursor-pointer"
                  >
                    Change customer
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* SECTION 2: Transaction & Banking (Emerald Accent) */}
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 border-l-4 border-l-emerald-600 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/50 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 shadow-2xs">
                  <IndianRupee className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">Receipt & Banking Details</h3>
                  <p className="text-xs text-slate-500">Collected amount, settlement mode, and bank reference / UTR.</p>
                </div>
              </div>
              {amountPaise !== null && amountPaise > 0 && (
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 border border-emerald-200/60">
                  {formatCurrency(amountPaise, f.currency)}
                </span>
              )}
            </div>

            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div className="grid gap-4 sm:grid-cols-2 sm:col-span-2">
                <SelectField
                  label="Payment Currency"
                  value={f.currency}
                  onChange={(e) => {
                    const c = e.target.value;
                    setF((prev) => ({
                      ...prev,
                      currency: c,
                      exchangeRate: c === 'INR' ? '1.00' : (prev.exchangeRate === '1.00' ? (c === 'USD' ? '84.00' : (c === 'AED' ? '22.80' : '1.00')) : prev.exchangeRate),
                    }));
                  }}
                  options={Object.values(CURRENCIES).map((c) => ({
                    value: c.code,
                    label: `${c.code} (${c.symbol}) - ${c.name}`,
                  }))}
                />
                {f.currency !== 'INR' && (
                  <TextField
                    label={`Exchange Rate (1 ${f.currency} in INR)`}
                    required
                    inputMode="decimal"
                    value={f.exchangeRate}
                    onChange={set('exchangeRate')}
                    placeholder="e.g. 84.00"
                    hint={`Equivalent: ${money(Math.round((Number(f.amount) || 0) * (Number(f.exchangeRate) || 1) * 100), getActiveCurrency())} ${getActiveCurrency()}`}
                  />
                )}
              </div>
              <div ref={amountRef}>
                <TextField
                  label={`Amount Received (${CURRENCIES[f.currency]?.symbol || f.currency})`}
                  required
                  inputMode="decimal"
                  value={f.amount}
                  error={shownError('amount')}
                  onChange={(e) => {
                    const nextVal = sanitizeDecimalInput(e.target.value);
                    setF((prev) => ({ ...prev, amount: nextVal }));
                    setServerErrors((prev) => {
                      const c = { ...prev };
                      delete c.amount;
                      return c;
                    });
                  }}
                  onPaste={(e) => {
                    e.preventDefault();
                    const pasted = e.clipboardData.getData('text');
                    const nextVal = sanitizeDecimalInput(pasted);
                    setF((prev) => ({ ...prev, amount: nextVal }));
                  }}
                  onBlur={() => markTouched('amount')}
                  placeholder="e.g. 49500"
                />
              </div>
              <div ref={dateRef}>
                <TextField
                  label="Receipt Date"
                  type="date"
                  max={today()}
                  required
                  value={f.date}
                  error={shownError('date')}
                  onChange={set('date')}
                  onBlur={() => markTouched('date')}
                />
              </div>
              <SelectField
                label="Payment Instrument / Mode"
                value={f.mode}
                onChange={(e) => {
                  const nextMode = e.target.value;
                  setF((prev) => ({ ...prev, mode: nextMode }));
                  if (nextMode === 'cash') setUtrInfo(null);
                }}
                options={[
                  { value: 'upi', label: 'UPI (Google Pay / PhonePe / Paytm)' },
                  { value: 'neft', label: 'NEFT Bank Transfer' },
                  { value: 'rtgs', label: 'RTGS (Real Time Gross Settlement)' },
                  { value: 'imps', label: 'IMPS (Immediate Payment)' },
                  { value: 'cheque', label: 'Cheque / Demand Draft' },
                  { value: 'card', label: 'Corporate Card / POS' },
                  { value: 'cash', label: 'Cash' },
                ]}
              />
              {f.mode !== 'cash' && (
                <div ref={referenceRef}>
                  <TextField
                    label="UTR / Transaction Reference"
                    required
                    value={f.reference}
                    error={shownError('reference')}
                    onChange={(e) => {
                      const v = e.target.value;
                      setF((prev) => ({ ...prev, reference: v }));
                      setUtrInfo(null);
                      setServerErrors((prev) => {
                        const c = { ...prev };
                        delete c.reference;
                        return c;
                      });
                    }}
                    onBlur={() => {
                      markTouched('reference');
                      const norm = normaliseRef(f.reference);
                      setF((prev) => ({ ...prev, reference: norm }));
                      checkUtr(norm);
                    }}
                    placeholder="e.g. HDFC202611149872"
                    hint="Checked against duplicate UTRs."
                  />
                  {utrInfo?.receiptId && utrInfo?.usedBy && (
                    <p className="mt-1 text-xs text-red-600">
                      View existing receipt:{' '}
                      <Link to={`/sales/payments/${utrInfo.receiptId}`} className="underline font-semibold">
                        {utrInfo.receiptNo || utrInfo.usedBy}
                      </Link>
                    </p>
                  )}
                  {!utrInfo?.usedBy && utrInfo?.reversedUsedBy && (
                    <p className="mt-1 text-xs text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5">
                      This UTR was used on reversed receipt{' '}
                      {utrInfo.reversedReceiptId ? (
                        <Link to={`/sales/payments/${utrInfo.reversedReceiptId}`} className="underline font-semibold">
                          {utrInfo.reversedReceiptNo}
                        </Link>
                      ) : (
                        utrInfo.reversedUsedBy
                      )}
                      .
                    </p>
                  )}
                </div>
              )}
              <div className="sm:col-span-2">
                <SelectField
                  label="Deposited Into Company Bank Account"
                  required={Boolean(banks.data?.length)}
                  value={f.bankAccountId}
                  error={shownError('bankAccountId')}
                  onChange={set('bankAccountId')}
                  placeholder={banks.data?.length ? 'Select bank account…' : 'Default Primary Account (HDFC Current A/c)'}
                  options={(banks.data ?? []).map((b) => ({ value: b.id, label: b.label }))}
                />
              </div>
            </div>

            {utrInfo?.usedBy && (
              <div className="m-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <Banner tone="warning">Warning: This UTR was already recorded on {utrInfo.usedBy}.</Banner>
                {perm('payment:utr_override') && (
                  <div className="mt-3">
                    <TextField
                      label="Manager Authorization Reason for UTR Re-use"
                      value={override}
                      onChange={(e) => setOverride(e.target.value)}
                      placeholder="e.g. Split receipt from same lump-sum batch transfer"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* SECTION 3: Statutory TDS Withholding (Purple Accent) */}
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 border-l-4 border-l-purple-600 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/50 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-100 text-purple-700 shadow-2xs">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">Statutory TDS Deductions</h3>
                  <p className="text-xs text-slate-500">Tax deducted at source under Income Tax Act.</p>
                </div>
              </div>
            </div>

            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div ref={tdsRef}>
                <TextField
                  label={`TDS Deducted by Payer (${currencySymbol()})`}
                  inputMode="decimal"
                  value={f.tds}
                  error={shownError('tds')}
                  onChange={(e) => {
                    const nextVal = sanitizeDecimalInput(e.target.value);
                    setF((prev) => ({ ...prev, tds: nextVal }));
                    setServerErrors((prev) => {
                      const c = { ...prev };
                      delete c.tds;
                      return c;
                    });
                  }}
                  onBlur={() => markTouched('tds')}
                  placeholder="e.g. 990"
                />
              </div>
              <div ref={tdsSectionRef}>
                <TextField
                  label="TDS Section"
                  required={(tdsPaise ?? 0) > 0}
                  value={f.tdsSection}
                  error={shownError('tdsSection')}
                  onChange={set('tdsSection')}
                  onBlur={() => markTouched('tdsSection')}
                  placeholder="e.g. 194J (Professional) or 194C"
                />
              </div>
              <div className="sm:col-span-2">
                <Field label="Accounting Reconciliation Notes">
                  {(fid) => (
                    <Textarea
                      id={fid}
                      value={f.note}
                      onChange={set('note')}
                      placeholder="Add any specific reconciliation remarks or customer correspondence…"
                      rows={2}
                    />
                  )}
                </Field>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Invoice Allocation Card (Indigo Accent, 5 Cols) */}
        <div className="space-y-6 lg:col-span-5">
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 border-l-4 border-l-indigo-600 bg-white shadow-sm sticky top-20">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/50 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 shadow-2xs">
                  <Receipt className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">Invoice Allocation</h3>
                  <p className="text-xs text-slate-500">Apply against open customer invoices.</p>
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setManual(manual ? null : {})}
                className="text-xs min-h-[44px] md:min-h-0"
              >
                {manual ? 'Auto (FIFO)' : 'Manual Pick'}
              </Button>
            </div>

            <div className="p-5 space-y-4">
              {!customerId ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                  Select a customer to load outstanding receivables.
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-xl border border-slate-100">
                    <Table<Open>
                      rows={preview.data?.open ?? []}
                      empty={
                        <div className="p-6 text-center text-xs text-slate-500">
                          No pending unpaid invoices found. Full amount will be recorded as advance.
                        </div>
                      }
                      columns={[
                        { key: 'number', label: 'Invoice No' },
                        { key: 'dueDate', label: 'Due Date', render: (o) => date(o.dueDate) },
                        { key: 'balance', label: 'Outstanding', align: 'right', render: (o) => formatCurrency(o.balance, f.currency) },
                        {
                          key: 'apply',
                          label: 'Settled',
                          align: 'right',
                          render: (o) =>
                            manual ? (
                              <input
                                aria-label={`Apply to ${o.number}`}
                                inputMode="decimal"
                                className="w-24 rounded-lg border border-slate-200 bg-white p-1 text-right text-xs font-semibold focus:border-indigo-500 focus:outline-none"
                                value={manual[o.id] ?? ''}
                                onChange={(e) => setManual({ ...manual, [o.id]: sanitizeDecimalInput(e.target.value) })}
                              />
                            ) : (amountPaise ?? 0) <= 0 ? (
                              <span className="font-semibold text-slate-400">{formatCurrency(0, f.currency)}</span>
                            ) : (
                              <span className="font-semibold text-emerald-700">
                                {formatCurrency(plan?.allocations?.find((a) => a.invoiceId === o.id)?.amount ?? 0, f.currency)}
                              </span>
                            ),
                        },
                      ]}
                    />
                  </div>

                  {!manual && !!plan?.advance && (amountPaise ?? 0) > 0 && (
                    <div className="flex items-center justify-between rounded-xl bg-indigo-50/70 p-3 text-xs text-indigo-900 border border-indigo-100">
                      <span className="font-medium">Unallocated Advance Balance:</span>
                      <span className="font-bold text-sm text-indigo-700">{formatCurrency(plan.advance, f.currency)}</span>
                    </div>
                  )}

                  {/* Summary Box */}
                  <div className="rounded-xl bg-slate-50 p-4 border border-slate-100 space-y-2">
                    <div className="flex justify-between text-xs text-slate-600">
                      <span>Gross Amount:</span>
                      <span className="font-semibold text-slate-900">{amountPaise !== null && amountPaise > 0 ? formatCurrency(amountPaise, f.currency) : formatCurrency(0, f.currency)}</span>
                    </div>
                    {f.currency !== 'INR' && (
                      <div className="flex justify-between text-xs text-slate-500 font-mono">
                        <span>Base ({getActiveCurrency()}):</span>
                        <span>{money(Math.round(((amountPaise ?? 0) / 100) * (Number(f.exchangeRate) || 1) * 100), getActiveCurrency())}</span>
                      </div>
                    )}
                    {(tdsPaise ?? 0) > 0 && f.tdsSection.trim() && (
                      <div className="flex justify-between text-xs text-purple-700">
                        <span>TDS Withheld ({f.tdsSection.trim()}):</span>
                        <span className="font-semibold">- {formatCurrency(tdsPaise!, f.currency)}</span>
                      </div>
                    )}
                    <div className="border-t border-slate-200 pt-2 flex justify-between text-sm font-bold text-slate-900">
                      <span>Net Inward Credit:</span>
                      <span className={netPaise > 0 ? 'text-emerald-700' : 'text-red-600'}>
                        {formatCurrency(netPaise, f.currency)}
                      </span>
                    </div>
                  </div>

                  <div className="hidden md:block">
                    <Button
                      className="w-full shadow-md shadow-indigo-600/20"
                      busy={busy}
                      disabled={!isFormValid}
                      onClick={() => void submit()}
                    >
                      Save Payment Receipt
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Action Bar (above fixed bottom nav) */}
      <div
        className="fixed bottom-16 left-0 right-0 z-30 border-t border-[#DCE7D9] bg-white/95 backdrop-blur-md px-4 pt-2 shadow-lg md:hidden"
        style={{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))' }}
      >
        {firstInvalidReason && (
          <p className="mb-1 text-[11px] font-medium text-amber-700 truncate">{firstInvalidReason}</p>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">Net Inward Credit</span>
            <span className={`font-mono text-sm font-extrabold ${netPaise > 0 ? 'text-emerald-700' : 'text-slate-800'}`}>
              {formatCurrency(netPaise, f.currency)}
            </span>
          </div>
          <div
            onClick={() => {
              if (!isFormValid && !busy) focusFirstInvalid();
            }}
            className="shrink-0"
          >
            <Button
              type="button"
              busy={busy}
              disabled={!isFormValid}
              onClick={() => void submit()}
              className="min-h-[44px] px-4 text-xs font-bold"
            >
              Save Payment Receipt
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
