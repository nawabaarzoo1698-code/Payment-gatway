import { Request, Response, NextFunction } from 'express';
import { defaultRateLimiter } from '../utils/RateLimiter';
import { logger } from '../utils/logger';

// ── Error handler ───────────────────────────────────────────────────────────

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  logger.error('Unhandled error', { message: err.message, stack: err.stack });

  const status = err.message.includes('required') ||
                 err.message.includes('must be')   ? 400 : 500;

  res.status(status).json({
    success: false,
    error: err.message || 'Internal server error'
  });
}

// ── Request logger ──────────────────────────────────────────────────────────

export function requestLogger(req: Request, _res: Response, next: NextFunction): void {
  logger.info('Incoming request', {
    method: req.method,
    path: req.path,
    ip: req.ip
  });
  next();
}

// ── Rate limiter middleware ──────────────────────────────────────────────────

export function rateLimiter(req: Request, res: Response, next: NextFunction): void {
  const key = req.ip ?? 'unknown';
  if (!defaultRateLimiter.isAllowed(key)) {
    res.status(429).json({
      success: false,
      error: 'Too many requests. Please slow down.'
    });
    return;
  }
  next();
}

// ── Idempotency key header check ────────────────────────────────────────────

export function requireIdempotencyKey(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Accept key either in header OR body
  if (!req.headers['idempotency-key'] && !req.body?.idempotencyKey) {
    res.status(400).json({
      success: false,
      error: 'Missing idempotency key. Provide it as the Idempotency-Key header or idempotencyKey body field.'
    });
    return;
  }

  // Normalize: if header is present, copy to body
  if (req.headers['idempotency-key'] && !req.body?.idempotencyKey) {
    req.body.idempotencyKey = req.headers['idempotency-key'] as string;
  }

  next();
}
