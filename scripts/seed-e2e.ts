// ============================================================
//  scripts/seed-e2e.ts — data sandbox E2E untuk Identitas Resto
//  --------------------------------------------------------
//  OUTLET-FINGERPRINT-CORRECTION verification dataset (embedded
//  PostgreSQL lokal — bukan production). Menyemai 6 bulan ×
//  WEEK 4 × 7 outlet × 5 item dengan semantik yang DIEKSPERIMENKAN
//  fitur identitas:
//    - FOCUS outlet 1030.BDGSET (JAWA BARAT 1) + 6 peer (2 area sama)
//    - UNIT-SYNC: peer 1030.BDGMID mencatat 'Air Mineral' dalam 'dus'
//      (signature beda → unitExcluded)
//    - COVERAGE-SPLIT: bulan Mei fokus TANPA kolom W/S/T (NULL ≠ 0);
//      April tanpa trial; 2 peer TANPA data trial sama sekali
//      (trial-to-sales population)
//    - GRAIN-SYNC: item 'Gula Pasir' fokus punya baris +10/-10 dalam
//      SATU bulan (net 0 — ABS per bulan, bukan ABS per baris)
//    - POPLIT-SPLIT: semua peer punya explained (w+s+t>0) untuk
//      populasi saham; hanya 4 peer punya data trial untuk
//      populasi trial/sales
//  Jalankan: DATABASE_URL=... bun run scripts/seed-e2e.ts
// ============================================================
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

const MONTHS = [
  { key: '2026-02', label: 'Februari 2026' },
  { key: '2026-03', label: 'Maret 2026' },
  { key: '2026-04', label: 'April 2026' },
  { key: '2026-05', label: 'Mei 2026' },
  { key: '2026-06', label: 'Juni 2026' },
  { key: '2026-07', label: 'Juli 2026' },
];
const WEEK = 'WEEK 4';

const OUTLETS = [
  { code: '1030.BDGSET', name: 'BDGSET', area: 'JAWA BARAT 1' },
  { code: '1030.BDGMID', name: 'BDGMID', area: 'JAWA BARAT 1' },
  { code: '1030.BDGTOK', name: 'BDGTOK', area: 'JAWA BARAT 1' },
  { code: 'B.1001.MLGPAR', name: 'MLGPAR', area: 'JAWA TIMUR' },
  { code: 'B.1002.SBYUT', name: 'SBYUT', area: 'JAWA TIMUR' },
  { code: 'X.SMTMID', name: 'SMTMID', area: 'JAWA TENGAH' },
  { code: 'B.1003.SMGUT', name: 'SMGUT', area: 'JAWA TENGAH' },
];
const FOCUS = '1030.BDGSET';

// Peer TANPA data trial sama sekali (trialCovered false — populasi
// trial/sales tidak boleh menghitung mereka)
const NO_TRIAL_PEERS = new Set(['1030.BDGTOK', 'X.SMTMID']);

/** Satuan Air Mineral per outlet — BDGMID 'dus' (UNIT-SYNC). */
const airSatuan = (code: string) => (code === '1030.BDGMID' ? 'dus' : 'botol');

interface Rec {
  item: string;
  satuan: string;
  qtyBom: number; // konvensi schema: BOM negatif (ABS saat agregasi)
  qtyDev: number | null; // negatif = LOSS
  nominalNls?: number | null;
  nominalWaste?: number | null;
  nominalSusut?: number | null;
  nominalTrial?: number | null;
  qtyWaste?: number | null;
  qtySusut?: number | null;
  qtyTrial?: number | null;
  /** Akun penyesuaian — natural key (week,outlet,item,akun); baris
   *  ganda satu bulan WAJIB beda akun (GRAIN-SYNC demo). */
  akun?: string;
}

