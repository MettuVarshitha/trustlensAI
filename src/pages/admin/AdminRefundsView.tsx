import { useEffect, useState } from 'react';
import { Receipt, Search, ShieldAlert } from 'lucide-react';
import { apiGet, apiPatch } from '../../api/client';
import {
  DemoDataTag,
  EmptyState,
  RefundStatusLabel,
  formatCurrency,
  formatDateTime,
} from '../../components/StatusIndicator';
import type { RefundRecord, RefundStatus } from '../../types';

export function AdminRefundsView({
  onInspectClaim,
}: {
  onInspectClaim: (claimId: number) => void;
}) {
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const load = () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (statusFilter !== 'all') params.set('status', statusFilter);

    apiGet<{ refunds: RefundRecord[] }>(`/api/admin/refunds?${params.toString()}`)
      .then((res) => setRefunds(res.refunds))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const timer = setTimeout(load, 150);
    return () => clearTimeout(timer);
  }, [search, statusFilter]);

  const updateStatus = async (refundId: number, refund_status: RefundStatus) => {
    setUpdatingId(refundId);
    try {
      await apiPatch(`/api/admin/refunds/${refundId}`, {
        refund_status,
        notes: `Simulated status updated to ${refund_status} by administrator.`,
      });
      load();
    } catch {
      // Handled gracefully if session expired or request failed
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="tl-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-2.5 text-xs text-slate-300 max-w-xl">
          <div className="w-8 h-8 rounded-lg bg-amber-500/12 border border-amber-500/25 flex items-center justify-center text-amber-300 shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <p className="leading-relaxed">
            <span className="font-semibold text-slate-100">Simulated Refund Processing</span> — updates claim status and notifies customers without executing real financial transactions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID, customer, ref..."
              className="tl-input pl-8 pr-3 py-2 rounded-xl text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="tl-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">All Refund Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Processing">Processing</option>
            <option value="Completed">Completed</option>
            <option value="Failed">Failed</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl tl-card animate-pulse" />
      ) : refunds.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No refund records yet"
          description="Refund records are created automatically when an administrator accepts a customer return claim."
        />
      ) : (
        <div className="tl-card rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-purple-200/70">
                  <th className="py-3.5 px-4">Claim ID</th>
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">Reference</th>
                  <th className="py-3.5 px-4 text-right">Amount</th>
                  <th className="py-3.5 px-4">Current Status</th>
                  <th className="py-3.5 px-4">Updated</th>
                  <th className="py-3.5 px-4 text-right">Simulate Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-purple-400/10 text-xs">
                {refunds.map((r) => (
                  <tr key={r.id} className="hover:bg-purple-500/[0.06] transition-colors">
                    <td className="py-3.5 px-4 font-mono-tabular">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectClaim(r.claim_id)}
                          className="text-violet-300 hover:text-violet-200 font-semibold cursor-pointer transition-colors"
                        >
                          {r.claim_code}
                        </button>
                        {r.is_demo === 1 && <DemoDataTag />}
                      </div>
                      <div className="text-[11px] text-slate-400 font-sans truncate max-w-[180px]">
                        {r.product_name}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-slate-100 font-medium">{r.customer_name}</div>
                      <div className="text-[11px] text-slate-400">{r.customer_email}</div>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {r.transaction_ref}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-right font-semibold text-slate-50 whitespace-nowrap">
                      {formatCurrency(r.refund_amount)}
                    </td>
                    <td className="py-3.5 px-4">
                      <RefundStatusLabel status={r.refund_status} />
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatDateTime(r.updated_at)}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <select
                        disabled={updatingId === r.id}
                        value={r.refund_status}
                        onChange={(e) => updateStatus(r.id, e.target.value as RefundStatus)}
                        className="tl-input px-3 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-50"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Processing">Processing</option>
                        <option value="Completed">Completed</option>
                        <option value="Failed">Failed</option>
                      </select>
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
