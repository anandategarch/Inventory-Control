// ============================================================
//  Next.js Instrumentation — runs once on server startup
//  ============================================================
//  BigInt.prototype.toJSON polyfill — SQLite returns BigInt for
//  SUM/COUNT/AVG columns. JSON.stringify can't serialize BigInt
//  by default, causing "Do not know how to serialize a BigInt"
//  errors in API routes. This polyfill coerces BigInt to Number
//  during JSON serialization, which is safe for our use case
//  (all values fit within Number.MAX_SAFE_INTEGER).
// ============================================================

export async function register() {
  // @ts-ignore — augmenting BigInt.prototype with toJSON
  if (typeof BigInt.prototype.toJSON !== 'function') {
    // @ts-ignore
    BigInt.prototype.toJSON = function () {
      return Number(this);
    };
  }

  // FIX (AUDIT-002-SEC-1): the middleware fails OPEN when
  // ADMIN_TOKEN is unset (deliberate single-user mode — no auth UI,
  // documented in middleware.ts + .env.example). There is no
  // NODE_ENV gate, so a public production deploy without the token
  // exposes every destructive endpoint. The auth model itself is a
  // documented design decision and stays as-is; this one-time
  // startup advisory makes the posture impossible to miss in the
  // server logs of any production deployment.
  try {
    if (process.env.NODE_ENV === 'production' && !process.env.ADMIN_TOKEN) {
      // Lazy import keeps the logger out of the edge-critical path.
      const { logger } = await import('@/lib/logger');
      logger.warn(
        '[security] ADMIN_TOKEN is NOT set — destructive endpoints (ingest, import, settings, delete) are UNPROTECTED (single-user fail-open mode). Set ADMIN_TOKEN in the environment for any internet-facing deployment.',
      );
    }
  } catch {
    // Advisory only — never break startup over logging.
  }
}
