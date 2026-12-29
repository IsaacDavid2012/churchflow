import React, { useState, useEffect, lazy, Suspense } from 'react';
import { api, clearAuthTokens, refreshSession } from './api';
import Navbar from './components/Navbar';
import LoginModal from './components/LoginModal';
import ServiceList from './components/ServiceList';
import CreateServiceModal from './components/CreateServiceModal';
import { isWhatsAppHubAdmin } from './components/WhatsAppHub';
import ErrorBoundary from './components/ErrorBoundary';

const ServiceDetail = lazy(() => import('./components/ServiceDetail'));
const PeopleManager = lazy(() => import('./components/PeopleManager'));
const MinistriesManager = lazy(() => import('./components/MinistriesManager'));
const PositionsManager = lazy(() => import('./components/PositionsManager'));
const ChurchProfileManager = lazy(() => import('./components/ChurchProfileManager'));
const UsersManager = lazy(() => import('./components/UsersManager'));
const SongBookManager = lazy(() => import('./components/SongBookManager'));
const NotificationsFeed = lazy(() => import('./components/NotificationsFeed'));
const HomeFeed = lazy(() => import('./components/HomeFeed'));
const WhatsAppHub = lazy(() => import('./components/WhatsAppHub'));
const ApprovalsInbox = lazy(() => import('./components/ApprovalsInbox'));

export function detectPlatform() {
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const p = urlParams.get('platform');
    if (p === 'ios' || p === 'android' || p === 'web') {
      localStorage.setItem('churchflow_platform', p);
      return p;
    }
    const stored = localStorage.getItem('churchflow_platform');
    if (stored) return stored;

    const ua = navigator.userAgent || '';
    if (ua.includes('ChurchFlow-iOS') || /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      return 'ios';
    }
    if (ua.includes('ChurchFlow-Android') || /Android/.test(ua)) {
      return 'android';
    }
  } catch (e) {
    // fallback
  }
  return 'web';
}

