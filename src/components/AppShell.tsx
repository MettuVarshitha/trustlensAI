import React, { useState } from 'react';
import {
  BarChart3,
  Bell,
  CheckCircle2,
  Clock,
  FilePlus2,
  FileSpreadsheet,
  FolderKanban,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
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

  const adminNav: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Overview' },
    { id: 'analytics', label: 'Analytics', icon: BarChart3, group: 'Overview' },
    { id: 'verification', label: 'AI Verification', icon: ScanSearch, group: 'Claims & Forensics' },
    { id: 'images', label: 'Uploaded Images', icon: ImageIcon, group: 'Claims & Forensics' },
    { id: 'pending', label: 'Pending Claims', icon: Clock, group: 'Claims & Forensics' },
    { id: 'accepted', label: 'Accepted Claims', icon: CheckCircle2, group: 'Claims & Forensics' },
    { id: 'rejected', label: 'Rejected Claims', icon: XCircle, group: 'Claims & Forensics' },
    { id: 'refunds', label: 'Refund Management', icon: Receipt, group: 'Operations' },
    { id: 'members', label: 'Members', icon: Users, group: 'Operations' },
    { id: 'reports', label: 'Reports', icon: FileSpreadsheet, group: 'Operations' },
    { id: 'settings', label: 'Settings', icon: Settings, group: 'Operations' },
  ];

  const customerNav: NavItem[] = [
    { id: 'dashboard', label: 'My Dashboard', icon: LayoutDashboard, group: 'Workspace' },
    { id: 'submit', label: 'Submit Claim', icon: FilePlus2, group: 'Workspace' },
    { id: 'claims', label: 'My Claims', icon: FolderKanban, group: 'Workspace' },
    { id: 'refunds', label: 'My Refunds', icon: Receipt, group: 'Account' },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: unreadNotifications > 0 ? unreadNotifications : undefined,
      group: 'Account',
    },
    { id: 'profile', label: 'My Profile', icon: UserIcon, group: 'Account' },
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
  };

  const sidebarContent = (
    <div className="flex flex-col h-full tl-glass-sidebar relative overflow-hidden">
      {/* Subtle vertical ambient glow inside sidebar */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-16 w-60 h-60 rounded-full bg-purple-600/20 blur-3xl"
      />

      {/* Brand lockup */}
      <div className="relative z-10 h-16 px-5 flex items-center justify-between border-b border-purple-400/12 shrink-0">
        <button
          type="button"
          onClick={() => handleNavClick('dashboard')}
          className="flex items-center gap-3 min-w-0 cursor-pointer text-left group"
        >
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-600 border border-purple-300/35 flex items-center justify-center text-white shrink-0 shadow-[0_0_24px_-4px_rgba(168,85,247,0.85)] transition-transform group-hover:scale-[1.03]">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="font-display font-bold text-base tracking-tight text-white block leading-none whitespace-nowrap">
              TrustLens AI
            </span>
            <span className="text-[10px] font-medium text-purple-300/75 tracking-wide block mt-1 whitespace-nowrap">
              {user.role === 'admin' ? 'Admin Console' : 'Customer Portal'}
            </span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-2 rounded-lg text-purple-200/70 hover:text-white hover:bg-purple-500/15 cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="relative z-10 flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Primary Navigation">
        {groupedItems.map((section) => (
          <div key={section.group} className="space-y-1">
            <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-purple-300/50">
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
                  className={`relative w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'tl-nav-active'
                      : 'text-purple-200/70 hover:text-white hover:bg-purple-500/10 border border-transparent'
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-gradient-to-b from-violet-300 via-purple-400 to-fuchsia-400 shadow-[0_0_12px_rgba(192,132,252,0.9)]"
                    />
                  )}
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-colors ${
                        isActive ? 'text-purple-200' : 'text-purple-300/55'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="font-mono-tabular text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-purple-500/25 border border-purple-400/35 text-purple-100">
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
      <div className="relative z-10 p-3 border-t border-purple-400/12 space-y-2 shrink-0">
        <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl tl-surface-inset">
          {user.role === 'admin' ? (
            <img
              src="/src/assets/images/admin_profile_avatar_1794929095437.jpg"
              alt={user.full_name}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover shrink-0 border border-purple-400/35"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600/40 to-fuchsia-600/30 border border-purple-400/40 flex items-center justify-center text-purple-100 text-xs font-semibold shrink-0">
              {user.full_name
                .split(' ')
                .slice(0, 2)
                .map((n) => n[0])
                .join('')
                .toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-white truncate">{user.full_name}</div>
            <div className="text-[11px] text-purple-300/65 truncate capitalize">{user.role} Account</div>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium text-purple-200/70 hover:text-rose-200 hover:bg-rose-500/12 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen text-[#F8F7FF] flex relative">
      {/* Ambient purple glassmorphism light orbs behind main workspace */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden z-0"
      >
        <div className="absolute -top-32 left-[24%] w-[520px] h-[520px] rounded-full bg-violet-600/[0.13] blur-[120px]" />
        <div className="absolute top-[38%] -right-24 w-[440px] h-[440px] rounded-full bg-purple-600/[0.11] blur-[120px]" />
        <div className="absolute -bottom-32 left-[42%] w-[460px] h-[460px] rounded-full bg-fuchsia-700/[0.08] blur-[130px]" />
      </div>

      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen z-20">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#04020B]/80 backdrop-blur-md"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main viewport */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 lg:px-8 tl-glass-header sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl text-purple-200 hover:text-white hover:bg-purple-500/15 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-purple-300/65 hidden sm:inline whitespace-nowrap">
                {user.role === 'admin' ? 'Admin Console' : 'Customer Portal'}
              </span>
              <span className="text-purple-400/35 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-white truncate tracking-tight">
                {activeItem.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {user.role === 'customer' && (
              <button
                type="button"
                onClick={() => handleNavClick('notifications')}
                className="tl-btn-secondary relative p-2.5 rounded-xl cursor-pointer"
                aria-label="View notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 text-white text-[10px] font-bold flex items-center justify-center font-mono-tabular shadow-[0_0_12px_rgba(168,85,247,0.85)]">
                    {unreadNotifications}
                  </span>
                )}
              </button>
            )}
            {primaryAction && (
              <button
                type="button"
                onClick={primaryAction.onClick}
                className="tl-btn-primary px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {primaryAction.label}
              </button>
            )}
          </div>
        </header>

        {user.role === 'admin' && demoStatus && (
          <div
            className={`px-4 sm:px-6 lg:px-8 py-2.5 border-b backdrop-blur-md text-xs flex flex-wrap items-center justify-between gap-3 ${
              demoStatus.demoModeEnabled
                ? 'bg-purple-600/15 border-purple-400/25 text-purple-100'
                : 'bg-[#0D0720]/70 border-purple-400/12 text-purple-100/85'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`font-mono-tabular text-[11px] font-semibold tracking-wide ${
                  demoStatus.demoModeEnabled ? 'text-purple-200' : 'text-emerald-300'
                }`}
              >
                {demoStatus.demoModeEnabled ? 'Demo Mode' : 'Live Data Mode'}
              </span>
              <span aria-hidden="true" className="text-purple-400/40">·</span>
              <span className="text-purple-100/80">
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
                  className="tl-btn-secondary px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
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
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-purple-400/35 bg-purple-500/20 hover:bg-purple-500/30 text-purple-100 font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${demoActionLoading ? 'animate-spin' : ''}`} />
                  <span>Reset Demo Data</span>
                </button>
              )}
            </div>
          </div>
        )}

        {user.role === 'customer' && user.is_demo === 1 && (
          <div className="px-4 sm:px-6 lg:px-8 py-2.5 border-b backdrop-blur-md bg-purple-600/15 border-purple-400/25 text-xs flex flex-wrap items-center gap-2.5">
            <span className="font-mono-tabular text-[11px] font-semibold text-purple-200">
              Demo Mode
            </span>
            <span aria-hidden="true" className="text-purple-400/40">·</span>
            <span className="text-purple-100/85">
              Signed into sample demonstration customer account ({user.email}). AI verification results and refund records shown here are simulated demo data.
            </span>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
