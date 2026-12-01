import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Mic,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  ParsedVoiceEntry,
  TASK_STATUSES,
  TaskStatus,
  UserPreset,
  VALIDATION_LIMITS,
} from '../types';
import {
  calculateActualMinutes,
  formatDateShort,
  formatDurationHrs,
  formatTime12h,
  splitMinutes,
} from '../lib/dateUtils';
import { WorkLogInputPayload } from '../lib/firestoreService';

interface VoiceConfirmModalProps {
  isOpen: boolean;
  date: string;
  defaultCategory?: string;
  transcript: string;
  initialEntries: ParsedVoiceEntry[];
  categorySuggestions: string[];
  activeCategories: Array<{ id: string; name: string }>;
  taskPresets: UserPreset[];
  outcomePresets: UserPreset[];
  onClose: () => void;
  onReRecord: () => void;
  onConfirmSave: (inputs: WorkLogInputPayload[]) => Promise<void>;
}

export const VoiceConfirmModal: React.FC<VoiceConfirmModalProps> = ({
  isOpen,
  date,
  defaultCategory,
  transcript,
  initialEntries,
  categorySuggestions,
  activeCategories,
  taskPresets,
  outcomePresets,
  onClose,
  onReRecord,
  onConfirmSave,
}) => {
  const [entries, setEntries] = useState<ParsedVoiceEntry[]>(initialEntries);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateEntry = (idx: number, patch: Partial<ParsedVoiceEntry>) => {
    setEntries((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row))
    );
  };

  const removeEntry = (idx: number) => {
    setEntries((prev) => prev.filter((_, i) => i !== idx));
  };

  const addBlankEntry = () => {
    setEntries((prev) => [
      ...prev,
      {
        categoryName: defaultCategory || categorySuggestions[0] || '',
        tasks: '',
        outcome: '',
        status: 'Completed',
        startTime: '',
        endTime: '',
        plannedMinutes: 0,
        breakMinutes: 0,
      },
    ]);
  };

  const rowEvaluations = useMemo(() => {
    return entries.map((entry) => {
      const calc = calculateActualMinutes(
        entry.startTime,
        entry.endTime,
        entry.breakMinutes
      );
      const issues: string[] = [];
      if (!entry.categoryName.trim()) issues.push('Category is required.');
      if (!entry.tasks.trim()) issues.push('Task description is required.');
      if (!entry.outcome.trim()) issues.push('Outcome is required.');
      if (!calc.isValid) issues.push(calc.error || 'Invalid time range.');
      return {
        calc,
        issues,
      };
    });
  }, [entries]);

  const totalActualMinutes = useMemo(
    () =>
      rowEvaluations.reduce(
        (sum, r) => sum + (r.calc.isValid ? r.calc.actualMinutes : 0),
        0
      ),
    [rowEvaluations]
  );

  const hasAnyError = entries.length === 0 || rowEvaluations.some((r) => r.issues.length > 0);

  const handleConfirm = async () => {
    setError(null);
    if (entries.length === 0) {
      setError('Add at least one work log entry before confirming.');
      return;
    }

    const firstBadIdx = rowEvaluations.findIndex((r) => r.issues.length > 0);
    if (firstBadIdx !== -1) {
      setError(`Entry ${firstBadIdx + 1}: ${rowEvaluations[firstBadIdx].issues[0]}`);
      return;
    }

    const payloads: WorkLogInputPayload[] = entries.map((entry, idx) => {
      const matchedCat = activeCategories.find(
        (c) => c.name.toLowerCase() === entry.categoryName.trim().toLowerCase()
      );
      return {
        date,
        categoryId: matchedCat?.id || 'custom',
        categoryName: entry.categoryName.trim() || 'General',
        tasks: entry.tasks.trim(),
        outcome: entry.outcome.trim(),
        customOutcome: '',
        status: entry.status,
        plannedMinutes: Math.max(0, Math.min(1440, Math.round(entry.plannedMinutes || 0))),
        startTime: entry.startTime,
        endTime: entry.endTime,
        breakMinutes: Math.max(0, Math.min(720, Math.round(entry.breakMinutes || 0))),
        actualMinutes: rowEvaluations[idx].calc.actualMinutes,
      };
    });

    setSaving(true);
    try {
      await onConfirmSave(payloads);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save work log entries.');
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-confirm-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h3 id="voice-confirm-title" className="text-lg font-semibold text-slate-900">
              Confirm &amp; Edit Parsed Work Log
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Target Date: <span className="font-mono font-medium text-slate-700">{formatDateShort(date)}</span>
              {' · '}
              {entries.length} {entries.length === 1 ? 'entry' : 'entries'} ready to add
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={onReRecord}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              <Mic className="w-3.5 h-3.5 text-red-600" />
              Re-record
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              aria-label="Close confirmation popup"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {transcript && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-xs font-medium text-slate-500 mb-1">Recognized Speech Summary</p>
              <p className="text-sm text-slate-800 leading-relaxed">&ldquo;{transcript}&rdquo;</p>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {entries.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-slate-300 rounded-xl space-y-3">
              <p className="text-sm text-slate-600">No entries remaining in this draft batch.</p>
              <button
                type="button"
                onClick={addBlankEntry}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <Plus className="w-4 h-4" />
                Add Entry Manually
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              {entries.map((entry, idx) => {
                const evalRow = rowEvaluations[idx];
                const plannedSplit = splitMinutes(entry.plannedMinutes);
                const breakSplit = splitMinutes(entry.breakMinutes);

                return (
                  <div key={idx} className="p-5 space-y-4 bg-white">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-slate-900">Entry {idx + 1}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {entry.startTime && entry.endTime
                            ? `${formatTime12h(entry.startTime)} – ${formatTime12h(entry.endTime)}`
                            : 'No time range'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums font-medium text-slate-900">
                          {evalRow.calc.isValid
                            ? formatDurationHrs(evalRow.calc.actualMinutes)
                            : 'Invalid range'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeEntry(idx)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </div>

                    {evalRow.issues.length > 0 && (
                      <p className="text-xs font-medium text-red-700">{evalRow.issues[0]}</p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Category
                        </label>
                        <input
                          type="text"
                          list="voice-confirm-category-list"
                          maxLength={VALIDATION_LIMITS.CATEGORY_NAME_MAX}
                          value={entry.categoryName}
                          onChange={(e) =>
                            updateEntry(idx, { categoryName: e.target.value })
                          }
                          placeholder="e.g., NIAT - Learnings"
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Status
                        </label>
                        <select
                          value={entry.status}
                          onChange={(e) =>
                            updateEntry(idx, { status: e.target.value as TaskStatus })
                          }
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        >
                          {TASK_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Task field + optional preset swap */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-slate-700">Tasks</label>
                        {taskPresets.length > 0 && (
                          <select
                            value=""
                            onChange={(e) => {
                              const p = taskPresets.find((x) => x.id === e.target.value);
                              if (!p) return;
                              updateEntry(idx, {
                                tasks: p.text,
                                categoryName: p.categoryName || entry.categoryName,
                                plannedMinutes:
                                  p.plannedMinutes > 0 ? p.plannedMinutes : entry.plannedMinutes,
                              });
                            }}
                            className="px-2 py-1 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-700 max-w-xs"
                          >
                            <option value="">Swap with Task Preset...</option>
                            {taskPresets.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.text.slice(0, 60)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <input
                        type="text"
                        maxLength={VALIDATION_LIMITS.TASKS_MAX}
                        value={entry.tasks}
                        onChange={(e) => updateEntry(idx, { tasks: e.target.value })}
                        placeholder="Describe what you worked on..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>

                    {/* Outcome field + optional preset swap */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-slate-700">
                          Outcome (As specific as Possible)
                        </label>
                        {outcomePresets.length > 0 && (
                          <select
                            value=""
                            onChange={(e) => {
                              const p = outcomePresets.find((x) => x.id === e.target.value);
                              if (!p) return;
                              updateEntry(idx, { outcome: p.text });
                            }}
                            className="px-2 py-1 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-700 max-w-xs"
                          >
                            <option value="">Swap with Outcome Preset...</option>
                            {outcomePresets.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.text.slice(0, 60)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        maxLength={VALIDATION_LIMITS.OUTCOME_MAX}
                        value={entry.outcome}
                        onChange={(e) => updateEntry(idx, { outcome: e.target.value })}
                        placeholder="Specific measurable outcome..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>

                    {/* Times & Durations */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Start Time
                        </label>
                        <input
                          type="time"
                          value={entry.startTime}
                          onChange={(e) => updateEntry(idx, { startTime: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          End Time
                        </label>
                        <input
                          type="time"
                          value={entry.endTime}
                          onChange={(e) => updateEntry(idx, { endTime: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Planned Time
                        </label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="relative">
                            <input
                              type="number"
                              min={0}
                              max={24}
                              value={plannedSplit.hours}
                              onChange={(e) => {
                                const h = Math.max(0, Math.min(24, Number(e.target.value) || 0));
                                updateEntry(idx, {
                                  plannedMinutes: h * 60 + plannedSplit.minutes,
                                });
                              }}
                              className="w-full pl-2 pr-5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                            />
                            <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                              h
                            </span>
                          </div>
                          <div className="relative">
                            <input
                              type="number"
                              min={0}
                              max={59}
                              value={plannedSplit.minutes}
                              onChange={(e) => {
                                const m = Math.max(0, Math.min(59, Number(e.target.value) || 0));
                                updateEntry(idx, {
                                  plannedMinutes: plannedSplit.hours * 60 + m,
                                });
                              }}
                              className="w-full pl-2 pr-5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                            />
                            <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                              m
                            </span>
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Break
                        </label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="relative">
                            <input
                              type="number"
                              min={0}
                              max={12}
                              value={breakSplit.hours}
                              onChange={(e) => {
                                const h = Math.max(0, Math.min(12, Number(e.target.value) || 0));
                                updateEntry(idx, {
                                  breakMinutes: h * 60 + breakSplit.minutes,
                                });
                              }}
                              className="w-full pl-2 pr-5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                            />
                            <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                              h
                            </span>
                          </div>
                          <div className="relative">
                            <input
                              type="number"
                              min={0}
                              max={59}
                              value={breakSplit.minutes}
                              onChange={(e) => {
                                const m = Math.max(0, Math.min(59, Number(e.target.value) || 0));
                                updateEntry(idx, {
                                  breakMinutes: breakSplit.hours * 60 + m,
                                });
                              }}
                              className="w-full pl-2 pr-5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                            />
                            <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                              m
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <datalist id="voice-confirm-category-list">
            {categorySuggestions.map((cat) => (
              <option key={cat} value={cat} />
            ))}
          </datalist>

          {entries.length > 0 && (
            <button
              type="button"
              onClick={addBlankEntry}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <Plus className="w-4 h-4" />
              Add Another Entry Row
            </button>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600 font-mono tabular-nums">
            <Clock className="w-4 h-4 text-slate-400" />
            <span>
              {entries.length} {entries.length === 1 ? 'entry' : 'entries'} · Total Actual:{' '}
              <strong className="text-slate-900">{formatDurationHrs(totalActualMinutes)}</strong>
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || hasAnyError}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving
                ? 'Adding to WorkLog...'
                : `Confirm & Add ${entries.length === 1 ? 'Work Log' : `${entries.length} Work Logs`}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
