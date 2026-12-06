/** Settings → Integrations → Hopepitome Lead Research (Google Sheets Automatic Sync) */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { get, patch, post } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useAuth } from '../../lib/auth';
import { Badge, Banner, Button, Card, ErrorState, Skeleton, Table, TextField, toast } from '../../ui';
import { errorToast } from '../../ui/toast';
import { RefreshCw, CheckCircle2, AlertTriangle, Database, Play, Eye } from 'lucide-react';

interface SyncConfig {
  spreadsheetId: string;
  worksheetName: string;
  range: string;
  syncEnabled: boolean;
  syncIntervalMinutes: number;
  mapping: Record<string, string>;
  authMode: 'service_account' | 'oauth' | 'auto';
  status: string;
  lastSyncAt: string | null;
  lastSuccessAt: string | null;
  nextSyncAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  detectedHeaders: string[];
  hasServiceAccount?: boolean;
  hasSyncSecret?: boolean;
  lastRunStats?: {
    totalSourceLeads: number;
    created: number;
    updated: number;
    skipped: number;
    possibleDuplicates: number;
    invalid: number;
    failed: number;
  } | null;
}

interface FieldSpec {
  crmField: string;
  defaultHeader: string;
  label: string;
  required: boolean;
}

interface SyncLogRow {
  id: string;
  syncRunId: string;
  externalLeadId: string | null;
  leadId: string | null;
  companyName: string | null;
  operation: 'Created' | 'Updated' | 'Skipped' | 'Failed';
  reason: string;
  errorDetails: string | null;
  retries: number;
  timestamp: string;
}

interface HopepitomeState {
  config: SyncConfig;
  fieldSpecs: FieldSpec[];
  mappingCheck: { valid: boolean; missingRequired: string[]; unknownColumns: string[] };
  totalImported: number;
  runs: { id: string; trigger: string; startedAt: string; endedAt: string; status: string; error: string | null; stats: SyncConfig['lastRunStats'] }[];
  logs: SyncLogRow[];
  duplicates: { id: string; externalLeadId: string; companyName: string; matchedLeadId: string; matchedCompany: string; matchReason: string; createdAt: string }[];
}

