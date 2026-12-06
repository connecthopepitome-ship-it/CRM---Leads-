import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import { get } from '../lib/api';
import { errorToast } from '../ui/toast';

const catalogueChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ss-catalogue') : null;

export function broadcastCatalogueChange() {
  catalogueChannel?.postMessage({ type: 'products_changed', at: Date.now() });
}

export interface Option {
  id: string;
  key: string | null;
  label: string;
  isDefault: boolean;
  data: Record<string, unknown>;
}

/** API-051 lookups, cached at most 60 s and refreshed on mount / window focus / cross-tab broadcast. */
export function useOptions(type: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (type !== 'products' || !catalogueChannel) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'products_changed') {
        void qc.invalidateQueries({ queryKey: ['options', 'products'], refetchType: 'all' });
      }
    };
    catalogueChannel.addEventListener('message', onMsg);
    return () => catalogueChannel.removeEventListener('message', onMsg);
  }, [type, qc]);

  return useQuery({
    queryKey: ['options', type],
    queryFn: () =>
      get<any>(`/masters/${type}/options`).then((r) => {
        const raw = Array.isArray(r) ? r : Array.isArray(r?.items) ? r.items : [];
        return raw.map((item: any) => ({
          ...item,
          id: item.id ?? item.key ?? String(item.value ?? ''),
          label: item.label || item.name || item.displayName || item.bankName || item.key || String(item.id ?? ''),
        })) as Option[];
      }),
    staleTime: 60_000,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
  });
}

export function useUsers(enabled = true) {
  return useQuery({ queryKey: ['users'], queryFn: () => get<{ items: { id: string; fullName: string; role: string; status: string }[] }>('/admin/users').then((r) => r.items), enabled, staleTime: 300_000 });
}

/** Mutation that toasts errors and invalidates the given keys on success. */
export function useAction<TArgs, TOut>(fn: (a: TArgs) => Promise<TOut>, invalidate: QueryKey[] = [], onSuccess?: (o: TOut) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (o) => {
      for (const k of invalidate) void qc.invalidateQueries({ queryKey: k });
      onSuccess?.(o);
    },
    onError: errorToast,
  });
}

export interface Lead {
  id: string;
  name: string;
  phone: string | null;
  phoneRaw: string | null;
  phoneValid: boolean;
  additionalPhones?: string[];
  email: string | null;
  additionalEmails?: string[];
  company: string | null;
  address?: string | null;
  city: string | null;
  state?: string | null;
  stateCode?: string | null;
  country?: string | null;
  pincode: string | null;
  stage: string;
  ownerId: string;
  sourceId: string;
  consentBasis: string;
  slaStatus: string;
  slaDueAt: string;
  firstContactAt: string | null;
  nextFollowUpAt: string | null;
  labels: string[];
  tags: string[];
  expectedValue: number | null;
  customerId: string | null;
  mergedIntoId: string | null;
  notes: string | null;
  createdAt: string;
  version: number;
  // Hopepitome Market Intelligence & Google Sheets Sync fields
  externalLeadId?: string | null;
  industry?: string | null;
  servicesRequired?: string | null;
  qualificationEvidence?: string | null;
  websiteUrl?: string | null;
  websiteDomain?: string | null;
  linkedinUrl?: string | null;
  instagramUrl?: string | null;
  googleRating?: number | null;
  googleReviewCount?: number | null;
  companySize?: string | null;
  socialMediaAuditNotes?: string | null;
  digitalMarketingOpportunity?: string | null;
  keralaConnection?: string | null;
  keralaConnected?: boolean;
  serviceFitScore?: number | null;
  socialGapScore?: number | null;
  smeFitScore?: number | null;
  marketFitScore?: number | null;
  contactabilityScore?: number | null;
  qualificationScore?: number | null;
  leadPriority?: string | null;
  priorityLabel?: string | null;
  researchConfidence?: string | null;
  recommendedAction?: string | null;
  sourceLeadStatus?: string | null;
  researchSources?: string | null;
  lastVerifiedDate?: string | null;
  leadSource?: string | null;
  leadSourceChannel?: string | null;
  campaign?: string | null;
  serviceProvider?: string | null;
  businessSegment?: string | null;
  lastSyncedAt?: string | null;
  syncStatus?: string | null;
  duplicateReviewStatus?: string | null;
  possibleDuplicateOf?: string | null;
}

export interface Activity {
  id: string;
  type: string;
  status: string;
  note: string | null;
  outcomeLabel: string | null;
  userName: string;
  occurredAt: string;
  pending?: boolean;
}
