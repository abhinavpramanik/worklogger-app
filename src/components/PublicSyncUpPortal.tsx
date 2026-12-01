import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Edit3,
  Loader2,
  Lock,
  Mic,
  Save,
  Square,
  UserCheck,
  X,
} from 'lucide-react';
import { SyncUp, SyncUpEntry, VALIDATION_LIMITS } from '../types';
import {
  getOrCreateSyncUpDeviceKey,
  getSavedSyncUpName,
  saveSyncUpName,
} from '../lib/cookies';
import { formatDateLong } from '../lib/dateUtils';
import {
  fetchSyncUpEntryByDevice,
  fetchSyncUpPublic,
  upsertSyncUpEntry,
} from '../lib/firestoreService';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';

interface PublicSyncUpPortalProps {
  syncUpId: string;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const PublicSyncUpPortal: React.FC<PublicSyncUpPortalProps> = ({ syncUpId }) => {
  const [syncUp, setSyncUp] = useState<SyncUp | null>(null);
  const [existingEntry, setExistingEntry] = useState<SyncUpEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [deviceKey] = useState<string>(() => getOrCreateSyncUpDeviceKey());
  const [rememberedName, setRememberedName] = useState<string>(() => getSavedSyncUpName());
  const [editingName, setEditingName] = useState<boolean>(() => !getSavedSyncUpName());

  const [participantName, setParticipantName] = useState<string>(() => getSavedSyncUpName());
  const [tasksText, setTasksText] = useState<string>('');
  const [isEditingResponse, setIsEditingResponse] = useState<boolean>(true);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [transcribing, setTranscribing] = useState(false);
  const [dictationError, setDictationError] = useState<string | null>(null);
  const recorder = useVoiceRecorder();

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const docData = await fetchSyncUpPublic(syncUpId);
        if (!active) return;
        if (!docData) {
          setLoadError('This sync-up link is invalid or has been removed.');
          setLoading(false);
          return;
        }
        setSyncUp(docData);

        const priorEntry = await fetchSyncUpEntryByDevice(syncUpId, deviceKey);
        if (!active) return;
        if (priorEntry) {
          setExistingEntry(priorEntry);
          setTasksText(priorEntry.tasksText);
          if (priorEntry.participantName) {
            setParticipantName(priorEntry.participantName);
            setRememberedName(priorEntry.participantName);
            saveSyncUpName(priorEntry.participantName);
            setEditingName(false);
          }
          setIsEditingResponse(false);
        }
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load this sync-up session.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [syncUpId, deviceKey]);

