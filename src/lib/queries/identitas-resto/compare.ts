// ============================================================
//  Identitas Resto — Bandingkan Item (item khusus) orchestrator
//  --------------------------------------------------------
//  queryIdentitasItemCompare: N item TERPILIH USER × M outlet
//  terpilih dalam SATU pipeline:
//
//    resolve item (nama→id) + Q1 windowMonths ──► [B2 itemPeriods
//    (outlet×item×bulan, DIFILTER itemIds terpilih) ∥ Q4 network-
//    ItemAggs (itemId IN item terpilih)] ──► computeCompareResult
//    (PURE — per sel: mesin classifyItemHabit bagian B + logika
//    benchmark bagian D, DIPAKAI ULANG, bukan disalin).
//
//  KENAPA MODE INI ADA: tab identitas mode resto hanya menampilkan
//  item PRIORITAS (top-deviasi hasil seleksi otomatis — HABITS_
//  TABLE_LIMIT / BENCHMARK_TOP_ITEMS). Mode Bandingkan Item
//  membalik kendali: USER memasukkan item khusus APA PUN (mis.
//  bahan yang dicurigai SOP-nya berbeda antar area) → dibandingkan
//  lintas resto/area yang dipilih — "semacam compare per area atau
//  per resto yang aku pilih".
//
//  Invariant keluarga identitas yang dipertahankan VERBATIM:
//    · GRAIN-SYNC — Σ qtyDeviasi bertanda per (outlet×item×bulan)
//      → ABS per bulan → Σ bulan (B2 idem batch; peers Q4 sama).
//    · UNIT-SYNC — pembanding sah hanya bila satuanSig identik
//      dengan outlet fokus sel itu (beda satuan → unitExcluded,
//      tidak digabung diam-diam).
//    · FOCUS-EXCLUDE — outlet sel tidak pernah masuk populasi
//      median pembandingnya sendiri.
//    · COVERAGE-SPLIT — periode tanpa data ≠ deviasi nol; outlet
//      tanpa baris item → habit null + benchmark null (sel tetap
//      tampil — kekosongan adalah informasi, bukan baris hilang).
//    · Median bukan mean (medianOf waste-top-items — reuse).
//    · Tidak ada N+1: Q4 SATU query untuk SEMUA item terpilih;
//      jumlah round-trip KONSTAN terhadap jumlah item/outlet.
//
//  Perhitungan per outlet TETAP TERPISAH (idem spec multi-outlet
//  catatan B): benchmark median AREA mengikuti area outlet sel
//  itu — outlet JKT dibandingkan populasi area JKT meski user
//  memilih lintas-area.
//
//  ⚠️ BUNDLE-SAFE (aturan PRICE-1): komponen klien WAJIB
//  `import type` dari './shared' langsung — value-import file ini
//  menyeret rantai server (query → db → Prisma) ke graph klien.
// ============================================================

import type { SqlFilterOpts } from '../shared';
import {
  BENCHMARK_MIN_COMPARABLE,
  IDENTITAS_WINDOW_MONTHS,
  ITEM_COMPARE_MAX_ITEMS,
  type CompareBenchmarkCell,
  type CompareCell,
  type CompareItemBlock,
  type CompareVsNetwork,
  type IdentitasItemCompareResult,
  type IdentitasWindowMeta,
  type ItemPeriodAgg,
  type NetworkItemAgg,
} from './shared';
import { classifyItemHabit, mergeSatuanSigs, roundTo } from './compute';
import { medianOf } from '../waste/waste-top-items/fingerprint';
import {
  queryItemsByName,
  queryNetworkItemAggs,
  queryOutletIdentities,
  queryOutletItemPeriodsBatch,
  queryWindowMonths,
  type WindowMonthRow,
} from './query';

// ------------------------------------------------------------
// Params
// ------------------------------------------------------------

