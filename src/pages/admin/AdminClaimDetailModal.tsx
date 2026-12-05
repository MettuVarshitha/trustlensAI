import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  HelpCircle,
  Maximize2,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { apiGet, apiPost, authorizedUrl } from '../../api/client';
import { DetectraAnalysisPanel } from '../../components/DetectraAnalysisPanel';
import {
  AIAssessmentLabel,
  ClaimStatusLabel,
  DemoDataTag,
  ForensicReticle,
  OpenAIAnalysisPanel,
  RefundStatusLabel,
  SimulatedTag,
  formatCurrency,
  formatDateTime,
} from '../../components/StatusIndicator';
import type {
  AdminReviewRecord,
  ClaimImageWithDetection,
  ClaimSummary,
  CombinedAssessment,
  RefundRecord,
} from '../../types';

interface AdminClaimDetailResponse {
  claim: ClaimSummary;
  images: ClaimImageWithDetection[];
  reviews: AdminReviewRecord[];
  refund: RefundRecord | null;
}

function reticleTone(
  assessment: CombinedAssessment | null | undefined
): 'violet' | 'emerald' | 'rose' | 'amber' {
  if (assessment === 'Likely Genuine') return 'emerald';
  if (assessment === 'Likely AI-Generated') return 'rose';
  if (assessment === 'Uncertain – Manual Review Required') return 'amber';
  return 'violet';
}

