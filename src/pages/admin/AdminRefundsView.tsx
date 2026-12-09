import { useEffect, useState } from 'react';
import { AlertCircle, Receipt, Search, ShieldAlert } from 'lucide-react';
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
  const [error, setError] = useState('');

  const load = () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (statusFilter !== 'all') params.set('status', statusFilter);

    apiGet<{ refunds: RefundRecord[] }>(`/api/admin/refunds?${params.toString()}`)
      .then((res) => setRefunds(res.refunds))
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load refund records.')
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const timer = setTimeout(load, 150);
    return () => clearTimeout(timer);
  }, [search, statusFilter]);

  const updateStatus = async (refundId: number, refund_status: RefundStatus) => {
    setError('');
    setUpdatingId(refundId);
    try {
      await apiPatch(`/api/admin/refunds/${refundId}`, {
        refund_status,
        notes: `Refund status updated to ${refund_status} by administrator.`,
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update refund status.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="tl-card rounded-2xl p-3.5 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-3.5 sm:gap-4">
        <div className="flex items-start gap-2.5 text-xs text-slate-600 max-w-xl">
          <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <p className="leading-relaxed">
            <span className="font-semibold text-slate-900">Simulated Refund Processing</span> — updates refund and claim status and notifies customers. Refunds for rejected claims are automatically cancelled and locked.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID, customer, ref..."
              className="tl-input w-full min-h-[44px] pl-8 pr-3 py-2 rounded-xl text-base sm:text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="tl-input min-h-[44px] px-3 py-2 rounded-xl text-base sm:text-sm sm:w-52"
          >
            <option value="all">All Refund Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Processing">Processing</option>
            <option value="Completed">Completed</option>
            <option value="Failed">Cancelled / Failed</option>
          </select>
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
      ) : refunds.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No refund records yet"
          description="Refund records are created automatically when an administrator accepts a customer return claim."
        />
      ) : (
        <>
          {/* Mobile & Tablet card list */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
            {refunds.map((r) => {
              const isRejected = r.claim_status === 'Rejected';
              const isCompleted = r.refund_status === 'Completed';
              const isLocked = updatingId === r.id || isRejected || isCompleted;

              return (
                <div key={r.id} className="tl-card rounded-2xl p-3.5 space-y-3 text-xs min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap font-mono-tabular">
                        <button
                          type="button"
                          onClick={() => onInspectClaim(r.claim_id)}
                          className="text-blue-600 hover:text-blue-700 font-semibold cursor-pointer py-0.5"
                        >
                          {r.claim_code}
                        </button>
                        {r.is_demo === 1 && <DemoDataTag />}
                      </div>
                      <div className="font-semibold text-sm text-slate-900 mt-0.5 truncate">
                        {r.product_name}
                      </div>
                      <div className="text-slate-600 truncate">
                        {r.customer_name} · {r.customer_email}
                      </div>
                    </div>
                    <span className="font-mono-tabular text-sm font-bold text-slate-900 shrink-0">
                      {formatCurrency(r.refund_amount)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <RefundStatusLabel status={r.refund_status} claimStatus={r.claim_status} />
                    <span className="font-mono-tabular text-[11px] text-slate-500 truncate max-w-full">
                      {r.transaction_ref}
                    </span>
                  </div>

                  {r.notes && (
                    <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5 leading-relaxed">
                      {r.notes}
                    </p>
                  )}

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600">
                      Refund Processing State
                    </label>
                    <select
                      disabled={isLocked}
                      value={r.refund_status}
                      onChange={(e) => updateStatus(r.id, e.target.value as RefundStatus)}
                      className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3 py-2 rounded-xl text-base sm:text-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <option value="Pending">Pending</option>
                      <option value="Processing">Processing</option>
                      <option value="Completed">Completed</option>
                      <option value="Failed">Failed</option>
                    </select>
                    {isRejected && (
                      <p className="text-[11px] text-rose-700">
                        Locked — parent claim was rejected.
                      </p>
                    )}
                    {!isRejected && isCompleted && (
                      <p className="text-[11px] text-emerald-700">
                        Finalized — completed refunds cannot be reverted.
                      </p>
                    )}
                  </div>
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
                    <th className="py-3.5 px-4">Reference</th>
                    <th className="py-3.5 px-4 text-right">Amount</th>
                    <th className="py-3.5 px-4">Current Status</th>
                    <th className="py-3.5 px-4">Updated</th>
                    <th className="py-3.5 px-4 text-right">Simulate Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {refunds.map((r) => {
                    const isRejected = r.claim_status === 'Rejected';
                    const isCompleted = r.refund_status === 'Completed';
                    const isLocked = updatingId === r.id || isRejected || isCompleted;

                    return (
                      <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3.5 px-4 font-mono-tabular">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInspectClaim(r.claim_id)}
                              className="text-blue-600 hover:text-blue-700 font-semibold cursor-pointer transition-colors"
                            >
                              {r.claim_code}
                            </button>
                            {r.is_demo === 1 && <DemoDataTag />}
                          </div>
                          <div className="text-[11px] text-slate-500 font-sans truncate max-w-[180px]">
                            {r.product_name}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-900 font-medium">{r.customer_name}</div>
                          <div className="text-[11px] text-slate-500">{r.customer_email}</div>
                        </td>
                        <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                          {r.transaction_ref}
                        </td>
                        <td className="py-3.5 px-4 font-mono-tabular text-right font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrency(r.refund_amount)}
                        </td>
                        <td className="py-3.5 px-4">
                          <RefundStatusLabel status={r.refund_status} claimStatus={r.claim_status} />
                          {r.notes && (
                            <div className="text-[11px] text-slate-500 mt-1 max-w-[220px] truncate" title={r.notes}>
                              {r.notes}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                          {formatDateTime(r.updated_at)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex flex-col items-end gap-1">
                            <select
                              disabled={isLocked}
                              value={r.refund_status}
                              onChange={(e) => updateStatus(r.id, e.target.value as RefundStatus)}
                              className="tl-input px-3 py-1.5 min-h-[36px] rounded-lg text-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              <option value="Pending">Pending</option>
                              <option value="Processing">Processing</option>
                              <option value="Completed">Completed</option>
                              <option value="Failed">Failed</option>
                            </select>
                            {isRejected && (
                              <span className="text-[10px] text-rose-700 font-medium">
                                Locked (Claim Rejected)
                              </span>
                            )}
                            {!isRejected && isCompleted && (
                              <span className="text-[10px] text-emerald-700 font-medium">
                                Finalized
                              </span>
                            )}
                          </div>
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