export interface IdentitasItemCompareParams {
  monthLabel: string;
  weekLabel: string;
  currentMonthKey: string;
  /** Nama item terpilih (duplikat/trim dibersihkan di sini; urutan
   *  APA PUN → keluaran urut abjad nama — deterministik cache key).
   *  Nama (bukan id) karena klien memilih via autocomplete nama —
   *  idem kontrak /api/item-trend. */
  itemNames: string[];
  /** Kode outlet terpilih (1..IDENTITAS_BATCH_MAX_OUTLETS). */
  outletCodes: string[];
  filters: SqlFilterOpts;
  /** Item hasil guard route (LOOKUP-REUSE — route sudah resolve
   *  nama→id SEBELUM cache; lewatkan query ulang). Opsional. */
  resolvedItems?: Array<{ itemId: number; name: string }>;
  /** Identitas outlet hasil guard route (idem batch). Opsional. */
  outletIdentities?: Array<{
    code: string; name: string | null; area: string | null; outletId: number;
  }>;
}

// ------------------------------------------------------------
// PURE compute — per sel (item × outlet)
// ------------------------------------------------------------

/** Agregat jendela outlet untuk SATU item (idiom ownByItem
 *  buildBenchmark — Σ bertanda per bulan dulu, ABS per bulan, Σ). */
interface OwnItemAgg {
  absQtyDev: number;
  qtyBom: number;
  periods: number;
  satuanSig: string;
  satuan: string | null;
}

function aggregateOwnItem(rows: ItemPeriodAgg[]): OwnItemAgg {
  // rows sudah difilter outlet × item — grain per bulan.
  let absQtyDev = 0;
  let qtyBom = 0;
  let periods = 0;
  let satuanSig = '';
  let satuan: string | null = null;
  for (const r of rows) {
    if (r.rowCount <= 0) continue;
    absQtyDev += Math.abs(r.qtyDev);
    qtyBom += r.qtyBom;
    periods += 1;
    satuanSig = mergeSatuanSigs([satuanSig, r.satuanSig]);
    satuan = satuan ?? r.satuan;
  }
  return { absQtyDev, qtyBom, periods, satuanSig, satuan };
}

/**
 * Benchmark satu sel — logika MEDIAN/PERSENTIL/UNIT-SYNC verbatim
 * buildBenchmark bagian D, dibentuk ulang untuk dua perbedaan
 * mode compare:
 *  1. populasi area = area OUTLET SEL ITU (perhitungan terpisah
 *     per outlet — spec B; bukan area mayoritas);
 *  2. own data hilang → null (bukan row skip — sel tetap tampil).
 */
function buildCompareBenchmarkCell(
  own: OwnItemAgg | null,
  networkRows: NetworkItemAgg[],
  outletCode: string,
  outletArea: string | null,
): CompareBenchmarkCell | null {
  // FOCUS-EXCLUDE — outlet sel tidak pernah pembanding dirinya.
  const peers = networkRows.filter((r) => r.outletCode !== outletCode && r.periods > 0);
  if (!own || own.periods === 0 || peers.length === 0) return null;

  const outletAvgPerPeriod = roundTo(own.absQtyDev / own.periods, 3) ?? 0;
  const outletDevBom = own.qtyBom > 0 ? roundTo(own.absQtyDev / own.qtyBom, 4) : null;
  const avgOf = (r: NetworkItemAgg) => r.absQtyDev / r.periods;
  const devBomOf = (r: NetworkItemAgg) => (r.qtyBom > 0 ? r.absQtyDev / r.qtyBom : null);

  // UNIT-SYNC — pembanding sah hanya satuanSig identik dengan
  // signature outlet sel ('' ≡ '').
  const unitMatched = peers.filter((r) => r.satuanSig === own.satuanSig);
  const unitExcluded = peers.length - unitMatched.length;

  const areaRows = unitMatched.filter((r) => (r.outletArea ?? null) === outletArea);
  const areaAvgs = areaRows.map(avgOf).filter((v) => Number.isFinite(v));
  const netAvgDevBoms = unitMatched.map(devBomOf).filter((v): v is number => v != null);
  const areaAvgDevBoms = areaRows.map(devBomOf).filter((v): v is number => v != null);

  const othersBelow = unitMatched.filter((r) => avgOf(r) < outletAvgPerPeriod).length;

  return {
    outletAvgPerPeriod,
    outletPeriods: own.periods,
    outletDevBom,
    areaMedianPerPeriod: areaAvgs.length > 0 ? roundTo(medianOf(areaAvgs) ?? null, 3) : null,
    areaMedianDevBom: areaAvgDevBoms.length > 0 ? roundTo(medianOf(areaAvgDevBoms) ?? null, 4) : null,
    areaComparable: areaRows.length,
    networkMedianPerPeriod: unitMatched.length > 0 ? roundTo(medianOf(unitMatched.map(avgOf)) ?? null, 3) : null,
    networkMedianDevBom: netAvgDevBoms.length > 0 ? roundTo(medianOf(netAvgDevBoms) ?? null, 4) : null,
    networkComparable: unitMatched.length,
    percentilePct: unitMatched.length > 0 ? roundTo((othersBelow / unitMatched.length) * 100, 1) : null,
    unitExcluded,
    weak: unitMatched.length < BENCHMARK_MIN_COMPARABLE,
  };
}

