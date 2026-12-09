import { useEffect, useState } from 'react';
import { AlertCircle, Eye, Search, Users, X } from 'lucide-react';
import { apiGet } from '../../api/client';
import { ModalPortal } from '../../components/ModalPortal';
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
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<{ member: MemberRow; claims: ClaimSummary[] } | null>(
    null
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      setError('');
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (filter !== 'all') params.set('filter', filter);
      apiGet<{ members: MemberRow[] }>(`/api/admin/members?${params.toString()}`)
        .then((res) => setMembers(res.members))
        .catch((err) =>
          setError(err instanceof Error ? err.message : 'Failed to load customer directory.')
        )
        .finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [search, filter]);

  const openProfile = async (id: string | number) => {
    setError('');
    try {
      const res = await apiGet<{ member: MemberRow; claims: ClaimSummary[] }>(
        `/api/admin/members/${encodeURIComponent(String(id))}`
      );
      setSelected(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customer claim history.');
    }
  };

  useEffect(() => {
    if (!selected) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selected]);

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
              placeholder="Search customer name, email, phone..."
              className="tl-input w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
            />
          </div>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="tl-input min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm sm:w-64"
          >
            <option value="all">All Registered Customers</option>
            <option value="with_claims">With Submitted Claims</option>
            <option value="no_claims">No Claims Yet</option>
          </select>
        </div>
        <div className="text-xs font-mono-tabular text-slate-500 shrink-0">
          {loading ? 'Loading...' : `${members.length} ${members.length === 1 ? 'member' : 'members'}`}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="h-64 rounded-2xl tl-card animate-pulse" />
      ) : members.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No registered customers found"
          description="Registered customer accounts will appear here as users sign up on the Customer Portal."
        />
      ) : (
        <>
          {/* Mobile & Tablet card list */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
            {members.map((m) => (
              <div key={m.id} className="tl-card rounded-2xl p-3.5 space-y-3 text-xs min-w-0">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-xs font-semibold text-blue-700 shrink-0">
                    {getInitials(m.full_name)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-slate-900 truncate">
                        {m.full_name}
                      </span>
                      {m.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <div className="text-slate-600 truncate">{m.email}</div>
                    <div className="text-slate-500 mt-0.5">
                      {m.phone || 'No phone'} · Joined {formatShortDate(m.created_at)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 tl-surface-inset rounded-xl p-2.5 text-center font-mono-tabular">
                  <div>
                    <div className="text-[10px] uppercase text-slate-500 font-sans">Claims</div>
                    <div className="font-bold text-slate-900">{m.total_claims}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500 font-sans">Accepted</div>
                    <div className="font-bold text-emerald-700">{m.accepted_claims || 0}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500 font-sans">Rejected</div>
                    <div className="font-bold text-rose-700">{m.rejected_claims || 0}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openProfile(m.id)}
                  className="tl-btn-secondary w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-blue-600" />
                  <span>View Claim History</span>
                </button>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden xl:block tl-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3.5 px-4">Customer</th>
                    <th className="py-3.5 px-4">Contact</th>
                    <th className="py-3.5 px-4">Registered</th>
                    <th className="py-3.5 px-4 text-right">Total Claims</th>
                    <th className="py-3.5 px-4 text-right">Accepted</th>
                    <th className="py-3.5 px-4 text-right">Rejected</th>
                    <th className="py-3.5 px-4 text-right">Profile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {members.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-[11px] font-semibold text-blue-700 shrink-0">
                            {getInitials(m.full_name)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-slate-900 truncate">{m.full_name}</span>
                              {m.is_demo === 1 && <DemoDataTag />}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">{m.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">
                        <div>{m.phone || '—'}</div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                          {m.address || '—'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                        {formatShortDate(m.created_at)}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-right text-slate-900 font-semibold">
                        {m.total_claims}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-right text-emerald-700 font-medium">
                        {m.accepted_claims || 0}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-right text-rose-700 font-medium">
                        {m.rejected_claims || 0}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openProfile(m.id)}
                          className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                          <span>View History</span>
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

      {selected && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4 lg:p-6"
            onClick={() => setSelected(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              className="bg-white sm:border border-slate-200 rounded-none sm:rounded-2xl w-full max-w-3xl h-[100dvh] sm:h-auto sm:max-h-[88dvh] flex flex-col overflow-hidden shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-xs font-semibold text-blue-700 shrink-0">
                    {getInitials(selected.member.full_name)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-display font-semibold text-sm sm:text-base text-slate-900 truncate">
                        {selected.member.full_name}
                      </h3>
                      {selected.member.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                      {selected.member.email} · Registered {formatShortDate(selected.member.created_at)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer shrink-0"
                  aria-label="Close member history"
                >
                  <X className="w-5 h-5 sm:w-4 sm:h-4" />
                </button>
              </div>

              <div className="p-3.5 sm:p-6 overflow-y-auto overscroll-contain flex-1 min-h-0 space-y-4 tl-pb-safe">
                {selected.claims.length === 0 ? (
                  <div className="tl-surface-inset rounded-xl p-6 text-center text-sm text-slate-500">
                    This customer has not submitted any claims yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 tl-surface-inset rounded-2xl overflow-hidden">
                    {selected.claims.map((c) => (
                      <div
                        key={c.id}
                        className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-white transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 font-mono-tabular font-semibold text-slate-900 flex-wrap">
                            <span className="truncate">
                              {c.claim_code} · {c.product_name}
                            </span>
                            {c.is_demo === 1 && <DemoDataTag />}
                          </div>
                          <div className="text-slate-500 mt-0.5 font-mono-tabular">
                            {formatShortDate(c.created_at)} · {formatCurrency(c.claim_amount)}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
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
                            className="tl-btn-secondary w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-xl sm:rounded-lg text-xs font-medium cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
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
        </ModalPortal>
      )}
    </div>
  );
}
