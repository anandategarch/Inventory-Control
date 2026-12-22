// ============================================================
//  /api/analysis — main dashboard data endpoint
//  Query: ?month=&week=&compareWeek=&area=&outlet=&item=
//
//  Phase 1-4 egress optimization (Task 15):
//  - Raw record fetching kept ONLY for rule evaluation (currentRecs + prevRecs)
//  - All aggregation pushed to SQL via /lib/queries.ts (PostgreSQL)
//  - Historical stats computed via SQL GROUP BY (avoids 540K row fetch)
//  - Trend, exec summary, top items/outlets, etc. all SQL-aggregated
//  - Rule evaluation loop, worklist, priorities, health ranking, historical
//    analysis, variance analysis still use raw records (per-record logic)
//
//  REFACTOR (FIX-SPLIT): the original 910-line god function has been split
//  into 5 named orchestrator functions under ./services/. The GET handler
//  below is now a thin coordinator (< 100 lines) — see each service for
//  the per-stage rationale and inline "FIX (XXX)" comments preserved from
//  the original monolith.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { setCachedRaw, getCacheGeneration, countInflightWaiters } from '@/lib/aggregation-cache';
import { CACHE_ANALYSIS } from '@/lib/cache-headers';
import { validateAndResolve, abortedComputeMarker, type RawCacheHit } from './services/validate-and-resolve';
import { fetchRecords } from './services/fetch-records';
import { runQueries } from './services/run-queries';
import { postProcess } from './services/post-process';
import { assembleResponse } from './services/assemble-response';
import { errorResponse } from '@/lib/error-response';

export const dynamic = 'force-dynamic';
export const maxDuration = 120; // FIX: 60→120 — heavy queries with outlet filter can take 40-60s

// ============================================================
//  FIX (PR#8 / TEMUAN-3): pembatalan COOPERATIVE di batas tahapan.
//  ------------------------------------------------------------
//  Audit NextRequest.signal (Node runtime, Next.js 16, Vercel):
//  `req.signal` memang menjadi aborted ketika klien memutus koneksi —
//  tapi itu HANYA flag pada objek request; TIDAK ada mekanisme otomatis
//  yang menghentikan statement PostgreSQL yang sedang berjalan. Prisma
//  tidak menyediakan per-query AbortSignal, dan pg_cancel_backend /
//  pg_terminate_backend SENGAJA TIDAK DIPAKAI (aturan keamanan): satu
//  statement bisa melayani compute bersama (cache key sama dipakai
//  beberapa request), dan mematikan proses backend PostgreSQL bisa
//  merusak request lain yang masih menunggu hasil yang sama.
//  Konsekuensi jujur: pembatalan hanya efektif DI BATAS ANTAR-TAHAPAN —
//  statement SQL yang sudah terbang SELALU diselesaikan.
//
//  Helper ini memutus di batas tahapan: requester sudah terputus DAN
//  tidak ada waiter aktif (countInflightWaiters === 0 — request lain
//  yang menunggu in-flight key sama) → jangan mulai tahap berikutnya.
//  Bila masih ada waiter aktif → compute BERSAMA tetap diteruskan penuh
//  (mereka masih terhubung dan membutuhkan hasilnya).
//
//  Kontrak in-flight Promise: dihentikan dengan RESOLVE marker
//  (abortedComputeMarker), BUKAN reject — waiter yang mungkin datang
//  belakangan tidak boleh menerima error dari keputusan pembatalan
//  orang lain; marker tidak lolos serveInflightResult() → mereka
//  jatuh ke jalur compute segar. Promise tidak pernah menggantung.
//  Optional chaining `req.signal?.aborted`: NextRequest selalu
//  menyediakan signal, tapi guard ini membuat route tetap aman bila
//  signal tidak tersedia/tidak dapat dipercaya (perilaku lama: full
//  compute, tidak ada pembatalan).
// ============================================================
function stopIfAbandonedAtBoundary(
  req: NextRequest,
  cacheKey: string,
  stage: string,
  resolveComputation: (v: unknown) => void,
): NextResponse | null {
  if (req.signal?.aborted !== true) return null;
  if (countInflightWaiters(cacheKey) > 0) return null;
  // Settle in-flight Promise (kontrak: selalu settle, tidak pernah
  // menggantung) lalu berhenti — 499 (nginx "client closed request";
  // body tidak pernah sampai ke klien yang sudah pergi).
  resolveComputation(abortedComputeMarker);
  logger.info('[analysis] requester disconnected — compute stopped at stage boundary (no active waiters)', { stage, cacheKey });
  return new NextResponse(null, { status: 499 });
}

