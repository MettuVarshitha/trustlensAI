import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

const commonGrid = {
  color: 'rgba(148, 163, 184, 0.25)',
};

const commonTicks = {
  color: '#64748B',
  font: { family: "'JetBrains Mono', monospace", size: 10 },
  autoSkip: true,
  maxRotation: 0,
};

const commonTooltip = {
  backgroundColor: '#FFFFFF',
  titleColor: '#0F172A',
  bodyColor: '#334155',
  borderColor: '#CBD5E1',
  borderWidth: 1,
  padding: 10,
  cornerRadius: 10,
};

export function MonthlyUploadChart({
  data,
}: {
  data: Array<{ month: string; count: number }>;
}) {
  if (data.length === 0) {
    return (
      <div className="h-48 sm:h-56 flex items-center justify-center text-center px-3 text-xs text-slate-500">
        No image upload records yet. Trends populate automatically from live submissions.
      </div>
    );
  }

  return (
    <div className="h-48 sm:h-56 w-full min-w-0 relative">
      <Line
        data={{
          labels: data.map((d) => d.month),
          datasets: [
            {
              label: 'Uploaded Images',
              data: data.map((d) => d.count),
              borderColor: '#2563EB',
              backgroundColor: 'rgba(37, 99, 235, 0.12)',
              borderWidth: 2.5,
              pointBackgroundColor: '#2563EB',
              pointBorderColor: '#FFFFFF',
              pointBorderWidth: 2,
              pointRadius: 4,
              pointHoverRadius: 6,
              tension: 0.36,
              fill: true,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: commonTooltip,
          },
          scales: {
            x: { grid: { display: false }, ticks: { ...commonTicks, maxTicksLimit: 6 } },
            y: { beginAtZero: true, grid: commonGrid, ticks: { ...commonTicks, precision: 0, maxTicksLimit: 5 } },
          },
        }}
      />
    </div>
  );
}

export function ClaimStatusDoughnut({
  accepted,
  rejected,
  pending,
}: {
  accepted: number;
  rejected: number;
  pending: number;
}) {
  const total = accepted + rejected + pending;
  if (total === 0) {
    return (
      <div className="h-48 sm:h-56 flex items-center justify-center text-center px-3 text-xs text-slate-500">
        No claims submitted yet.
      </div>
    );
  }

  return (
    <div className="relative h-48 sm:h-56 w-full min-w-0 flex items-center justify-center">
      <Doughnut
        data={{
          labels: ['Accepted', 'Rejected', 'Pending Review'],
          datasets: [
            {
              data: [accepted, rejected, pending],
              backgroundColor: ['#10B981', '#E11D48', '#2563EB'],
              hoverBackgroundColor: ['#059669', '#BE123C', '#1D4ED8'],
              borderColor: '#FFFFFF',
              borderWidth: 3,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          cutout: '68%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: { color: '#334155', boxWidth: 10, padding: 12, font: { size: 11 } },
            },
            tooltip: commonTooltip,
          },
        }}
      />
    </div>
  );
}

export function AIPredictionBarChart({
  data,
}: {
  data: Array<{ label: string; count: number }>;
}) {
  if (data.length === 0) {
    return (
      <div className="h-48 sm:h-56 flex items-center justify-center text-center px-3 text-xs text-slate-500">
        No image detection records yet.
      </div>
    );
  }

  const colorFor = (label: string) => {
    if (label === 'Likely AI-Generated') return '#E11D48';
    if (label === 'Likely Genuine') return '#10B981';
    if (label.startsWith('Uncertain')) return '#F59E0B';
    return '#64748B';
  };

  const shortLabel = (label: string) => {
    if (label === 'Uncertain – Manual Review Required') return 'Uncertain';
    if (label === 'Likely AI-Generated') return 'AI-Gen';
    if (label === 'Likely Genuine') return 'Genuine';
    if (label === 'Detection Unavailable') return 'N/A';
    return label;
  };

  return (
    <div className="h-48 sm:h-56 w-full min-w-0 relative">
      <Bar
        data={{
          labels: data.map((d) => shortLabel(d.label)),
          datasets: [
            {
              label: 'Images',
              data: data.map((d) => d.count),
              backgroundColor: data.map((d) => colorFor(d.label)),
              borderRadius: 8,
              maxBarThickness: 42,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              ...commonTooltip,
              callbacks: {
                title: (items) => {
                  const idx = items[0]?.dataIndex ?? 0;
                  return data[idx]?.label || '';
                },
              },
            },
          },
          scales: {
            x: { grid: { display: false }, ticks: commonTicks },
            y: { beginAtZero: true, grid: commonGrid, ticks: { ...commonTicks, precision: 0, maxTicksLimit: 5 } },
          },
        }}
      />
    </div>
  );
}

export function RefundAnalyticsChart({
  data,
}: {
  data: Array<{ status: string; count: number; amount: number }>;
}) {
  if (data.length === 0) {
    return (
      <div className="h-48 sm:h-56 flex items-center justify-center text-center px-3 text-xs text-slate-500">
        No refund records created yet.
      </div>
    );
  }

  const colorMap: Record<string, string> = {
    Pending: '#F59E0B',
    Processing: '#2563EB',
    Completed: '#10B981',
    Failed: '#E11D48',
  };

  return (
    <div className="h-48 sm:h-56 w-full min-w-0 relative">
      <Bar
        data={{
          labels: data.map((d) => d.status),
          datasets: [
            {
              label: 'Refund Amount ($)',
              data: data.map((d) => d.amount),
              backgroundColor: data.map((d) => colorMap[d.status] || '#2563EB'),
              borderRadius: 8,
              maxBarThickness: 44,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: commonTooltip,
          },
          scales: {
            x: { grid: { display: false }, ticks: commonTicks },
            y: { beginAtZero: true, grid: commonGrid, ticks: { ...commonTicks, maxTicksLimit: 5 } },
          },
        }}
      />
    </div>
  );
}

export function CustomerActivityDoughnut({
  accepted,
  pending,
  rejected,
}: {
  accepted: number;
  pending: number;
  rejected: number;
}) {
  const total = accepted + pending + rejected;
  if (total === 0) {
    return (
      <div className="h-44 sm:h-52 flex items-center justify-center text-center px-3 text-xs text-slate-500">
        No return claims submitted yet.
      </div>
    );
  }

  return (
    <div className="relative h-44 sm:h-52 w-full min-w-0 flex items-center justify-center">
      <Doughnut
        data={{
          labels: ['Accepted', 'Pending', 'Rejected'],
          datasets: [
            {
              data: [accepted, pending, rejected],
              backgroundColor: ['#10B981', '#2563EB', '#E11D48'],
              hoverBackgroundColor: ['#059669', '#1D4ED8', '#BE123C'],
              borderColor: '#FFFFFF',
              borderWidth: 3,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          cutout: '72%',
          plugins: {
            legend: { display: false },
            tooltip: commonTooltip,
          },
        }}
      />
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[11px] font-medium text-slate-500">Total Claims</span>
        <span className="font-mono-tabular text-2xl font-bold text-slate-900 leading-tight mt-0.5">
          {total}
        </span>
      </div>
    </div>
  );
}

export function CustomerMonthlyActivityChart({
  data,
}: {
  data: Array<{
    month: string;
    label: string;
    accepted: number;
    pending: number;
    rejected: number;
  }>;
}) {
  if (data.length === 0) {
    return (
      <div className="h-44 sm:h-52 flex items-center justify-center text-center px-3 text-xs text-slate-500">
        Monthly claim activity will appear once you submit return claims.
      </div>
    );
  }

  return (
    <div className="h-44 sm:h-52 w-full min-w-0 relative">
      <Bar
        data={{
          labels: data.map((d) => d.label),
          datasets: [
            {
              label: 'Accepted',
              data: data.map((d) => d.accepted),
              backgroundColor: '#10B981',
              borderRadius: 6,
              maxBarThickness: 24,
            },
            {
              label: 'Pending',
              data: data.map((d) => d.pending),
              backgroundColor: '#2563EB',
              borderRadius: 6,
              maxBarThickness: 24,
            },
            {
              label: 'Rejected',
              data: data.map((d) => d.rejected),
              backgroundColor: '#E11D48',
              borderRadius: 6,
              maxBarThickness: 24,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: commonTooltip,
          },
          scales: {
            x: {
              stacked: true,
              grid: { display: false },
              ticks: { ...commonTicks, maxTicksLimit: 6 },
            },
            y: {
              stacked: true,
              beginAtZero: true,
              grid: commonGrid,
              ticks: { ...commonTicks, precision: 0, stepSize: 1, maxTicksLimit: 5 },
            },
          },
        }}
      />
    </div>
  );
}