export function HopepitomeSync() {
  const { perm } = useAuth();
  const canWrite = perm('settings:write');
  const qc = useQueryClient();

  const q = useQuery({
    queryKey: ['hopepitome-sync'],
    queryFn: () => get<HopepitomeState>('/admin/integrations/hopepitome'),
  });

  const [spreadsheetId, setSpreadsheetId] = useState('');
  const [worksheetName, setWorksheetName] = useState('Leads');
  const [range, setRange] = useState('A:AD');
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [syncIntervalMinutes, setSyncIntervalMinutes] = useState(15);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewInfo, setPreviewInfo] = useState<{ headers: string[]; totalRows: number; mappingCheck: HopepitomeState['mappingCheck'] } | null>(null);
  const [logRunFilter, setLogRunFilter] = useState('');
  const [logOpFilter, setLogOpFilter] = useState('');
  const [extraLogs, setExtraLogs] = useState<SyncLogRow[]>([]);
  const [logNextCursor, setLogNextCursor] = useState<string | null>(null);
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false);

  const logsQ = useQuery({
    queryKey: ['hopepitome-logs', logRunFilter, logOpFilter],
    queryFn: async () => {
      const p = new URLSearchParams({ limit: '30' });
      if (logRunFilter) p.set('syncRunId', logRunFilter);
      if (logOpFilter) p.set('operation', logOpFilter);
      const res = await get<{ items: SyncLogRow[]; nextCursor: string | null }>(`/admin/integrations/hopepitome/logs?${p.toString()}`);
      setExtraLogs([]);
      setLogNextCursor(res.nextCursor ?? null);
      return res.items;
    },
  });

  const loadMoreLogs = async () => {
    if (!logNextCursor) return;
    setLoadingMoreLogs(true);
    try {
      const p = new URLSearchParams({ limit: '30', cursor: logNextCursor });
      if (logRunFilter) p.set('syncRunId', logRunFilter);
      if (logOpFilter) p.set('operation', logOpFilter);
      const res = await get<{ items: SyncLogRow[]; nextCursor: string | null }>(`/admin/integrations/hopepitome/logs?${p.toString()}`);
      setExtraLogs((prev) => [...prev, ...res.items]);
      setLogNextCursor(res.nextCursor ?? null);
    } catch (e) {
      errorToast(e);
    } finally {
      setLoadingMoreLogs(false);
    }
  };

  useEffect(() => {
    if (!q.data?.config) return;
    const c = q.data.config;
    setSpreadsheetId(c.spreadsheetId);
    setWorksheetName(c.worksheetName);
    setRange(c.range);
    setSyncEnabled(c.syncEnabled);
    setSyncIntervalMinutes(c.syncIntervalMinutes);
    setMapping(c.mapping ?? {});
  }, [q.data]);

  if (q.isLoading) return <Skeleton rows={6} />;
  if (q.error) return <ErrorState error={q.error} retry={() => void q.refetch()} />;

  const data = q.data!;
  const c = data.config;
  const stats = c.lastRunStats;
  const headers = previewInfo?.headers ?? c.detectedHeaders ?? [];
  const mappingCheck = previewInfo?.mappingCheck ?? data.mappingCheck;

  const saveConfig = async (override?: Partial<SyncConfig>) => {
    setSaving(true);
    try {
      await patch('/admin/integrations/hopepitome', {
        spreadsheetId,
        worksheetName,
        range,
        syncEnabled,
        syncIntervalMinutes: Number(syncIntervalMinutes) || 15,
        mapping,
        ...override,
      });
      toast('Integration settings saved');
      void qc.invalidateQueries({ queryKey: ['hopepitome-sync'] });
    } catch (e) {
      errorToast(e);
    } finally {
      setSaving(false);
    }
  };

  const runPreview = async () => {
    setPreviewing(true);
    try {
      const res = await post<{ headers: string[]; totalRows: number; mappingCheck: HopepitomeState['mappingCheck'] }>(
        '/admin/integrations/hopepitome/preview',
        { spreadsheetId, worksheetName, range, mapping },
      );
      setPreviewInfo(res);
      toast(`Detected ${res.headers.length} columns and ${res.totalRows} rows`);
      void qc.invalidateQueries({ queryKey: ['hopepitome-sync'] });
    } catch (e) {
      errorToast(e);
    } finally {
      setPreviewing(false);
    }
  };

  const triggerSync = async (initial = false) => {
    setSyncing(true);
    try {
      const res = await post<{ status?: string; stats?: SyncConfig['lastRunStats']; error?: string; skipped?: string }>(
        '/admin/integrations/hopepitome/sync',
        { initial },
      );
      if (res.skipped === 'already_running') {
        toast('Sync is already running', 'info');
      } else if (res.status === 'failed' || res.status === 'mapping_attention') {
        toast(res.error || `Sync finished with status: ${res.status}`, 'danger');
      } else {
        toast(
          `Sync complete: ${res.stats?.created ?? 0} created, ${res.stats?.updated ?? 0} updated, ${res.stats?.skipped ?? 0} skipped`,
          'success',
        );
      }
      void qc.invalidateQueries({ queryKey: ['hopepitome-sync'] });
      void qc.invalidateQueries({ queryKey: ['leads'] });
    } catch (e) {
      errorToast(e);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-[#202820]">Hopepitome Lead Research — Google Sheets Sync</h2>
          <p className="text-xs text-[#778477]">
            Automatic lead ingestion &amp; enrichment from Hopepitome Market Intelligence ({data.totalImported} synced leads).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={c.status === 'ok' || c.status === 'idle' ? 'success' : c.status === 'partial' ? 'warning' : 'danger'}>
            Status: {c.status.replace('_', ' ')}
          </Badge>
          <Badge tone={c.hasServiceAccount ? 'success' : 'neutral'}>
            {c.hasServiceAccount ? 'Service Account Ready' : 'OAuth / Default Auth'}
          </Badge>
        </div>
      </div>

      {c.lastError && (
        <Banner tone="danger">
          <b>Last Sync Error:</b> {c.lastError}
        </Banner>
      )}

      {!mappingCheck.valid && (
        <Banner tone="warning">
          <b>Mapping Attention Needed:</b>{' '}
          {mappingCheck.missingRequired.length > 0 && `Missing required: ${mappingCheck.missingRequired.join(', ')}. `}
          {mappingCheck.unknownColumns.length > 0 && `Columns not found in sheet: ${mappingCheck.unknownColumns.join(', ')}.`}
        </Banner>
      )}

      {/* Sync Statistics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {[
          { label: 'Source Leads', val: stats?.totalSourceLeads ?? 0 },
          { label: 'Created', val: stats?.created ?? 0, tone: 'text-[#3D7952]' },
          { label: 'Updated', val: stats?.updated ?? 0, tone: 'text-[#233D2D]' },
          { label: 'Skipped', val: stats?.skipped ?? 0 },
          { label: 'Duplicates', val: stats?.possibleDuplicates ?? data.duplicates.length, tone: 'text-amber-700' },
          { label: 'Invalid', val: stats?.invalid ?? 0, tone: 'text-red-600' },
          { label: 'Failed', val: stats?.failed ?? 0, tone: 'text-red-600' },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] p-3">
            <p className="text-[11px] font-medium text-[#778477]">{item.label}</p>
            <p className={`text-lg font-bold mt-0.5 ${item.tone ?? 'text-[#202820]'}`}>{item.val}</p>
          </div>
        ))}
      </div>

      {/* Google Sheets Connection & Controls */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Google Sheets Connection">
          <div className="space-y-3">
            <TextField
              label="Spreadsheet ID"
              value={spreadsheetId}
              disabled={!canWrite}
              onChange={(e) => setSpreadsheetId(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <TextField
                label="Worksheet Name"
                value={worksheetName}
                disabled={!canWrite}
                onChange={(e) => setWorksheetName(e.target.value)}
              />
              <TextField
                label="Source Range"
                value={range}
                disabled={!canWrite}
                onChange={(e) => setRange(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#778477]">
              <span>Last successful sync: <b className="text-[#202820]">{c.lastSuccessAt ? dateTime(c.lastSuccessAt) : 'Never'}</b></span>
              {canWrite && (
                <Button size="sm" variant="secondary" busy={previewing} onClick={() => void runPreview()} className="gap-1.5">
                  <Eye size={14} /> Preview &amp; Validate Sheet
                </Button>
              )}
            </div>
          </div>
        </Card>

        <Card title="Synchronization Controls">
          <div className="space-y-3">
            <label className="flex items-center justify-between rounded-xl border border-[#DCE7D9] bg-[#F5F9F2] px-3.5 py-2.5 text-xs font-semibold text-[#202820]">
              <span>Enable Automatic Scheduled Sync</span>
              <input
                type="checkbox"
                checked={syncEnabled}
                disabled={!canWrite}
                onChange={(e) => setSyncEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#3D7952]"
              />
            </label>
            <TextField
              label="Polling Interval (minutes)"
              type="number"
              min={1}
              max={1440}
              value={String(syncIntervalMinutes)}
              disabled={!canWrite}
              onChange={(e) => setSyncIntervalMinutes(Number(e.target.value))}
            />
            <div className="text-xs text-[#778477] space-y-1">
              <p>Last sync attempt: <b className="text-[#202820]">{c.lastSyncAt ? dateTime(c.lastSyncAt) : 'Never'}</b></p>
              <p>Next scheduled sync: <b className="text-[#202820]">{syncEnabled && c.nextSyncAt ? dateTime(c.nextSyncAt) : 'Paused'}</b></p>
            </div>
            {canWrite && (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" variant="primary" busy={syncing} onClick={() => void triggerSync(false)} className="gap-1.5">
                  <RefreshCw size={14} /> Sync Now
                </Button>
                <Button size="sm" variant="secondary" busy={syncing} onClick={() => void triggerSync(true)} className="gap-1.5">
                  <Play size={14} /> Initial Import
                </Button>
                <Button size="sm" variant="ghost" busy={saving} onClick={() => void saveConfig()} className="gap-1.5">
                  <CheckCircle2 size={14} /> Save Settings
                </Button>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Possible Duplicates Review */}
      {data.duplicates.length > 0 && (
        <Card title="Possible Duplicates Flagged for Manual Review">
          <Table
            rows={data.duplicates}
            columns={[
              { key: 'externalLeadId', label: 'Sheet Lead ID' },
              { key: 'companyName', label: 'Sheet Company' },
              { key: 'matchedLeadId', label: 'Matched CRM Lead' },
              { key: 'matchedCompany', label: 'CRM Company' },
              { key: 'matchReason', label: 'Match Basis', render: (r) => <Badge tone="warning">{r.matchReason}</Badge> },
              { key: 'createdAt', label: 'Detected', render: (r) => dateTime(r.createdAt) },
            ]}
          />
        </Card>
      )}

      {/* Field Mapping (30 Columns) */}
      <Card
        title="Field Mapping (Google Sheet → CRM)"
        actions={
          canWrite && (
            <Button size="sm" variant="secondary" busy={saving} onClick={() => void saveConfig()} className="gap-1">
              <Database size={13} /> Save Mapping
            </Button>
          )
        }
      >
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          {data.fieldSpecs.map((spec) => {
            const currentVal = mapping[spec.crmField] ?? spec.defaultHeader;
            const missingInSheet = headers.length > 0 && currentVal && !headers.some((h) => h.toLowerCase() === currentVal.toLowerCase());
            return (
              <div key={spec.crmField} className="rounded-xl border border-[#DCE7D9] p-2.5 bg-[#F5F9F2]/50">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="font-semibold text-[#202820] truncate">{spec.label}</span>
                  {spec.required && <Badge tone="warning">Required</Badge>}
                </div>
                {headers.length > 0 ? (
                  <select
                    value={currentVal}
                    disabled={!canWrite}
                    onChange={(e) => setMapping({ ...mapping, [spec.crmField]: e.target.value })}
                    className={`w-full rounded-lg border px-2 py-1 text-xs bg-white ${missingInSheet ? 'border-red-400' : 'border-[#DCE7D9]'}`}
                  >
                    <option value="">— Unmapped —</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={currentVal}
                    disabled={!canWrite}
                    onChange={(e) => setMapping({ ...mapping, [spec.crmField]: e.target.value })}
                    className="w-full rounded-lg border border-[#DCE7D9] px-2 py-1 text-xs bg-white"
                  />
                )}
                {missingInSheet && (
                  <p className="mt-1 text-[10px] text-red-600 flex items-center gap-1">
                    <AlertTriangle size={11} /> Column missing in sheet
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Synchronization Activity History */}
      <Card
        title="Synchronization Activity History"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={logRunFilter}
              onChange={(e) => setLogRunFilter(e.target.value)}
              className="rounded-lg border border-[#DCE7D9] bg-white px-2.5 py-1 text-xs"
              aria-label="Filter by Sync Run ID"
            >
              <option value="">All Sync Runs</option>
              {data.runs.map((r) => (
                <option key={r.id} value={r.id}>{r.id} ({r.trigger})</option>
              ))}
            </select>
            <select
              value={logOpFilter}
              onChange={(e) => setLogOpFilter(e.target.value)}
              className="rounded-lg border border-[#DCE7D9] bg-white px-2.5 py-1 text-xs"
              aria-label="Filter by Operation"
            >
              <option value="">All Operations</option>
              <option value="Created">Created</option>
              <option value="Updated">Updated</option>
              <option value="Skipped">Skipped</option>
              <option value="Failed">Failed</option>
            </select>
          </div>
        }
      >
        <Table
          rows={[...(logsQ.data ?? data.logs), ...extraLogs]}
          empty={<p className="text-xs text-[#778477]">No synchronization activity recorded yet.</p>}
          columns={[
            { key: 'timestamp', label: 'Timestamp', render: (r) => <span className="whitespace-nowrap text-xs">{dateTime(r.timestamp)}</span> },
            { key: 'syncRunId', label: 'Run ID', render: (r) => <span className="font-mono text-[11px]">{r.syncRunId}</span> },
            { key: 'externalLeadId', label: 'Sheet Lead ID', render: (r) => r.externalLeadId || '—' },
            { key: 'companyName', label: 'Company', render: (r) => r.companyName || '—' },
            {
              key: 'operation',
              label: 'Operation',
              render: (r) => (
                <Badge tone={r.operation === 'Created' ? 'success' : r.operation === 'Updated' ? 'info' : r.operation === 'Skipped' ? 'neutral' : 'danger'}>
                  {r.operation}
                </Badge>
              ),
            },
            { key: 'reason', label: 'Reason', render: (r) => <span className="text-xs">{r.reason}</span> },
            { key: 'retries', label: 'Retries' },
            { key: 'errorDetails', label: 'Error Details', render: (r) => <span className="text-xs text-red-600">{r.errorDetails || '—'}</span> },
          ]}
        />
        {logNextCursor && (
          <div className="mt-3 flex justify-center">
            <Button size="sm" variant="secondary" busy={loadingMoreLogs} onClick={() => void loadMoreLogs()}>
              Load more
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
