import React, { useState, useRef, useMemo } from 'react';
import Papa from 'papaparse';
import { PimpinanAsal, Voter } from '../../types';
import { dbService, formatPimpinanUserIdPrefix } from '../../lib/dbService';
import {
  X,
  Upload,
  Download,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Info,
  Trash2,
} from 'lucide-react';

interface CsvVoterUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingVoters: Voter[];
  pimpinanList: PimpinanAsal[];
  onUploadSuccess: (insertedCount: number, skippedCount: number) => Promise<void>;
}

interface ParsedCsvVoterRow {
  rowNumber: number;
  user_id: string;
  name: string;
  position: string;
  pimpinanRaw: string;
  matchedPimpinan?: PimpinanAsal;
  passwordPlain: string;
  isDefaultPassword: boolean;
  status: 'valid' | 'duplicate_existing' | 'duplicate_csv' | 'invalid';
  statusMessage: string;
}

const TEMPLATE_HEADERS = [
  'User ID',
  'Nama Lengkap Pemilih',
  'Jabatan/Status Peserta',
  'Asal Pimpinan',
  'Password Akun Pemilih',
];

function normalizeHeaderKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getRowValue(row: Record<string, string>, candidateKeys: string[]): string {
  const normalizedMap = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    normalizedMap.set(normalizeHeaderKey(k), typeof v === 'string' ? v : String(v ?? ''));
  }
  for (const alias of candidateKeys) {
    const val = normalizedMap.get(normalizeHeaderKey(alias));
    if (val !== undefined) {
      return val.trim();
    }
  }
  return '';
}