export function AdminClaimDetailModal({
  claimId,
  onClose,
  onUpdated,
}: {
  claimId: number;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [data, setData] = useState<AdminClaimDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState<'Accepted' | 'Rejected' | 'Additional Evidence Requested'>('Accepted');
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reverifying, setReverifying] = useState(false);
  const [zoomedImage, setZoomedImage] = useState<ClaimImageWithDetection | null>(null);
  const [detectraRunAllCount, setDetectraRunAllCount] = useState(0);

  const load = () => {
    setLoading(true);
    apiGet<AdminClaimDetailResponse>(`/api/admin/claims/${claimId}`)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load claim details.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [claimId]);

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await apiPost(`/api/admin/claims/${claimId}/review`, {
        decision,
        reason,
        remarks,
      });
      setReason('');
      setRemarks('');
      load();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record review decision.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverify = async () => {
    setReverifying(true);
    setError('');
    try {
      await apiPost(`/api/admin/claims/${claimId}/reverify`);
      load();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to re-run AI verification.');
    } finally {
      setReverifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#04020B]/82 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <div className="tl-card rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl shadow-black/70 border-purple-400/20">
        {/* Header */}
        <div className="px-6 py-4 border-b border-purple-400/15 bg-[#100824]/92 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-300 shrink-0">
              <ScanSearch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display font-semibold text-base text-slate-50 truncate">
                  {data ? `Claim Inspection · ${data.claim.claim_code}` : 'Claim Inspection'}
                </h2>
                {data?.claim.is_demo === 1 && <DemoDataTag />}
              </div>
              {data && (
                <p className="text-xs text-slate-400 mt-0.5 truncate">
                  {data.claim.customer_name} ({data.claim.customer_email}) · Submitted{' '}
                  {formatDateTime(data.claim.created_at)}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {data && data.claim.is_demo !== 1 && (
              <button
                type="button"
                onClick={handleReverify}
                disabled={reverifying}
                className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-violet-300 ${reverifying ? 'animate-spin' : ''}`} />
                <span>{reverifying ? 'Analyzing with AI Vision...' : 'Re-run AI Check'}</span>
              </button>
            )}
            {data?.claim.is_demo === 1 && <SimulatedTag />}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/90 transition-colors cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {loading ? (
            <div className="h-56 flex flex-col items-center justify-center gap-3 text-sm text-slate-400">
              <RefreshCw className="w-5 h-5 text-violet-400 animate-spin" />
              <span>Loading claim inspection record...</span>
            </div>
          ) : data ? (
            <>
              {error && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{error}</span>
                </div>
              )}

              {/* Key summary metadata */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tl-surface-inset rounded-2xl p-4 text-xs">
                <div>
                  <span className="text-slate-400 block mb-1.5">Claim Status</span>
                  <ClaimStatusLabel status={data.claim.status} />
                </div>
                <div>
                  <span className="text-slate-400 block mb-1.5">AI Combined Assessment</span>
                  <AIAssessmentLabel
                    assessment={data.claim.overall_ai_assessment}
                    isSimulated={data.claim.is_demo === 1}
                    pending={data.claim.status === 'AI Verification Pending'}
                  />
                </div>
                <div>
                  <span className="text-slate-400 block mb-1.5">Requested Refund</span>
                  <span className="font-mono-tabular text-sm font-semibold text-slate-50">
                    {formatCurrency(data.claim.claim_amount)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block mb-1.5">Refund State</span>
                  {data.refund ? (
                    <RefundStatusLabel status={data.refund.refund_status} />
                  ) : (
                    <span className="text-slate-400">No refund record</span>
                  )}
                </div>
              </div>

              {/* Product & damage descriptions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs tl-surface-inset rounded-2xl p-4 sm:p-5">
                <div className="space-y-1.5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Product & Category
                  </div>
                  <div className="text-sm font-semibold text-slate-100">
                    {data.claim.product_name} ·{' '}
                    <span className="text-violet-300 font-normal">{data.claim.product_category}</span>
                  </div>
                  <p className="text-slate-300 leading-relaxed">{data.claim.product_description}</p>
                </div>
                <div className="space-y-1.5 md:border-l md:border-purple-400/15 md:pl-5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Return Reason & Reported Damage
                  </div>
                  <div className="text-sm font-semibold text-slate-100">{data.claim.return_reason}</div>
                  <p className="text-slate-300 leading-relaxed">{data.claim.damage_description}</p>
                </div>
              </div>

              {/* Uploaded images & AI Vision visual analysis */}
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-semibold text-sm text-slate-100">
                    Evidence Images & AI Vision Reports ({data.images.length})
                  </h3>
                  {data.images.length > 0 && data.claim.is_demo !== 1 && (
                    <button
                      type="button"
                      onClick={() => setDetectraRunAllCount((c) => c + 1)}
                      className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                    >
                      <Cpu className="w-3.5 h-3.5 text-purple-300" />
                      <span>Run Detectra v3 on All Images</span>
                    </button>
                  )}
                </div>

                {data.images.map((img) => {
                  const isScanning =
                    reverifying ||
                    (data.claim.status === 'AI Verification Pending' && !img.openai_analysis);
                  return (
                    <div
                      key={img.id}
                      className="tl-surface-inset rounded-2xl p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-5"
                    >
                      <div className="md:col-span-4 space-y-2.5">
                        <div className="relative group aspect-4/3 rounded-xl overflow-hidden border border-purple-400/20 bg-[#080414]">
                          <img
                            src={authorizedUrl(`/api/images/${img.id}/file`)}
                            alt={`${img.view_type} view`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                          <ForensicReticle
                            scanning={isScanning}
                            tone={reticleTone(img.combined_assessment)}
                          />
                          <button
                            type="button"
                            onClick={() => setZoomedImage(img)}
                            className="absolute bottom-2.5 right-2.5 p-2 rounded-lg bg-[#0B061A]/85 hover:bg-purple-600 border border-purple-400/30 hover:border-purple-300 text-purple-50 transition-colors cursor-pointer"
                            aria-label="Inspect full size image"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="capitalize font-medium text-slate-200">{img.view_type} view</span>
                          <span className="font-mono-tabular truncate max-w-[160px]">{img.original_filename}</span>
                        </div>
                      </div>

                      <div className="md:col-span-8 space-y-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-purple-400/15">
                          <AIAssessmentLabel
                            assessment={img.combined_assessment}
                            isSimulated={data.claim.is_demo === 1}
                            pending={isScanning}
                          />
                          <span className="font-mono-tabular text-slate-400">
                            {img.openai_analysis?.confidence_level
                              ? `Confidence: ${img.openai_analysis.confidence_level}`
                              : img.verified_at
                              ? `Checked: ${formatDateTime(img.verified_at)}`
                              : 'Manual Review Required'}
                          </span>
                        </div>

                        <OpenAIAnalysisPanel
                          analysis={img.openai_analysis}
                          isDemo={data.claim.is_demo === 1}
                          surface="card"
                          pending={data.claim.status === 'AI Verification Pending'}
                        />

                        <DetectraAnalysisPanel
                          imageId={img.id}
                          mimeType={img.mime_type}
                          isDemo={data.claim.is_demo === 1}
                          externalTriggerCount={detectraRunAllCount}
                        />

                        {img.decision_rule_notes && (
                          <p className="text-slate-400 leading-relaxed">
                            <span className="text-slate-200 font-medium">Review Guidance: </span>
                            {img.decision_rule_notes}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Admin decision panel */}
              <form
                onSubmit={handleReviewSubmit}
                className="tl-surface-inset rounded-2xl p-5 sm:p-6 space-y-4 border-violet-500/20"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-300 shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display font-semibold text-sm text-slate-100">
                      Authorized Administrator Decision
                    </h3>
                    <p className="text-xs text-slate-400">
                      AI results provide supporting evidence only. Final approval or rejection requires explicit administrator action.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => setDecision('Accepted')}
                    className={`py-3 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      decision === 'Accepted'
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200 shadow-[0_0_20px_-8px_rgba(16,185,129,0.7)]'
                        : 'border-purple-400/15 bg-[#0E0722] text-purple-100/80 hover:border-purple-400/35'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Accept Claim</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecision('Additional Evidence Requested')}
                    className={`py-3 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      decision === 'Additional Evidence Requested'
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200 shadow-[0_0_20px_-8px_rgba(245,158,11,0.7)]'
                        : 'border-purple-400/15 bg-[#0E0722] text-purple-100/80 hover:border-purple-400/35'
                    }`}
                  >
                    <HelpCircle className="w-4 h-4" />
                    <span>Request Evidence</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecision('Rejected')}
                    className={`py-3 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      decision === 'Rejected'
                        ? 'border-rose-500/60 bg-rose-500/15 text-rose-200 shadow-[0_0_20px_-8px_rgba(244,63,94,0.7)]'
                        : 'border-purple-400/15 bg-[#0E0722] text-purple-100/80 hover:border-purple-400/35'
                    }`}
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Reject Claim</span>
                  </button>
                </div>

                {decision === 'Rejected' && (
                  <div>
                    <label className="block text-xs font-medium text-rose-300 mb-1.5">
                      Mandatory Rejection Reason *
                    </label>
                    <input
                      type="text"
                      required
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Specify verified policy or evidence reason for rejecting this claim..."
                      className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm border-rose-500/35 focus:border-rose-400"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {decision === 'Additional Evidence Requested'
                      ? 'Evidence Instructions for Customer *'
                      : 'Reviewer Remarks (Optional)'}
                  </label>
                  <textarea
                    rows={2}
                    required={decision === 'Additional Evidence Requested'}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder={
                      decision === 'Additional Evidence Requested'
                        ? 'e.g., Please upload a clear photo of the serial label under natural lighting.'
                        : 'Internal or customer-facing decision notes...'
                    }
                    className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm resize-y"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="tl-btn-primary px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Saving Decision...' : `Record Decision: ${decision}`}
                  </button>
                </div>
              </form>

              {/* Past admin reviews */}
              {data.reviews.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="font-display font-semibold text-sm text-slate-100">
                    Audit Decision Log
                  </h3>
                  {data.reviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="tl-surface-inset rounded-xl p-4 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">
                          {rev.decision} · by {rev.admin_name}
                        </span>
                        <span className="font-mono-tabular text-slate-400">
                          {formatDateTime(rev.reviewed_at)}
                        </span>
                      </div>
                      {rev.reason && <div className="text-rose-300">Reason: {rev.reason}</div>}
                      {rev.remarks && <div className="text-slate-300 leading-relaxed">Remarks: {rev.remarks}</div>}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>

      {/* Fullscreen lightbox for zoomed image inspection */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-[60] bg-[#04020B]/92 backdrop-blur-md flex items-center justify-center p-6"
          onClick={() => setZoomedImage(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomedImage(null)}
              className="absolute -top-11 right-0 p-2 rounded-xl bg-[#160C30]/90 border border-purple-400/25 text-white hover:bg-purple-600/40 cursor-pointer"
              aria-label="Close zoom preview"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="relative rounded-2xl overflow-hidden border border-purple-400/25 bg-[#080414]">
              <img
                src={authorizedUrl(`/api/images/${zoomedImage.id}/file`)}
                alt={zoomedImage.original_filename}
                referrerPolicy="no-referrer"
                className="max-h-[80vh] object-contain"
              />
              <ForensicReticle tone={reticleTone(zoomedImage.combined_assessment)} />
            </div>
            <div className="mt-3 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
              <span className="capitalize font-mono-tabular">
                {zoomedImage.view_type} view · {zoomedImage.original_filename}
              </span>
              <AIAssessmentLabel
                assessment={zoomedImage.combined_assessment}
                isSimulated={data?.claim.is_demo === 1}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
