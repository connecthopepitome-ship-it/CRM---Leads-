import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { findDuplicateProduct, formatCurrency, nextServiceCode, validateProductFields } from '@ss/domain';
import { ApiError, patch, post } from '../lib/api';
import { useAppConfig } from '../lib/appConfig';
import { useAuth } from '../lib/auth';
import { broadcastCatalogueChange, useOptions } from './hooks';
import { Banner, Button, Dialog, Field, Select, Textarea, TextField, toast } from '../ui';
import { errorToast } from '../ui/toast';
import { AlertTriangle, BookmarkPlus, Link2 } from 'lucide-react';

export interface LineForCatalogue {
  description: string;
  unit: string;
  rate: string;
  taxCategory?: string;
  taxRatePct: string;
  hsnSac: string;
}

export interface CatalogueProduct {
  id: string;
  label: string;
  name?: string;
  key?: string;
  ratePaise: number;
  taxRatePct: number;
  taxCategory?: string;
  hsnSac: string;
  unit: string;
  description: string;
  status?: string;
  usageCount?: number;
  createdAt?: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  line: LineForCatalogue;
  docCurrency: string;
  baseCurrency: string;
  exchangeRate: number;
  source: {
    docType: 'quote' | 'order' | 'invoice';
    docId?: string;
    docNumber?: string;
    lineId?: string;
  };
  existingProducts: CatalogueProduct[];
  onSaved: (product: any, linkLine: boolean) => void;
  onLinkExisting: (product: CatalogueProduct) => void;
}

