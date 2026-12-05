import type { IncomingMessage, ServerResponse } from 'http';
import { handleTranscribeSyncUp } from '../_lib/aiHandlers.mjs';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  return handleTranscribeSyncUp(req, res);
}
