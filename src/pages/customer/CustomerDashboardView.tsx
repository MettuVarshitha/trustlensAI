import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  FilePlus2,
  FolderKanban,
  Image as ImageIcon,
  IndianRupee,
  PackageCheck,
  Receipt,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiGet, authorizedUrl } from '../../api/client';
import {
  CustomerActivityDoughnut,
  CustomerMonthlyActivityChart,
} from '../../components/Charts';
import {
  AIAssessmentLabel,
  DemoDataTag,
  EmptyState,
  ForensicReticle,
  RefundStatusLabel,
  formatDateTime,
  formatShortDate,
} from '../../components/StatusIndicator';
import type {
  ClaimImageWithDetection,
  ClaimStatus,
  ClaimSummary,
  CombinedAssessment,
  CustomerDashboardResponse,
  NotificationItem,
  RefundRecord,
  User,
} from '../../types';

function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount || 0));
}

function getClaimBucket(status: ClaimStatus): 'accepted' | 'rejected' | 'pending' {
  if (status === 'Accepted' || status === 'Refund Processing' || status === 'Refund Completed') {
    return 'accepted';
  }
  if (status === 'Rejected') {
    return 'rejected';
  }
  return 'pending';
}

function assessmentReticleTone(
  assessment: CombinedAssessment | null | undefined
): 'violet' | 'emerald' | 'rose' | 'amber' {
  if (assessment === 'Likely Genuine') return 'emerald';
  if (assessment === 'Likely AI-Generated') return 'rose';
  if (assessment === 'Uncertain – Manual Review Required') return 'amber';
  return 'violet';
}

function CustomerClaimStatusBadge({ status }: { status: ClaimStatus }) {
  const map: Record<
    ClaimStatus,
    { label: string; classes: string; Icon: React.ElementType; spin?: boolean }
  > = {
    Accepted: {
      label: 'Accepted',
      classes: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
      Icon: CheckCircle2,
    },
    'Refund Completed': {
      label: 'Accepted · Refunded',
      classes: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
      Icon: CheckCircle2,
    },
    Rejected: {
      label: 'Rejected',
      classes: 'bg-rose-500/12 text-rose-300 border-rose-500/30',
      Icon: XCircle,
    },
    Submitted: {
      label: 'Pending',
      classes: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
      Icon: Clock,
    },
    'Additional Evidence Requested': {
      label: 'Evidence Needed',
      classes: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
      Icon: AlertTriangle,
    },
    'AI Verification Pending': {
      label: 'Under Review · AI Pending',
      classes: 'bg-violet-500/15 text-violet-200 border-violet-500/35',
      Icon: RefreshCw,
      spin: true,
    },
    'AI Verification Completed': {
      label: 'Under Review · AI Done',
      classes: 'bg-sky-500/12 text-sky-300 border-sky-500/30',
      Icon: ShieldCheck,
    },
    'Manual Review Required': {
      label: 'Under Review',
      classes: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
      Icon: Clock,
    },
    'Refund Processing': {
      label: 'Accepted · Refunding',
      classes: 'bg-violet-500/12 text-violet-300 border-violet-500/30',
      Icon: RefreshCw,
    },
  };

  const cfg = map[status] || {
    label: status,
    classes: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
    Icon: Clock,
  };
  const Icon = cfg.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap w-fit ${cfg.classes}`}
    >
      <Icon className={`w-3 h-3 shrink-0 ${cfg.spin ? 'animate-spin' : ''}`} />
      <span>{cfg.label}</span>
    </span>
  );
}

function ProductThumb({
  imageId,
  alt,
  size = 'sm',
}: {
  imageId?: number | null;
  alt: string;
  size?: 'sm' | 'card';
}) {
  const [failed, setFailed] = useState(false);

  if (!imageId || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#120A26] border border-purple-400/15 text-purple-300/60 ${
          size === 'sm' ? 'w-11 h-11 rounded-lg shrink-0' : 'w-full h-full'
        }`}
      >
        <ImageIcon className={size === 'sm' ? 'w-4 h-4' : 'w-7 h-7 mb-1.5 text-purple-300/60'} />
        {size === 'card' && (
          <span className="text-[11px] text-purple-200/70 px-3 text-center truncate max-w-full">
            {alt}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={authorizedUrl(`/api/images/${imageId}/file`)}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={
        size === 'sm'
          ? 'w-11 h-11 rounded-lg object-cover border border-purple-400/20 shrink-0 bg-[#0B061A]'
          : 'w-full h-full object-cover bg-[#0B061A] transition-transform duration-300 group-hover:scale-[1.03]'
      }
    />
  );
}

