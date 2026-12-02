import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceRecorderState = 'idle' | 'recording' | 'stopping';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface VoiceRecordingResult {
  audioBase64: string;
  mimeType: string;
  liveTranscript: string;
  durationSeconds: number;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

const BAR_COUNT = 16;

export function useVoiceRecorder() {
  const [state, setState] = useState<VoiceRecorderState>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [audioLevels, setAudioLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(0.08));
  const [error, setError] = useState<string | null>(null);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTranscriptRef = useRef('');
  const latestTranscriptRef = useRef('');

  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startMsRef = useRef<number>(0);

  const supportsMic =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') &&
    typeof MediaRecorder !== 'undefined';

  const supportsLiveCaptions = Boolean(getSpeechRecognitionCtor());

  const cleanupResources = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // Ignore already stopped
      }
      speechRecRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setAudioLevels(Array(BAR_COUNT).fill(0.08));
  }, []);

  useEffect(() => {
    return () => {
      cleanupResources();
    };
  }, [cleanupResources]);

  const startRecording = useCallback(async () => {
    setError(null);
    setLiveTranscript('');
    finalTranscriptRef.current = '';
    latestTranscriptRef.current = '';
    setElapsedSeconds(0);
    chunksRef.current = [];

    if (!supportsMic) {
      setError(
        'Microphone recording is not supported in this browser. You can still type or paste your summary below.'
      );
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      mediaStreamRef.current = stream;

      const mimeType = pickSupportedAudioMimeType();
      let recorder: MediaRecorder;
      try {
        const options: MediaRecorderOptions = { audioBitsPerSecond: 24000 };
        if (mimeType) options.mimeType = mimeType;
        recorder = new MediaRecorder(stream, options);
      } catch {
        recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      startMsRef.current = Date.now();
      setState('recording');

      timerRef.current = window.setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - startMsRef.current) / 1000));
      }, 250);

      // Web Audio level meter
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);

          const updateLevels = () => {
            analyser.getByteFrequencyData(dataArray);
            const next: number[] = [];
            for (let i = 0; i < BAR_COUNT; i++) {
              const idx = Math.min(dataArray.length - 1, Math.floor((i / BAR_COUNT) * dataArray.length));
              const normalized = Math.max(0.08, Math.min(1, dataArray[idx] / 180));
              next.push(normalized);
            }
            setAudioLevels(next);
            rafRef.current = window.requestAnimationFrame(updateLevels);
          };
          rafRef.current = window.requestAnimationFrame(updateLevels);
        }
      } catch {
        // Non-critical visual meter fallback
      }

      // Optional live browser speech recognition preview / fallback transcript
      const SpeechCtor = getSpeechRecognitionCtor();
      if (SpeechCtor) {
        try {
          const rec = new SpeechCtor();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = 'en-US';
          rec.onresult = (event) => {
            let interim = '';
            for (let i = event.resultIndex; i < event.results.length; i++) {
              const res = event.results[i];
              const chunk = res[0]?.transcript || '';
              if (res.isFinal) {
                finalTranscriptRef.current = `${finalTranscriptRef.current} ${chunk}`.trim();
              } else {
                interim = `${interim} ${chunk}`.trim();
              }
            }
            const combined = `${finalTranscriptRef.current} ${interim}`.trim();
            latestTranscriptRef.current = combined;
            setLiveTranscript(combined);
          };
          rec.onerror = () => {
            // Silent ignore: MediaRecorder audio still feeds Gemini server transcription
          };
          rec.start();
          speechRecRef.current = rec;
        } catch {
          // Ignore optional SpeechRecognition errors
        }
      }
    } catch (err) {
      cleanupResources();
      setState('idle');
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(
          'Microphone permission was denied. Allow microphone access in your browser settings or type your work summary below.'
        );
      } else if (name === 'NotFoundError') {
        setError('No microphone device was detected. Connect a microphone or type your work summary below.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to start microphone recording.');
      }
    }
  }, [cleanupResources, supportsMic]);

  const stopRecording = useCallback(async (): Promise<VoiceRecordingResult> => {
    const recorder = mediaRecorderRef.current;
    const durationSeconds = Math.max(1, Math.round((Date.now() - startMsRef.current) / 1000));
    const fallbackTranscript = latestTranscriptRef.current.trim();

    if (!recorder || recorder.state === 'inactive') {
      cleanupResources();
      setState('idle');
      return {
        audioBase64: '',
        mimeType: 'audio/webm',
        liveTranscript: fallbackTranscript,
        durationSeconds,
      };
    }

    setState('stopping');

    return new Promise<VoiceRecordingResult>((resolve, reject) => {
      recorder.onstop = async () => {
        try {
          const mimeType = recorder.mimeType || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: mimeType });
          cleanupResources();
          mediaRecorderRef.current = null;
          setState('idle');

          const audioBase64 = blob.size > 0 ? await blobToBase64(blob) : '';
          resolve({
            audioBase64,
            mimeType,
            liveTranscript: latestTranscriptRef.current.trim() || fallbackTranscript,
            durationSeconds,
          });
        } catch (err) {
          cleanupResources();
          setState('idle');
          reject(err);
        }
      };

      try {
        recorder.stop();
      } catch (err) {
        cleanupResources();
        setState('idle');
        reject(err);
      }
    });
  }, [cleanupResources]);

  const cancelRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    cleanupResources();
    setState('idle');
    setElapsedSeconds(0);
    setLiveTranscript('');
    setError(null);
  }, [cleanupResources]);

  return {
    state,
    elapsedSeconds,
    liveTranscript,
    setLiveTranscript,
    audioLevels,
    error,
    setError,
    supportsMic,
    supportsLiveCaptions,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
