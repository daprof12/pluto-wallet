import { useState, useEffect, useRef } from 'react';
import { Moon, Sun, LogOut, ShieldCheck, UserCheck, ArrowLeft } from 'lucide-react';
import LandingPage from './components/LandingPage';
import WalletOnboarding from './components/WalletOnboarding';
import WalletDashboard from './components/WalletDashboard';
import AdminDashboard from './components/AdminDashboard';
import AdminLogin from './components/AdminLogin';
import UnlockWallet from './components/UnlockWallet';
import TwoFactorAuth from './components/TwoFactorAuth';
import PWAInstallPrompt from './components/PWAInstallPrompt';
import PrivacyPolicy from './components/PrivacyPolicy';
import { initializeAssetConfig } from './utils/assetConfig';
import { useServiceWorker } from './hooks/useServiceWorker';
import { storage, storageSync } from './utils/platform';
import dataService from './utils/dataService';
import transactionService from './utils/transactionService';
import { supabase, isSupabaseConfigured } from './utils/supabaseClient';
import { adminUserService, AdminUser } from './utils/adminUserService';

type View = 'landing' | 'onboarding' | 'wallet' | 'admin' | 'adminLogin' | 'unlock' | '2fa-setup' | '2fa-auth' | 'import-auth' | 'privacy';

function parseViewFromPathname(pathname: string): View | null {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/';
  if (clean === '/') return 'landing';
  if (clean === '/privacy') return 'privacy';
  if (clean === '/admin/login') return 'adminLogin';
  if (clean === '/admin' || clean.startsWith('/admin/')) return 'admin';
  if (clean === '/wallet' || clean.startsWith('/wallet/')) return 'wallet';
  if (clean === '/unlock' || clean === '/login') return 'unlock';
  if (clean === '/onboarding' || clean === '/create-wallet' || clean === '/get-started') return 'onboarding';
  if (clean === '/import-wallet' || clean === '/import-auth') return 'import-auth';
  if (clean === '/2fa-setup') return '2fa-setup';
  if (clean === '/2fa-auth') return '2fa-auth';
  return null;
}

function getPathForView(view: View, currentPathname?: string): string {
  const cleanCurrent = (currentPathname || '').replace(/\/+$/, '') || '/';
  switch (view) {
    case 'landing':
      return '/';
    case 'wallet':
      return cleanCurrent === '/wallet' || cleanCurrent.startsWith('/wallet/') ? cleanCurrent : '/wallet';
    case 'onboarding':
      return '/onboarding';
    case 'unlock':
      return '/unlock';
    case 'import-auth':
      return '/import-wallet';
    case '2fa-setup':
      return '/2fa-setup';
    case '2fa-auth':
      return '/2fa-auth';
    case 'privacy':
      return '/privacy';
    case 'adminLogin':
      return '/admin/login';
    case 'admin':
      return (cleanCurrent === '/admin' || (cleanCurrent.startsWith('/admin/') && cleanCurrent !== '/admin/login'))
        ? cleanCurrent
        : '/admin';
  }
}

