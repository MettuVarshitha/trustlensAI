import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ScanSearch,
  Settings2,
  Shield,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { apiGet, apiPut } from '../../api/client';
import type { DemoStatusResponse, User } from '../../types';

export function AdminSettingsView({
  user,
  onUserUpdated,
  demoStatus,
  demoActionLoading = false,
  onToggleDemoMode,
  onResetDemoData,
  onClearDemoData,
}: {
  user: User;
  onUserUpdated: (user: User) => void;
  demoStatus?: DemoStatusResponse | null;
  demoActionLoading?: boolean;
  onToggleDemoMode?: (mode: 'demo' | 'live') => Promise<void>;
  onResetDemoData?: () => Promise<void>;
  onClearDemoData?: () => Promise<void>;
}) {
  const [fullName, setFullName] = useState(user.full_name);
  const [phone, setPhone] = useState(user.phone || '');
  const [profileMsg, setProfileMsg] = useState('');
  const [profileErr, setProfileErr] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');

  const [settings, setSettings] = useState<Record<string, string>>({
    platform_name: 'TrustLens AI',
    support_email: 'support@trustlens.ai',
    max_upload_mb: '10',
    currency_symbol: '$',
  });
  const [settingsMsg, setSettingsMsg] = useState('');
  const [settingsErr, setSettingsErr] = useState('');

  useEffect(() => {
    apiGet<{ settings: Record<string, string> }>('/api/admin/settings')
      .then((res) => setSettings((prev) => ({ ...prev, ...res.settings })))
      .catch(() => {});
  }, []);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg('');
    setProfileErr('');
    try {
      const res = await apiPut<{ user: User }>('/api/auth/profile', {
        full_name: fullName,
        phone,
        address: user.address || '',
      });
      onUserUpdated(res.user);
      setProfileMsg('Administrator profile updated.');
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Failed to update profile.');
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg('');
    setPwErr('');
    try {
      await apiPut('/api/auth/password', {
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setPwMsg('Administrator password updated.');
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : 'Failed to change password.');
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsMsg('');
    setSettingsErr('');
    try {
      const res = await apiPut<{ settings: Record<string, string>; message: string }>(
        '/api/admin/settings',
        settings
      );
      setSettings(res.settings);
      setSettingsMsg(res.message);
    } catch (err) {
      setSettingsErr(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6 max-w-5xl">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
        <form onSubmit={saveProfile} className="tl-card rounded-2xl p-4 sm:p-6 space-y-4 min-w-0">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-200">
            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
              <UserIcon className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                Administrator Profile
              </h2>
              <p className="text-xs text-slate-500">Account identity & contact details</p>
            </div>
          </div>

          {profileMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{profileMsg}</span>
            </div>
          )}
          {profileErr && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{profileErr}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Admin Email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="email"
                disabled
                value={user.email}
                className="w-full min-h-[46px] sm:min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-base sm:text-sm text-slate-500 cursor-not-allowed"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="tl-input w-full min-h-[46px] sm:min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Contact Phone</label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="tl-input w-full min-h-[46px] sm:min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            className="tl-btn-primary w-full sm:w-auto min-h-[46px] sm:min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer"
          >
            Save Profile
          </button>
        </form>

        <form onSubmit={changePassword} className="tl-card rounded-2xl p-4 sm:p-6 space-y-4 min-w-0">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-200">
            <div className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                Change Admin Password
              </h2>
              <p className="text-xs text-slate-500">Rotate administrator credentials securely</p>
            </div>
          </div>

          {pwMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{pwMsg}</span>
            </div>
          )}
          {pwErr && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{pwErr}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Current Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showCurrentPw ? 'text' : 'password'}
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="tl-input w-full min-h-[46px] sm:min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl text-base sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowCurrentPw((v) => !v)}
                aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              New Password (min 8 chars)
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showNewPw ? 'text' : 'password'}
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="tl-input w-full min-h-[46px] sm:min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl text-base sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowNewPw((v) => !v)}
                aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <button
            type="submit"
            className="tl-btn-secondary w-full sm:w-auto min-h-[46px] sm:min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer"
          >
            Rotate Password
          </button>
        </form>
      </div>

      <form onSubmit={saveSettings} className="tl-card rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex items-center gap-3 pb-3 border-b border-slate-200">
          <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
            <Settings2 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900">
              Platform Settings
            </h2>
            <p className="text-xs text-slate-500">
              Configure general platform behavior and upload validation limits
            </p>
          </div>
        </div>

        {settingsMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{settingsMsg}</span>
          </div>
        )}
        {settingsErr && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{settingsErr}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Platform Name
            </label>
            <input
              type="text"
              value={settings.platform_name || ''}
              onChange={(e) => setSettings({ ...settings, platform_name: e.target.value })}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Support Email
            </label>
            <input
              type="email"
              value={settings.support_email || ''}
              onChange={(e) => setSettings({ ...settings, support_email: e.target.value })}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Max Image Upload Size (MB)
            </label>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="50"
              value={settings.max_upload_mb || '10'}
              onChange={(e) => setSettings({ ...settings, max_upload_mb: e.target.value })}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Currency Symbol
            </label>
            <input
              type="text"
              maxLength={4}
              value={settings.currency_symbol || '$'}
              onChange={(e) => setSettings({ ...settings, currency_symbol: e.target.value })}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm font-mono-tabular"
            />
          </div>
        </div>

        <div className="tl-surface-inset rounded-xl p-3.5 sm:p-4 text-xs flex items-start gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0 mt-0.5">
            <ScanSearch className="w-4 h-4" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="font-semibold text-slate-900">
              Detectra v3 Primary Engine & Secondary Vision Fallback
            </div>
            <p className="text-slate-600 leading-relaxed">
              Uploaded product photos are screened first by Detectra v3 (local ONNX model) on the backend. OpenAI Vision and Gemini Vision run strictly as secondary fallbacks only if Detectra cannot evaluate an image; if no engine is available, claims route cleanly to Manual Review Required. Screening aids review and never replaces human administrator decisions.
            </p>
          </div>
        </div>

        <button
          type="submit"
          className="tl-btn-primary w-full sm:w-auto min-h-[46px] sm:min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer"
        >
          Save Application Settings
        </button>
      </form>

      {demoStatus && (
        <div className="tl-card rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
                <Database className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Demo Mode & Sample Dataset Controls
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Demo records are strictly isolated from real customer submissions using database flags.
                </p>
              </div>
            </div>
            <span
              className={`self-start sm:self-auto px-3 py-1 rounded-lg font-mono-tabular text-xs font-semibold border shrink-0 ${
                demoStatus.demoModeEnabled
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              }`}
            >
              {demoStatus.demoModeEnabled ? 'DEMO MODE ACTIVE' : 'LIVE DATA MODE'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 text-xs">
            <div className="tl-surface-inset rounded-xl p-3.5 sm:p-4 space-y-1 min-w-0">
              <div className="font-semibold text-blue-700">Isolated Demo Dataset</div>
              <div className="text-slate-700 font-mono-tabular break-words">
                {demoStatus.demoCounts.customers} customers · {demoStatus.demoCounts.claims} claims ·{' '}
                {demoStatus.demoCounts.images} images · {demoStatus.demoCounts.refunds} refunds
              </div>
            </div>
            <div className="tl-surface-inset rounded-xl p-3.5 sm:p-4 space-y-1 min-w-0">
              <div className="font-semibold text-emerald-700">Real Customer Submissions</div>
              <div className="text-slate-700 font-mono-tabular break-words">
                {demoStatus.realCounts.customers} customers · {demoStatus.realCounts.claims} claims ·{' '}
                {demoStatus.realCounts.images} images · {demoStatus.realCounts.refunds} refunds
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
            {onToggleDemoMode && (
              <button
                type="button"
                disabled={demoActionLoading}
                onClick={() =>
                  onToggleDemoMode(demoStatus.demoModeEnabled ? 'live' : 'demo')
                }
                className="tl-btn-secondary min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {demoStatus.demoModeEnabled ? 'Switch to Live Data View' : 'Switch to Demo Mode View'}
              </button>
            )}
            {onResetDemoData && (
              <button
                type="button"
                disabled={demoActionLoading}
                onClick={onResetDemoData}
                className="tl-btn-primary min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${demoActionLoading ? 'animate-spin' : ''}`} />
                <span>Reset & Reload Demo Data</span>
              </button>
            )}
            {onClearDemoData && demoStatus.hasDemoData && (
              <button
                type="button"
                disabled={demoActionLoading}
                onClick={onClearDemoData}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Demo Data</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
