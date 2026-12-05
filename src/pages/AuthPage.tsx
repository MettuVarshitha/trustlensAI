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
import { ForensicReticle } from '../components/StatusIndicator';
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
    <div className="min-h-screen text-[#F8F7FF] grid grid-cols-1 lg:grid-cols-12 relative overflow-x-hidden bg-[#070412]">
      {/* Ambient radial purple glows */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div className="absolute -top-32 -left-24 w-[520px] h-[520px] rounded-full bg-violet-600/20 blur-[120px]" />
        <div className="absolute top-[20%] right-[-10%] w-[460px] h-[460px] rounded-full bg-purple-600/18 blur-[120px]" />
        <div className="absolute -bottom-32 left-[35%] w-[480px] h-[480px] rounded-full bg-fuchsia-700/12 blur-[130px]" />
      </div>

      {/* Left showcase column */}
      <div className="lg:col-span-6 xl:col-span-7 relative z-10 bg-[#0B061B]/75 backdrop-blur-xl border-b lg:border-b-0 lg:border-r border-purple-400/14 p-8 sm:p-12 lg:p-14 flex flex-col justify-between gap-10 tl-forensic-grid">
        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-600 border border-purple-300/35 flex items-center justify-center text-white shadow-[0_0_30px_-4px_rgba(168,85,247,0.85)]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <span className="font-display font-bold text-xl tracking-tight text-white block leading-none">
                TrustLens AI
              </span>
              <span className="text-[11px] font-medium text-purple-300/75 block mt-1">
                Visual Authenticity & Return Intelligence
              </span>
            </div>
          </div>

          <h1
            className="font-display font-bold text-3xl sm:text-4xl xl:text-[42px] text-white mt-10 leading-[1.15] tracking-tight max-w-2xl"
            style={{ textWrap: 'balance' }}
          >
            Image authenticity verification for modern return workflows.
          </h1>
          <p className="text-purple-100/75 text-sm sm:text-base mt-4 max-w-xl leading-relaxed">
            Evaluate submitted product return evidence with multi-provider AI Vision analysis while keeping final refund decisions firmly under authorized human review.
          </p>
        </div>

        {/* Forensic visual frame */}
        <div className="relative z-10 rounded-2xl overflow-hidden border border-purple-400/30 bg-[#090517] aspect-16/9 max-h-[360px] w-full shadow-[0_28px_70px_-20px_rgba(147,51,234,0.55)]">
          {!imgFailed ? (
            <img
              src="/src/assets/images/trustlens_forensic_scan_1795283823253.jpg"
              alt="TrustLens AI intelligent scanning lens examining a digital image frame for authenticity cues"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#0B061B] via-[#1B0D3B] to-[#2E1065] p-6 text-center">
              <div className="w-12 h-12 rounded-xl bg-purple-500/20 border border-purple-400/35 flex items-center justify-center mb-3">
                <ScanSearch className="w-6 h-6 text-purple-200" />
              </div>
              <p className="text-sm font-medium text-purple-100">
                TrustLens AI Visual Authenticity Engine
              </p>
            </div>
          )}

          <ForensicReticle scanning tone="violet" />

          <div className="absolute inset-0 bg-gradient-to-t from-[#080414]/95 via-[#0B061B]/30 to-transparent flex items-end p-5">
            <div className="text-xs text-purple-200/85 flex flex-wrap items-center gap-2">
              <ScanSearch className="w-3.5 h-3.5 text-purple-300 shrink-0" />
              <span className="text-white font-medium">AI Vision Inspection</span>
              <span aria-hidden="true" className="text-purple-400/50">·</span>
              <span>Authenticity Observations</span>
              <span aria-hidden="true" className="text-purple-400/50">·</span>
              <span>Human-in-the-Loop Adjudication</span>
            </div>
          </div>
        </div>

        {/* Pillars */}
        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-purple-400/14">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-200 mb-1.5">
              <Layers className="w-4 h-4 text-purple-400 shrink-0" />
              <span>Visual Inspection</span>
            </div>
            <p className="text-xs text-purple-200/65 leading-relaxed">
              Surfaces visible image cues and routes uncertain or edited photos to human review.
            </p>
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-violet-200 mb-1.5">
              <Scale className="w-4 h-4 text-violet-400 shrink-0" />
              <span>Supporting Evidence</span>
            </div>
            <p className="text-xs text-purple-200/65 leading-relaxed">
              AI assessments never auto-reject claims; authorized administrators retain full decision control.
            </p>
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200 mb-1.5">
              <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Role Isolation</span>
            </div>
            <p className="text-xs text-purple-200/65 leading-relaxed">
              Dedicated customer and administrator portals backed by strict row-level data isolation.
            </p>
          </div>
        </div>
      </div>

      {/* Right authentication column */}
      <div className="lg:col-span-6 xl:col-span-5 p-6 sm:p-10 lg:p-14 flex items-center justify-center relative z-10">
        <div className="relative z-10 w-full max-w-md tl-card rounded-3xl p-6 sm:p-8 space-y-6 tl-page-enter">
          <div>
            <h2 className="font-display font-bold text-2xl text-white tracking-tight">
              {mode === 'customer_login'
                ? 'Customer Sign In'
                : mode === 'customer_register'
                ? 'Create Customer Account'
                : 'Administrator Sign In'}
            </h2>
            <p className="text-sm text-purple-200/70 mt-1.5 leading-relaxed">
              {mode === 'customer_login'
                ? 'Access your return claims, AI inspection reports, and refund updates.'
                : mode === 'customer_register'
                ? 'Register to submit return evidence and track claim verification.'
                : 'Authorized operations console for claim adjudication and AI audit.'}
            </p>
          </div>

          {/* Portal switcher */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl tl-surface-inset">
            <button
              type="button"
              onClick={() => switchMode('customer_login')}
              className={`py-2 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                mode === 'customer_login'
                  ? 'bg-gradient-to-r from-violet-600 via-purple-600 to-fuchsia-600 text-white shadow-[0_4px_16px_-4px_rgba(168,85,247,0.75)]'
                  : 'text-purple-200/65 hover:text-white'
              }`}
            >
              Customer Login
            </button>
            <button
              type="button"
              onClick={() => switchMode('customer_register')}
              className={`py-2 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                mode === 'customer_register'
                  ? 'bg-gradient-to-r from-violet-600 via-purple-600 to-fuchsia-600 text-white shadow-[0_4px_16px_-4px_rgba(168,85,247,0.75)]'
                  : 'text-purple-200/65 hover:text-white'
              }`}
            >
              Register
            </button>
            <button
              type="button"
              onClick={() => switchMode('admin_login')}
              className={`py-2 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                mode === 'admin_login'
                  ? 'bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-600 text-white shadow-[0_4px_16px_-4px_rgba(124,58,237,0.75)]'
                  : 'text-purple-200/65 hover:text-white'
              }`}
            >
              Admin Portal
            </button>
          </div>

          {notice && (
            <div
              role="status"
              className="rounded-xl bg-emerald-500/12 border border-emerald-400/30 p-3.5 flex items-start gap-2.5 text-xs text-emerald-200 leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/12 border border-rose-400/35 p-3.5 flex items-start gap-2.5 text-xs text-rose-200 leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {showDevDemoSection && mode === 'customer_login' && demoAccess?.demoCustomer && (
            <div className="rounded-xl tl-surface-inset border-purple-400/25 p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-purple-200 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-purple-400" />
                  Development Demo Customer
                </span>
                <button
                  type="button"
                  onClick={fillDemoCustomer}
                  className="text-purple-300 hover:text-white underline underline-offset-2 font-medium cursor-pointer"
                >
                  Fill Credentials
                </button>
              </div>
              <p className="text-purple-200/65 leading-relaxed">
                {demoAccess.demoCustomer.name}:{' '}
                <span className="font-mono-tabular text-purple-100">{demoAccess.demoCustomer.email}</span>
                {' / '}
                <span className="font-mono-tabular text-purple-100">{demoAccess.demoCustomer.password}</span>
              </p>
            </div>
          )}

          {showDevDemoSection && mode === 'admin_login' && demoAccess?.demoAdmin && (
            <div className="rounded-xl tl-surface-inset border-violet-400/25 p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-violet-200 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-violet-400" />
                  Development Demo Admin
                </span>
                <button
                  type="button"
                  onClick={fillDemoAdmin}
                  className="text-violet-300 hover:text-white underline underline-offset-2 font-medium cursor-pointer"
                >
                  Fill Credentials
                </button>
              </div>
              <p className="text-purple-200/65 leading-relaxed">
                {demoAccess.demoAdmin.name}:{' '}
                <span className="font-mono-tabular text-purple-100">{demoAccess.demoAdmin.email}</span>
                {' / '}
                <span className="font-mono-tabular text-purple-100">{demoAccess.demoAdmin.password}</span>
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'customer_register' && (
              <div>
                <label className="block text-xs font-medium text-purple-100/85 mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-purple-300/55 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Aarav Sharma"
                    className="tl-input w-full pl-10 pr-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-purple-100/85 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-purple-300/55 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={mode === 'admin_login' ? 'admin@trustlens.ai' : 'you@example.com'}
                  className="tl-input w-full pl-10 pr-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-purple-100/85 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-purple-300/55 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'customer_register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'customer_register' ? 'Minimum 8 characters' : 'Enter password'}
                  className="tl-input w-full pl-10 pr-11 py-2.5 rounded-xl text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md text-purple-300/65 hover:text-white cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'customer_register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-purple-100/85 mb-1.5">
                    Phone (Optional)
                  </label>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-purple-300/55 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 555-0192"
                      className="tl-input w-full pl-9 pr-3 py-2.5 rounded-xl text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-purple-100/85 mb-1.5">
                    City / Address (Optional)
                  </label>
                  <div className="relative">
                    <MapPin className="w-3.5 h-3.5 text-purple-300/55 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Bengaluru, IN"
                      className="tl-input w-full pl-9 pr-3 py-2.5 rounded-xl text-sm"
                    />
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="tl-btn-primary w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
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
