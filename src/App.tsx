import { useEffect, useState } from 'react';
import { apiGet, apiPost, clearAuthToken, onUnauthorized } from './api/client';
import { AppShell } from './components/AppShell';
import { AuthPage } from './pages/AuthPage';
import { AdminAnalyticsView } from './pages/admin/AdminAnalyticsView';
import { AdminClaimDetailModal } from './pages/admin/AdminClaimDetailModal';
import { AdminClaimsListView } from './pages/admin/AdminClaimsListView';
import { AdminDashboardView } from './pages/admin/AdminDashboardView';
import { AdminImagesView } from './pages/admin/AdminImagesView';
import { AdminMembersView } from './pages/admin/AdminMembersView';
import { AdminRefundsView } from './pages/admin/AdminRefundsView';
import { AdminReportsView } from './pages/admin/AdminReportsView';
import { AdminSettingsView } from './pages/admin/AdminSettingsView';
import { AdminVerificationView } from './pages/admin/AdminVerificationView';
import { CustomerClaimDetailModal } from './pages/customer/CustomerClaimDetailModal';
import { CustomerClaimsView } from './pages/customer/CustomerClaimsView';
import { CustomerDashboardView } from './pages/customer/CustomerDashboardView';
import { CustomerNotificationsView } from './pages/customer/CustomerNotificationsView';
import { CustomerProfileView } from './pages/customer/CustomerProfileView';
import { CustomerRefundsView } from './pages/customer/CustomerRefundsView';
import { SubmitClaimView } from './pages/customer/SubmitClaimView';
import type { DemoStatusResponse, User } from './types';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [refreshTick, setRefreshTick] = useState(0);
  const [inspectClaimId, setInspectClaimId] = useState<number | null>(null);
  const [demoStatus, setDemoStatus] = useState<DemoStatusResponse | null>(null);
  const [demoActionLoading, setDemoActionLoading] = useState(false);

  const fetchSession = async () => {
    try {
      const res = await apiGet<{ user: User | null; unreadNotifications: number }>('/api/auth/me');
      setUser(res.user);
      setUnreadNotifications(res.unreadNotifications || 0);
      if (!res.user) {
        clearAuthToken();
      }
    } catch {
      setUser(null);
      setUnreadNotifications(0);
    } finally {
      setBooting(false);
    }
  };

  const fetchDemoStatus = async () => {
    try {
      const status = await apiGet<DemoStatusResponse>('/api/admin/demo/status');
      setDemoStatus(status);
    } catch {
      setDemoStatus(null);
    }
  };

  useEffect(() => {
    fetchSession();
    return onUnauthorized(() => {
      setUser(null);
      setUnreadNotifications(0);
      setDemoStatus(null);
      setInspectClaimId(null);
      setActiveTab('dashboard');
    });
  }, []);

  useEffect(() => {
    if (user?.role === 'admin') {
      fetchDemoStatus();
    } else {
      setDemoStatus(null);
    }
  }, [user?.id, user?.role]);

  const handleAuthenticated = (loggedUser: User) => {
    setUser(loggedUser);
    setActiveTab('dashboard');
    setInspectClaimId(null);
    fetchSession();
  };

  const handleLogout = async () => {
    try {
      await apiPost('/api/auth/logout');
    } finally {
      clearAuthToken();
      setUser(null);
      setDemoStatus(null);
      setInspectClaimId(null);
      setActiveTab('dashboard');
    }
  };

  const handleToggleDemoMode = async (mode: 'demo' | 'live') => {
    setDemoActionLoading(true);
    try {
      const res = await apiPost<{ status: DemoStatusResponse }>('/api/admin/demo/mode', { mode });
      setDemoStatus(res.status);
      setInspectClaimId(null);
      setRefreshTick((t) => t + 1);
    } catch {
      // Handled gracefully if session expired or request failed
    } finally {
      setDemoActionLoading(false);
    }
  };

  const handleResetDemoData = async () => {
    setDemoActionLoading(true);
    try {
      const res = await apiPost<{ status: DemoStatusResponse }>('/api/admin/demo/reset');
      setDemoStatus(res.status);
      setInspectClaimId(null);
      setRefreshTick((t) => t + 1);
    } catch {
      // Handled gracefully if session expired or request failed
    } finally {
      setDemoActionLoading(false);
    }
  };

  const handleClearDemoData = async () => {
    setDemoActionLoading(true);
    try {
      const res = await apiPost<{ status: DemoStatusResponse }>('/api/admin/demo/clear');
      setDemoStatus(res.status);
      setInspectClaimId(null);
      setRefreshTick((t) => t + 1);
    } catch {
      // Handled gracefully if session expired or request failed
    } finally {
      setDemoActionLoading(false);
    }
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#070412] flex flex-col items-center justify-center gap-4 px-4">
        <div className="w-13 h-13 rounded-2xl bg-gradient-to-br from-violet-600/35 via-purple-600/25 to-fuchsia-600/20 border border-purple-400/40 flex items-center justify-center shadow-[0_0_40px_-6px_rgba(147,51,234,0.75)]">
          <div className="w-5 h-5 rounded-full border-2 border-purple-300/25 border-t-purple-300 animate-spin" />
        </div>
        <div className="text-center space-y-1">
          <div className="font-display text-sm font-semibold text-white tracking-tight">
            TrustLens AI
          </div>
          <div className="text-xs text-purple-200/70">Initializing verification workspace...</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage onAuthenticated={handleAuthenticated} />;
  }

  const refreshData = () => {
    setRefreshTick((t) => t + 1);
    fetchSession();
    if (user.role === 'admin') {
      fetchDemoStatus();
    }
  };

  if (user.role === 'admin') {
    return (
      <AppShell
        user={user}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onLogout={handleLogout}
        demoStatus={demoStatus}
        onToggleDemoMode={handleToggleDemoMode}
        onResetDemoData={handleResetDemoData}
        demoActionLoading={demoActionLoading}
        primaryAction={{
          label: 'Pending Queue',
          onClick: () => setActiveTab('pending'),
        }}
      >
        <div key={`${activeTab}-${refreshTick}`} className="tl-page-enter">
          {activeTab === 'dashboard' && (
            <AdminDashboardView onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'members' && (
            <AdminMembersView onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'images' && (
            <AdminImagesView onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'verification' && (
            <AdminVerificationView onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'accepted' && (
            <AdminClaimsListView bucket="accepted" onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'rejected' && (
            <AdminClaimsListView bucket="rejected" onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'pending' && (
            <AdminClaimsListView bucket="pending" onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'refunds' && (
            <AdminRefundsView onInspectClaim={setInspectClaimId} />
          )}
          {activeTab === 'analytics' && <AdminAnalyticsView />}
          {activeTab === 'reports' && <AdminReportsView />}
          {activeTab === 'settings' && (
            <AdminSettingsView
              user={user}
              onUserUpdated={setUser}
              demoStatus={demoStatus}
              demoActionLoading={demoActionLoading}
              onToggleDemoMode={handleToggleDemoMode}
              onResetDemoData={handleResetDemoData}
              onClearDemoData={handleClearDemoData}
            />
          )}
        </div>

        {inspectClaimId !== null && (
          <AdminClaimDetailModal
            claimId={inspectClaimId}
            onClose={() => setInspectClaimId(null)}
            onUpdated={refreshData}
          />
        )}
      </AppShell>
    );
  }

  return (
    <AppShell
      user={user}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={handleLogout}
      unreadNotifications={unreadNotifications}
      primaryAction={{
        label: 'Submit Claim',
        onClick: () => setActiveTab('submit'),
      }}
    >
      <div key={`${activeTab}-${refreshTick}`} className="tl-page-enter">
        {activeTab === 'dashboard' && (
          <CustomerDashboardView
            user={user}
            unreadNotifications={unreadNotifications}
            onNavigate={setActiveTab}
            onInspectClaim={setInspectClaimId}
          />
        )}
        {activeTab === 'submit' && (
          <SubmitClaimView
            onClaimCreated={(claimId) => {
              refreshData();
              setActiveTab('claims');
              setInspectClaimId(claimId);
            }}
          />
        )}
        {activeTab === 'claims' && (
          <CustomerClaimsView
            onInspectClaim={setInspectClaimId}
            onNewClaim={() => setActiveTab('submit')}
          />
        )}
        {activeTab === 'refunds' && <CustomerRefundsView />}
        {activeTab === 'notifications' && (
          <CustomerNotificationsView
            onNotificationsRead={fetchSession}
            onInspectClaim={setInspectClaimId}
          />
        )}
        {activeTab === 'profile' && (
          <CustomerProfileView user={user} onUserUpdated={setUser} />
        )}
      </div>

      {inspectClaimId !== null && (
        <CustomerClaimDetailModal
          claimId={inspectClaimId}
          onClose={() => setInspectClaimId(null)}
          onUpdated={refreshData}
        />
      )}
    </AppShell>
  );
}
