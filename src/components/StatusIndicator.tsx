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
  OpenAIImageAnalysis,
  RefundStatus,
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
    Submitted: { color: 'text-slate-300', Icon: Clock },
    'AI Verification Pending': { color: 'text-violet-300', Icon: RefreshCw, spin: true },
    'AI Verification Completed': { color: 'text-sky-300', Icon: CheckCircle2 },
    'Manual Review Required': { color: 'text-amber-300', Icon: AlertTriangle },
    'Additional Evidence Requested': { color: 'text-amber-300', Icon: HelpCircle },
    Accepted: { color: 'text-emerald-300', Icon: CheckCircle2 },
    Rejected: { color: 'text-rose-300', Icon: XCircle },
    'Refund Processing': { color: 'text-violet-300', Icon: RefreshCw },
    'Refund Completed': { color: 'text-emerald-300', Icon: CheckCircle2 },
  };
  const { color, Icon, spin } = config[status] || { color: 'text-slate-300', Icon: Clock };

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${color}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 ${spin ? 'animate-spin' : ''}`} />
      <span>{status}</span>
    </span>
  );
}

export function DemoDataTag() {
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-purple-500/20 border border-purple-400/35 text-[10px] font-mono-tabular font-semibold text-purple-200 tracking-wide whitespace-nowrap">
      DEMO
    </span>
  );
}

export function SimulatedTag() {
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[10px] font-mono-tabular font-semibold text-amber-200 tracking-wide whitespace-nowrap">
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
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-300 whitespace-nowrap">
        <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
        <span>AI Verification Pending</span>
      </span>
    );
  }
  const val = assessment || 'Detection Unavailable';
  if (val === 'Likely Genuine') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 whitespace-nowrap">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
        <span>Likely Genuine</span>
        {isSimulated && <SimulatedTag />}
      </span>
    );
  }
  if (val === 'Likely AI-Generated') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-300 whitespace-nowrap">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-rose-400" />
        <span>Likely AI-Generated</span>
        {isSimulated && <SimulatedTag />}
      </span>
    );
  }
  if (val === 'Uncertain – Manual Review Required') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
        <span>Uncertain – Review Required</span>
        {isSimulated && <SimulatedTag />}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-300/90 whitespace-nowrap">
      <Cpu className="w-3.5 h-3.5 shrink-0" />
      <span>Detection Unavailable</span>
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
    return <span className="text-violet-300 text-xs font-medium">Analyzing...</span>;
  }
  if (level) {
    const color =
      level === 'High'
        ? 'text-emerald-300'
        : level === 'Moderate'
        ? 'text-sky-300'
        : 'text-amber-300';
    return (
      <span
        title="Uncalibrated qualitative visual estimate from AI Vision (not a forensic probability)"
        className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${color}`}
      >
        <span>{level}</span>
        <span className="text-[11px] text-slate-400 font-normal">Visual Est.</span>
      </span>
    );
  }
  if (score !== null && score !== undefined) {
    return (
      <span className="font-mono-tabular text-slate-200 font-medium">
        {(score * 100).toFixed(1)}%
      </span>
    );
  }
  if (assessment === 'Detection Unavailable') {
    return <span className="text-slate-500">Unavailable</span>;
  }
  return <span className="text-slate-400">Qualitative</span>;
}

