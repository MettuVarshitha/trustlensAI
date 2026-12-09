import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FilePlus2,
  FileSpreadsheet,
  FolderKanban,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  Receipt,
  RefreshCw,
  ScanSearch,
  Settings,
  ShieldCheck,
  User as UserIcon,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import type { DemoStatusResponse, User } from '../types';

export type AdminTab =
  | 'dashboard'
  | 'members'
  | 'images'
  | 'verification'
  | 'accepted'
  | 'rejected'
  | 'pending'
  | 'refunds'
  | 'analytics'
  | 'reports'
  | 'settings';

export type CustomerTab =
  | 'dashboard'
  | 'submit'
  | 'claims'
  | 'refunds'
  | 'notifications'
  | 'profile';

interface NavItem {
  id: string;
  label: string;
  shortLabel?: string;
  icon: React.ElementType;
  badge?: number;
  group?: string;
}

export function AppShell({
  user,
  activeTab,
  onSelectTab,
  onLogout,
  unreadNotifications = 0,
  primaryAction,
  demoStatus,
  onToggleDemoMode,
  onResetDemoData,
  demoActionLoading = false,
  children,
}: {
  user: User;
  activeTab: string;
  onSelectTab: (tab: string) => void;
  onLogout: () => void;
  unreadNotifications?: number;
  primaryAction?: { label: string; onClick: () => void };
  demoStatus?: DemoStatusResponse | null;
  onToggleDemoMode?: (mode: 'demo' | 'live') => void;
  onResetDemoData?: () => void;
  demoActionLoading?: boolean;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [demoExpandedMobile, setDemoExpandedMobile] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    const mql = window.matchMedia('(min-width: 1024px)');
    const onViewportChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileOpen(false);
    };
    if (mql.matches) {
      setMobileOpen(false);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    mql.addEventListener('change', onViewportChange);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      mql.removeEventListener('change', onViewportChange);
    };
  }, [mobileOpen]);

  const adminNav: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard, group: 'Overview' },
    { id: 'analytics', label: 'Analytics', icon: BarChart3, group: 'Overview' },
    { id: 'verification', label: 'AI Verification', shortLabel: 'Verify', icon: ScanSearch, group: 'Claims & Review' },
    { id: 'images', label: 'Uploaded Images', icon: ImageIcon, group: 'Claims & Review' },
    { id: 'pending', label: 'Pending Claims', shortLabel: 'Pending', icon: Clock, group: 'Claims & Review' },
    { id: 'accepted', label: 'Accepted Claims', icon: CheckCircle2, group: 'Claims & Review' },
    { id: 'rejected', label: 'Rejected Claims', icon: XCircle, group: 'Claims & Review' },
    { id: 'refunds', label: 'Refund Management', shortLabel: 'Refunds', icon: Receipt, group: 'Operations' },
    { id: 'members', label: 'Members', icon: Users, group: 'Operations' },
    { id: 'reports', label: 'Reports', icon: FileSpreadsheet, group: 'Operations' },
    { id: 'settings', label: 'Settings', icon: Settings, group: 'Operations' },
  ];

  const customerNav: NavItem[] = [
    { id: 'dashboard', label: 'My Dashboard', shortLabel: 'Home', icon: LayoutDashboard, group: 'Workspace' },
    { id: 'submit', label: 'Submit Claim', shortLabel: 'Submit', icon: FilePlus2, group: 'Workspace' },
    { id: 'claims', label: 'My Claims', shortLabel: 'Claims', icon: FolderKanban, group: 'Workspace' },
    { id: 'refunds', label: 'My Refunds', shortLabel: 'Refunds', icon: Receipt, group: 'Account' },
    {
      id: 'notifications',
      label: 'Notifications',
      shortLabel: 'Alerts',
      icon: Bell,
      badge: unreadNotifications > 0 ? unreadNotifications : undefined,
      group: 'Account',
    },
    { id: 'profile', label: 'My Profile', shortLabel: 'Profile', icon: UserIcon, group: 'Account' },
  ];

  const items = user.role === 'admin' ? adminNav : customerNav;
  const activeItem = items.find((item) => item.id === activeTab) || items[0];

  const groupedItems = items.reduce<Array<{ group: string; items: NavItem[] }>>((acc, item) => {
    const groupName = item.group || 'Navigation';
    const existing = acc.find((g) => g.group === groupName);
    if (existing) {
      existing.items.push(item);
    } else {
      acc.push({ group: groupName, items: [item] });
    }
    return acc;
  }, []);

  const handleNavClick = (id: string) => {
    onSelectTab(id);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Bottom nav configuration for mobile (< lg)
  const customerBottomItems = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'claims', label: 'Claims', icon: FolderKanban },
    { id: 'submit', label: 'Submit', icon: FilePlus2, highlight: true },
    { id: 'refunds', label: 'Refunds', icon: Receipt },
    { id: 'profile', label: 'Profile', icon: UserIcon },
  ];

  const adminPrimaryBottomIds = ['dashboard', 'pending', 'verification', 'refunds'];
  const adminSecondaryActive =
    user.role === 'admin' && !adminPrimaryBottomIds.includes(activeTab);

  const sidebarContent = (
    <div className="flex flex-col h-full tl-glass-sidebar">
      {/* Brand lockup */}
      <div className="h-14 lg:h-16 px-4 lg:px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => handleNavClick('dashboard')}
          className="flex items-center gap-3 min-w-0 cursor-pointer text-left group min-h-[44px]"
        >
          <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center text-white shrink-0 shadow-sm transition-colors group-hover:bg-blue-700">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="font-display font-bold text-base tracking-tight text-slate-900 block leading-none whitespace-nowrap">
              TrustLens AI
            </span>
            <span className="text-[11px] font-medium text-slate-500 block mt-1 whitespace-nowrap">
              {user.role === 'admin' ? 'Admin Console' : 'Customer Portal'}
            </span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav
        className="flex-1 overflow-y-auto overscroll-contain px-3 py-4 space-y-5"
        aria-label="Primary Navigation"
      >
        {groupedItems.map((section) => (
          <div key={section.group} className="space-y-1">
            <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
              {section.group}
            </div>
            {section.items.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`relative w-full min-h-[44px] flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'tl-nav-active'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-blue-600' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="font-mono-tabular text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-blue-100 border border-blue-200 text-blue-700">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Account footer */}
      <div className="p-3 tl-pb-safe lg:pb-3 border-t border-slate-200 space-y-2 shrink-0 bg-slate-50/70">
        <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white border border-slate-200">
          {user.role === 'admin' ? (
            <img
              src="/src/assets/images/admin_profile_avatar_1794929095437.jpg"
              alt={user.full_name}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover shrink-0 border border-slate-200"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 text-xs font-semibold shrink-0">
              {user.full_name
                .split(' ')
                .slice(0, 2)
                .map((n) => n[0])
                .join('')
                .toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-900 truncate">{user.full_name}</div>
            <div className="text-[11px] text-slate-500 truncate capitalize">{user.role} Account</div>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex relative overflow-x-clip">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen z-20">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
            <div
              className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs"
              onClick={() => setMobileOpen(false)}
            />
            <div className="relative w-[280px] max-w-[85vw] h-full z-10 shadow-2xl">
              {sidebarContent}
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 lg:h-16 px-3 sm:px-6 lg:px-8 tl-glass-header sticky top-0 z-30 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden min-w-[44px] min-h-[44px] -ml-1 flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <div className="lg:hidden w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0 shadow-xs">
                <ShieldCheck className="w-3.5 h-3.5" />
              </div>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                  {user.role === 'admin' ? 'Admin Console' : 'Customer Portal'}
                </span>
                <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <h1 className="font-display font-semibold text-sm sm:text-base text-slate-900 truncate tracking-tight">
                  {activeItem.label}
                </h1>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {user.role === 'customer' && (
              <button
                type="button"
                onClick={() => handleNavClick('notifications')}
                className={`relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer transition-colors ${
                  activeTab === 'notifications'
                    ? 'bg-blue-50 border border-blue-200 text-blue-700'
                    : 'tl-btn-secondary'
                }`}
                aria-label={`View notifications${unreadNotifications > 0 ? ` (${unreadNotifications} unread)` : ''}`}
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute top-1 right-1 sm:-top-1 sm:-right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center font-mono-tabular shadow-sm">
                    {unreadNotifications > 99 ? '99+' : unreadNotifications}
                  </span>
                )}
              </button>
            )}
            {primaryAction && (
              <button
                type="button"
                onClick={primaryAction.onClick}
                className="hidden sm:inline-flex tl-btn-primary items-center justify-center min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {primaryAction.label}
              </button>
            )}
          </div>
        </header>

        {/* Admin Demo Mode Banner — compact collapsible on mobile, full inline on sm+ */}
        {user.role === 'admin' && demoStatus && (
          <div
            className={`px-3.5 sm:px-6 lg:px-8 py-2 sm:py-2.5 border-b text-xs ${
              demoStatus.demoModeEnabled
                ? 'bg-blue-50 border-blue-200 text-slate-800'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            {/* Mobile compact row */}
            <div className="sm:hidden space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      demoStatus.demoModeEnabled ? 'bg-blue-600' : 'bg-emerald-600'
                    }`}
                  />
                  <span
                    className={`font-mono-tabular text-[11px] font-semibold truncate ${
                      demoStatus.demoModeEnabled ? 'text-blue-700' : 'text-emerald-700'
                    }`}
                  >
                    {demoStatus.demoModeEnabled
                      ? `Demo Mode (${demoStatus.demoCounts.claims} claims)`
                      : `Live Data (${demoStatus.realCounts.claims} claims)`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDemoExpandedMobile((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 px-2 py-1 min-h-[32px] rounded-lg hover:bg-slate-200/60 cursor-pointer shrink-0"
                  aria-expanded={demoExpandedMobile}
                >
                  <span>{demoExpandedMobile ? 'Hide' : 'Controls'}</span>
                  {demoExpandedMobile ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              {demoExpandedMobile && (
                <div className="pt-1.5 border-t border-slate-200/80 space-y-2">
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {demoStatus.demoModeEnabled
                      ? `Isolated sample dataset (${demoStatus.demoCounts.customers} customers · ${demoStatus.demoCounts.claims} claims · simulated AI reports)`
                      : `Showing real customer submissions (${demoStatus.realCounts.customers} customers · ${demoStatus.realCounts.claims} claims)`}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {onToggleDemoMode && (
                      <button
                        type="button"
                        disabled={demoActionLoading}
                        onClick={() =>
                          onToggleDemoMode(demoStatus.demoModeEnabled ? 'live' : 'demo')
                        }
                        className="tl-btn-secondary min-h-[40px] px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-50 truncate"
                      >
                        {demoStatus.demoModeEnabled
                          ? `Live Data (${demoStatus.realCounts.claims})`
                          : 'Demo Mode'}
                      </button>
                    )}
                    {onResetDemoData && (
                      <button
                        type="button"
                        disabled={demoActionLoading}
                        onClick={onResetDemoData}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white hover:bg-blue-50 text-blue-700 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 shrink-0 ${demoActionLoading ? 'animate-spin' : ''}`}
                        />
                        <span>Reset Demo</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Tablet/Desktop row (preserved) */}
            <div className="hidden sm:flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span
                  className={`font-mono-tabular text-[11px] font-semibold tracking-wide ${
                    demoStatus.demoModeEnabled ? 'text-blue-700' : 'text-emerald-700'
                  }`}
                >
                  {demoStatus.demoModeEnabled ? 'Demo Mode' : 'Live Data Mode'}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-slate-600">
                  {demoStatus.demoModeEnabled
                    ? `Isolated sample dataset (${demoStatus.demoCounts.customers} customers · ${demoStatus.demoCounts.claims} claims · simulated AI reports)`
                    : `Showing real customer submissions (${demoStatus.realCounts.customers} customers · ${demoStatus.realCounts.claims} claims)`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onToggleDemoMode && (
                  <button
                    type="button"
                    disabled={demoActionLoading}
                    onClick={() =>
                      onToggleDemoMode(demoStatus.demoModeEnabled ? 'live' : 'demo')
                    }
                    className="tl-btn-secondary min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {demoStatus.demoModeEnabled
                      ? `Switch to Live Data (${demoStatus.realCounts.claims})`
                      : 'Switch to Demo Mode'}
                  </button>
                )}
                {onResetDemoData && (
                  <button
                    type="button"
                    disabled={demoActionLoading}
                    onClick={onResetDemoData}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-white hover:bg-blue-50 text-blue-700 font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${demoActionLoading ? 'animate-spin' : ''}`} />
                    <span>Reset Demo Data</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {user.role === 'customer' && user.is_demo === 1 && (
          <div className="px-3.5 sm:px-6 lg:px-8 py-2 sm:py-2.5 border-b bg-blue-50 border-blue-200 text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-mono-tabular text-[11px] font-semibold text-blue-700">
              Demo Mode
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="text-slate-700 text-[11px] sm:text-xs leading-snug">
              Sample demonstration account ({user.email}). AI verification and refund records are simulated.
            </span>
          </div>
        )}

        <main className="flex-1 px-3.5 py-4 sm:p-6 lg:p-6 xl:p-8 tl-main-mobile-pad max-w-[1440px] w-full mx-auto min-w-0">
          {children}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar (< lg) */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 tl-mobile-bottom-nav"
      >
        {user.role === 'customer' ? (
          <div className="grid grid-cols-5 items-center h-16 px-1 max-w-lg mx-auto">
            {customerBottomItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              if (item.highlight) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className="flex flex-col items-center justify-center min-h-[48px] gap-0.5 cursor-pointer group"
                  >
                    <span
                      className={`w-10 h-7 rounded-xl flex items-center justify-center transition-colors shadow-xs ${
                        isActive
                          ? 'bg-blue-700 text-white'
                          : 'bg-blue-600 text-white group-active:bg-blue-700'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <span
                      className={`text-[10px] font-semibold leading-none mt-0.5 ${
                        isActive ? 'text-blue-700' : 'text-blue-600'
                      }`}
                    >
                      {item.label}
                    </span>
                  </button>
                );
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center min-h-[48px] gap-1 rounded-xl transition-colors cursor-pointer ${
                    isActive ? 'text-blue-600' : 'text-slate-500 active:text-slate-900'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.25]' : ''}`} />
                  <span className="text-[10px] font-medium leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-5 items-center h-16 px-1 max-w-lg mx-auto">
            {[
              { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
              { id: 'pending', label: 'Pending', icon: Clock },
              { id: 'verification', label: 'Verify', icon: ScanSearch },
              { id: 'refunds', label: 'Refunds', icon: Receipt },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center min-h-[48px] gap-1 rounded-xl transition-colors cursor-pointer ${
                    isActive ? 'text-blue-600' : 'text-slate-500 active:text-slate-900'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.25]' : ''}`} />
                  <span className="text-[10px] font-medium leading-none">{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open full admin menu"
              className={`flex flex-col items-center justify-center min-h-[48px] gap-1 rounded-xl transition-colors cursor-pointer ${
                adminSecondaryActive ? 'text-blue-600' : 'text-slate-500 active:text-slate-900'
              }`}
            >
              <MoreHorizontal className={`w-5 h-5 ${adminSecondaryActive ? 'stroke-[2.25]' : ''}`} />
              <span className="text-[10px] font-medium leading-none">More</span>
            </button>
          </div>
        )}
      </nav>
    </div>
  );
}