export function SaveToCatalogueDialog({
  open,
  onClose,
  line,
  docCurrency,
  baseCurrency,
  exchangeRate,
  source,
  existingProducts,
  onSaved,
  onLinkExisting,
}: Props) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const cfg = useAppConfig().data;
  const unitsQ = useOptions('units');

  const isAdminOrManager = user?.role === 'admin' || user?.role === 'owner' || user?.role === 'sales_manager';
  const isSalesExec = user?.role === 'sales_exec';
  const execDirect = Boolean((cfg as any)?.salesExecCanCreateProductsDirectly);

  const defaultName = useMemo(() => {
    const firstLine = (line.description || '').split(/\r?\n/)[0]?.trim() || '';
    return firstLine.slice(0, 120);
  }, [line.description]);

  const suggestedCode = useMemo(() => {
    return nextServiceCode(existingProducts.map((p) => p.key));
  }, [existingProducts]);

  const [name, setName] = useState(defaultName);
  const [key, setKey] = useState(suggestedCode);
  const [itemType, setItemType] = useState<'service' | 'goods'>('service');
  const [description, setDescription] = useState(line.description || '');
  const [hsnSac, setHsnSac] = useState(line.hsnSac || '');
  const [unit, setUnit] = useState(line.unit || 'Nos');
  const [rate, setRate] = useState(line.rate || '');
  const [taxCategory, setTaxCategory] = useState(line.taxCategory || 'taxable');
  const [taxRatePct, setTaxRatePct] = useState(
    (line.taxCategory || 'taxable') === 'taxable' ? (line.taxRatePct || '18') : '0'
  );
  const [categoryId, setCategoryId] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setKey(suggestedCode);
      setItemType('service');
      setDescription(line.description || '');
      setHsnSac(line.hsnSac || '');
      setUnit(line.unit || 'Nos');
      setRate(line.rate || '');
      const cat = line.taxCategory || 'taxable';
      setTaxCategory(cat);
      setTaxRatePct(cat === 'taxable' ? (line.taxRatePct || '18') : '0');
      setCategoryId('');
      setTagsText('');
      setErrors({});
      setFormError(null);
      setAllowDuplicate(false);
    }
  }, [open, defaultName, suggestedCode, line]);

  const isForeignCurrency = docCurrency !== baseCurrency;
  const numericRate = Number(rate) || 0;
  const effectiveExRate = isForeignCurrency ? (Number(exchangeRate) || 1) : 1;
  const baseRateValue = numericRate * effectiveExRate;
  const baseRatePaise = Math.round(baseRateValue * 100);

  const duplicateMatch = useMemo(() => {
    if (allowDuplicate) return null;
    return findDuplicateProduct(
      { name, key, description },
      existingProducts.map((p) => ({
        id: p.id,
        name: p.label || p.name || '',
        key: p.key,
        ratePaise: p.ratePaise,
        hsnSac: p.hsnSac,
        description: p.description,
        status: p.status,
      })),
    );
  }, [name, key, description, existingProducts, allowDuplicate]);

  const invalidateCatalogue = async (upsertItem?: any) => {
    if (upsertItem?.id) {
      qc.setQueryData<any[]>(['options', 'products'], (prev) => {
        const list = Array.isArray(prev) ? prev : [];
        const d = upsertItem.data || {};
        const normalized = {
          id: upsertItem.id,
          key: upsertItem.key || upsertItem.id,
          label: upsertItem.name,
          name: upsertItem.name,
          status: upsertItem.status || 'active',
          isDefault: Boolean(upsertItem.isDefault),
          data: d,
          ...d,
        };
        const idx = list.findIndex((x) => x.id === upsertItem.id);
        if (idx >= 0) {
          const copy = [...list];
          copy[idx] = normalized;
          return copy;
        }
        return [normalized, ...list];
      });
    }
    broadcastCatalogueChange();
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['options', 'products'], refetchType: 'all' }),
      qc.invalidateQueries({ queryKey: ['options'], refetchType: 'all' }),
      qc.invalidateQueries({ queryKey: ['masters', 'products'], refetchType: 'all' }),
    ]);
  };

  const buildPayload = () => {
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    return {
      name: name.trim(),
      key: key.trim() || undefined,
      data: {
        type: itemType,
        description: description.trim(),
        hsnSac: hsnSac.trim() || null,
        unit: unit || 'Nos',
        ratePaise: baseRatePaise,
        currency: baseCurrency,
        sourceCurrency: docCurrency,
        sourceRate: numericRate,
        exchangeRate: effectiveExRate,
        taxCategory,
        taxRatePct: taxCategory === 'taxable' ? Number(taxRatePct) || 0 : 0,
        categoryId: categoryId.trim() || null,
        tags,
      },
      status: isSalesExec && !execDirect ? 'pending' : 'active',
      source: {
        ...source,
        createdBy: user?.id,
        createdByName: user?.fullName,
      },
    };
  };

  const handleSave = async (linkLine: boolean) => {
    setErrors({});
    setFormError(null);

    const fieldErrors = validateProductFields({
      name,
      hsnSac,
      ratePaise: baseRatePaise,
      taxCategory,
    });
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      setFormError(Object.values(fieldErrors)[0] || 'Please fix validation errors');
      return;
    }

    if (duplicateMatch && !allowDuplicate) {
      setFormError(`Similar item "${duplicateMatch.item.name}" already exists. Choose an option below.`);
      return;
    }

    setBusy(true);
    try {
      const payload = buildPayload();
      const created = await post<any>('/admin/masters/products', payload);
      await invalidateCatalogue(created);
      toast(
        created.status === 'pending'
          ? `"${created.name}" submitted for approval (available on this document)`
          : `"${created.name}" saved to catalogue`,
        'success',
      );
      onSaved(created, linkLine);
      onClose();
    } catch (err: any) {
      if (err instanceof ApiError) {
        const bodyErrs = (err.body?.errors as Record<string, string>) || {};
        if (Object.keys(bodyErrs).length > 0) setErrors(bodyErrs);
        setFormError(err.title || err.message || 'Failed to save item');
      } else {
        setFormError(err?.message || 'Failed to save item');
        errorToast(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateExisting = async () => {
    if (!duplicateMatch) return;
    setBusy(true);
    setFormError(null);
    try {
      const payload = buildPayload();
      const updated = await patch<any>(`/admin/masters/products/${duplicateMatch.item.id}`, {
        name: payload.name,
        data: payload.data,
      });
      await invalidateCatalogue(updated);
      toast(`Updated "${updated.name}" in catalogue`, 'success');
      onSaved(updated, true);
      onClose();
    } catch (err: any) {
      setFormError(err?.title || err?.message || 'Failed to update existing item');
      errorToast(err);
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const matchedProductObj = duplicateMatch
    ? existingProducts.find((p) => p.id === duplicateMatch.item.id)
    : undefined;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Save to catalogue"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            busy={busy}
            onClick={() => void handleSave(false)}
          >
            <BookmarkPlus size={14} />
            Save to catalogue
          </Button>
          <Button
            busy={busy}
            onClick={() => void handleSave(true)}
          >
            <Link2 size={14} />
            Save &amp; link this line
          </Button>
        </div>
      }
    >
      <div className="space-y-3.5 text-sm">
        {isSalesExec && !execDirect && (
          <Banner tone="info">
            Items you add are saved as <b>Pending approval</b>. You can use this item on your current document immediately; Admin / Sales Manager will review it for everyone else.
          </Banner>
        )}

        {formError && <Banner tone="danger">{formError}</Banner>}

        {duplicateMatch && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-3 text-xs space-y-2">
            <div className="flex items-start gap-2 text-amber-900 font-semibold">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
              <span>
                Similar item exists: <b>{duplicateMatch.item.name}</b> ({formatCurrency(duplicateMatch.item.ratePaise ?? 0, baseCurrency)}
                {duplicateMatch.item.hsnSac ? `, SAC ${duplicateMatch.item.hsnSac}` : ''})
              </span>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {matchedProductObj && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onLinkExisting(matchedProductObj);
                    onClose();
                  }}
                >
                  Use existing
                </Button>
              )}
              {isAdminOrManager && (
                <Button
                  size="sm"
                  variant="secondary"
                  busy={busy}
                  onClick={() => void handleUpdateExisting()}
                >
                  Update existing item
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAllowDuplicate(true);
                  setFormError(null);
                }}
              >
                Create anyway
              </Button>
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Name"
            required
            maxLength={120}
            value={name}
            error={errors.name}
            onChange={(e) => {
              setName(e.target.value);
              setAllowDuplicate(false);
            }}
          />
          <TextField
            label="Code / Key (unique)"
            value={key}
            error={errors.key}
            onChange={(e) => {
              setKey(e.target.value);
              setAllowDuplicate(false);
            }}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Type
            <Select value={itemType} onChange={(e) => setItemType(e.target.value as 'service' | 'goods')}>
              <option value="service">Service</option>
              <option value="goods">Goods</option>
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Unit
            <Select value={unit} onChange={(e) => setUnit(e.target.value)}>
              {unit && !(unitsQ.data ?? []).some((u) => (u.name || u.label) === unit) && (
                <option value={unit}>{unit}</option>
              )}
              {(unitsQ.data ?? []).map((u) => (
                <option key={u.id} value={u.name || u.label}>
                  {u.label}
                </option>
              ))}
            </Select>
          </label>
        </div>

        <Field label="Description">
          {(fid) => (
            <Textarea
              id={fid}
              rows={3}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setAllowDuplicate(false);
              }}
            />
          )}
        </Field>

        <div className="grid gap-3 sm:grid-cols-3">
          <TextField
            label={`Default Rate (${docCurrency})`}
            type="number"
            step="0.01"
            required
            value={rate}
            error={errors.ratePaise}
            onChange={(e) => setRate(e.target.value)}
          />
          <label className="flex flex-col gap-1 text-sm font-medium">
            Tax Category
            <Select
              value={taxCategory}
              onChange={(e) => {
                const v = e.target.value;
                setTaxCategory(v);
                if (v !== 'taxable') setTaxRatePct('0');
                else if (taxRatePct === '0') setTaxRatePct('18');
              }}
            >
              <option value="taxable">Taxable</option>
              <option value="exempt">Exempt</option>
              <option value="nil_rated">Nil-rated</option>
              <option value="non_gst">Non-GST</option>
              <option value="zero_rated">Zero-rated</option>
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            GST %
            <Select
              value={taxRatePct}
              disabled={taxCategory !== 'taxable'}
              onChange={(e) => setTaxRatePct(e.target.value)}
            >
              <option value="0">0%</option>
              <option value="5">5%</option>
              <option value="12">12%</option>
              <option value="18">18%</option>
              <option value="28">28%</option>
            </Select>
          </label>
        </div>

        {isForeignCurrency && (
          <div className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-xs text-blue-900">
            Converted to base currency ({baseCurrency}):{' '}
            <b>{formatCurrency(Math.round(numericRate * 100), docCurrency)}</b> @ {effectiveExRate} ={' '}
            <b>{formatCurrency(baseRatePaise, baseCurrency)}</b> (stored in catalogue)
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label={taxCategory === 'taxable' ? 'HSN / SAC (4-8 digits)' : 'HSN / SAC (optional)'}
            required={taxCategory === 'taxable'}
            value={hsnSac}
            error={errors.hsnSac}
            placeholder="e.g. 998314"
            onChange={(e) => setHsnSac(e.target.value)}
          />
          <TextField
            label="Category / Group (optional)"
            value={categoryId}
            placeholder="e.g. Web Services"
            onChange={(e) => setCategoryId(e.target.value)}
          />
        </div>

        <TextField
          label="Tags (optional, comma-separated)"
          value={tagsText}
          placeholder="e.g. web, retainer, design"
          onChange={(e) => setTagsText(e.target.value)}
        />
      </div>
    </Dialog>
  );
}

