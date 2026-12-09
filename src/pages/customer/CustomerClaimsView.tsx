import { useEffect, useState } from 'react';
import { Eye, Filter, FolderKanban, Search } from 'lucide-react';
import { apiGet } from '../../api/client';
import {
  ClaimStatusLabel,
  CustomerTruthScanLabel,
  DemoDataTag,
  EmptyState,
  formatCurrency,
  formatShortDate,
} from '../../components/StatusIndicator';
import type { ClaimSummary } from '../../types';

function renderTruthScanConfidence(claim: ClaimSummary) {
  const ts = claim.truthscan_summary;
  if (
    claim.status === 'AI Verification Pending' ||
    ts?.status === 'pending' ||
    ts?.status === 'analyzing'
  ) {
    return <span className="text-blue-600 text-xs font-medium">Analyzing...</span>;
  }
  if (
    ts?.status === 'done' &&
    typeof ts.final_label_confidence === 'number' &&
    Number.isFinite(ts.final_label_confidence)
  ) {
    return (
      <span className="font-mono-tabular text-slate-800 font-semibold">
        {ts.final_label_confidence.toFixed(1)}%
      </span>
    );
  }
  return <span className="text-slate-500 text-xs">—</span>;
}

export function CustomerClaimsView({
  onInspectClaim,
  onNewClaim,
}: {
  onInspectClaim: (claimId: number) => void;
  onNewClaim: () => void;
}) {
  const [claims, setClaims] = useState<ClaimSummary[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);

  const fetchClaims = (silent = false) => {
    if (!silent) setLoading(true);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status !== 'all') params.set('status', status);

    apiGet<{ claims: ClaimSummary[] }>(`/api/customer/claims?${params.toString()}`)
      .then((res) => setClaims(res.claims))
      .catch(() => {})
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    const timer = setTimeout(() => fetchClaims(false), 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, status]);

  useEffect(() => {
    const hasPendingAi = claims.some(
      (c) =>
        c.status === 'AI Verification Pending' ||
        c.truthscan_summary?.status === 'pending' ||
        c.truthscan_summary?.status === 'analyzing'
    );
    if (!hasPendingAi) return;
    const interval = window.setInterval(() => fetchClaims(true), 3000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claims, search, status]);

  return (
    <div className="space-y-5">
      <div className="tl-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID or product..."
              className="tl-input w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
            />
          </div>
          <div className="relative sm:w-56">
            <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="tl-input w-full min-h-[44px] pl-8 pr-4 py-2.5 rounded-xl text-base sm:text-sm"
            >
              <option value="all">All Statuses</option>
              <option value="AI Verification Pending">AI Verification Pending</option>
              <option value="Manual Review Required">Manual Review Required</option>
              <option value="AI Verification Completed">AI Verification Completed</option>
              <option value="Additional Evidence Requested">Additional Evidence Requested</option>
              <option value="Accepted">Accepted</option>
              <option value="Rejected">Rejected</option>
              <option value="Refund Processing">Refund Processing</option>
              <option value="Refund Completed">Refund Completed</option>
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
        <EmptyState
          icon={FolderKanban}
          title="No claims found"
          description="No return claims match your current filter, or you have not submitted a claim yet."
          actionLabel="Submit Claim"
          onAction={onNewClaim}
        />
      ) : (
        <>
          {/* Mobile & Tablet stacked cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
            {claims.map((claim) => (
              <div key={claim.id} className="tl-card rounded-2xl p-3.5 space-y-3 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-mono-tabular text-xs font-semibold text-slate-900">
                      <span className="truncate">{claim.claim_code}</span>
                      {claim.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <div className="font-semibold text-sm text-slate-900 mt-1 truncate">
                      {claim.product_name}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {claim.product_category} · {formatShortDate(claim.created_at)}
                    </div>
                  </div>
                  <div className="font-mono-tabular text-sm font-bold text-slate-900 shrink-0">
                    {formatCurrency(claim.claim_amount)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <ClaimStatusLabel status={claim.status} />
                  <CustomerTruthScanLabel
                    truthscan={claim.truthscan_summary}
                    isSimulated={claim.is_demo === 1}
                    pending={claim.status === 'AI Verification Pending'}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-200 text-xs">
                  <div className="text-slate-600 truncate">
                    Confidence: {renderTruthScanConfidence(claim)}
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectClaim(claim.id)}
                    className="tl-btn-secondary inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5 text-blue-600" />
                    <span>View Details</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden xl:block tl-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3.5 px-4">Claim ID</th>
                    <th className="py-3.5 px-4">Product</th>
                    <th className="py-3.5 px-4">Submitted</th>
                    <th className="py-3.5 px-4 text-right">Amount</th>
                    <th className="py-3.5 px-4">AI Detection Result</th>
                    <th className="py-3.5 px-4 text-right">Confidence</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Admin Remarks</th>
                    <th className="py-3.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {claims.map((claim) => (
                    <tr key={claim.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{claim.claim_code}</span>
                          {claim.is_demo === 1 && <DemoDataTag />}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-900">{claim.product_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {claim.product_category} · {claim.image_count ?? 0} photo(s)
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                        {formatShortDate(claim.created_at)}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-right text-slate-900 font-semibold whitespace-nowrap">
                        {formatCurrency(claim.claim_amount)}
                      </td>
                      <td className="py-3.5 px-4">
                        <CustomerTruthScanLabel
                          truthscan={claim.truthscan_summary}
                          isSimulated={claim.is_demo === 1}
                          pending={claim.status === 'AI Verification Pending'}
                        />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {renderTruthScanConfidence(claim)}
                      </td>
                      <td className="py-3.5 px-4">
                        <ClaimStatusLabel status={claim.status} />
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 max-w-[200px] truncate">
                        {claim.admin_remarks || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onInspectClaim(claim.id)}
                          className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                          <span>View Details</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
