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
      totalAmount += amt;
      if (r.refund_status === 'Completed') {
        completedAmount += amt;
        completedCount += 1;
      } else if (r.refund_status === 'Pending' || r.refund_status === 'Processing') {
        pendingAmount += amt;
        pendingCount += 1;
      }
    }
    return { totalAmount, completedAmount, completedCount, pendingAmount, pendingCount };
  }, [refunds]);

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-xl tl-card animate-pulse" />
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
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="tl-card rounded-xl p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-400">Total Refund Value</div>
            <div className="font-mono-tabular text-xl font-bold text-slate-50 mt-1">
              {formatCurrency(totals.totalAmount)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
              {refunds.length} {refunds.length === 1 ? 'record' : 'records'}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-300 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
        </div>

        <div className="tl-card rounded-xl p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-400">Completed Refunds</div>
            <div className="font-mono-tabular text-xl font-bold text-emerald-300 mt-1">
              {formatCurrency(totals.completedAmount)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
              {totals.completedCount} completed
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>

        <div className="tl-card rounded-xl p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-400">In Progress / Pending</div>
            <div className="font-mono-tabular text-xl font-bold text-amber-300 mt-1">
              {formatCurrency(totals.pendingAmount)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">
              {totals.pendingCount} awaiting completion
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
        </div>
      </div>

      <div className="tl-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-purple-400/15 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-semibold text-sm text-slate-100">My Simulated Refunds</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Simulated refund workflow tracking (no live payment gateways connected)
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-purple-200/70">
                <th className="py-3.5 px-4">Claim ID</th>
                <th className="py-3.5 px-4">Product</th>
                <th className="py-3.5 px-4">Reference</th>
                <th className="py-3.5 px-4 text-right">Refund Amount</th>
                <th className="py-3.5 px-4">Refund Status</th>
                <th className="py-3.5 px-4">Updated Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-purple-400/10 text-xs">
              {refunds.map((ref) => (
                <tr key={ref.id} className="hover:bg-purple-500/[0.06] transition-colors">
                  <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-200 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span>{ref.claim_code}</span>
                      {ref.is_demo === 1 && <DemoDataTag />}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-slate-100 font-medium">{ref.product_name}</td>
                  <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                    {ref.transaction_ref}
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-right font-semibold text-slate-50 whitespace-nowrap">
                    {formatCurrency(ref.refund_amount)}
                  </td>
                  <td className="py-3.5 px-4">
                    <RefundStatusLabel status={ref.refund_status} />
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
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
