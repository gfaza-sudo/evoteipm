import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { dbService } from '../lib/dbService';
import { hashPassword } from '../lib/supabase';
import { AppSettings, Formatur, PimpinanAsal, UserRole, Voter, VoteStats } from '../types';

interface RefreshOptions {
  syncVotes?: boolean;
}

interface AppContextType {
  role: UserRole;
  adminLoggedIn: boolean;
  currentVoter: Voter | null;
  settings: AppSettings;
  stats: VoteStats | null;
  formaturs: Formatur[];
  pimpinanList: PimpinanAsal[];
  voters: Voter[];
  loading: boolean;
  dbStatus: { connected: boolean; tablesReady: boolean; error?: string };
  // Navigation
  adminActiveTab: 'dashboard' | 'pimpinan' | 'voters' | 'formaturs' | 'results' | 'settings';
  setAdminActiveTab: (tab: 'dashboard' | 'pimpinan' | 'voters' | 'formaturs' | 'results' | 'settings') => void;
  voterActiveView: 'login' | 'profile' | 'ballot';
  setVoterActiveView: (view: 'login' | 'profile' | 'ballot') => void;
  // Auth methods
  loginAdmin: (username: string, passwordPlain: string) => Promise<{ success: boolean; message: string }>;
  logoutAdmin: () => void;
  loginVoter: (userId: string, passwordPlain: string) => Promise<{ success: boolean; message: string }>;
  logoutVoter: () => void;
  // Voting
  castVote: (formaturIds: string[]) => Promise<{ success: boolean; message: string }>;
  // Refresh & updates
  refreshData: (options?: RefreshOptions) => Promise<void>;
  syncLatestVoteCounts: () => Promise<void>;
  updateSettings: (newSettings: Partial<AppSettings>) => Promise<void>;
}

const AppContext = createContext<AppContextType | null>(null);

const STORAGE_KEY_ADMIN_AUTH = 'evote_admin_auth';
const STORAGE_KEY_VOTER_AUTH = 'evote_current_voter';

