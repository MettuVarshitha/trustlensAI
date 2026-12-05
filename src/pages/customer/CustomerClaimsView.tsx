import { useEffect, useState } from 'react';
import { Eye, Filter, FolderKanban, Search } from 'lucide-react';
import { apiGet } from '../../api/client';
import {
  AIAssessmentLabel,
  ClaimStatusLabel,
  ConfidenceLabel,
  DemoDataTag,
  EmptyState,
  formatCurrency,
  formatShortDate,
} from '../../components/StatusIndicator';
import type { ClaimSummary } from '../../types';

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
  }, [search, status]);

  useEffect(() => {
    const hasPendingAi = claims.some((c) => c.status === 'AI Verification Pending');
    if (!hasPendingAi) return;
    const interval = window.setInterval(() => fetchClaims(true), 3000);
    return () => window.clearInterval(interval);
  }, [claims, search, status]);

  return (
    <div className="space-y-5">
      <div className="tl-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID or product..."
              className="tl-input w-full pl-10 pr-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <div className="relative">
            <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="tl-input pl-8 pr-4 py-2.5 rounded-xl text-sm"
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
        <div className="text-xs font-mono-tabular text-slate-400">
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
        <div className="tl-card rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-purple-200/70">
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
              <tbody className="divide-y divide-purple-400/10 text-xs">
                {claims.map((claim) => (
                  <tr key={claim.id} className="hover:bg-purple-500/[0.06] transition-colors">
                    <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-200 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{claim.claim_code}</span>
                        {claim.is_demo === 1 && <DemoDataTag />}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-100">{claim.product_name}</div>
                      <div className="text-[11px] text-slate-400">
                        {claim.product_category} · {claim.image_count ?? 0} photo(s)
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatShortDate(claim.created_at)}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-right text-slate-100 font-medium whitespace-nowrap">
                      {formatCurrency(claim.claim_amount)}
                    </td>
                    <td className="py-3.5 px-4">
                      <AIAssessmentLabel
                        assessment={claim.overall_ai_assessment}
                        isSimulated={claim.is_demo === 1}
                        pending={claim.status === 'AI Verification Pending'}
                      />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <ConfidenceLabel
                        score={claim.overall_confidence_score}
                        level={claim.overall_confidence_level}
                        assessment={claim.overall_ai_assessment}
                        pending={claim.status === 'AI Verification Pending'}
                      />
                    </td>
                    <td className="py-3.5 px-4">
                      <ClaimStatusLabel status={claim.status} />
                    </td>
                    <td className="py-3.5 px-4 text-slate-400 max-w-[200px] truncate">
                      {claim.admin_remarks || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectClaim(claim.id)}
                        className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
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
        </div>
      )}
    </div>
  );
}
