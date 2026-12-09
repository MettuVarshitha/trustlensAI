import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Play,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  DETECTRA_MODEL_DISPLAY_NAME,
  analyzeImageWithDetectra,
  getCachedDetectraResult,
  getDetectraRuntimeState,
  subscribeDetectraRuntime,
  type DetectraAnalysisResult,
  type DetectraRuntimeState,
} from '../services/detectraService';

export function DetectraAnalysisPanel({
  imageId,
  mimeType,
  isDemo = false,
  externalTriggerCount = 0,
}: {
  imageId: number;
  mimeType?: string;
  isDemo?: boolean;
  externalTriggerCount?: number;
}) {
  const [result, setResult] = useState<DetectraAnalysisResult | null>(() =>
    getCachedDetectraResult(imageId)
  );
  const [running, setRunning] = useState(false);
  const [runtime, setRuntime] = useState<DetectraRuntimeState>(() => getDetectraRuntimeState());
  const runningRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return subscribeDetectraRuntime(setRuntime);
  }, []);

  useEffect(() => {
    setResult(getCachedDetectraResult(imageId));
  }, [imageId]);

  const runCheck = async (forceRefresh = false) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      const next = await analyzeImageWithDetectra(imageId, {
        mimeType,
        isDemo,
        forceRefresh,
      });
      if (isMountedRef.current) {
        setResult(next);
      }
    } finally {
      runningRef.current = false;
      if (isMountedRef.current) {
        setRunning(false);
      }
    }
  };

  useEffect(() => {
    if (externalTriggerCount > 0) {
      void runCheck(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTriggerCount]);

  const bandStyle = (() => {
    if (!result) return null;
    if (result.advisoryBand === 'low_ai_signal') {
      return {
        badge: 'text-emerald-700 bg-emerald-50 border-emerald-200',
        bar: 'bg-emerald-500',
        Icon: CheckCircle2,
      };
    }
    if (result.advisoryBand === 'elevated_ai_signal') {
      return {
        badge: 'text-rose-700 bg-rose-50 border-rose-200',
        bar: 'bg-rose-500',
        Icon: ShieldAlert,
      };
    }
    return {
      badge: 'text-amber-800 bg-amber-50 border-amber-200',
      bar: 'bg-amber-500',
      Icon: AlertTriangle,
    };
  })();

  const providerBadge =
    result?.executionProvider === 'webgpu'
      ? 'WebGPU'
      : result?.executionProvider === 'wasm'
      ? 'WASM (CPU)'
      : runtime.executionProvider === 'webgpu'
      ? 'WebGPU'
      : runtime.executionProvider === 'wasm'
      ? 'WASM (CPU)'
      : null;

  const scorePct =
    result && result.score !== null ? Math.min(100, Math.max(0, result.score * 100)) : null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
            <Cpu className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>{DETECTRA_MODEL_DISPLAY_NAME}</span>
          </span>
          <span className="text-[10px] font-mono-tabular uppercase tracking-wide px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700 font-semibold">
            On-Device Engine
          </span>
          {providerBadge && (
            <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
              {providerBadge}
            </span>
          )}
          {result?.inferenceMs !== null && result?.inferenceMs !== undefined && (
            <span className="text-[10px] font-mono-tabular text-slate-500">
              {result.inferenceMs} ms
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={running}
          onClick={() => runCheck(Boolean(result))}
          className="tl-btn-secondary w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-xs sm:text-[11px] font-medium cursor-pointer disabled:opacity-50 shrink-0"
        >
          {running ? (
            <>
              <RefreshCw className="w-3 h-3 animate-spin text-blue-600" />
              <span>
                {runtime.status === 'loading' ? 'Loading model...' : 'Running inference...'}
              </span>
            </>
          ) : result ? (
            <>
              <RefreshCw className="w-3 h-3 text-blue-600" />
              <span>Re-run Detectra</span>
            </>
          ) : (
            <>
              <Play className="w-3 h-3 text-blue-600" />
              <span>Run Detectra v3</span>
            </>
          )}
        </button>
      </div>

      {!result && !running && (
        <p className="text-[11px] text-slate-600 leading-relaxed">
          Runs locally in your browser using ONNX Runtime Web (WebGPU with WASM fallback) matching the backend Detectra v3 model (~43.7 MB local asset).
        </p>
      )}

      {running && !result && (
        <div className="flex items-center gap-2 text-[11px] text-slate-700 py-1">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
          <span>
            {runtime.status === 'loading'
              ? 'Loading local Detectra v3 ONNX model and initializing runtime...'
              : 'Preprocessing (440px bilinear -> 384x384 crop) and running on-device inference...'}
          </span>
        </div>
      )}

      {result && bandStyle && (
        <div className="space-y-2.5 pt-0.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${bandStyle.badge}`}
              >
                <bandStyle.Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{result.advisoryLabel}</span>
              </span>
              {result.status === 'failed' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-rose-200 bg-rose-50 text-rose-700 text-[10px] font-semibold">
                  Model / Inference Error
                </span>
              )}
            </div>

            {result.score !== null && result.logit !== null && (
              <div className="flex flex-wrap items-center gap-3 font-mono-tabular text-[11px]">
                <span className="text-slate-900 font-semibold">
                  Score: {(result.score * 100).toFixed(1)}%{' '}
                  <span className="text-slate-500 font-normal">
                    ({result.score.toFixed(4)})
                  </span>
                </span>
                <span className="text-slate-600">Logit: {result.logit.toFixed(3)}</span>
                {result.imageDimensions && (
                  <span className="text-slate-500">
                    {result.imageDimensions.width}x{result.imageDimensions.height}
                  </span>
                )}
              </div>
            )}
          </div>

          {scorePct !== null && (
            <div className="space-y-1">
              <div className="relative w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${bandStyle.bar}`}
                  style={{ width: `${scorePct}%` }}
                />
                <div
                  className="absolute top-0 bottom-0 w-px bg-slate-400"
                  style={{ left: '35%' }}
                  title="0.35 Low / Uncertain boundary"
                />
                <div
                  className="absolute top-0 bottom-0 w-px bg-slate-400"
                  style={{ left: '65%' }}
                  title="0.65 Uncertain / Elevated boundary"
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-500">
                <span>0.00 Low</span>
                <span>0.35 – 0.65 Manual Review</span>
                <span>1.00 Elevated</span>
              </div>
            </div>
          )}

          <p
            className={`text-[11px] leading-relaxed ${
              result.status === 'failed'
                ? 'text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-2'
                : 'text-slate-700'
            }`}
          >
            {result.summary}
          </p>

          {result.note && result.status === 'completed' && (
            <p className="text-[11px] text-slate-600 leading-relaxed">{result.note}</p>
          )}

          <p className="text-[10px] text-slate-500 leading-relaxed border-t border-slate-200 pt-2">
            {result.limitations}
          </p>
        </div>
      )}
    </div>
  );
}