export default function App() {
  const [view, setView] = useState<View>(() => {
    try {
      const existingWallet = storageSync.get('pluto_wallet');
      const activeWalletSession = sessionStorage.getItem('pluto_session_active');
      const activeAdminSession = storageSync.get('pluto_admin_session');

      // Check direct URL navigation first so every route resolves to its real page
      if (typeof window !== 'undefined') {
        const routeView = parseViewFromPathname(window.location.pathname);
        if (routeView === 'privacy') return 'privacy';
        if (routeView === 'adminLogin') return 'adminLogin';
        if (routeView === 'admin') return activeAdminSession ? 'admin' : 'adminLogin';
        if (routeView === 'onboarding') return 'onboarding';
        if (routeView === 'unlock') return existingWallet ? 'unlock' : 'onboarding';
        if (routeView === 'wallet') {
          if (existingWallet && activeWalletSession === 'true') return 'wallet';
          return existingWallet ? 'unlock' : 'landing';
        }
        if (routeView === '2fa-setup' || routeView === '2fa-auth' || routeView === 'import-auth') {
          return existingWallet ? routeView : 'onboarding';
        }
        if (routeView === 'landing' && window.location.pathname === '/') {
          // If returning inside the same tab without explicit root click, honor active session unless landing
          const savedView = sessionStorage.getItem('pluto_current_view') as View | null;
          if (savedView === 'landing') return 'landing';
          if (savedView === 'wallet' && existingWallet && activeWalletSession === 'true') return 'wallet';
          return 'landing';
        }
      }

      // Initialize view based on session state
      const savedView = sessionStorage.getItem('pluto_current_view') as View | null;
      if (savedView === 'landing') return 'landing';
      if (savedView === 'admin' && activeAdminSession) return 'admin';
      if (savedView === 'adminLogin') return 'adminLogin';
      if (savedView === 'wallet' && existingWallet && activeWalletSession === 'true') return 'wallet';
      if (savedView === 'unlock' && existingWallet) return 'unlock';
      if (savedView === 'onboarding') return 'onboarding';
      if ((savedView === '2fa-setup' || savedView === '2fa-auth' || savedView === 'import-auth') && existingWallet) {
        return savedView;
      }

      if (existingWallet && activeWalletSession === 'true') return 'wallet';
      if (existingWallet) return 'unlock';
      return 'landing';
    } catch (error) {
      console.error('Error initializing view:', error);
      return 'landing';
    }
  });
  const [darkMode, setDarkMode] = useState(() => {
    const saved = storageSync.get('darkMode');
    return saved !== null ? saved : window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const [walletData, setWalletData] = useState<any>(() => {
    // Initialize wallet data from storage
    return storageSync.get('pluto_wallet') || null;
  });
  const [showingAssetOverview, setShowingAssetOverview] = useState(false);
  const [isWalletUnlocked, setIsWalletUnlocked] = useState(() => {
    // Initialize unlock state from session
    return sessionStorage.getItem('pluto_session_active') === 'true';
  });
  const [isImpersonatingUser, setIsImpersonatingUser] = useState<boolean>(() => {
    return sessionStorage.getItem('pluto_impersonating_user') === 'true';
  });
  const [importWalletData, setImportWalletData] = useState<any>(null); // Temporary storage for import authentication
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [currentAdmin, setCurrentAdmin] = useState<AdminUser | null>(() => adminUserService.getCurrentAdminSession());

  // Capture SSO / target transaction query params synchronously before history.replaceState strips them
  const initialSearchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialSsoTokenRef = useRef<string | null>(initialSearchParams?.get('sso') || null);
  const [pendingTxId, setPendingTxId] = useState<string | null>(() => initialSearchParams?.get('tx') || null);

  // Persist current view to sessionStorage and sync real browser URL path
  useEffect(() => {
    sessionStorage.setItem('pluto_current_view', view);

    if (typeof window === 'undefined' || isInitializing || initialSsoTokenRef.current) {
      return;
    }

    const currentClean = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
    const targetPath = getPathForView(view, currentClean);
    if (currentClean !== targetPath) {
      window.history.pushState({ view }, '', targetPath);
    }
  }, [view, isInitializing]);

  // Handle browser Back / Forward navigation across all Pluto pages
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const routeView = parseViewFromPathname(window.location.pathname);
      if (!routeView) return;
      const activeWalletSession = sessionStorage.getItem('pluto_session_active') === 'true';
      const activeAdminSession = storageSync.get('pluto_admin_session');
      const existingWallet = storageSync.get('pluto_wallet');

      if (routeView === 'admin') {
        setView(activeAdminSession ? 'admin' : 'adminLogin');
      } else if (routeView === 'wallet') {
        if (existingWallet && activeWalletSession) {
          setView('wallet');
        } else if (existingWallet) {
          setView('unlock');
        } else {
          setView('landing');
        }
      } else {
        setView(routeView);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Initialize PWA service worker
  const { isSupported: swSupported, isRegistered: swRegistered } = useServiceWorker();

  // Cloud-First Initialization: Sync with Supabase on app load
  useEffect(() => {
    let isMounted = true;
    initializeAssetConfig();

    async function resolveSsoLogin(): Promise<boolean> {
      const ssoToken = initialSsoTokenRef.current;
      if (!ssoToken || !isSupabaseConfigured()) return false;

      try {
        const { data: kvRow, error: kvErr } = await supabase
          .from('pluto_kv_store')
          .select('value')
          .eq('key', `pluto_sso_${ssoToken}`)
          .maybeSingle();

        if (kvErr || !kvRow?.value) return false;

        const payload = typeof kvRow.value === 'string' ? JSON.parse(kvRow.value) : kvRow.value;
        if (!payload || (payload.expiresAt && Date.now() >= payload.expiresAt)) {
          return false;
        }

        // Look up matched user cleanly (limit(1) prevents PGRST116 errors if duplicate rows exist)
        let matchedUser: any = null;
        if (payload.userId) {
          const { data: byId } = await supabase
            .from('users')
            .select('*')
            .eq('id', payload.userId)
            .limit(1);
          if (Array.isArray(byId) && byId.length > 0) matchedUser = byId[0];
        }
        if (!matchedUser && payload.email) {
          const { data: byEmail } = await supabase
            .from('users')
            .select('*')
            .ilike('email', payload.email)
            .order('created_at', { ascending: false })
            .limit(1);
          if (Array.isArray(byEmail) && byEmail.length > 0) matchedUser = byEmail[0];
        }
        if (!matchedUser && payload.userSnapshot) {
          matchedUser = {
            id: payload.userSnapshot.id || payload.userId,
            email: payload.userSnapshot.email || payload.email,
            full_name: payload.userSnapshot.fullName,
            phone: payload.userSnapshot.phone || '',
            password: payload.userSnapshot.password || '',
            balances: payload.userSnapshot.balances || {},
            addresses: payload.userSnapshot.addresses || {},
            kyc_status: payload.userSnapshot.kyc_status || 'approved',
            blocked: false,
          };
        }

        if (!matchedUser || matchedUser.blocked) return false;

        let matchedWallet: any = null;
        const { data: walletByUid } = await supabase
          .from('wallets')
          .select('*')
          .eq('user_id', matchedUser.id)
          .limit(1);
        if (Array.isArray(walletByUid) && walletByUid.length > 0) {
          matchedWallet = walletByUid[0];
        } else if (matchedUser.email) {
          const { data: walletByEmail } = await supabase
            .from('wallets')
            .select('*')
            .ilike('email', matchedUser.email)
            .limit(1);
          if (Array.isArray(walletByEmail) && walletByEmail.length > 0) {
            matchedWallet = walletByEmail[0];
          }
        }

        const userTxns = await transactionService
          .fetchUserTransactions(matchedUser.id)
          .catch(() => matchedWallet?.transactions || []);

        const mergedBalances = {
          ...(matchedWallet?.balances || {}),
          ...(matchedUser.balances || {})
        };
        if (matchedWallet?.balances) {
          Object.entries(matchedWallet.balances).forEach(([k, v]) => {
            if (v && v !== '0' && (!mergedBalances[k] || mergedBalances[k] === '0')) {
              mergedBalances[k] = v as string;
            }
          });
        }

        const computedWalletId = matchedWallet?.id?.startsWith('wallet_')
          ? matchedWallet.id
          : `wallet_${matchedUser.id?.replace(/^usr_/, '')}`;

        const activeWallet = {
          id: matchedUser.id,
          userId: matchedUser.id,
          walletId: computedWalletId,
          wallet_id: computedWalletId,
          email: matchedUser.email,
          phone: matchedUser.phone || '',
          fullName: matchedUser.full_name || matchedUser.fullName || matchedUser.email?.split('@')[0] || 'User',
          password: matchedUser.password || '',
          balances: mergedBalances,
          addresses: matchedUser.addresses || matchedWallet?.addresses || {},
          transactions: userTxns,
          mnemonic_encrypted: matchedWallet?.mnemonic_encrypted || matchedUser.mnemonic_encrypted || '',
          kyc_status: matchedUser.kyc_status || 'approved',
          kyc_data: matchedUser.kyc_data || {},
          blocked: !!matchedUser.blocked,
          twoFactorAuth: matchedUser.two_factor_auth || matchedWallet?.two_factor_auth || {},
          user_restriction: matchedUser.user_restriction || {},
          customMessage: matchedUser.user_restriction?.customMessage || matchedUser.customMessage || { enabled: false, message: '' },
          created_at: matchedUser.created_at || new Date().toISOString(),
          last_login: new Date().toISOString()
        };

        if (!isMounted) return false;

        // Clear one-time token only after mounted session handoff is confirmed
        initialSsoTokenRef.current = null;
        supabase.from('pluto_kv_store').delete().eq('key', `pluto_sso_${ssoToken}`).then(() => {});

        const activeWalletStr = JSON.stringify(activeWallet);
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('pluto_last_login_email', matchedUser.email);
          localStorage.setItem('pluto_wallet', activeWalletStr);
        }
        dataService.setItem('pluto_wallet', activeWalletStr);
        storage.set('pluto_wallet', activeWallet);
        sessionStorage.setItem('pluto_session_active', 'true');
        sessionStorage.setItem('pluto_current_view', 'wallet');

        const targetWalletPath = payload.txId ? '/wallet/activity' : '/wallet';
        if (typeof window !== 'undefined') {
          window.history.replaceState({ view: 'wallet' }, '', targetWalletPath);
        }

        setWalletData(activeWallet);
        setIsWalletUnlocked(true);
        if (payload.txId) {
          setPendingTxId(payload.txId);
        }
        setView('wallet');
        setIsInitializing(false);

        // Run cloud sync in background so market prices/admin settings remain hydrated
        dataService.initCloudSync().catch(() => {});
        return true;
      } catch (ssoErr) {
        console.warn('[App] SSO auto-login error:', ssoErr);
        return false;
      }
    }

    async function initializeCloud() {
      // Handle XAI -> Pluto SSO auto-login FIRST before blocking on full cloud sync
      const loggedInViaSso = await resolveSsoLogin();
      if (loggedInViaSso || !isMounted) return;

      try {
        console.log('☁️ Connecting and syncing with Supabase database...');
        // Max 3.5s timeout so app never blocks indefinitely
        await Promise.race([
          dataService.initCloudSync(),
          new Promise(resolve => setTimeout(resolve, 3500))
        ]);
        console.log('✅ Supabase cloud sync complete');
      } catch (err) {
        console.warn('⚠️ Cloud sync initialization warning:', err);
      }

      if (!isMounted) return;

      // Update wallet data from synced cloud state
      const syncedWallet = storageSync.get('pluto_wallet');
      if (syncedWallet) {
        setWalletData(syncedWallet);
      }

      const activeWalletSession = sessionStorage.getItem('pluto_session_active');
      const activeAdminSession = storageSync.get('pluto_admin_session');
      const savedView = sessionStorage.getItem('pluto_current_view') as View | null;

      // Direct URL navigation check (preserve explicit routes like /wallet, /onboarding, /unlock, /privacy, /admin)
      if (typeof window !== 'undefined') {
        const routeView = parseViewFromPathname(window.location.pathname);
        if (routeView === 'privacy') {
          setView('privacy');
          setIsInitializing(false);
          return;
        }
        if (routeView === 'admin' || routeView === 'adminLogin') {
          setView(routeView === 'admin' && activeAdminSession ? 'admin' : 'adminLogin');
          setIsInitializing(false);
          return;
        }
        if (routeView === 'onboarding') {
          setView('onboarding');
          setIsInitializing(false);
          return;
        }
        if (routeView === 'unlock') {
          setView(syncedWallet ? 'unlock' : 'onboarding');
          setIsInitializing(false);
          return;
        }
        if (routeView === 'wallet') {
          setView(syncedWallet && activeWalletSession === 'true' ? 'wallet' : (syncedWallet ? 'unlock' : 'landing'));
          setIsInitializing(false);
          return;
        }
      }

      // Restore view according to synced cloud data
      if (savedView === 'admin' && activeAdminSession) {
        setView('admin');
      } else if (savedView === 'adminLogin') {
        setView('adminLogin');
      } else if (savedView === 'wallet' && syncedWallet && activeWalletSession === 'true') {
        setView('wallet');
      } else if (savedView === 'unlock' && syncedWallet) {
        setView('unlock');
      } else if (savedView === 'landing') {
        setView('landing');
      } else if (savedView === 'onboarding') {
        setView('onboarding');
      } else if (syncedWallet && activeWalletSession === 'true') {
        setView('wallet');
      } else if (syncedWallet) {
        setView('unlock');
      } else {
        setView('landing');
      }

      setIsInitializing(false);
    }

    initializeCloud();

    return () => {
      isMounted = false;
    };
  }, []);

  // Log PWA status
  useEffect(() => {
    if (swSupported && swRegistered) {
      console.log('✅ PWA Service Worker registered successfully');
    }
  }, [swSupported, swRegistered]);

  useEffect(() => {
    storage.set('darkMode', darkMode);
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    // Listen for storage changes (when admin updates balance from different tab)
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'pluto_wallet' && e.newValue) {
        try {
          const updatedWallet = JSON.parse(e.newValue);
          setWalletData(updatedWallet);
        } catch {}
      }
    };

    // Listen for custom event (when admin updates balance or realtime triggers update)
    const handleCustomWalletUpdate = ((e: CustomEvent) => {
      const data = e.detail?.walletData || e.detail?.wallet;
      if (data) {
        setWalletData(data);
      }
    }) as EventListener;

    // Listen for generic Supabase Realtime sync updates
    const handlePlutoDataUpdated = ((e: CustomEvent) => {
      if (e.detail && e.detail.key === 'pluto_wallet' && e.detail.value) {
        setWalletData(e.detail.value);
      }
    }) as EventListener;

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('walletDataUpdated', handleCustomWalletUpdate);
    window.addEventListener('walletUpdated', handleCustomWalletUpdate);
    window.addEventListener('pluto_data_updated', handlePlutoDataUpdated);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('walletDataUpdated', handleCustomWalletUpdate);
      window.removeEventListener('walletUpdated', handleCustomWalletUpdate);
      window.removeEventListener('pluto_data_updated', handlePlutoDataUpdated);
    };
  }, []);

  const handleWalletCreated = (data: any) => {
    setWalletData(data);
    storage.set('pluto_wallet', data);
    // Check if 2FA is set up
    if (!data.twoFactorAuth?.enabled) {
      setView('2fa-setup');
    } else {
      setIsWalletUnlocked(true);
      setView('wallet');
    }
  };

  const handleLockWallet = () => {
    // When locking, mark wallet as locked and show unlock screen if wallet exists
    setIsWalletUnlocked(false);
    sessionStorage.removeItem('pluto_session_active');
    if (walletData) {
      setView('unlock');
    } else {
      setView('landing');
    }
  };

  const handleUnlockWallet = (unlockedWallet?: any) => {
    const target = unlockedWallet || walletData;
    if (unlockedWallet) {
      setWalletData(unlockedWallet);
    }
    // After password unlock, check if 2FA is enabled
    if (target?.twoFactorAuth?.enabled) {
      setView('2fa-auth');
    } else {
      setIsWalletUnlocked(true);
      sessionStorage.setItem('pluto_session_active', 'true');
      setView('wallet');
    }
  };

  const handle2FASuccess = () => {
    setIsWalletUnlocked(true);
    sessionStorage.setItem('pluto_session_active', 'true');
    setView('wallet');
  };

  const handle2FABack = () => {
    setView('unlock');
  };

  const handleUpdateWallet = (data: any) => {
    setWalletData(data);
    storage.set('pluto_wallet', data);
  };

  const handleForgotPassword = () => {
    // In production, this would show recovery options
    alert('Recovery options:\\n1. Use your recovery phrase\\n2. Contact support\\n\\nThis is a demo - click OK to return to landing page.');
    setView('landing');
  };

  const handleLogoClick = () => {
    // Navigate to landing page when logo is clicked
    setView('landing');
  };

  const handleImportWalletAuth = (existingWallet: any) => {
    // When importing existing wallet, store it temporarily and redirect to auth
    setImportWalletData(existingWallet);
    setView('import-auth');
  };

  const handleImportAuthSuccess = () => {
    // After successful import authentication, set wallet and unlock
    if (importWalletData) {
      setWalletData(importWalletData);
      setIsWalletUnlocked(true);
      sessionStorage.setItem('pluto_session_active', 'true');
      setView('wallet');
      setImportWalletData(null);
    }
  };

  const handleImportAuthBack = () => {
    // Go back to onboarding and clear temporary import data
    setImportWalletData(null);
    setView('onboarding');
  };

  const handleAdminLogin = () => {
    setCurrentAdmin(adminUserService.getCurrentAdminSession());
    setView('admin');
  };

  const handleAdminLogout = () => {
    // Clear admin session
    adminUserService.clearAdminSession();
    storage.remove('pluto_admin_session');
    setCurrentAdmin(null);
    setIsImpersonatingUser(false);
    sessionStorage.removeItem('pluto_impersonating_user');
    setView('adminLogin');
  };

  const handleAdminLoginAsUser = (user: any) => {
    // Construct valid walletData structure for WalletDashboard
    const userWalletData = {
      id: user.id,
      email: user.email,
      phone: user.phone || '',
      fullName: user.fullName || user.email?.split('@')[0] || 'User',
      mnemonic_encrypted: user.mnemonic_encrypted || btoa('apple banana cherry dog elephant fox grape horse igloo jaguar kangaroo lemon'),
      password: user.password || btoa('User@123'),
      passwordLastChanged: user.passwordLastChanged || user.created_at,
      addresses: user.addresses || {
        BTC: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
        ETH: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
        SOL: '7YpJ5x9nE4kBYmJmGKZhCvXBAPngXzFqPmgvT8KJnKvH',
        BNB: 'bnb136ns6lfw4zs5hg4n85vdthaad7hq5m4gtkgf23',
        USDT: 'TJDENsfBJs4RFETt1X1W8wMDc8M5XnJhCe'
      },
      balances: user.balances || { BTC: '0', ETH: '0', SOL: '0', BNB: '0', USDT: '0.00' },
      transactions: user.transactions || [],
      twoFactorAuth: user.twoFactorAuth || {
        enabled: false,
        preferredMethod: null,
        passcode: null,
        biometricEnabled: false,
        biometricData: null,
        setupDate: null
      },
      failedLoginAttempts: user.failedLoginAttempts || 0,
      accountLocked: user.accountLocked || false,
      kyc_status: user.kyc_status || 'pending',
      kyc_data: user.kyc_data || null,
      blocked: user.blocked || false,
      created_at: user.created_at || new Date().toISOString(),
      last_login: new Date().toISOString()
    };

    setWalletData(userWalletData);
    storage.set('pluto_wallet', userWalletData);
    setIsWalletUnlocked(true);
    sessionStorage.setItem('pluto_session_active', 'true');
    setIsImpersonatingUser(true);
    sessionStorage.setItem('pluto_impersonating_user', 'true');
    setView('wallet');
  };

  const handleExitImpersonation = () => {
    setIsImpersonatingUser(false);
    sessionStorage.removeItem('pluto_impersonating_user');
    setView('admin');
  };

  const handleViewWallet = () => {
    // If wallet is already unlocked, go directly to wallet
    if (isWalletUnlocked) {
      setView('wallet');
    } else {
      // Otherwise, go to unlock screen
      setView('unlock');
    }
  };

  const handleLogout = () => {
    // Lock the wallet and return to landing page
    setIsWalletUnlocked(false);
    sessionStorage.removeItem('pluto_session_active');
    setView('landing');
  };

  const toggleDarkMode = () => setDarkMode(!darkMode);

  return (
    <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors duration-200">
      {isInitializing && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-gray-950 text-white">
          <div className="relative mb-6">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-purple-600 via-pink-600 to-orange-500 flex items-center justify-center shadow-lg shadow-purple-500/30 animate-pulse">
              <ShieldCheck className="w-8 h-8 text-white" />
            </div>
            <div className="absolute -inset-1 rounded-2xl bg-gradient-to-tr from-purple-600 to-pink-600 opacity-40 blur-lg animate-pulse" />
          </div>
          <div className="flex items-center gap-2 mb-2">
            <div className="w-2.5 h-2.5 rounded-full bg-purple-500 animate-ping" />
            <h2 className="text-xl font-bold tracking-wide">Pluto Wallet</h2>
          </div>
          <p className="text-sm text-gray-400">Syncing with database...</p>
        </div>
      )}

      {view === 'landing' && (
        <LandingPage
          onGetStarted={() => setView('onboarding')}
          onAccessWallet={() => setView('unlock')}
          onAdminAccess={() => setView('adminLogin')}
          isLoggedIn={isWalletUnlocked}
          userEmail={walletData?.email || ''}
          onViewWallet={handleViewWallet}
          onLogout={handleLogout}
          onLogoClick={handleLogoClick}
          darkMode={darkMode}
          onToggleDarkMode={toggleDarkMode}
          onPrivacyClick={() => setView('privacy')}
        />
      )}

      {view === 'privacy' && (
        <PrivacyPolicy
          onBack={() => setView('landing')}
          darkMode={darkMode}
        />
      )}

      {view === 'onboarding' && (
        <WalletOnboarding
          onComplete={handleWalletCreated}
          onBack={() => setView('landing')}
          onImportAuth={handleImportWalletAuth}
        />
      )}

      {view === 'unlock' && (
        <UnlockWallet
          walletData={walletData}
          onUnlock={handleUnlockWallet}
          onForgot={handleForgotPassword}
          onCreateNew={() => setView('onboarding')}
          onBackToLanding={() => setView('landing')}
        />
      )}

      {view === 'import-auth' && importWalletData && (
        <UnlockWallet
          walletData={importWalletData}
          onUnlock={handleImportAuthSuccess}
          onForgot={handleForgotPassword}
          onCreateNew={() => setView('onboarding')}
          onBackToLanding={handleImportAuthBack}
          isImporting={true}
        />
      )}

      {view === '2fa-setup' && walletData && (
        <TwoFactorAuth
          walletData={walletData}
          onSuccess={handle2FASuccess}
          onBack={() => setView('onboarding')}
          onSkip={handle2FASuccess}
          onUpdateWallet={handleUpdateWallet}
          isSetup={true}
        />
      )}

      {view === '2fa-auth' && walletData && (
        <TwoFactorAuth
          walletData={walletData}
          onSuccess={handle2FASuccess}
          onBack={handle2FABack}
          onUpdateWallet={handleUpdateWallet}
          isSetup={false}
        />
      )}

      {view === 'wallet' && walletData && (
        <div className="relative min-h-screen">
          {isImpersonatingUser && (
            <div className="sticky top-0 z-50 bg-gradient-to-r from-purple-700 via-indigo-700 to-purple-800 text-white px-4 py-2.5 shadow-lg border-b border-purple-500/40 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="flex h-2.5 w-2.5 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-400"></span>
                </span>
                <p className="text-xs sm:text-sm font-medium flex items-center gap-2">
                  <span className="font-bold uppercase tracking-wider text-amber-300 text-[10px] px-2 py-0.5 rounded-full bg-amber-950/60 border border-amber-500/40">
                    Admin
                  </span>
                  <span>
                    Logged in as <strong className="text-white underline underline-offset-2">{walletData.email}</strong>
                  </span>
                </p>
              </div>
              <button
                onClick={handleExitImpersonation}
                className="flex items-center gap-1.5 bg-white/20 hover:bg-white/30 active:scale-95 text-white text-xs font-semibold px-3 py-1.5 rounded-lg border border-white/30 transition-all shadow-sm cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Return to Admin</span>
              </button>
            </div>
          )}
          <WalletDashboard
            walletData={walletData}
            onLock={handleLockWallet}
            onUpdateWallet={handleUpdateWallet}
            onAssetOverviewChange={setShowingAssetOverview}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onLogoClick={handleLogoClick}
            initialTxId={pendingTxId}
            onInitialTxHandled={() => setPendingTxId(null)}
          />
        </div>
      )}

      {view === 'adminLogin' && (
        <AdminLogin
          onLogin={handleAdminLogin}
          onBack={() => setView('landing')}
          onLogoClick={handleLogoClick}
        />
      )}

      {view === 'admin' && (
        <AdminDashboard
          onBack={handleAdminLogout}
          darkMode={darkMode}
          onToggleDarkMode={toggleDarkMode}
          onLoginAsUser={handleAdminLoginAsUser}
          currentAdmin={currentAdmin}
        />
      )}

      {/* PWA Install Prompt */}
      <PWAInstallPrompt />
    </div>
  );
}