/** Pseudorandom deterministik supaya seed reproducible. */
function prand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function focusRecords(monthIdx: number): Rec[] {
  const mKey = MONTHS[monthIdx].key;
  // COVERAGE-SPLIT: Mei = semua kolom W/S/T kosong; April = trial kosong.
  const noWst = mKey === '2026-05';
  const noTrial = mKey === '2026-05' || mKey === '2026-04';
  const scale = 1 + monthIdx * 0.12; // deviasi fokus makin besar → tren

  const recs: Rec[] = [
    {
      item: 'Ayam Fillet', satuan: 'kg',
      qtyBom: -120, qtyDev: -(6 * scale).toFixed(2) as unknown as number,
      nominalWaste: noWst ? null : -180_000,
      qtyWaste: noWst ? null : -1.5,
    },
    {
      item: 'Air Mineral', satuan: 'botol',
      qtyBom: -240, qtyDev: -(15 * scale).toFixed(2) as unknown as number,
      nominalNls: -(1_200_000 * scale),
      nominalWaste: noWst ? null : -60_000,
    },
    {
      item: 'Susu UHT', satuan: 'liter',
      qtyBom: -90, qtyDev: -(2 * scale).toFixed(2) as unknown as number,
      nominalTrial: noTrial ? null : -320_000 * (monthIdx + 1) / 2,
      qtyTrial: noTrial ? null : -4,
      nominalWaste: noWst ? null : -40_000,
    },
    {
      item: 'Minyak Goreng', satuan: 'liter',
      qtyBom: -150, qtyDev: -(1.5 * scale).toFixed(2) as unknown as number,
      nominalSusut: noWst ? null : -140_000,
      qtySusut: noWst ? null : -2,
    },
    {
      item: 'Beras Pandan Wangi', satuan: 'kg',
      qtyBom: -200, qtyDev: -(4 * scale).toFixed(2) as unknown as number,
      nominalNls: -(500_000 * scale),
      nominalWaste: noWst ? null : -30_000,
    },
  ];

  // GRAIN-SYNC: dua baris dalam SATU bulan (+10 / -10) → |Σ| = 0
  // per bulan (bukan 20). Baris kedua lewat akun berbeda (natural
  // key week,outlet,item,akun mengizinkan).
  recs.push(
    { item: 'Gula Pasir', satuan: 'kg', qtyBom: -80, qtyDev: 10, nominalNls: 900_000, akun: 'COM DEVIASI - RESTO' },
    { item: 'Gula Pasir', satuan: 'kg', qtyBom: -80, qtyDev: -10, nominalNls: -900_000, akun: 'COM DEVIASI - LAIN' },
  );
  return recs;
}

function peerRecords(code: string, monthIdx: number): Rec[] {
  const r = prand(code.length * 1000 + monthIdx * 31 + code.charCodeAt(0));
  const mKey = MONTHS[monthIdx].key;
  const noWst = code === 'X.SMTMID' && mKey === '2026-05'; // 1 peer juga pernah kosong
  const hasTrial = !NO_TRIAL_PEERS.has(code);
  const scale = 0.3 + r() * 0.6; // deviasi peer bervariasi 0.3–0.9×
  const dev = (base: number) => -(Math.max(0.5, base * scale)).toFixed(2);

  return [
    {
      item: 'Ayam Fillet', satuan: 'kg',
      qtyBom: -100 - Math.round(r() * 40), qtyDev: dev(6) as unknown as number,
      nominalWaste: noWst ? null : -(40_000 + r() * 90_000),
    },
    {
      item: 'Air Mineral', satuan: airSatuan(code),
      qtyBom: -220 - Math.round(r() * 60), qtyDev: dev(9) as unknown as number,
      nominalWaste: noWst ? null : -(20_000 + r() * 60_000),
    },
    {
      item: 'Susu UHT', satuan: 'liter',
      qtyBom: -80 - Math.round(r() * 30), qtyDev: dev(2) as unknown as number,
      nominalTrial: hasTrial && !noWst ? -(30_000 + r() * 60_000) : null,
    },
    {
      item: 'Minyak Goreng', satuan: 'liter',
      qtyBom: -140 - Math.round(r() * 40), qtyDev: dev(1.5) as unknown as number,
      nominalSusut: noWst ? null : -(40_000 + r() * 80_000),
    },
    {
      item: 'Beras Pandan Wangi', satuan: 'kg',
      qtyBom: -180 - Math.round(r() * 50), qtyDev: dev(4) as unknown as number,
      nominalNls: -(100_000 + r() * 400_000),
      nominalWaste: noWst ? null : -(10_000 + r() * 40_000),
    },
  ];
}

