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

const LIGHT_TOOLTIP = {
  backgroundColor: '#FFFFFF',
  titleColor: '#0F172A',
  bodyColor: '#334155',
  borderColor: '#CBD5E1',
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
      <div className="space-y-4 sm:space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className={`h-24 rounded-2xl tl-card animate-pulse ${idx === 0 ? 'col-span-2 md:col-span-1' : ''}`}
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          <div className="h-64 sm:h-72 rounded-2xl tl-card animate-pulse" />
          <div className="h-64 sm:h-72 rounded-2xl tl-card animate-pulse" />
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
    <div className="space-y-4 sm:space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
        <div className="col-span-2 md:col-span-1 tl-card rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3 sm:gap-4 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-500">
              <span>Total Images Analyzed</span>
              {data.demoMode && <DemoDataTag />}
            </div>
            <div className="text-xl sm:text-2xl font-bold font-mono-tabular text-slate-900 mt-1.5 sm:mt-2">
              {data.modelAvailability.total_images_analyzed || 0}
            </div>
          </div>
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0">
            <ImageIcon className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="tl-card rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-2.5 sm:gap-4 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap text-[11px] sm:text-xs text-slate-500">
              <span>Automated Runs</span>
              {data.demoMode && <SimulatedTag />}
            </div>
            <div className="text-xl sm:text-2xl font-bold font-mono-tabular text-blue-700 mt-1.5 sm:mt-2">
              {data.modelAvailability.openai_runs || 0}
            </div>
          </div>
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-sky-50 border border-sky-200 text-sky-600 flex items-center justify-center shrink-0">
            <ScanSearch className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="tl-card rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-2.5 sm:gap-4 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap text-[11px] sm:text-xs text-slate-500">
              <span>Manual Review</span>
              {data.demoMode && <SimulatedTag />}
            </div>
            <div className="text-xl sm:text-2xl font-bold font-mono-tabular text-amber-700 mt-1.5 sm:mt-2">
              {data.modelAvailability.manual_review_flagged || 0}
            </div>
          </div>
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        <div className="tl-card rounded-2xl p-4 sm:p-5 min-w-0">
          <h2 className="font-display font-semibold text-sm text-slate-900">
            Monthly Image Uploads Trend
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Product evidence photos uploaded per month
          </p>
          <MonthlyUploadChart data={data.monthlyUploads || []} />
        </div>

        <div className="tl-card rounded-2xl p-4 sm:p-5 min-w-0">
          <h2 className="font-display font-semibold text-sm text-slate-900">
            Monthly Claim Decisions Trend
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Total vs Accepted vs Rejected claims grouped by submission month
          </p>
          {data.monthlyClaims.length === 0 ? (
            <div className="h-48 sm:h-56 flex items-center justify-center text-xs text-slate-500">
              No monthly claim history available yet.
            </div>
          ) : (
            <div className="h-48 sm:h-56 w-full min-w-0 relative">
              <Bar
                data={{
                  labels: data.monthlyClaims.map((m) => m.month),
                  datasets: [
                    {
                      label: 'Total Claims',
                      data: data.monthlyClaims.map((m) => m.total),
                      backgroundColor: '#2563EB',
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
                      backgroundColor: '#E11D48',
                      borderRadius: 6,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    tooltip: LIGHT_TOOLTIP,
                    legend: {
                      labels: { color: '#334155', boxWidth: 10, padding: 12, font: { size: 11 } },
                    },
                  },
                  scales: {
                    x: {
                      grid: { display: false },
                      ticks: {
                        color: '#64748B',
                        font: { size: 10 },
                        autoSkip: true,
                        maxRotation: 0,
                        maxTicksLimit: 6,
                      },
                    },
                    y: {
                      beginAtZero: true,
                      grid: { color: 'rgba(148, 163, 184, 0.25)' },
                      ticks: { color: '#64748B', precision: 0, font: { size: 10 }, maxTicksLimit: 5 },
                    },
                  },
                }}
              />
            </div>
          )}
        </div>

        <div className="tl-card rounded-2xl p-4 sm:p-5 min-w-0">
          <h2 className="font-display font-semibold text-sm text-slate-900">
            Monthly Simulated Refunds Trend
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Total simulated refund dollar volume initiated per month
          </p>
          {!data.monthlyRefunds || data.monthlyRefunds.length === 0 ? (
            <div className="h-48 sm:h-56 flex items-center justify-center text-xs text-slate-500">
              No monthly refund history available yet.
            </div>
          ) : (
            <div className="h-48 sm:h-56 w-full min-w-0 relative">
              <Bar
                data={{
                  labels: data.monthlyRefunds.map((m) => m.month),
                  datasets: [
                    {
                      label: 'Refund Amount ($)',
                      data: data.monthlyRefunds.map((m) => m.amount),
                      backgroundColor: '#2563EB',
                      borderRadius: 6,
                      maxBarThickness: 42,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    tooltip: LIGHT_TOOLTIP,
                    legend: { display: false },
                  },
                  scales: {
                    x: {
                      grid: { display: false },
                      ticks: {
                        color: '#64748B',
                        font: { size: 10 },
                        autoSkip: true,
                        maxRotation: 0,
                        maxTicksLimit: 6,
                      },
                    },
                    y: {
                      beginAtZero: true,
                      grid: { color: 'rgba(148, 163, 184, 0.25)' },
                      ticks: { color: '#64748B', font: { size: 10 }, maxTicksLimit: 5 },
                    },
                  },
                }}
              />
            </div>
          )}
        </div>

        <div className="tl-card rounded-2xl p-4 sm:p-5 min-w-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-display font-semibold text-sm text-slate-900">
              Detection Outcome Distribution
            </h2>
            {data.demoMode && <SimulatedTag />}
          </div>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            {data.demoMode
              ? 'Simulated classification counts across demo product photos'
              : 'Classification counts across all analyzed product photos'}
          </p>
          <AIPredictionBarChart data={data.detectionBreakdown} />
        </div>

        <div className="tl-card rounded-2xl p-4 sm:p-5 min-w-0">
          <h2 className="font-display font-semibold text-sm text-slate-900">
            Refund Volume by Status
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Simulated refund amounts distributed across processing stages
          </p>
          <RefundAnalyticsChart data={data.refundByStatus} />
        </div>

        <div className="tl-card rounded-2xl p-4 sm:p-5 min-w-0">
          <h2 className="font-display font-semibold text-sm text-slate-900">
            Return Claims by Product Category
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Claim counts and requested refund totals grouped by merchandise category
          </p>
          {data.categoryDistribution.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-500">
              No category data yet.
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              {data.categoryDistribution.map((cat) => {
                const widthPct = Math.max(6, Math.round((cat.count / maxCategoryCount) * 100));
                return (
                  <div key={cat.category} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-800 font-medium truncate">{cat.category}</span>
                      <span className="font-mono-tabular text-slate-600 shrink-0">
                        {cat.count} {cat.count === 1 ? 'claim' : 'claims'} ·{' '}
                        <span className="text-blue-700 font-semibold">
                          {formatCurrency(cat.total_amount)}
                        </span>
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-blue-600"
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