/** Derivasi pembacaan cepat: outletAvg vs networkMedian. */
function compareVsNetwork(b: CompareBenchmarkCell | null): CompareVsNetwork {
  if (!b || b.outletAvgPerPeriod == null || b.networkMedianPerPeriod == null) {
    return 'TIDAK_TERBANDING';
  }
  if (b.outletAvgPerPeriod > b.networkMedianPerPeriod) return 'DI_ATAS';
  if (b.outletAvgPerPeriod < b.networkMedianPerPeriod) return 'DI_BAWAH';
  return 'SESUAI';
}

export interface ComputeCompareInput {
  windowMonths: WindowMonthRow[];
  outletIdentities: Array<{ code: string; name: string | null; area: string | null }>;
  resolvedItems: Array<{ itemId: number; name: string }>;
  /** Baris B2 (outlet × item × bulan) terfilter item terpilih. */
  itemPeriods: Array<ItemPeriodAgg & { outletCode: string }>;
  /** Baris Q4 — populasi pembanding scope filter untuk item terpilih. */
  networkItems: NetworkItemAgg[];
  monthLabel: string;
  weekLabel: string;
}

/**
 * Bangun IdentitasItemCompareResult — PURE (tanpa DB; unit-testable).
 * Seluruh pasangan (item terpilih × outlet terpilih) tampil — sel
 * tanpa data outlet → habit/benchmark null (data terbatas), BUKAN
 * baris yang hilang diam-diam.
 */
