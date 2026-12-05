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
  color: 'rgba(167, 139, 250, 0.1)',
};

const commonTicks = {
  color: '#A799CC',
  font: { family: "'JetBrains Mono', monospace", size: 11 },
};

const commonTooltip = {
  backgroundColor: 'rgba(18, 10, 40, 0.96)',
  titleColor: '#F8F7FF',
  bodyColor: '#DDD6FE',
  borderColor: 'rgba(168, 85, 247, 0.45)',
  borderWidth: 1,
  padding: 12,
  cornerRadius: 10,
};

export function MonthlyUploadChart({
  data,
}: {
  data: Array<{ month: string; count: number }>;
}) {
  if (data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-xs text-purple-200/60">
        No image upload records yet. Trends populate automatically from live submissions.
      </div>
    );
  }

  return (
    <div className="h-56">
      <Line
        data={{
          labels: data.map((d) => d.month),
          datasets: [
            {
              label: 'Uploaded Images',
              data: data.map((d) => d.count),
              borderColor: '#A855F7',
              backgroundColor: 'rgba(168, 85, 247, 0.2)',
              borderWidth: 2.5,
              pointBackgroundColor: '#DDD6FE',
              pointBorderColor: '#120A28',
              pointBorderWidth: 2,
              pointRadius: 4.5,
              pointHoverRadius: 6.5,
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
            x: { grid: { display: false }, ticks: commonTicks },
            y: { beginAtZero: true, grid: commonGrid, ticks: { ...commonTicks, precision: 0 } },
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
      <div className="h-56 flex items-center justify-center text-xs text-purple-200/60">
        No claims submitted yet.
      </div>
    );
  }

  return (
    <div className="relative h-56 flex items-center justify-center">
      <Doughnut
        data={{
          labels: ['Accepted', 'Rejected', 'Pending Review'],
          datasets: [
            {
              data: [accepted, rejected, pending],
              backgroundColor: ['#10B981', '#F43F5E', '#A855F7'],
              hoverBackgroundColor: ['#34D399', '#FB7185', '#C084FC'],
              borderColor: 'rgba(18, 10, 40, 0.9)',
              borderWidth: 4,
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
              labels: { color: '#DDD6FE', boxWidth: 10, padding: 16, font: { size: 12 } },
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
      <div className="h-56 flex items-center justify-center text-xs text-purple-200/60">
        No image detection records yet.
      </div>
    );
  }

  const colorFor = (label: string) => {
    if (label === 'Likely AI-Generated') return '#F43F5E';
    if (label === 'Likely Genuine') return '#10B981';
    if (label.startsWith('Uncertain')) return '#F59E0B';
    return '#8B5CF6';
  };

  return (
    <div className="h-56">
      <Bar
        data={{
          labels: data.map((d) =>
            d.label === 'Uncertain – Manual Review Required' ? 'Uncertain' : d.label
          ),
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
            tooltip: commonTooltip,
          },
          scales: {
            x: { grid: { display: false }, ticks: commonTicks },
            y: { beginAtZero: true, grid: commonGrid, ticks: { ...commonTicks, precision: 0 } },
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
      <div className="h-56 flex items-center justify-center text-xs text-purple-200/60">
        No refund records created yet.
      </div>
    );
  }

  const colorMap: Record<string, string> = {
    Pending: '#F59E0B',
    Processing: '#A855F7',
    Completed: '#10B981',
    Failed: '#F43F5E',
  };

  return (
    <div className="h-56">
      <Bar
        data={{
          labels: data.map((d) => d.status),
          datasets: [
            {
              label: 'Refund Amount ($)',
              data: data.map((d) => d.amount),
              backgroundColor: data.map((d) => colorMap[d.status] || '#A855F7'),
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
            y: { beginAtZero: true, grid: commonGrid, ticks: commonTicks },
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
      <div className="h-52 flex items-center justify-center text-xs text-purple-200/60">
        No return claims submitted yet.
      </div>
    );
  }

  return (
    <div className="relative h-52 flex items-center justify-center">
      <Doughnut
        data={{
          labels: ['Accepted', 'Pending', 'Rejected'],
          datasets: [
            {
              data: [accepted, pending, rejected],
              backgroundColor: ['#10B981', '#A855F7', '#F43F5E'],
              hoverBackgroundColor: ['#34D399', '#C084FC', '#FB7185'],
              borderColor: 'rgba(18, 10, 40, 0.9)',
              borderWidth: 4,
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
        <span className="text-[11px] font-medium text-purple-200/70">Total Claims</span>
        <span className="font-mono-tabular text-2xl font-bold text-white leading-tight mt-0.5">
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
      <div className="h-52 flex items-center justify-center text-xs text-purple-200/60">
        Monthly claim activity will appear once you submit return claims.
      </div>
    );
  }

  return (
    <div className="h-52">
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
              backgroundColor: '#A855F7',
              borderRadius: 6,
              maxBarThickness: 24,
            },
            {
              label: 'Rejected',
              data: data.map((d) => d.rejected),
              backgroundColor: '#F43F5E',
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
              ticks: commonTicks,
            },
            y: {
              stacked: true,
              beginAtZero: true,
              grid: commonGrid,
              ticks: { ...commonTicks, precision: 0, stepSize: 1 },
            },
          },
        }}
      />
    </div>
  );
}