async function main() {
  console.log('Seed E2E: reset…');
  await db.outletPeriodSales.deleteMany();
  await db.inventoryRecord.deleteMany();
  await db.week.deleteMany();
  await db.sourceFile.deleteMany();
  await db.item.deleteMany();
  await db.outlet.deleteMany();

  console.log('Seed E2E: outlet + item…');
  const outletMap = new Map<string, number>();
  for (const o of OUTLETS) {
    const row = await db.outlet.create({
      data: { code: o.code, name: o.name, outletCode: o.code.split('.')[1] ?? o.code, area: o.area },
    });
    outletMap.set(o.code, row.id);
  }
  const itemNames = ['Ayam Fillet', 'Air Mineral', 'Susu UHT', 'Minyak Goreng', 'Beras Pandan Wangi', 'Gula Pasir'];
  const itemMap = new Map<string, number>();
  for (const name of itemNames) {
    const row = await db.item.create({
      data: { name, satuan: name === 'Air Mineral' ? 'botol' : name === 'Susu UHT' || name === 'Minyak Goreng' ? 'liter' : 'kg' },
    });
    itemMap.set(name, row.id);
  }

  console.log('Seed E2E: bulan × week × record…');
  let recCount = 0;
  let salesCount = 0;
  for (const month of MONTHS) {
    const sf = await db.sourceFile.create({
      data: {
        fileName: `inv-${month.key}-e2e.xlsx`,
        filePath: `/tmp/e2e/${month.key}.xlsx`,
        monthLabel: month.label,
        monthKey: month.key,
        fileHash: `hash-e2e-${month.key}`,
      },
    });
    const wk = await db.week.create({
      data: {
        sourceFileId: sf.id,
        weekLabel: WEEK,
        weekKey: `${month.key}-W4`,
        monthKey: month.key,
        periodStart: 1,
        periodEnd: 25,
      },
    });

    for (const o of OUTLETS) {
      const recs = o.code === FOCUS
        ? focusRecords(MONTHS.indexOf(month))
        : peerRecords(o.code, MONTHS.indexOf(month));
      for (const rec of recs) {
        await db.inventoryRecord.create({
          data: {
            sourceFileId: sf.id,
            weekId: wk.id,
            outletId: outletMap.get(o.code)!,
            itemId: itemMap.get(rec.item)!,
            akunPenyesuaian: rec.akun ?? 'COM DEVIASI - RESTO',
            status: 'DEVIASI',
            satuan: rec.satuan,
            area: o.area,
            bulan: `${month.key}.E2E`,
            monthLabel: month.label,
            weekLabel: WEEK,
            qtyBom: rec.qtyBom,
            qtyDeviasi: rec.qtyDev,
            nominalDeviasi: rec.nominalNls != null ? -Math.abs(rec.nominalNls) : null,
            nominalLossSurplus: rec.nominalNls ?? null,
            nominalWaste: rec.nominalWaste ?? null,
            nominalSusut: rec.nominalSusut ?? null,
            nominalTrial: rec.nominalTrial ?? null,
            qtyWaste: rec.qtyWaste ?? null,
            qtySusut: rec.qtySusut ?? null,
            qtyTrial: rec.qtyTrial ?? null,
          },
        });
        recCount += 1;
      }

      // Sales MODE per outlet × bulan (fokus lebih besar)
      const base = o.code === FOCUS ? 120_000_000 : 50_000_000 + (o.code.charCodeAt(0) % 9) * 5_000_000;
      await db.outletPeriodSales.create({
        data: {
          outletId: outletMap.get(o.code)!,
          monthLabel: month.label,
          weekLabel: WEEK,
          salesMode: Math.round(base * (1 + MONTHS.indexOf(month) * 0.05)),
          sourceFileId: sf.id,
        },
      });
      salesCount += 1;
    }
  }

  console.log(`Seed E2E selesai: ${recCount} records, ${salesCount} sales, ${OUTLETS.length} outlet, ${MONTHS.length} bulan (WEEK 4).`);
  console.log(`Fokus: ${FOCUS}; peer tanpa trial: ${[...NO_TRIAL_PEERS].join(', ')}; satuan beda Air Mineral: 1030.BDGMID (dus).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
