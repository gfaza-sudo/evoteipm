import { AppSettings, Formatur, OrtomType, PimpinanAsal, Voter, VoteStats } from '../types';
import { INITIAL_FORMATURS, INITIAL_PIMPINAN, INITIAL_SETTINGS, INITIAL_VOTERS } from './initialData';
import { compressImageToBlob, isBase64DataUrl } from './imageUtils';
import { checkSupabaseStatus, formatSupabaseError, hashPassword, supabase } from './supabase';
import {
  ORTOM_META,
  decodeDbFormatur,
  decodePackedOrtomChoices,
  encodeDbNumberWithoutOrtomColumn,
  encodeFallbackDbNumber,
  encodePackedOrtomChoices,
  getActiveOrtoms,
  getEffectiveRequiredChoicesForOrtom,
  getFormaturOrtom,
  normalizeOrtom,
  sortFormatursByOrtomAndNumber,
} from './ortomUtils';

export const FORMATUR_PHOTO_BUCKET = 'formatur-photos';

const SETTINGS_COLS_FULL =
  'id, org_name, org_logo, org_logo_aspect, org_logo_fit, org_period, admin_username, admin_password_hash, max_formatur_choices, max_formatur_choices_ipm, max_formatur_choices_hw, max_formatur_choices_ts, updated_at';
const SETTINGS_COLS_MID =
  'id, org_name, org_logo, org_logo_aspect, org_logo_fit, org_period, admin_username, admin_password_hash, max_formatur_choices, updated_at';
const SETTINGS_COLS_BASE =
  'id, org_name, org_logo, org_period, admin_username, admin_password_hash, max_formatur_choices, updated_at';

const PIMPINAN_COLS_FULL = 'id, code, name, description, voter_quota, created_at';
const PIMPINAN_COLS_BASE = 'id, code, name, description, created_at';

const VOTER_COLS =
  'id, user_id, name, position, pimpinan_id, password_hash, has_voted, voted_at, created_at';

const FORMATUR_SUMMARY_COLS_WITH_ORTOM = 'id, number, name, ortom, votes_count';
const FORMATUR_SUMMARY_COLS_BASE = 'id, number, name, votes_count';
const FORMATUR_VOTE_SYNC_COLS_WITH_ORTOM = 'id, number, ortom, votes_count';
const FORMATUR_VOTE_SYNC_COLS_BASE = 'id, number, votes_count';
const FORMATUR_FULL_COLS_WITH_ORTOM =
  'id, number, name, ortom, photo_url, photo_position, photo_scale, vision, mission, bio, votes_count, created_at';
const FORMATUR_FULL_COLS_NO_ORTOM =
  'id, number, name, photo_url, photo_position, photo_scale, vision, mission, bio, votes_count, created_at';
const FORMATUR_FULL_COLS_MINIMAL =
  'id, number, name, photo_url, vision, mission, bio, votes_count, created_at';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUuid(val?: string | null): val is string {
  return Boolean(val && UUID_REGEX.test(val));
}

function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  return err.code === 'PGRST204' || err.code === '42703' || msg.includes('column') || msg.includes('schema cache');
}

function isMissingPhotoMetaColumnError(err: any): boolean {
  if (!isMissingColumnError(err)) return false;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('photo_position') || msg.includes('photo_scale');
}

function isUniqueViolationError(err: any): boolean {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  return err.code === '23505' || msg.includes('duplicate key') || msg.includes('unique constraint');
}

export function formatPimpinanUserIdPrefix(code?: string | null): string {
  const cleaned = (code || 'IPM').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return cleaned || 'IPM';
}

const LOCAL_STORAGE_KEYS = {
  SETTINGS: 'evote_settings',
  PIMPINAN: 'evote_pimpinan',
  FORMATURS: 'evote_formaturs',
  VOTERS: 'evote_voters',
  VOTES: 'evote_votes_log',
  ORTOM_CHOICES: 'evote_ortom_choices',
  FORMATUR_ORTOM: 'evote_formatur_ortom',
};

// Safe localStorage helper to prevent QuotaExceededError crashes
function safeSetItem(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.warn(`localStorage quota exceeded or failed on key "${key}":`, err);
  }
}

function getLocalOrtomChoices(): { ipm?: number; hw?: number; ts?: number } {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEYS.ORTOM_CHOICES);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {};
}

function saveLocalOrtomChoices(choices: { ipm: number; hw: number; ts: number }) {
  safeSetItem(LOCAL_STORAGE_KEYS.ORTOM_CHOICES, JSON.stringify(choices));
}

function getLocalFormaturOrtomMap(): Record<string, OrtomType> {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEYS.FORMATUR_ORTOM);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {};
}

function setLocalFormaturOrtom(id: string, ortom: OrtomType) {
  const map = getLocalFormaturOrtomMap();
  map[id] = ortom;
  safeSetItem(LOCAL_STORAGE_KEYS.FORMATUR_ORTOM, JSON.stringify(map));
}

function removeLocalFormaturOrtom(id: string) {
  const map = getLocalFormaturOrtomMap();
  if (id in map) {
    delete map[id];
    safeSetItem(LOCAL_STORAGE_KEYS.FORMATUR_ORTOM, JSON.stringify(map));
  }
}

export interface BallotRecord {
  id: string;
  voter_id: string;
  formatur_ids: string[];
  created_at: string;
}

// In-memory or localStorage cache helper
class DBService {
  private isSupabaseReady: boolean | null = null;
  private settingsUsesPackedChoices = false;

  async initStatus(): Promise<{ connected: boolean; tablesReady: boolean; error?: string }> {
    const status = await checkSupabaseStatus();
    this.isSupabaseReady = status.tablesReady;
    return status;
  }

