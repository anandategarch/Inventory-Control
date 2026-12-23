'use client';

import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { invalidateAllData } from '@/lib/query-invalidation';
// FIX (BUGHUNT-R10 / TEMUAN-C1): kunci query sendiri — lihat
// src/lib/settings-query-keys.ts (dua bentuk data /api/settings tak
// boleh berbagi satu entri cache).
import { SETTINGS_DIALOG_QUERY_KEY } from '@/lib/settings-query-keys';
import { Loader2, Save, RotateCcw, CheckCircle2, AlertCircle, Info, Database } from 'lucide-react';
import { useState, useMemo } from 'react';
import { useToast } from '@/hooks/use-toast';

interface SettingItem {
  key: string;
  label: string;
  description: string;
  category: 'TOLERANCE' | 'GROWTH' | 'PRIORITY' | 'BENCHMARK' | 'GENERAL';
  dataType: 'number' | 'percent' | 'boolean' | 'text';
  defaultValue: string;
  value: string;
  updatedAt: string | null;
}

interface SettingsData {
  success: boolean;
  settings: SettingItem[];
  byCategory: Record<string, SettingItem[]>;
  categories: string[];
  error?: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  TOLERANCE: 'Standar Toleransi',
  GROWTH: 'Deteksi Pertumbuhan',
  BENCHMARK: 'Benchmarking',
  PRIORITY: 'Bobot Priority Score',
  GENERAL: 'Umum',
};

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  TOLERANCE: 'Standar maksimal deviasi yang dianggap wajar. Melebihi ini akan ditandai sebagai WARNING/ABNORMAL.',
  GROWTH: 'Faktor untuk mendeteksi mismatch pertumbuhan (mis. deviasi naik 2x lebih cepat dari sales).',
  BENCHMARK: 'Perbandingan performa outlet terhadap rata-rata area/network/historical.',
  PRIORITY: 'Bobot untuk menghitung operational priority score (semakin tinggi bobot, semakin berpengaruh).',
  GENERAL: 'Pengaturan umum aplikasi.',
};

