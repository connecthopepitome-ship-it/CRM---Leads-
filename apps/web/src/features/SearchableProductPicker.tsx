import { useEffect, useMemo, useRef, useState } from 'react';
import { money } from '../lib/format';
import { ChevronDown, Search } from 'lucide-react';
import type { CatalogueProduct } from './SaveToCatalogueDialog';

interface Props {
  value: string | null;
  fallbackLabel?: string | null;
  products: CatalogueProduct[];
  onChange: (productId: string) => void;
}

export function SearchableProductPicker({ value, fallbackLabel, products, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const selected = useMemo(() => products.find((p) => p.id === value) || null, [products, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        (p.key && p.key.toLowerCase().includes(q)) ||
        (p.hsnSac && p.hsnSac.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q))
    );
  }, [products, query]);

  return (
    <div ref={ref} className="relative w-full">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setQuery('');
        }}
        className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50/50 border border-emerald-200/80 rounded-lg px-2.5 py-1.5 hover:border-emerald-400 focus:outline-none text-left"
      >
        <span className="truncate">
          {selected ? (
            <>
              {selected.label}
              {selected.status === 'pending' && (
                <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.2 rounded">
                  Pending
                </span>
              )}
            </>
          ) : value && fallbackLabel ? (
            fallbackLabel
          ) : (
            'Custom Free Text'
          )}
        </span>
        <ChevronDown size={13} className="shrink-0 text-emerald-600" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-40 mt-1 w-full min-w-[260px] rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 flex items-center gap-1.5 bg-slate-50">
            <Search size={13} className="text-slate-400 shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, code, or SAC..."
              autoFocus
              className="w-full bg-transparent text-xs text-slate-800 focus:outline-none"
            />
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className={`w-full text-left px-3 py-2 text-xs hover:bg-slate-50 flex items-center justify-between ${
                !value ? 'bg-emerald-50/70 font-bold text-emerald-900' : 'text-slate-700 font-medium'
              }`}
            >
              <span>Custom Free Text</span>
              <span className="text-[10px] text-slate-400">Free-form</span>
            </button>

            {filtered.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onChange(p.id);
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-2 text-xs hover:bg-emerald-50/60 transition-colors ${
                  value === p.id ? 'bg-emerald-50/80' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 truncate">
                    {p.label}
                    {p.status === 'pending' && (
                      <span className="ml-1.5 text-[9px] font-bold text-amber-700 bg-amber-100 px-1 py-0.2 rounded">
                        Pending
                      </span>
                    )}
                  </span>
                  <span className="font-mono font-bold text-slate-800 shrink-0">{money(p.ratePaise)}</span>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] text-slate-500 mt-0.5">
                  {p.key && <span className="font-mono">{p.key}</span>}
                  {p.key && <span>·</span>}
                  <span>{p.unit || 'Nos'}</span>
                  <span>·</span>
                  <span>{p.taxCategory && p.taxCategory !== 'taxable' ? p.taxCategory.replace('_', ' ') : `GST ${p.taxRatePct}%`}</span>
                  {p.hsnSac && (
                    <>
                      <span>·</span>
                      <span>SAC {p.hsnSac}</span>
                    </>
                  )}
                </div>
              </button>
            ))}

            {filtered.length === 0 && (
              <div className="px-3 py-3 text-xs text-slate-400 text-center">No matching items</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

