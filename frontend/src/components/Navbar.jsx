import React, { useState } from 'react';
import {
  Home,
  Calendar,
  Users,
  Music,
  HeartHandshake,
  Sliders,
  Bell,
  Building2,
  LogOut,
  Moon,
  Sun,
  Smartphone,
  Monitor,
  Laptop,
  ChevronRight,
  MessageCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import { isWhatsAppHubAdmin } from '../utils/whatsappHubAdmin';

export default function Navbar({
  currentTab,
  setTab,
  user,
  theme,
  platform = 'web',
  setPlatform,
  onToggleTheme,
  onLogout,
}) {
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const showIsaacWhatsApp = isWhatsAppHubAdmin(user);

  const mainTabs = [
    { id: 'home', label: 'Feed', fullLabel: 'Overview & Feed', icon: Home },
    { id: 'services', label: 'Services', fullLabel: 'Services & Plans', icon: Calendar },
    { id: 'songbook', label: 'SongBook', fullLabel: 'SongBook & Chords', icon: Music },
    { id: 'ministries', label: 'Ministries', fullLabel: 'Ministries & Teams', icon: HeartHandshake },
    { id: 'people', label: 'Directory', fullLabel: 'People Directory', icon: Users },
  ];

  const isAdminUser = String(user?.role || '').toLowerCase() === 'admin';

  const adminTabs = [
    ...(isAdminUser ? [{ id: 'approvals', label: 'Approvals', icon: ShieldCheck }] : []),
    ...(showIsaacWhatsApp ? [{ id: 'whatsapp', label: 'WhatsApp Hub', icon: MessageCircle }] : []),
    { id: 'positions', label: 'Positions & Roles', icon: Sliders },
    { id: 'notifications', label: 'Audit Log', icon: Bell },
    { id: 'church', label: 'Organization Settings', icon: Building2 },
  ];

  const sectionTitles = {
    home: 'Community Feed',
    services: 'Service Plans',
    songbook: 'Stage & SongBook',
    ministries: 'Ministries & Teams',
    groups: 'Ministries & Teams',
    people: 'People Directory',
    approvals: 'Admin Approvals',
    whatsapp: 'WhatsApp Hub',
    positions: 'Positions & Roles',
    notifications: 'Activity Log',
    church: 'Organization',
  };

  const handleSelectTab = (tabId) => {
    setTab(tabId);
    setIsSheetOpen(false);
  };

  // =========================================================================
  // 1. IPHONE (iOS Human Interface Guidelines)
  // =========================================================================
  if (platform === 'ios') {
    return (
      <>
        {/* Top Cupertino Frosted Navigation Bar */}
        <header className="sticky top-0 z-40 ios-frosted-nav select-none pt-[env(safe-area-inset-top,0px)]">
          <div className="h-12 px-4 flex items-center justify-between">
            {/* Left: App Identity */}
            <div
              className="flex items-center gap-2 cursor-pointer ios-tap-active"
              onClick={() => handleSelectTab('home')}
            >
              <div className="h-7 w-7 rounded-lg overflow-hidden bg-white/90 p-0.5 shadow-xs border border-black/10 dark:border-white/10">
                <img
                  src="/churchflow-logo.png"
                  alt="ChurchFlow"
                  className="h-full w-full object-contain"
                  onError={(e) => {
                    e.target.style.display = 'none';
                  }}
                />
              </div>
              <span className="text-[15px] font-bold tracking-tight text-zinc-900 dark:text-white">
                ChurchFlow
              </span>
            </div>

            {/* Center: iOS Title */}
            <div className="absolute inset-x-20 text-center pointer-events-none">
              <span className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 truncate block">
                {sectionTitles[currentTab] || 'ChurchFlow'}
              </span>
            </div>

            {/* Right: User Profile & iOS Action Sheet Trigger */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setIsSheetOpen(true)}
                className="h-7 w-7 rounded-full bg-zinc-200/80 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 flex items-center justify-center font-bold text-[11px] ios-tap-active cursor-pointer border border-black/5 dark:border-white/10"
                aria-label="Account Settings"
              >
                {(user?.name || 'U').slice(0, 2).toUpperCase()}
              </button>
            </div>
          </div>

          {/* Sub-header Segmented Control for Directory on iPhone */}
          {(currentTab === 'people' || currentTab === 'positions' || currentTab === 'notifications' || currentTab === 'church') && (
            <div className="px-4 pb-2">
              <div className="ios-segmented-control flex items-center gap-0.5 text-[12px] font-medium">
                {[
                  { id: 'people', label: 'People' },
                  { id: 'positions', label: 'Roles' },
                  { id: 'notifications', label: 'Activity' },
                  { id: 'church', label: 'Org' },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => handleSelectTab(item.id)}
                    className={`flex-1 py-1 rounded-[8px] transition-all ios-tap-active ${
                      currentTab === item.id
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs font-semibold'
                        : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </header>

        {/* Bottom Cupertino Frosted Tab Bar */}
        <nav
          className="fixed bottom-0 inset-x-0 z-40 ios-frosted-tabbar select-none pt-1.5 pb-[calc(env(safe-area-inset-bottom,0px)+0.2rem)]"
          aria-label="Cupertino Tab Bar"
        >
          <div className="max-w-md mx-auto grid grid-cols-5 h-12">
            {mainTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive =
                currentTab === tab.id ||
                (tab.id === 'ministries' && currentTab === 'groups') ||
                (tab.id === 'people' &&
                  ['people', 'positions', 'notifications', 'church'].includes(currentTab));
              return (
                <button
                  key={tab.id}
                  onClick={() => handleSelectTab(tab.id)}
                  className={`flex flex-col items-center justify-center cursor-pointer ios-tap-active transition-colors ${
                    isActive
                      ? 'text-[#c89b3c] dark:text-[#f3b55a]'
                      : 'text-zinc-400 dark:text-zinc-500'
                  }`}
                >
                  <Icon
                    className={`w-[22px] h-[22px] ${
                      isActive ? 'stroke-[2.4]' : 'stroke-[1.8]'
                    }`}
                  />
                  <span className="text-[10px] font-medium tracking-tight mt-0.5 leading-none">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* iOS Cupertino Slide-up Sheet */}
        {isSheetOpen && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-xs transition-opacity animate-fade-in">
            <div
              className="w-full max-w-lg bg-white dark:bg-[#12141c] rounded-t-[24px] shadow-2xl p-4 pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] ios-inset-group border-t border-black/10 dark:border-white/10"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Drag Indicator Pill */}
              <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto mb-4" />

              <div className="flex items-center justify-between px-2 mb-3">
                <div>
                  <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                    {user?.name || 'Account'}
                  </h3>
                  <p className="text-xs text-zinc-500 capitalize">
                    {user?.role || 'Volunteer'} • Jesus My Rock
                  </p>
                </div>
                <button
                  onClick={() => setIsSheetOpen(false)}
                  className="p-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Grouped Inset Menu */}
              <div className="space-y-1 my-3 bg-zinc-50 dark:bg-zinc-900/60 rounded-2xl p-1.5 border border-black/[0.04] dark:border-white/[0.06]">
                {showIsaacWhatsApp && (
                  <button
                    onClick={() => handleSelectTab('whatsapp')}
                    className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-white dark:hover:bg-zinc-800 text-xs font-semibold text-emerald-700 dark:text-emerald-400 ios-tap-active"
                  >
                    <span className="flex items-center gap-2">
                      <MessageCircle className="w-4 h-4 text-emerald-500" />
                      WhatsApp Messenger Hub
                    </span>
                    <ChevronRight className="w-4 h-4 text-zinc-400" />
                  </button>
                )}

                <button
                  onClick={() => handleSelectTab('church')}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-white dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200 ios-tap-active"
                >
                  <span className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-zinc-400" />
                    Organization Settings
                  </span>
                  <ChevronRight className="w-4 h-4 text-zinc-400" />
                </button>

                <button
                  onClick={() => handleSelectTab('notifications')}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-white dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200 ios-tap-active"
                >
                  <span className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-zinc-400" />
                    Activity & Audit Log
                  </span>
                  <ChevronRight className="w-4 h-4 text-zinc-400" />
                </button>
              </div>

              {/* Platform Switcher & Theme */}
              <div className="my-3 p-3 bg-zinc-50 dark:bg-zinc-900/60 rounded-2xl border border-black/[0.04] dark:border-white/[0.06]">
                <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-2">
                  Preview Design Mode
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-xs font-semibold">
                  {[
                    { id: 'ios', label: 'iPhone', icon: Smartphone },
                    { id: 'android', label: 'Android', icon: Smartphone },
                    { id: 'web', label: 'Web', icon: Monitor },
                  ].map((p) => {
                    const PIcon = p.icon;
                    return (
                      <button
                        key={p.id}
                        onClick={() => {
                          setPlatform(p.id);
                          localStorage.setItem('churchflow_platform', p.id);
                          setIsSheetOpen(false);
                        }}
                        className={`flex items-center justify-center gap-1.5 py-2 rounded-xl transition-all ${
                          platform === p.id
                            ? 'bg-[#c89b3c] text-white shadow-xs'
                            : 'bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        <PIcon className="w-3.5 h-3.5" />
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-2 mt-4">
                <button
                  onClick={onToggleTheme}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-2 ios-tap-active"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  {theme === 'dark' ? 'Light Theme' : 'Dark Theme'}
                </button>
                <button
                  onClick={onLogout}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 text-xs font-semibold flex items-center justify-center gap-2 ios-tap-active"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // =========================================================================
  // 2. ANDROID (Material 3 Minimalist Mobile & Tablet)
  // =========================================================================
  if (platform === 'android') {
    return (
      <>
        {/* Top Material 3 App Bar */}
        <header className="sticky top-0 z-40 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 shadow-2xs select-none pt-[env(safe-area-inset-top,0px)]">
          <div className="h-14 px-4 flex items-center justify-between">
            <div
              className="flex items-center gap-3 cursor-pointer"
              onClick={() => handleSelectTab('home')}
            >
              <div className="h-8 w-8 rounded-lg bg-zinc-900 p-0.5 flex items-center justify-center overflow-hidden border border-zinc-300 dark:border-zinc-700">
                <img
                  src="/churchflow-logo.png"
                  alt="Logo"
                  className="h-full w-full object-contain bg-white"
                />
              </div>
              <div>
                <span className="text-sm font-bold text-zinc-950 dark:text-white block leading-tight">
                  ChurchFlow
                </span>
                <span className="text-[11px] text-zinc-500 block leading-tight">
                  {sectionTitles[currentTab] || 'Worship Management'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={onToggleTheme}
                className="p-2 rounded-full text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                title="Toggle Theme"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                onClick={() => setIsSheetOpen(true)}
                className="h-8 w-8 rounded-full bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 flex items-center justify-center font-bold text-xs"
              >
                {(user?.name || 'U').slice(0, 2).toUpperCase()}
              </button>
            </div>
          </div>
        </header>

        {/* Bottom Material 3 Navigation Bar with Indicator Pills */}
        <nav
          className="fixed bottom-0 inset-x-0 z-40 android-nav-bar select-none pt-1 pb-[calc(env(safe-area-inset-bottom,0px)+0.25rem)]"
          aria-label="Material Bottom Navigation"
        >
          <div className="max-w-md mx-auto grid grid-cols-5 h-14">
            {mainTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive =
                currentTab === tab.id ||
                (tab.id === 'ministries' && currentTab === 'groups') ||
                (tab.id === 'people' &&
                  ['people', 'positions', 'notifications', 'church'].includes(currentTab));
              return (
                <button
                  key={tab.id}
                  onClick={() => handleSelectTab(tab.id)}
                  className="flex flex-col items-center justify-center cursor-pointer transition-all"
                >
                  <div
                    className={`flex items-center justify-center transition-all ${
                      isActive
                        ? 'android-pill-active'
                        : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span
                    className={`text-[11px] mt-1 ${
                      isActive
                        ? 'font-bold text-zinc-950 dark:text-white'
                        : 'text-zinc-500 font-medium'
                    }`}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Android Material Bottom Sheet */}
        {isSheetOpen && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50">
            <div
              className="w-full max-w-lg bg-white dark:bg-zinc-900 rounded-t-2xl p-4 pb-8 shadow-2xl border-t border-zinc-200 dark:border-zinc-800"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-12 h-1 bg-zinc-300 dark:bg-zinc-700 rounded-full mx-auto mb-4" />
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                    {user?.name}
                  </h3>
                  <p className="text-xs text-zinc-500">{user?.role} • Jesus My Rock</p>
                </div>
                <button
                  onClick={() => setIsSheetOpen(false)}
                  className="p-1 rounded-full text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-1 mb-4">
                {adminTabs.map((t) => {
                  const TIcon = t.icon;
                  return (
                    <button
                      key={t.id}
                      onClick={() => handleSelectTab(t.id)}
                      className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                    >
                      <span className="flex items-center gap-3">
                        <TIcon className="w-4 h-4 text-zinc-500" />
                        {t.label}
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-400" />
                    </button>
                  );
                })}
              </div>

              {/* Design Mode Switcher */}
              <div className="mb-4 p-3 bg-zinc-100 dark:bg-zinc-800 rounded-xl">
                <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider block mb-2">
                  Switch Design Mode
                </span>
                <div className="grid grid-cols-3 gap-2 text-xs font-semibold">
                  {[
                    { id: 'ios', label: 'iPhone' },
                    { id: 'android', label: 'Android' },
                    { id: 'web', label: 'Web' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setPlatform(p.id);
                        localStorage.setItem('churchflow_platform', p.id);
                        setIsSheetOpen(false);
                      }}
                      className={`py-2 rounded-lg ${
                        platform === p.id
                          ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                          : 'bg-white dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                onClick={onLogout}
                className="w-full py-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 text-xs font-semibold flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" /> Sign Out
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  // =========================================================================
  // 3. WEB (Desktop Workspace & Studio Architecture)
  // =========================================================================
  return (
    <>
      {/* Desktop Left Architectural Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 lg:left-0 z-40 bg-white dark:bg-slate-900 border-r border-zinc-200 dark:border-slate-800 select-none">
        {/* Brand Header */}
        <div
          onClick={() => handleSelectTab('home')}
          className="h-16 px-5 flex items-center gap-3 border-b border-zinc-200 dark:border-slate-800 cursor-pointer hover:bg-zinc-50/70 dark:hover:bg-slate-800/50 transition-colors"
        >
          <div className="h-8 w-8 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 flex items-center justify-center font-bold text-xs tracking-tight overflow-hidden border border-zinc-800 dark:border-zinc-200">
            <img
              src="/churchflow-logo.png"
              alt="ChurchFlow"
              className="h-full w-full object-contain bg-white p-0.5"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-zinc-950 dark:text-white tracking-tight leading-none truncate">
              ChurchFlow
            </div>
            <div className="text-[11px] text-zinc-500 font-medium mt-1 leading-none truncate">
              Jesus My Rock
            </div>
          </div>
        </div>

        {/* Navigation Sections */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Desktop Workspace">
          <div>
            <div className="px-2.5 mb-1.5 text-[11px] font-medium text-zinc-400 uppercase tracking-wider">
              Workspace
            </div>
            <div className="space-y-0.5">
              {mainTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive =
                  currentTab === tab.id || (tab.id === 'ministries' && currentTab === 'groups');
                return (
                  <button
                    key={tab.id}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 font-semibold shadow-2xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100/80 dark:hover:bg-slate-800/80 font-medium'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{tab.fullLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-2.5 mb-1.5 text-[11px] font-medium text-zinc-400 uppercase tracking-wider">
              Directory & Admin
            </div>
            <div className="space-y-0.5">
              {adminTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = currentTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 font-semibold shadow-2xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100/80 dark:hover:bg-slate-800/80 font-medium'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Platform Preview Switcher (Desktop Footer) */}
        <div className="px-3 py-2 border-t border-zinc-200 dark:border-slate-800 bg-zinc-50/70 dark:bg-slate-900/60">
          <div className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5 px-1">
            Design Preview Mode
          </div>
          <div className="grid grid-cols-3 gap-1 text-[11px] font-medium">
            {[
              { id: 'web', label: 'Web', icon: Laptop },
              { id: 'android', label: 'Android', icon: Smartphone },
              { id: 'ios', label: 'iPhone', icon: Smartphone },
            ].map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  setPlatform(p.id);
                  localStorage.setItem('churchflow_platform', p.id);
                }}
                className={`py-1 px-1 rounded-md text-center transition-all ${
                  platform === p.id
                    ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 font-bold'
                    : 'bg-white dark:bg-slate-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* User Footer */}
        <div className="p-3 border-t border-zinc-200 dark:border-slate-800 bg-zinc-50/50 dark:bg-slate-900/50">
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <button
              onClick={() => handleSelectTab('church')}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
            >
              <div className="w-7 h-7 rounded-full bg-zinc-200 dark:bg-slate-800 text-zinc-800 dark:text-zinc-200 flex items-center justify-center font-bold text-[11px] shrink-0">
                {(user?.name || 'U').slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-900 dark:text-white truncate group-hover:underline">
                  {user?.name || 'Member'}
                </div>
                <div className="text-[11px] text-zinc-500 capitalize truncate">
                  {user?.role || 'Volunteer'}
                </div>
              </div>
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={onToggleTheme}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-slate-800 transition-colors"
                title="Toggle Theme"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                onClick={onLogout}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Small Screen Web Header (when browser width is reduced on desktop/laptop) */}
      <header
        className="lg:hidden sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-zinc-200 dark:border-slate-800 select-none"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="px-4 h-13 flex items-center justify-between">
          <div
            className="flex items-center gap-2.5 cursor-pointer"
            onClick={() => handleSelectTab('home')}
          >
            <div className="h-7 w-7 rounded-md bg-zinc-900 p-0.5 flex items-center justify-center overflow-hidden border border-zinc-200">
              <img
                src="/churchflow-logo.png"
                alt="Logo"
                className="h-full w-full object-contain bg-white"
              />
            </div>
            <span className="text-sm font-bold text-zinc-950 dark:text-white tracking-tight">
              ChurchFlow
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onToggleTheme}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              onClick={() => handleSelectTab('church')}
              className="px-2.5 py-1 rounded-full bg-zinc-100 dark:bg-slate-800 border border-zinc-200 dark:border-slate-700 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200"
            >
              {user?.name}
            </button>
            <button
              onClick={onLogout}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-red-600"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Clean Scrollable Section Strip for Web */}
        <div className="flex items-center gap-1 overflow-x-auto px-3 py-1.5 border-t border-zinc-100 dark:border-slate-800 scrollbar-none">
          {[...mainTabs, ...adminTabs].map((tab) => {
            const Icon = tab.icon;
            const isActive =
              currentTab === tab.id || (tab.id === 'ministries' && currentTab === 'groups');
            return (
              <button
                key={tab.id}
                onClick={() => handleSelectTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs whitespace-nowrap transition-colors shrink-0 ${
                  isActive
                    ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 font-semibold'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-slate-800 font-medium'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </header>
    </>
  );
}
