import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  Scale,
  ScanSearch,
  ShieldCheck,
  User as UserIcon,
  UserCheck,
} from 'lucide-react';
import { apiGet, apiPost, setAuthToken } from '../api/client';
import type { User } from '../types';

type AuthMode = 'customer_login' | 'customer_register' | 'admin_login';

interface DemoAccessPayload {
  isDevelopment: boolean;
  demoCustomer?: { name: string; email: string; password: string };
  demoAdmin?: { name: string; email: string; password: string };
}

export function AuthPage({ onAuthenticated }: { onAuthenticated: (user: User) => void }) {
  const [mode, setMode] = useState<AuthMode>('customer_login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [demoAccess, setDemoAccess] = useState<DemoAccessPayload | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    apiGet<DemoAccessPayload>('/api/auth/demo-access')
      .then(setDemoAccess)
      .catch(() => {});
  }, []);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError('');
    setNotice('');
    setPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (mode === 'customer_register') {
        const res = await apiPost<{
          user: User;
          token?: string | null;
          session?: unknown;
          requiresEmailConfirmation?: boolean;
          message?: string;
        }>('/api/auth/register', {
          full_name: fullName,
          email,
          password,
          phone,
          address,
        });
        if (res.requiresEmailConfirmation || !res.token) {
          setNotice(
            res.message ||
              'Account created! Please check your email inbox and confirm your email address before signing in.'
          );
          setMode('customer_login');
          setPassword('');
          return;
        }
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'customer_login') {
        const res = await apiPost<{ user: User; token?: string }>('/api/auth/login/customer', {
          email,
          password,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiPost<{ user: User; token?: string }>('/api/auth/login/admin', {
          email,
          password,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const fillDemoAdmin = () => {
    if (!demoAccess?.demoAdmin) return;
    setEmail(demoAccess.demoAdmin.email);
    setPassword(demoAccess.demoAdmin.password);
    setError('');
  };

  const fillDemoCustomer = () => {
    if (!demoAccess?.demoCustomer) return;
    setEmail(demoAccess.demoCustomer.email);
    setPassword(demoAccess.demoCustomer.password);
    setError('');
  };

  const showDevDemoSection = Boolean(import.meta.env.DEV && demoAccess?.isDevelopment);

  return (
    <div className="min-h-[100dvh] text-[#0F172A] grid grid-cols-1 lg:grid-cols-12 relative overflow-x-clip bg-[#F8FAFC]">
      {/* Left overview column on desktop; placed below auth form on mobile for instant sign-in */}
      <div className="order-2 lg:order-1 lg:col-span-6 xl:col-span-7 relative bg-white border-t lg:border-t-0 lg:border-r border-slate-200 px-4 py-6 sm:p-10 lg:p-10 xl:p-14 flex flex-col justify-between gap-6 sm:gap-8 lg:gap-10 tl-forensic-grid">
        <div>
          <div className="hidden lg:flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-sm">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <span className="font-display font-bold text-xl tracking-tight text-slate-900 block leading-none">
                TrustLens AI
              </span>
              <span className="text-[11px] font-medium text-slate-500 block mt-1">
                Product Return Image Authenticity & Verification
              </span>
            </div>
          </div>

          <h1
            className="font-display font-bold text-xl sm:text-3xl lg:text-4xl xl:text-[42px] text-slate-900 lg:mt-10 leading-[1.18] tracking-tight max-w-2xl"
            style={{ textWrap: 'balance' }}
          >
            Image authenticity verification for modern return workflows.
          </h1>
          <p className="text-slate-600 text-sm sm:text-base mt-2.5 sm:mt-4 max-w-xl leading-relaxed">
            Evaluate submitted product return photographs with Detectra v3 primary authenticity verification and vision fallback while keeping final refund decisions firmly under authorized human review.
          </p>
        </div>

        {/* Clean inspection visual card */}
        <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-white aspect-16/9 w-full shadow-sm">
          {!imgFailed ? (
            <img
              src="/assets/aistudio/TrustLens_AI_Product_Verification_5a702145.png"
              alt="TrustLens AI product return authenticity verification overview"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-contain object-center"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-blue-50 to-slate-100 p-6 text-center">
              <div className="w-12 h-12 rounded-xl bg-blue-100 border border-blue-200 flex items-center justify-center mb-3">
                <ScanSearch className="w-6 h-6 text-blue-600" />
              </div>
              <p className="text-sm font-medium text-slate-800">
                TrustLens AI Visual Authenticity Engine
              </p>
            </div>
          )}
        </div>

        {/* Pillars */}
        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-5 pt-5 sm:pt-6 border-t border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 mb-1">
              <Layers className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Automated Screening</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Screens uploaded return evidence with Detectra v3 before claim submission and routes uncertain cases to review.
            </p>
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 mb-1">
              <Scale className="w-4 h-4 text-sky-600 shrink-0" />
              <span>Supporting Evidence</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Authorized administrators inspect full visual cues and approve or reject refunds with clear audit remarks.
            </p>
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 mb-1">
              <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Role Isolation</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Dedicated customer and administrator portals backed by strict row-level data isolation.
            </p>
          </div>
        </div>
      </div>

      {/* Right authentication column — shown FIRST on mobile */}
      <div className="order-1 lg:order-2 lg:col-span-6 xl:col-span-5 px-3.5 py-5 sm:p-8 lg:p-10 xl:p-12 flex flex-col items-center justify-center">
        {/* Compact mobile brand header */}
        <div className="lg:hidden w-full max-w-md flex items-center gap-3 mb-4 px-1">
          <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-sm shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="font-display font-bold text-lg tracking-tight text-slate-900 block leading-none">
              TrustLens AI
            </span>
            <span className="text-[11px] font-medium text-slate-500 block mt-0.5 truncate">
              Image Authenticity & Return Verification
            </span>
          </div>
        </div>

        <div className="w-full max-w-md tl-card rounded-2xl p-4 sm:p-8 space-y-5 sm:space-y-6 tl-page-enter">
          <div>
            <h2 className="font-display font-bold text-xl sm:text-2xl text-slate-900 tracking-tight">
              {mode === 'customer_login'
                ? 'Customer Sign In'
                : mode === 'customer_register'
                ? 'Create Customer Account'
                : 'Administrator Sign In'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1 sm:mt-1.5 leading-relaxed">
              {mode === 'customer_login'
                ? 'Access your return claims, verification reports, and refund updates.'
                : mode === 'customer_register'
                ? 'Register to submit return evidence and track claim verification.'
                : 'Authorized operations console for claim adjudication and audit reports.'}
            </p>
          </div>

          {/* Portal switcher — fits cleanly down to 320px */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl tl-surface-inset">
            <button
              type="button"
              onClick={() => switchMode('customer_login')}
              className={`min-h-[42px] py-2 px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'customer_login'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="sm:hidden">Customer</span>
              <span className="hidden sm:inline">Customer Login</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode('customer_register')}
              className={`min-h-[42px] py-2 px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'customer_register'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Register
            </button>
            <button
              type="button"
              onClick={() => switchMode('admin_login')}
              className={`min-h-[42px] py-2 px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'admin_login'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="sm:hidden">Admin</span>
              <span className="hidden sm:inline">Admin Portal</span>
            </button>
          </div>

          {notice && (
            <div
              role="status"
              className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 flex items-start gap-2.5 text-xs text-emerald-800 leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 flex items-start gap-2.5 text-xs text-rose-800 leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {showDevDemoSection && mode === 'customer_login' && demoAccess?.demoCustomer && (
            <div className="rounded-xl tl-surface-inset p-3.5 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-blue-600" />
                  Development Demo Customer
                </span>
                <button
                  type="button"
                  onClick={fillDemoCustomer}
                  className="text-blue-600 hover:text-blue-700 underline underline-offset-2 font-medium cursor-pointer py-0.5"
                >
                  Fill Credentials
                </button>
              </div>
              <p className="text-slate-600 leading-relaxed break-all">
                {demoAccess.demoCustomer.name}:{' '}
                <span className="font-mono-tabular text-slate-900">{demoAccess.demoCustomer.email}</span>
                {' / '}
                <span className="font-mono-tabular text-slate-900">{demoAccess.demoCustomer.password}</span>
              </p>
            </div>
          )}

          {showDevDemoSection && mode === 'admin_login' && demoAccess?.demoAdmin && (
            <div className="rounded-xl tl-surface-inset p-3.5 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-blue-600" />
                  Development Demo Admin
                </span>
                <button
                  type="button"
                  onClick={fillDemoAdmin}
                  className="text-blue-600 hover:text-blue-700 underline underline-offset-2 font-medium cursor-pointer py-0.5"
                >
                  Fill Credentials
                </button>
              </div>
              <p className="text-slate-600 leading-relaxed break-all">
                {demoAccess.demoAdmin.name}:{' '}
                <span className="font-mono-tabular text-slate-900">{demoAccess.demoAdmin.email}</span>
                {' / '}
                <span className="font-mono-tabular text-slate-900">{demoAccess.demoAdmin.password}</span>
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'customer_register' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Aarav Sharma"
                    className="tl-input w-full min-h-[46px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={mode === 'admin_login' ? 'admin@trustlens.ai' : 'you@example.com'}
                  className="tl-input w-full min-h-[46px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete={mode === 'customer_register' ? 'new-password' : 'current-password'}
                  minLength={mode === 'customer_register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'customer_register' ? 'Minimum 8 characters' : 'Enter password'}
                  className="tl-input w-full min-h-[46px] pl-10 pr-12 py-2.5 rounded-xl text-base sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'customer_register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Phone (Optional)
                  </label>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 555-0192"
                      className="tl-input w-full min-h-[46px] pl-9 pr-3 py-2.5 rounded-xl text-base sm:text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    City / Address (Optional)
                  </label>
                  <div className="relative">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Bengaluru, IN"
                      className="tl-input w-full min-h-[46px] pl-9 pr-3 py-2.5 rounded-xl text-base sm:text-sm"
                    />
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="tl-btn-primary w-full min-h-[48px] py-3 px-4 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {loading
                  ? 'Authenticating...'
                  : mode === 'customer_register'
                  ? 'Create Customer Account'
                  : mode === 'admin_login'
                  ? 'Sign In to Admin Console'
                  : 'Sign In to Customer Portal'}
              </span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