export function RefundStatusLabel({ status }: { status: RefundStatus }) {
  const map: Record<RefundStatus, { color: string; Icon: React.ElementType }> = {
    Pending: { color: 'text-amber-300', Icon: Clock },
    Processing: { color: 'text-violet-300', Icon: RefreshCw },
    Completed: { color: 'text-emerald-300', Icon: CheckCircle2 },
    Failed: { color: 'text-rose-300', Icon: XCircle },
  };
  const { color, Icon } = map[status] || map.Pending;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{status}</span>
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
    violet: 'text-purple-200 bg-purple-500/20 border-purple-400/35 shadow-[0_0_16px_-4px_rgba(168,85,247,0.65)]',
    cyan: 'text-violet-200 bg-violet-500/20 border-violet-400/35 shadow-[0_0_16px_-4px_rgba(139,92,246,0.6)]',
    emerald: 'text-emerald-200 bg-emerald-500/18 border-emerald-400/30',
    rose: 'text-rose-200 bg-rose-500/18 border-rose-400/30',
    amber: 'text-amber-200 bg-amber-500/18 border-amber-400/30',
  };

  return (
    <div className="tl-card tl-card-interactive rounded-2xl p-5 flex flex-col justify-between gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-purple-200/75 truncate">{label}</span>
        <div
          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconColors[accent]}`}
        >
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <div>
        <div className="text-2xl font-bold text-white font-mono-tabular tracking-tight truncate">
          {value}
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-xs text-purple-200/65">
          {delta !== undefined && delta !== null ? (
            <span className={delta >= 0 ? 'text-emerald-300 font-medium' : 'text-rose-300 font-medium'}>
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
  const openaiReady = Boolean(health.openai?.available);
  const geminiReady = Boolean(health.gemini?.available);
  const isReady = openaiReady || geminiReady;

  if (isReady) {
    const activeTitle =
      openaiReady && geminiReady
        ? 'AI Vision Image Analysis Active (OpenAI + Gemini Fallback)'
        : geminiReady
        ? 'Gemini Vision Image Analysis Active'
        : 'OpenAI Vision Image Analysis Active';
    const activeModelText =
      openaiReady && geminiReady
        ? `${health.openai.model} · fallback ${health.gemini?.model}`
        : geminiReady
        ? health.gemini?.model || health.model
        : health.openai.model || health.model;
    const activeMessage =
      geminiReady && !openaiReady
        ? health.gemini?.message
        : health.openai?.message || health.gemini?.message;

    return (
      <div className="tl-card rounded-xl p-4 sm:p-5 border-emerald-500/20">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center text-emerald-300 shrink-0">
            <ScanSearch className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <h3 className="font-display text-sm font-semibold text-slate-50">{activeTitle}</h3>
              <span className="text-xs font-mono-tabular text-emerald-300/90">
                {activeModelText}
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-1.5 max-w-4xl leading-relaxed">
              {activeMessage} Visual analysis provides supporting observations only—final claim adjudication always remains under authorized administrator review.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tl-card rounded-xl p-4 sm:p-5 border-amber-500/25">
      <div className="flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-amber-500/12 border border-amber-500/25 flex items-center justify-center text-amber-300 shrink-0">
          <Cpu className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-sm font-semibold text-slate-50">
            AI Vision Not Configured — Manual Review Mode Active
          </h3>
          <p className="text-xs text-slate-300 mt-1.5 max-w-4xl leading-relaxed">
            No backend vision provider is currently active. Uploaded photos remain safely stored and routed for manual administrator review.
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Subtle optical corner brackets for forensic evidence image frames.
 */
export function ForensicReticle({
  scanning = false,
  tone = 'violet',
}: {
  scanning?: boolean;
  tone?: 'violet' | 'emerald' | 'rose' | 'amber';
}) {
  const cornerColor = {
    violet: 'border-purple-300/75',
    emerald: 'border-emerald-400/65',
    rose: 'border-rose-400/70',
    amber: 'border-amber-400/65',
  }[tone];

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-2.5">
        <span className={`absolute top-0 left-0 w-3.5 h-3.5 border-t-2 border-l-2 rounded-tl-[3px] ${cornerColor}`} />
        <span className={`absolute top-0 right-0 w-3.5 h-3.5 border-t-2 border-r-2 rounded-tr-[3px] ${cornerColor}`} />
        <span className={`absolute bottom-0 left-0 w-3.5 h-3.5 border-b-2 border-l-2 rounded-bl-[3px] ${cornerColor}`} />
        <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 border-b-2 border-r-2 rounded-br-[3px] ${cornerColor}`} />
      </div>
      {scanning && (
        <div className="tl-scan-line absolute inset-x-0 top-0 h-1/4 bg-gradient-to-b from-transparent via-purple-400/30 to-fuchsia-400/10 border-b border-purple-300/80 shadow-[0_4px_20px_rgba(168,85,247,0.65)]" />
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
      ? 'bg-[#160C30]/80 backdrop-blur-md border border-purple-400/18'
      : 'bg-[#0D071E]/85 backdrop-blur-md border border-purple-400/15';

  if (!analysis) {
    if (pending) {
      return (
        <div className={`${containerClass} border-purple-400/35 rounded-xl p-4 space-y-2.5 text-xs relative overflow-hidden`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-display font-semibold text-slate-100 flex items-center gap-2">
              <ScanSearch className="w-4 h-4 text-violet-400" />
              <span>AI Vision Inspection</span>
            </span>
            <span className="text-violet-300 inline-flex items-center gap-1.5 font-medium">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              Analyzing image...
            </span>
          </div>
          <p className="text-slate-300 leading-relaxed">
            AI Vision visual authenticity analysis is currently running for this photograph. Observations and qualitative confidence will appear automatically once verification completes.
          </p>
          <div className="h-1 w-full rounded-full bg-slate-800/90 overflow-hidden">
            <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-violet-500 via-indigo-400 to-sky-400 animate-pulse" />
          </div>
        </div>
      );
    }
    return (
      <div className={`${containerClass} rounded-xl p-4 space-y-2 text-xs`}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-display font-semibold text-slate-200 flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-slate-400" />
            <span>AI Vision Analysis</span>
          </span>
          <span className="text-amber-300 font-medium">Unavailable</span>
        </div>
        <p className="text-slate-400 leading-relaxed">
          AI Vision analysis has not been run on this image yet. Use Re-run AI Check to inspect this photograph.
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
        ? { label: 'Analyzed · Inconclusive', color: 'text-amber-300' }
        : analysis.assessment === 'edited'
        ? { label: 'Analyzed · Possible Edits', color: 'text-amber-300' }
        : { label: 'Analyzed', color: 'text-emerald-300' },
    not_configured: { label: 'Not Configured', color: 'text-amber-300' },
    unsupported_format: { label: 'Unsupported Format', color: 'text-amber-300' },
    rate_limited: { label: 'API Rate Limited', color: 'text-amber-300' },
    api_error: { label: 'API Error', color: 'text-rose-300' },
  };
  const badge = statusMeta[analysis.status] || { label: 'Unavailable', color: 'text-amber-300' };

  const assessmentStyle: Record<OpenAIImageAnalysis['assessment'], string> = {
    ai_generated: 'text-rose-300',
    photographic: 'text-emerald-300',
    edited: 'text-amber-300',
    inconclusive: 'text-amber-300',
    unavailable: 'text-slate-300',
  };

  const confidenceBars =
    analysis.confidence_level === 'High'
      ? 3
      : analysis.confidence_level === 'Moderate'
      ? 2
      : analysis.confidence_level === 'Low'
      ? 1
      : 0;

  const providerHeading =
    analysis.provider === 'gemini'
      ? 'Gemini Vision Visual Assessment'
      : 'OpenAI Vision Visual Assessment';

  return (
    <div className={`${containerClass} rounded-xl p-4 space-y-3.5 text-xs`}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <ScanSearch className="w-4 h-4 text-violet-400 shrink-0" />
          <span className="font-display font-semibold text-slate-100">{providerHeading}</span>
          {analysis.model && (
            <>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="font-mono-tabular text-[11px] text-slate-400">{analysis.model}</span>
            </>
          )}
          {analysis.fallback_from && (
            <>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span
                title={`Automatically fell back from ${analysis.fallback_from}`}
                className="text-[11px] font-medium text-sky-300"
              >
                Auto-Fallback
              </span>
            </>
          )}
        </div>
        {isDemo ? (
          <SimulatedTag />
        ) : (
          <span className={`font-medium whitespace-nowrap ${badge.color}`}>{badge.label}</span>
        )}
      </div>

      {/* Detection Assessment & Qualitative Confidence */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-slate-400">Detection Assessment</div>
          <div className={`text-sm font-semibold ${assessmentStyle[analysis.assessment] || 'text-slate-100'}`}>
            {analysis.assessment_label}
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">Qualitative Confidence</span>
            {analysis.confidence_level && (
              <div className="flex items-center gap-1" aria-label={`Confidence level: ${analysis.confidence_level}`}>
                {[1, 2, 3].map((step) => (
                  <span
                    key={step}
                    className={`h-1.5 w-4 rounded-full ${
                      step <= confidenceBars
                        ? analysis.confidence_level === 'High'
                          ? 'bg-emerald-400'
                          : analysis.confidence_level === 'Moderate'
                          ? 'bg-sky-400'
                          : 'bg-amber-400'
                        : 'bg-slate-800'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
          <div className="text-slate-200 leading-relaxed">
            {analysis.confidence_level ? (
              <span className="font-semibold text-violet-300 mr-1.5">
                {analysis.confidence_level} ·
              </span>
            ) : null}
            <span>{analysis.confidence_description}</span>
          </div>
        </div>
      </div>

      {/* Explanation */}
      <div className="pt-2.5 border-t border-slate-800/60 space-y-1">
        <div className="text-[11px] font-medium text-slate-400">Analysis Summary</div>
        <p className="text-slate-300 leading-relaxed">{analysis.explanation}</p>
      </div>

      {/* Visible Image Observations */}
      {analysis.observations && analysis.observations.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-slate-400">Visible Image Observations</div>
          <ul className="space-y-1.5 text-slate-300 leading-relaxed">
            {analysis.observations.map((obs, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="font-mono-tabular text-[10px] text-violet-400 mt-0.5 shrink-0">
                  {String(idx + 1).padStart(2, '0')}.
                </span>
                <span>{obs}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Explicit diagnostic detail when API failed or is unconfigured */}
      {analysis.status !== 'ready' && analysis.error_message && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 p-3 text-[11px] text-rose-200 leading-relaxed">
          <span className="font-semibold text-rose-300">Diagnostic Detail: </span>
          <span>{analysis.error_message}</span>
        </div>
      )}

      {/* Non-Forensic Limitations Notice */}
      <div className="rounded-lg bg-amber-500/[0.06] border border-amber-500/20 p-3 flex items-start gap-2 text-[11px] text-amber-200/90 leading-relaxed">
        <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-amber-300">Important Limitations: </span>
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
      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-violet-600/25 to-fuchsia-600/15 border border-purple-400/35 flex items-center justify-center text-purple-200 mb-4 shadow-[0_0_36px_-6px_rgba(168,85,247,0.65)]">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="font-display text-base font-semibold text-white">{title}</h3>
      <p className="text-sm text-purple-200/70 mt-1.5 max-w-md leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="tl-btn-primary mt-5 px-5 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
