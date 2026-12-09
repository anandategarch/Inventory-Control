// ============================================================
//  Route-specific schemas — misc routes: master-data mutation
//  (PIC), data management (GET/DELETE), ops/meta routes
//  (migrate-direction, status — status is also consumed by
//  /api/setup).
//  GODSPLIT-W1-A: moved verbatim from the monolithic
//  src/lib/validation.ts (483 LOC) — tiny singletons merged here
//  rather than one file per 2-line schema.
// ============================================================
import { z } from 'zod';
import { noControlChars, weekLabelSchema } from './shared';

// /api/data (GET — optional ?fileId=N, DELETE — ?month=&monthKey=&fileId=&all=&confirm=)
// DELETE supports cascade delete by month / fileId / all (with confirm).
// FIX (BUG-VALIDATION-PARITY-15, LOW): monthKey duluan z.string().max(10)
// bebas & fileId tanpa .positive() — "?monthKey=garbage"/"?fileId=-1" lolos
// validasi lalu sukses-palsu (0 terhapus), sementara /api/export-db dengan
// param sama menolak 400. Kini keduanya konsisten: monthKey regex YYYY-MM
// + fileId integer positif (paritas exportDbQuerySchema).
export const dataDeleteQuerySchema = z.object({
  month: z.string().max(50).optional(),       // legacy: monthLabel (resolved to monthKey server-side)
  monthKey: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(), // preferred: "YYYY-MM"
  fileId: z.coerce.number().int().positive().optional(),
  all: z.enum(['true', '1', 'yes']).optional(),
  confirm: z.enum(['true', '1', 'yes']).optional(),
});

// FIX (AUDIT8-ROLLBACK-1, Item 9): GET /api/data had NO Zod validation —
// `fileId` was parsed via raw `parseInt(fileIdParam)` + `isNaN` check only.
// Adding dataGetQuerySchema enforces the same shape as DELETE and protects
// against non-numeric / negative / overly-large fileIds reaching the DQIssue
// query (which uses fileId in a Prisma where clause — safe, but unprincipled).
export const dataGetQuerySchema = z.object({
  fileId: z.coerce.number().int().positive().optional(),
});

// /api/migrate-direction (POST — no body params needed, but add for completeness)
export const migrateDirectionQuerySchema = z.object({}).optional();

// /api/status (GET — no params; also used by /api/setup)
export const statusQuerySchema = z.object({}).optional();

// /api/outlet-sales (GET — ?month=&week=; VERSUS-REC)
// month + week are REQUIRED (the route is period-scoped — a missing
// period has no sales to serve), so the atoms are re-declared without
// the optional() the filter family uses. Shapes identical to the
// shared atoms: month "Juli 2026" any case, week "WEEK N".
export const outletSalesQuerySchema = z.object({
  month: z.string().regex(/^[A-Za-z]+\s+20\d{2}$/).refine(noControlChars),
  week: z.string().regex(/^WEEK\s+[0-9]+$/i).refine(noControlChars),
});

// /api/pic?outletCode= (GET/DELETE)
export const picQuerySchema = z.object({
  outletCode: z.string().min(1).max(50).optional(),
});

// /api/pic POST body: { outletCode, pic }
export const picPostBodySchema = z.object({
  outletCode: z.string().min(1).max(50),
  pic: z.string().min(1).max(100),
});

// /api/export-db (GET — database download per periode)
//   no params               → JSON daftar periode (bulan × week + record count)
//   ?monthKey=YYYY-MM       → .xlsx semua record bulan itu (semua week)
//   ?monthKey=YYYY-MM&week= → .xlsx record bulan+week (mis. Oktober 2026 WEEK 2)
//   ?fileId=N               → .xlsx semua record satu SourceFile
//   ?month=Oktober 2026     → legacy monthLabel (resolved case-insensitive,
//                             konvensi sama dengan DELETE /api/data)
// monthKey dikunci regex "YYYY-MM" (bukan max(10) bebas seperti dataDelete) —
// dipakai langsung di WHERE week.monthKey, jadi bentuknya harus pasti.
// week memakai weekLabelSchema yang sama dengan route analysis/export-report.
export const exportDbQuerySchema = z.object({
  monthKey: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  month: z.string().max(50).optional(),
  week: weekLabelSchema,
  fileId: z.coerce.number().int().positive().optional(),
});
