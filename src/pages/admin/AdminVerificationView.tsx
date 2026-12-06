import { useEffect, useState } from 'react';
import { AlertCircle, Cpu, Eye, RefreshCw, Search } from 'lucide-react';
import { apiGet, apiPost, authorizedUrl } from '../../api/client';
import { DetectraAnalysisPanel } from '../../components/DetectraAnalysisPanel';
import {
  AIAssessmentLabel,
  AIModelStatusBanner,
  DemoDataTag,
  EmptyState,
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <div className="tl-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID, product, customer..."
              className="tl-input w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <select
            value={assessment}
            onChange={(e) => setAssessment(e.target.value)}
            className="tl-input min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm sm:w-64"
          >
            <option value="all">All Combined Assessments</option>
            <option value="Likely AI-Generated">Likely AI-Generated</option>
            <option value="Likely Genuine">Likely Genuine</option>
            <option value="Uncertain – Manual Review Required">Uncertain – Review Required</option>
            <option value="Detection Unavailable">Detection Unavailable</option>
          </select>
        </div>
        <div className="text-xs font-mono-tabular text-slate-500 shrink-0">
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
          title="No verification records yet"
          description="Every uploaded claim photo analyzed by Detectra v3 and fallback vision engines is logged here for administrator review."
        />
      ) : (
        <div className="space-y-4">
          {rows.map((r) => {
            const isRerunning = rerunningId === r.claim_id;
            return (
              <div
                key={r.id}
                className="tl-card rounded-2xl p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5"
              >
                <div className="lg:col-span-3 space-y-2.5">
                  <div className="relative aspect-4/3 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                    <img
                      src={authorizedUrl(`/api/images/${r.image_id}/file`)}
                      alt={r.original_filename}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono-tabular font-semibold text-slate-900 truncate">
                        {r.claim_code}
                      </span>
                      {r.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <span className="capitalize text-slate-500 shrink-0 text-[11px]">
                      {r.view_type} view
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {r.product_name} · {r.customer_name}
                  </div>
                </div>

                <div className="lg:col-span-9 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                    <AIAssessmentLabel
                      assessment={r.combined_assessment}
                      isSimulated={r.is_demo === 1}
                      pending={isRerunning}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular text-slate-500 mr-1">
                        {formatDateTime(r.verified_at)}
                      </span>
                      {r.is_demo !== 1 && (
                        <button
                          type="button"
                          onClick={() => rerun(r.claim_id)}
                          disabled={isRerunning}
                          className="tl-btn-secondary inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 text-blue-600 ${isRerunning ? 'animate-spin' : ''}`}
                          />
                          <span>{isRerunning ? 'Re-verifying...' : 'Re-verify'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onInspectClaim(r.claim_id)}
                        className="tl-btn-primary inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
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
                    <p className="text-slate-600 leading-relaxed">
                      <span className="text-slate-900 font-medium">Review Guidance: </span>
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