export function CustomerDashboardView({
  user,
  unreadNotifications,
  onNavigate,
  onInspectClaim,
}: {
  user: User;
  unreadNotifications: number;
  onNavigate: (tab: string) => void;
  onInspectClaim: (claimId: number) => void;
}) {
  const [dashboard, setDashboard] = useState<CustomerDashboardResponse | null>(null);
  const [allClaims, setAllClaims] = useState<ClaimSummary[]>([]);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [claimThumbMap, setClaimThumbMap] = useState<Record<number, number | null>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');

    Promise.all([
      apiGet<CustomerDashboardResponse>('/api/customer/dashboard'),
      apiGet<{ claims: ClaimSummary[] }>('/api/customer/claims'),
      apiGet<{ refunds: RefundRecord[] }>('/api/customer/refunds'),
      apiGet<{ notifications: NotificationItem[] }>('/api/customer/notifications'),
    ])
      .then(async ([dashRes, claimsRes, refundsRes, notifsRes]) => {
        if (!active) return;
        setDashboard(dashRes);
        setAllClaims(claimsRes.claims || []);
        setRefunds(refundsRes.refunds || []);
        setNotifications(notifsRes.notifications || []);

        const previewClaims = (dashRes.recentClaims || []).slice(0, 8);
        if (previewClaims.length > 0) {
          const detailResults = await Promise.allSettled(
            previewClaims.map((c) =>
              apiGet<{ images: ClaimImageWithDetection[] }>(`/api/customer/claims/${c.id}`)
            )
          );
          if (!active) return;
          const nextThumbs: Record<number, number | null> = {};
          previewClaims.forEach((c, idx) => {
            const res = detailResults[idx];
            if (res.status === 'fulfilled' && res.value.images.length > 0) {
              nextThumbs[c.id] = res.value.images[0].id;
            } else {
              nextThumbs[c.id] = null;
            }
          });
          setClaimThumbMap(nextThumbs);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load customer dashboard.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const firstName = useMemo(() => {
    const trimmed = (user.full_name || '').trim();
    return trimmed ? trimmed.split(/\s+/)[0] : 'Customer';
  }, [user.full_name]);

  const initials = useMemo(() => {
    return (user.full_name || 'CU')
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase();
  }, [user.full_name]);

  const todayFormatted = useMemo(() => {
    return new Date().toLocaleDateString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }, []);

  const monthlySeries = useMemo(() => {
    const source = allClaims.length > 0 ? allClaims : dashboard?.recentClaims || [];
    if (source.length === 0) return [];

    const now = new Date();
    const months: Array<{
      month: string;
      label: string;
      accepted: number;
      pending: number;
      rejected: number;
    }> = [];
    const lookup = new Map<string, number>();

    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      lookup.set(key, months.length);
      months.push({ month: key, label, accepted: 0, pending: 0, rejected: 0 });
    }

    for (const c of source) {
      const iso = c.created_at || '';
      const key = iso.slice(0, 7);
      const idx = lookup.get(key);
      if (idx === undefined) continue;
      const bucket = getClaimBucket(c.status);
      months[idx][bucket] += 1;
    }

    return months;
  }, [allClaims, dashboard?.recentClaims]);

  const refundStats = useMemo(() => {
    let completedCount = 0;
    let completedAmount = 0;
    let pendingCount = 0;
    let pendingAmount = 0;

    for (const r of refunds) {
      if (r.refund_status === 'Completed') {
        completedCount += 1;
        completedAmount += Number(r.refund_amount || 0);
      } else if (r.refund_status === 'Pending' || r.refund_status === 'Processing') {
        pendingCount += 1;
        pendingAmount += Number(r.refund_amount || 0);
      }
    }

    return {
      completedCount,
      completedAmount,
      pendingCount,
      pendingAmount,
    };
  }, [refunds]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-32 rounded-2xl tl-card animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl tl-card animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 h-72 rounded-xl tl-card animate-pulse" />
          <div className="lg:col-span-7 h-72 rounded-xl tl-card animate-pulse" />
        </div>
        <div className="h-64 rounded-xl tl-card animate-pulse" />
      </div>
    );
  }

  if (error || !dashboard) {
    return (
      <EmptyState
        icon={FolderKanban}
        title="Unable to load customer dashboard"
        description={error || 'Please refresh the page to retry.'}
      />
    );
  }

  const { stats, recentClaims } = dashboard;
  const liveUnreadCount = Math.max(
    unreadNotifications,
    notifications.filter((n) => n.is_read === 0).length
  );
  const totalChartClaims = stats.acceptedClaims + stats.pendingClaims + stats.rejectedClaims;
  const pct = (val: number) =>
    totalChartClaims > 0 ? Math.round((val / totalChartClaims) * 100) : 0;

  const recentProducts = recentClaims.slice(0, 4);
  const latestNotifications = notifications.slice(0, 4);
  const recentRefunds = refunds.slice(0, 4);

  const statCards = [
    {
      label: 'Total Claims',
      value: String(stats.totalClaims),
      helper: 'All submitted returns',
      Icon: FolderKanban,
      tint: 'from-violet-500/[0.12] via-transparent to-transparent',
      iconStyle: 'text-violet-300 bg-violet-500/15 border-violet-500/30',
    },
    {
      label: 'Accepted Claims',
      value: String(stats.acceptedClaims),
      helper: 'Approved for refund',
      Icon: CheckCircle2,
      tint: 'from-emerald-500/[0.10] via-transparent to-transparent',
      iconStyle: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
    },
    {
      label: 'Pending Claims',
      value: String(stats.pendingClaims),
      helper: 'Verification or review',
      Icon: Clock,
      tint: 'from-amber-500/[0.10] via-transparent to-transparent',
      iconStyle: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
    },
    {
      label: 'Rejected Claims',
      value: String(stats.rejectedClaims),
      helper: 'Declined after review',
      Icon: XCircle,
      tint: 'from-rose-500/[0.10] via-transparent to-transparent',
      iconStyle: 'text-rose-300 bg-rose-500/15 border-rose-500/30',
    },
    {
      label: 'Total Refund Amount',
      value: formatINR(stats.totalRefundAmount),
      helper: 'Simulated refund total',
      Icon: IndianRupee,
      tint: 'from-indigo-500/[0.12] via-transparent to-transparent',
      iconStyle: 'text-indigo-300 bg-indigo-500/15 border-indigo-500/30',
    },
  ];

  const quickActions = [
    {
      title: 'Submit New Claim',
      description: 'Upload product photos & file a return',
      Icon: FilePlus2,
      accent: 'text-violet-300 bg-violet-500/15 border-violet-500/30',
      onClick: () => onNavigate('submit'),
    },
    {
      title: 'Track My Claims',
      description: 'Filter claim history & admin remarks',
      Icon: FolderKanban,
      accent: 'text-indigo-300 bg-indigo-500/15 border-indigo-500/30',
      onClick: () => onNavigate('claims'),
    },
    {
      title: 'View AI Reports',
      description:
        recentClaims.length > 0
          ? `Inspect ${recentClaims[0].claim_code} report`
          : 'Review AI Vision status',
      Icon: ScanSearch,
      accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
      onClick: () =>
        recentClaims.length > 0 ? onInspectClaim(recentClaims[0].id) : onNavigate('claims'),
    },
    {
      title: 'Check Refund Status',
      description: 'Track simulated refund progress',
      Icon: Receipt,
      accent: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
      onClick: () => onNavigate('refunds'),
    },
  ];

  return (
    <div className="space-y-6">
      {/* 1. Welcome Banner */}
      <section className="relative overflow-hidden tl-card tl-forensic-grid rounded-2xl p-6 sm:p-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-violet-600/15 blur-3xl"
        />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-mono-tabular text-slate-300">
                <Calendar className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                <span>{todayFormatted}</span>
              </span>
              {user.is_demo === 1 && (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <DemoDataTag />
                </>
              )}
            </div>
            <h2
              className="font-display text-2xl sm:text-3xl font-bold text-slate-50 tracking-tight"
              style={{ textWrap: 'balance' }}
            >
              Welcome back, {firstName}
            </h2>
            <p className="text-sm text-slate-300/90 max-w-2xl leading-relaxed">
              Submit return evidence, monitor AI image authenticity assessments, and track your refund status from one workspace.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('submit')}
              className="tl-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4 shrink-0" />
              <span>Submit New Claim</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              aria-label="Open customer notifications"
              className="tl-btn-secondary relative p-2.5 rounded-xl cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {liveUnreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-violet-500 text-white text-[10px] font-bold flex items-center justify-center font-mono-tabular shadow-sm">
                  {liveUnreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigate('profile')}
              className="tl-btn-secondary inline-flex items-center gap-2.5 pl-1.5 pr-3.5 py-1.5 rounded-xl cursor-pointer"
              title="View customer profile"
            >
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600/35 to-indigo-600/30 border border-violet-500/40 flex items-center justify-center text-violet-100 text-xs font-semibold shrink-0">
                {initials}
              </div>
              <div className="hidden sm:block text-left min-w-0">
                <div className="text-xs font-semibold text-slate-100 truncate max-w-[130px]">
                  {user.full_name}
                </div>
                <div className="text-[11px] text-slate-400 truncate max-w-[130px]">
                  Customer Profile
                </div>
              </div>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Summary Statistics Cards */}
      <section aria-label="Claim Statistics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        {statCards.map((card) => {
          const Icon = card.Icon;
          return (
            <div
              key={card.label}
              className={`tl-card relative overflow-hidden rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3`}
            >
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${card.tint}`}
              />
              <div className="relative flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300 truncate">{card.label}</span>
                <div
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${card.iconStyle}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div className="relative">
                <div className="font-mono-tabular text-2xl font-bold text-slate-50 tracking-tight truncate">
                  {card.value}
                </div>
                <div className="text-[11px] text-slate-400 mt-1 truncate">{card.helper}</div>
              </div>
            </div>
          );
        })}
      </section>

      {/* 3. Quick Actions */}
      <section aria-label="Quick Actions" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {quickActions.map((action) => {
          const Icon = action.Icon;
          return (
            <button
              key={action.title}
              type="button"
              onClick={action.onClick}
              className="group tl-card tl-card-interactive text-left rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${action.accent}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100 group-hover:text-white truncate">
                    {action.title}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">
                    {action.description}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-violet-300 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>
          );
        })}
      </section>

      {/* 4. Claim Activity Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 tl-card rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold text-sm text-slate-100">
                Claim Decision Distribution
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Live breakdown across accepted, pending, and rejected claims
              </p>
            </div>
          </div>

          <CustomerActivityDoughnut
            accepted={stats.acceptedClaims}
            pending={stats.pendingClaims}
            rejected={stats.rejectedClaims}
          />

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-purple-400/15 text-xs">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 shrink-0" />
                <span className="truncate">Accepted</span>
              </div>
              <div className="font-mono-tabular font-semibold text-slate-100 pl-4">
                {stats.acceptedClaims}{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  ({pct(stats.acceptedClaims)}%)
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-purple-500 shrink-0" />
                <span className="truncate">Pending</span>
              </div>
              <div className="font-mono-tabular font-semibold text-slate-100 pl-4">
                {stats.pendingClaims}{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  ({pct(stats.pendingClaims)}%)
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500 shrink-0" />
                <span className="truncate">Rejected</span>
              </div>
              <div className="font-mono-tabular font-semibold text-slate-100 pl-4">
                {stats.rejectedClaims}{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  ({pct(stats.rejectedClaims)}%)
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 tl-card rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold text-sm text-slate-100">
                Monthly Claim Activity
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                6-month return submissions & outcome trend from your claim history
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                <span>Accepted</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-purple-500" />
                <span>Pending</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                <span>Rejected</span>
              </span>
            </div>
          </div>

          <CustomerMonthlyActivityChart data={monthlySeries} />
        </div>
      </section>

      {/* 5. Recent Claims Table */}
      <section className="tl-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-purple-400/15 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-sm text-slate-100">Recent Claims</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Latest return requests, image authenticity assessments, and review status
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('claims')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-300 hover:text-violet-200 whitespace-nowrap cursor-pointer transition-colors"
          >
            <span>View All Claims</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recentClaims.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={FilePlus2}
              title="No return claims submitted yet"
              description="Submit your first product return claim with multi-angle evidence photos to track AI verification and refund progress here."
              actionLabel="Submit First Claim"
              onAction={() => onNavigate('submit')}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-purple-200/70">
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Claim ID</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-4">AI Verification</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-purple-400/10 text-xs">
                {recentClaims.map((claim) => (
                  <tr key={claim.id} className="hover:bg-purple-500/[0.06] transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3 min-w-[200px]">
                        <ProductThumb
                          imageId={claimThumbMap[claim.id]}
                          alt={claim.product_name}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-100 truncate max-w-[240px]">
                            {claim.product_name}
                          </div>
                          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                            <span>{claim.product_category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular">{formatINR(claim.claim_amount)}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-200 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{claim.claim_code}</span>
                        {claim.is_demo === 1 && <DemoDataTag />}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatShortDate(claim.created_at)}
                    </td>
                    <td className="py-3.5 px-4">
                      <AIAssessmentLabel
                        assessment={claim.overall_ai_assessment}
                        isSimulated={claim.is_demo === 1}
                        pending={claim.status === 'AI Verification Pending'}
                      />
                    </td>
                    <td className="py-3.5 px-4">
                      <CustomerClaimStatusBadge status={claim.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectClaim(claim.id)}
                        className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-violet-300" />
                        <span>View Details</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 6. Recent Products & Submitted Evidence */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-sm text-slate-100">
              My Recent Products & Submitted Evidence
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Product photographs uploaded with your recent return claims
            </p>
          </div>
          {recentProducts.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('claims')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-300 hover:text-violet-200 whitespace-nowrap cursor-pointer transition-colors"
            >
              <span>All Evidence</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {recentProducts.length === 0 ? (
          <div className="tl-card rounded-2xl p-6 text-xs text-slate-400 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-violet-500/10 border border-violet-500/25 flex items-center justify-center text-violet-300 shrink-0">
                <Cpu className="w-4 h-4" />
              </div>
              <span>Submitted product photos and forensic previews will appear here after your first claim.</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('submit')}
              className="tl-btn-primary px-3.5 py-2 rounded-lg font-medium whitespace-nowrap cursor-pointer"
            >
              Upload Evidence
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {recentProducts.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onInspectClaim(item.id)}
                className="group tl-card tl-card-interactive text-left rounded-2xl overflow-hidden flex flex-col cursor-pointer"
              >
                <div className="relative aspect-4/3 w-full bg-[#080414] overflow-hidden">
                  <ProductThumb
                    imageId={claimThumbMap[item.id]}
                    alt={item.product_name}
                    size="card"
                  />
                  <ForensicReticle
                    scanning={item.status === 'AI Verification Pending'}
                    tone={assessmentReticleTone(item.overall_ai_assessment)}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#080414]/92 via-transparent to-transparent" />
                  <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono-tabular font-semibold text-purple-50 bg-[#0B061A]/85 backdrop-blur-xs border border-purple-400/25 px-2 py-0.5 rounded-md">
                      {item.claim_code}
                    </span>
                    <span className="font-mono-tabular text-purple-100 bg-[#0B061A]/85 backdrop-blur-xs border border-purple-400/25 px-2 py-0.5 rounded-md">
                      {item.image_count ?? 0} {(item.image_count ?? 0) === 1 ? 'photo' : 'photos'}
                    </span>
                  </div>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3 w-full">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">{item.product_category}</span>
                      {item.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <h4 className="font-medium text-sm text-slate-100 group-hover:text-white mt-1 line-clamp-1">
                      {item.product_name}
                    </h4>
                    <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                      Submitted {formatShortDate(item.created_at)}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-purple-400/15 flex flex-col gap-2">
                    <CustomerClaimStatusBadge status={item.status} />
                    <AIAssessmentLabel
                      assessment={item.overall_ai_assessment}
                      isSimulated={item.is_demo === 1}
                      pending={item.status === 'AI Verification Pending'}
                    />
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 7. Refund Summary + Notifications Preview */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Refund Summary */}
        <div className="lg:col-span-7 tl-card rounded-2xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-purple-400/15 flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold text-sm text-slate-100">
                Refund Summary (Simulated)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Refund totals and recent simulated payout records in INR (₹)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('refunds')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-300 hover:text-violet-200 whitespace-nowrap cursor-pointer transition-colors"
            >
              <span>All Refunds</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-purple-400/15 border-b border-purple-400/15 bg-[#120A26]/65">
            <div className="p-4">
              <div className="text-[11px] text-slate-400">Total Refund Amount</div>
              <div className="font-mono-tabular text-lg font-bold text-violet-300 mt-1">
                {formatINR(stats.totalRefundAmount)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Across {refunds.length} refund {refunds.length === 1 ? 'record' : 'records'}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] text-slate-400">Completed Refunds</div>
              <div className="font-mono-tabular text-lg font-bold text-emerald-300 mt-1">
                {formatINR(refundStats.completedAmount)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
                {refundStats.completedCount} completed
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] text-slate-400">Pending Refunds</div>
              <div className="font-mono-tabular text-lg font-bold text-amber-300 mt-1">
                {formatINR(refundStats.pendingAmount)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
                {refundStats.pendingCount} pending / processing
              </div>
            </div>
          </div>

          {recentRefunds.length === 0 ? (
            <div className="p-6 text-xs text-slate-400 flex items-center gap-2.5">
              <PackageCheck className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                No refund transactions yet. Refunds appear once an administrator accepts a return claim.
              </span>
            </div>
          ) : (
            <div className="divide-y divide-purple-400/10">
              {recentRefunds.map((ref) => (
                <div
                  key={ref.id}
                  onClick={() => onInspectClaim(ref.claim_id)}
                  className="px-5 py-3.5 hover:bg-purple-500/[0.06] transition-colors flex flex-wrap items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-slate-100 truncate max-w-[220px]">
                        {ref.product_name}
                      </span>
                      {ref.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                      {ref.claim_code} · Ref {ref.transaction_ref} · {formatShortDate(ref.updated_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <RefundStatusLabel status={ref.refund_status} />
                    <span className="font-mono-tabular text-xs font-semibold text-slate-100">
                      {formatINR(ref.refund_amount)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Notifications Preview */}
        <div className="lg:col-span-5 tl-card rounded-2xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-purple-400/15 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h3 className="font-display font-semibold text-sm text-slate-100">
                Latest Notifications
              </h3>
              {liveUnreadCount > 0 && (
                <span className="font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/30 text-violet-200">
                  {liveUnreadCount} unread
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-300 hover:text-violet-200 whitespace-nowrap cursor-pointer transition-colors"
            >
              <span>View All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {latestNotifications.length === 0 ? (
            <div className="p-6 text-xs text-slate-400 flex items-center gap-2.5">
              <Bell className="w-4 h-4 text-slate-500 shrink-0" />
              <span>Claim submissions, AI verification updates, and refund alerts appear here.</span>
            </div>
          ) : (
            <div className="divide-y divide-purple-400/10 flex-1">
              {latestNotifications.map((n) => {
                const iconMap = {
                  success: { Icon: CheckCircle2, color: 'text-emerald-400 bg-emerald-500/12 border-emerald-500/25' },
                  warning: { Icon: AlertTriangle, color: 'text-amber-400 bg-amber-500/12 border-amber-500/25' },
                  error: { Icon: XCircle, color: 'text-rose-400 bg-rose-500/12 border-rose-500/25' },
                  info: { Icon: Bell, color: 'text-violet-300 bg-violet-500/12 border-violet-500/25' },
                };
                const style = iconMap[n.type] || iconMap.info;
                const Icon = style.Icon;

                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() =>
                      n.claim_id ? onInspectClaim(n.claim_id) : onNavigate('notifications')
                    }
                    className={`w-full text-left px-5 py-3.5 hover:bg-purple-500/[0.06] transition-colors flex items-start gap-3 cursor-pointer ${
                      n.is_read === 0 ? 'bg-purple-500/[0.06]' : ''
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${style.color}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {n.title}
                        </span>
                        {n.is_read === 0 && (
                          <span className="text-[10px] font-medium text-violet-300 shrink-0">
                            New
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 line-clamp-2 mt-0.5 leading-relaxed">
                        {n.message}
                      </p>
                      <div className="text-[11px] font-mono-tabular text-slate-500 mt-1">
                        {formatDateTime(n.created_at)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
