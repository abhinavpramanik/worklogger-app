import {
  handleParseVoiceWorkLog,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/aiHandlers';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  return handleParseVoiceWorkLog(req, res);
}
