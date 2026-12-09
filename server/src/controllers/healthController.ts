import type { Request, Response } from 'express';

import type { HealthResponse } from '../types/http.js';

export function getHealth(_req: Request, res: Response<HealthResponse>): void {
  res.status(200).json({
    status: 'ok',
    service: 'server',
    timestamp: new Date().toISOString(),
  });
}
