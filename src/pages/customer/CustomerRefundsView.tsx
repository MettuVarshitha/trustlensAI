import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Receipt, Wallet } from 'lucide-react';
import { apiGet } from '../../api/client';
import {
  DemoDataTag,
  EmptyState,
  RefundStatusLabel,
  formatCurrency,
  formatDateTime,
} from '../../components/StatusIndicator';
import type { RefundRecord } from '../../types';

export function CustomerRefundsView() {
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiGet<{ refunds: RefundRecord[] }>('/api/customer/refunds')
      .then((res) => setRefunds(res.refunds))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const totals = useMemo(() => {
    let totalAmount = 0;
    let completedAmount = 0;
    let completedCount = 0;
    let pendingAmount = 0;
    let pendingCount = 0;
    for (const r of refunds) {
      const amt = Number(r.refund_amount || 0);
      if (r.claim_status !== 'Rejected' && r.refund_status !== 'Failed') {
        totalAmount += amt;
      }
      if (r.refund_status === 'Completed') {
        completedAmount += amt;
        completedCount += 1;
      } else if (
        r.claim_status !== 'Rejected' &&
        (r.refund_status === 'Pending' || r.refund_status === 'Processing')
      ) {
        pendingAmount += amt;
        pendingCount += 1;
      }
    }
    return { totalAmount, completedAmount, completedCount, pendingAmount, pendingCount };
  }, [refunds]);

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className={`h-24 rounded-xl tl-card animate-pulse ${idx === 0 ? 'col-span-2 sm:col-span-1' : ''}`}
            />
          ))}
        </div>
        <div className="h-56 rounded-2xl tl-card animate-pulse" />
      </div>
    );
  }

  if (refunds.length === 0) {
    return (
      <EmptyState
        icon={Receipt}
        title="No refunds yet"
        description="Simulated refund records appear here once an administrator accepts one of your return claims."
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Real data summary strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="col-span-2 sm:col-span-1 tl-card rounded-xl p-3.5 sm:p-5 flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs text-slate-500">Active Refund Value</div>
            <div className="font-mono-tabular text-xl font-bold text-slate-900 mt-1 truncate">
              {formatCurrency(totals.totalAmount)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
              {refunds.length} {refunds.length === 1 ? 'record' : 'records'}
            </div>
          </div>
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
        </div>

        <div className="tl-card rounded-xl p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs text-slate-500 truncate">Completed</div>
            <div className="font-mono-tabular text-base sm:text-xl font-bold text-emerald-700 mt-1 truncate">
              {formatCurrency(totals.completedAmount)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular truncate">
              {totals.completedCount} completed
            </div>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>

        <div className="tl-card rounded-xl p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs text-slate-500 truncate">In Progress</div>
            <div className="font-mono-tabular text-base sm:text-xl font-bold text-amber-700 mt-1 truncate">
              {formatCurrency(totals.pendingAmount)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular truncate">
              {totals.pendingCount} pending
            </div>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Mobile & Tablet card list */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
        {refunds.map((ref) => (
          <div key={ref.id} className="tl-card rounded-2xl p-3.5 space-y-2.5 text-xs min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-mono-tabular font-semibold text-slate-900">
                  <span className="truncate">{ref.claim_code}</span>
                  {ref.is_demo === 1 && <DemoDataTag />}
                </div>
                <div className="font-semibold text-sm text-slate-900 mt-0.5 truncate">
                  {ref.product_name}
                </div>
                <div className="font-mono-tabular text-[11px] text-slate-500 truncate mt-0.5">
                  Ref {ref.transaction_ref}
                </div>
              </div>
              <div className="font-mono-tabular text-sm font-bold text-slate-900 shrink-0">
                {formatCurrency(ref.refund_amount)}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <RefundStatusLabel status={ref.refund_status} claimStatus={ref.claim_status} />
              <span className="font-mono-tabular text-[11px] text-slate-500">
                {formatDateTime(ref.updated_at)}
              </span>
            </div>
            {ref.notes && (
              <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5 leading-relaxed">
                {ref.notes}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Desktop table */}
      <div className="hidden xl:block tl-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-semibold text-sm text-slate-900">
              My Simulated Refunds
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Simulated refund workflow tracking (no live payment gateways connected)
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                <th className="py-3.5 px-4">Claim ID</th>
                <th className="py-3.5 px-4">Product</th>
                <th className="py-3.5 px-4">Reference</th>
                <th className="py-3.5 px-4 text-right">Refund Amount</th>
                <th className="py-3.5 px-4">Refund Status</th>
                <th className="py-3.5 px-4">Notes</th>
                <th className="py-3.5 px-4">Updated Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {refunds.map((ref) => (
                <tr key={ref.id} className="hover:bg-slate-50 transition-colors">
                  <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span>{ref.claim_code}</span>
                      {ref.is_demo === 1 && <DemoDataTag />}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-slate-900 font-medium">{ref.product_name}</td>
                  <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                    {ref.transaction_ref}
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-right font-semibold text-slate-900 whitespace-nowrap">
                    {formatCurrency(ref.refund_amount)}
                  </td>
                  <td className="py-3.5 px-4">
                    <RefundStatusLabel status={ref.refund_status} claimStatus={ref.claim_status} />
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 max-w-[240px] truncate" title={ref.notes}>
                    {ref.notes || '—'}
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                    {formatDateTime(ref.updated_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