  const handleToggleDictation = async () => {
    if (transcribing || saving) return;
    setDictationError(null);

    if (recorder.state === 'recording') {
      setTranscribing(true);
      try {
        const result = await recorder.stopRecording();
        const res = await fetch('/api/syncups/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: result.audioBase64,
            mimeType: result.mimeType,
            liveTranscript: result.liveTranscript,
          }),
        });
        const data = (await res.json()) as { transcript?: string; error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Could not transcribe voice dictation.');
        }
        const spoken = (data.transcript || result.liveTranscript || '').trim();
        if (spoken) {
          setTasksText((prev) => {
            const base = prev.trim();
            return base ? `${base}\n${spoken}` : spoken;
          });
        }
      } catch (err) {
        setDictationError(
          err instanceof Error ? err.message : 'Voice dictation failed. You can type your update below.'
        );
      } finally {
        setTranscribing(false);
      }
      return;
    }

    if (recorder.state === 'idle') {
      await recorder.startRecording();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!syncUp || syncUp.status !== 'open') return;
    setSaveError(null);
    setSavedNotice(null);

    const cleanName = participantName.trim();
    const cleanTasks = tasksText.trim();
    if (!cleanName) {
      setSaveError('Please enter your name before recording your sync-up update.');
      setEditingName(true);
      return;
    }
    if (!cleanTasks) {
      setSaveError('Please enter the tasks or progress you worked on today.');
      return;
    }

    setSaving(true);
    try {
      const saved = await upsertSyncUpEntry({
        syncUp,
        deviceKey,
        participantName: cleanName,
        tasksText: cleanTasks,
      });
      saveSyncUpName(cleanName);
      setRememberedName(cleanName);
      setEditingName(false);
      setExistingEntry(saved);
      setTasksText(saved.tasksText);
      setIsEditingResponse(false);
      setSavedNotice(
        existingEntry
          ? 'Your sync-up update has been updated.'
          : 'Your sync-up update has been recorded.'
      );
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save your sync-up update.'
      );
    } finally {
      setSaving(false);
    }
  };

  const goToMainLogin = () => {
    window.location.href = window.location.origin;
  };

  const isRecording = recorder.state === 'recording';
  const isClosed = syncUp?.status === 'closed';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center text-white shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            WorkLog
          </span>
        </div>

        <button
          type="button"
          onClick={goToMainLogin}
          className="text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4 whitespace-nowrap shrink-0"
        >
          Workspace Sign In
        </button>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 py-8 sm:py-12">
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
            <Loader2 className="w-6 h-6 animate-spin text-blue-700 mx-auto" />
            <p className="text-sm text-slate-600">Loading sync-up session...</p>
          </div>
        ) : loadError || !syncUp ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
            <AlertCircle className="w-8 h-8 text-red-600 mx-auto" />
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-slate-900">Sync-Up Unavailable</h1>
              <p className="text-sm text-slate-600">
                {loadError || 'This sync-up link could not be found.'}
              </p>
            </div>
            <button
              type="button"
              onClick={goToMainLogin}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              Go to WorkLog
            </button>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* Sync-Up Session Header */}
            <div className="px-6 py-5 border-b border-slate-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums text-slate-700">
                    {formatDateLong(syncUp.date)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Organizer: {syncUp.creatorName}</span>
                </div>
                <span
                  className={`font-medium ${
                    isClosed ? 'text-slate-600' : 'text-emerald-700'
                  }`}
                >
                  {isClosed ? 'Submissions Closed' : 'Open for Updates'}
                </span>
              </div>

              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 text-balance">
                {syncUp.title}
              </h1>
              <p className="text-sm text-slate-600">
                Record what tasks you worked on throughout the day in text format. No account login is required.
              </p>
            </div>

            {isClosed && (
              <div className="mx-6 mt-5 p-4 rounded-lg bg-slate-100 border border-slate-200 flex items-start gap-2.5 text-sm text-slate-700">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
                <span>
                  This sync-up has been closed by {syncUp.creatorName}. New submissions and edits are currently disabled.
                </span>
              </div>
            )}

            {savedNotice && (
              <div className="mx-6 mt-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-start gap-2.5 text-sm text-emerald-800">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{savedNotice}</span>
              </div>
            )}

            {(saveError || dictationError || recorder.error) && (
              <div className="mx-6 mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{saveError || dictationError || recorder.error}</span>
              </div>
            )}

            {/* Recorded Confirmation State (Editable) */}
            {existingEntry && !isEditingResponse ? (
              <div className="p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <UserCheck className="w-4 h-4 text-emerald-600" />
                      <span>Recorded as</span>
                    </div>
                    <p className="text-base font-semibold text-slate-900">
                      {existingEntry.participantName}
                    </p>
                  </div>

                  {!isClosed && (
                    <button
                      type="button"
                      onClick={() => {
                        setSavedNotice(null);
                        setIsEditingResponse(true);
                      }}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 min-h-[44px] whitespace-nowrap shrink-0"
                    >
                      <Edit3 className="w-4 h-4" />
                      <span>Edit or Record Again</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-500">Your Daily Update</p>
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {existingEntry.tasksText}
                  </div>
                </div>
              </div>
            ) : (
              /* Recording / Editing Form */
              <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-5">
                {/* Subordinate Name with Device Cookie Persistence */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="syncup-participant-name"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Your Name
                    </label>
                    {rememberedName && !editingName && (
                      <button
                        type="button"
                        disabled={saving || isClosed}
                        onClick={() => setEditingName(true)}
                        className="text-xs font-medium text-blue-700 hover:underline"
                      >
                        Change name
                      </button>
                    )}
                  </div>

                  {rememberedName && !editingName ? (
                    <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                        <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>{participantName}</span>
                      </div>
                      <span className="text-xs text-slate-500">Remembered on this device</span>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <input
                        id="syncup-participant-name"
                        type="text"
                        required
                        disabled={saving || isClosed}
                        maxLength={VALIDATION_LIMITS.FULL_NAME_MAX}
                        value={participantName}
                        onChange={(e) => setParticipantName(e.target.value)}
                        placeholder="Enter your full name..."
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60 min-h-[44px]"
                      />
                      <p className="text-xs text-slate-500">
                        Saved in a browser cookie on this device so you do not need to re-enter it next time.
                      </p>
                    </div>
                  )}
                </div>

                {/* Prominent Voice Record & Transcribe Action Bar */}
                <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Record &amp; Transcribe Voice
                      </h2>
                      <p className="text-xs text-slate-600">
                        Speak your daily updates aloud and transcribe them automatically into the text box below.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={saving || transcribing || isClosed}
                      onClick={() => void handleToggleDictation()}
                      className={`inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm sm:text-base font-semibold rounded-lg transition-colors min-h-[48px] whitespace-nowrap shrink-0 ${
                        isRecording
                          ? 'bg-red-600 text-white hover:bg-red-700'
                          : 'bg-slate-900 text-white hover:bg-slate-800'
                      } disabled:opacity-50`}
                    >
                      {transcribing ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>Transcribing...</span>
                        </>
                      ) : isRecording ? (
                        <>
                          <Square className="w-4 h-4 fill-current" />
                          <span className="font-mono tabular-nums">
                            Stop &amp; Transcribe ({formatTimer(recorder.elapsedSeconds)})
                          </span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-5 h-5" />
                          <span>Record &amp; Transcribe</span>
                        </>
                      )}
                    </button>
                  </div>

                  {isRecording && (
                    <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex items-end gap-0.5 h-4 shrink-0" aria-hidden="true">
                          {recorder.audioLevels.slice(0, 10).map((lvl, idx) => (
                            <span
                              key={idx}
                              className="w-1 bg-red-500 rounded-full transition-transform duration-75 origin-bottom"
                              style={{
                                height: '16px',
                                transform: `scaleY(${Math.max(0.2, lvl)})`,
                              }}
                            />
                          ))}
                        </div>
                        <span className="text-xs text-red-800 truncate">
                          {recorder.liveTranscript || 'Listening — speak your daily update clearly...'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => recorder.cancelRecording()}
                        className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-900 shrink-0 whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Free-Form Text Update */}
                <div className="space-y-2">
                  <label
                    htmlFor="syncup-tasks-text"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Tasks &amp; Progress Today
                  </label>

                  <textarea
                    id="syncup-tasks-text"
                    rows={7}
                    required
                    disabled={saving || isClosed}
                    maxLength={VALIDATION_LIMITS.SYNCUP_TASKS_MAX}
                    value={tasksText}
                    onChange={(e) => setTasksText(e.target.value)}
                    placeholder="Write what you worked on throughout the day, completed outcomes, and any blockers — or use Record & Transcribe above..."
                    className="w-full px-3.5 py-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60 leading-relaxed"
                  />
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>You can edit the transcribed text anytime before or after recording.</span>
                    <span className="font-mono tabular-nums">
                      {tasksText.length}/{VALIDATION_LIMITS.SYNCUP_TASKS_MAX}
                    </span>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3">
                  {existingEntry && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setTasksText(existingEntry.tasksText);
                        setParticipantName(existingEntry.participantName);
                        setIsEditingResponse(false);
                        setSaveError(null);
                      }}
                      className="px-5 py-3 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 min-h-[48px] whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={saving || transcribing || isRecording || isClosed}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-7 py-3 text-base font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 min-h-[48px] whitespace-nowrap shrink-0"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>Recording Update...</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-5 h-5" />
                        <span>{existingEntry ? 'Save Updated Response' : 'Record Update'}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
