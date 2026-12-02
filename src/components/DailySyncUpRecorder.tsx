import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Loader2,
  Mic,
  Save,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { DailySyncUp, VALIDATION_LIMITS } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  deleteDailySyncUp,
  saveDailySyncUp,
  sortDailySyncUpsDesc,
} from '../lib/firestoreService';
import {
  formatDateLong,
  getDayOfWeekName,
  getTodayInTimezone,
} from '../lib/dateUtils';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';

export const DailySyncUpRecorder: React.FC = () => {
  const { userProfile, settings } = useAuth();
  const today = getTodayInTimezone(settings.timezone);

  const [mySyncUps, setMySyncUps] = useState<DailySyncUp[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedDate, setSelectedDate] = useState(today);
  const [tasksText, setTasksText] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const recorder = useVoiceRecorder();

  useEffect(() => {
    if (!userProfile) return;
    setLoading(true);
    const q = query(
      collection(db, 'dailySyncUps'),
      where('employeeUid', '==', userProfile.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DailySyncUp, 'id'>),
        }));
        setMySyncUps(sortDailySyncUpsDesc(list));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'dailySyncUps');
      }
    );
    return () => unsub();
  }, [userProfile]);

  const existingForSelectedDate = useMemo(
    () => mySyncUps.find((s) => s.date === selectedDate) ?? null,
    [mySyncUps, selectedDate]
  );

  // Sync editor content whenever the user picks another date or existing record updates cleanly
  useEffect(() => {
    setTasksText(existingForSelectedDate?.tasksText ?? '');
    setFeedback(null);
  }, [selectedDate, existingForSelectedDate?.id]);

  const handleStopAndTranscribe = async () => {
    setFeedback(null);
    setTranscribing(true);
    try {
      const recording = await recorder.stopRecording();
      const resp = await fetch('/api/syncups/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: recording.audioBase64,
          mimeType: recording.mimeType,
          liveTranscript: recording.liveTranscript,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        transcript?: string;
        error?: string;
      };
      if (!resp.ok || !data.transcript) {
        throw new Error(data.error || 'Could not transcribe your recording.');
      }

      const transcribed = data.transcript.trim();
      setTasksText((prev) => (prev.trim() ? `${prev.trim()}\n${transcribed}` : transcribed));
      setFeedback({
        type: 'success',
        text: 'Voice update transcribed. Review or edit the text below and save your daily sync-up.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Transcription failed. Please try again.',
      });
    } finally {
      setTranscribing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) return;
    if (!selectedDate) {
      setFeedback({ type: 'error', text: 'Please select a date for your sync-up.' });
      return;
    }
    if (!tasksText.trim()) {
      setFeedback({
        type: 'error',
        text: 'Record your voice update or enter your daily tasks before saving.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await saveDailySyncUp({
        user: userProfile,
        date: selectedDate,
        tasksText,
        isExisting: Boolean(existingForSelectedDate),
      });
      setFeedback({
        type: 'success',
        text: existingForSelectedDate
          ? `Updated daily sync-up for ${formatDateLong(selectedDate)}.`
          : `Saved daily sync-up for ${formatDateLong(selectedDate)}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save your daily sync-up.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteId) return;
    setDeleting(true);
    try {
      await deleteDailySyncUp(confirmDeleteId);
      if (existingForSelectedDate?.id === confirmDeleteId) {
        setTasksText('');
      }
      setConfirmDeleteId(null);
    } finally {
      setDeleting(false);
    }
  };

  const isBusy = transcribing || recorder.state === 'stopping' || saving;
  const elapsedMin = Math.floor(recorder.elapsedSeconds / 60);
  const elapsedSec = recorder.elapsedSeconds % 60;
  const elapsedStr = `${String(elapsedMin).padStart(2, '0')}:${String(elapsedSec).padStart(2, '0')}`;

  return (
    <div className="space-y-6">
      {/* Daily Sync-Up Capture Card */}
      <form
        onSubmit={handleSave}
        className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Daily Sync-Up Recorder</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Record or type your daily tasks, progress, and blockers. Admins review day-wise updates and generate team reports.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="syncup-date" className="text-xs font-medium text-slate-600">
              Sync-Up Date
            </label>
            <input
              id="syncup-date"
              type="date"
              value={selectedDate}
              max={today}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 min-h-[40px]"
            />
          </div>
        </div>

        {/* Prominent Voice Record & Transcribe Control */}
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Mic className="w-4 h-4 text-blue-700" />
                <span className="text-sm font-semibold text-slate-900">
                  Voice Recording &amp; Transcription
                </span>
                {existingForSelectedDate && (
                  <span className="text-xs font-medium text-emerald-700">
                    · Saved for {selectedDate}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600">
                Speak naturally about what you accomplished on {formatDateLong(selectedDate)}, ongoing work, or any blockers.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {recorder.state === 'recording' ? (
                <>
                  <button
                    type="button"
                    disabled={transcribing}
                    onClick={() => void handleStopAndTranscribe()}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-red-600 rounded-xl hover:bg-red-700 shadow-sm min-h-[44px] whitespace-nowrap"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    <span>Stop &amp; Transcribe ({elapsedStr})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => recorder.cancelRecording()}
                    className="inline-flex items-center justify-center p-2.5 text-slate-600 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 min-h-[44px] min-w-[44px]"
                    title="Cancel recording"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void recorder.startRecording()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-700 rounded-xl hover:bg-blue-800 shadow-sm disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                >
                  {transcribing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Transcribing Audio...</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      <span>Record &amp; Transcribe</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {recorder.state === 'recording' && (
            <div className="bg-white border border-blue-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-red-700">Listening to microphone...</span>
                <div className="flex items-end gap-1 h-5">
                  {recorder.audioLevels.map((lvl, idx) => (
                    <span
                      key={idx}
                      className="w-1 rounded-full bg-blue-600 transition-all duration-75"
                      style={{ height: `${Math.max(4, Math.round(lvl * 20))}px` }}
                    />
                  ))}
                </div>
              </div>
              {recorder.liveTranscript && (
                <p className="text-xs text-slate-600 italic leading-relaxed">
                  &ldquo;{recorder.liveTranscript}&rdquo;
                </p>
              )}
            </div>
          )}

          {recorder.error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {recorder.error}
            </p>
          )}
        </div>

        {/* Editable Daily Sync-Up Text */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="syncup-tasks-text" className="text-sm font-medium text-slate-900">
              Daily Update Text ({getDayOfWeekName(selectedDate)}, {formatDateLong(selectedDate)})
            </label>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {tasksText.length} / {VALIDATION_LIMITS.SYNCUP_TASKS_MAX}
            </span>
          </div>
          <textarea
            id="syncup-tasks-text"
            rows={6}
            value={tasksText}
            onChange={(e) => setTasksText(e.target.value)}
            maxLength={VALIDATION_LIMITS.SYNCUP_TASKS_MAX}
            placeholder="Your transcribed voice update appears here, or you can type/edit what you worked on today, outcomes, and any blockers..."
            className="w-full px-3.5 py-3 text-sm text-slate-900 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 leading-relaxed"
          />
        </div>

        {feedback && (
          <div
            className={`px-4 py-3 rounded-lg border text-sm flex items-center gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {feedback.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500">
            One sync-up entry is stored per day. Saving updates your record for {selectedDate}.
          </p>
          <button
            type="submit"
            disabled={isBusy || !tasksText.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 min-h-[42px]"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{existingForSelectedDate ? 'Update Daily Sync-Up' : 'Save Daily Sync-Up'}</span>
          </button>
        </div>
      </form>

      {/* Subordinate's Day-Wise Sync-Up History (Date Mentioned First) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">My Day-Wise Sync-Up History</h3>
            <p className="text-xs text-slate-500">
              Your saved daily sync-ups listed chronologically by date.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {mySyncUps.length} day{mySyncUps.length === 1 ? '' : 's'} recorded
          </span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading your sync-up history...</div>
        ) : mySyncUps.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No daily sync-ups recorded yet. Record or write today&apos;s update above.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {mySyncUps.map((entry) => (
              <div key={entry.id} className="p-5 space-y-3 hover:bg-slate-50/50 transition-colors">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <CalendarDays className="w-4 h-4 text-blue-700 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900">
                      {getDayOfWeekName(entry.date)}, {formatDateLong(entry.date)}
                    </span>
                    <span className="text-xs font-mono text-slate-500">{entry.date}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDate(entry.date);
                        setTasksText(entry.tasksText);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 min-h-[34px]"
                    >
                      Edit Day
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(entry.id)}
                      className="p-1.5 text-red-600 rounded-lg hover:bg-red-50 min-h-[34px] min-w-[34px] flex items-center justify-center"
                      title="Delete sync-up"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed pl-6">
                  {entry.tasksText}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-2">Delete Daily Sync-Up?</h3>
            <p className="text-sm text-slate-600 mb-6">
              This daily sync-up record will be permanently deleted.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
