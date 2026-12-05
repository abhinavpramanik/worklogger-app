import type { IncomingMessage, ServerResponse } from 'http';
import { handleParseVoiceWorkLog } from '../_lib/aiHandlers.mjs';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  return handleParseVoiceWorkLog(req, res);
}
