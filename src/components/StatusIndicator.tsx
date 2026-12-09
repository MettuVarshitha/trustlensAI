import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  HelpCircle,
  Info,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  RefreshCw,
} from 'lucide-react';
import type {
  AIHealthStatus,
  ClaimStatus,
  CombinedAssessment,
  CustomerTruthScanAnalysis,
  OpenAIImageAnalysis,
  RefundStatus,
  TruthScanAnalysis,
} from '../types';

export function formatCurrency(amount: number, symbol = '$'): string {
  return `${symbol}${Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function ClaimStatusLabel({ status }: { status: ClaimStatus }) {
  const config: Record<ClaimStatus, { color: string; Icon: React.ElementType; spin?: boolean }> = {
    Submitted: {
      color: 'bg-slate-100 text-slate-700 border-slate-200',
      Icon: Clock,
    },
    'AI Verification Pending': {
      color: 'bg-blue-50 text-blue-700 border-blue-200',
      Icon: RefreshCw,
      spin: true,
    },
    'AI Verification Completed': {
      color: 'bg-sky-50 text-sky-700 border-sky-200',
      Icon: CheckCircle2,
    },
    'Manual Review Required': {
      color: 'bg-amber-50 text-amber-800 border-amber-200',
      Icon: AlertTriangle,
    },
    'Additional Evidence Requested': {
      color: 'bg-amber-50 text-amber-800 border-amber-200',
      Icon: HelpCircle,
    },
    Accepted: {
      color: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      Icon: CheckCircle2,
    },
    Rejected: {
      color: 'bg-rose-50 text-rose-700 border-rose-200',
      Icon: XCircle,
    },
    'Refund Processing': {
      color: 'bg-blue-50 text-blue-700 border-blue-200',
      Icon: RefreshCw,
    },
    'Refund Completed': {
      color: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      Icon: CheckCircle2,
    },
  };
  const { color, Icon, spin } = config[status] || {
    color: 'bg-slate-100 text-slate-700 border-slate-200',
    Icon: Clock,
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] sm:text-xs font-medium max-w-full ${color}`}
    >
      <Icon className={`w-3.5 h-3.5 shrink-0 ${spin ? 'animate-spin' : ''}`} />
      <span className="truncate">{status}</span>
    </span>
  );
}

export function DemoDataTag() {
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-mono-tabular font-semibold text-blue-700 tracking-wide whitespace-nowrap">
      DEMO
    </span>
  );
}

export function SimulatedTag() {
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-mono-tabular font-semibold text-amber-800 tracking-wide whitespace-nowrap">
      SIMULATED
    </span>
  );
}

export function AIAssessmentLabel({
  assessment,
  isSimulated = false,
  pending = false,
}: {
  assessment: CombinedAssessment | null | undefined;
  isSimulated?: boolean;
  pending?: boolean;
}) {
  if (pending && (!assessment || assessment === 'Detection Unavailable')) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-blue-200 bg-blue-50 text-[11px] sm:text-xs font-medium text-blue-700 max-w-full">
        <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
        <span className="truncate">AI Verification Pending</span>
      </span>
    );
  }
  const val = assessment || 'Detection Unavailable';
  if (val === 'Likely Genuine') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-[11px] sm:text-xs font-medium text-emerald-700 max-w-full">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
        <span className="truncate">Likely Genuine</span>
        {isSimulated && <SimulatedTag />}
      </span>
    );
  }
  if (val === 'Likely AI-Generated') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-rose-200 bg-rose-50 text-[11px] sm:text-xs font-medium text-rose-700 max-w-full">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-rose-600" />
        <span className="truncate">Likely AI-Generated</span>
        {isSimulated && <SimulatedTag />}
      </span>
    );
  }
  if (val === 'Uncertain – Manual Review Required') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-[11px] sm:text-xs font-medium text-amber-800 max-w-full">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
        <span className="truncate">Uncertain – Review Required</span>
        {isSimulated && <SimulatedTag />}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-100 text-[11px] sm:text-xs font-medium text-slate-700 max-w-full">
      <Cpu className="w-3.5 h-3.5 shrink-0 text-slate-500" />
      <span className="truncate">Detection Unavailable</span>
    </span>
  );
}