export function computeCompareResult(input: ComputeCompareInput): IdentitasItemCompareResult {
  const { windowMonths, outletIdentities, resolvedItems, itemPeriods, networkItems } = input;

  // Index baris B2: (outletCode, itemId) → rows.
  const rowsByOutletItem = new Map<string, ItemPeriodAgg[]>();
  for (const r of itemPeriods) {
    const key = `${r.outletCode}\x1f${r.itemId}`;
    const list = rowsByOutletItem.get(key);
    if (list) list.push(r);
    else rowsByOutletItem.set(key, [r]);
  }

  // Index populasi Q4: itemId → rows.
  const netByItem = new Map<number, NetworkItemAgg[]>();
  for (const r of networkItems) {
    const list = netByItem.get(r.itemId);
    if (list) list.push(r);
    else netByItem.set(r.itemId, [r]);
  }

  const outlets = [...outletIdentities].sort((a, b) => a.code.localeCompare(b.code));
  const items = [...resolvedItems].sort((a, b) => a.name.localeCompare(b.name));
  const limitations: string[] = [];

  const blocks: CompareItemBlock[] = items.map(({ itemId, name: itemName }) => {
    const networkRows = netByItem.get(itemId) ?? [];

    const cells: CompareCell[] = outlets.map((o) => {
      const rows = (rowsByOutletItem.get(`${o.code}\x1f${itemId}`) ?? []);
      const own = aggregateOwnItem(rows);

      // Kebiasaan outlet untuk item ini — mesin bagian B dipakai
      // ulang PERSIS (classifyItemHabit). Baris ADA-tapi-nol-deviasi
      // juga sah diklasifikasi (item bersih — terjadi saat user
      // memilih item tanpa deviasi di outlet itu; sel tampil jujur
      // dengan frequency 0, bukan baris hilang). Outlet tanpa baris
      // sama sekali → null (data terbatas).
      const hasAnyData = rows.some((r) => r.rowCount > 0);
      const habit = hasAnyData
        ? classifyItemHabit(itemName, itemId, own.satuan, rows)
        : null;

      const wasteQty = roundTo(rows.reduce((s, r) => s + r.wasteQty, 0), 3) ?? 0;
      const susutQty = roundTo(rows.reduce((s, r) => s + r.susutQty, 0), 3) ?? 0;
      const trialQty = roundTo(rows.reduce((s, r) => s + r.trialQty, 0), 3) ?? 0;

      const benchmark = buildCompareBenchmarkCell(own.periods > 0 ? own : null, networkRows, o.code, o.area);

      return {
        outletCode: o.code,
        outletName: o.name,
        outletArea: o.area,
        habit,
        wasteQty,
        susutQty,
        trialQty,
        benchmark,
        vsNetwork: compareVsNetwork(benchmark),
        rank: null,
      };
    });

    // Rank dalam blok item: |deviasi| terbesar = 1 (outlet tanpa
    // data item → rank null, tetap di urutan belakang).
    const ranked = [...cells].sort((a, b) => {
      const av = a.habit?.totalDeviation ?? -1;
      const bv = b.habit?.totalDeviation ?? -1;
      return bv - av || a.outletCode.localeCompare(b.outletCode);
    });
    let rank = 0;
    for (const c of ranked) {
      if (c.habit && c.habit.totalDeviation > 0) {
        rank += 1;
        c.rank = rank;
      }
    }

    // UNIT-SYNC blok-level: peers unik yang signature satuanannya
    // tidak cocok dengan signature outlet terpilih MANA PUN (tidak
    // pernah jadi pembanding sah untuk sel manapun; outlet terpilih
    // sendiri tidak dihitung sebagai peer — FOCUS-EXCLUDE).
    const ownSigs = new Set<string>();
    for (const r of itemPeriods) {
      if (r.itemId !== itemId || r.rowCount <= 0) continue;
      ownSigs.add(r.satuanSig);
    }
    const peerSigByCode = new Map<string, string>();
    for (const r of networkRows) peerSigByCode.set(r.outletCode, r.satuanSig);
    const selectedCodes = new Set(outlets.map((o) => o.code));
    let unitExcludedTotal = 0;
    for (const [code, sig] of peerSigByCode) {
      if (selectedCodes.has(code)) continue;
      if (!ownSigs.has(sig)) unitExcludedTotal += 1;
    }

    // Catatan LEMAH blok: seluruh sel ber-benchmark LEMAH.
    const benchCells = cells
      .map((c) => c.benchmark)
      .filter((b): b is CompareBenchmarkCell => b != null);
    const weakNote = benchCells.length > 0 && benchCells.every((b) => b.weak)
      ? `Kesimpulan benchmark LEMAH untuk "${itemName}": resto pembanding (satuan sama) < ${BENCHMARK_MIN_COMPARABLE} pada seluruh outlet terpilih.`
      : null;

    return {
      itemId,
      item: itemName,
      satuan: cells.find((c) => c.habit)?.habit?.satuan ?? null,
      cells: ranked,
      unitExcludedTotal,
      weakNote,
    };
  });

  // ------------------------------------------------------------
  // Limitations (epistemic — bukan penilaian SOP)
  // ------------------------------------------------------------
  if (windowMonths.length === 0) {
    limitations.push('Tidak ada bulan same-week dalam jendela — data belum mencakup minggu ini.');
  }

  const outletsTanpaData = outlets.filter(
    (o) => !itemPeriods.some((r) => r.outletCode === o.code && r.rowCount > 0),
  );
  if (outletsTanpaData.length > 0) {
    limitations.push(
      `${outletsTanpaData.length} dari ${outlets.length} outlet terpilih tidak punya data item terpilih pada jendela ini — selnya menampilkan data terbatas (bukan deviasi nol).`,
    );
  }

  const itemsTanpaData = blocks.filter(
    (b) => !b.cells.some((c) => c.habit != null || c.benchmark != null),
  );
  if (itemsTanpaData.length > 0) {
    limitations.push(
      `Item tanpa data pada seluruh outlet terpilih: ${itemsTanpaData.map((b) => `"${b.item}"`).join(', ')} — periksa ejaan nama item (harus sama persis dengan nama di data).`,
    );
  }

  // Satuan berbeda ANTAR outlet terpilih pada item yang sama —
  // angka lintas baris tidak sebanding (jangan digabung paksa).
  for (const b of blocks) {
    const sigs = new Set<string>();
    for (const r of itemPeriods) {
      if (r.itemId !== b.itemId || r.rowCount <= 0) continue;
      sigs.add(r.satuanSig);
    }
    if (sigs.size > 1) {
      limitations.push(
        `Outlet terpilih mencatat "${b.item}" dengan satuan berbeda (${[...sigs].map((s) => (s === '' ? 'tanpa satuan' : s)).join(' vs ')}) — perbandingan antar-baris item ini hanya valid dalam satuan yang sama.`,
      );
    }
  }

  const window: IdentitasWindowMeta = {
    monthLabel: input.monthLabel,
    weekLabel: input.weekLabel,
    months: [...windowMonths].sort((a, b) => (a.monthKey < b.monthKey ? -1 : 1)).map((m) => m.monthLabel),
    monthsWithData: windowMonths.filter((m) => itemPeriods.some((r) => r.monthKey === m.monthKey && r.rowCount > 0)).length,
    windowMonths: IDENTITAS_WINDOW_MONTHS,
  };

  return {
    window,
    items: blocks,
    outlets: outlets.map((o) => ({ code: o.code, name: o.name, area: o.area })),
    meta: {
      generatedAt: new Date().toISOString(),
      limitations,
    },
  };
}