export const CsvVoterUploadModal: React.FC<CsvVoterUploadModalProps> = ({
  isOpen,
  onClose,
  existingVoters,
  pimpinanList,
  onUploadSuccess,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [parseError, setParseError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [fallbackPimpinanId, setFallbackPimpinanId] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const existingUserIdSet = useMemo(
    () => new Set(existingVoters.map((v) => v.user_id.trim().toUpperCase())),
    [existingVoters]
  );

  const resolvePimpinan = (rawValue: string): PimpinanAsal | undefined => {
    const clean = rawValue.trim();
    if (!clean) {
      return fallbackPimpinanId
        ? pimpinanList.find((p) => p.id === fallbackPimpinanId)
        : undefined;
    }

    const lower = clean.toLowerCase();
    const prefixNorm = formatPimpinanUserIdPrefix(clean);

    const matched =
      pimpinanList.find((p) => p.id === clean) ||
      pimpinanList.find((p) => p.code.trim().toLowerCase() === lower) ||
      pimpinanList.find((p) => formatPimpinanUserIdPrefix(p.code) === prefixNorm) ||
      pimpinanList.find((p) => p.name.trim().toLowerCase() === lower) ||
      pimpinanList.find((p) => `${p.name} (${p.code})`.trim().toLowerCase() === lower);

    if (matched) return matched;

    return fallbackPimpinanId
      ? pimpinanList.find((p) => p.id === fallbackPimpinanId)
      : undefined;
  };

  const parsedRows: ParsedCsvVoterRow[] = useMemo(() => {
    const seenInCsv = new Set<string>();

    return rawRows.map((row, index) => {
      const rowNumber = index + 2; // +1 header, +1 1-indexed
      const userId = getRowValue(row, [
        'User ID',
        'user_id',
        'UserID',
        'NISN',
        'ID Pemilih',
        'Nomor Peserta',
      ]).toUpperCase();
      const name = getRowValue(row, [
        'Nama Lengkap Pemilih',
        'Nama Lengkap',
        'Nama',
        'name',
        'Nama Pemilih',
      ]);
      const positionRaw = getRowValue(row, [
        'Jabatan/Status Peserta',
        'Jabatan / Status Peserta',
        'Jabatan',
        'Status Peserta',
        'position',
      ]);
      const pimpinanRaw = getRowValue(row, [
        'Asal Pimpinan',
        'Pimpinan',
        'pimpinan_name',
        'pimpinan_id',
        'Kode Pimpinan',
      ]);
      const passwordRaw = getRowValue(row, [
        'Password Akun Pemilih',
        'Password',
        'password_plain',
        'Sandi',
        'PIN',
      ]);

      const matchedPimpinan = resolvePimpinan(pimpinanRaw);
      const isDefaultPassword = passwordRaw.length === 0;
      const passwordPlain = isDefaultPassword ? 'pemilih123' : passwordRaw;
      const position = positionRaw || 'Peserta Musyawarah';

      let status: ParsedCsvVoterRow['status'] = 'valid';
      let statusMessage = 'Siap diunggah';

      if (!userId || !name) {
        status = 'invalid';
        statusMessage = !userId && !name
          ? 'User ID & Nama kosong'
          : !userId
          ? 'User ID wajib diisi'
          : 'Nama Lengkap wajib diisi';
      } else if (existingUserIdSet.has(userId)) {
        status = 'duplicate_existing';
        statusMessage = 'User ID sudah terdaftar di DPT';
      } else if (seenInCsv.has(userId)) {
        status = 'duplicate_csv';
        statusMessage = 'User ID duplikat di file CSV';
      } else if (pimpinanRaw && !matchedPimpinan) {
        statusMessage = `Asal pimpinan "${pimpinanRaw}" tidak cocok (disimpan tanpa pimpinan)`;
      }

      if (userId) {
        seenInCsv.add(userId);
      }

      return {
        rowNumber,
        user_id: userId,
        name,
        position,
        pimpinanRaw,
        matchedPimpinan,
        passwordPlain,
        isDefaultPassword,
        status,
        statusMessage,
      };
    });
  }, [rawRows, existingUserIdSet, pimpinanList, fallbackPimpinanId]);

  const validRows = useMemo(
    () => parsedRows.filter((r) => r.status === 'valid'),
    [parsedRows]
  );

  const duplicateRows = useMemo(
    () => parsedRows.filter((r) => r.status === 'duplicate_existing' || r.status === 'duplicate_csv'),
    [parsedRows]
  );

  const invalidRows = useMemo(
    () => parsedRows.filter((r) => r.status === 'invalid'),
    [parsedRows]
  );

  if (!isOpen) return null;

  const handleDownloadTemplate = () => {
    const firstPimpinan = pimpinanList[0];
    const secondPimpinan = pimpinanList[1] || pimpinanList[0];

    const prefix1 = formatPimpinanUserIdPrefix(firstPimpinan?.code || 'PC-KLJ');
    const prefix2 = formatPimpinanUserIdPrefix(secondPimpinan?.code || 'PR-SMA');
    const pName1 = firstPimpinan?.name || 'PC IPM Klojen';
    const pName2 = secondPimpinan?.name || 'PR IPM SMA Muhammadiyah 1';

    const sampleData = [
      [`${prefix1}-001`, 'Ahmad Fauzi', 'Ketua Cabang', pName1, 'pemilih123'],
      [`${prefix1}-002`, 'Siti Aisyah', 'Sekretaris Cabang', pName1, 'pemilih123'],
      [`${prefix2}-001`, 'Muhammad Rizky', 'Utusan Pimpinan', pName2, 'rahasia2026'],
    ];

    const csvString = Papa.unparse({
      fields: TEMPLATE_HEADERS,
      data: sampleData,
    });

    // UTF-8 BOM so Excel opens Indonesian characters & columns cleanly
    const blob = new Blob(['\uFEFF' + csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'template_pemilih_dpt.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const processFile = (file: File) => {
    setParseError('');
    setUploadError('');

    if (!file.name.toLowerCase().endsWith('.csv') && !file.type.includes('csv')) {
      setParseError('Format file harus berupa .csv (Comma Separated Values).');
      return;
    }

    setSelectedFileName(file.name);

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (header) => header.trim(),
      complete: (results) => {
        if (results.errors && results.errors.length > 0 && results.data.length === 0) {
          setParseError(`Gagal membaca file CSV: ${results.errors[0].message}`);
          setRawRows([]);
          return;
        }
        if (!results.data || results.data.length === 0) {
          setParseError('File CSV kosong atau tidak memiliki baris data pemilih.');
          setRawRows([]);
          return;
        }
        setRawRows(results.data);
      },
      error: (err) => {
        setParseError(`Terjadi kesalahan saat memproses CSV: ${err.message}`);
        setRawRows([]);
      },
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const handleResetFile = () => {
    setSelectedFileName('');
    setRawRows([]);
    setParseError('');
    setUploadError('');
  };

  const handleUploadToSupabase = async () => {
    setUploadError('');

    if (!skipDuplicates && duplicateRows.length > 0) {
      setUploadError(
        `Terdapat ${duplicateRows.length} baris dengan User ID duplikat. Centang opsi "Lewati User ID duplikat" atau perbaiki file CSV terlebih dahulu.`
      );
      return;
    }

    if (validRows.length === 0) {
      setUploadError('Tidak ada data pemilih valid yang siap diunggah ke Supabase.');
      return;
    }

    setUploading(true);
    try {
      const payload = validRows.map((row) => ({
        user_id: row.user_id,
        name: row.name,
        position: row.position,
        pimpinan_id: row.matchedPimpinan?.id,
        passwordPlain: row.passwordPlain,
      }));

      await dbService.createVotersBulk(payload);
      const skipped = duplicateRows.length + invalidRows.length;
      handleResetFile();
      await onUploadSuccess(payload.length, skipped);
    } catch (err: any) {
      console.error('CSV bulk upload error:', err);
      setUploadError(err?.message || 'Gagal mengunggah data pemilih CSV ke database Supabase.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-700 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Upload Daftar Pemilih Tetap (CSV)
              </h3>
              <p className="text-xs text-slate-500">
                Impor massal data pemilih langsung ke tabel <code className="font-mono text-amber-800">voters</code> Supabase menggunakan PapaParse
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1 text-xs">
          {/* Step 1: Download Template */}
          <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 font-bold text-amber-950 text-xs">
                <Info className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Langkah 1: Unduh & Gunakan Template CSV Resmi</span>
              </div>
              <p className="text-[11px] text-amber-900/80 leading-relaxed">
                Kolom template sinkron dengan data pemilih:{' '}
                <strong className="text-amber-950">
                  User ID, Nama Lengkap Pemilih, Jabatan/Status Peserta, Asal Pimpinan, Password Akun Pemilih
                </strong>
                . Jika password dikosongkan, akun otomatis memakai password default{' '}
                <code className="font-mono font-bold bg-white/80 px-1.5 py-0.5 rounded border border-amber-200">
                  pemilih123
                </code>
                .
              </p>
              {pimpinanList.length > 0 && (
                <p className="text-[11px] text-amber-800">
                  Asal Pimpinan terdaftar (isi dengan Nama atau Kode):{' '}
                  <span className="font-semibold">
                    {pimpinanList.map((p) => `${p.name} (${p.code})`).join(', ')}
                  </span>
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-amber-400 font-bold rounded-xl text-xs transition-colors shadow-xs shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>Download Template CSV</span>
            </button>
          </div>

          {/* Step 2: Upload Dropzone */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label className="font-bold text-slate-800">
                Langkah 2: Pilih File CSV Data Pemilih
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500">Default Asal Pimpinan (jika kosong/tidak cocok):</span>
                <select
                  value={fallbackPimpinanId}
                  onChange={(e) => setFallbackPimpinanId(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-[11px] font-medium focus:outline-hidden focus:border-amber-500"
                >
                  <option value="">-- Tidak ada (Opsional) --</option>
                  {pimpinanList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all ${
                isDragging
                  ? 'border-amber-500 bg-amber-50/70'
                  : selectedFileName
                  ? 'border-emerald-300 bg-emerald-50/40 hover:bg-emerald-50/70'
                  : 'border-slate-300 bg-slate-50/70 hover:border-amber-400 hover:bg-amber-50/30'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 shadow-2xs flex items-center justify-center mx-auto mb-2.5 text-amber-600">
                <Upload className="w-5 h-5" />
              </div>
              {selectedFileName ? (
                <div className="space-y-1">
                  <p className="font-bold text-slate-900 text-xs">
                    File terpilih: <span className="text-emerald-700">{selectedFileName}</span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Klik area ini atau tarik file CSV baru untuk mengganti file
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="font-bold text-slate-800 text-xs">
                    Klik untuk memilih file CSV atau seret (drag & drop) ke sini
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Mendukung file <code className="font-mono">.csv</code> pemisah koma (,) maupun titik koma (;) dari Excel
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Errors */}
          {parseError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-start gap-2.5 font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {uploadError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-start gap-2.5 font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Step 3: Preview & Validation Summary */}
          {parsedRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-bold">
                    Total Baris: {parsedRows.length}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-bold">
                    Siap Diunggah: {validRows.length}
                  </span>
                  {duplicateRows.length > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-bold">
                      Duplikat: {duplicateRows.length}
                    </span>
                  )}
                  {invalidRows.length > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 font-bold">
                      Tidak Valid: {invalidRows.length}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => setSkipDuplicates(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                    />
                    <span>Lewati User ID duplikat</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleResetFile}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-800"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus File</span>
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="max-h-64 overflow-auto">
                  <table className="w-full min-w-[680px] text-left text-[11px] border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3 w-12 text-center">Baris</th>
                        <th className="py-2.5 px-3">User ID</th>
                        <th className="py-2.5 px-3">Nama Lengkap Pemilih</th>
                        <th className="py-2.5 px-3">Jabatan/Status</th>
                        <th className="py-2.5 px-3">Asal Pimpinan</th>
                        <th className="py-2.5 px-3">Password</th>
                        <th className="py-2.5 px-3">Status Validasi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {parsedRows.map((row, idx) => (
                        <tr
                          key={`${row.rowNumber}-${idx}`}
                          className={
                            row.status === 'valid'
                              ? 'hover:bg-amber-50/30'
                              : row.status === 'invalid'
                              ? 'bg-rose-50/50'
                              : 'bg-amber-50/40'
                          }
                        >
                          <td className="py-2 px-3 text-center text-slate-400 font-mono">
                            {row.rowNumber}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-amber-800 whitespace-nowrap">
                            {row.user_id || <span className="text-rose-500 italic">(kosong)</span>}
                          </td>
                          <td className="py-2 px-3 font-semibold text-slate-900">
                            {row.name || <span className="text-rose-500 italic">(kosong)</span>}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{row.position}</td>
                          <td className="py-2 px-3">
                            {row.matchedPimpinan ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                <span>{row.matchedPimpinan.name}</span>
                              </span>
                            ) : row.pimpinanRaw ? (
                              <span className="text-amber-700 font-medium">
                                {row.pimpinanRaw} (tidak cocok)
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {row.isDefaultPassword ? (
                              <span className="text-slate-400 italic">pemilih123 (default)</span>
                            ) : (
                              '••••••••'
                            )}
                          </td>
                          <td className="py-2 px-3">
                            {row.status === 'valid' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{row.statusMessage}</span>
                              </span>
                            ) : row.status === 'invalid' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">
                                <AlertTriangle className="w-3 h-3" />
                                <span>{row.statusMessage}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                                <AlertTriangle className="w-3 h-3" />
                                <span>{row.statusMessage}</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0 text-xs">
          <p className="text-[11px] text-slate-500">
            Data valid akan langsung disimpan (insert) ke tabel <code className="font-mono font-semibold">voters</code> di Supabase.
          </p>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              disabled={uploading}
              onClick={onClose}
              className="px-4 py-2 border border-slate-200 bg-white rounded-xl font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={uploading || validRows.length === 0}
              onClick={handleUploadToSupabase}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl shadow-xs disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>
                {uploading
                  ? 'Mengunggah ke Supabase...'
                  : `Unggah ${validRows.length} Pemilih ke Supabase`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
