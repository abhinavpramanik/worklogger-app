import { handleHealth, type ApiRequest, type ApiResponse } from './_lib/aiHandlers';

export default function handler(req: ApiRequest, res: ApiResponse) {
  return handleHealth(req, res);
}