  // --- SETTINGS ---
  async getSettings(): Promise<AppSettings> {
    const localOrtomChoices = getLocalOrtomChoices();
    try {
      let { data, error }: { data: any; error: any } = await supabase
        .from('settings')
        .select(SETTINGS_COLS_FULL)
        .limit(1)
        .maybeSingle();
      if (error && isMissingColumnError(error)) {
        ({ data, error } = await supabase
          .from('settings')
          .select(SETTINGS_COLS_MID)
          .limit(1)
          .maybeSingle());
      }
      if (error && isMissingColumnError(error)) {
        ({ data, error } = await supabase
          .from('settings')
          .select(SETTINGS_COLS_BASE)
          .limit(1)
          .maybeSingle());
      }
      if (!error && data) {
        this.isSupabaseReady = true;
        const hasDedicatedCols =
          data.max_formatur_choices_ipm != null &&
          data.max_formatur_choices_hw != null &&
          data.max_formatur_choices_ts != null;
        const packed = decodePackedOrtomChoices(data.max_formatur_choices);

        let ipmChoices: number;
        let hwChoices: number;
        let tsChoices: number;

        if (hasDedicatedCols) {
          this.settingsUsesPackedChoices = false;
          ipmChoices = Number(data.max_formatur_choices_ipm);
          hwChoices = Number(data.max_formatur_choices_hw);
          tsChoices = Number(data.max_formatur_choices_ts);
        } else if (packed.isPacked) {
          this.settingsUsesPackedChoices = true;
          ipmChoices = packed.ipm;
          hwChoices = packed.hw ?? 5;
          tsChoices = packed.ts ?? 5;
          saveLocalOrtomChoices({ ipm: ipmChoices, hw: hwChoices, ts: tsChoices });
        } else {
          this.settingsUsesPackedChoices = false;
          ipmChoices = Number(data.max_formatur_choices_ipm ?? packed.ipm ?? 7);
          hwChoices = Number(data.max_formatur_choices_hw ?? localOrtomChoices.hw ?? 5);
          tsChoices = Number(data.max_formatur_choices_ts ?? localOrtomChoices.ts ?? 5);
        }

        const result: AppSettings = {
          id: data.id,
          org_name: data.org_name,
          org_logo: data.org_logo || INITIAL_SETTINGS.org_logo,
          org_logo_aspect: data.org_logo_aspect || INITIAL_SETTINGS.org_logo_aspect || 'rectangle',
          org_logo_fit: data.org_logo_fit || INITIAL_SETTINGS.org_logo_fit || 'contain',
          org_period: data.org_period,
          admin_username: data.admin_username,
          admin_password_hash: data.admin_password_hash,
          max_formatur_choices: ipmChoices,
          max_formatur_choices_ipm: ipmChoices,
          max_formatur_choices_hw: hwChoices,
          max_formatur_choices_ts: tsChoices,
          updated_at: data.updated_at,
        };
        safeSetItem(LOCAL_STORAGE_KEYS.SETTINGS, JSON.stringify(result));
        return result;
      }
    } catch (e) {
      console.warn('Fallback to local settings:', e);
    }

    const cached = localStorage.getItem(LOCAL_STORAGE_KEYS.SETTINGS);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (!parsed.org_name || parsed.org_name.includes('Kota Malang')) {
          parsed.org_name = INITIAL_SETTINGS.org_name;
        }
        if (parsed.admin_password_hash === '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9') {
          parsed.admin_password_hash = INITIAL_SETTINGS.admin_password_hash;
        }
        if (!parsed.org_logo_aspect) {
          parsed.org_logo_aspect = 'rectangle';
        }
        if (!parsed.org_logo_fit) {
          parsed.org_logo_fit = 'contain';
        }
        const packed = decodePackedOrtomChoices(parsed.max_formatur_choices);
        parsed.max_formatur_choices_ipm = Number(
          parsed.max_formatur_choices_ipm ?? (packed.isPacked ? packed.ipm : localOrtomChoices.ipm ?? packed.ipm ?? 7)
        );
        parsed.max_formatur_choices_hw = Number(
          parsed.max_formatur_choices_hw ?? (packed.isPacked ? packed.hw : localOrtomChoices.hw ?? 5)
        );
        parsed.max_formatur_choices_ts = Number(
          parsed.max_formatur_choices_ts ?? (packed.isPacked ? packed.ts : localOrtomChoices.ts ?? 5)
        );
        parsed.max_formatur_choices = parsed.max_formatur_choices_ipm;
        localStorage.setItem(LOCAL_STORAGE_KEYS.SETTINGS, JSON.stringify(parsed));
        return parsed;
      } catch {}
    }
    localStorage.setItem(LOCAL_STORAGE_KEYS.SETTINGS, JSON.stringify(INITIAL_SETTINGS));
    return { ...INITIAL_SETTINGS };
  }

  async updateSettings(settings: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getSettings();
    const ipmChoices = Math.min(
      99,
      Math.max(
        1,
        Math.floor(
          Number(
            settings.max_formatur_choices_ipm ??
              settings.max_formatur_choices ??
              current.max_formatur_choices_ipm ??
              current.max_formatur_choices ??
              7
          ) || 7
        )
      )
    );
    const hwChoices = Math.min(
      99,
      Math.max(
        1,
        Math.floor(Number(settings.max_formatur_choices_hw ?? current.max_formatur_choices_hw ?? 5) || 5)
      )
    );
    const tsChoices = Math.min(
      99,
      Math.max(
        1,
        Math.floor(Number(settings.max_formatur_choices_ts ?? current.max_formatur_choices_ts ?? 5) || 5)
      )
    );

    const updated: AppSettings = {
      ...current,
      ...settings,
      max_formatur_choices: ipmChoices,
      max_formatur_choices_ipm: ipmChoices,
      max_formatur_choices_hw: hwChoices,
      max_formatur_choices_ts: tsChoices,
      updated_at: new Date().toISOString(),
    };

    saveLocalOrtomChoices({ ipm: ipmChoices, hw: hwChoices, ts: tsChoices });

    const packedChoices = encodePackedOrtomChoices(ipmChoices, hwChoices, tsChoices);

    const fullPayload = {
      org_name: updated.org_name,
      org_logo: updated.org_logo,
      org_logo_aspect: updated.org_logo_aspect || 'rectangle',
      org_logo_fit: updated.org_logo_fit || 'contain',
      org_period: updated.org_period,
      admin_username: updated.admin_username,
      admin_password_hash: updated.admin_password_hash,
      max_formatur_choices: updated.max_formatur_choices,
      max_formatur_choices_ipm: updated.max_formatur_choices_ipm,
      max_formatur_choices_hw: updated.max_formatur_choices_hw,
      max_formatur_choices_ts: updated.max_formatur_choices_ts,
      updated_at: updated.updated_at,
    };
    const midPayload = {
      org_name: updated.org_name,
      org_logo: updated.org_logo,
      org_logo_aspect: updated.org_logo_aspect || 'rectangle',
      org_logo_fit: updated.org_logo_fit || 'contain',
      org_period: updated.org_period,
      admin_username: updated.admin_username,
      admin_password_hash: updated.admin_password_hash,
      max_formatur_choices: packedChoices,
      updated_at: updated.updated_at,
    };
    const basePayload = {
      org_name: updated.org_name,
      org_logo: updated.org_logo,
      org_period: updated.org_period,
      admin_username: updated.admin_username,
      admin_password_hash: updated.admin_password_hash,
      max_formatur_choices: packedChoices,
      updated_at: updated.updated_at,
    };

    // Always persist directly to connected Supabase client
    let targetId = isValidUuid(current.id) ? current.id : null;
    if (!targetId) {
      const { data: existingRow, error: checkErr } = await supabase
        .from('settings')
        .select('id')
        .limit(1)
        .maybeSingle();
      if (checkErr) {
        throw new Error(formatSupabaseError(checkErr, 'settings'));
      }
      if (existingRow?.id) {
        targetId = existingRow.id;
      }
    }

    if (targetId) {
      let { error } = await supabase.from('settings').update(fullPayload).eq('id', targetId);
      if (error && isMissingColumnError(error)) {
        ({ error } = await supabase.from('settings').update(midPayload).eq('id', targetId));
      }
      if (error && isMissingColumnError(error)) {
        ({ error } = await supabase.from('settings').update(basePayload).eq('id', targetId));
      }
      if (error) {
        throw new Error(formatSupabaseError(error, 'settings'));
      }
      updated.id = targetId;
    } else {
      let res = await supabase.from('settings').insert(fullPayload).select('id').single();
      if (res.error && isMissingColumnError(res.error)) {
        res = await supabase.from('settings').insert(midPayload).select('id').single();
      }
      if (res.error && isMissingColumnError(res.error)) {
        res = await supabase.from('settings').insert(basePayload).select('id').single();
      }
      if (res.error) {
        throw new Error(formatSupabaseError(res.error, 'settings'));
      }
      if (res.data?.id) {
        updated.id = res.data.id;
      }
    }

    this.isSupabaseReady = true;
    localStorage.setItem(LOCAL_STORAGE_KEYS.SETTINGS, JSON.stringify(updated));
    return updated;
  }

  // --- ASAL PIMPINAN ---
  async getPimpinanList(): Promise<PimpinanAsal[]> {
    try {
      let { data, error }: { data: any; error: any } = await supabase
        .from('pimpinan_asal')
        .select(PIMPINAN_COLS_FULL)
        .order('name', { ascending: true });
      if (error && isMissingColumnError(error)) {
        ({ data, error } = await supabase
          .from('pimpinan_asal')
          .select(PIMPINAN_COLS_BASE)
          .order('name', { ascending: true }));
      }
      if (!error && data) {
        this.isSupabaseReady = true;
        safeSetItem(LOCAL_STORAGE_KEYS.PIMPINAN, JSON.stringify(data));
        return data;
      }
    } catch (e) {
      console.warn('Fallback to local pimpinan:', e);
    }

    const cached = localStorage.getItem(LOCAL_STORAGE_KEYS.PIMPINAN);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch {}
    }
    localStorage.setItem(LOCAL_STORAGE_KEYS.PIMPINAN, JSON.stringify(INITIAL_PIMPINAN));
    return [...INITIAL_PIMPINAN];
  }

  async createPimpinan(item: Omit<PimpinanAsal, 'id' | 'created_at'>): Promise<PimpinanAsal> {
    const code = item.code.trim().toUpperCase();
    const name = item.name.trim();
    const description = item.description?.trim() || '';
    const voterQuota = item.voter_quota ?? 3;

    let res = await supabase
      .from('pimpinan_asal')
      .insert({
        code,
        name,
        description,
        voter_quota: voterQuota,
      })
      .select(PIMPINAN_COLS_FULL)
      .single();

    if (res.error && isMissingColumnError(res.error)) {
      res = await supabase
        .from('pimpinan_asal')
        .insert({
          code,
          name,
          description,
        })
        .select(PIMPINAN_COLS_BASE)
        .single();
    }

    if (res.error) {
      throw new Error(formatSupabaseError(res.error, 'pimpinan_asal'));
    }

    this.isSupabaseReady = true;
    return res.data;
  }

  async updatePimpinan(id: string, updates: Partial<PimpinanAsal>): Promise<void> {
    if (!isValidUuid(id)) {
      throw new Error('ID pimpinan belum tersinkron dengan Supabase. Silakan muat ulang halaman.');
    }

    let { error } = await supabase.from('pimpinan_asal').update(updates).eq('id', id);
    if (error && error.message?.includes('column')) {
      const { voter_quota: _vq, ...fallbackUpdates } = updates as any;
      ({ error } = await supabase.from('pimpinan_asal').update(fallbackUpdates).eq('id', id));
    }

    if (error) {
      throw new Error(formatSupabaseError(error, 'pimpinan_asal'));
    }

    this.isSupabaseReady = true;
  }

  async deletePimpinan(id: string): Promise<void> {
    const deletedVoterIds = new Set<string>();

    if (isValidUuid(id)) {
      // 1. Cari seluruh akun pemilih yang terdaftar pada Asal Pimpinan ini sebelum pimpinan dihapus
      //    (Penting karena schema FK memakai ON DELETE SET NULL)
      const { data: linkedVoters, error: fetchVotersErr } = await supabase
        .from('voters')
        .select('id, has_voted, voted_at')
        .eq('pimpinan_id', id);

      if (fetchVotersErr) {
        throw new Error(formatSupabaseError(fetchVotersErr, 'voters'));
      }

      const votersToDelete = linkedVoters || [];
      for (const v of votersToDelete) {
        deletedVoterIds.add(v.id);
      }

      // 2. Jika ada pemilih dari pimpinan ini yang sudah memilih, bersihkan juga suaranya di tabel votes
      const votedVoters = votersToDelete.filter((v: any) => v.has_voted);
      if (votedVoters.length > 0) {
        const votedIds = votedVoters.map((v: any) => v.id);
        const { error: delVotesByVoterErr } = await supabase
          .from('votes')
          .delete()
          .in('voter_id', votedIds);

        const isMissingVoterIdCol =
          delVotesByVoterErr?.code === '42703' ||
          delVotesByVoterErr?.code === 'PGRST204' ||
          delVotesByVoterErr?.message?.toLowerCase().includes('voter_id');

        if (delVotesByVoterErr && !isMissingVoterIdCol) {
          throw new Error(formatSupabaseError(delVotesByVoterErr, 'votes'));
        }

        if (isMissingVoterIdCol) {
          const votedTimestamps = votedVoters
            .map((v: any) => v.voted_at)
            .filter((ts: any): ts is string => Boolean(ts));
          if (votedTimestamps.length > 0) {
            const { error: delByTimeErr } = await supabase
              .from('votes')
              .delete()
              .in('cast_at', votedTimestamps);
            if (delByTimeErr) {
              throw new Error(formatSupabaseError(delByTimeErr, 'votes'));
            }
          }
        }
      }

      // 3. Hapus seluruh akun pemilih di tabel voters yang terhubung dengan pimpinan_id ini
      if (votersToDelete.length > 0) {
        const { error: delVotersErr } = await supabase
          .from('voters')
          .delete()
          .eq('pimpinan_id', id);
        if (delVotersErr) {
          throw new Error(formatSupabaseError(delVotersErr, 'voters'));
        }
      }

      // 4. Hapus data Asal Pimpinan di tabel pimpinan_asal
      const { error } = await supabase.from('pimpinan_asal').delete().eq('id', id);
      if (error) {
        throw new Error(formatSupabaseError(error, 'pimpinan_asal'));
      }
      this.isSupabaseReady = true;
    }

    // 5. Sinkronkan cache lokal untuk voters, ballots, dan pimpinan_asal
    const currentVoters = await this.getVoters();
    for (const v of currentVoters) {
      if (v.pimpinan_id === id) {
        deletedVoterIds.add(v.id);
      }
    }
    const remainingVoters = currentVoters.filter((v) => v.pimpinan_id !== id && !deletedVoterIds.has(v.id));
    safeSetItem(LOCAL_STORAGE_KEYS.VOTERS, JSON.stringify(remainingVoters));

    if (deletedVoterIds.size > 0) {
      const ballots = await this.getBallots();
      const remainingBallots = ballots.filter((b) => !deletedVoterIds.has(b.voter_id));
      await this.saveBallots(remainingBallots);
    }

    const list = await this.getPimpinanList();
    const filtered = list.filter((p) => p.id !== id);
    safeSetItem(LOCAL_STORAGE_KEYS.PIMPINAN, JSON.stringify(filtered));

    // 6. Hitung ulang perolehan suara formatur agar tetap sinkron
    await this.syncVotesWithVoters();
  }

  /**
   * Mengubah jumlah pemilih utusan untuk sebuah Asal Pimpinan
   * Jika jumlah dinaikkan: membuat akun pemilih baru secara otomatis
   * Jika jumlah diturunkan: menghapus pemilih yang belum memilih sesuai selisih
   */
  async adjustVoterCountForPimpinan(pimpinanId: string, targetCount: number): Promise<void> {
    const safeTarget = Math.max(0, Math.floor(Number(targetCount)));
    const pimpinanList = await this.getPimpinanList();
    const pimpinan = pimpinanList.find((p) => p.id === pimpinanId);
    if (!pimpinan) return;

    // Simpan kuota baru pada data pimpinan
    await this.updatePimpinan(pimpinanId, { voter_quota: safeTarget });

    const voters = await this.getVoters();
    const currentPimpinanVoters = voters.filter((v) => v.pimpinan_id === pimpinanId);
    const currentCount = currentPimpinanVoters.length;

    if (safeTarget > currentCount) {
      // Tambah akun pemilih baru sesuai kekurangan kuota
      const needed = safeTarget - currentCount;
      const cleanCode = formatPimpinanUserIdPrefix(pimpinan.code);
      const existingIds = new Set(voters.map((v) => v.user_id.toUpperCase()));
      let seq = currentCount;
      for (let i = 1; i <= needed; i++) {
        seq += 1;
        let userId = `${cleanCode}-${String(seq).padStart(3, '0')}`;
        while (existingIds.has(userId)) {
          seq += 1;
          userId = `${cleanCode}-${String(seq).padStart(3, '0')}`;
        }
        existingIds.add(userId);
        await this.createVoter({
          user_id: userId,
          name: `Utusan ${pimpinan.name} #${seq}`,
          position: 'Peserta Utusan',
          pimpinan_id: pimpinanId,
          passwordPlain: 'pemilih123',
        });
      }
    } else if (safeTarget < currentCount) {
      // Hapus hanya akun yang belum menggunakan hak suara
      const unvoted = currentPimpinanVoters.filter((v) => !v.has_voted);
      const toRemoveCount = currentCount - safeTarget;
      const toRemove = unvoted.slice(-toRemoveCount);
      for (const voter of toRemove) {
        await this.deleteVoter(voter.id);
      }
    }
  }

  // --- SUPABASE STORAGE UNTUK FOTO FORMATUR ---
  async uploadFormaturPhoto(file: File): Promise<string> {
    const compressedBlob = await compressImageToBlob(file, {
      maxWidth: 600,
      maxHeight: 750,
      quality: 0.78,
    });

    const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const filePath = `candidates/formatur-${uniqueSuffix}.jpg`;

    const { error: uploadErr } = await supabase.storage
      .from(FORMATUR_PHOTO_BUCKET)
      .upload(filePath, compressedBlob, {
        contentType: 'image/jpeg',
        cacheControl: '31536000',
        upsert: false,
      });

    if (uploadErr) {
      const msg = String(uploadErr.message || '').toLowerCase();
      if (
        msg.includes('bucket') ||
        msg.includes('not found') ||
        msg.includes('row-level security') ||
        msg.includes('policy') ||
        msg.includes('permission') ||
        msg.includes('unauthorized')
      ) {
        throw new Error(
          `Bucket Storage "${FORMATUR_PHOTO_BUCKET}" belum siap atau belum memiliki izin unggah di Supabase. Buka menu Pengaturan -> Lihat & Salin Skrip SQL Supabase (Bagian 9) lalu jalankan di SQL Editor Supabase.`
        );
      }
      throw new Error(`Gagal mengunggah foto ke Supabase Storage: ${uploadErr.message}`);
    }

    const { data: urlData } = supabase.storage
      .from(FORMATUR_PHOTO_BUCKET)
      .getPublicUrl(filePath);

    if (!urlData?.publicUrl || isBase64DataUrl(urlData.publicUrl)) {
      throw new Error('Gagal mendapatkan URL publik foto dari Supabase Storage.');
    }

    return urlData.publicUrl;
  }

  async deleteFormaturPhotoFromStorage(photoUrl?: string | null): Promise<void> {
    if (!photoUrl) return;
    const marker = `/storage/v1/object/public/${FORMATUR_PHOTO_BUCKET}/`;
    const markerIdx = photoUrl.indexOf(marker);
    if (markerIdx === -1) return;

    const rawPath = photoUrl.slice(markerIdx + marker.length).split('?')[0];
    if (!rawPath) return;

    try {
      await supabase.storage.from(FORMATUR_PHOTO_BUCKET).remove([decodeURIComponent(rawPath)]);
    } catch (err) {
      console.warn('Best-effort cleanup photo storage skipped:', err);
    }
  }

  // --- CALON FORMATUR ---
  async getFormatursSummary(): Promise<Formatur[]> {
    const localOrtomMap = getLocalFormaturOrtomMap();
    try {
      let { data, error }: { data: any; error: any } = await supabase
        .from('formaturs')
        .select(FORMATUR_SUMMARY_COLS_WITH_ORTOM)
        .order('number', { ascending: true });

      if (error && isMissingColumnError(error)) {
        ({ data, error } = await supabase
          .from('formaturs')
          .select(FORMATUR_SUMMARY_COLS_BASE)
          .order('number', { ascending: true }));
      }

      if (!error && data) {
        this.isSupabaseReady = true;
        return sortFormatursByOrtomAndNumber(
          data.map((f: any) => {
            const decoded = decodeDbFormatur(f.number, f.ortom ?? localOrtomMap[f.id]);
            return {
              id: f.id,
              number: decoded.number,
              name: f.name,
              ortom: decoded.ortom,
              photo_url: '',
              vision: '',
              mission: '',
              bio: '',
              votes_count: f.votes_count || 0,
            };
          })
        );
      }
    } catch (e) {
      console.warn('Fallback to local formaturs summary:', e);
    }

    const cached = localStorage.getItem(LOCAL_STORAGE_KEYS.FORMATURS);
    if (cached) {
      try {
        const list: Formatur[] = JSON.parse(cached);
        return sortFormatursByOrtomAndNumber(
          list.map((f) => {
            const decoded = decodeDbFormatur(f.number, f.ortom ?? localOrtomMap[f.id]);
            return {
              ...f,
              number: decoded.number,
              ortom: decoded.ortom,
            };
          })
        );
      } catch {}
    }

    return [...INITIAL_FORMATURS];
  }

  async getFormaturs(): Promise<Formatur[]> {
    const localOrtomMap = getLocalFormaturOrtomMap();
    try {
      let { data, error }: { data: any; error: any } = await supabase
        .from('formaturs')
        .select(FORMATUR_FULL_COLS_WITH_ORTOM)
        .order('number', { ascending: true });

      if (error && isMissingColumnError(error)) {
        ({ data, error } = await supabase
          .from('formaturs')
          .select(FORMATUR_FULL_COLS_NO_ORTOM)
          .order('number', { ascending: true }));
      }

      if (error && isMissingPhotoMetaColumnError(error)) {
        ({ data, error } = await supabase
          .from('formaturs')
          .select(FORMATUR_FULL_COLS_MINIMAL)
          .order('number', { ascending: true }));
      }

      if (!error && data) {
        this.isSupabaseReady = true;
        const mapped = sortFormatursByOrtomAndNumber(
          data.map((f: any) => {
            const decoded = decodeDbFormatur(f.number, f.ortom ?? localOrtomMap[f.id]);
            return {
              ...f,
              number: decoded.number,
              ortom: decoded.ortom,
            };
          })
        );
        safeSetItem(LOCAL_STORAGE_KEYS.FORMATURS, JSON.stringify(mapped));
        return mapped;
      }
    } catch (e) {
      console.warn('Fallback to local formaturs:', e);
    }

    const cached = localStorage.getItem(LOCAL_STORAGE_KEYS.FORMATURS);
    if (cached) {
      try {
        const list: Formatur[] = JSON.parse(cached);
        return sortFormatursByOrtomAndNumber(
          list.map((f) => {
            const decoded = decodeDbFormatur(f.number, f.ortom ?? localOrtomMap[f.id]);
            return {
              ...f,
              number: decoded.number,
              ortom: decoded.ortom,
            };
          })
        );
      } catch {}
    }
    localStorage.setItem(LOCAL_STORAGE_KEYS.FORMATURS, JSON.stringify(INITIAL_FORMATURS));
    return [...INITIAL_FORMATURS];
  }

  private async tryInsertFormatur(payload: Record<string, any>): Promise<{ data: any; error: any }> {
    let res: { data: any; error: any } =
      'ortom' in payload
        ? await supabase.from('formaturs').insert(payload).select(FORMATUR_FULL_COLS_WITH_ORTOM).single()
        : await supabase.from('formaturs').insert(payload).select(FORMATUR_FULL_COLS_NO_ORTOM).single();
    if (res.error && isMissingPhotoMetaColumnError(res.error)) {
      const { photo_position: _pos, photo_scale: _scale, ...withoutPhotoMeta } = payload;
      res = await supabase
        .from('formaturs')
        .insert(withoutPhotoMeta)
        .select(FORMATUR_FULL_COLS_MINIMAL)
        .single();
    }
    return res;
  }

  private async tryUpdateFormatur(id: string, supabaseColumns: Record<string, any>) {
    let { error } = await supabase.from('formaturs').update(supabaseColumns).eq('id', id);
    if (error && isMissingPhotoMetaColumnError(error)) {
      const { photo_position: _pos, photo_scale: _scale, ...withoutPhotoMeta } = supabaseColumns;
      if (Object.keys(withoutPhotoMeta).length > 0) {
        ({ error } = await supabase.from('formaturs').update(withoutPhotoMeta).eq('id', id));
      } else {
        error = null;
      }
    }
    return error;
  }

  async createFormatur(item: Omit<Formatur, 'id' | 'votes_count' | 'created_at'>): Promise<Formatur> {
    if (isBase64DataUrl(item.photo_url)) {
      throw new Error(
        'Foto kandidat tidak boleh disimpan sebagai Base64 di database. Silakan unggah foto ke Supabase Storage atau gunakan URL gambar.'
      );
    }

    const ortom = normalizeOrtom(item.ortom);
    const displayNumber = Math.max(1, Math.floor(Number(item.number) || 1));

    // Validasi duplikat hanya dalam Ortom yang sama (tanpa mengunduh seluruh foto)
    const existingFormaturs = await this.getFormatursSummary();
    const duplicateInOrtom = existingFormaturs.find(
      (f) => getFormaturOrtom(f) === ortom && Number(f.number) === displayNumber
    );
    if (duplicateInOrtom) {
      throw new Error(
        `Nomor urut ${displayNumber} sudah digunakan oleh "${duplicateInOrtom.name}" pada Ortom ${ORTOM_META[ortom].name}.`
      );
    }

    const payload = {
      number: displayNumber,
      name: item.name.trim(),
      ortom,
      photo_url: item.photo_url || '',
      photo_position: item.photo_position || '50% 20%',
      photo_scale: item.photo_scale || 1.0,
      vision: item.vision.trim(),
      mission: item.mission.trim(),
      bio: item.bio?.trim() || '',
      votes_count: 0,
    };

    let res = await this.tryInsertFormatur(payload);

    // Jika kolom `ortom` belum ada di Supabase, encode ortom ke kolom `number`
    if (res.error && isMissingColumnError(res.error)) {
      const { data: rawRows } = await supabase.from('formaturs').select('number');
      const usedRawNumbers = new Set((rawRows || []).map((r: any) => Number(r.number)));
      const encodedNumber = encodeDbNumberWithoutOrtomColumn(ortom, displayNumber, usedRawNumbers);
      const { ortom: _o, ...withoutOrtom } = payload;
      res = await this.tryInsertFormatur({
        ...withoutOrtom,
        number: encodedNumber,
      });
    } else if (res.error && isUniqueViolationError(res.error)) {
      const { data: rawRows } = await supabase.from('formaturs').select('number');
      const usedRawNumbers = new Set((rawRows || []).map((r: any) => Number(r.number)));
      const fallbackDbNumber = encodeFallbackDbNumber(ortom, displayNumber, usedRawNumbers);
      res = await this.tryInsertFormatur({
        ...payload,
        number: fallbackDbNumber,
      });
    }

    if (res.error) {
      throw new Error(formatSupabaseError(res.error, 'formaturs'));
    }

    if (res.data?.id) {
      setLocalFormaturOrtom(res.data.id, ortom);
    }

    this.isSupabaseReady = true;
    return { ...res.data, number: displayNumber, ortom };
  }

  async updateFormatur(id: string, updates: Partial<Formatur>): Promise<void> {
    if (!isValidUuid(id)) {
      throw new Error('ID formatur belum tersinkron dengan Supabase. Silakan muat ulang halaman.');
    }

    if (updates.photo_url !== undefined && isBase64DataUrl(updates.photo_url)) {
      throw new Error(
        'Foto kandidat tidak boleh disimpan sebagai Base64 di database. Silakan unggah ulang foto agar tersimpan ke Supabase Storage.'
      );
    }

    const existingFormaturs = await this.getFormatursSummary();
    const currentItem = existingFormaturs.find((f) => f.id === id);
    const nextOrtom =
      updates.ortom !== undefined
        ? normalizeOrtom(updates.ortom)
        : currentItem
        ? getFormaturOrtom(currentItem)
        : 'IPM';
    const nextDisplayNumber =
      updates.number !== undefined
        ? Math.max(1, Math.floor(Number(updates.number) || 1))
        : currentItem?.number;

    if (nextDisplayNumber !== undefined) {
      const duplicateInOrtom = existingFormaturs.find(
        (f) =>
          f.id !== id &&
          getFormaturOrtom(f) === nextOrtom &&
          Number(f.number) === nextDisplayNumber
      );
      if (duplicateInOrtom) {
        throw new Error(
          `Nomor urut ${nextDisplayNumber} sudah digunakan oleh "${duplicateInOrtom.name}" pada Ortom ${ORTOM_META[nextOrtom].name}.`
        );
      }
    }

    let previousPhotoUrl: string | undefined;
    if (updates.photo_url !== undefined) {
      const { data: prevRow } = await supabase
        .from('formaturs')
        .select('photo_url')
        .eq('id', id)
        .maybeSingle();
      previousPhotoUrl = prevRow?.photo_url || undefined;
    }

    const { id: _id, created_at: _ca, ...supabaseColumns } = updates as any;
    if (updates.ortom !== undefined) {
      supabaseColumns.ortom = nextOrtom;
    }
    if ((updates.number !== undefined || updates.ortom !== undefined) && nextDisplayNumber !== undefined) {
      supabaseColumns.number = nextDisplayNumber;
    }

    let error = await this.tryUpdateFormatur(id, supabaseColumns);

    if (error && isMissingColumnError(error)) {
      const { ortom: _o, ...withoutOrtom } = supabaseColumns;
      if ((updates.ortom !== undefined || updates.number !== undefined) && nextDisplayNumber !== undefined) {
        const { data: rawRows } = await supabase.from('formaturs').select('id, number');
        const usedRawNumbers = new Set(
          (rawRows || [])
            .filter((r: any) => r.id !== id)
            .map((r: any) => Number(r.number))
        );
        withoutOrtom.number = encodeDbNumberWithoutOrtomColumn(nextOrtom, nextDisplayNumber, usedRawNumbers);
      }
      if (Object.keys(withoutOrtom).length > 0) {
        error = await this.tryUpdateFormatur(id, withoutOrtom);
      } else {
        error = null;
      }
    } else if (error && isUniqueViolationError(error) && nextDisplayNumber !== undefined) {
      const { data: rawRows } = await supabase.from('formaturs').select('id, number');
      const usedRawNumbers = new Set(
        (rawRows || [])
          .filter((r: any) => r.id !== id)
          .map((r: any) => Number(r.number))
      );
      const fallbackDbNumber = encodeFallbackDbNumber(nextOrtom, nextDisplayNumber, usedRawNumbers);
      error = await this.tryUpdateFormatur(id, {
        ...supabaseColumns,
        number: fallbackDbNumber,
      });
    }

    if (error) {
      throw new Error(formatSupabaseError(error, 'formaturs'));
    }

    if (
      updates.photo_url !== undefined &&
      previousPhotoUrl &&
      previousPhotoUrl !== updates.photo_url
    ) {
      await this.deleteFormaturPhotoFromStorage(previousPhotoUrl);
    }

    if (updates.ortom !== undefined) {
      setLocalFormaturOrtom(id, nextOrtom);
    }

    this.isSupabaseReady = true;
  }

  async deleteFormatur(id: string): Promise<void> {
    let oldPhotoUrl: string | undefined;
    if (isValidUuid(id)) {
      const { data: existingRow } = await supabase
        .from('formaturs')
        .select('photo_url')
        .eq('id', id)
        .maybeSingle();
      oldPhotoUrl = existingRow?.photo_url || undefined;

      const { error } = await supabase.from('formaturs').delete().eq('id', id);
      if (error) {
        throw new Error(formatSupabaseError(error, 'formaturs'));
      }
      this.isSupabaseReady = true;
      await this.deleteFormaturPhotoFromStorage(oldPhotoUrl);
    }

    removeLocalFormaturOrtom(id);
    const cached = localStorage.getItem(LOCAL_STORAGE_KEYS.FORMATURS);
    if (cached) {
      try {
        const list: Formatur[] = JSON.parse(cached);
        const filtered = list.filter((f) => f.id !== id);
        safeSetItem(LOCAL_STORAGE_KEYS.FORMATURS, JSON.stringify(filtered));
      } catch {}
    }
  }

  // --- LIGHTWEIGHT EXACT COUNTS (0-BYTE HEAD QUERIES) ---
  async getExactVotesCount(): Promise<number | null> {
    try {
      const { count, error } = await supabase
        .from('votes')
        .select('id', { count: 'exact', head: true });
      if (!error && typeof count === 'number') {
        this.isSupabaseReady = true;
        return count;
      }
    } catch {}
    return null;
  }

  async getVotersVoteCounts(): Promise<{ totalVoters: number; votedCount: number } | null> {
    try {
      const [totalRes, votedRes] = await Promise.all([
        supabase.from('voters').select('id', { count: 'exact', head: true }),
        supabase.from('voters').select('id', { count: 'exact', head: true }).eq('has_voted', true),
      ]);
      if (
        !totalRes.error &&
        !votedRes.error &&
        typeof totalRes.count === 'number' &&
        typeof votedRes.count === 'number'
      ) {
        this.isSupabaseReady = true;
        return { totalVoters: totalRes.count, votedCount: votedRes.count };
      }
    } catch {}
    return null;
  }

  // --- PEMILIH / VOTERS ---
  async getVoters(): Promise<Voter[]> {
    const pimpinanList = await this.getPimpinanList();
    const pimpinanMap = new Map(pimpinanList.map((p) => [p.id, p.name]));

    try {
      const pageSize = 1000;
      const allData: any[] = [];
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from('voters')
          .select(VOTER_COLS)
          .order('name', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (error) {
          throw error;
        }

        const pageRows = data || [];
        allData.push(...pageRows);
        if (pageRows.length < pageSize) {
          break;
        }
        offset += pageSize;
      }

      this.isSupabaseReady = true;
      const mapped = allData.map((v: any) => ({
        ...v,
        pimpinan_name: v.pimpinan_id ? pimpinanMap.get(v.pimpinan_id) || 'Tidak Diketahui' : 'Tidak Diketahui',
      }));
      safeSetItem(LOCAL_STORAGE_KEYS.VOTERS, JSON.stringify(mapped));
      return mapped;
    } catch (e) {
      console.warn('Fallback to local voters:', e);
    }

    const cached = localStorage.getItem(LOCAL_STORAGE_KEYS.VOTERS);
    if (cached) {
      try {
        const list: Voter[] = JSON.parse(cached);
        return list.map((v) => ({
          ...v,
          pimpinan_name: v.pimpinan_id ? pimpinanMap.get(v.pimpinan_id) || v.pimpinan_name || '-' : v.pimpinan_name || '-',
        }));
      } catch {}
    }

    localStorage.setItem(LOCAL_STORAGE_KEYS.VOTERS, JSON.stringify(INITIAL_VOTERS));
    return [...INITIAL_VOTERS];
  }

  async createVoter(item: {
    user_id: string;
    name: string;
    position: string;
    pimpinan_id?: string;
    passwordPlain: string;
  }): Promise<Voter> {
    const pwdHash = await hashPassword(item.passwordPlain);
    const cleanPimpinanId = isValidUuid(item.pimpinan_id) ? item.pimpinan_id : null;

    const { data, error } = await supabase
      .from('voters')
      .insert({
        user_id: item.user_id.trim().toUpperCase(),
        name: item.name.trim(),
        position: item.position.trim(),
        pimpinan_id: cleanPimpinanId,
        password_hash: pwdHash,
        has_voted: false,
      })
      .select(VOTER_COLS)
      .single();

    if (error) {
      throw new Error(formatSupabaseError(error, 'voters'));
    }

    this.isSupabaseReady = true;
    return data;
  }

  async createVotersBulk(
    items: Array<{
      user_id: string;
      name: string;
      position: string;
      pimpinan_id?: string;
      passwordPlain: string;
    }>
  ): Promise<Voter[]> {
    if (items.length === 0) return [];

    const rows = await Promise.all(
      items.map(async (item) => {
        const pwdHash = await hashPassword(item.passwordPlain.trim() || 'pemilih123');
        const cleanPimpinanId = isValidUuid(item.pimpinan_id) ? item.pimpinan_id : null;
        return {
          user_id: item.user_id.trim().toUpperCase(),
          name: item.name.trim(),
          position: item.position.trim() || 'Peserta Musyawarah',
          pimpinan_id: cleanPimpinanId,
          password_hash: pwdHash,
          has_voted: false,
        };
      })
    );

    const inserted: Voter[] = [];
    const chunkSize = 100;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const { data, error } = await supabase.from('voters').insert(chunk).select(VOTER_COLS);
      if (error) {
        throw new Error(formatSupabaseError(error, 'voters'));
      }
      if (data) {
        inserted.push(...data);
      }
    }

    this.isSupabaseReady = true;
    return inserted;
  }

  async updateVoter(
    id: string,
    updates: Partial<Voter> & { newPasswordPlain?: string }
  ): Promise<void> {
    if (!isValidUuid(id)) {
      throw new Error('ID pemilih belum tersinkron dengan Supabase. Silakan muat ulang halaman.');
    }

    const toUpdate: any = { ...updates };
    if (updates.newPasswordPlain && updates.newPasswordPlain.trim().length > 0) {
      toUpdate.password_hash = await hashPassword(updates.newPasswordPlain.trim());
    }
    delete toUpdate.newPasswordPlain;
    delete toUpdate.pimpinan_name;
    delete toUpdate.id;
    delete toUpdate.created_at;

    if ('pimpinan_id' in toUpdate) {
      toUpdate.pimpinan_id = isValidUuid(toUpdate.pimpinan_id) ? toUpdate.pimpinan_id : null;
    }

    const { error } = await supabase.from('voters').update(toUpdate).eq('id', id);
    if (error) {
      throw new Error(formatSupabaseError(error, 'voters'));
    }

    this.isSupabaseReady = true;
  }

  // --- SURAT SUARA / BALLOTS REKAPITULASI REAL-TIME ---
  async getBallots(): Promise<BallotRecord[]> {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEYS.VOTES);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return [];
  }

  async saveBallots(ballots: BallotRecord[]): Promise<void> {
    safeSetItem(LOCAL_STORAGE_KEYS.VOTES, JSON.stringify(ballots));
  }

  async syncVotesWithVoters(): Promise<{ formaturs: Formatur[]; totalVotes: number }> {
    const localOrtomMap = getLocalFormaturOrtomMap();
    try {
      const formatursQuery = async () => {
        let res: { data: any; error: any } = await supabase
          .from('formaturs')
          .select(FORMATUR_VOTE_SYNC_COLS_WITH_ORTOM)
          .order('number', { ascending: true });
        if (res.error && isMissingColumnError(res.error)) {
          res = await supabase
            .from('formaturs')
            .select(FORMATUR_VOTE_SYNC_COLS_BASE)
            .order('number', { ascending: true });
        }
        return res;
      };

      const fetchAllVotes = async (): Promise<Array<{ formatur_id: string }>> => {
        const pageSize = 1000;
        const allVotes: Array<{ formatur_id: string }> = [];
        let offset = 0;
        while (true) {
          const { data, error } = await supabase
            .from('votes')
            .select('formatur_id')
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1);
          if (error) throw error;
          const rows = (data || []) as Array<{ formatur_id: string }>;
          allVotes.push(...rows);
          if (rows.length < pageSize) break;
          offset += pageSize;
        }
        return allVotes;
      };

      const [votedCountRes, formatursRes, allSupaVotes] = await Promise.all([
        supabase.from('voters').select('id', { count: 'exact', head: true }).eq('has_voted', true),
        formatursQuery(),
        fetchAllVotes(),
      ]);

      if (!votedCountRes.error && !formatursRes.error && formatursRes.data) {
        this.isSupabaseReady = true;
        const supaFormaturs: Formatur[] = sortFormatursByOrtomAndNumber(
          (formatursRes.data || []).map((f: any) => {
            const decoded = decodeDbFormatur(f.number, f.ortom ?? localOrtomMap[f.id]);
            return {
              id: f.id,
              number: decoded.number,
              name: '',
              ortom: decoded.ortom,
              photo_url: '',
              vision: '',
              mission: '',
              bio: '',
              votes_count: f.votes_count || 0,
            };
          })
        );
        let supaVotes = allSupaVotes;

        const votedCount = votedCountRes.count ?? 0;

        // Jika tidak ada pemilih yang berstatus sudah memilih, pastikan tabel votes bersih
        if (votedCount === 0 && supaVotes.length > 0) {
          const { error: cleanErr } = await supabase
            .from('votes')
            .delete()
            .neq('id', '00000000-0000-0000-0000-000000000000');
          if (cleanErr) {
            throw new Error(formatSupabaseError(cleanErr, 'votes'));
          }
          supaVotes = [];
        }

        // Hitung ulang perolehan suara setiap formatur langsung dari seluruh baris tabel votes
        const countsByFormatur = new Map<string, number>();
        for (const v of supaVotes) {
          if (v.formatur_id) {
            countsByFormatur.set(v.formatur_id, (countsByFormatur.get(v.formatur_id) || 0) + 1);
          }
        }

        // Sinkronkan kolom votes_count pada tabel formaturs di Supabase secara paralel jika berbeda
        const updateTasks: Promise<void>[] = [];
        for (const f of supaFormaturs) {
          const actualCount = countsByFormatur.get(f.id) || 0;
          if ((f.votes_count || 0) !== actualCount) {
            f.votes_count = actualCount;
            updateTasks.push(
              (async () => {
                const { error: updErr } = await supabase
                  .from('formaturs')
                  .update({ votes_count: actualCount })
                  .eq('id', f.id);
                if (updErr) {
                  throw new Error(formatSupabaseError(updErr, 'formaturs'));
                }
              })()
            );
          }
        }
        if (updateTasks.length > 0) {
          await Promise.all(updateTasks);
        }

        const totalVotes = supaFormaturs.reduce((acc, f) => acc + (f.votes_count || 0), 0);
        return { formaturs: supaFormaturs, totalVotes };
      }
    } catch (err: any) {
      // Lempar ulang error Supabase bila merupakan error izin/tabel eksplisit saat aksi tulis
      if (err?.message && this.isSupabaseReady) {
        throw err;
      }
      console.warn('Supabase syncVotesWithVoters fallback to local:', err);
    }

    const voters = await this.getVoters();
    let ballots = await this.getBallots();

    // Read formaturs
    let formaturs: Formatur[] = [];
    const cachedFormaturs = localStorage.getItem(LOCAL_STORAGE_KEYS.FORMATURS);
    if (cachedFormaturs) {
      try {
        formaturs = JSON.parse(cachedFormaturs);
      } catch {}
    }
    if (!formaturs || formaturs.length === 0) {
      formaturs = [...INITIAL_FORMATURS];
    }

    // Set of voters who currently have has_voted = true
    const votedVoterIds = new Set(voters.filter((v) => v.has_voted).map((v) => v.id));

    // Keep ONLY ballots belonging to existing voters who are still marked as has_voted
    ballots = ballots.filter((b) => votedVoterIds.has(b.voter_id));

    // For any voter that has has_voted = true but no ballot recorded yet, create deterministic ballot
    const existingBallotVoterIds = new Set(ballots.map((b) => b.voter_id));
    voters.forEach((v, idx) => {
      if (v.has_voted && !existingBallotVoterIds.has(v.id)) {
        const choices: string[] = [];
        for (let i = 0; i < Math.min(7, formaturs.length); i++) {
          const fIdx = (idx + i) % formaturs.length;
          choices.push(formaturs[fIdx].id);
        }
        ballots.push({
          id: `b-auto-${v.id}`,
          voter_id: v.id,
          formatur_ids: choices,
          created_at: v.voted_at || new Date().toISOString(),
        });
      }
    });

    await this.saveBallots(ballots);

    // Recalculate votes_count for all formaturs directly from active ballots
    let totalVotes = 0;
    for (const f of formaturs) {
      f.votes_count = ballots.filter((b) => b.formatur_ids.includes(f.id)).length;
      totalVotes += f.votes_count;
    }

    safeSetItem(LOCAL_STORAGE_KEYS.FORMATURS, JSON.stringify(formaturs));
    return { formaturs, totalVotes };
  }

  async resetAllVotes(): Promise<void> {
    const { error: delVotesErr } = await supabase
      .from('votes')
      .delete()
      .neq('id', '00000000-0000-0000-0000-000000000000');
    if (delVotesErr) {
      throw new Error(formatSupabaseError(delVotesErr, 'votes'));
    }

    const { error: resetVotersErr } = await supabase
      .from('voters')
      .update({ has_voted: false, voted_at: null })
      .neq('id', '00000000-0000-0000-0000-000000000000');
    if (resetVotersErr) {
      throw new Error(formatSupabaseError(resetVotersErr, 'voters'));
    }

    const { error: resetFormatursErr } = await supabase
      .from('formaturs')
      .update({ votes_count: 0 })
      .neq('id', '00000000-0000-0000-0000-000000000000');
    if (resetFormatursErr) {
      throw new Error(formatSupabaseError(resetFormatursErr, 'formaturs'));
    }

    this.isSupabaseReady = true;

    const voters = await this.getVoters();
    for (const v of voters) {
      v.has_voted = false;
      v.voted_at = null;
    }
    safeSetItem(LOCAL_STORAGE_KEYS.VOTERS, JSON.stringify(voters));
    await this.saveBallots([]);
    await this.syncVotesWithVoters();
  }

  async deleteVoter(id: string): Promise<void> {
    if (isValidUuid(id)) {
      const { error } = await supabase.from('voters').delete().eq('id', id);
      if (error) {
        throw new Error(formatSupabaseError(error, 'voters'));
      }
      this.isSupabaseReady = true;
    }

    const list = await this.getVoters();
    const filtered = list.filter((v) => v.id !== id);
    localStorage.setItem(LOCAL_STORAGE_KEYS.VOTERS, JSON.stringify(filtered));

    // Remove ballot for this voter
    const ballots = await this.getBallots();
    const remaining = ballots.filter((b) => b.voter_id !== id);
    await this.saveBallots(remaining);
    await this.syncVotesWithVoters();
  }

  async resetVoterStatus(id: string): Promise<void> {
    if (!isValidUuid(id)) {
      throw new Error('ID pemilih tidak valid (bukan UUID Supabase). Silakan muat ulang data dari database.');
    }

    // Ambil data pemilih terlebih dahulu (untuk mengetahui voted_at bila tabel votes tidak memakai voter_id)
    const { data: existingVoter, error: fetchVoterErr } = await supabase
      .from('voters')
      .select('id, has_voted, voted_at')
      .eq('id', id)
      .maybeSingle();

    if (fetchVoterErr) {
      throw new Error(formatSupabaseError(fetchVoterErr, 'voters'));
    }

    // 1. Hapus data suara pemilih di tabel votes (berdasarkan voter_id jika kolom tersedia)
    const { error: deleteVoteErr } = await supabase
      .from('votes')
      .delete()
      .eq('voter_id', id);

    const isMissingVoterIdCol =
      deleteVoteErr?.code === '42703' ||
      deleteVoteErr?.code === 'PGRST204' ||
      deleteVoteErr?.message?.toLowerCase().includes('voter_id');

    if (deleteVoteErr && !isMissingVoterIdCol) {
      throw new Error(formatSupabaseError(deleteVoteErr, 'votes'));
    }

    // Jika tabel votes tidak memiliki kolom voter_id (secret ballot), hapus baris votes milik sesi vote tersebut via cast_at = voted_at
    if (isMissingVoterIdCol && existingVoter?.voted_at) {
      const { error: deleteByTimeErr } = await supabase
        .from('votes')
        .delete()
        .eq('cast_at', existingVoter.voted_at);
      if (deleteByTimeErr) {
        throw new Error(formatSupabaseError(deleteByTimeErr, 'votes'));
      }
    }

    // 2. Perbarui status has_voted menjadi false (dan kosongkan voted_at) pada tabel voters
    let { data: updatedVoter, error: updateVoterErr } = await supabase
      .from('voters')
      .update({ has_voted: false, voted_at: null })
      .eq('id', id)
      .select('id')
      .maybeSingle();

    if (updateVoterErr && updateVoterErr.message?.includes('voted_at')) {
      ({ data: updatedVoter, error: updateVoterErr } = await supabase
        .from('voters')
        .update({ has_voted: false })
        .eq('id', id)
        .select('id')
        .maybeSingle());
    }

    if (updateVoterErr) {
      throw new Error(formatSupabaseError(updateVoterErr, 'voters'));
    }

    if (!updatedVoter) {
      throw new Error('Data pemilih tidak ditemukan atau gagal direset di database Supabase.');
    }

    this.isSupabaseReady = true;

    const ballots = await this.getBallots();
    const remaining = ballots.filter((b) => b.voter_id !== id);
    await this.saveBallots(remaining);

    // 3. Hitung ulang dan sinkronkan perolehan suara pada tabel formaturs di Supabase
    await this.syncVotesWithVoters();
  }

  // --- STATISTIK ---
  async getStats(): Promise<VoteStats> {
    const [voters, pimpinan, formaturs] = await Promise.all([
      this.getVoters(),
      this.getPimpinanList(),
      this.getFormatursSummary(),
    ]);

    const totalVoters = voters.length;
    const votedCount = voters.filter((v) => v.has_voted).length;
    const notVotedCount = totalVoters - votedCount;
    const participationPercentage = totalVoters > 0 ? Math.round((votedCount / totalVoters) * 100) : 0;
    const totalVotesCount = formaturs.reduce((acc, f) => acc + (f.votes_count || 0), 0);

    return {
      totalVoters,
      totalPimpinan: pimpinan.length,
      totalFormaturs: formaturs.length,
      votedCount,
      notVotedCount,
      participationPercentage,
      totalVotesCount,
    };
  }

  // --- VOTING AUTHENTICATION & SUBMISSION ---
  async voterLogin(userId: string, passwordPlain: string): Promise<{ success: boolean; voter?: Voter; message: string }> {
    const cleanUserId = userId.trim().toUpperCase();
    const pwdHash = await hashPassword(passwordPlain.trim());

    // 1. Try Supabase first
    if (this.isSupabaseReady !== false) {
      try {
        const { data, error } = await supabase
          .from('voters')
          .select(`${VOTER_COLS}, pimpinan_asal(name)`)
          .ilike('user_id', cleanUserId)
          .maybeSingle();

        if (!error && data) {
          this.isSupabaseReady = true;
          if (data.password_hash === pwdHash) {
            const voter: Voter = {
              id: data.id,
              user_id: data.user_id,
              name: data.name,
              position: data.position,
              pimpinan_id: data.pimpinan_id,
              pimpinan_name: (data as any).pimpinan_asal?.name || 'Utusan Pimpinan',
              password_hash: data.password_hash,
              has_voted: data.has_voted,
              voted_at: data.voted_at,
              created_at: data.created_at,
            };
            return { success: true, voter, message: 'Login berhasil!' };
          } else {
            return { success: false, message: 'Password salah. Silakan coba kembali.' };
          }
        }
      } catch (err) {
        console.error('Supabase voter login error, fallback to local:', err);
      }
    }

    // 2. Fallback to local voters
    const voters = await this.getVoters();
    const voter = voters.find((v) => v.user_id.toUpperCase() === cleanUserId);

    if (!voter) {
      return { success: false, message: 'User ID tidak terdaftar dalam DPT!' };
    }

    if (voter.password_hash !== pwdHash) {
      return { success: false, message: 'Password yang Anda masukkan salah!' };
    }

    return { success: true, voter, message: 'Login berhasil!' };
  }

  /**
   * Cast Vote (Mendukung pemilihan berjenjang per Ortom: IPM -> HW -> TS)
   * Enforces per-Ortom quota & single-vote validation at service and database level
   */
  async submitVote(voterId: string, formaturIds: string[]): Promise<{ success: boolean; message: string }> {
    const [settings, formaturs] = await Promise.all([this.getSettings(), this.getFormatursSummary()]);
    const activeOrtoms = getActiveOrtoms(formaturs);
    const formaturMap = new Map(formaturs.map((f) => [f.id, f]));
    const uniqueIds = Array.from(new Set(formaturIds));

    if (uniqueIds.length !== formaturIds.length) {
      return {
        success: false,
        message: 'Pilihan calon formatur tidak boleh duplikat!',
      };
    }

    let totalRequired = 0;
    for (const ortom of activeOrtoms) {
      const req = getEffectiveRequiredChoicesForOrtom(formaturs, settings, ortom);
      totalRequired += req;
      const selectedForOrtom = uniqueIds.filter((id) => {
        const cand = formaturMap.get(id);
        return cand && getFormaturOrtom(cand) === ortom;
      });
      if (selectedForOrtom.length !== req) {
        return {
          success: false,
          message: `Anda harus memilih tepat ${req} calon formatur untuk ${ORTOM_META[ortom].name}!`,
        };
      }
    }

    if (uniqueIds.length !== totalRequired) {
      return {
        success: false,
        message: `Total formatur yang harus dipilih adalah ${totalRequired} calon!`,
      };
    }

    // Directly submit to Supabase when voterId is a Supabase UUID
    if (isValidUuid(voterId)) {
      const canUseLegacyRpc =
        !this.settingsUsesPackedChoices &&
        activeOrtoms.length === 1 &&
        activeOrtoms[0] === 'IPM' &&
        uniqueIds.length === (settings.max_formatur_choices || 7);

      if (canUseLegacyRpc) {
        const { data, error } = await supabase.rpc('submit_ballot', {
          p_voter_id: voterId,
          p_formatur_ids: uniqueIds,
        });

        if (!error && data) {
          this.isSupabaseReady = true;
          if (data.success) {
            return { success: true, message: data.message };
          }
          return { success: false, message: data.message };
        }

        const isMissingRpc =
          error?.code === 'PGRST202' ||
          error?.code === '42883' ||
          error?.message?.toLowerCase().includes('could not find the function');

        if (!isMissingRpc && error) {
          return { success: false, message: formatSupabaseError(error, 'votes') };
        }
      }

      const voteTimestamp = new Date().toISOString();
      const { data: lockedVoter, error: updateVoterErr } = await supabase
        .from('voters')
        .update({ has_voted: true, voted_at: voteTimestamp })
        .eq('id', voterId)
        .eq('has_voted', false)
        .select('id')
        .maybeSingle();

      if (updateVoterErr) {
        return { success: false, message: formatSupabaseError(updateVoterErr, 'voters') };
      }

      if (!lockedVoter) {
        const { data: voterCheck, error: checkErr } = await supabase
          .from('voters')
          .select('has_voted')
          .eq('id', voterId)
          .maybeSingle();
        if (checkErr) {
          return { success: false, message: formatSupabaseError(checkErr, 'voters') };
        }
        if (voterCheck?.has_voted) {
          return { success: false, message: 'Anda sudah menggunakan hak suara sebelumnya!' };
        }
        return { success: false, message: 'Data pemilih tidak ditemukan di database!' };
      }

      const voteInserts = uniqueIds.map((fId) => ({ formatur_id: fId, cast_at: voteTimestamp }));
      const { error: insertVotesErr } = await supabase.from('votes').insert(voteInserts);
      if (insertVotesErr) {
        await supabase
          .from('voters')
          .update({ has_voted: false, voted_at: null })
          .eq('id', voterId);
        return { success: false, message: formatSupabaseError(insertVotesErr, 'votes') };
      }

      // Hitung jumlah suara akurat langsung dari tabel votes untuk tiap kandidat terpilih (bebas race condition)
      const batchSize = 10;
      for (let i = 0; i < uniqueIds.length; i += batchSize) {
        const batch = uniqueIds.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (fId) => {
            const { count, error: countErr } = await supabase
              .from('votes')
              .select('id', { count: 'exact', head: true })
              .eq('formatur_id', fId);

            if (!countErr && typeof count === 'number') {
              await supabase
                .from('formaturs')
                .update({ votes_count: count })
                .eq('id', fId);
            } else {
              const { data: curr } = await supabase
                .from('formaturs')
                .select('votes_count')
                .eq('id', fId)
                .single();
              if (curr) {
                await supabase
                  .from('formaturs')
                  .update({ votes_count: (curr.votes_count || 0) + 1 })
                  .eq('id', fId);
              }
            }
          })
        );
      }

      this.isSupabaseReady = true;
      return { success: true, message: 'Suara Anda berhasil dicatat, terima kasih telah berpartisipasi' };
    }

    // Local Storage Voting Execution
    const voters = await this.getVoters();
    const voter = voters.find((v) => v.id === voterId);

    if (!voter) {
      return { success: false, message: 'Data pemilih tidak ditemukan!' };
    }

    if (voter.has_voted) {
      return { success: false, message: 'Anda sudah menggunakan hak suara!' };
    }

    // Update voter status
    voter.has_voted = true;
    voter.voted_at = new Date().toISOString();
    localStorage.setItem(LOCAL_STORAGE_KEYS.VOTERS, JSON.stringify(voters));

    // Record ballot and sync formaturs dynamically
    const ballots = await this.getBallots();
    const remaining = ballots.filter((b) => b.voter_id !== voterId);
    remaining.push({
      id: `b-${voterId}-${Date.now()}`,
      voter_id: voterId,
      formatur_ids: formaturIds,
      created_at: voter.voted_at,
    });
    await this.saveBallots(remaining);
    await this.syncVotesWithVoters();

    return {
      success: true,
      message: 'Suara Anda berhasil dicatat, terima kasih telah berpartisipasi',
    };
  }
}

export const dbService = new DBService();
