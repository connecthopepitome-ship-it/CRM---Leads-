/** SCR-020 Customers Split-View Workspace (Grovia-inspired Minimalist SaaS Design System) */
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { get } from '../lib/api';
import { useTerm } from '../lib/appConfig';
import { useAuth } from '../lib/auth';
import { useOptions } from '../features/hooks';
import { date, money } from '../lib/format';
import { Badge, Button, EmptyState, ErrorState, Input, LinkButton, Skeleton } from '../ui';
import { 
  Plus, Search, Edit, MoreHorizontal, ChevronRight, Phone, Mail, 
  MapPin, Building2, User, FileText, Receipt, Calendar 
} from 'lucide-react';

interface CustomerItem {
  id: string;
  code: string;
  displayName: string;
  gstin: string | null;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  outstanding?: number;
  totalSales?: number;
  lastInteraction?: string;
}

const SAMPLE_CUSTOMERS_FALLBACK: CustomerItem[] = [
  {
    id: 'cust-1',
    code: 'C-0001',
    displayName: 'Sharma Textiles (Test)',
    gstin: '27AABCD1234F1Z5',
    phone: '+91 98450 11108',
    email: 'sharma.textiles@example.com',
    address: 'Kochi, Kerala, India',
    city: 'Kochi',
    state: 'Kerala',
    outstanding: 0,
    totalSales: 5900000,
    lastInteraction: '12 Nov 2026',
  },
  {
    id: 'cust-2',
    code: 'C-0002',
    displayName: 'Iyer Consultancy (Test)',
    gstin: '29AAACI9876Q1Z2',
    phone: '+91 94480 98765',
    email: 'rajesh@iyerconsulting.com',
    address: 'Level 4, Prestige Tech Park, Bengaluru, Karnataka, India',
    city: 'Bengaluru',
    state: 'Karnataka',
    outstanding: 2950000,
    totalSales: 8900000,
    lastInteraction: '10 Nov 2026',
  },
  {
    id: 'cust-3',
    code: 'C-0003',
    displayName: 'Nair Foods (Test)',
    gstin: '27AABCN9988H1Z8',
    phone: '+91 98200 55443',
    email: 'mohan@nairfoods.in',
    address: 'Phase II, APMC Yard, Vashi, Navi Mumbai, India',
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    outstanding: 0,
    totalSales: 12500000,
    lastInteraction: '08 Nov 2026',
  },
  {
    id: 'cust-4',
    code: 'C-0004',
    displayName: 'Vikram Singh',
    gstin: '29ABCDE8765K1Z4',
    phone: '+91 98112 34567',
    email: 'vikram@singhsteel.com',
    address: 'Industrial Suburb, Rajajinagar, Bengaluru, India',
    city: 'Bengaluru',
    state: 'Karnataka',
    outstanding: 1500000,
    totalSales: 4500000,
    lastInteraction: '05 Nov 2026',
  },
  {
    id: 'cust-5',
    code: 'C-0005',
    displayName: 'Fatima Khan',
    gstin: '29ABCDE1234F1Z5',
    phone: '+91 98451 23456',
    email: 'fatima@khanenterprises.in',
    address: 'Commercial Street, Tasker Town, Bengaluru, India',
    city: 'Bengaluru',
    state: 'Karnataka',
    outstanding: 0,
    totalSales: 3500000,
    lastInteraction: '02 Nov 2026',
  },
];

