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
        badge: 'text-emerald-300 bg-emerald-500/12 border-emerald-500/30',
        bar: 'bg-gradient-to-r from-emerald-500 to-teal-400',
        Icon: CheckCircle2,
      };
    }
    if (result.advisoryBand === 'elevated_ai_signal') {
      return {
        badge: 'text-rose-300 bg-rose-500/12 border-rose-500/30',
        bar: 'bg-gradient-to-r from-rose-500 to-fuchsia-500',
        Icon: ShieldAlert,
      };
    }
    return {
      badge: 'text-amber-300 bg-amber-500/12 border-amber-500/30',
      bar: 'bg-gradient-to-r from-amber-500 to-orange-400',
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
    <div className="rounded-xl border border-purple-400/18 bg-[#120A26]/75 backdrop-blur-md p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-purple-100">
            <Cpu className="w-3.5 h-3.5 text-purple-300 shrink-0" />
            <span>{DETECTRA_MODEL_DISPLAY_NAME}</span>
          </span>
          <span className="text-[10px] font-mono-tabular uppercase tracking-wide px-1.5 py-0.5 rounded bg-purple-500/15 border border-purple-400/25 text-purple-200">
            On-Device Testing
          </span>
          {providerBadge && (
            <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#0B061A]/90 border border-purple-400/20 text-purple-200/80">
              {providerBadge}
            </span>
          )}
          {result?.inferenceMs !== null && result?.inferenceMs !== undefined && (
            <span className="text-[10px] font-mono-tabular text-purple-200/60">
              {result.inferenceMs} ms
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={running}
          onClick={() => runCheck(Boolean(result))}
          className="tl-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-50"
        >
          {running ? (
            <>
              <RefreshCw className="w-3 h-3 animate-spin text-purple-300" />
              <span>
                {runtime.status === 'loading' ? 'Loading model...' : 'Running inference...'}
              </span>
            </>
          ) : result ? (
            <>
              <RefreshCw className="w-3 h-3 text-purple-300" />
              <span>Re-run Detectra</span>
            </>
          ) : (
            <>
              <Play className="w-3 h-3 text-purple-300" />
              <span>Run Detectra v3</span>
            </>
          )}
        </button>
      </div>

      {!result && !running && (
        <p className="text-[11px] text-purple-200/65 leading-relaxed">
          Runs locally in your browser using ONNX Runtime Web (WebGPU with WASM fallback) alongside
          OpenAI/Gemini visual analysis. Model loads on demand (~43.7 MB local asset).
        </p>
      )}

      {running && !result && (
        <div className="flex items-center gap-2 text-[11px] text-purple-200/80 py-1">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-purple-300 shrink-0" />
          <span>
            {runtime.status === 'loading'
              ? 'Loading local Detectra v3 ONNX model and initializing runtime...'
              : 'Preprocessing (440px bilinear → 384×384 crop) and running on-device inference...'}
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
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-rose-500/35 bg-rose-500/12 text-rose-200 text-[10px] font-semibold">
                  Model / Inference Error
                </span>
              )}
            </div>

            {result.score !== null && result.logit !== null && (
              <div className="flex flex-wrap items-center gap-3 font-mono-tabular text-[11px]">
                <span className="text-purple-100 font-semibold">
                  Score: {(result.score * 100).toFixed(1)}%{' '}
                  <span className="text-purple-200/60 font-normal">
                    ({result.score.toFixed(4)})
                  </span>
                </span>
                <span className="text-purple-200/70">Logit: {result.logit.toFixed(3)}</span>
                {result.imageDimensions && (
                  <span className="text-purple-200/55">
                    {result.imageDimensions.width}×{result.imageDimensions.height}
                  </span>
                )}
              </div>
            )}
          </div>

          {scorePct !== null && (
            <div className="space-y-1">
              <div className="relative w-full h-2 rounded-full bg-[#080414] border border-purple-400/20 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${bandStyle.bar}`}
                  style={{ width: `${scorePct}%` }}
                />
                <div
                  className="absolute top-0 bottom-0 w-px bg-purple-200/35"
                  style={{ left: '35%' }}
                  title="0.35 Low / Uncertain boundary"
                />
                <div
                  className="absolute top-0 bottom-0 w-px bg-purple-200/35"
                  style={{ left: '65%' }}
                  title="0.65 Uncertain / Elevated boundary"
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-purple-200/50">
                <span>0.00 Low</span>
                <span>0.35 – 0.65 Manual Review</span>
                <span>1.00 Elevated</span>
              </div>
            </div>
          )}

          <p
            className={`text-[11px] leading-relaxed ${
              result.status === 'failed'
                ? 'text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-2'
                : 'text-purple-100/85'
            }`}
          >
            {result.summary}
          </p>

          {result.note && result.status === 'completed' && (
            <p className="text-[11px] text-purple-200/65 leading-relaxed">{result.note}</p>
          )}

          <p className="text-[10px] text-purple-200/55 leading-relaxed border-t border-purple-400/12 pt-2">
            {result.limitations}
          </p>
        </div>
      )}
    </div>
  );
}