export default function App() {
  const [platform, setPlatform] = useState(() => detectPlatform());
  const [user, setUser] = useState(() => {
    try {
      const stored = localStorage.getItem('servesync_user');
      return stored ? JSON.parse(stored) : null;
    } catch (e) {
      return null;
    }
  });
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [currentTab, setCurrentTab] = useState('home'); // 'home', 'services', 'people', 'users', 'groups', 'positions', 'church', 'notifications'
  
  // Services data
  const [services, setServices] = useState([]);
  const [selectedServiceId, setSelectedServiceId] = useState(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem('churchflow_theme') || 'light');
  const [waInitialContact, setWaInitialContact] = useState(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-platform', platform);
  }, [platform]);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
    }
    localStorage.setItem('churchflow_theme', theme);
  }, [theme]);

  function handleToggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }

  useEffect(() => {
    checkAuth();
    const handleLogoutEvent = () => {
      clearAuthTokens();
      setUser(null);
    };
    window.addEventListener('auth-logout', handleLogoutEvent);
    window.handleNativeFileImport = (payload) => {
      if (!payload) return;
      const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
      sessionStorage.setItem('pending_sbp_import', serialized);
      setCurrentTab('songbook');
      window.dispatchEvent(new CustomEvent('churchflow-sbp-import'));
    };
    return () => window.removeEventListener('auth-logout', handleLogoutEvent);
  }, []);

  async function checkAuth() {
    try {
      await refreshSession();
      const res = await api.getMe();
      if (res && res.user) {
        setUser(res.user);
        localStorage.setItem('servesync_user', JSON.stringify(res.user));
      }
      loadServices();
    } catch (err) {
      clearAuthTokens();
      setUser(null);
    } finally {
      setLoadingAuth(false);
    }
  }

  async function loadServices() {
    try {
      const data = await api.getServices();
      setServices(data || []);
    } catch (err) {
      console.error('Failed to load services', err);
    }
  }

  function handleLoginSuccess(loggedInUser) {
    setUser(loggedInUser);
    loadServices();
  }

  function handleLogout() {
    api.logout().catch(() => {});
    clearAuthTokens();
    setUser(null);
  }

  function handleSelectService(serviceId) {
    setSelectedServiceId(serviceId);
  }

  async function handleServiceCreated(newService) {
    await loadServices();
    if (newService?.id) {
      setSelectedServiceId(newService.id);
    }
  }

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-slate-600">
        <div className="animate-spin w-8 h-8 border-2 border-red-600 border-t-transparent rounded-full mr-3"></div>
        <span className="font-semibold text-xs">Initializing ChurchFlow...</span>
      </div>
    );
  }

  if (!user) {
    return <LoginModal onLoginSuccess={handleLoginSuccess} />;
  }

  const sectionTitles = {
    home: 'Overview & Community Feed',
    services: 'Service Plans & Rosters',
    songbook: 'SongBook & Stage Charts',
    people: 'People Directory',
    users: 'User Accounts',
    ministries: 'Ministries & Teams',
    groups: 'Ministries & Teams',
    positions: 'Positions & Roles',
    church: 'Organization Settings',
    notifications: 'Activity & Audit Log',
    whatsapp: 'WhatsApp Messenger Hub',
  };

  const isNativeApp = platform === 'ios' || platform === 'android';
  const canAccessWhatsAppHub = isWhatsAppHubAdmin(user);

  return (
    <div className={`min-h-screen bg-[#fafafa] dark:bg-slate-950 text-zinc-950 dark:text-white flex flex-col ${platform === 'web' ? 'lg:flex-row' : ''} font-sans`}>
      <Navbar
        currentTab={currentTab}
        setTab={(tab) => {
          setCurrentTab(tab);
          setSelectedServiceId(null);
        }}
        user={user}
        theme={theme}
        platform={platform}
        setPlatform={setPlatform}
        onToggleTheme={handleToggleTheme}
        onLogout={handleLogout}
      />

      <div className={`flex-1 ${platform === 'web' ? 'lg:pl-60' : ''} flex flex-col min-w-0`}>
        {/* Desktop Minimalist Top Workspace Bar (Web only) */}
        {platform === 'web' && (
          <div className="hidden lg:flex h-14 px-8 bg-white dark:bg-slate-900 border-b border-zinc-200 dark:border-slate-800 items-center justify-between shrink-0">
            <div className="text-sm font-semibold text-zinc-900 dark:text-white">
              {sectionTitles[currentTab] || 'Workspace'}
            </div>
            <div className="text-xs text-zinc-500">
              Jesus My Rock Church
            </div>
          </div>
        )}

        <main className={`flex-1 max-w-6xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-5 ${
          platform === 'ios'
            ? 'pb-[calc(env(safe-area-inset-bottom,0px)+5.5rem)] pt-1'
            : platform === 'android'
            ? 'pb-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] pt-2'
            : 'pb-16 lg:pb-8'
        }`}>
          <ErrorBoundary onReset={() => { setSelectedServiceId(null); loadServices(); }}>
          <Suspense fallback={<div className="py-16 text-center text-xs text-slate-400">Loading...</div>}>
          {currentTab === 'home' && (
            <HomeFeed
              currentUser={user}
              onNavigateTab={(tab) => {
                setCurrentTab(tab);
                setSelectedServiceId(null);
              }}
            />
          )}

          {currentTab === 'services' && (
            <>
              {selectedServiceId ? (
                <ServiceDetail
                  serviceId={selectedServiceId}
                  onBack={() => {
                    setSelectedServiceId(null);
                    loadServices();
                  }}
                  user={user}
                  onOpenWhatsAppChat={
                    canAccessWhatsAppHub
                      ? (contact) => {
                          setWaInitialContact(contact);
                          setCurrentTab('whatsapp');
                        }
                      : null
                  }
                />
              ) : (
                <ServiceList
                  services={services}
                  onSelectService={handleSelectService}
                  onCreateClick={() => setIsCreateModalOpen(true)}
                  onServiceDeleted={loadServices}
                  currentUser={user}
                />
              )}
            </>
          )}

          {currentTab === 'songbook' && <SongBookManager currentUser={user} />}
          {currentTab === 'people' && <PeopleManager currentUser={user} />}
          {currentTab === 'users' && <UsersManager currentUser={user} />}
          {(currentTab === 'ministries' || currentTab === 'groups') && <MinistriesManager currentUser={user} />}
          {currentTab === 'positions' && <PositionsManager />}
          {currentTab === 'church' && <ChurchProfileManager />}
          {currentTab === 'notifications' && <NotificationsFeed />}
          {currentTab === 'approvals' && String(user?.role || '').toLowerCase() === 'admin' && (
            <ApprovalsInbox />
          )}
          {currentTab === 'whatsapp' && (
            <WhatsAppHub
              currentUser={user}
              services={services}
              initialContact={waInitialContact}
            />
          )}
          </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      <CreateServiceModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onServiceCreated={handleServiceCreated}
      />
    </div>
  );
}
