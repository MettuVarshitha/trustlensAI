import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  RotateCcw,
} from 'lucide-react';
import { apiGet, downloadAuthorizedFile } from '../../api/client';
import {
  AIAssessmentLabel,
  ClaimStatusLabel,
  DemoDataTag,
  EmptyState,
  formatCurrency,
  formatDateTime,
  formatShortDate,
} from '../../components/StatusIndicator';
import type { AdminReportRow, ClaimStatus, CombinedAssessment } from '../../types';

export function AdminReportsView() {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [status, setStatus] = useState('all');
  const [decision, setDecision] = useState('all');
  const [rows, setRows] = useState<AdminReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [error, setError] = useState('');

  const buildParams = () => {
    const p = new URLSearchParams();
    if (startDate) p.set('startDate', startDate);
    if (endDate) p.set('endDate', endDate);
    if (status !== 'all') p.set('status', status);
    if (decision !== 'all') p.set('decision', decision);
    return p.toString();
  };

  useEffect(() => {
    setLoading(true);
    setError('');
    apiGet<{ rows: AdminReportRow[] }>(`/api/admin/reports/preview?${buildParams()}`)
      .then((res) => setRows(res.rows))
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load report preview.')
      )
      .finally(() => setLoading(false));
  }, [startDate, endDate, status, decision]);

  const handleDownloadCsv = async () => {
    setError('');
    setExportingCsv(true);
    try {
      await downloadAuthorizedFile(
        `/api/admin/reports/csv?${buildParams()}`,
        'trustlens-claims-report.csv'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download CSV report.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleDownloadPdf = async () => {
    setError('');
    setExportingPdf(true);
    try {
      await downloadAuthorizedFile(
        `/api/admin/reports/pdf?${buildParams()}`,
        'trustlens-claims-report.pdf'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download PDF report.');
    } finally {
      setExportingPdf(false);
    }
  };

  const hasFilters = Boolean(startDate || endDate || status !== 'all' || decision !== 'all');

  const resetFilters = () => {
    setStartDate('');
    setEndDate('');
    setStatus('all');
    setDecision('all');
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="tl-card rounded-2xl p-3.5 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-3.5">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
              <Calendar className="w-3.5 h-3.5 text-blue-600" />
              <span>Start Date</span>
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2 rounded-xl text-base sm:text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
              <Calendar className="w-3.5 h-3.5 text-blue-600" />
              <span>End Date</span>
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2 rounded-xl text-base sm:text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Review Decision
            </label>
            <select
              value={decision}
              onChange={(e) => setDecision(e.target.value)}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2 rounded-xl text-base sm:text-sm"
            >
              <option value="all">All Claims (Reviewed & Pending)</option>
              <option value="reviewed">Reviewed Claims Only</option>
              <option value="Accepted">Accepted</option>
              <option value="Rejected">Rejected</option>
              <option value="Additional Evidence Requested">Additional Evidence Requested</option>
              <option value="Pending Review">Pending Admin Review</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Claim Status
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2 rounded-xl text-base sm:text-sm"
            >
              <option value="all">All Statuses</option>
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

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs font-mono-tabular text-slate-500">
              {loading ? 'Loading records...' : `${rows.length} ${rows.length === 1 ? 'record' : 'records'} ready for export`}
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer min-h-[36px]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset filters</span>
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              disabled={exportingCsv || loading}
              onClick={handleDownloadCsv}
              className="tl-btn-secondary inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-blue-600" />
              <span>{exportingCsv ? 'Preparing CSV...' : `Download CSV (${rows.length})`}</span>
            </button>
            <button
              type="button"
              disabled={exportingPdf || loading}
              onClick={handleDownloadPdf}
              className="tl-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <FileText className="w-4 h-4" />
              <span>{exportingPdf ? 'Generating PDF...' : `Download PDF (${rows.length})`}</span>
            </button>
          </div>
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
      ) : rows.length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="No records match the report filters"
          description="Adjust the date range, review decision, or status filter to preview and export claims."
        />
      ) : (
        <>
          {/* Mobile & Tablet card list */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
            {rows.map((r) => (
              <div key={r.claim_code} className="tl-card rounded-2xl p-3.5 space-y-2.5 text-xs min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap font-mono-tabular font-semibold text-slate-900">
                      <span>{r.claim_code}</span>
                      {r.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <div className="font-semibold text-sm text-slate-900 mt-0.5 truncate">
                      {r.product_name}
                    </div>
                    <div className="text-slate-600 truncate">
                      {r.customer_name} · {r.customer_email}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      Submitted {formatShortDate(r.created_at)}
                    </div>
                  </div>
                  <span className="font-mono-tabular text-sm font-bold text-slate-900 shrink-0">
                    {formatCurrency(r.claim_amount)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <AIAssessmentLabel
                    assessment={r.overall_ai_assessment as CombinedAssessment}
                    isSimulated={r.is_demo === 1}
                  />
                  <ClaimStatusLabel status={r.claim_status as ClaimStatus} />
                </div>

                <div className="tl-surface-inset rounded-xl p-2.5 space-y-1.5 text-[11px]">
                  <div className="flex justify-between gap-2 min-w-0">
                    <span className="text-slate-500 shrink-0">Detection Engine:</span>
                    <span className="font-medium text-slate-800 text-right truncate">
                      {r.detection_engine}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 min-w-0">
                    <span className="text-slate-500 shrink-0">Confidence:</span>
                    <span className="font-mono-tabular text-slate-800 text-right truncate">
                      {r.detection_confidence_display}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 min-w-0">
                    <span className="text-slate-500 shrink-0">Admin Decision:</span>
                    <span className="font-semibold text-slate-900 text-right truncate">
                      {r.admin_decision || 'Pending Review'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 min-w-0">
                    <span className="text-slate-500 shrink-0">Payment / Refund:</span>
                    <span className="font-medium text-slate-800 text-right truncate">
                      {r.payment_refund_status}
                    </span>
                  </div>
                  {(r.rejection_reason || r.admin_remarks) && (
                    <div className="pt-1.5 border-t border-slate-200 text-slate-600 leading-relaxed break-words">
                      {r.rejection_reason
                        ? `Reason: ${r.rejection_reason}`
                        : `Remarks: ${r.admin_remarks}`}
                    </div>
                  )}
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
                    <th className="py-3.5 px-4">Claim</th>
                    <th className="py-3.5 px-4">Customer</th>
                    <th className="py-3.5 px-4">Product & Amount</th>
                    <th className="py-3.5 px-4">Verification & Engine</th>
                    <th className="py-3.5 px-4">Admin Decision & Remarks</th>
                    <th className="py-3.5 px-4">Claim Status</th>
                    <th className="py-3.5 px-4">Payment / Refund</th>
                    <th className="py-3.5 px-4">Reviewed / Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {rows.map((r) => (
                    <tr key={r.claim_code} className="hover:bg-slate-50 transition-colors align-top">
                      <td className="py-3.5 px-4 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{r.claim_code}</span>
                          {r.is_demo === 1 && <DemoDataTag />}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-slate-900 font-medium">{r.customer_name}</div>
                        <div className="text-[11px] text-slate-500">{r.customer_email}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-slate-900 font-medium">{r.product_name}</div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          {r.product_category} · {formatCurrency(r.claim_amount)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 space-y-1">
                        <AIAssessmentLabel
                          assessment={r.overall_ai_assessment as CombinedAssessment}
                          isSimulated={r.is_demo === 1}
                        />
                        <div className="text-[11px] text-slate-600">
                          {r.detection_engine} ·{' '}
                          <span className="font-mono-tabular">{r.detection_confidence_display}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 max-w-[240px]">
                        <div className="font-semibold text-slate-900">
                          {r.admin_decision || 'Pending Review'}
                        </div>
                        {(r.rejection_reason || r.admin_remarks) && (
                          <div className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">
                            {r.rejection_reason
                              ? `Reason: ${r.rejection_reason}`
                              : r.admin_remarks}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <ClaimStatusLabel status={r.claim_status as ClaimStatus} />
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 font-medium">
                        {r.payment_refund_status}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                        <div>{formatShortDate(r.created_at)}</div>
                        {r.reviewed_at && (
                          <div className="text-[10px] text-slate-400">
                            Rev: {formatDateTime(r.reviewed_at)}
                          </div>
                        )}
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
