import { useEffect, useState } from 'react';
import { Calendar, Download, FileSpreadsheet } from 'lucide-react';
import { apiGet, authorizedUrl } from '../../api/client';
import {
  AIAssessmentLabel,
  ClaimStatusLabel,
  DemoDataTag,
  EmptyState,
  formatCurrency,
  formatShortDate,
} from '../../components/StatusIndicator';
import type { ClaimStatus, CombinedAssessment } from '../../types';

interface ReportRow {
  claim_code: string;
  customer_name: string;
  customer_email: string;
  product_name: string;
  product_category: string;
  claim_amount: number;
  claim_status: ClaimStatus;
  overall_ai_assessment: CombinedAssessment;
  overall_confidence_score: number | null;
  openai_outputs: string | null;
  admin_decision: string | null;
  rejection_reason: string | null;
  refund_status: string | null;
  is_demo?: number;
  created_at: string;
}

export function AdminReportsView() {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [status, setStatus] = useState('all');
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  const buildParams = () => {
    const p = new URLSearchParams();
    if (startDate) p.set('startDate', startDate);
    if (endDate) p.set('endDate', endDate);
    if (status !== 'all') p.set('status', status);
    return p.toString();
  };

  useEffect(() => {
    setLoading(true);
    apiGet<{ rows: ReportRow[] }>(`/api/admin/reports/preview?${buildParams()}`)
      .then((res) => setRows(res.rows))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [startDate, endDate, status]);

  const downloadCsv = () => {
    window.location.href = authorizedUrl(`/api/admin/reports/csv?${buildParams()}`);
  };

  return (
    <div className="space-y-5">
      <div className="tl-card rounded-2xl p-5 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3.5">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
              <Calendar className="w-3.5 h-3.5 text-violet-400" />
              <span>Start Date</span>
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="tl-input px-3.5 py-2 rounded-xl text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
              <Calendar className="w-3.5 h-3.5 text-violet-400" />
              <span>End Date</span>
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="tl-input px-3.5 py-2 rounded-xl text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Claim Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="tl-input px-3.5 py-2 rounded-xl text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="Manual Review Required">Manual Review Required</option>
              <option value="AI Verification Completed">AI Verification Completed</option>
              <option value="Accepted">Accepted</option>
              <option value="Rejected">Rejected</option>
              <option value="Refund Processing">Refund Processing</option>
              <option value="Refund Completed">Refund Completed</option>
            </select>
          </div>
        </div>

        <button
          type="button"
          onClick={downloadCsv}
          className="tl-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          <span>Download CSV Report ({rows.length})</span>
        </button>
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl tl-card animate-pulse" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="No records match the report filters"
          description="Adjust the date range or status filter, or wait for customer claims to be submitted."
        />
      ) : (
        <div className="tl-card rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-purple-200/70">
                  <th className="py-3.5 px-4">Claim ID</th>
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">Product</th>
                  <th className="py-3.5 px-4 text-right">Amount</th>
                  <th className="py-3.5 px-4">AI Assessment</th>
                  <th className="py-3.5 px-4">Claim Status</th>
                  <th className="py-3.5 px-4">Refund</th>
                  <th className="py-3.5 px-4">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-purple-400/10 text-xs">
                {rows.map((r) => (
                  <tr key={r.claim_code} className="hover:bg-purple-500/[0.06] transition-colors">
                    <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-200 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{r.claim_code}</span>
                        {r.is_demo === 1 && <DemoDataTag />}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-100 font-medium">{r.customer_name}</td>
                    <td className="py-3.5 px-4 text-slate-300">{r.product_name}</td>
                    <td className="py-3.5 px-4 font-mono-tabular text-right font-medium text-slate-100 whitespace-nowrap">
                      {formatCurrency(r.claim_amount)}
                    </td>
                    <td className="py-3.5 px-4">
                      <AIAssessmentLabel
                        assessment={r.overall_ai_assessment}
                        isSimulated={r.is_demo === 1}
                      />
                    </td>
                    <td className="py-3.5 px-4">
                      <ClaimStatusLabel status={r.claim_status} />
                    </td>
                    <td className="py-3.5 px-4 text-slate-300">{r.refund_status || 'None'}</td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatShortDate(r.created_at)}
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
