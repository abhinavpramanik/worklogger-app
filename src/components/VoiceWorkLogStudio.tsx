import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { Holiday, ParsedVoiceEntry, UserPreset } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { formatDateLong, getTodayInTimezone, isSundayDate } from '../lib/dateUtils';
import { batchSubmitWorkLogs, WorkLogInputPayload } from '../lib/firestoreService';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { VoiceConfirmModal } from './VoiceConfirmModal';

interface VoiceWorkLogStudioProps {
  holidays: Holiday[];
  onSavedSuccess: () => void;
  onSwitchToManual: () => void;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const CUSTOM_CATEGORY_VALUE = '__custom__';

export const VoiceWorkLogStudio: React.FC<VoiceWorkLogStudioProps> = ({
  holidays,
  onSavedSuccess,
  onSwitchToManual,
}) => {
  const { userProfile, settings, categories, userPresets } = useAuth();
  const today = getTodayInTimezone(settings.timezone);

  const [date, setDate] = useState<string>(today);
  const [categorySelection, setCategorySelection] = useState<string>('');
  const [customCategory, setCustomCategory] = useState<string>('');
  const [textNote, setTextNote] = useState<string>('');
  const [parsing, setParsing] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [parsedTranscript, setParsedTranscript] = useState<string>('');
  const [parsedEntries, setParsedEntries] = useState<ParsedVoiceEntry[]>([]);

  const recorder = useVoiceRecorder();

  const activeCategories = useMemo(
    () => categories.filter((c) => c.active),
    [categories]
  );

  const taskPresets = useMemo(
    () => userPresets.filter((p) => p.presetType === 'task'),
    [userPresets]
  );

  const outcomePresets = useMemo(
    () => userPresets.filter((p) => p.presetType === 'outcome'),
    [userPresets]
  );

  const categorySuggestions = useMemo(() => {
    const names = new Set<string>();
    activeCategories.forEach((c) => names.add(c.name));
    userPresets.forEach((p) => {
      if (p.categoryName) names.add(p.categoryName);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [activeCategories, userPresets]);

  const selectedCategory =
    categorySelection === CUSTOM_CATEGORY_VALUE
      ? customCategory.trim()
      : categorySelection.trim();

  const dateContextNotices = useMemo(() => {
    const notices: string[] = [];
    if (isSundayDate(date)) {
      notices.push('Selected date is a Sunday (Weekly Holiday). Work logs are optional.');
    }
    holidays
      .filter((h) => h.active && h.date === date)
      .forEach((h) => {
        notices.push(`Holiday on ${date}: ${h.name} (${h.type}). Work logs are optional.`);
      });
    return notices;
  }, [date, holidays]);

  const callParseApi = async (params: {
    audioBase64?: string;
    mimeType?: string;
    liveTranscript?: string;
  }) => {
    if (!selectedCategory) {
      setParseError('Please select a category before recording or extracting your work log.');
      return;
    }

    setParsing(true);
    setParseError(null);
    try {
      const response = await fetch('/api/worklogs/parse-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: params.audioBase64 || '',
          mimeType: params.mimeType || 'audio/webm',
          liveTranscript: params.liveTranscript || '',
          date,
          selectedCategory,
          categories: categorySuggestions,
          taskPresets: taskPresets.map((p: UserPreset) => ({
            text: p.text,
            categoryName: p.categoryName,
            plannedMinutes: p.plannedMinutes,
          })),
          outcomePresets: outcomePresets.map((p: UserPreset) => ({
            text: p.text,
            categoryName: p.categoryName,
          })),
        }),
      });

      const data = (await response.json()) as {
        transcript?: string;
        entries?: ParsedVoiceEntry[];
        error?: string;
      };

      if (!response.ok) {
        throw new Error(data.error || 'Could not parse voice work log.');
      }

      const rawEntries = Array.isArray(data.entries) ? data.entries : [];
      if (rawEntries.length === 0) {
        throw new Error('No work log entries could be extracted. Please try speaking again.');
      }

      const entries = rawEntries.map((entry) => ({
        ...entry,
        categoryName: selectedCategory,
      }));

      if (data.transcript) {
        setTextNote(data.transcript);
      }
      setParsedTranscript(data.transcript || params.liveTranscript || '');
      setParsedEntries(entries);
      setModalOpen(true);
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Unable to parse your voice work log.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleToggleMic = async () => {
    if (parsing) return;
    setParseError(null);

    if (recorder.state === 'recording') {
      try {
        const result = await recorder.stopRecording();
        const combinedFallback = (result.liveTranscript || textNote).trim();
        await callParseApi({
          audioBase64: result.audioBase64,
          mimeType: result.mimeType,
          liveTranscript: combinedFallback,
        });
      } catch (err) {
        setParseError(
          err instanceof Error ? err.message : 'Failed to stop recording cleanly.'
        );
      }
      return;
    }

    if (recorder.state === 'idle') {
      if (!selectedCategory) {
        setParseError('Please select a category before recording.');
        return;
      }
      await recorder.startRecording();
    }
  };

  const handleParseTextNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textNote.trim() || parsing || recorder.state === 'recording') return;
    await callParseApi({ liveTranscript: textNote.trim() });
  };

  const handleConfirmSave = async (inputs: WorkLogInputPayload[]) => {
    if (!userProfile) return;
    await batchSubmitWorkLogs({ user: userProfile, inputs });
    setModalOpen(false);
    onSavedSuccess();
  };

  const handleReRecord = () => {
    if (!selectedCategory) {
      setModalOpen(false);
      setParseError('Please select a category before recording.');
      return;
    }
    setModalOpen(false);
    setParsedEntries([]);
    setParseError(null);
    void recorder.startRecording();
  };

  const isRecording = recorder.state === 'recording';
  const displayedTranscript = isRecording ? recorder.liveTranscript : textNote;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Date & Category Selection Bar */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Voice Work Log
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select the date and category, tap the microphone, and say what you worked on and when.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="voice-work-date"
                className="text-xs font-medium text-slate-600 whitespace-nowrap"
              >
                Work Date
              </label>
              <input
                id="voice-work-date"
                type="date"
                value={date}
                disabled={isRecording || parsing}
                onChange={(e) => setDate(e.target.value)}
                className="px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="voice-category-select"
                className="text-xs font-medium text-slate-600 whitespace-nowrap"
              >
                Category
              </label>
              <select
                id="voice-category-select"
                value={categorySelection}
                disabled={isRecording || parsing}
                onChange={(e) => {
                  setCategorySelection(e.target.value);
                  setParseError(null);
                }}
                className={`px-3 py-1.5 text-sm bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60 ${
                  !selectedCategory ? 'border-amber-400 text-slate-700' : 'border-slate-300 text-slate-900'
                }`}
              >
                <option value="">Select category...</option>
                {categorySuggestions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value={CUSTOM_CATEGORY_VALUE}>+ Custom category...</option>
              </select>

              {categorySelection === CUSTOM_CATEGORY_VALUE && (
                <input
                  type="text"
                  value={customCategory}
                  maxLength={80}
                  disabled={isRecording || parsing}
                  onChange={(e) => {
                    setCustomCategory(e.target.value);
                    setParseError(null);
                  }}
                  placeholder="Enter category name..."
                  className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60 w-44"
                />
              )}
            </div>
          </div>
        </div>

        {dateContextNotices.length > 0 && (
          <div className="mx-6 mt-4 p-3.5 rounded-lg bg-blue-50 border border-blue-200 space-y-1 text-xs text-blue-900">
            {dateContextNotices.map((msg, idx) => (
              <p key={idx}>{msg}</p>
            ))}
          </div>
        )}

        {(parseError || recorder.error) && (
          <div className="mx-6 mt-4 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{parseError || recorder.error}</span>
          </div>
        )}

        {/* Primary Mic Capture Stage */}
        <div className="p-6 sm:p-8 flex flex-col items-center text-center space-y-5">
          <div className="text-xs text-slate-500 font-mono">
            Logging for {formatDateLong(date)}
            {' · '}
            {selectedCategory ? (
              <span className="font-semibold text-slate-800">{selectedCategory}</span>
            ) : (
              <span className="text-amber-700 font-medium">Select a category above before recording</span>
            )}
          </div>

          {/* Interactive Mic / Stop Button */}
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              disabled={parsing || recorder.state === 'stopping'}
              onClick={() => void handleToggleMic()}
              aria-label={isRecording ? 'Stop recording and extract work log' : 'Start voice recording'}
              className={`w-20 h-20 rounded-2xl flex items-center justify-center transition-transform active:scale-95 disabled:opacity-60 shadow-sm ${
                isRecording
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : selectedCategory
                    ? 'bg-blue-700 hover:bg-blue-800 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 text-slate-600'
              }`}
            >
              {parsing ? (
                <Loader2 className="w-8 h-8 animate-spin" />
              ) : isRecording ? (
                <Square className="w-7 h-7 fill-current" />
              ) : (
                <Mic className="w-8 h-8" />
              )}
            </button>

            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900">
                {parsing
                  ? 'Analyzing speech & filling your work log...'
                  : isRecording
                    ? 'Listening — tap Stop when finished'
                    : selectedCategory
                      ? 'Tap the microphone and speak naturally'
                      : 'Choose a category above to start recording'}
              </p>

              {isRecording ? (
                <div className="flex items-center justify-center gap-3">
                  <span className="text-xs font-mono tabular-nums font-semibold text-red-600">
                    {formatTimer(recorder.elapsedSeconds)}
                  </span>
                  <div className="flex items-end gap-0.5 h-5" aria-hidden="true">
                    {recorder.audioLevels.map((lvl, idx) => (
                      <span
                        key={idx}
                        className="w-1 bg-red-500 rounded-full transition-transform duration-75 origin-bottom"
                        style={{
                          height: '18px',
                          transform: `scaleY(${Math.max(0.15, lvl)})`,
                        }}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => recorder.cancelRecording()}
                    className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-500 max-w-lg">
                  Example: &ldquo;From 9:30 to 11 I practiced Python data types, then from 11 to 12:30 I prepared slides for the online demo.&rdquo;
                </p>
              )}
            </div>
          </div>

          {/* Live Transcript / Editable Summary Fallback */}
          <form
            onSubmit={(e) => void handleParseTextNote(e)}
            className="w-full max-w-2xl text-left space-y-2.5 pt-2"
          >
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-600">
                {isRecording
                  ? recorder.supportsLiveCaptions
                    ? 'Live Caption Preview'
                    : 'Recording Audio...'
                  : 'Or type / edit your spoken summary directly'}
              </label>
              {!isRecording && textNote.trim() && (
                <button
                  type="button"
                  onClick={() => setTextNote('')}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Clear
                </button>
              )}
            </div>

            <textarea
              rows={3}
              readOnly={isRecording}
              disabled={parsing}
              value={displayedTranscript}
              onChange={(e) => setTextNote(e.target.value)}
              placeholder={
                isRecording
                  ? 'Speak now (e.g., "From 10 AM to 12 PM I built the login workflow and tested authentication...")'
                  : 'Say or type: "From 9:30 to 11 I reviewed math implementation, then 11 to 12:30 I conducted Python demo..."'
              }
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 bg-slate-50/50"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={isRecording || parsing}
                onClick={onSwitchToManual}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 disabled:opacity-40"
              >
                Switch to Manual Form
              </button>

              <button
                type="submit"
                disabled={isRecording || parsing || !textNote.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40"
              >
                <Sparkles className="w-4 h-4" />
                {parsing ? 'Extracting...' : 'Extract & Review Work Log'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Confirmation & Edit Modal */}
      {modalOpen && (
        <VoiceConfirmModal
          key={`${date}-${selectedCategory}-${parsedEntries.length}-${parsedTranscript.slice(0, 20)}`}
          isOpen={modalOpen}
          date={date}
          defaultCategory={selectedCategory}
          transcript={parsedTranscript}
          initialEntries={parsedEntries}
          categorySuggestions={categorySuggestions}
          activeCategories={activeCategories}
          taskPresets={taskPresets}
          outcomePresets={outcomePresets}
          onClose={() => setModalOpen(false)}
          onReRecord={handleReRecord}
          onConfirmSave={handleConfirmSave}
        />
      )}
    </div>
  );
};