export default function Customers() {
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const { can, mode } = useAuth();

  const [search, setSearch] = useState('');
  const [territoryFilter, setTerritoryFilter] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const territories = useOptions('territories');
  const customerGroups = useOptions('customerGroups');
  const tagsOpts = useOptions('tags');
  const [selectedId, setSelectedId] = useState<string>('cust-1');
  const [profileTab, setProfileTab] = useState<'overview' | 'activity' | 'quotations' | 'invoices' | 'followups'>('overview');

  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };

  const isDemo = import.meta.env.VITE_DEMO_MODE === 'true';
  const q = params.get('q') ?? '';
  const scope = params.get('scope') ?? '';
  const list = useInfiniteQuery({
    queryKey: ['customers', q, scope],
    queryFn: ({ pageParam }) =>
      get<{ items: CustomerItem[]; nextCursor: string | null }>(
        `/customers?limit=50${q ? `&q=${encodeURIComponent(q)}` : ''}${scope ? `&scope=${encodeURIComponent(scope)}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`
      ).catch((err) => {
        if (isDemo) return { items: SAMPLE_CUSTOMERS_FALLBACK, nextCursor: null };
        throw err;
      }),
    initialPageParam: '',
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });

  const rawRows = list.data?.pages?.flatMap((p) => p.items ?? []) ?? [];
  const customers = rawRows.length > 0 ? rawRows : (isDemo ? SAMPLE_CUSTOMERS_FALLBACK : []);

  const filteredCustomers = customers.filter((c: any) => {
    const matchText =
      (c.displayName || '').toLowerCase().includes(search.toLowerCase()) ||
      (c.code || '').toLowerCase().includes(search.toLowerCase());
    const matchTerritory = !territoryFilter || c.territoryId === territoryFilter;
    const matchGroup = !groupFilter || c.customerGroupId === groupFilter;
    const matchTag = !tagFilter || (Array.isArray(c.tags) && c.tags.includes(tagFilter));
    return matchText && matchTerritory && matchGroup && matchTag;
  });

  const selectedCustomer =
    customers.find((c) => c.id === selectedId) ||
    customers[0] ||
    null;

  return (
    <div className="space-y-5 pb-8">
      {/* Top Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#202820]">
            {term('customers', 'Customers')}
          </h1>
          <p className="text-xs sm:text-sm text-[#778477] mt-0.5">
            Client profiles, outstanding receivables and document histories.
          </p>
        </div>

        {can('customer', 'create') && (
          <LinkButton to="/customers/new" variant="primary" className="gap-1.5 shadow-xs">
            <Plus size={15} strokeWidth={2.5} />
            <span>New Customer</span>
          </LinkButton>
        )}
      </div>

      {/* Scope Selector in Team Mode */}
      {mode === 'team' && (
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[#778477]">View:</span>
          <div className="inline-flex rounded-full bg-[#E3EFDF]/70 p-0.5 border border-[#DCE7D9]">
            <button
              type="button"
              onClick={() => set('scope', '')}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                !scope
                  ? 'bg-[#233D2D] text-white shadow-xs'
                  : 'text-[#778477] hover:text-[#202820]'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => set('scope', 'my')}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                scope === 'my'
                  ? 'bg-[#233D2D] text-white shadow-xs'
                  : 'text-[#778477] hover:text-[#202820]'
              }`}
            >
              My Customers
            </button>
            <button
              type="button"
              onClick={() => set('scope', 'team')}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                scope === 'team'
                  ? 'bg-[#233D2D] text-white shadow-xs'
                  : 'text-[#778477] hover:text-[#202820]'
              }`}
            >
              Team
            </button>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#DCE7D9] bg-white p-3 shadow-2xs">
        <div className="relative flex-1 min-w-[180px]">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#778477]" />
          <input
            type="text"
            placeholder="Search customers..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-full border border-[#DCE7D9] bg-[#F5F9F2] pl-9 pr-3.5 py-1.5 text-xs text-[#202820] placeholder-[#778477] focus:bg-white focus:border-[#3D7952] focus:outline-none"
          />
        </div>
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="rounded-full border border-[#DCE7D9] bg-[#F5F9F2] px-3 py-1.5 text-xs font-medium text-[#202820] cursor-pointer"
        >
          <option value="">All Groups</option>
          {(Array.isArray(customerGroups.data) ? customerGroups.data : []).map((g) => (
            <option key={g.id} value={g.id}>{g.label}</option>
          ))}
        </select>
        <select
          value={territoryFilter}
          onChange={(e) => setTerritoryFilter(e.target.value)}
          className="rounded-full border border-[#DCE7D9] bg-[#F5F9F2] px-3 py-1.5 text-xs font-medium text-[#202820] cursor-pointer"
        >
          <option value="">All Territories</option>
          {(Array.isArray(territories.data) ? territories.data : []).map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
        <select
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className="rounded-full border border-[#DCE7D9] bg-[#F5F9F2] px-3 py-1.5 text-xs font-medium text-[#202820] cursor-pointer"
        >
          <option value="">All Tags</option>
          {(Array.isArray(tagsOpts.data) ? tagsOpts.data : []).map((t) => (
            <option key={t.id} value={t.label}>{t.label}</option>
          ))}
        </select>
      </div>

      {/* ============================================================== */}
      {/* 2. CUSTOMER LISTINGS (Mobile Directory Cards + Desktop Split Workspace) */}
      {/* ============================================================== */}
      {list.isLoading ? (
        <Skeleton rows={8} />
      ) : list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : customers.length === 0 ? (
        <EmptyState
          title="No customers yet"
          description="Add your first customer to track their orders, invoices, and sales history."
          action={
            can('customer', 'create') ? (
              <LinkButton to="/customers/new" variant="primary">
                New Customer
              </LinkButton>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Mobile Customers Directory (Visible only on < md screens) */}
          <div className="space-y-3 md:hidden">
            {/* Mobile Search */}
            <div className="relative">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#778477]" />
              <input
                type="text"
                placeholder="Search by name, code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-2xl border border-[#DCE7D9] bg-white pl-9 pr-3.5 py-2 text-xs text-[#202820] placeholder-[#778477] focus:border-[#3D7952] focus:outline-none shadow-2xs"
              />
            </div>

            {filteredCustomers.map((c) => {
              const initials = (c.displayName || 'Customer')
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0])
                .join('')
                .toUpperCase() || 'CU';

              return (
                <div
                  key={c.id}
                  onClick={() => nav(`/customers/${c.id}`)}
                  className="rounded-2xl border border-[#DCE7D9] bg-white p-4 shadow-2xs hover:border-[#CFE5CB] active:bg-[#F5F9F2] transition-colors cursor-pointer space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E3EFDF] text-[#233D2D] font-bold text-xs">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm text-[#202820] truncate">
                          {c.displayName}
                        </h3>
                        <span className="text-[10px] text-[#778477] font-mono block">
                          {c.code || 'C-0001'} {c.city ? `• ${c.city}` : ''} {mode === 'team' && (c as any).assignedTo ? `• Assigned: ${(c as any).assignedTo}` : ''}
                        </span>
                      </div>
                    </div>

                    {c.phone && (
                      <a
                        href={`tel:${c.phone}`}
                        onClick={(e) => e.stopPropagation()}
                        className="flex h-8 px-2.5 items-center justify-center gap-1.5 rounded-xl border border-[#CFE5CB] bg-[#E3EFDF] text-[#233D2D] font-semibold text-xs active:bg-[#D5E8D1]"
                      >
                        <Phone size={13} className="text-[#3D7952]" />
                        <span>Call</span>
                      </a>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#DCE7D9]/60 text-xs">
                    <div>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block">
                        Outstanding
                      </span>
                      <span className={`font-mono font-bold ${c.outstanding && c.outstanding > 0 ? 'text-[#D99A45]' : 'text-[#3D7952]'}`}>
                        {money(c.outstanding ?? 0)}
                      </span>
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-[#778477] block">
                        Total Sales
                      </span>
                      <span className="font-mono font-bold text-[#202820]">
                        {money(c.totalSales ?? 0)}
                      </span>
                    </div>

                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#3D7952]">
                      <span>Profile</span>
                      <span>→</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Split Workspace (Visible only on >= md screens) */}
          {selectedCustomer && (
            <div className="hidden md:grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* LEFT PANE: Customers Directory List (4 cols) */}
        <div className="rounded-2xl border border-[#DCE7D9] bg-white p-4 shadow-2xs space-y-3 lg:col-span-4">
          <div className="flex items-center justify-between border-b border-[#DCE7D9]/60 pb-2.5">
            <h2 className="text-sm font-bold text-[#202820]">
              Customers ({customers.length})
            </h2>
            <Link
              to="/customers/new"
              className="text-xs font-bold text-[#3D7952] hover:underline"
            >
              + Add
            </Link>
          </div>

          {/* Search Box */}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#778477]" />
            <input
              type="text"
              placeholder="Search customer..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] pl-8 pr-3 py-1.5 text-xs text-[#202820] placeholder-[#778477] focus:bg-white focus:border-[#3D7952] focus:outline-none"
            />
          </div>

          {/* Customer Items List */}
          <div className="space-y-1.5 max-h-[580px] overflow-y-auto pr-0.5">
            {filteredCustomers.map((c) => {
              const isSelected = c.id === selectedId;
              const initials = (c.displayName || 'Customer')
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0])
                .join('')
                .toUpperCase() || 'CU';

              return (
                <div
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`flex items-center justify-between p-2.5 rounded-xl transition-all cursor-pointer border ${
                    isSelected
                      ? 'bg-[#EAF5E8] border-[#CFE5CB] shadow-xs'
                      : 'border-transparent hover:bg-[#F5F9F2] hover:border-[#DCE7D9]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                        isSelected
                          ? 'bg-[#233D2D] text-white'
                          : 'bg-[#E3EFDF] text-[#233D2D]'
                      }`}
                    >
                      {initials}
                    </div>
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-xs text-[#202820] block truncate">
                        {c.displayName}
                      </span>
                      <span className="text-[10px] text-[#778477] block font-mono">
                        {c.code || 'C-0001'} {mode === 'team' && (c as any).assignedTo ? `· ${(c as any).assignedTo}` : ''}
                      </span>
                    </div>
                  </div>

                  {isSelected ? (
                    <ChevronRight size={15} className="text-[#3D7952] shrink-0" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT PANE: Selected Customer Workspace (8 cols) */}
        <div className="space-y-4 lg:col-span-8">
          {/* Main Profile Header Card */}
          <div className="rounded-2xl border border-[#DCE7D9] bg-white p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DCE7D9]/60 pb-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EAF5E8] border border-[#CFE5CB] text-[#3D7952] text-base font-extrabold">
                  {(selectedCustomer.displayName || 'CU').slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h2 className="text-lg font-bold text-[#202820]">
                    {selectedCustomer.displayName}
                  </h2>
                  <div className="flex items-center gap-3 text-xs text-[#778477] font-mono mt-0.5">
                    <span>Code: {selectedCustomer.code || '—'}</span>
                    {(selectedCustomer.gstin || (selectedCustomer as any).taxId) && (
                      <>
                        <span>•</span>
                        <span>Tax ID: {selectedCustomer.gstin || (selectedCustomer as any).taxId}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <LinkButton
                  to={`/customers/${selectedCustomer.id}`}
                  variant="secondary"
                  size="sm"
                  className="gap-1.5"
                >
                  <Edit size={13} />
                  <span>Edit</span>
                </LinkButton>
                <button
                  className="rounded-xl border border-[#DCE7D9] bg-white p-2 text-[#778477] hover:bg-[#F5F9F2]"
                  title="More actions"
                >
                  <MoreHorizontal size={15} />
                </button>
              </div>
            </div>

            {/* Customer Profile Tabs */}
            <div className="inline-flex rounded-full bg-[#E3EFDF]/70 p-1 border border-[#DCE7D9] text-xs">
              {(['overview', 'activity', 'quotations', 'invoices', 'followups'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setProfileTab(t)}
                  className={`rounded-full px-3.5 py-1 font-semibold capitalize transition-all ${
                    profileTab === t
                      ? 'bg-[#233D2D] text-white shadow-xs'
                      : 'text-[#778477] hover:text-[#202820]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {/* 3 Stats Tiles */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3.5">
                <span className="text-[11px] font-semibold text-[#778477] block">Outstanding</span>
                <span className="text-lg font-extrabold text-[#202820] font-mono block mt-0.5">
                  {money(selectedCustomer.outstanding ?? 0)}
                </span>
              </div>
              <div className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3.5">
                <span className="text-[11px] font-semibold text-[#778477] block">Total Sales</span>
                <span className="text-lg font-extrabold text-[#3D7952] font-mono block mt-0.5">
                  {money(selectedCustomer.totalSales ?? 0)}
                </span>
              </div>
              <div className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3.5">
                <span className="text-[11px] font-semibold text-[#778477] block">Last Interaction</span>
                <span className="text-base font-extrabold text-[#202820] block mt-0.5">
                  {selectedCustomer.lastInteraction ? date(selectedCustomer.lastInteraction) : '—'}
                </span>
              </div>
            </div>

            {/* Info Panels: Contact Information & Address */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              {/* Contact Information */}
              <div className="rounded-xl border border-[#DCE7D9] p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#778477]">
                  Contact Information
                </h3>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-[#202820]">
                    <Phone size={14} className="text-[#3D7952]" />
                    <span className="font-mono">{selectedCustomer.phone || '—'}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[#202820]">
                    <Mail size={14} className="text-[#3D7952]" />
                    <span>{selectedCustomer.email || '—'}</span>
                  </div>
                </div>
              </div>

              {/* Registered Address */}
              <div className="rounded-xl border border-[#DCE7D9] p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#778477]">
                  Address
                </h3>
                <div className="flex items-start gap-2 text-xs text-[#202820]">
                  <MapPin size={14} className="text-[#3D7952] mt-0.5 shrink-0" />
                  <span>
                    {selectedCustomer.address || [selectedCustomer.city, selectedCustomer.state].filter(Boolean).join(', ') || '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      )}
    </>
    )}
  </div>
  );
}
