import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { OrtomType } from '../../types';
import {
  ORTOM_META,
  ORTOM_ORDER,
  getActiveOrtoms,
  getEffectiveRequiredChoicesForOrtom,
  getFormaturOrtom,
  getTotalRequiredChoicesAllOrtoms,
} from '../../lib/ortomUtils';
import {
  BarChart3,
  Award,
  Printer,
  RefreshCw,
  Trophy,
  ShieldCheck,
  CheckCircle2,
  ArrowLeft,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { BeritaAcaraModal } from '../../components/common/BeritaAcaraModal';

export const VoteResultsView: React.FC = () => {
  const { formaturs, stats, settings, refreshData, syncLatestVoteCounts, setAdminActiveTab } = useApp();
  const [viewMode, setViewMode] = useState<'both' | 'chart' | 'table'>('both');
  const [selectedOrtom, setSelectedOrtom] = useState<'ALL' | OrtomType>('ALL');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshToast, setRefreshToast] = useState(false);
  const [showBeritaAcara, setShowBeritaAcara] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);

  const toggleFullScreen = () => {
    if (!isFullScreen) {
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
      setIsFullScreen(true);
    } else {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      setIsFullScreen(false);
    }
  };

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIsFullScreen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullScreen) {
        setIsFullScreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFullScreen]);

  useEffect(() => {
    syncLatestVoteCounts();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshData({ syncVotes: true });
    setRefreshing(false);
    setRefreshToast(true);
    setTimeout(() => setRefreshToast(false), 3500);
  };

  const handleOpenBeritaAcara = async () => {
    await refreshData({ syncVotes: true });
    setShowBeritaAcara(true);
  };

  const activeOrtoms = getActiveOrtoms(formaturs);
  const ortomsToRender: OrtomType[] =
    selectedOrtom === 'ALL' ? activeOrtoms : [selectedOrtom];

  const totalVotesAll = formaturs.reduce((acc, f) => acc + (f.votes_count || 0), 0);
  const totalDpt = stats?.totalVoters || 0;
  const totalRequiredAll = getTotalRequiredChoicesAllOrtoms(formaturs, settings);

  return (
    <div
      className={`space-y-6 ${
        isFullScreen
          ? 'fixed inset-0 z-50 bg-slate-50 overflow-y-auto p-4 sm:p-6 lg:p-8 space-y-6'
          : ''
      }`}
    >
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <button
              type="button"
              onClick={() => {
                if (isFullScreen) setIsFullScreen(false);
                setAdminActiveTab('dashboard');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-950 font-bold rounded-lg text-xs transition-colors shadow-2xs border border-slate-200"
              title="Kembali ke Beranda Admin"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-amber-600" />
              <span>Kembali ke Beranda Admin</span>
            </button>
          </div>

          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <BarChart3 className="w-6 h-6 text-amber-600" />
            <span>Perolehan Suara Calon Formatur</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Hasil Rekapitulasi real-time per Ortom (IPM, HW, TS) —{' '}
            {settings.org_name || 'Pimpinan Cabang Ikatan Pelajar Muhammadiyah Sepanjang'} (
            {settings.org_period || 'Periode 2026 - 2028'})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleFullScreen}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all shadow-xs border ${
              isFullScreen
                ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 border-amber-600 ring-2 ring-amber-400/50'
                : 'bg-white hover:bg-amber-50 text-slate-700 hover:text-amber-950 border-slate-200'
            }`}
            title={
              isFullScreen
                ? 'Keluar dari mode layar penuh (Esc)'
                : 'Tampilkan grafik batang dan tabel dalam layar penuh'
            }
          >
            {isFullScreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-slate-950" />
                <span>Keluar Full Screen</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-amber-600" />
                <span>Full Screen</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 font-semibold rounded-xl text-xs hover:bg-slate-50 transition-colors shadow-xs"
            title="Muat ulang dan sinkronkan data suara terbaru"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-amber-600' : ''}`} />
            <span>{refreshing ? 'Menyegarkan...' : 'Segarkan'}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenBeritaAcara}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs transition-colors shadow-xs"
            title="Buka pratinjau Berita Acara resmi dan unduh PDF"
          >
            <Printer className="w-4 h-4 text-amber-400" />
            <span>Cetak Berita Acara</span>
          </button>
        </div>
      </div>

      {/* Refresh Success Toast */}
      {refreshToast && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-2xl flex items-center justify-between text-xs font-semibold shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Data perolehan suara berhasil disegarkan dan tersinkronisasi 100% secara real-time!
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRefreshToast(false)}
            className="text-emerald-700 hover:text-emerald-950 font-bold ml-2"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Secret Ballot & Integrity Banner */}
      <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-3 text-xs text-emerald-900 shadow-xs">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
          <div>
            <span className="font-bold">Asas Kerahasiaan Terjamin (LUBER & JURDIL):</span>
            <span className="text-emerald-700 ml-1">
              Data suara tersimpan tanpa menghubungkan identitas pemilih dengan formatur yang dipilih.
            </span>
          </div>
        </div>
        <div className="hidden sm:flex items-center gap-1 font-semibold text-emerald-800 bg-white/70 px-2.5 py-1 rounded-lg border border-emerald-300">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          <span>Tervalidasi Database</span>
        </div>
      </div>

      {/* Stat KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-xs font-semibold text-slate-500">Total Akumulasi Suara Masuk</span>
          <div className="text-2xl font-black text-slate-900 mt-1">{totalVotesAll} Suara</div>
          <p className="text-[11px] text-slate-400 mt-1">
            Dari {stats?.votedCount || 0} pemilih ({totalRequiredAll} total pilihan per pemilih)
          </p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-xs font-semibold text-slate-500">Kuorum Terpilih per Ortom</span>
          <div className="text-2xl font-black text-amber-600 mt-1">
            {totalRequiredAll} dari {formaturs.length}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {activeOrtoms
              .map((o) => `${o}: ${getEffectiveRequiredChoicesForOrtom(formaturs, settings, o)}`)
              .join(' · ')}
          </p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <span className="text-xs font-semibold text-slate-500">Partisipasi Musyawarah</span>
          <div className="text-2xl font-black text-emerald-600 mt-1">
            {stats?.participationPercentage || 0}%
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {stats?.votedCount || 0} dari {stats?.totalVoters || 0} Pemilih telah memilih
          </p>
        </div>
      </div>

      {/* Ortom Tabs & View Mode Toggle */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedOrtom('ALL')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
              selectedOrtom === 'ALL'
                ? 'bg-slate-900 text-amber-400 border-slate-900 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Semua Ortom ({formaturs.length})
          </button>
          {ORTOM_ORDER.map((ortom) => {
            const meta = ORTOM_META[ortom];
            const count = formaturs.filter((f) => getFormaturOrtom(f) === ortom).length;
            const isActive = selectedOrtom === ortom;
            return (
              <button
                key={ortom}
                type="button"
                onClick={() => setSelectedOrtom(ortom)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                  isActive
                    ? meta.activeTabClass
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{meta.name}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                    isActive ? 'bg-black/15' : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl text-xs self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setViewMode('both')}
            className={`px-3 py-1 rounded-lg font-semibold transition-colors ${
              viewMode === 'both' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Semua
          </button>
          <button
            type="button"
            onClick={() => setViewMode('chart')}
            className={`px-3 py-1 rounded-lg font-semibold transition-colors ${
              viewMode === 'chart' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Grafik
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`px-3 py-1 rounded-lg font-semibold transition-colors ${
              viewMode === 'table' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Tabel
          </button>
        </div>
      </div>

      {/* Render Bar Chart & Table Per Ortom */}
      <div className="space-y-8">
        {ortomsToRender.map((ortom) => {
          const meta = ORTOM_META[ortom];
          const sortedOrtomFormaturs = formaturs
            .filter((f) => getFormaturOrtom(f) === ortom)
            .sort((a, b) => (b.votes_count || 0) - (a.votes_count || 0) || a.number - b.number);
          const requiredOrtomChoices = getEffectiveRequiredChoicesForOrtom(
            formaturs,
            settings,
            ortom
          );
          const ortomVotesCast = sortedOrtomFormaturs.reduce(
            (acc, f) => acc + (f.votes_count || 0),
            0
          );
          const benchmarkScale = Math.max(
            totalDpt,
            ...sortedOrtomFormaturs.map((f) => f.votes_count || 0),
            10
          );

          if (sortedOrtomFormaturs.length === 0) {
            return (
              <div
                key={ortom}
                className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2.5"
              >
                <span
                  className={`inline-flex px-2.5 py-0.5 rounded-lg text-xs font-extrabold border ${meta.badgeClass}`}
                >
                  {meta.name}
                </span>
                <p className="text-xs text-slate-500">
                  Belum ada calon formatur yang terdaftar untuk {meta.name}.
                </p>
                <button
                  type="button"
                  onClick={() => setAdminActiveTab('formaturs')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl text-xs transition-colors"
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>Kelola Calon Formatur</span>
                </button>
              </div>
            );
          }

          return (
            <div key={ortom} className="space-y-4">
              {/* Ortom Section Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`px-3 py-1 rounded-xl text-xs font-extrabold border shadow-2xs ${meta.badgeClass}`}
                  >
                    {meta.shortName}
                  </span>
                  <h2 className="text-base font-extrabold text-slate-900">
                    {meta.name}
                  </h2>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span className="font-semibold">{sortedOrtomFormaturs.length} Calon</span>
                  <span>·</span>
                  <span className="font-bold text-slate-900">{ortomVotesCast} Total Suara</span>
                  <span>·</span>
                  <span className="font-bold text-amber-700">
                    Kuorum {requiredOrtomChoices} Terpilih
                  </span>
                </div>
              </div>

              {/* Interactive Chart Section for this Ortom */}
              {(viewMode === 'both' || viewMode === 'chart') && (
                <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900 text-sm flex flex-wrap items-center gap-2">
                        <span>Grafik Batang Perolehan Suara — {meta.name}</span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}
                        >
                          {sortedOrtomFormaturs.length} Calon ({meta.shortName})
                        </span>
                      </h3>
                      <p className="text-xs text-slate-500">
                        Visualisasi perolehan suara calon formatur {meta.name} secara real-time
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={toggleFullScreen}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-950 font-semibold text-xs border border-slate-200 transition-colors"
                        title="Tampilkan grafik dalam layar penuh"
                      >
                        {isFullScreen ? (
                          <>
                            <Minimize2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Keluar</span>
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Layar Penuh</span>
                          </>
                        )}
                      </button>
                      <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold text-xs">
                        <Trophy className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>Kuorum: {requiredOrtomChoices} Formatur Terpilih</span>
                      </div>
                    </div>
                  </div>

                  <div className="sm:hidden flex items-center justify-center text-[11px] text-slate-600 bg-amber-50/70 border border-amber-200 px-3 py-1.5 rounded-xl font-medium">
                    <span>↔ Geser grafik ke kanan/kiri untuk melihat detail</span>
                  </div>

                  <div className="overflow-x-auto pb-2 -mx-2 px-2 sm:mx-0 sm:px-0">
                    <div className="min-w-[520px] sm:min-w-0 space-y-3 pt-1">
                      {sortedOrtomFormaturs.map((formatur, originalIndex) => {
                        const isElected =
                          ortomVotesCast > 0 &&
                          originalIndex < requiredOrtomChoices &&
                          (formatur.votes_count || 0) > 0;
                        const percentage =
                          ortomVotesCast > 0
                            ? ((formatur.votes_count / ortomVotesCast) * 100).toFixed(1)
                            : '0';
                        const barWidth =
                          formatur.votes_count > 0
                            ? Math.max((formatur.votes_count / benchmarkScale) * 100, 2)
                            : 0;

                        return (
                          <div key={formatur.id} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs gap-3">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-6 h-6 rounded-lg flex items-center justify-center font-black text-xs shrink-0 shadow-2xs ${
                                    isElected
                                      ? 'bg-amber-500 text-slate-950 ring-1 ring-amber-400'
                                      : 'bg-slate-100 text-slate-800 border border-slate-300'
                                  }`}
                                >
                                  {formatur.number}
                                </span>
                                <span className="font-bold text-slate-900 truncate">
                                  {formatur.name}
                                </span>
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${
                                    isElected
                                      ? meta.badgeClass
                                      : 'bg-slate-100 text-slate-600 font-semibold border border-slate-200'
                                  }`}
                                >
                                  Ranking #{originalIndex + 1}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 font-mono shrink-0">
                                <span className="font-bold text-slate-900">
                                  {formatur.votes_count} Suara
                                </span>
                                <span className="text-slate-500 text-[11px]">({percentage}%)</span>
                              </div>
                            </div>

                            <div className="w-full bg-slate-100 h-3.5 rounded-full overflow-hidden flex shadow-inner p-0.5">
                              <div
                                className={`h-full rounded-full transition-all duration-700 ease-out bg-gradient-to-r ${
                                  isElected
                                    ? `${meta.electedBarGradientClass} shadow-xs`
                                    : `${meta.barGradientClass} shadow-2xs opacity-80`
                                }`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Table Section for this Ortom */}
              {(viewMode === 'both' || viewMode === 'table') && (
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                  <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900 text-sm">
                        Tabel Hasil Perolehan Suara & Peringkat — {meta.name}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Urutan peringkat suara calon formatur terpilih {meta.name}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={toggleFullScreen}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100 text-slate-700 hover:text-amber-950 font-semibold text-xs border border-slate-200 transition-colors shadow-2xs"
                        title="Tampilkan tabel dalam layar penuh"
                      >
                        {isFullScreen ? (
                          <>
                            <Minimize2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Keluar</span>
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Layar Penuh</span>
                          </>
                        )}
                      </button>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-100 px-3 py-1 rounded-lg border border-amber-200">
                        <Trophy className="w-3.5 h-3.5 text-amber-700" />
                        <span>Kuorum: {requiredOrtomChoices} Formatur Terpilih</span>
                      </div>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100/60 border-b border-slate-200 text-slate-600 font-bold">
                          <th className="py-3 px-4 w-16 text-center">Rank</th>
                          <th className="py-3 px-4 w-20 text-center">No. Urut</th>
                          <th className="py-3 px-4">Nama Calon Formatur</th>
                          <th className="py-3 px-4 w-28 text-right">Perolehan Suara</th>
                          <th className="py-3 px-4 w-24 text-right">Persentase</th>
                          <th className="py-3 px-4 w-36 text-center">Status Formatur</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sortedOrtomFormaturs.map((item, idx) => {
                          const isElected =
                            ortomVotesCast > 0 &&
                            idx < requiredOrtomChoices &&
                            (item.votes_count || 0) > 0;
                          const pct =
                            ortomVotesCast > 0
                              ? ((item.votes_count / ortomVotesCast) * 100).toFixed(1)
                              : '0';

                          return (
                            <tr
                              key={item.id}
                              className={`hover:bg-amber-50/30 transition-colors ${
                                isElected ? 'bg-amber-50/20' : ''
                              }`}
                            >
                              <td className="py-3 px-4 text-center font-bold">
                                {idx + 1 === 1 ? (
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-500 text-slate-950 font-black shadow-xs">
                                    1
                                  </span>
                                ) : isElected ? (
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-200 text-amber-950 font-bold border border-amber-300 shadow-2xs">
                                    {idx + 1}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-100 text-slate-500 font-semibold">
                                    {idx + 1}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span className="font-mono font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                                  {String(item.number).padStart(2, '0')}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-semibold text-slate-900">
                                <div className="flex items-center gap-2.5">
                                  <img
                                    src={
                                      item.photo_url ||
                                      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=500&auto=format&fit=crop&q=80'
                                    }
                                    alt={item.name}
                                    className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
                                    style={{ objectPosition: item.photo_position || '50% 20%' }}
                                  />
                                  <span>{item.name}</span>
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                                {item.votes_count}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-slate-600">
                                {pct}%
                              </td>
                              <td className="py-3 px-4 text-center">
                                {isElected ? (
                                  <span
                                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${meta.badgeClass}`}
                                  >
                                    <Trophy className="w-3 h-3" />
                                    <span>Terpilih Formatur</span>
                                  </span>
                                ) : (
                                  <span className="text-slate-400 text-[11px]">
                                    Tidak Terpilih
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Navigation & Action Bar */}
      <div className="p-4 sm:p-5 bg-white border border-slate-200/90 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-2.5 text-xs text-slate-600">
          <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-700 flex items-center justify-center shrink-0">
            <Award className="w-4 h-4" />
          </div>
          <div>
            <p className="font-bold text-slate-900">Kendali Rekapitulasi Panlih</p>
            <p className="text-[11px] text-slate-500">
              Navigasi langsung kembali ke beranda admin tanpa keluar dari portal.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenBeritaAcara}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs transition-colors shadow-xs"
          >
            <Printer className="w-3.5 h-3.5 text-amber-400" />
            <span>Cetak Berita Acara (PDF)</span>
          </button>
          <button
            type="button"
            onClick={() => setAdminActiveTab('dashboard')}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl text-xs transition-colors shadow-xs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Beranda Admin</span>
          </button>
        </div>
      </div>

      {/* Official Berita Acara Modal Preview & Export */}
      <BeritaAcaraModal
        isOpen={showBeritaAcara}
        onClose={() => setShowBeritaAcara(false)}
        formaturs={formaturs}
        stats={stats}
        settings={settings}
        initialOrtom={selectedOrtom}
      />
    </div>
  );
};
