import { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  CheckCircle2,
  Clock,
  DollarSign,
  Eye,
  Image as ImageIcon,
  Search,
  Users,
  XCircle,
} from 'lucide-react';
import { apiGet } from '../../api/client';
import {
  AIPredictionBarChart,
  ClaimStatusDoughnut,
  MonthlyUploadChart,
  RefundAnalyticsChart,
} from '../../components/Charts';
import {
  AIAssessmentLabel,
  AIModelStatusBanner,
  ClaimStatusLabel,
  ConfidenceLabel,
  DemoDataTag,
  EmptyState,
  MetricCard,
  formatCurrency,
  formatShortDate,
} from '../../components/StatusIndicator';
import type { AIHealthStatus, AdminDashboardResponse } from '../../types';

export function AdminDashboardView({
  onInspectClaim,
}: {
  onInspectClaim: (claimId: number) => void;
}) {
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [aiHealth, setAiHealth] = useState<AIHealthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [aiFilter, setAiFilter] = useState('all');
  const [sortField, setSortField] = useState('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const fetchDashboard = () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (aiFilter !== 'all') params.set('ai', aiFilter);
    params.set('sort', sortField);
    params.set('order', sortOrder);

    apiGet<AdminDashboardResponse>(`/api/admin/dashboard?${params.toString()}`)
      .then((res) => setData(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    apiGet<AIHealthStatus>('/api/admin/ai-status').then(setAiHealth).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setTimeout(fetchDashboard, 150);
    return () => clearTimeout(timer);
  }, [search, statusFilter, aiFilter, sortField, sortOrder]);

  const toggleSort = (field: string) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="h-20 rounded-2xl tl-card animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl tl-card animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-2xl tl-card animate-pulse" />
      </div>
    );
  }

  if (!data) return null;

  const { stats, charts, recentSubmissions } = data;

  return (
    <div className="space-y-6">
      <AIModelStatusBanner health={aiHealth} />

      {/* 6 KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <MetricCard
          label="Total Members"
          value={stats.totalMembers}
          delta={stats.deltas.members}
          icon={Users}
          accent="violet"
        />
        <MetricCard
          label="Images Uploaded"
          value={stats.totalImages}
          delta={stats.deltas.images}
          icon={ImageIcon}
          accent="cyan"
        />
        <MetricCard
          label="Accepted Claims"
          value={stats.acceptedClaims}
          delta={stats.deltas.accepted}
          icon={CheckCircle2}
          accent="emerald"
        />
        <MetricCard
          label="Rejected Claims"
          value={stats.rejectedClaims}
          delta={stats.deltas.rejected}
          icon={XCircle}
          accent="rose"
        />
        <MetricCard
          label="Pending Claims"
          value={stats.pendingClaims}
          icon={Clock}
          accent="amber"
          helper="Awaiting review"
        />
        <MetricCard
          label="Total Refund Amount"
          value={formatCurrency(stats.totalRefundAmount)}
          icon={DollarSign}
          accent="cyan"
          helper="Simulated refunds"
        />
      </div>

      {/* 4 Chart.js Visualizations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Monthly Image Upload Trends
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Volume of product return photos ingested per month
          </p>
          <MonthlyUploadChart data={charts.monthlyUploadTrends} />
        </div>

        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Claim Decisions Breakdown
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Accepted vs Rejected vs Pending claims across live records
          </p>
          <ClaimStatusDoughnut
            accepted={charts.claimStatusSummary.accepted}
            rejected={charts.claimStatusSummary.rejected}
            pending={charts.claimStatusSummary.pending}
          />
        </div>

        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            AI Detection Outcomes (AI Vision)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            {data.demoMode
              ? 'SIMULATED demo classifications across sample product images (models not active)'
              : 'Combined assessment distribution across uploaded images'}
          </p>
          <AIPredictionBarChart data={charts.aiPredictionBreakdown} />
        </div>

        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Refund Amount Analytics
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Total simulated refund dollar volume by status
          </p>
          <RefundAnalyticsChart data={charts.refundAnalytics} />
        </div>
      </div>

      {/* Recent Submissions Table */}
      <div className="tl-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-purple-400/15 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display font-semibold text-sm text-slate-100">
              Recent Submissions
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Live claims queue with search, sorting, and AI assessment filters
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, customer, product..."
                className="tl-input pl-8 pr-3 py-2 rounded-xl text-xs"
              />
            </div>

            <select
              value={aiFilter}
              onChange={(e) => setAiFilter(e.target.value)}
              className="tl-input px-3 py-2 rounded-xl text-xs"
            >
              <option value="all">All AI Results</option>
              <option value="Likely AI-Generated">Likely AI-Generated</option>
              <option value="Likely Genuine">Likely Genuine</option>
              <option value="Uncertain – Manual Review Required">Uncertain</option>
              <option value="Detection Unavailable">Detection Unavailable</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="tl-input px-3 py-2 rounded-xl text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="Manual Review Required">Manual Review Required</option>
              <option value="AI Verification Completed">AI Verification Completed</option>
              <option value="Additional Evidence Requested">Evidence Requested</option>
              <option value="Accepted">Accepted</option>
              <option value="Rejected">Rejected</option>
              <option value="Refund Processing">Refund Processing</option>
              <option value="Refund Completed">Refund Completed</option>
            </select>
          </div>
        </div>

        {recentSubmissions.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={ImageIcon}
              title="No claim submissions yet"
              description="Once registered customers submit product return claims and evidence photos, they will appear here for AI verification and manual review."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="tl-table-head text-[11px] font-semibold uppercase tracking-wider text-purple-200/70">
                  <th className="py-3.5 px-4">Claim ID</th>
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('product_name')}
                      className="inline-flex items-center gap-1 hover:text-slate-100 cursor-pointer uppercase tracking-wider"
                    >
                      <span>Product</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3.5 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('created_at')}
                      className="inline-flex items-center gap-1 hover:text-slate-100 cursor-pointer uppercase tracking-wider"
                    >
                      <span>Upload Date</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3.5 px-4">AI Detection Result</th>
                  <th className="py-3.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('confidence')}
                      className="inline-flex items-center gap-1 hover:text-slate-100 cursor-pointer uppercase tracking-wider"
                    >
                      <span>Confidence</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3.5 px-4">Claim Status</th>
                  <th className="py-3.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-purple-400/10 text-xs">
                {recentSubmissions.map((row) => (
                  <tr key={row.id} className="hover:bg-purple-500/[0.06] transition-colors">
                    <td className="py-3.5 px-4 font-mono-tabular font-medium text-slate-200 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span>{row.claim_code}</span>
                        {row.is_demo === 1 && <DemoDataTag />}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-100">{row.customer_name}</div>
                      <div className="text-[11px] text-slate-400">{row.customer_email}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-100">{row.product_name}</div>
                      <div className="text-[11px] text-slate-400 font-mono-tabular">
                        {formatCurrency(row.claim_amount)} · {row.image_count ?? 0} img
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatShortDate(row.created_at)}
                    </td>
                    <td className="py-3.5 px-4">
                      <AIAssessmentLabel
                        assessment={row.overall_ai_assessment}
                        isSimulated={row.is_demo === 1}
                        pending={row.status === 'AI Verification Pending'}
                      />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <ConfidenceLabel
                        score={row.overall_confidence_score}
                        level={row.overall_confidence_level}
                        assessment={row.overall_ai_assessment}
                        pending={row.status === 'AI Verification Pending'}
                      />
                    </td>
                    <td className="py-3.5 px-4">
                      <ClaimStatusLabel status={row.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectClaim(row.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/35 text-violet-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Inspect</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