function computeStats(
  votersList: Voter[],
  pimpinan: PimpinanAsal[],
  formatursList: Formatur[]
): VoteStats {
  const totalVoters = votersList.length;
  const votedCount = votersList.filter((v) => v.has_voted).length;
  const notVotedCount = totalVoters - votedCount;
  const participationPercentage = totalVoters > 0 ? Math.round((votedCount / totalVoters) * 100) : 0;
  const totalVotesCount = formatursList.reduce((acc, f) => acc + (f.votes_count || 0), 0);

  return {
    totalVoters,
    totalPimpinan: pimpinan.length,
    totalFormaturs: formatursList.length,
    votedCount,
    notVotedCount,
    participationPercentage,
    totalVotesCount,
  };
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [role, setRole] = useState<UserRole>('guest');
  const [adminLoggedIn, setAdminLoggedIn] = useState<boolean>(false);
  const [currentVoter, setCurrentVoter] = useState<Voter | null>(null);

  const [settings, setSettings] = useState<AppSettings>({
    org_name: 'Pimpinan Cabang Ikatan Pelajar Muhammadiyah Sepanjang',
    org_logo: 'https://images.unsplash.com/photo-1599305445671-ac291c95aaa9?w=300&auto=format&fit=crop&q=80',
    org_period: 'Periode 2026 - 2028',
    admin_username: 'admin',
    admin_password_hash: '88c5ac40891d2b53180e83ad67104286465af8b548d681240487392da288d057',
    max_formatur_choices: 7,
    max_formatur_choices_ipm: 7,
    max_formatur_choices_hw: 5,
    max_formatur_choices_ts: 5,
  });

  const [stats, setStats] = useState<VoteStats | null>(null);
  const [formaturs, setFormaturs] = useState<Formatur[]>([]);
  const [pimpinanList, setPimpinanList] = useState<PimpinanAsal[]>([]);
  const [voters, setVoters] = useState<Voter[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [dbStatus, setDbStatus] = useState<{ connected: boolean; tablesReady: boolean; error?: string }>({
    connected: false,
    tablesReady: false,
  });

  const [adminActiveTab, setAdminActiveTab] = useState<'dashboard' | 'pimpinan' | 'voters' | 'formaturs' | 'results' | 'settings'>('dashboard');
  const [voterActiveView, setVoterActiveView] = useState<'login' | 'profile' | 'ballot'>('login');
  const lastAdminSyncAtRef = useRef<number>(0);

  const loadGuestData = async () => {
    const [fetchedSettings, summaryFormaturs] = await Promise.all([
      dbService.getSettings(),
      dbService.getFormatursSummary(),
    ]);
    setSettings(fetchedSettings);
    setFormaturs(summaryFormaturs);
  };

  const loadVoterData = async () => {
    const [fetchedSettings, fetchedFormaturs] = await Promise.all([
      dbService.getSettings(),
      dbService.getFormaturs(),
    ]);
    setSettings(fetchedSettings);
    setFormaturs(fetchedFormaturs);
  };

  const loadAdminData = async (syncVotes = false) => {
    const [fetchedSettings, fetchedFormaturs, fetchedPimpinan, fetchedVoters, exactVotesCount] =
      await Promise.all([
        dbService.getSettings(),
        dbService.getFormaturs(),
        dbService.getPimpinanList(),
        dbService.getVoters(),
        dbService.getExactVotesCount(),
      ]);

    let finalFormaturs = fetchedFormaturs;
    const storedVotesSum = fetchedFormaturs.reduce((acc, f) => acc + (f.votes_count || 0), 0);

    if (syncVotes || (exactVotesCount !== null && exactVotesCount !== storedVotesSum)) {
      const synced = await dbService.syncVotesWithVoters();
      const syncedMap = new Map(synced.formaturs.map((f) => [f.id, f.votes_count || 0]));
      finalFormaturs = fetchedFormaturs.map((f) =>
        syncedMap.has(f.id) ? { ...f, votes_count: syncedMap.get(f.id) || 0 } : f
      );
    }

    setSettings(fetchedSettings);
    setFormaturs(finalFormaturs);
    setPimpinanList(fetchedPimpinan);
    setVoters(fetchedVoters);
    setStats(computeStats(fetchedVoters, fetchedPimpinan, finalFormaturs));
    lastAdminSyncAtRef.current = Date.now();

    if (currentVoter) {
      const updatedVoter = fetchedVoters.find((v) => v.id === currentVoter.id);
      if (updatedVoter) {
        setCurrentVoter(updatedVoter);
        sessionStorage.setItem(STORAGE_KEY_VOTER_AUTH, JSON.stringify(updatedVoter));
      }
    }
  };

  const syncLatestVoteCounts = async () => {
    if (Date.now() - lastAdminSyncAtRef.current < 2500) {
      return;
    }
    try {
      const [exactVotesCount, voterCounts, summaryFormaturs] = await Promise.all([
        dbService.getExactVotesCount(),
        dbService.getVotersVoteCounts(),
        dbService.getFormatursSummary(),
      ]);

      const summarySum = summaryFormaturs.reduce((acc, f) => acc + (f.votes_count || 0), 0);
      let latestCountsSource = summaryFormaturs;

      if (exactVotesCount !== null && exactVotesCount !== summarySum) {
        const synced = await dbService.syncVotesWithVoters();
        latestCountsSource = synced.formaturs;
      }

      const countMap = new Map(latestCountsSource.map((f) => [f.id, f.votes_count || 0]));
      const totalVotesCount = latestCountsSource.reduce((acc, f) => acc + (f.votes_count || 0), 0);

      setFormaturs((prev) => {
        if (prev.length === 0) return latestCountsSource;
        return prev.map((f) =>
          countMap.has(f.id) ? { ...f, votes_count: countMap.get(f.id) || 0 } : f
        );
      });

      if (voterCounts) {
        setStats((prev) => {
          const totalVoters = voterCounts.totalVoters;
          const votedCount = voterCounts.votedCount;
          const notVotedCount = Math.max(0, totalVoters - votedCount);
          const participationPercentage =
            totalVoters > 0 ? Math.round((votedCount / totalVoters) * 100) : 0;
          return {
            totalVoters,
            totalPimpinan: prev?.totalPimpinan ?? pimpinanList.length,
            totalFormaturs: latestCountsSource.length || prev?.totalFormaturs || formaturs.length,
            votedCount,
            notVotedCount,
            participationPercentage,
            totalVotesCount,
          };
        });
      }

      lastAdminSyncAtRef.current = Date.now();
    } catch (e) {
      console.error('Error syncing latest vote counts:', e);
    }
  };

  const refreshData = async (options?: RefreshOptions) => {
    try {
      const status = await dbService.initStatus();
      setDbStatus(status);

      if (role === 'voter' && !adminLoggedIn) {
        await loadVoterData();
      } else if (adminLoggedIn || role === 'admin') {
        await loadAdminData(Boolean(options?.syncVotes));
      } else {
        await loadGuestData();
      }
    } catch (e) {
      console.error('Error refreshing data:', e);
    }
  };

  // Initial load (sekali saja saat halaman dibuka, tanpa polling latar belakang)
  useEffect(() => {
    const init = async () => {
      setLoading(true);
      try {
        const status = await dbService.initStatus();
        setDbStatus(status);

        const adminAuth = sessionStorage.getItem(STORAGE_KEY_ADMIN_AUTH) === 'true';
        const savedVoterStr = sessionStorage.getItem(STORAGE_KEY_VOTER_AUTH);

        if (adminAuth) {
          setAdminLoggedIn(true);
          setRole('admin');
          await loadAdminData(false);
        } else if (savedVoterStr) {
          let parsedVoter: Voter | null = null;
          try {
            parsedVoter = JSON.parse(savedVoterStr);
          } catch {}

          if (parsedVoter) {
            setCurrentVoter(parsedVoter);
            setRole('voter');
            setVoterActiveView('profile');
            await loadVoterData();
          } else {
            await loadGuestData();
          }
        } else {
          await loadGuestData();
        }
      } catch (e) {
        console.error('Error initializing app:', e);
      } finally {
        setLoading(false);
      }
    };

    init();
  }, []);

  // Admin login
  const loginAdmin = async (username: string, passwordPlain: string): Promise<{ success: boolean; message: string }> => {
    const currentSettings = await dbService.getSettings();
    const hash = await hashPassword(passwordPlain.trim());
    const isValidUsername =
      username.trim().toLowerCase() === currentSettings.admin_username.trim().toLowerCase();
    const isValidPassword = hash === currentSettings.admin_password_hash;

    if (isValidUsername && isValidPassword) {
      setAdminLoggedIn(true);
      setRole('admin');
      sessionStorage.setItem(STORAGE_KEY_ADMIN_AUTH, 'true');
      await loadAdminData(false);
      return { success: true, message: 'Login Administrator Berhasil!' };
    }

    return { success: false, message: 'Username atau Password Administrator salah!' };
  };

  const logoutAdmin = () => {
    setAdminLoggedIn(false);
    setRole('guest');
    sessionStorage.removeItem(STORAGE_KEY_ADMIN_AUTH);
    setAdminActiveTab('dashboard');
  };

  // Voter login
  const loginVoter = async (userId: string, passwordPlain: string): Promise<{ success: boolean; message: string }> => {
    const result = await dbService.voterLogin(userId, passwordPlain);
    if (result.success && result.voter) {
      setCurrentVoter(result.voter);
      setRole('voter');
      sessionStorage.setItem(STORAGE_KEY_VOTER_AUTH, JSON.stringify(result.voter));
      setVoterActiveView('profile');
      await loadVoterData();
      return { success: true, message: result.message };
    }
    return { success: false, message: result.message };
  };

  const logoutVoter = () => {
    setCurrentVoter(null);
    setRole('guest');
    sessionStorage.removeItem(STORAGE_KEY_VOTER_AUTH);
    setVoterActiveView('login');
  };

  // Submit Ballot
  const castVote = async (formaturIds: string[]): Promise<{ success: boolean; message: string }> => {
    if (!currentVoter) {
      return { success: false, message: 'Sesi pemilih tidak valid.' };
    }

    const result = await dbService.submitVote(currentVoter.id, formaturIds);
    if (result.success) {
      const votedAt = new Date().toISOString();
      const updatedVoter = { ...currentVoter, has_voted: true, voted_at: votedAt };
      setCurrentVoter(updatedVoter);
      sessionStorage.setItem(STORAGE_KEY_VOTER_AUTH, JSON.stringify(updatedVoter));

      const chosenSet = new Set(formaturIds);
      setFormaturs((prev) =>
        prev.map((f) => (chosenSet.has(f.id) ? { ...f, votes_count: (f.votes_count || 0) + 1 } : f))
      );
    }
    return result;
  };

  const updateSettings = async (newSettings: Partial<AppSettings>) => {
    const updated = await dbService.updateSettings(newSettings);
    setSettings(updated);
  };

  return (
    <AppContext.Provider
      value={{
        role,
        adminLoggedIn,
        currentVoter,
        settings,
        stats,
        formaturs,
        pimpinanList,
        voters,
        loading,
        dbStatus,
        adminActiveTab,
        setAdminActiveTab,
        voterActiveView,
        setVoterActiveView,
        loginAdmin,
        logoutAdmin,
        loginVoter,
        logoutVoter,
        castVote,
        refreshData,
        syncLatestVoteCounts,
        updateSettings,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
