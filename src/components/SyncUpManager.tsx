import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { SyncUp, SyncUpAiReport, SyncUpEntry, VALIDATION_LIMITS } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatDateLong, getTodayInTimezone } from '../lib/dateUtils';
import {
  createSyncUp,
  deleteSyncUp,
  saveSyncUpAiReport,
  sortSyncUpsDesc,
  updateSyncUpStatus,
} from '../lib/firestoreService';
import {
  exportSyncUpCsv,
  exportSyncUpExcel,
  formatSyncUpMarkdown,
} from '../lib/exportUtils';

function getShareUrl(syncUpId: string): string {
  if (typeof window === 'undefined') return `?syncup=${syncUpId}`;
  return `${window.location.origin}/?syncup=${syncUpId}`;
}

function formatEntryTimestamp(entry: SyncUpEntry): string {
  const ts = entry.updatedAt ?? entry.createdAt;
  if (!ts) return 'Just now';
  try {
    return ts.toDate().toLocaleString('en-IN', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const SyncUpManager: React.FC = () => {
  const { userProfile, settings } = useAuth();
  const today = getTodayInTimezone(settings.timezone);

  const [syncUps, setSyncUps] = useState<SyncUp[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Create form state
  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState(today);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Selected Sync-Up entries & report state
  const [entries, setEntries] = useState<SyncUpEntry[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [generatingReport, setGeneratingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);

  // Subscribe to creator's own Sync-Ups
  useEffect(() => {
    if (!userProfile) return;
    setLoadingList(true);
    const q = query(collection(db, 'syncUps'), where('creatorUid', '==', userProfile.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = sortSyncUpsDesc(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SyncUp, 'id'>),
          }))
        );
        setSyncUps(list);
        setLoadingList(false);
        setSelectedId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
      },
      (err) => {
        setLoadingList(false);
        handleFirestoreError(err, OperationType.LIST, 'syncUps');
      }
    );
    return () => unsub();
  }, [userProfile]);

  const selectedSyncUp = useMemo(
    () => syncUps.find((s) => s.id === selectedId) ?? null,
    [syncUps, selectedId]
  );

  // Subscribe to entries of the selected Sync-Up (enforces creatorUid == uid rule)
  useEffect(() => {
    if (!userProfile || !selectedSyncUp) {
      setEntries([]);
      return;
    }
    setEntriesLoading(true);
    setReportError(null);

    const q = query(
      collection(db, 'syncUps', selectedSyncUp.id, 'entries'),
      where('creatorUid', '==', userProfile.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SyncUpEntry, 'id'>),
          }))
          .sort((a, b) => {
            const aMs = a.updatedAt?.toMillis() ?? a.createdAt?.toMillis() ?? 0;
            const bMs = b.updatedAt?.toMillis() ?? b.createdAt?.toMillis() ?? 0;
            return bMs - aMs;
          });
        setEntries(list);
        setEntriesLoading(false);
      },
      (err) => {
        setEntriesLoading(false);
        handleFirestoreError(
          err,
          OperationType.LIST,
          `syncUps/${selectedSyncUp.id}/entries`
        );
      }
    );
    return () => unsub();
  }, [userProfile, selectedSyncUp?.id]);

  const handleCreateSyncUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) return;
    setCreateError(null);
    const title = newTitle.trim();
    if (!title) {
      setCreateError('Please enter a name for the sync-up.');
      return;
    }
    if (!newDate || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      setCreateError('Please select a valid date.');
      return;
    }

    setCreating(true);
    try {
      const id = await createSyncUp({
        title,
        date: newDate,
        creator: userProfile,
      });
      setNewTitle('');
      setSelectedId(id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create sync-up.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyShareLink = async (syncUpId: string) => {
    try {
      await navigator.clipboard.writeText(getShareUrl(syncUpId));
      setCopiedId(syncUpId);
      window.setTimeout(() => setCopiedId((curr) => (curr === syncUpId ? null : curr)), 2200);
    } catch {
      // Fallback ignored if clipboard permissions restricted
    }
  };

  const handleToggleStatus = async () => {
    if (!selectedSyncUp) return;
    setTogglingStatus(true);
    try {
      const nextStatus = selectedSyncUp.status === 'open' ? 'closed' : 'open';
      await updateSyncUpStatus(selectedSyncUp.id, nextStatus);
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleDeleteSyncUp = async (id: string) => {
    setDeleting(true);
    try {
      const target = syncUps.find((s) => s.id === id);
      await deleteSyncUp(id, target?.creatorUid ?? userProfile?.uid);
      setConfirmDeleteId(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleGenerateReport = async () => {
    if (!selectedSyncUp || entries.length === 0) return;
    setGeneratingReport(true);
    setReportError(null);
    try {
      const res = await fetch('/api/syncups/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedSyncUp.title,
          date: selectedSyncUp.date,
          creatorName: selectedSyncUp.creatorName,
          entries: entries.map((e) => ({
            participantName: e.participantName,
            tasksText: e.tasksText,
          })),
        }),
      });
      const data = (await res.json()) as { report?: SyncUpAiReport; error?: string };
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'Could not generate sync-up report.');
      }
      await saveSyncUpAiReport(selectedSyncUp.id, data.report);
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'Failed to generate AI summary report.'
      );
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!selectedSyncUp) return;
    const md = formatSyncUpMarkdown(selectedSyncUp, entries);
    await navigator.clipboard.writeText(md);
    setCopiedMarkdown(true);
    window.setTimeout(() => setCopiedMarkdown(false), 2200);
  };

  return (
    <div className="space-y-6">
      {/* Create Sync-Up Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-slate-900">Create Sync-Up Session</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Select a date, name your sync-up, and share the generated link with your team. No login is needed for subordinates to record updates.
          </p>
        </div>

        {createError && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{createError}</span>
          </div>
        )}

        <form
          onSubmit={(e) => void handleCreateSyncUp(e)}
          className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
        >
          <div className="md:col-span-3">
            <label
              htmlFor="new-syncup-date"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Sync-Up Date
            </label>
            <input
              id="new-syncup-date"
              type="date"
              required
              value={newDate}
              disabled={creating}
              onChange={(e) => setNewDate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="md:col-span-6">
            <label
              htmlFor="new-syncup-title"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Sync-Up Name
            </label>
            <input
              id="new-syncup-title"
              type="text"
              required
              disabled={creating}
              maxLength={VALIDATION_LIMITS.SYNCUP_TITLE_MAX}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g., Daily Engineering Sync-Up"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={creating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              {creating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Creating...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Create &amp; Share Link</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Main Workspace: Sync-Up History List + Selected Detail */}
      {loadingList ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-blue-700 mx-auto" />
          <p className="text-sm text-slate-500 mt-2">Loading your sync-up records...</p>
        </div>
      ) : syncUps.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Users className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900">No Sync-Ups Created Yet</h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Create your first sync-up above to generate a unique shareable link and collect daily updates from your team.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Sync-Ups List */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Your Sync-Ups ({syncUps.length})
              </span>
            </div>
            <div className="divide-y divide-slate-200 max-h-[640px] overflow-y-auto">
              {syncUps.map((item) => {
                const active = item.id === selectedSyncUp?.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">{item.date}</span>
                      <span
                        className={`font-medium ${
                          item.status === 'open' ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {item.status === 'open' ? 'Open' : 'Closed'}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 mt-1 truncate">
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {item.aiReport ? 'AI report ready' : 'Awaiting report'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Column: Selected Sync-Up Detail, Responses & AI Report */}
          {selectedSyncUp && (
            <div className="lg:col-span-8 space-y-6">
              {/* Session Header & Share Link */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">
                        {formatDateLong(selectedSyncUp.date)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium ${
                          selectedSyncUp.status === 'open'
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {selectedSyncUp.status === 'open'
                          ? 'Open for Subordinate Updates'
                          : 'Closed'}
                      </span>
                    </div>
                    <h3 className="text-xl font-bold text-slate-900">{selectedSyncUp.title}</h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={togglingStatus}
                      onClick={() => void handleToggleStatus()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                    >
                      {selectedSyncUp.status === 'open' ? (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Close Link</span>
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Reopen Link</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedSyncUp.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {/* Shareable Link Box */}
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Link2 className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="text-xs font-mono text-slate-700 truncate">
                      {getShareUrl(selectedSyncUp.id)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyShareLink(selectedSyncUp.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
                    >
                      {copiedId === selectedSyncUp.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Link Copied</span>
                        </>
                      ) : (
                        <>
                          <ClipboardCopy className="w-3.5 h-3.5" />
                          <span>Copy Share Link</span>
                        </>
                      )}
                    </button>

                    <a
                      href={getShareUrl(selectedSyncUp.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Preview</span>
                    </a>
                  </div>
                </div>
              </div>

              {/* Subordinate Responses */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-base font-semibold text-slate-900">
                      Team Responses ({entries.length})
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Updates submitted by your subordinates appear here automatically.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={entries.length === 0 || generatingReport}
                    onClick={() => void handleGenerateReport()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {generatingReport ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Summarizing...</span>
                      </>
                    ) : selectedSyncUp.aiReport ? (
                      <>
                        <RefreshCw className="w-4 h-4" />
                        <span>Regenerate Detailed Report</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Summarize &amp; Generate Report</span>
                      </>
                    )}
                  </button>
                </div>

                {reportError && (
                  <div className="mx-6 mt-4 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{reportError}</span>
                  </div>
                )}

                {entriesLoading ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    Loading responses...
                  </div>
                ) : entries.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-700">No responses recorded yet</p>
                    <p className="text-xs text-slate-500">
                      Share the link above with your subordinates so they can submit their daily progress.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {entries.map((entry) => (
                      <div key={entry.id} className="p-5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            {entry.participantName}
                          </span>
                          <span className="text-xs font-mono tabular-nums text-slate-500">
                            Updated {formatEntryTimestamp(entry)}
                          </span>
                        </div>
                        <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                          {entry.tasksText}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* AI Detailed Report & Summary */}
              {selectedSyncUp.aiReport && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-base font-semibold text-slate-900">
                        Detailed Report &amp; Summary
                      </h4>
                      <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        Based on {selectedSyncUp.aiReport.entryCount}{' '}
                        {selectedSyncUp.aiReport.entryCount === 1 ? 'response' : 'responses'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyMarkdown()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        {copiedMarkdown ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <FileText className="w-3.5 h-3.5" />
                            <span>Copy Markdown</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => exportSyncUpCsv(selectedSyncUp, entries)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>CSV</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => exportSyncUpExcel(selectedSyncUp, entries)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Export Excel</span>
                      </button>
                    </div>
                  </div>

                  <div className="p-6 space-y-6">
                    {/* Executive Summary */}
                    <div className="space-y-2">
                      <h5 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Executive Summary
                      </h5>
                      <p className="text-sm text-slate-800 leading-relaxed">
                        {selectedSyncUp.aiReport.executiveSummary}
                      </p>
                    </div>

                    {/* Per-Person Digest */}
                    {selectedSyncUp.aiReport.perPersonDigests.length > 0 && (
                      <div className="space-y-3">
                        <h5 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Per-Person Digest
                        </h5>
                        <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                          {selectedSyncUp.aiReport.perPersonDigests.map((digest, idx) => (
                            <div key={idx} className="p-4 space-y-2 bg-white">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-slate-900">
                                  {digest.participantName}
                                </span>
                                <span
                                  className={`text-xs font-medium ${
                                    digest.statusTone === 'Blocked'
                                      ? 'text-red-700'
                                      : digest.statusTone === 'Needs Attention'
                                        ? 'text-amber-700'
                                        : 'text-emerald-700'
                                  }`}
                                >
                                  {digest.statusTone}
                                </span>
                              </div>
                              <p className="text-sm text-slate-700 leading-relaxed">
                                {digest.summary}
                              </p>
                              {digest.keyHighlights.length > 0 && (
                                <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600">
                                  {digest.keyHighlights.map((hl, hIdx) => (
                                    <li key={hIdx}>{hl}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Blockers & Follow-Ups */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      <div className="p-4 rounded-lg bg-amber-50/70 border border-amber-200 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                          <AlertTriangle className="w-4 h-4 text-amber-700" />
                          <span>Blockers &amp; Risks</span>
                        </div>
                        {selectedSyncUp.aiReport.blockers.length === 0 ? (
                          <p className="text-xs text-amber-900/80">
                            No blockers or risks were reported in this sync-up.
                          </p>
                        ) : (
                          <ul className="list-disc pl-4 space-y-1.5 text-xs text-amber-950">
                            {selectedSyncUp.aiReport.blockers.map((b, bIdx) => (
                              <li key={bIdx}>{b}</li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                          <CheckCircle2 className="w-4 h-4 text-blue-700" />
                          <span>Recommended Follow-Ups</span>
                        </div>
                        {selectedSyncUp.aiReport.followUps.length === 0 ? (
                          <p className="text-xs text-slate-600">No follow-up items generated.</p>
                        ) : (
                          <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-700">
                            {selectedSyncUp.aiReport.followUps.map((f, fIdx) => (
                              <li key={fIdx}>{f}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-2">Delete Sync-Up Record?</h3>
            <p className="text-sm text-slate-600 mb-6">
              This will permanently delete this sync-up session, its shareable link, and all subordinate responses.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteSyncUp(confirmDeleteId)}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