async function fetchSettings(): Promise<SettingsData> {
  const res = await fetch('/api/settings');
  // FIX (BUG-3-b B8): check res.ok before parsing — a 429/5xx (or an HTML
  // error page from a crash) used to hit res.json() and surface a cryptic
  // "Unexpected token '<'..." parse error instead of the real status.
  if (!res.ok) {
    throw new Error(`Gagal memuat pengaturan (HTTP ${res.status})`);
  }
  return res.json();
}

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data, isLoading } = useQuery({
    // FIX (BUGHUNT-R10 / TEMUAN-C1): kunci eksplisit dari modul bersama —
    // ['settings'] kini HANYA milik dialog ini; QuickSettings memakai
    // ['settings','map'] (bentuk { values, defaults }) sehingga dua bentuk
    // data tidak pernah lagi saling menimpa di satu entri cache.
    queryKey: SETTINGS_DIALOG_QUERY_KEY,
    queryFn: fetchSettings,
    enabled: open,
  });

  // Build initial edit values from server data (memoized — only re-init when settings data changes)
  const initialValues = useMemo(() => {
    if (!data?.settings) return {};
    const map: Record<string, string> = {};
    for (const s of data.settings) {
      map[s.key] = s.value;
    }
    return map;
  }, [data]);

  // Track if user has started editing (controls whether we use initial or edit values)
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [hasEdits, setHasEdits] = useState(false);
  // FIX (UIUX-B S9): dirty-close guard — state AlertDialog "buang perubahan?"
  const [discardOpen, setDiscardOpen] = useState(false);

  // BUG FIX #005: Reset unsaved edits when dialog closes
  // Using React-recommended pattern (adjust state during render, not in effect)
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setHasEdits(false);
      setEditValues({});
      // FIX (UIUX-B S9): bersihkan juga state discard-confirm (edge: dialog
      // ditutup dari luar saat AlertDialog masih terbuka).
      setDiscardOpen(false);
    }
  }

  // Get effective values: user edits if any, otherwise initial from server
  const effectiveValues = hasEdits ? editValues : initialValues;

  const dirty = useMemo(() => {
    if (!data?.settings || !hasEdits) return false;
    return data.settings.some((s) => editValues[s.key] !== s.value);
  }, [data, editValues, hasEdits]);

  const changedCount = useMemo(() => {
    if (!data?.settings || !hasEdits) return 0;
    return data.settings.filter((s) => editValues[s.key] !== s.value).length;
  }, [data, editValues, hasEdits]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      // Only send changed values
      const changed: Record<string, string> = {};
      if (data?.settings) {
        for (const s of data.settings) {
          if (effectiveValues[s.key] !== s.value) {
            changed[s.key] = effectiveValues[s.key];
          }
        }
      }
      if (Object.keys(changed).length === 0) {
        return { success: true, updated: 0 };
      }
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: changed, updatedBy: 'user' }),
      });
      return res.json();
    },
    onSuccess: (data) => {
      if (data.success) {
        toast({
          title: 'Pengaturan tersimpan',
          description: data.updated > 0 ? `${data.updated} pengaturan diperbarui` : 'Tidak ada perubahan',
        });
        setHasEdits(false);
        setEditValues({});
        queryClient.invalidateQueries({ queryKey: ['settings'] });
        // FIX (H-14/T3): full 18-key invalidation via shared helper — threshold
        // changes also affect pareto/heatmap/trend/flip/price-effect widgets,
        // which the old 5-key subset left stale in keep-alive tabs.
        invalidateAllData(queryClient);
      } else {
        toast({
          title: 'Gagal menyimpan',
          description: data.error || 'Error tidak diketahui',
          variant: 'destructive',
        });
      }
    },
    onError: (e: any) => {
      toast({
        title: 'Gagal menyimpan',
        description: (e instanceof Error ? e.message : 'Network error'),
        variant: 'destructive',
      });
    },
  });

  const resetMutation = useMutation({
    mutationFn: async (key?: string) => {
      const url = key ? `/api/settings?key=${key}` : '/api/settings';
      const res = await fetch(url, { method: 'DELETE' });
      return res.json();
    },
    onSuccess: (data, key) => {
      // FIX (BUG-3-b B8): the DELETE /api/settings response can carry
      // success:false (e.g. rate-limited / DB error) — the old handler
      // ALWAYS toasted "Reset ke default" + invalidated, so a failed reset
      // looked like a successful one. Mirror saveMutation's check.
      if (data.success) {
        toast({
          title: '↺ Reset ke default',
          description: key ? `Reset ${key}` : 'Semua pengaturan direset ke default',
        });
        queryClient.invalidateQueries({ queryKey: ['settings'] });
        // FIX (H-14/T3): same shared 19-key invalidation as save (reset changes
        // the same threshold-dependent data).
        invalidateAllData(queryClient);
      } else {
        toast({
          title: 'Reset gagal',
          description: data.error || 'Error tidak diketahui',
          variant: 'destructive',
        });
      }
    },
  });

  function handleChange(key: string, value: string) {
    setEditValues((prev) => {
      // On first edit, seed with current effectiveValues
      const base = hasEdits ? prev : { ...initialValues };
      return { ...base, [key]: value };
    });
    setHasEdits(true);
  }

  function handleSave() {
    saveMutation.mutate();
  }

  // FIX (UIUX-B S9): Tutup/X/Escape/overlay-click saat masih ada perubahan
  // belum disimpan tidak lagi membuang edit senyap — tampilkan AlertDialog
  // konfirmasi dulu. `dirty` + changedCount = komputasi yang sama persis
  // dengan indikator "N perubahan belum disimpan" di footer, jadi guard dan
  // indikator selalu konsisten. Saat save sedang berjalan, tutup langsung
  // diizinkan (onSuccess akan membersihkan state edit).
  function handleOpenChange(v: boolean) {
    if (!v && dirty && !saveMutation.isPending) {
      setDiscardOpen(true);
      return;
    }
    onOpenChange(v);
  }

  function handleResetAll() {
    // FIX (UIUX-B S10): confirm() native → AlertDialog styled (trigger pada
    // tombol "Reset Semua" di header) — logika mutasi + reset state edit
    // dipertahankan persis.
    resetMutation.mutate(undefined);
    setHasEdits(false);
    setEditValues({});
  }

  // Migration: Fix inverted direction values in DB (CALC-1 fix)
  const migrateMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/migrate-direction', { method: 'POST' });
      return res.json();
    },
    onSuccess: (data) => {
      if (data.success) {
        const updated = data.updated?.total ?? 0;
        toast({
          title: '✓ Migration selesai',
          description: updated > 0
            ? `${updated} record diperbaiki. LOSS: ${data.before.LOSS} → ${data.after.LOSS}, SURPLUS: ${data.before.SURPLUS} → ${data.after.SURPLUS}`
            : 'Data sudah benar: 0 record perlu diperbaiki.',
        });
        // Invalidate all queries that depend on direction
        // FIX (H-14/T3): flip-ranking/flip-drilldown/item-anomali-outlets are
        // direction-dependent and were missed by the old 5-key list.
        invalidateAllData(queryClient);
      } else {
        toast({
          title: '✗ Migration gagal',
          // P23 D5: 'Unknown error' fallback → Indonesian.
          description: data.error || 'Error tidak diketahui',
          variant: 'destructive',
        });
      }
    },
    onError: (e: any) => {
      toast({
        title: '✗ Migration gagal',
        description: (e instanceof Error ? e.message : 'Network error'),
        variant: 'destructive',
      });
    },
  });

  function handleMigrateDirection() {
    // FIX (UIUX-B S10): confirm() native → AlertDialog styled (trigger pada
    // tombol "Fix Direction Data" di footer) — aksi idempotent, Action
    // non-destructive (style default).
    migrateMutation.mutate();
  }

  function handleResetOne(key: string, defaultValue: string) {
    // Just reset the edit value locally to default
    setEditValues((prev) => {
      const base = hasEdits ? prev : { ...initialValues };
      return { ...base, [key]: defaultValue };
    });
    setHasEdits(true);
  }

  function formatValueDisplay(value: string, dataType: string): string {
    if (dataType === 'percent') {
      const n = Number(value);
      if (!isNaN(n)) {
        return `${(n * 100).toFixed(2)}%`;
      }
    }
    if (dataType === 'number') {
      const n = Number(value);
      if (!isNaN(n) && n >= 1000) {
        return n.toLocaleString('id-ID');
      }
    }
    return value;
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* FIX (BUG-SCROLL-2): grid gap-4 TANPA overflow membuat konten
          lolos dari batas max-h-[85dvh] (grid row tidak menghormati max-h
          container) — footer "Simpan Perubahan" terpotong di luar viewport
          pada layar pendek. Kunci: flex kolom + overflow-hidden + ScrollArea
          flex-1 min-h-0 (bukan h-[50dvh] fixed), header/footer shrink-0. */}
      <DialogContent className="sm:max-w-[700px] max-h-[85dvh] flex flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center justify-between">
            <span className="flex items-center gap-2">
              <span>Pengaturan Standar</span>
            </span>
            {/* FIX (UIUX-B S10): konfirmasi reset SEMUA via AlertDialog styled
                (pola "Reset Semua Data" DataManagementDialog) — menggantikan
                confirm() native pada handleResetAll. */}
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs"
                  disabled={resetMutation.isPending}
                >
                  <RotateCcw className="h-3 w-3 mr-1" />
                  Reset Semua
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Reset SEMUA pengaturan?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Semua pengaturan (threshold toleransi, faktor growth, bobot priority, benchmark, dll.) akan dikembalikan ke nilai default. Kustomisasi yang sudah tersimpan akan hilang.
                    <br />
                    <br />
                    <strong className="text-red-600">Tindakan ini tidak dapat dibatalkan.</strong>
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Batal</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleResetAll}
                    className="bg-red-600 hover:bg-red-700 text-white"
                  >
                    {resetMutation.isPending ? (
                      <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Mereset...</>
                    ) : (
                      'Ya, Reset ke Default'
                    )}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </DialogTitle>
          <DialogDescription>
            Atur standar & threshold untuk analisis inventory. Perubahan langsung berlaku di dashboard berikutnya (klik Refresh atau ganti periode).
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            <span className="ml-2 text-sm text-muted-foreground">Memuat pengaturan...</span>
          </div>
        ) : data?.success ? (
          <>
            <div className="rounded-md border border-blue-200 bg-blue-50 dark:bg-blue-950/20 dark:border-blue-900 p-2.5 flex items-start gap-2 shrink-0">
              <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
              <div className="text-xs text-blue-700 dark:text-blue-300">
                <strong>Tip:</strong> Untuk persen, masukkan nilai 0-1 (mis. 10% = 0.10). Untuk Rupiah, masukkan angka penuh (mis. 1,000,000).
              </div>
            </div>

            <ScrollArea className="flex-1 min-h-0 pr-3">
              <div className="space-y-5">
                {data.categories.map((cat) => {
                  const items = data.byCategory[cat] || [];
                  return (
                    <div key={cat} className="space-y-2">
                      <div>
                        <h3 className="text-sm font-semibold flex items-center gap-2">
                          {CATEGORY_LABELS[cat] || cat}
                          <Badge variant="outline" className="text-[11px]">{items.length}</Badge>
                        </h3>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {CATEGORY_DESCRIPTIONS[cat] || ''}
                        </p>
                      </div>
                      <div className="space-y-2">
                        {/* Data-driven rendering: every entry in SETTING_DEFINITIONS
                            (settings.ts) is auto-rendered here as an Input row.
                            To add a new setting, append to SETTING_DEFINITIONS —
                            no markup changes needed here.
                            (FIX-SETTINGS: BOM_DISPROPORTIONATE_FACTOR was added
                            this way — appears under GROWTH category right after
                            BOM_DEVIATION_FACTOR.) */}
                        {items.map((s) => {
                          const currentVal = effectiveValues[s.key] ?? s.value;
                          const isChanged = currentVal !== s.value;
                          const isDefault = currentVal === s.defaultValue;
                          return (
                            <div
                              key={s.key}
                              className={`rounded-md border p-2.5 ${isChanged ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800' : 'border-border'}`}
                            >
                              <div className="flex items-start justify-between gap-2 mb-1">
                                <div className="flex-1 min-w-0">
                                  <Label htmlFor={s.key} className="text-xs font-medium">
                                    {s.label}
                                  </Label>
                                  <p className="text-[11px] text-muted-foreground mt-0.5">
                                    {s.description}
                                  </p>
                                </div>
                                <Badge variant="outline" className="text-[11px] shrink-0">
                                  {s.dataType === 'percent' ? '%' : s.dataType}
                                </Badge>
                              </div>
                              <div className="flex items-center gap-2 mt-2">
                                <Input
                                  id={s.key}
                                  type="text"
                                  inputMode={s.dataType === 'number' || s.dataType === 'percent' ? 'decimal' : 'text'}
                                  value={currentVal}
                                  onChange={(e) => handleChange(s.key, e.target.value)}
                                  className="h-8 text-xs flex-1"
                                  placeholder={s.defaultValue}
                                />
                                <div className="text-[11px] text-muted-foreground shrink-0 min-w-[80px] text-right">
                                  {isChanged ? (
                                    <span className="text-amber-700 dark:text-amber-400">
                                      sebelumnya: {formatValueDisplay(s.value, s.dataType)}
                                    </span>
                                  ) : isDefault ? (
                                    <span className="text-muted-foreground/60">default</span>
                                  ) : (
                                    <span className="text-emerald-700 dark:text-emerald-400">kustom</span>
                                  )}
                                </div>
                                {!isDefault && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 px-2 text-xs shrink-0"
                                    onClick={() => handleResetOne(s.key, s.defaultValue)}
                                    title="Reset ke default"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>

            <DialogFooter className="border-t pt-3 shrink-0">
              <div className="flex items-center justify-between w-full flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  {/* FIX (UIUX-B S10): konfirmasi migrate direction via AlertDialog
                      styled — menggantikan confirm() native; aksi idempotent →
                      Action style default (non-destructive). */}
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-xs border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-900 dark:text-amber-400"
                        disabled={migrateMutation.isPending}
                        title="Fix data direction yang terbalik (LOSS/SURPLUS) berdasarkan tanda nominalLossSurplus. Aman dijalankan berkali-kali."
                      >
                        {migrateMutation.isPending ? (
                          <><Loader2 className="h-3 w-3 mr-1 animate-spin" /> Migrasi...</>
                        ) : (
                          <><Database className="h-3 w-3 mr-1" /> Fix Direction Data</>
                        )}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Fix data direction yang terbalik?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Ini akan mengoreksi field direction (LOSS/SURPLUS) berdasarkan tanda nominalLossSurplus. Aman dijalankan berkali-kali (idempotent).
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Batal</AlertDialogCancel>
                        <AlertDialogAction onClick={handleMigrateDirection}>
                          {migrateMutation.isPending ? (
                            <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Menjalankan...</>
                          ) : (
                            'Ya, Jalankan'
                          )}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  {dirty ? (
                    <span className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3" />
                      {changedCount} perubahan belum disimpan
                    </span>
                  ) : (
                    <span className="text-xs flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      Semua perubahan tersimpan
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => handleOpenChange(false)}>
                    Tutup
                  </Button>
                  <Button onClick={handleSave} disabled={!dirty || saveMutation.isPending}>
                    {saveMutation.isPending ? (
                      <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Menyimpan...</>
                    ) : (
                      <><Save className="h-3.5 w-3.5 mr-1" /> Simpan Perubahan</>
                    )}
                  </Button>
                </div>
              </div>
            </DialogFooter>
          </>
        ) : (
          <div className="py-8 text-center text-sm text-red-600">
            Gagal memuat pengaturan: {data?.error || 'Error tidak diketahui'}
          </div>
        )}
      </DialogContent>

      {/* FIX (UIUX-B S9): AlertDialog konfirmasi buang perubahan — state-driven,
          di LUAR DialogContent (AlertDialog punya portal sendiri). "Tutup tanpa
          Menyimpan" menutup dialog; reset-on-close di atas membersihkan
          editValues/hasEdits. N = changedCount (komputasi indikator footer). */}
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ada perubahan belum disimpan</AlertDialogTitle>
            <AlertDialogDescription>
              {changedCount} perubahan pengaturan akan dibuang jika Anda menutup dialog ini.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Kembali</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={() => {
                setDiscardOpen(false);
                onOpenChange(false);
              }}
            >
              Tutup tanpa Menyimpan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