// ------------------------------------------------------------
// Orchestrator (DB)
// ------------------------------------------------------------

/**
 * Bandingkan item terpilih lintas outlet terpilih. SEMUA nama item
 * + kode outlet wajib valid (route memvalidasi SEBELUM cache —
 * idem guard batch: satu nama tak dikenal = seluruh permintaan
 * ditolak, bukan hasil ter-cache setengah kosong).
 */
export async function queryIdentitasItemCompare(
  params: IdentitasItemCompareParams,
): Promise<IdentitasItemCompareResult> {
  const { monthLabel, weekLabel, currentMonthKey, filters, resolvedItems, outletIdentities } = params;

  // Dedup + urut (deterministik: cache key + urutan payload).
  const itemNames = [...new Set(params.itemNames.map((s) => s.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  if (itemNames.length === 0) {
    throw new Error('Bandingkan item memerlukan minimal satu nama item');
  }
  if (itemNames.length > ITEM_COMPARE_MAX_ITEMS) {
    throw new Error(`Maksimal ${ITEM_COMPARE_MAX_ITEMS} item per permintaan bandingkan`);
  }
  const codes = [...new Set(params.outletCodes.map((c) => c.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  if (codes.length === 0) {
    throw new Error('Bandingkan item memerlukan minimal satu kode outlet');
  }

  // Guard jaring pengaman internal (idem batch).
  const items = resolvedItems ?? (await queryItemsByName(itemNames));
  const itemByName = new Map(items.map((i) => [i.name, i]));
  const missingItems = itemNames.filter((n) => !itemByName.has(n));
  if (missingItems.length > 0) {
    throw new Error(`Item tidak ditemukan: ${missingItems.join(', ')}`);
  }

  const identities = outletIdentities ?? (await queryOutletIdentities(codes));
  const identityByCode = new Map(identities.map((i) => [i.code, i]));
  const missingOutlets = codes.filter((c) => !identityByCode.has(c));
  if (missingOutlets.length > 0) {
    throw new Error(`Outlet tidak ditemukan: ${missingOutlets.join(', ')}`);
  }

  const itemIds = items.map((i) => i.itemId).filter((id) => id > 0);

  // Q1 — jendela same-week SATU KALI (idem batch).
  const windowMonths = await queryWindowMonths(currentMonthKey, weekLabel);
  const monthKeys = windowMonths.map((m) => m.monthKey);

  // B2 (∩ item terpilih) ∥ Q4 (item terpilih) — DUA query paralel,
  // jumlah round-trip KONSTAN terhadap jumlah item/outlet.
  const [itemPeriods, networkItems] = await Promise.all([
    queryOutletItemPeriodsBatch(codes, weekLabel, monthKeys, itemIds),
    queryNetworkItemAggs(filters, weekLabel, monthKeys, itemIds),
  ]);

  return computeCompareResult({
    windowMonths,
    outletIdentities: identities,
    resolvedItems: items,
    itemPeriods,
    networkItems,
    monthLabel,
    weekLabel,
  });
}