export function ConfidenceLabel({
  score,
  level,
  assessment,
  pending = false,
}: {
  score: number | null | undefined;
  level?: 'Low' | 'Moderate' | 'High' | null;
  assessment?: CombinedAssessment | null;
  pending?: boolean;
}) {
  if (pending && !level && (score === null || score === undefined)) {
    return <span className="text-blue-600 text-xs font-medium">Analyzing...</span>;
  }
  if (score !== null && score !== undefined) {
    return (
      <span className="font-mono-tabular text-slate-800 font-semibold">
        {(score * 100).toFixed(1)}%
      </span>
    );
  }
  if (level) {
    const color =
      level === 'High'
        ? 'text-emerald-700'
        : level === 'Moderate'
        ? 'text-blue-700'
        : 'text-amber-700';
    return (
      <span
        title="Qualitative visual estimate from secondary fallback Vision provider"
        className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${color}`}
      >
        <span>{level}</span>
        <span className="text-[11px] text-slate-500 font-normal">Est.</span>
      </span>
    );
  }
  if (assessment === 'Detection Unavailable') {
    return <span className="text-slate-500 text-xs">Unavailable</span>;
  }
  return <span className="text-slate-500 text-xs">Qualitative</span>;
}

export function CustomerTruthScanLabel({
  truthscan,
  isSimulated = false,
  pending = false,
}: {
  truthscan?: CustomerTruthScanAnalysis | null;
  isSimulated?: boolean;
  pending?: boolean;
}) {
  const status = truthscan?.status;
  if (pending || status === 'pending' || status === 'analyzing') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-blue-200 bg-blue-50 text-[11px] sm:text-xs font-medium text-blue-700 max-w-full">
        <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
        <span className="truncate">Analyzing...</span>
      </span>
    );
  }

  if (status === 'done' && truthscan?.final_result) {
    const lower = truthscan.final_result.trim().toLowerCase();
    if (lower === 'ai generated') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-rose-200 bg-rose-50 text-[11px] sm:text-xs font-medium text-rose-700 max-w-full">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-rose-600" />
          <span className="truncate">{truthscan.final_result}</span>
          {isSimulated && <SimulatedTag />}
        </span>
      );
    }
    if (lower === 'real') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-[11px] sm:text-xs font-medium text-emerald-700 max-w-full">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
          <span className="truncate">{truthscan.final_result}</span>
          {isSimulated && <SimulatedTag />}
        </span>
      );
    }
    if (lower === 'digitally edited' || lower === 'ai edited') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-[11px] sm:text-xs font-medium text-amber-800 max-w-full">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
          <span className="truncate">{truthscan.final_result}</span>
          {isSimulated && <SimulatedTag />}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-sky-200 bg-sky-50 text-[11px] sm:text-xs font-medium text-sky-700 max-w-full">
        <ScanSearch className="w-3.5 h-3.5 shrink-0 text-sky-600" />
        <span className="truncate">{truthscan.final_result}</span>
        {isSimulated && <SimulatedTag />}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-100 text-[11px] sm:text-xs font-medium text-slate-700 max-w-full">
      <Cpu className="w-3.5 h-3.5 shrink-0 text-slate-500" />
      <span className="truncate">Analysis Unavailable</span>
    </span>
  );
}

export function CustomerTruthScanPanel({
  truthscan,
  isDemo = false,
  pending = false,
}: {
  truthscan?: CustomerTruthScanAnalysis | null;
  isDemo?: boolean;
  pending?: boolean;
}) {
  const status = truthscan?.status;
  const isInProgress = pending || status === 'pending' || status === 'analyzing';

  if (isInProgress) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-display font-semibold text-slate-900 flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-blue-600" />
            <span>TruthScan Image Analysis</span>
          </span>
          <span className="text-blue-700 inline-flex items-center gap-1.5 font-medium">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            In Progress
          </span>
        </div>
        <p className="text-slate-600 leading-relaxed">
          {truthscan?.explanation || 'Image analysis is in progress.'}
        </p>
        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
          <div className="h-full w-1/2 rounded-full bg-blue-600 animate-pulse" />
        </div>
      </div>
    );
  }

  const isDone = status === 'done' && Boolean(truthscan?.final_result);
  const validConfidence =
    isDone &&
    typeof truthscan?.final_label_confidence === 'number' &&
    Number.isFinite(truthscan.final_label_confidence)
      ? truthscan.final_label_confidence
      : null;

  const lower = truthscan?.final_result?.trim().toLowerCase() || '';
  const resultColor =
    lower === 'ai generated'
      ? 'text-rose-700'
      : lower === 'real'
      ? 'text-emerald-700'
      : lower === 'digitally edited' || lower === 'ai edited'
      ? 'text-amber-700'
      : 'text-slate-800';

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
        <div className="flex items-center gap-2">
          <ScanSearch className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="font-display font-semibold text-slate-900">
            TruthScan Image Analysis
          </span>
        </div>
        {isDemo ? (
          <SimulatedTag />
        ) : (
          <span className={`font-medium ${isDone ? 'text-emerald-700' : 'text-slate-600'}`}>
            {isDone ? 'Completed' : 'Temporarily Unavailable'}
          </span>
        )}
      </div>

      {isDone ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] font-medium text-slate-500">TruthScan Assessment</div>
              <div className={`text-sm font-semibold mt-0.5 ${resultColor}`}>
                {truthscan?.final_result}
              </div>
            </div>
            {validConfidence !== null && (
              <div>
                <div className="text-[11px] font-medium text-slate-500">Confidence</div>
                <div className="text-sm font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {validConfidence.toFixed(1)}%
                </div>
              </div>
            )}
          </div>
          <p className="text-slate-700 leading-relaxed pt-2 border-t border-slate-200">
            {truthscan?.explanation}
          </p>
        </>
      ) : (
        <p className="text-slate-600 leading-relaxed">
          {truthscan?.explanation ||
            'Image analysis is temporarily unavailable. Your claim submission is not affected.'}
        </p>
      )}
    </div>
  );
}

export function RefundStatusLabel({
  status,
  claimStatus,
}: {
  status: RefundStatus;
  claimStatus?: ClaimStatus;
}) {
  const isRejectedCancelled = claimStatus === 'Rejected' && status === 'Failed';
  const label = isRejectedCancelled ? 'Cancelled (Claim Rejected)' : status;

  const map: Record<RefundStatus, { color: string; Icon: React.ElementType }> = {
    Pending: { color: 'bg-amber-50 text-amber-800 border-amber-200', Icon: Clock },
    Processing: { color: 'bg-blue-50 text-blue-700 border-blue-200', Icon: RefreshCw },
    Completed: { color: 'bg-emerald-50 text-emerald-700 border-emerald-200', Icon: CheckCircle2 },
    Failed: { color: 'bg-rose-50 text-rose-700 border-rose-200', Icon: XCircle },
  };
  const { color, Icon } = map[status] || map.Pending;
  return (
    <span
      title={label}
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] sm:text-xs font-medium max-w-full ${color}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function MetricCard({
  label,
  value,
  delta,
  helper,
  icon: Icon,
  accent = 'violet',
}: {
  label: string;
  value: string | number;
  delta?: number | null;
  helper?: string;
  icon: React.ElementType;
  accent?: 'violet' | 'cyan' | 'emerald' | 'rose' | 'amber';
}) {
  const iconColors: Record<string, string> = {
    violet: 'text-blue-600 bg-blue-50 border-blue-200',
    cyan: 'text-sky-600 bg-sky-50 border-sky-200',
    emerald: 'text-emerald-600 bg-emerald-50 border-emerald-200',
    rose: 'text-rose-600 bg-rose-50 border-rose-200',
    amber: 'text-amber-600 bg-amber-50 border-amber-200',
  };

  return (
    <div className="tl-card tl-card-interactive rounded-2xl p-3.5 sm:p-4 2xl:p-5 flex flex-col justify-between gap-2.5 sm:gap-3.5 min-w-0">
      <div className="flex items-center justify-between gap-2 sm:gap-3">
        <span className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">{label}</span>
        <div
          className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconColors[accent]}`}
        >
          <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </div>
      </div>
      <div className="min-w-0">
        <div className="text-xl sm:text-2xl font-bold text-slate-900 font-mono-tabular tracking-tight truncate">
          {value}
        </div>
        <div className="mt-1 sm:mt-1.5 flex items-center gap-2 text-[11px] sm:text-xs text-slate-500">
          {delta !== undefined && delta !== null ? (
            <span className={`truncate ${delta >= 0 ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}`}>
              {delta >= 0 ? `+${delta}%` : `${delta}%`} vs last month
            </span>
          ) : (
            <span className="truncate">{helper || 'Live database total'}</span>
          )}
        </div>
      </div>
    </div>
  );
}

