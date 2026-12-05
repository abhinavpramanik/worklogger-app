import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { IncomingMessage, ServerResponse } from 'http';

export interface ApiRequest extends IncomingMessage {
  method?: string;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

export interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse;
  json?: (payload: unknown) => ApiResponse | void;
  send?: (payload: unknown) => ApiResponse | void;
}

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

function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const withStatus = res.status(statusCode);
    if (typeof withStatus.json === 'function') {
      withStatus.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody<T extends Record<string, unknown>>(req: ApiRequest): Promise<T> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      try {
        return (JSON.parse(req.body) || {}) as T;
      } catch {
        return {} as T;
      }
    }
    if (Buffer.isBuffer(req.body)) {
      try {
        return (JSON.parse(req.body.toString('utf8')) || {}) as T;
      } catch {
        return {} as T;
      }
    }
    if (typeof req.body === 'object') {
      return req.body as T;
    }
  }

  if (req.readableEnded) {
    return {} as T;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  try {
    return (JSON.parse(raw) || {}) as T;
  } catch {
    return {} as T;
  }
}

function getQueryParam(req: ApiRequest, key: string): string {
  const fromQuery = req.query?.[key];
  if (Array.isArray(fromQuery)) return fromQuery[0] || '';
  if (typeof fromQuery === 'string') return fromQuery;
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return parsed.searchParams.get(key) || '';
    } catch {
      return '';
    }
  }
  return '';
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
        'Gemini API key is not configured on the server. Please set GEMINI_API_KEY in your environment variables.',
    };
  }
  const cleanMsg = parseUpstreamMessage(rawMsg);
  if (/PERMISSION_DENIED|API_KEY_INVALID|\b403\b/i.test(rawMsg)) {
    return {
      status: 502,
      message: 'Gemini API rejected the request. Please verify your GEMINI_API_KEY configuration.',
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

export function handleHealth(_req: ApiRequest, res: ApiResponse): void {
  sendJson(res, 200, { ok: true });
}

export async function handleParseVoiceWorkLog(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody<ParseVoiceBody & Record<string, unknown>>(req);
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
      sendJson(res, 400, {
        error:
          'No speech was detected in your recording. Please try speaking closer to the microphone or type a quick summary.',
      });
      return;
    }

    const selectedCategory =
      typeof body.selectedCategory === 'string' ? body.selectedCategory.trim().slice(0, 80) : '';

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
            model: 'gemini-3.1-flash-lite',
            contents: requestContents,
            config: {
              systemInstruction: structuringInstruction,
              responseMimeType: 'application/json',
              responseSchema: entrySchema,
            },
          }),
        1,
        350
      );
    } catch (primaryErr) {
      if (!isTransientError(primaryErr)) {
        throw primaryErr;
      }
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
      sendJson(res, 400, {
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

    sendJson(res, 200, {
      transcript,
      entries,
    });
  } catch (err) {
    const { status, message } = extractErrorDetails(err);
    sendJson(res, status, { error: message });
  }
}

export async function handleTranscribeSyncUp(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody<{
      audioBase64?: string;
      mimeType?: string;
      liveTranscript?: string;
    }>(req);

    const liveTranscript =
      typeof body.liveTranscript === 'string' ? body.liveTranscript.trim() : '';
    const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const cleanBase64 = rawAudio.includes(',') ? rawAudio.split(',')[1] : rawAudio;
    const hasAudio = Boolean(cleanBase64 && cleanBase64.length > 100);

    if (!hasAudio && !liveTranscript) {
      sendJson(res, 400, {
        error: 'No speech detected. Please speak into the microphone or type your update.',
      });
      return;
    }

    if (!hasAudio) {
      sendJson(res, 200, { transcript: liveTranscript });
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
            'Transcribe this team member daily sync-up voice recording into clean, well-punctuated plain English text.',
        },
      ],
    };

    const transcribeInstruction =
      'You transcribe spoken employee daily sync-up audio into clean, accurate, well-punctuated plain English text. ' +
      'Output ONLY the verbatim transcript text with no intro, labels, quotes, or markdown formatting. ' +
      'If no intelligible speech is audible, output an empty string.';

    let response;
    try {
      response = await withRetry(
        () =>
          ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents,
            config: {
              systemInstruction: transcribeInstruction,
            },
          }),
        1,
        350
      );
    } catch (primaryErr) {
      if (!isTransientError(primaryErr)) throw primaryErr;
      response = await withRetry(
        () =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents,
            config: {
              systemInstruction: transcribeInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
        1,
        400
      );
    }

    const parsedText = (response.text ?? '').trim();
    const transcript = parsedText || liveTranscript;
    if (!transcript) {
      sendJson(res, 400, {
        error: 'No speech was detected in the recording. Please try again or type your update.',
      });
      return;
    }

    sendJson(res, 200, { transcript });
  } catch (err) {
    const { status, message } = extractErrorDetails(err);
    sendJson(res, status, { error: message });
  }
}