export async function GET(req: NextRequest) {
  // FIX (P0 SERVER-CANCELLATION): early client-disconnect check. Vercel
  // meng-abort `req.signal` saat klien memutus koneksi (mis. user sudah
  // memilih periode lain → client-side cancellation memutus request basi).
  // Bila signal SUDAH aborted saat masuk, jangan mulai apa pun — nol query
  // DB, nol cache read, nol in-flight registration — langsung 499 (nginx
  // convention untuk client closed request; body tidak pernah sampai
  // ke klien yang sudah pergi).
  // FIX (PR#8 / TEMUAN-3): `req.signal?.aborted` — guard optional supaya
  // perilaku tetap aman bila signal tidak tersedia (full compute, tidak
  // ada pembatalan — tidak pernah melempar TypeError).
  if (req.signal?.aborted === true) {
    return new NextResponse(null, { status: 499 });
  }

  // FIX (DEEP-AUDIT-ZEROS): declare outside try so catch block can access it.
  // If the computation throws, we reject the in-flight Promise so concurrent
  // requests don't hang forever.
  let rejectComputation: ((e: unknown) => void) | undefined;
  try {
    // Stage 1 — validate input + resolve period + check cache (may short-circuit).
    const outcome = await validateAndResolve(req);
    if (outcome.kind === 'response') return outcome.response;
    rejectComputation = outcome.rejectComputation;
    const { params, cacheKey, resolveComputation } = outcome;

    // FIX (PR#8 / TEMUAN-3): batas tahapan 1→2 — klien bisa terputus selama
    // validasi + cache read; bila sudah tidak relevan dan tidak ada waiter
    // aktif, jangan tembak fetch records / query SQL sama sekali.
    const stopAfterStage1 = stopIfAbandonedAtBoundary(req, cacheKey, 'after-validate', resolveComputation);
    if (stopAfterStage1) return stopAfterStage1;

    // FIX (BUGHUNT-A1): capture the cache generation BEFORE the compute
    // stages start — the SAME guard withCacheAndDedup (swr.ts step 4) and
    // background-recompute.ts already apply, but this bespoke pipeline's
    // write-back never had it. A mutation (ingest/import/delete/settings/
    // pic/migrate) landing during the 6-15s cold compute bumps the
    // generation + deletes the cache rows; the unguarded setCachedRaw below
    // then re-upserted the PRE-mutation payload under a FRESH computedAt —
    // served as a fresh (no `stale:true`) hit for the full 30-min
    // ANALYSIS_CACHE_TTL_MS. That resurrected exactly the "data lama setelah
    // upload" symptom the generation counter was built to prevent.
    const genAtCompute = getCacheGeneration();

    // Stage 2 — fetch slim records + historical stats (parallel with metadata).
    const records = await fetchRecords(params);

    // FIX (PR#8 / TEMUAN-3): batas tahapan 2→3 — abort yang terdeteksi
    // SETELAH fetch records (termasuk selama tahap 2 berjalan) tidak
    // meluncurkan gelombang ~19 statement SQL bila tidak ada konsumen.
    const stopAfterStage2 = stopIfAbandonedAtBoundary(req, cacheKey, 'after-fetch-records', resolveComputation);
    if (stopAfterStage2) return stopAfterStage2;

    // 404 short-circuit (FIX BUG-PERF-1): MUST reject the in-flight computation
    // Promise before returning 404 — otherwise the Promise stays pending and
    // concurrent requests for the same cache key hang forever.
    // PERF (TAHAP-2 / P2-7): the probe is a COUNT (index-only scan) — the old
    // 35K-row currSlim findMany was only needed for the JS zScore loop, which
    // is now evaluateHistoricalRulesSql.
    if (records.currRecordCount === 0) {
      const notFoundResponse = {
        success: false,
        message: `No records found for ${params.month} / ${params.week} with given filters.`,
      };
      // FIX API-04: Resolve in-flight with the 404 payload (not reject) so concurrent
      // requests awaiting the same key get a clean response, not a 500 error.
      resolveComputation?.(notFoundResponse);
      return NextResponse.json(notFoundResponse, { status: 404 });
    }

    // Stage 3 — run 4 parallel SQL aggregate batches + early-fired promises.
    const queries = await runQueries(params, records);

    // FIX (PR#8 / TEMUAN-3): batas tahapan 3→4 — statement SQL yang sudah
    // terbang TIDAK bisa dibatalkan (audit di atas), tapi begitu gelombang
    // selesai, post-process + assemble + cache write-back tidak perlu
    // dikerjakan untuk requester yang sudah pergi tanpa waiter aktif.
    const stopAfterStage3 = stopIfAbandonedAtBoundary(req, cacheKey, 'after-run-queries', resolveComputation);
    if (stopAfterStage3) return stopAfterStage3;

    // Stage 4 — post-process (rule flags, variance, historical analysis, patterns).
    const processed = await postProcess(params, records, queries);

    // Stage 5 — assemble the final JSON response.
    const result = assembleResponse(params, records, queries, processed);

    // FIX Medium #1: Store result in DB cache.
    // PERF (H-8 QUICK WIN 5 — single stringify): the ~1MB payload is
    // serialized exactly ONCE. Previously setCached() stringified the object
    // (serialize #1) and NextResponse.json() stringified it AGAIN (serialize
    // #2) — ~30-80ms of duplicate CPU per cold compute. The string stored in
    // AggregationCache is byte-identical to what setCached() wrote, so warm
    // hits (getCachedRawWithMeta) behave exactly as before.
    const json = JSON.stringify(result);
    // FIX (BUGHUNT-A1): generation guard — only persist the computed payload
    // when NO invalidation landed mid-compute (mirrors swr.ts step 4 /
    // background-recompute.ts). The response itself is still served + the
    // in-flight Promise still resolved (one-off, never cached) — concurrent
    // awaiters get the data once and the NEXT request recomputes clean from
    // the post-mutation state.
    if (getCacheGeneration() === genAtCompute) {
      // awaitWrite=true — blocks ~150ms to ensure DB write completes before
      // response returns. Without this, the next request (fire-and-forget
      // write still in-flight) misses cache and recomputes 10s.
      await setCachedRaw(cacheKey, json, true);
    } else {
      logger.info('[analysis] cold compute skipped cache write-back (cache invalidated mid-compute)', { cacheKey });
    }

    // FIX M3: Resolve the in-flight Promise so concurrent requests get the
    // result. PERF (H-8-5): resolve with the SAME P3-HYG-1 raw marker the
    // cache-hit path uses — concurrent awaiters then serve the string with
    // zero-parse + zero per-awaiter re-serialization (the old object branch
    // in validate-and-resolve re-stringified the ~1MB object for EVERY
    // awaiting request).
    const rawHit: RawCacheHit = { __rawJson: json, stale: false };
    resolveComputation(rawHit);

    // PERF (H-8-5): serve the SAME string we just cached — no second
    // serialization. Bytes are identical to NextResponse.json(result).
    return new NextResponse(json, {
      headers: { ...CACHE_ANALYSIS, 'Content-Type': 'application/json' },
    });
  } catch (e: unknown) {
    // FIX (DEEP-AUDIT-ZEROS): reject the in-flight Promise so concurrent
    // requests awaiting it don't hang forever. Previously only resolve was
    // called (on success), so errors left the Promise pending indefinitely.
    rejectComputation?.(e);
    logger.error('Analysis error', { error: e instanceof Error ? e.message : String(e) });
    return errorResponse(e, "analysis");
  }
}