export function AIModelStatusBanner({ health }: { health: AIHealthStatus | null }) {
  if (!health) return null;
  const truthscanReady = Boolean(health.truthscan?.available);
  const detectraReady = Boolean(health.detectra?.available);
  const openaiReady = Boolean(health.openai?.available);
  const geminiReady = Boolean(health.gemini?.available);
  const isReady = truthscanReady || detectraReady || openaiReady || geminiReady;

  if (isReady) {
    const fallbackChain: string[] = [];
    if (detectraReady) fallbackChain.push(`Detectra v3 (${health.detectra?.model || 'ONNX'})`);
    if (openaiReady) fallbackChain.push(`OpenAI (${health.openai.model})`);
    if (geminiReady) fallbackChain.push(`Gemini (${health.gemini?.model})`);

    const activeTitle = truthscanReady
      ? 'TruthScan Primary AI Detector Active'
      : detectraReady
      ? 'Detectra v3 Fallback Active (TruthScan Not Configured)'
      : 'Vision Fallback Active';

    const activeModelText = truthscanReady
      ? `Primary: TruthScan · Manual/Fallback Chain: ${
          fallbackChain.length > 0 ? fallbackChain.join(' -> ') : 'Unavailable'
        }`
      : fallbackChain.join(' -> ') || health.model;

    const activeMessage = truthscanReady
      ? `${health.truthscan?.message || 'TruthScan analyzes new uploads asynchronously.'} ${
          detectraReady
            ? 'Detectra v3 runs automatically only on permanent TruthScan failure or via Admin Manual Review.'
            : ''
        }`
      : health.truthscan?.message ||
        health.detectra?.message ||
        health.openai?.message ||
        health.gemini?.message;

    return (
      <div className="tl-card rounded-xl p-4 sm:p-5 border-emerald-200 bg-emerald-50/40">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
            <ScanSearch className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <h3 className="font-display text-sm font-semibold text-slate-900">{activeTitle}</h3>
              <span className="text-xs font-mono-tabular text-emerald-700 font-medium break-words">
                {activeModelText}
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1.5 max-w-4xl leading-relaxed">
              {activeMessage} Final claim adjudication always remains under authorized administrator review.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tl-card rounded-xl p-4 sm:p-5 border-amber-200 bg-amber-50/50">
      <div className="flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
          <Cpu className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            AI Detection Unavailable — Manual Review Mode Active
          </h3>
          <p className="text-xs text-slate-600 mt-1.5 max-w-4xl leading-relaxed">
            TruthScan, Detectra v3, and secondary vision providers are currently unavailable. Uploaded photos remain safely stored and routed for manual administrator review.
          </p>
        </div>
      </div>
    </div>
  );
}

function formatTruthScanPercent(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const pct = value <= 1 && value >= 0 ? value * 100 : value;
  return `${pct.toFixed(1)}%`;
}

export function AdminTruthScanCard({
  truthscan,
  isDemo = false,
}: {
  truthscan?: TruthScanAnalysis | null;
  isDemo?: boolean;
}) {
  if (!truthscan) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-display font-semibold text-slate-900 flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-slate-500" />
            <span>TruthScan — Primary Detector</span>
          </span>
          <span className="text-slate-500 font-medium">Unavailable</span>
        </div>
        <p className="text-slate-600 leading-relaxed">
          No TruthScan analysis record is stored for this image.
        </p>
      </div>
    );
  }

  const statusMeta: Record<
    TruthScanAnalysis['status'],
    { label: string; color: string; spinning?: boolean }
  > = {
    pending: { label: 'Pending', color: 'text-blue-700', spinning: true },
    analyzing: { label: 'Analyzing...', color: 'text-blue-700', spinning: true },
    done: { label: 'Completed', color: 'text-emerald-700' },
    failed: { label: 'Failed', color: 'text-rose-700' },
    unavailable: { label: 'Unavailable', color: 'text-amber-700' },
    not_configured: { label: 'Not Configured', color: 'text-amber-700' },
  };
  const badge = statusMeta[truthscan.status] || statusMeta.unavailable;

  const lowerResult = truthscan.final_result?.trim().toLowerCase() || '';
  const resultStyle =
    lowerResult === 'ai generated'
      ? 'text-rose-700'
      : lowerResult === 'real'
      ? 'text-emerald-700'
      : lowerResult === 'digitally edited' || lowerResult === 'ai edited'
      ? 'text-amber-700'
      : 'text-slate-900';

  const fallbackBadgeLabel: Record<TruthScanAnalysis['fallback_status'], string> = {
    not_started: 'Not Triggered',
    queued: 'Fallback Queued',
    running: 'Fallback Running',
    completed: 'Fallback Completed',
    failed: 'Fallback Failed',
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3 text-xs min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <ScanSearch className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="font-display font-semibold text-slate-900">
            TruthScan — Primary Detector
          </span>
          {truthscan.job_id && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-mono-tabular text-[11px] text-slate-500 truncate max-w-[140px]">
                {truthscan.job_id}
              </span>
            </>
          )}
        </div>
        {isDemo ? (
          <SimulatedTag />
        ) : (
          <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${badge.color}`}>
            {badge.spinning && <RefreshCw className="w-3 h-3 animate-spin" />}
            <span>{badge.label}</span>
          </span>
        )}
      </div>

      {(truthscan.status === 'pending' || truthscan.status === 'analyzing') && (
        <div className="space-y-2">
          <p className="text-slate-600 leading-relaxed">
            TruthScan job is running asynchronously (poll attempts: {truthscan.poll_attempts}). Results update automatically once completed.
          </p>
          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
            <div className="h-full w-1/2 rounded-full bg-blue-600 animate-pulse" />
          </div>
        </div>
      )}

      {truthscan.status === 'done' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Final Label</div>
              <div className={`text-sm font-semibold mt-0.5 break-words ${resultStyle}`}>
                {truthscan.final_result || '—'}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Confidence</div>
              <div className="text-sm font-mono-tabular font-semibold text-slate-900 mt-0.5">
                {typeof truthscan.final_label_confidence === 'number' &&
                Number.isFinite(truthscan.final_label_confidence)
                  ? `${truthscan.final_label_confidence.toFixed(1)}%`
                  : '—'}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Stage 1 AI Score</div>
              <div className="font-mono-tabular text-slate-800 font-medium mt-0.5">
                {formatTruthScanPercent(truthscan.stage1_ai_score)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Detection Step</div>
              <div className="font-mono-tabular text-slate-800 font-medium mt-0.5">
                {truthscan.detection_step !== null && truthscan.detection_step !== undefined
                  ? `Step ${truthscan.detection_step}`
                  : '—'}
              </div>
            </div>
          </div>

          {(truthscan.ocr || truthscan.synthid || truthscan.ml_model || truthscan.metadata) && (
            <div className="pt-2.5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              {truthscan.synthid && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 min-w-0 break-words">
                  <span className="text-slate-500">SynthID: </span>
                  <span className="font-medium text-slate-800">
                    {truthscan.synthid[0]} ({formatTruthScanPercent(truthscan.synthid[1])})
                  </span>
                </div>
              )}
              {truthscan.ocr && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 min-w-0 break-words">
                  <span className="text-slate-500">OCR Signal: </span>
                  <span className="font-medium text-slate-800">
                    {truthscan.ocr[0]} ({formatTruthScanPercent(truthscan.ocr[1])})
                  </span>
                </div>
              )}
              {truthscan.ml_model && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 min-w-0 break-words">
                  <span className="text-slate-500">ML Model: </span>
                  <span className="font-medium text-slate-800">
                    {truthscan.ml_model[0]} ({formatTruthScanPercent(truthscan.ml_model[1])})
                  </span>
                </div>
              )}
              {(truthscan.metadata || truthscan.metadata_basic_source) && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 min-w-0 break-words">
                  <span className="text-slate-500">Metadata: </span>
                  <span className="font-medium text-slate-800 break-words">
                    {truthscan.metadata
                      ? `${truthscan.metadata[0]} · ${truthscan.metadata[1]}`
                      : truthscan.metadata_basic_source}
                  </span>
                </div>
              )}
            </div>
          )}

          {truthscan.warnings && truthscan.warnings.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-1">
              <div className="text-[11px] font-medium text-slate-500">Warnings</div>
              <div className="flex flex-wrap gap-1.5">
                {truthscan.warnings.map((w, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-800"
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span>
                      {w.label || w.type}
                      {typeof w.confidence === 'number' ? ` (${formatTruthScanPercent(w.confidence)})` : ''}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {truthscan.analysis_results && (
            <div className="pt-2.5 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500">Deep Analysis Details</span>
                {truthscan.analysis_results.agreement && (
                  <span className="text-[11px] text-slate-600 font-medium">
                    Agreement: {truthscan.analysis_results.agreement}
                  </span>
                )}
              </div>
              {truthscan.analysis_results.detailedReasoning && (
                <p className="text-slate-700 leading-relaxed">
                  {truthscan.analysis_results.detailedReasoning}
                </p>
              )}
              {truthscan.analysis_results.keyIndicators &&
                truthscan.analysis_results.keyIndicators.length > 0 && (
                  <ul className="space-y-1 text-slate-700">
                    {truthscan.analysis_results.keyIndicators.map((ind, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="font-mono-tabular text-[10px] text-blue-600 mt-0.5 font-semibold">
                          {String(i + 1).padStart(2, '0')}.
                        </span>
                        <span>{ind}</span>
                      </li>
                    ))}
                  </ul>
                )}
              {truthscan.analysis_results.imageTags &&
                truthscan.analysis_results.imageTags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {truthscan.analysis_results.imageTags.map((tag, i) => (
                      <span
                        key={i}
                        className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] text-slate-600"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
            </div>
          )}

          {!truthscan.analysis_results &&
            (truthscan.analysis_results_status === 'pending' ||
              truthscan.analysis_results_status === 'analyzing') && (
              <div className="text-[11px] text-blue-700 pt-1">
                Deep analysis details are still generating...
              </div>
            )}
        </>
      )}

      {(truthscan.status === 'failed' ||
        truthscan.status === 'unavailable' ||
        truthscan.status === 'not_configured') && (
        <div className="space-y-2 min-w-0">
          {truthscan.error_message && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-[11px] text-rose-800 leading-relaxed break-words">
              {truthscan.error_message}
            </div>
          )}
          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-700">Automatic Fallback State:</span>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono-tabular text-slate-700">
              {fallbackBadgeLabel[truthscan.fallback_status] || truthscan.fallback_status}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function OpenAIAnalysisPanel({
  analysis,
  isDemo = false,
  surface = 'darker',
  pending = false,
}: {
  analysis?: OpenAIImageAnalysis | null;
  isDemo?: boolean;
  surface?: 'darker' | 'card';
  pending?: boolean;
}) {
  const containerClass =
    surface === 'card'
      ? 'bg-white border border-slate-200'
      : 'bg-slate-50 border border-slate-200';

  if (!analysis) {
    if (pending) {
      return (
        <div className={`${containerClass} rounded-xl p-4 space-y-2.5 text-xs`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-display font-semibold text-slate-900 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-600" />
              <span>Detectra v3 — Fallback / Manual Review</span>
            </span>
            <span className="text-blue-700 inline-flex items-center gap-1.5 font-medium">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              Running check...
            </span>
          </div>
          <p className="text-slate-600 leading-relaxed">
            Detectra v3 inspection is currently running for this image. Results will update automatically upon completion.
          </p>
          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
            <div className="h-full w-1/2 rounded-full bg-blue-600 animate-pulse" />
          </div>
        </div>
      );
    }
    return (
      <div className={`${containerClass} rounded-xl p-4 space-y-2 text-xs`}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-display font-semibold text-slate-900 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-slate-500" />
            <span>Detectra v3 — Fallback / Manual Review</span>
          </span>
          <span className="text-slate-600 font-medium">Not Run</span>
        </div>
        <p className="text-slate-600 leading-relaxed">
          Automatic fallback was not needed because TruthScan handles primary verification. Click Run Detectra Review to inspect this image with Detectra v3.
        </p>
      </div>
    );
  }

  const statusMeta: Record<
    OpenAIImageAnalysis['status'],
    { label: string; color: string }
  > = {
    ready:
      analysis.assessment === 'inconclusive'
        ? { label: 'Analyzed · Review Required', color: 'text-amber-700' }
        : analysis.assessment === 'edited'
        ? { label: 'Analyzed · Possible Edits', color: 'text-amber-700' }
        : { label: 'Analyzed', color: 'text-emerald-700' },
    not_configured: { label: 'Not Configured', color: 'text-amber-700' },
    unsupported_format: { label: 'Unsupported Format', color: 'text-amber-700' },
    rate_limited: { label: 'API Rate Limited', color: 'text-amber-700' },
    api_error: { label: 'API Error', color: 'text-rose-700' },
  };
  const badge = statusMeta[analysis.status] || { label: 'Unavailable', color: 'text-amber-700' };

  const assessmentStyle: Record<OpenAIImageAnalysis['assessment'], string> = {
    ai_generated: 'text-rose-700',
    photographic: 'text-emerald-700',
    edited: 'text-amber-700',
    inconclusive: 'text-amber-700',
    unavailable: 'text-slate-700',
  };

  const confidenceBars =
    analysis.confidence_level === 'High'
      ? 3
      : analysis.confidence_level === 'Moderate'
      ? 2
      : analysis.confidence_level === 'Low'
      ? 1
      : 0;

  const hasDualVision =
    analysis.provider === 'openai' && Boolean(analysis.provider_results?.gemini?.available);

  const providerHeading = analysis.engine_name?.trim()
    ? analysis.engine_name.trim()
    : analysis.provider === 'detectra'
    ? 'Detectra v3 Authenticity Assessment'
    : hasDualVision
    ? 'OpenAI + Gemini Vision — Fallback'
    : analysis.provider === 'gemini'
    ? 'Gemini Vision — Fallback'
    : 'OpenAI Vision — Fallback';

  return (
    <div className={`${containerClass} rounded-xl p-3.5 sm:p-4 space-y-3.5 text-xs min-w-0`}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <Cpu className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="font-display font-semibold text-slate-900 break-words">{providerHeading}</span>
          {analysis.model && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-mono-tabular text-[11px] text-slate-500">{analysis.model}</span>
            </>
          )}
          {analysis.trigger_mode === 'admin_manual' ? (
            <span className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
              Manual Review
            </span>
          ) : analysis.fallback_from ? (
            <span
              title={`Automatically fell back from ${analysis.fallback_from}`}
              className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded"
            >
              Fallback: {analysis.fallback_from}
            </span>
          ) : null}
        </div>
        {isDemo ? (
          <SimulatedTag />
        ) : (
          <span className={`font-medium whitespace-nowrap ${badge.color}`}>{badge.label}</span>
        )}
      </div>

      {/* Detection Assessment & Confidence */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1 min-w-0">
          <div className="text-[11px] font-medium text-slate-500">Detection Assessment</div>
          <div className={`text-sm font-semibold break-words ${assessmentStyle[analysis.assessment] || 'text-slate-900'}`}>
            {analysis.assessment_label}
          </div>
          {analysis.reviewed_at && (
            <div className="text-[11px] font-mono-tabular text-slate-500">
              Checked {formatDateTime(analysis.reviewed_at)}
            </div>
          )}
        </div>

        <div className="space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500">
              {analysis.detectra_score !== null && analysis.detectra_score !== undefined
                ? 'Detectra Confidence Score'
                : 'Confidence Level'}
            </span>
            {analysis.confidence_level && (
              <div className="flex items-center gap-1" aria-label={`Confidence level: ${analysis.confidence_level}`}>
                {[1, 2, 3].map((step) => (
                  <span
                    key={step}
                    className={`h-1.5 w-4 rounded-full ${
                      step <= confidenceBars
                        ? analysis.confidence_level === 'High'
                          ? 'bg-emerald-500'
                          : analysis.confidence_level === 'Moderate'
                          ? 'bg-blue-500'
                          : 'bg-amber-500'
                        : 'bg-slate-200'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
          <div className="text-slate-700 leading-relaxed break-words">
            {analysis.detectra_score !== null && analysis.detectra_score !== undefined ? (
              <span className="font-mono-tabular font-semibold text-slate-900 mr-1.5">
                {(analysis.detectra_score * 100).toFixed(1)}% ·
              </span>
            ) : analysis.confidence_level ? (
              <span className="font-semibold text-blue-700 mr-1.5">
                {analysis.confidence_level} ·
              </span>
            ) : null}
            <span>{analysis.confidence_description}</span>
          </div>
        </div>
      </div>

      {/* Explanation */}
      <div className="pt-2.5 border-t border-slate-200 space-y-1 min-w-0">
        <div className="text-[11px] font-medium text-slate-500">Analysis Summary</div>
        <p className="text-slate-700 leading-relaxed break-words">{analysis.explanation}</p>
      </div>

      {/* Visible Image Observations */}
      {analysis.observations && analysis.observations.length > 0 && (
        <div className="space-y-1.5 min-w-0">
          <div className="text-[11px] font-medium text-slate-500">Observed Signals</div>
          <ul className="space-y-1.5 text-slate-700 leading-relaxed">
            {analysis.observations.map((obs, idx) => (
              <li key={idx} className="flex items-start gap-2 min-w-0">
                <span className="font-mono-tabular text-[10px] text-blue-600 mt-0.5 shrink-0 font-semibold">
                  {String(idx + 1).padStart(2, '0')}.
                </span>
                <span className="break-words min-w-0">{obs}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Explicit diagnostic detail when API failed or is unconfigured */}
      {analysis.status !== 'ready' && analysis.error_message && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-[11px] text-rose-800 leading-relaxed break-words">
          <span className="font-semibold text-rose-900">Diagnostic Detail: </span>
          <span>{analysis.error_message}</span>
        </div>
      )}

      {/* Limitations Notice */}
      <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 flex items-start gap-2 text-[11px] text-amber-900 leading-relaxed">
        <Info className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
        <div className="min-w-0 break-words">
          <span className="font-semibold text-amber-950">Important Limitations: </span>
          <span>{analysis.limitations}</span>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="tl-card rounded-2xl py-14 px-6 text-center flex flex-col items-center justify-center">
      <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 mb-4">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="font-display text-base font-semibold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-500 mt-1.5 max-w-md leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="tl-btn-primary mt-5 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
