import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Eye, Filter, Search, XCircle } from 'lucide-react';
import { apiGet } from '../../api/client';
import {
  AIAssessmentLabel,
  ClaimStatusLabel,
  DemoDataTag,
  EmptyState,
  RefundStatusLabel,
  formatCurrency,
  formatShortDate,
} from '../../components/StatusIndicator';
import type { ClaimSummary } from '../../types';

export function AdminClaimsListView({
  bucket,
  onInspectClaim,
}: {
  bucket: 'pending' | 'accepted' | 'rejected';
  onInspectClaim: (claimId: number) => void;
}) {
  const [claims, setClaims] = useState<ClaimSummary[]>([]);
  const [search, setSearch] = useState('');
  const [aiFilter, setAiFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ bucket });
      if (search.trim()) params.set('search', search.trim());
      if (aiFilter !== 'all') params.set('ai', aiFilter);
      apiGet<{ claims: ClaimSummary[] }>(`/api/admin/claims?${params.toString()}`)
        .then((res) => setClaims(res.claims))
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [bucket, search, aiFilter]);

  const meta = {
    pending: {
      icon: Clock,
      emptyTitle: 'No pending claims',
      emptyDesc: 'All submitted claims have been reviewed by an administrator.',
    },
    accepted: {
      icon: CheckCircle2,
      emptyTitle: 'No accepted claims yet',
      emptyDesc: 'Claims approved by administrators will appear here with refund status.',
    },
    rejected: {
      icon: XCircle,
      emptyTitle: 'No rejected claims',
      emptyDesc: 'Claims rejected by administrators will appear here along with recorded rejection reasons.',
    },
  }[bucket];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="tl-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID, customer, product..."
              className="tl-input w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
            />
          </div>
          <div className="relative sm:w-64">
            <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={aiFilter}
              onChange={(e) => setAiFilter(e.target.value)}
              className="tl-input w-full min-h-[44px] pl-8 pr-4 py-2.5 rounded-xl text-base sm:text-sm"
            >
              <option value="all">All Detection Assessments</option>
              <option value="Likely AI-Generated">Likely AI-Generated</option>
              <option value="Likely Genuine">Likely Genuine</option>
              <option value="Uncertain – Manual Review Required">Uncertain – Review Required</option>
              <option value="Detection Unavailable">Detection Unavailable</option>
            </select>
          </div>
        </div>
        <div className="text-xs font-mono-tabular text-slate-500 shrink-0">
          {loading ? 'Loading...' : `${claims.length} ${claims.length === 1 ? 'claim' : 'claims'}`}
        </div>
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl tl-card animate-pulse" />
      ) : claims.length === 0 ? (
        <EmptyState icon={meta.icon} title={meta.emptyTitle} description={meta.emptyDesc} />
      ) : (
        <>
          {/* Mobile & Tablet card list */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
            {claims.map((c) => {
              const highlight =
                bucket === 'pending' &&
                (c.overall_ai_assessment === 'Likely AI-Generated' ||
                  c.overall_ai_assessment === 'Uncertain – Manual Review Required');
              return (
                <div
                  key={c.id}
                  className={`tl-card rounded-2xl p-3.5 space-y-2.5 text-xs min-w-0 ${
                    highlight ? 'border-amber-300 bg-amber-50/40' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap font-mono-tabular font-semibold text-slate-900">
                        <span>{c.claim_code}</span>
                        {c.is_demo === 1 && <DemoDataTag />}
                      </div>
                      <div className="font-semibold text-sm text-slate-900 mt-0.5 truncate">
                        {c.product_name}
                      </div>
                      <div className="text-slate-500 truncate">
                        {c.customer_name} · {formatShortDate(c.created_at)}
                      </div>
                    </div>
                    <span className="font-mono-tabular text-sm font-bold text-slate-900 shrink-0">
                      {formatCurrency(c.claim_amount)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <AIAssessmentLabel
                      assessment={c.overall_ai_assessment}
                      isSimulated={c.is_demo === 1}
                      pending={c.status === 'AI Verification Pending'}
                    />
                    {bucket === 'accepted' && c.refund_status && (
                      <RefundStatusLabel status={c.refund_status} claimStatus={c.status} />
                    )}
                    {bucket === 'pending' && <ClaimStatusLabel status={c.status} />}
                  </div>

                  {bucket === 'rejected' && c.latest_reason && (
                    <p className="text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2 break-words">
                      Reason: {c.latest_reason}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => onInspectClaim(c.id)}
                    className="tl-btn-primary w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{bucket === 'pending' ? 'Review Claim' : 'View Details'}</span>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden xl:block tl-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3.5 px-4">Claim ID</th>
                    <th className="py-3.5 px-4">Customer</th>
                    <th className="py-3.5 px-4">Product</th>
                    <th className="py-3.5 px-4">Date</th>
                    <th className="py-3.5 px-4 text-right">Amount</th>
                    <th className="py-3.5 px-4">Detection Result</th>
                    {bucket === 'rejected' && <th className="py-3.5 px-4">Rejection Reason</th>}
                    {bucket === 'accepted' && <th className="py-3.5 px-4">Refund Status</th>}
                    {bucket === 'pending' && <th className="py-3.5 px-4">Claim Status</th>}
                    <th className="py-3.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {claims.map((c) => {
                    const highlight =
                      bucket === 'pending' &&
                      (c.overall_ai_assessment === 'Likely AI-Generated' ||
                        c.overall_ai_assessment === 'Uncertain – Manual Review Required');

                    return (
                      <tr
                        key={c.id}
                        className={`hover:bg-slate-50 transition-colors ${
                          highlight ? 'bg-amber-50/40' : ''
                        }`}
                      >
                        <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span>{c.claim_code}</span>
                            {c.is_demo === 1 && <DemoDataTag />}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-900">{c.customer_name}</div>
                          <div className="text-[11px] text-slate-500">{c.customer_email}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-900">{c.product_name}</div>
                          <div className="text-[11px] text-slate-500">{c.product_category}</div>
                        </td>
                        <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                          {formatShortDate(c.created_at)}
                        </td>
                        <td className="py-3.5 px-4 font-mono-tabular text-right font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrency(c.claim_amount)}
                        </td>
                        <td className="py-3.5 px-4">
                          <AIAssessmentLabel
                            assessment={c.overall_ai_assessment}
                            isSimulated={c.is_demo === 1}
                            pending={c.status === 'AI Verification Pending'}
                          />
                        </td>
                        {bucket === 'rejected' && (
                          <td className="py-3.5 px-4 text-rose-700 max-w-[240px] truncate">
                            {c.latest_reason || '—'}
                          </td>
                        )}
                        {bucket === 'accepted' && (
                          <td className="py-3.5 px-4">
                            {c.refund_status ? (
                              <RefundStatusLabel status={c.refund_status} claimStatus={c.status} />
                            ) : (
                              <span className="text-slate-500">Pending</span>
                            )}
                          </td>
                        )}
                        {bucket === 'pending' && (
                          <td className="py-3.5 px-4">
                            <ClaimStatusLabel status={c.status} />
                          </td>
                        )}
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectClaim(c.id)}
                            className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
                            <span>{bucket === 'pending' ? 'Review' : 'Details'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
