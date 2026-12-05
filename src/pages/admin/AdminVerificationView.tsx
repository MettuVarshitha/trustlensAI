import { useEffect, useState } from 'react';
import { AlertCircle, Cpu, Eye, RefreshCw, Search } from 'lucide-react';
import { apiGet, apiPost, authorizedUrl } from '../../api/client';
import { DetectraAnalysisPanel } from '../../components/DetectraAnalysisPanel';
import {
  AIAssessmentLabel,
  AIModelStatusBanner,
  DemoDataTag,
  EmptyState,
  ForensicReticle,
  OpenAIAnalysisPanel,
  formatDateTime,
} from '../../components/StatusIndicator';
import type { AIHealthStatus, CombinedAssessment, OpenAIImageAnalysis } from '../../types';

interface VerificationRow {
  id: number;
  image_id: number;
  claim_id: number;
  claim_code: string;
  product_name: string;
  customer_name: string;
  view_type: string;
  original_filename: string;
  is_demo?: number;
  openai_analysis?: OpenAIImageAnalysis | null;
  combined_assessment: CombinedAssessment;
  combined_confidence: number | null;
  decision_rule_notes: string;
  model_status_message: string;
  verified_at: string;
}

function reticleTone(
  assessment: CombinedAssessment | null | undefined
): 'violet' | 'emerald' | 'rose' | 'amber' {
  if (assessment === 'Likely Genuine') return 'emerald';
  if (assessment === 'Likely AI-Generated') return 'rose';
  if (assessment === 'Uncertain – Manual Review Required') return 'amber';
  return 'violet';
}

export function AdminVerificationView({
  onInspectClaim,
}: {
  onInspectClaim: (claimId: number) => void;
}) {
  const [health, setHealth] = useState<AIHealthStatus | null>(null);
  const [rows, setRows] = useState<VerificationRow[]>([]);
  const [search, setSearch] = useState('');
  const [assessment, setAssessment] = useState('all');
  const [loading, setLoading] = useState(true);
  const [rerunningId, setRerunningId] = useState<number | null>(null);
  const [error, setError] = useState('');

  const loadData = () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (assessment !== 'all') params.set('assessment', assessment);

    apiGet<{ verifications: VerificationRow[] }>(`/api/admin/verifications?${params.toString()}`)
      .then((res) => setRows(res.verifications))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    apiGet<AIHealthStatus>('/api/admin/ai-status').then(setHealth).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setTimeout(loadData, 150);
    return () => clearTimeout(timer);
  }, [search, assessment]);

  const rerun = async (claimId: number) => {
    setRerunningId(claimId);
    setError('');
    try {
      await apiPost(`/api/admin/claims/${claimId}/reverify`);
      loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to re-verify claim.');
    } finally {
      setRerunningId(null);
    }
  };

  return (
    <div className="space-y-6">
      <AIModelStatusBanner health={health} />

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="tl-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID, product, customer..."
              className="tl-input w-full pl-10 pr-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <select
            value={assessment}
            onChange={(e) => setAssessment(e.target.value)}
            className="tl-input px-3.5 py-2.5 rounded-xl text-sm"
          >
            <option value="all">All Combined Assessments</option>
            <option value="Likely AI-Generated">Likely AI-Generated</option>
            <option value="Likely Genuine">Likely Genuine</option>
            <option value="Uncertain – Manual Review Required">Uncertain – Review Required</option>
            <option value="Detection Unavailable">Detection Unavailable</option>
          </select>
        </div>
        <div className="text-xs font-mono-tabular text-slate-400">
          {loading ? 'Loading...' : `${rows.length} ${rows.length === 1 ? 'record' : 'records'}`}
        </div>
      </div>

      {loading ? (
        <div className="space-y-4">
          <div className="h-52 rounded-2xl tl-card animate-pulse" />
          <div className="h-52 rounded-2xl tl-card animate-pulse" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Cpu}
          title="No AI verification records yet"
          description="Every uploaded claim photo analyzed by AI Vision is logged here for administrator review."
        />
      ) : (
        <div className="space-y-4">
          {rows.map((r) => {
            const isRerunning = rerunningId === r.claim_id;
            return (
              <div
                key={r.id}
                className="tl-card rounded-2xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-5"
              >
                <div className="lg:col-span-3 space-y-2.5">
                  <div className="relative aspect-4/3 rounded-xl overflow-hidden border border-purple-400/20 bg-[#080414]">
                    <img
                      src={authorizedUrl(`/api/images/${r.image_id}/file`)}
                      alt={r.original_filename}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <ForensicReticle
                      scanning={isRerunning}
                      tone={reticleTone(r.combined_assessment)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono-tabular font-semibold text-slate-100 truncate">
                        {r.claim_code}
                      </span>
                      {r.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <span className="capitalize text-slate-400 shrink-0 text-[11px]">
                      {r.view_type} view
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {r.product_name} · {r.customer_name}
                  </div>
                </div>

                <div className="lg:col-span-9 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-purple-400/15">
                    <AIAssessmentLabel
                      assessment={r.combined_assessment}
                      isSimulated={r.is_demo === 1}
                      pending={isRerunning}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular text-slate-400 mr-1">
                        {formatDateTime(r.verified_at)}
                      </span>
                      {r.is_demo !== 1 && (
                        <button
                          type="button"
                          onClick={() => rerun(r.claim_id)}
                          disabled={isRerunning}
                          className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 text-violet-300 ${isRerunning ? 'animate-spin' : ''}`}
                          />
                          <span>{isRerunning ? 'Re-verifying...' : 'Re-verify'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onInspectClaim(r.claim_id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/35 text-violet-200 text-xs font-medium transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Open Claim</span>
                      </button>
                    </div>
                  </div>

                  <OpenAIAnalysisPanel
                    analysis={r.openai_analysis}
                    isDemo={r.is_demo === 1}
                    surface="darker"
                  />

                  <DetectraAnalysisPanel
                    imageId={r.image_id}
                    isDemo={r.is_demo === 1}
                  />

                  {r.decision_rule_notes && (
                    <p className="text-slate-400 leading-relaxed">
                      <span className="text-slate-200 font-medium">Review Guidance: </span>
                      {r.decision_rule_notes}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
