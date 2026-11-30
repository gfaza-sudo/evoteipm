import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { Formatur, OrtomType } from '../../types';
import {
  ORTOM_META,
  getActiveOrtoms,
  getEffectiveRequiredChoicesForOrtom,
  getFormaturOrtom,
} from '../../lib/ortomUtils';
import confetti from 'canvas-confetti';
import {
  CheckCircle2,
  Circle,
  Eye,
  AlertCircle,
  X,
  Vote,
  ArrowLeft,
  ArrowRight,
  Check,
  ShieldCheck,
} from 'lucide-react';

export const BallotView: React.FC = () => {
  const {
    formaturs,
    currentVoter,
    settings,
    castVote,
    setVoterActiveView,
    logoutVoter,
    refreshData,
  } = useApp();

  const activeOrtoms = getActiveOrtoms(formaturs);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [selectedByOrtom, setSelectedByOrtom] = useState<Record<OrtomType, string[]>>({
    IPM: [],
    HW: [],
    TS: [],
  });
  const [detailCandidate, setDetailCandidate] = useState<Formatur | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // 5-second success countdown state
  const [voteSuccess, setVoteSuccess] = useState(false);
  const [countdown, setCountdown] = useState(5);

  const safeStepIndex = Math.min(currentStepIndex, Math.max(0, activeOrtoms.length - 1));
  const currentOrtom: OrtomType = activeOrtoms[safeStepIndex] || 'IPM';
  const currentMeta = ORTOM_META[currentOrtom];
  const currentCandidates = formaturs
    .filter((f) => getFormaturOrtom(f) === currentOrtom)
    .sort((a, b) => Number(a.number) - Number(b.number));
  const requiredForCurrent = getEffectiveRequiredChoicesForOrtom(formaturs, settings, currentOrtom);
  const currentSelected = selectedByOrtom[currentOrtom] || [];

  const isLastStep = safeStepIndex >= activeOrtoms.length - 1;
  const nextOrtom = !isLastStep ? activeOrtoms[safeStepIndex + 1] : null;
  const prevOrtom = safeStepIndex > 0 ? activeOrtoms[safeStepIndex - 1] : null;

  const allCompleted = activeOrtoms.every(
    (ortom) =>
      (selectedByOrtom[ortom] || []).length ===
      getEffectiveRequiredChoicesForOrtom(formaturs, settings, ortom)
  );
  const totalSelectedAll = activeOrtoms.reduce(
    (sum, ortom) => sum + (selectedByOrtom[ortom] || []).length,
    0
  );
  const totalRequiredAll = activeOrtoms.reduce(
    (sum, ortom) => sum + getEffectiveRequiredChoicesForOrtom(formaturs, settings, ortom),
    0
  );

  // Protect against direct navigation if already voted
  useEffect(() => {
    if (!currentVoter || currentVoter.has_voted) {
      setVoterActiveView('profile');
    }
  }, [currentVoter, setVoterActiveView]);

  // Always sync latest candidate Ortom assignments from Supabase upon opening ballot
  useEffect(() => {
    refreshData();
  }, []);

  // Handle countdown effect when vote succeeds
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (voteSuccess && countdown > 0) {
      timer = setTimeout(() => {
        setCountdown((prev) => prev - 1);
      }, 1000);
    } else if (voteSuccess && countdown === 0) {
      logoutVoter();
    }
    return () => clearTimeout(timer);
  }, [voteSuccess, countdown, logoutVoter]);

  const toggleSelect = (candidateId: string) => {
    if (voteSuccess) return;

    if (currentSelected.includes(candidateId)) {
      setSelectedByOrtom((prev) => ({
        ...prev,
        [currentOrtom]: prev[currentOrtom].filter((id) => id !== candidateId),
      }));
      setErrorMsg('');
    } else {
      if (currentSelected.length >= requiredForCurrent) {
        const candidate = currentCandidates.find((f) => f.id === candidateId);
        const candName = candidate ? candidate.name : 'calon ini';
        setErrorMsg(
          `Kuota pilihan ${currentMeta.name} sudah penuh (${requiredForCurrent}/${requiredForCurrent} formatur). Jika ingin memilih "${candName}", klik batal salah satu formatur terpilih terlebih dahulu.`
        );
        return;
      }
      setSelectedByOrtom((prev) => ({
        ...prev,
        [currentOrtom]: [...prev[currentOrtom], candidateId],
      }));
      setErrorMsg('');
    }
  };

  const handleNextStep = () => {
    if (currentSelected.length !== requiredForCurrent) {
      setErrorMsg(
        `Silakan pilih tepat ${requiredForCurrent} calon formatur ${currentMeta.name} sebelum melanjutkan.`
      );
      return;
    }
    setErrorMsg('');
    if (!isLastStep) {
      setCurrentStepIndex(safeStepIndex + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handlePrevStep = () => {
    setErrorMsg('');
    if (safeStepIndex > 0) {
      setCurrentStepIndex(safeStepIndex - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleOpenConfirm = () => {
    for (const ortom of activeOrtoms) {
      const req = getEffectiveRequiredChoicesForOrtom(formaturs, settings, ortom);
      const count = (selectedByOrtom[ortom] || []).length;
      if (count !== req) {
        setErrorMsg(
          `Pilihan untuk ${ORTOM_META[ortom].name} belum lengkap (${count}/${req} formatur).`
        );
        return;
      }
    }
    setErrorMsg('');
    setShowConfirmModal(true);
  };

  const handleFinalSubmit = async () => {
    setSubmitting(true);
    setErrorMsg('');

    try {
      const combinedIds = activeOrtoms.flatMap((ortom) => selectedByOrtom[ortom] || []);
      const result = await castVote(combinedIds);
      if (result.success) {
        setShowConfirmModal(false);
        setVoteSuccess(true);
        confetti({
          particleCount: 120,
          spread: 70,
          origin: { y: 0.6 },
          colors: ['#F59E0B', '#10B981', '#E11D48', '#EAB308'],
        });
      } else {
        setErrorMsg(result.message);
        setShowConfirmModal(false);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengirim suara.');
      setShowConfirmModal(false);
    } finally {
      setSubmitting(false);
    }
  };

  // Thank you screen after submission
  if (voteSuccess) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4 sm:p-6 bg-slate-900">
        <div className="w-full max-w-lg bg-slate-950 rounded-3xl p-8 border border-amber-500/30 text-center space-y-6 shadow-2xl animate-in fade-in zoom-in-95">
          <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center mx-auto text-emerald-400">
            <CheckCircle2 className="w-10 h-10 animate-bounce" />
          </div>

          <div className="space-y-3">
            <span className="text-xs font-bold uppercase tracking-widest text-amber-400 px-3 py-1 rounded-full bg-amber-400/10 border border-amber-400/20 inline-block">
              Voting Berhasil
            </span>
            <h1 className="text-2xl sm:text-3xl font-black text-white leading-tight">
              Suara Anda berhasil dicatat, terima kasih telah berpartisipasi
            </h1>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              Hak suara Anda untuk seluruh tahap pemilihan ({activeOrtoms.map((o) => ORTOM_META[o].shortName).join(', ')}) telah sah tercatat secara anonim di database musyawarah.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col items-center justify-center">
            <span className="text-xs text-slate-400 mb-1">
              Otomatis kembali ke halaman login dalam:
            </span>
            <div className="text-4xl font-black text-amber-400 font-mono">
              {countdown} <span className="text-sm font-sans font-medium text-slate-400">detik</span>
            </div>
            <div className="w-48 bg-slate-800 h-2 rounded-full overflow-hidden mt-3">
              <div
                className="bg-amber-400 h-full transition-all duration-1000 ease-linear"
                style={{ width: `${(countdown / 5) * 100}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={logoutVoter}
            className="text-xs text-slate-400 hover:text-white underline"
          >
            Kembali ke Login Sekarang
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5 pb-32">
      {/* Ortom Step Progress Bar */}
      {activeOrtoms.length > 1 && (
        <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200/90 shadow-xs">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2.5 px-1">
            <span>Tahapan Pemilihan Formatur Ortom</span>
            <span>
              Tahap {safeStepIndex + 1} dari {activeOrtoms.length}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {activeOrtoms.map((ortom, idx) => {
              const meta = ORTOM_META[ortom];
              const req = getEffectiveRequiredChoicesForOrtom(formaturs, settings, ortom);
              const selCount = (selectedByOrtom[ortom] || []).length;
              const isStepComplete = selCount === req;
              const isCurrent = idx === safeStepIndex;
              const canJump =
                idx <= safeStepIndex ||
                activeOrtoms
                  .slice(0, idx)
                  .every(
                    (prevO) =>
                      (selectedByOrtom[prevO] || []).length ===
                      getEffectiveRequiredChoicesForOrtom(formaturs, settings, prevO)
                  );

              return (
                <button
                  key={ortom}
                  type="button"
                  disabled={!canJump}
                  onClick={() => {
                    if (canJump) {
                      setErrorMsg('');
                      setCurrentStepIndex(idx);
                    }
                  }}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-all ${
                    isCurrent
                      ? `${meta.activeTabClass} ring-2 ring-offset-1 ring-slate-900/10`
                      : isStepComplete
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100/70'
                      : canJump
                      ? 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-slate-50/60 border-slate-200/70 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                        isCurrent
                          ? 'bg-black/15'
                          : isStepComplete
                          ? 'bg-emerald-500 text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {isStepComplete && !isCurrent ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : idx + 1}
                    </span>
                    <div className="min-w-0">
                      <span className="block text-xs font-extrabold truncate">{meta.name}</span>
                      <span className="block text-[10px] opacity-85">
                        {selCount}/{req} Terpilih
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Top Ballot Navigation Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => (prevOrtom ? handlePrevStep() : setVoterActiveView('profile'))}
            className="p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            title={prevOrtom ? `Kembali ke ${ORTOM_META[prevOrtom].name}` : 'Kembali ke Biodata'}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-extrabold text-slate-900 text-lg sm:text-xl">
                Bilik Suara {currentMeta.name}
              </h1>
              <span
                className={`text-xs px-2.5 py-0.5 rounded-full font-bold border ${currentMeta.badgeClass}`}
              >
                {currentMeta.shortName} · Pilih {requiredForCurrent} Formatur
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Silakan pilih tepat <strong>{requiredForCurrent}</strong> kandidat dari{' '}
              <strong>{currentCandidates.length}</strong> calon formatur {currentMeta.name} yang tersedia
            </p>
          </div>
        </div>

        {/* Counter Badge */}
        <div className="flex items-center gap-3 self-end sm:self-center">
          <div className="text-right">
            <span className="text-xs text-slate-400 block font-medium">
              Pilihan {currentMeta.shortName}:
            </span>
            <div className="text-sm font-extrabold text-slate-900">
              <span
                className={
                  currentSelected.length === requiredForCurrent
                    ? 'text-emerald-600 font-black'
                    : 'text-amber-600 font-black'
                }
              >
                {currentSelected.length}
              </span>{' '}
              / {requiredForCurrent} Terpilih
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl text-xs font-semibold flex items-center gap-2 shadow-xs">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Grid of Candidates in Current Ortom Ballot */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {currentCandidates.map((candidate) => {
          const isSelected = currentSelected.includes(candidate.id);
          const isMaxReached = currentSelected.length >= requiredForCurrent && !isSelected;

          return (
            <div
              key={candidate.id}
              onClick={() => {
                toggleSelect(candidate.id);
              }}
              className={`group relative rounded-3xl border-2 transition-all duration-200 overflow-hidden cursor-pointer flex flex-col justify-between ${
                isSelected
                  ? 'border-amber-500 bg-amber-50/20 shadow-lg shadow-amber-500/10 scale-[1.01]'
                  : isMaxReached
                  ? 'border-slate-200 bg-slate-50/70 hover:border-amber-300'
                  : 'border-slate-200 bg-white hover:border-amber-400 hover:shadow-md'
              }`}
            >
              {/* Photo & Candidate Number */}
              <div className="relative h-72 sm:h-80 bg-slate-900 overflow-hidden">
                <img
                  src={
                    candidate.photo_url ||
                    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=500&auto=format&fit=crop&q=80'
                  }
                  alt={candidate.name}
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  style={{
                    objectPosition: candidate.photo_position || '50% 20%',
                    transform: candidate.photo_scale ? `scale(${candidate.photo_scale})` : undefined,
                  }}
                  onError={(e) => {
                    (e.target as HTMLImageElement).src =
                      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=500&auto=format&fit=crop&q=80';
                  }}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/20 to-transparent" />

                {/* Candidate Number & Ortom Box */}
                <div className="absolute top-3 left-3 flex items-center gap-2">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500 text-slate-950 font-black flex items-center justify-center text-base shadow-md">
                    {String(candidate.number).padStart(2, '0')}
                  </div>
                  <span
                    className={`px-2 py-1 rounded-lg text-[10px] font-extrabold border shadow-sm ${currentMeta.badgeClass}`}
                  >
                    {currentMeta.shortName}
                  </span>
                </div>

                {/* Checkbox Icon Top Right */}
                <div className="absolute top-3 right-3">
                  {isSelected ? (
                    <div className="w-9 h-9 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg border-2 border-white">
                      <Check className="w-5 h-5 stroke-[3]" />
                    </div>
                  ) : (
                    <div className="w-9 h-9 rounded-2xl bg-black/40 backdrop-blur-xs text-white/70 flex items-center justify-center border border-white/30">
                      <Circle className="w-5 h-5" />
                    </div>
                  )}
                </div>

                {/* Name over Photo Bottom */}
                <div className="absolute bottom-3 left-3 right-3 text-white">
                  <h3 className="font-extrabold text-base leading-tight">
                    {candidate.name}
                  </h3>
                  <p className="text-xs text-amber-300 font-medium line-clamp-1 mt-0.5">
                    {candidate.bio || `Calon Formatur ${currentMeta.name}`}
                  </p>
                </div>
              </div>

              {/* Card Body: Vision & Mission */}
              <div className="p-4 space-y-3 flex-1 flex flex-col justify-between text-xs">
                <div>
                  <span className="font-bold text-slate-400 uppercase tracking-wider text-[10px] block mb-1">
                    Visi Calon:
                  </span>
                  <p className="text-slate-700 italic line-clamp-2 leading-relaxed">
                    "{candidate.vision}"
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailCandidate(candidate);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition-colors text-xs"
                  >
                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                    <span>Lihat Visi Misi</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelect(candidate.id);
                    }}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : isMaxReached
                        ? 'bg-slate-100 text-slate-600 hover:bg-amber-100 hover:text-amber-900 border border-slate-200'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    {isSelected
                      ? '✓ Terpilih'
                      : isMaxReached
                      ? `Pilih (Batas ${requiredForCurrent})`
                      : 'Pilih'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-2xl p-3.5 sm:p-4">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3 w-full sm:w-auto">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-600 shrink-0">
              <Vote className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-800">
                  {currentMeta.shortName} Terpilih:
                </span>
                <span
                  className={`text-xs font-extrabold px-2.5 py-0.5 rounded-md ${
                    currentSelected.length === requiredForCurrent
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {currentSelected.length} dari {requiredForCurrent} Formatur
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {currentSelected.length === requiredForCurrent
                  ? nextOrtom
                    ? `✓ Pilihan ${currentMeta.shortName} lengkap. Lanjut memilih formatur ${ORTOM_META[nextOrtom].name}.`
                    : '✓ Seluruh pilihan ortom lengkap. Siap konfirmasi dan kirim suara.'
                  : currentSelected.length > requiredForCurrent
                  ? `Kelebihan ${currentSelected.length - requiredForCurrent} pilihan. Batalkan ${currentSelected.length - requiredForCurrent} kandidat ${currentMeta.shortName}.`
                  : `Kurang ${requiredForCurrent - currentSelected.length} pilihan kandidat ${currentMeta.shortName} lagi.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
            {prevOrtom && (
              <button
                type="button"
                onClick={handlePrevStep}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl font-bold text-xs border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kembali ({ORTOM_META[prevOrtom].shortName})</span>
              </button>
            )}

            {!isLastStep && nextOrtom ? (
              <button
                type="button"
                disabled={currentSelected.length !== requiredForCurrent}
                onClick={handleNextStep}
                className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-extrabold text-xs transition-all shadow-md ${
                  currentSelected.length === requiredForCurrent
                    ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-amber-500/25 active:scale-[0.98]'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                }`}
              >
                <span>
                  Lanjut ke {ORTOM_META[nextOrtom].name} ({currentSelected.length}/{requiredForCurrent})
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!allCompleted}
                onClick={handleOpenConfirm}
                className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-extrabold text-xs transition-all shadow-md ${
                  allCompleted
                    ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-amber-500/25 active:scale-[0.98]'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Konfirmasi & Kirim Suara ({totalSelectedAll}/{totalRequiredAll})
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-6 border-b border-slate-200 bg-amber-500 text-slate-950">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-slate-950 text-amber-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-black text-lg">Konfirmasi Seluruh Pilihan Formatur</h3>
                  <p className="text-xs text-amber-950 font-medium">
                    Periksa kembali {totalRequiredAll} formatur pilihan Anda dari {activeOrtoms.length} ortom
                  </p>
                </div>
              </div>
            </div>

            {/* Selected Candidates Summary Grouped by Ortom */}
            <div className="p-6 space-y-4 max-h-[60vh] overflow-y-auto text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 font-medium">
                Peringatan: Setelah suara dikirim, hak suara Anda langsung tersimpan dan <strong>tidak dapat diubah kembali</strong>.
              </div>

              {activeOrtoms.map((ortom) => {
                const meta = ORTOM_META[ortom];
                const chosenIds = selectedByOrtom[ortom] || [];
                const chosenCandidates = formaturs.filter((f) => chosenIds.includes(f.id));
                return (
                  <div key={ortom} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold border ${meta.badgeClass}`}
                      >
                        {meta.name}
                      </span>
                      <span className="text-[11px] font-bold text-slate-500">
                        {chosenCandidates.length} Formatur
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {chosenCandidates.map((cand) => (
                        <div
                          key={cand.id}
                          className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-6 h-6 rounded-lg bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-xs shrink-0">
                              {cand.number}
                            </span>
                            <span className="font-bold text-slate-900 truncate">{cand.name}</span>
                          </div>
                          <span className="text-[11px] text-slate-500 truncate max-w-[140px]">
                            {cand.bio || meta.shortName}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer Actions */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2.5 border border-slate-200 text-slate-700 font-semibold rounded-xl text-xs hover:bg-slate-100 transition-colors"
              >
                Ubah Pilihan
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleFinalSubmit}
                className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold rounded-xl text-xs transition-colors shadow-md shadow-amber-500/20"
              >
                {submitting ? 'Menyimpan Suara...' : 'Ya, Kirim Suara Saya'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Candidate Detail Modal */}
      {detailCandidate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-amber-500 text-slate-950 font-black flex items-center justify-center text-xs">
                  {detailCandidate.number}
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-slate-900 text-sm">{detailCandidate.name}</h3>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        ORTOM_META[getFormaturOrtom(detailCandidate)].badgeClass
                      }`}
                    >
                      {ORTOM_META[getFormaturOrtom(detailCandidate)].shortName}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">{detailCandidate.bio}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailCandidate(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-700 max-h-[70vh] overflow-y-auto">
              <div>
                <span className="font-bold text-slate-900 block mb-1 uppercase tracking-wider text-[11px] text-amber-800">
                  Visi Calon:
                </span>
                <p className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 leading-relaxed font-medium">
                  {detailCandidate.vision}
                </p>
              </div>

              <div>
                <span className="font-bold text-slate-900 block mb-1 uppercase tracking-wider text-[11px] text-amber-800">
                  Misi Calon:
                </span>
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 whitespace-pre-line leading-relaxed">
                  {detailCandidate.mission}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setDetailCandidate(null)}
                className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-semibold hover:bg-slate-800"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