export async function handleAnalyzeOverallSyncUps(
  req: ApiRequest,
  res: ApiResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let wantsStream =
    getQueryParam(req, 'stream') === '1' ||
    Boolean(
      typeof req.headers.accept === 'string' && req.headers.accept.includes('text/event-stream')
    );

  const sendSseEvent = (event: string, payload: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    const body = await readJsonBody<{
      granularity?: 'day' | 'week';
      analysisMode?: 'fast' | 'deep';
      stream?: boolean;
      startDate?: string;
      endDate?: string;
      periodLabel?: string;
      totalActiveEmployees?: number;
      entries?: Array<{
        employeeName?: string;
        employeeId?: string;
        date?: string;
        tasksText?: string;
      }>;
    }>(req);

    if (body.stream) {
      wantsStream = true;
    }

    const granularity: 'day' | 'week' = body.granularity === 'week' ? 'week' : 'day';
    const analysisMode: 'fast' | 'deep' = body.analysisMode === 'deep' ? 'deep' : 'fast';
    const todayIso = new Date().toISOString().slice(0, 10);
    const startDate =
      typeof body.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate)
        ? body.startDate
        : todayIso;
    const endDate =
      typeof body.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.endDate)
        ? body.endDate
        : startDate;
    const periodLabel =
      typeof body.periodLabel === 'string' && body.periodLabel.trim()
        ? body.periodLabel.trim().slice(0, 120)
        : granularity === 'day'
          ? startDate
          : `${startDate} to ${endDate}`;

    const rawEntries = Array.isArray(body.entries) ? body.entries : [];
    const cleanEntries = rawEntries
      .map((e) => ({
        employeeName: String(e.employeeName || 'Employee').trim().slice(0, 120),
        employeeId: String(e.employeeId || '').trim().slice(0, 40),
        date:
          typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)
            ? e.date
            : startDate,
        tasksText: String(e.tasksText || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 2500),
      }))
      .filter((e) => e.tasksText.length > 0)
      .sort((a, b) =>
        a.date !== b.date
          ? b.date.localeCompare(a.date)
          : a.employeeName.localeCompare(b.employeeName)
      )
      .slice(0, 400);

    if (cleanEntries.length === 0) {
      sendJson(res, 400, {
        error: `No employee sync-up records found for ${periodLabel}.`,
      });
      return;
    }

    const empStatsMap = new Map<
      string,
      { employeeName: string; employeeId: string; dates: Set<string> }
    >();
    cleanEntries.forEach((e) => {
      const key = `${e.employeeId}::${e.employeeName}`.toLowerCase();
      const existing = empStatsMap.get(key);
      if (existing) {
        existing.dates.add(e.date);
      } else {
        empStatsMap.set(key, {
          employeeName: e.employeeName,
          employeeId: e.employeeId,
          dates: new Set([e.date]),
        });
      }
    });

    const participatingCount = empStatsMap.size;
    const totalActiveEmployees =
      typeof body.totalActiveEmployees === 'number' && body.totalActiveEmployees > 0
        ? Math.round(body.totalActiveEmployees)
        : participatingCount;

    const ai = getGeminiClient();

    const prompt = [
      `Analysis Granularity: ${granularity === 'day' ? 'Day-Wise Overall Sync-Up Report' : 'Week-Wise Overall Sync-Up Report'}`,
      `Period: ${periodLabel} (${startDate} to ${endDate})`,
      `Participating Employees: ${participatingCount} of ${totalActiveEmployees} active employees`,
      `Total Daily Sync-Up Records: ${cleanEntries.length}`,
      '',
      'Employee Daily Sync-Up Records:',
      ...cleanEntries.map(
        (entry, idx) =>
          `${idx + 1}. [${entry.date}] ${entry.employeeName}${entry.employeeId ? ` (${entry.employeeId})` : ''}: ${entry.tasksText}`
      ),
    ].join('\n');

    const systemInstruction =
      'You analyze employee daily sync-up updates for an operations admin and return a concise, accurate JSON report strictly grounded in the submitted text:\n' +
      '1. "executiveSummary": Concise 2-4 sentence overview of overall team progress, completed milestones, and period health.\n' +
      '2. "overallThemes": 2-5 short theme labels observed across employees.\n' +
      '3. "perEmployeeSummaries": Exactly one item per participating employee (combining dates if weekly) with "employeeName", "employeeId", a concise 1-2 sentence "summary", 1-3 short "keyHighlights", "daysSubmitted" (integer), and "statusTone" ("On Track", "Needs Attention", or "Blocked").\n' +
      '4. "blockers": Specific blockers/risks mentioned (include employee name in parentheses, or [] if none).\n' +
      '5. "followUps": 1-5 concrete admin follow-up actions grounded strictly in the updates.\n' +
      'Do not invent tasks, dates, or blockers.';

    const reportSchema = {
      type: Type.OBJECT,
      properties: {
        executiveSummary: { type: Type.STRING },
        overallThemes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        perEmployeeSummaries: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              employeeName: { type: Type.STRING },
              employeeId: { type: Type.STRING },
              summary: { type: Type.STRING },
              keyHighlights: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              statusTone: { type: Type.STRING },
              daysSubmitted: { type: Type.INTEGER },
            },
            required: [
              'employeeName',
              'employeeId',
              'summary',
              'keyHighlights',
              'statusTone',
              'daysSubmitted',
            ],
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
      required: [
        'executiveSummary',
        'overallThemes',
        'perEmployeeSummaries',
        'blockers',
        'followUps',
      ],
    };

    const primaryModel = analysisMode === 'deep' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
    const fallbackModel = analysisMode === 'deep' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';

    const buildModelConfig = (modelName: string) =>
      modelName === 'gemini-4-hydrogen'
        ? {
            systemInstruction,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseSchema: reportSchema,
          }
        : {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: reportSchema,
          };

    const buildReportObject = (rawText: string) => {
      const raw = JSON.parse((rawText || '{}').trim()) as {
        executiveSummary?: string;
        overallThemes?: string[];
        perEmployeeSummaries?: Array<{
          employeeName?: string;
          employeeId?: string;
          summary?: string;
          keyHighlights?: string[];
          statusTone?: string;
          daysSubmitted?: number;
        }>;
        blockers?: string[];
        followUps?: string[];
      };

      const overallThemes = (Array.isArray(raw.overallThemes) ? raw.overallThemes : [])
        .map((t) => String(t || '').trim().slice(0, 160))
        .filter(Boolean)
        .slice(0, 20);

      const perEmployeeSummaries = (
        Array.isArray(raw.perEmployeeSummaries) ? raw.perEmployeeSummaries : []
      )
        .slice(0, 150)
        .map((d) => {
          const empName = String(d.employeeName || 'Employee').trim().slice(0, 120);
          const empId = String(d.employeeId || '').trim().slice(0, 40);
          const lookupKey = `${empId}::${empName}`.toLowerCase();
          const matchedStats = empStatsMap.get(lookupKey);
          const computedDays = matchedStats
            ? matchedStats.dates.size
            : Math.max(1, Math.round(Number(d.daysSubmitted) || 1));

          return {
            employeeName: empName,
            employeeId: empId || matchedStats?.employeeId || '',
            summary: String(d.summary || '').trim().slice(0, 1500),
            keyHighlights: (Array.isArray(d.keyHighlights) ? d.keyHighlights : [])
              .map((h) => String(h || '').trim().slice(0, 240))
              .filter(Boolean)
              .slice(0, 6),
            statusTone:
              d.statusTone === 'Blocked' || d.statusTone === 'Needs Attention'
                ? d.statusTone
                : ('On Track' as const),
            daysSubmitted: computedDays,
          };
        });

      const blockers = (Array.isArray(raw.blockers) ? raw.blockers : [])
        .map((b) => String(b || '').trim().slice(0, 400))
        .filter(Boolean)
        .slice(0, 80);

      const followUps = (Array.isArray(raw.followUps) ? raw.followUps : [])
        .map((f) => String(f || '').trim().slice(0, 400))
        .filter(Boolean)
        .slice(0, 80);

      return {
        executiveSummary: String(raw.executiveSummary || '').trim().slice(0, 6000),
        overallThemes,
        perEmployeeSummaries,
        blockers,
        followUps,
        employeeCount: participatingCount,
        entryCount: cleanEntries.length,
        generatedAt: new Date().toISOString(),
      };
    };

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      sendSseEvent('status', {
        stage: 'connecting',
        model: primaryModel,
        entryCount: cleanEntries.length,
        employeeCount: participatingCount,
      });

      const streamModel = async (modelName: string): Promise<string> => {
        let fullText = '';
        let lastEmitChars = 0;
        const streamResp = await ai.models.generateContentStream({
          model: modelName,
          contents: prompt,
          config: buildModelConfig(modelName),
        });
        for await (const chunk of streamResp) {
          const delta = chunk.text || '';
          if (delta) {
            fullText += delta;
            if (fullText.length - lastEmitChars >= 80) {
              lastEmitChars = fullText.length;
              sendSseEvent('progress', {
                stage: 'streaming',
                chars: fullText.length,
                model: modelName,
              });
            }
          }
        }
        return fullText;
      };

      let rawText = '';
      try {
        rawText = await streamModel(primaryModel);
      } catch (primaryErr) {
        if (!isTransientError(primaryErr)) throw primaryErr;
        sendSseEvent('status', {
          stage: 'fallback',
          model: fallbackModel,
          entryCount: cleanEntries.length,
          employeeCount: participatingCount,
        });
        rawText = await streamModel(fallbackModel);
      }

      const report = buildReportObject(rawText);
      sendSseEvent('complete', { report });
      res.end();
      return;
    }

    let response;
    try {
      response = await withRetry(
        () =>
          ai.models.generateContent({
            model: primaryModel,
            contents: prompt,
            config: buildModelConfig(primaryModel),
          }),
        1,
        350
      );
    } catch (primaryErr) {
      if (!isTransientError(primaryErr)) throw primaryErr;
      response = await withRetry(
        () =>
          ai.models.generateContent({
            model: fallbackModel,
            contents: prompt,
            config: buildModelConfig(fallbackModel),
          }),
        1,
        400
      );
    }

    sendJson(res, 200, {
      report: buildReportObject(response.text ?? '{}'),
    });
  } catch (err) {
    const { status, message } = extractErrorDetails(err);
    if (wantsStream && res.headersSent) {
      sendSseEvent('error', { status, error: message });
      res.end();
      return;
    }
    sendJson(res, status, { error: message });
  }
}
