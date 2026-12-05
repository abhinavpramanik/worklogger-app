import type { IncomingMessage, ServerResponse } from 'http';
import { handleAnalyzeOverallSyncUps } from '../_lib/aiHandlers.mjs';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  return handleAnalyzeOverallSyncUps(req, res);
}
