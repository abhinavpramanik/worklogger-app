import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_STATUSES = [
  'Not Started',
  'In Progress',
  'Completed',
  'Blocked',
  'On Hold',
] as const;

type AllowedStatus = (typeof ALLOWED_STATUSES)[number];

interface ParsedVoiceEntry {
  categoryName: string;
  tasks: string;
  outcome: string;
  status: AllowedStatus;
  startTime: string;
  endTime: string;
  plannedMinutes: number;
  breakMinutes: number;
}

interface ParseVoiceBody {
  audioBase64?: string;
  mimeType?: string;
  liveTranscript?: string;
  date?: string;
  selectedCategory?: string;
  categories?: string[];
  taskPresets?: Array<{ text: string; categoryName: string; plannedMinutes: number }>;
  outcomePresets?: Array<{ text: string; categoryName: string }>;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeMimeType(rawMime?: string): string {
  const base = (rawMime || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (base.startsWith('audio/')) return base;
  return 'audio/webm';
}

function normalizeTimeHHmm(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const match24 = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (match24) {
    const h = Number(match24[1]);
    const m = Number(match24[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  return '';
}

function computeElapsedMinutes(startTime: string, endTime: string): number {
  if (!startTime || !endTime) return 0;
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff < 0) diff += 24 * 60;
  return Math.max(0, Math.min(1440, diff));
}

function parseUpstreamMessage(rawMsg: string): string {
  try {
    const parsed = JSON.parse(rawMsg) as { error?: { message?: string }; message?: string };
    return parsed?.error?.message || parsed?.message || rawMsg;
  } catch {
    return rawMsg;
  }
}

function isTransientError(err: unknown): boolean {
  const rawMsg = err instanceof Error ? err.message : String(err);
  return /503|UNAVAILABLE|429|RESOURCE_EXHAUSTED|ECONNRESET|ETIMEDOUT/i.test(rawMsg);
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2, baseDelayMs = 600): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries && isTransientError(err)) {
        await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function extractErrorDetails(err: unknown): { status: number; message: string } {
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (rawMsg === 'GEMINI_API_KEY_MISSING') {
    return {
      status: 500,
      message:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  const cleanMsg = parseUpstreamMessage(rawMsg);
  if (/PERMISSION_DENIED|API_KEY_INVALID|\b403\b/i.test(rawMsg)) {
    return {
      status: 502,
      message:
        'Gemini API rejected the request. Please verify your API key in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|\b429\b/i.test(rawMsg)) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  if (/503|UNAVAILABLE/i.test(rawMsg)) {
    return {
      status: 503,
      message: cleanMsg || 'The AI service is temporarily busy. Please try again in a few seconds.',
    };
  }
  return {
    status: 500,
    message: cleanMsg || 'Failed to process voice work log.',
  };
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/worklogs/parse-voice', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as ParseVoiceBody;
      const ai = getGeminiClient();

      const targetDate =
        typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
          ? body.date
          : new Date().toISOString().slice(0, 10);

      const categories = Array.isArray(body.categories)
        ? body.categories.filter((c) => typeof c === 'string' && c.trim().length > 0).slice(0, 40)
        : [];
      const taskPresets = Array.isArray(body.taskPresets) ? body.taskPresets.slice(0, 50) : [];
      const outcomePresets = Array.isArray(body.outcomePresets)
        ? body.outcomePresets.slice(0, 50)
        : [];

      const liveTranscript =
        typeof body.liveTranscript === 'string' ? body.liveTranscript.trim() : '';

      const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const cleanBase64 = rawAudio.includes(',') ? rawAudio.split(',')[1] : rawAudio;
      const hasAudio = Boolean(cleanBase64 && cleanBase64.length > 100);

      if (!hasAudio && !liveTranscript) {
        res.status(400).json({
          error:
            'No speech was detected in your recording. Please try speaking closer to the microphone or type a quick summary.',
        });
        return;
      }

      const selectedCategory =
        typeof body.selectedCategory === 'string'
          ? body.selectedCategory.trim().slice(0, 80)
          : '';

      const contextLines = [
        `Target Work Log Date: ${targetDate}`,
        selectedCategory
          ? `Selected Category (chosen by user — use this exact value for every entry): ${selectedCategory}`
          : categories.length > 0
            ? `Available Organization Categories: ${categories.join(', ')}`
            : 'Available Organization Categories: General, Development, Meetings, Learning',
        taskPresets.length > 0
          ? `User Task Presets:\n${taskPresets
              .map(
                (p) =>
                  `- "${p.text}" (category: "${p.categoryName || 'General'}", plannedMinutes: ${p.plannedMinutes || 0})`
              )
              .join('\n')}`
          : 'User Task Presets: None',
        outcomePresets.length > 0
          ? `User Outcome Presets:\n${outcomePresets
              .map((p) => `- "${p.text}" (category: "${p.categoryName || 'General'}")`)
              .join('\n')}`
          : 'User Outcome Presets: None',
        '',
        hasAudio
          ? liveTranscript
            ? `Instruction: Transcribe the attached employee voice recording accurately into "transcript" and extract all structured work log entries into "entries".\nBrowser live-caption hint (prefer the actual audio if they differ):\n"""\n${liveTranscript}\n"""`
            : 'Instruction: Transcribe the attached employee voice recording accurately into "transcript" and extract all structured work log entries into "entries".'
          : `Spoken Work Log Transcript (return this cleanly in "transcript" and extract "entries"):\n"""\n${liveTranscript}\n"""`,
      ].join('\n');

      const requestContents = hasAudio
        ? {
            parts: [
              {
                inlineData: {
                  mimeType: normalizeMimeType(body.mimeType),
                  data: cleanBase64,
                },
              },
              {
                text: contextLines,
              },
            ],
          }
        : contextLines;

      const structuringInstruction =
        'You convert an employee spoken work log recording or transcript into a verbatim plain-English "transcript" and a structured JSON array "entries" of one or more work log entries for the specified date. ' +
        'Rules:\n' +
        '1. Always populate "transcript" with an accurate plain-English transcription of what the employee said (if no spoken speech is audible in audio and no text was provided, return "" for transcript and [] for entries).\n' +
        '2. If the employee mentions multiple activities or time spans (e.g., "from 9:30 to 11 I did X, then 11 to 12 I did Y"), split them into separate entries in chronological order.\n' +
        '3. Convert spoken times to strict 24-hour "HH:mm" strings (e.g., "09:30", "14:00"). Infer AM/PM naturally from standard workday hours ("9 to 11" -> "09:00" to "11:00", "1 to 3:30" -> "13:00" to "15:30"). If a time was not mentioned, return "" for startTime and endTime.\n' +
        (selectedCategory
          ? `4. Always set "categoryName" to the exact user-selected category "${selectedCategory}" on every entry. Do not auto-select or substitute any other category.\n`
          : '4. Pick the closest category from Available Organization Categories when appropriate, or provide a clear short category name.\n') +
        '5. Match the user\'s Task Presets or Outcome Presets if the spoken entry clearly refers to them; otherwise write a concise, clear task title in "tasks" and a specific, accurate outcome in "outcome" reflecting strictly what the user said.\n' +
        '6. Set "plannedMinutes" to the spoken planned duration if mentioned, else the elapsed minutes between startTime and endTime (or 0 if times are missing).\n' +
        '7. Set "breakMinutes" to any mentioned break duration in minutes (default 0).\n' +
        '8. Set "status" to one of: "Completed", "In Progress", "Not Started", "Blocked", "On Hold". Default to "Completed" for past-tense completed work.';

      const entrySchema = {
        type: Type.OBJECT,
        properties: {
          transcript: { type: Type.STRING },
          entries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                categoryName: { type: Type.STRING },
                tasks: { type: Type.STRING },
                outcome: { type: Type.STRING },
                status: { type: Type.STRING },
                startTime: { type: Type.STRING },
                endTime: { type: Type.STRING },
                plannedMinutes: { type: Type.INTEGER },
                breakMinutes: { type: Type.INTEGER },
              },
              required: [
                'categoryName',
                'tasks',
                'outcome',
                'status',
                'startTime',
                'endTime',
                'plannedMinutes',
                'breakMinutes',
              ],
            },
          },
        },
        required: ['transcript', 'entries'],
      };

      let parseResponse;
      try {
        parseResponse = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: requestContents,
              config: {
                systemInstruction: structuringInstruction,
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseSchema: entrySchema,
              },
            }),
          1,
          400
        );
      } catch (primaryErr) {
        if (!isTransientError(primaryErr)) {
          throw primaryErr;
        }
        parseResponse = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents: requestContents,
              config: {
                systemInstruction: structuringInstruction,
                responseMimeType: 'application/json',
                responseSchema: entrySchema,
              },
            }),
          1,
          400
        );
      }

      const rawJson = (parseResponse.text ?? '{}').trim();
      let parsed: { transcript?: string; entries?: Array<Partial<ParsedVoiceEntry>> } = {};
      try {
        parsed = JSON.parse(rawJson) as {
          transcript?: string;
          entries?: Array<Partial<ParsedVoiceEntry>>;
        };
      } catch {
        parsed = {};
      }

      const transcript =
        (typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '') || liveTranscript;

      if (!transcript && (!Array.isArray(parsed.entries) || parsed.entries.length === 0)) {
        res.status(400).json({
          error:
            'No speech was detected in your recording. Please try speaking closer to the microphone or type a quick summary.',
        });
        return;
      }

      const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : [];
      const defaultCategory = categories[0] || 'General';

      const entries: ParsedVoiceEntry[] = rawEntries
        .map((item): ParsedVoiceEntry => {
          const startTime = normalizeTimeHHmm(item.startTime);
          const endTime = normalizeTimeHHmm(item.endTime);
          const elapsed = computeElapsedMinutes(startTime, endTime);
          const breakMinutes = Math.max(
            0,
            Math.min(720, Math.round(Number(item.breakMinutes) || 0))
          );
          const rawPlanned = Math.round(Number(item.plannedMinutes) || 0);
          const plannedMinutes = Math.max(
            0,
            Math.min(1440, rawPlanned > 0 ? rawPlanned : Math.max(0, elapsed - breakMinutes))
          );

          const statusCandidate = String(item.status || 'Completed');
          const status: AllowedStatus = (ALLOWED_STATUSES as readonly string[]).includes(
            statusCandidate
          )
            ? (statusCandidate as AllowedStatus)
            : 'Completed';

          const cleanTask = String(item.tasks || '').trim().slice(0, 4000);
          const cleanOutcome = String(item.outcome || '').trim().slice(0, 1000);

          return {
            categoryName:
              selectedCategory ||
              String(item.categoryName || defaultCategory).trim().slice(0, 80) ||
              defaultCategory,
            tasks: cleanTask || transcript.slice(0, 160),
            outcome: cleanOutcome || cleanTask || transcript.slice(0, 300),
            status,
            startTime,
            endTime,
            plannedMinutes,
            breakMinutes,
          };
        })
        .filter((e) => e.tasks.length > 0);

      if (entries.length === 0 && transcript) {
        entries.push({
          categoryName: selectedCategory || defaultCategory,
          tasks: transcript.slice(0, 160),
          outcome: transcript.slice(0, 400),
          status: 'Completed',
          startTime: '',
          endTime: '',
          plannedMinutes: 0,
          breakMinutes: 0,
        });
      }

      res.json({
        transcript,
        entries,
      });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/syncups/transcribe', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        audioBase64?: string;
        mimeType?: string;
        liveTranscript?: string;
      };
      const liveTranscript =
        typeof body.liveTranscript === 'string' ? body.liveTranscript.trim() : '';
      const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const cleanBase64 = rawAudio.includes(',') ? rawAudio.split(',')[1] : rawAudio;
      const hasAudio = Boolean(cleanBase64 && cleanBase64.length > 100);

      if (!hasAudio && !liveTranscript) {
        res.status(400).json({
          error: 'No speech detected. Please speak into the microphone or type your update.',
        });
        return;
      }

      if (!hasAudio) {
        res.json({ transcript: liveTranscript });
        return;
      }

      const ai = getGeminiClient();
      const contents = {
        parts: [
          {
            inlineData: {
              mimeType: normalizeMimeType(body.mimeType),
              data: cleanBase64,
            },
          },
          {
            text:
              (liveTranscript
                ? `Browser caption hint (prefer the actual audio recording): "${liveTranscript}"\n\n`
                : '') +
              'Transcribe this team member daily sync-up voice recording into clean, well-punctuated plain English text describing what tasks they worked on today, progress, and any blockers.',
          },
        ],
      };

      const schema = {
        type: Type.OBJECT,
        properties: {
          transcript: { type: Type.STRING },
        },
        required: ['transcript'],
      };

      let response;
      try {
        response = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents,
              config: {
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseSchema: schema,
              },
            }),
          1,
          400
        );
      } catch (primaryErr) {
        if (!isTransientError(primaryErr)) throw primaryErr;
        response = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents,
              config: {
                responseMimeType: 'application/json',
                responseSchema: schema,
              },
            }),
          1,
          400
        );
      }

      let parsedText = '';
      try {
        const parsed = JSON.parse((response.text ?? '{}').trim()) as { transcript?: string };
        parsedText = typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '';
      } catch {
        parsedText = '';
      }

      const transcript = parsedText || liveTranscript;
      if (!transcript) {
        res.status(400).json({
          error: 'No speech was detected in the recording. Please try again or type your update.',
        });
        return;
      }

      res.json({ transcript });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/syncups/summarize', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        title?: string;
        date?: string;
        creatorName?: string;
        entries?: Array<{
          participantName?: string;
          tasksText?: string;
          updatedAt?: string;
        }>;
      };

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : 'Team Sync-Up';
      const date =
        typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
          ? body.date
          : new Date().toISOString().slice(0, 10);
      const rawEntries = Array.isArray(body.entries) ? body.entries : [];
      const cleanEntries = rawEntries
        .map((e) => ({
          participantName: String(e.participantName || 'Team Member').trim().slice(0, 120),
          tasksText: String(e.tasksText || '').trim().slice(0, 8000),
        }))
        .filter((e) => e.tasksText.length > 0)
        .slice(0, 150);

      if (cleanEntries.length === 0) {
        res.status(400).json({
          error: 'At least one subordinate response is required to generate a summary report.',
        });
        return;
      }

      const ai = getGeminiClient();

      const prompt = [
        `Sync-Up Session: "${title}"`,
        `Date: ${date}`,
        body.creatorName ? `Organizer: ${String(body.creatorName).trim().slice(0, 120)}` : '',
        `Total Respondents: ${cleanEntries.length}`,
        '',
        'Submitted Team Updates:',
        ...cleanEntries.map(
          (entry, idx) =>
            `${idx + 1}. ${entry.participantName}:\n"""\n${entry.tasksText}\n"""`
        ),
      ]
        .filter(Boolean)
        .join('\n');

      const systemInstruction =
        'You are an engineering and operations team lead assistant summarizing daily sync-up records. ' +
        'Analyze every submitted team update carefully and return a structured JSON report containing:\n' +
        '1. "executiveSummary": A clear, cohesive 2-4 sentence overview of overall team progress, main deliverables achieved, and overall momentum.\n' +
        '2. "perPersonDigests": One item per respondent summarizing their completed/ongoing tasks concisely ("summary"), bullet-free short phrases in "keyHighlights" (1-4 items), and "statusTone" ("On Track", "Needs Attention", or "Blocked").\n' +
        '3. "blockers": Specific blockers, risks, delays, or dependencies explicitly mentioned (or [] if none were reported).\n' +
        '4. "followUps": Concrete recommended next steps or follow-up actions inferred from the updates (1-5 concise items).\n' +
        'Base every statement strictly on the submitted updates; do not fabricate work or blockers not present in the text.';

      const reportSchema = {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          perPersonDigests: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                participantName: { type: Type.STRING },
                summary: { type: Type.STRING },
                keyHighlights: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                statusTone: { type: Type.STRING },
              },
              required: ['participantName', 'summary', 'keyHighlights', 'statusTone'],
            },
          },
          blockers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          followUps: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['executiveSummary', 'perPersonDigests', 'blockers', 'followUps'],
      };

      let response;
      try {
        response = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: prompt,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseSchema: reportSchema,
              },
            }),
          1,
          400
        );
      } catch (primaryErr) {
        if (!isTransientError(primaryErr)) throw primaryErr;
        response = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents: prompt,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema: reportSchema,
              },
            }),
          1,
          400
        );
      }

      const raw = JSON.parse((response.text ?? '{}').trim()) as {
        executiveSummary?: string;
        perPersonDigests?: Array<{
          participantName?: string;
          summary?: string;
          keyHighlights?: string[];
          statusTone?: string;
        }>;
        blockers?: string[];
        followUps?: string[];
      };

      const digests = (Array.isArray(raw.perPersonDigests) ? raw.perPersonDigests : [])
        .slice(0, 150)
        .map((d) => ({
          participantName: String(d.participantName || 'Team Member').trim().slice(0, 120),
          summary: String(d.summary || '').trim().slice(0, 1200),
          keyHighlights: (Array.isArray(d.keyHighlights) ? d.keyHighlights : [])
            .map((h) => String(h || '').trim().slice(0, 240))
            .filter(Boolean)
            .slice(0, 6),
          statusTone:
            d.statusTone === 'Blocked' || d.statusTone === 'Needs Attention'
              ? d.statusTone
              : 'On Track',
        }));

      const blockers = (Array.isArray(raw.blockers) ? raw.blockers : [])
        .map((b) => String(b || '').trim().slice(0, 400))
        .filter(Boolean)
        .slice(0, 80);

      const followUps = (Array.isArray(raw.followUps) ? raw.followUps : [])
        .map((f) => String(f || '').trim().slice(0, 400))
        .filter(Boolean)
        .slice(0, 80);

      res.json({
        report: {
          executiveSummary: String(raw.executiveSummary || '').trim().slice(0, 6000),
          perPersonDigests: digests,
          blockers,
          followUps,
          generatedAt: new Date().toISOString(),
          entryCount: cleanEntries.length,
        },
      });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`WorkLog server running on http://0.0.0.0:${port}`);
  });
}

void createApp();
