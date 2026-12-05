import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  handleAnalyzeOverallSyncUps,
  handleHealth,
  handleParseVoiceWorkLog,
  handleTranscribeSyncUp,
  type ApiRequest,
  type ApiResponse,
} from './api/_lib/aiHandlers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (req: Request, res: Response) => {
    handleHealth(req as unknown as ApiRequest, res as unknown as ApiResponse);
  });

  app.post('/api/worklogs/parse-voice', (req: Request, res: Response) => {
    void handleParseVoiceWorkLog(req as unknown as ApiRequest, res as unknown as ApiResponse);
  });

  app.post('/api/syncups/transcribe', (req: Request, res: Response) => {
    void handleTranscribeSyncUp(req as unknown as ApiRequest, res as unknown as ApiResponse);
  });

  app.post('/api/syncups/analyze-overall', (req: Request, res: Response) => {
    void handleAnalyzeOverallSyncUps(req as unknown as ApiRequest, res as unknown as ApiResponse);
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
    console.log(`Worklogger AI server running on http://0.0.0.0:${port}`);
  });
}

void createApp();
