import { useEffect, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import { AlertTriangle, BarChart3, Image as ImageIcon, ScanSearch } from 'lucide-react';
import { apiGet } from '../../api/client';
import {
  AIPredictionBarChart,
  MonthlyUploadChart,
  RefundAnalyticsChart,
} from '../../components/Charts';
import { DemoDataTag, EmptyState, SimulatedTag, formatCurrency } from '../../components/StatusIndicator';

interface AnalyticsPayload {
  demoMode?: boolean;
  monthlyClaims: Array<{ month: string; total: number; accepted: number; rejected: number }>;
  monthlyUploads: Array<{ month: string; count: number }>;
  monthlyRefunds: Array<{ month: string; count: number; amount: number }>;
  categoryDistribution: Array<{ category: string; count: number; total_amount: number }>;
  detectionBreakdown: Array<{ label: string; count: number }>;
  modelAvailability: {
    openai_runs: number | null;
    manual_review_flagged: number | null;
    total_images_analyzed: number;
  };
  refundByStatus: Array<{ status: string; count: number; amount: number }>;
}

const DARK_TOOLTIP = {
  backgroundColor: 'rgba(18, 10, 40, 0.96)',
  titleColor: '#F8F7FF',
  bodyColor: '#DDD6FE',
  borderColor: 'rgba(168, 85, 247, 0.45)',
  borderWidth: 1,
  padding: 12,
  cornerRadius: 10,
};

export function AdminAnalyticsView() {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiGet<AnalyticsPayload>('/api/admin/analytics')
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-2xl tl-card animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-2xl tl-card animate-pulse" />
          <div className="h-72 rounded-2xl tl-card animate-pulse" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <EmptyState
        icon={BarChart3}
        title="Analytics unavailable"
        description="Unable to query analytics metrics right now."
      />
    );
  }

  const maxCategoryCount = Math.max(
    1,
    ...(data.categoryDistribution || []).map((c) => c.count || 0)
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="tl-card rounded-2xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Total Images Analyzed</span>
              {data.demoMode && <DemoDataTag />}
            </div>
            <div className="text-2xl font-bold font-mono-tabular text-slate-50 mt-2">
              {data.modelAvailability.total_images_analyzed || 0}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-300 flex items-center justify-center shrink-0">
            <ImageIcon className="w-5 h-5" />
          </div>
        </div>

        <div className="tl-card rounded-2xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>AI Vision Analyzed</span>
              {data.demoMode && <SimulatedTag />}
            </div>
            <div className="text-2xl font-bold font-mono-tabular text-indigo-300 mt-2">
              {data.modelAvailability.openai_runs || 0}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 flex items-center justify-center shrink-0">
            <ScanSearch className="w-5 h-5" />
          </div>
        </div>

        <div className="tl-card rounded-2xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Flagged / Manual Review</span>
              {data.demoMode && <SimulatedTag />}
            </div>
            <div className="text-2xl font-bold font-mono-tabular text-amber-300 mt-2">
              {data.modelAvailability.manual_review_flagged || 0}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Monthly Image Uploads Trend
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Product evidence photos uploaded per month
          </p>
          <MonthlyUploadChart data={data.monthlyUploads || []} />
        </div>

        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Monthly Claim Decisions Trend
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Total vs Accepted vs Rejected claims grouped by submission month
          </p>
          {data.monthlyClaims.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400">
              No monthly claim history available yet.
            </div>
          ) : (
            <div className="h-56">
              <Bar
                data={{
                  labels: data.monthlyClaims.map((m) => m.month),
                  datasets: [
                    {
                      label: 'Total Claims',
                      data: data.monthlyClaims.map((m) => m.total),
                      backgroundColor: '#A855F7',
                      borderRadius: 6,
                    },
                    {
                      label: 'Accepted',
                      data: data.monthlyClaims.map((m) => m.accepted),
                      backgroundColor: '#10B981',
                      borderRadius: 6,
                    },
                    {
                      label: 'Rejected',
                      data: data.monthlyClaims.map((m) => m.rejected),
                      backgroundColor: '#F43F5E',
                      borderRadius: 6,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    tooltip: DARK_TOOLTIP,
                    legend: {
                      labels: { color: '#DDD6FE', boxWidth: 10, font: { size: 11 } },
                    },
                  },
                  scales: {
                    x: { grid: { display: false }, ticks: { color: '#A799CC', font: { size: 11 } } },
                    y: {
                      beginAtZero: true,
                      grid: { color: 'rgba(167, 139, 250, 0.1)' },
                      ticks: { color: '#A799CC', precision: 0, font: { size: 11 } },
                    },
                  },
                }}
              />
            </div>
          )}
        </div>

        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Monthly Simulated Refunds Trend
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Total simulated refund dollar volume initiated per month
          </p>
          {!data.monthlyRefunds || data.monthlyRefunds.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400">
              No monthly refund history available yet.
            </div>
          ) : (
            <div className="h-56">
              <Bar
                data={{
                  labels: data.monthlyRefunds.map((m) => m.month),
                  datasets: [
                    {
                      label: 'Refund Amount ($)',
                      data: data.monthlyRefunds.map((m) => m.amount),
                      backgroundColor: '#A855F7',
                      borderRadius: 6,
                      maxBarThickness: 42,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    tooltip: DARK_TOOLTIP,
                    legend: { display: false },
                  },
                  scales: {
                    x: { grid: { display: false }, ticks: { color: '#A799CC', font: { size: 11 } } },
                    y: {
                      beginAtZero: true,
                      grid: { color: 'rgba(167, 139, 250, 0.1)' },
                      ticks: { color: '#A799CC', font: { size: 11 } },
                    },
                  },
                }}
              />
            </div>
          )}
        </div>

        <div className="tl-card rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-semibold text-sm text-slate-100">
              AI Detection Outcome Distribution
            </h2>
            {data.demoMode && <SimulatedTag />}
          </div>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            {data.demoMode
              ? 'Simulated classification counts across demo product photos'
              : 'Classification counts across all analyzed product photos'}
          </p>
          <AIPredictionBarChart data={data.detectionBreakdown} />
        </div>

        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Refund Volume by Status
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Simulated refund amounts distributed across processing stages
          </p>
          <RefundAnalyticsChart data={data.refundByStatus} />
        </div>

        <div className="tl-card rounded-2xl p-5">
          <h2 className="font-display font-semibold text-sm text-slate-100">
            Return Claims by Product Category
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Claim counts and requested refund totals grouped by merchandise category
          </p>
          {data.categoryDistribution.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400">
              No category data yet.
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              {data.categoryDistribution.map((cat) => {
                const widthPct = Math.max(6, Math.round((cat.count / maxCategoryCount) * 100));
                return (
                  <div key={cat.category} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-200 font-medium truncate">{cat.category}</span>
                      <span className="font-mono-tabular text-slate-300 shrink-0">
                        {cat.count} {cat.count === 1 ? 'claim' : 'claims'} ·{' '}
                        <span className="text-violet-200 font-semibold">
                          {formatCurrency(cat.total_amount)}
                        </span>
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#0E0722] border border-purple-400/15 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-violet-600 via-purple-500 to-fuchsia-400"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
