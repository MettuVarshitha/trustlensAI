import { useEffect, useState } from 'react';
import { Eye, Search, Users, X } from 'lucide-react';
import { apiGet } from '../../api/client';
import {
  AIAssessmentLabel,
  ClaimStatusLabel,
  DemoDataTag,
  EmptyState,
  formatCurrency,
  formatShortDate,
} from '../../components/StatusIndicator';
import type { ClaimSummary } from '../../types';

interface MemberRow {
  id: string | number;
  full_name: string;
  email: string;
  phone: string;
  address: string;
  is_demo?: number;
  created_at: string;
  total_claims: number;
  accepted_claims: number;
  rejected_claims: number;
}

function getInitials(name: string): string {
  return (name || 'CU')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
}

export function AdminMembersView({
  onInspectClaim,
}: {
  onInspectClaim: (claimId: number) => void;
}) {
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<{ member: MemberRow; claims: ClaimSummary[] } | null>(
    null
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (filter !== 'all') params.set('filter', filter);
      apiGet<{ members: MemberRow[] }>(`/api/admin/members?${params.toString()}`)
        .then((res) => setMembers(res.members))
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [search, filter]);

  const openProfile = async (id: string | number) => {
    try {
      const res = await apiGet<{ member: MemberRow; claims: ClaimSummary[] }>(
        `/api/admin/members/${encodeURIComponent(String(id))}`
      );
      setSelected(res);
    } catch {
      // Handled gracefully if session expired or request failed
    }
  };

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
              placeholder="Search customer name, email, phone..."
              className="tl-input w-full pl-10 pr-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="tl-input px-3.5 py-2.5 rounded-xl text-sm"
          >
            <option value="all">All Registered Customers</option>
            <option value="with_claims">With Submitted Claims</option>
            <option value="no_claims">No Claims Yet</option>
          </select>
        </div>
        <div className="text-xs font-mono-tabular text-slate-400">
          {loading ? 'Loading...' : `${members.length} ${members.length === 1 ? 'member' : 'members'}`}
        </div>
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl tl-card animate-pulse" />
      ) : members.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No registered customers found"
          description="Registered customer accounts will appear here as users sign up on the Customer Portal."
        />
      ) : (
        <div className="tl-card rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-purple-200/70">
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">Contact</th>
                  <th className="py-3.5 px-4">Registered</th>
                  <th className="py-3.5 px-4 text-right">Total Claims</th>
                  <th className="py-3.5 px-4 text-right">Accepted</th>
                  <th className="py-3.5 px-4 text-right">Rejected</th>
                  <th className="py-3.5 px-4 text-right">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-purple-400/10 text-xs">
                {members.map((m) => (
                  <tr key={m.id} className="hover:bg-purple-500/[0.06] transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-[11px] font-semibold text-violet-200 shrink-0">
                          {getInitials(m.full_name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-100 truncate">{m.full_name}</span>
                            {m.is_demo === 1 && <DemoDataTag />}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{m.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-300">
                      <div>{m.phone || '—'}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                        {m.address || '—'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatShortDate(m.created_at)}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-right text-slate-100 font-semibold">
                      {m.total_claims}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-right text-emerald-400">
                      {m.accepted_claims || 0}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-right text-rose-400">
                      {m.rejected_claims || 0}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openProfile(m.id)}
                        className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5 text-violet-300" />
                        <span>View History</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {selected && (
        <div
          className="fixed inset-0 z-50 bg-[#04020B]/82 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="tl-card rounded-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden border-purple-400/20 shadow-2xl shadow-black/70"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-purple-400/15 bg-[#100824]/92 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-xs font-semibold text-violet-200 shrink-0">
                  {getInitials(selected.member.full_name)}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display font-semibold text-base text-slate-50 truncate">
                      {selected.member.full_name}
                    </h3>
                    {selected.member.is_demo === 1 && <DemoDataTag />}
                  </div>
                  <p className="text-xs text-slate-400 truncate">
                    {selected.member.email} · Registered {formatShortDate(selected.member.created_at)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
                aria-label="Close member history"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {selected.claims.length === 0 ? (
                <div className="tl-surface-inset rounded-xl p-6 text-center text-sm text-slate-400">
                  This customer has not submitted any claims yet.
                </div>
              ) : (
                <div className="divide-y divide-purple-400/12 tl-surface-inset rounded-2xl overflow-hidden">
                  {selected.claims.map((c) => (
                    <div
                      key={c.id}
                      className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-purple-500/[0.06] transition-colors"
                    >
                      <div>
                        <div className="flex items-center gap-2 font-mono-tabular font-semibold text-slate-100">
                          <span>
                            {c.claim_code} · {c.product_name}
                          </span>
                          {c.is_demo === 1 && <DemoDataTag />}
                        </div>
                        <div className="text-slate-400 mt-0.5 font-mono-tabular">
                          {formatShortDate(c.created_at)} · {formatCurrency(c.claim_amount)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3.5">
                        <AIAssessmentLabel
                          assessment={c.overall_ai_assessment}
                          isSimulated={c.is_demo === 1}
                        />
                        <ClaimStatusLabel status={c.status} />
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(null);
                            onInspectClaim(c.id);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/35 text-violet-200 font-medium cursor-pointer transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Inspect</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
