import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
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
import { ModalPortal } from '../../components/ModalPortal';
import {
  AIAssessmentLabel,
  AdminTruthScanCard,
  ClaimStatusLabel,
  DemoDataTag,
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
  DetectorDisagreementInfo,
  OpenAIImageAnalysis,
  RefundRecord,
  TruthScanAnalysis,
} from '../../types';

interface AdminClaimDetailResponse {
  claim: ClaimSummary;
  images: ClaimImageWithDetection[];
  reviews: AdminReviewRecord[];
  refund: RefundRecord | null;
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
  const [decision, setDecision] = useState<
    'Accepted' | 'Rejected' | 'Additional Evidence Requested'
  >('Accepted');
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reverifying, setReverifying] = useState(false);
  const [detectraReviewingIds, setDetectraReviewingIds] = useState<Record<number, boolean>>({});
  const [zoomedImage, setZoomedImage] = useState<ClaimImageWithDetection | null>(null);

  const load = (silent = false) => {
    if (!silent) setLoading(true);
    apiGet<AdminClaimDetailResponse>(`/api/admin/claims/${claimId}`)
      .then((res) => setData(res))
      .catch((err) => {
        if (!silent) setError(err instanceof Error ? err.message : 'Failed to load claim details.');
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimId]);

  const hasPendingTruthScan = Boolean(
    data?.claim?.status === 'AI Verification Pending' ||
      data?.images?.some(
        (img) =>
          img.truthscan_analysis?.status === 'pending' ||
          img.truthscan_analysis?.status === 'analyzing'
      )
  );

  useEffect(() => {
    if (!hasPendingTruthScan) return;
    const timer = window.setInterval(() => {
      load(true);
    }, 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimId, hasPendingTruthScan]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoomedImage) {
          setZoomedImage(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [zoomedImage, onClose]);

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
      load(true);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to re-run AI verification.');
    } finally {
      setReverifying(false);
    }
  };

  const handleRunDetectraReview = async (imageId: number) => {
    if (detectraReviewingIds[imageId]) return;
    setDetectraReviewingIds((prev) => ({ ...prev, [imageId]: true }));
    setError('');
    try {
      const res = await apiPost<{
        message?: string;
        openai_analysis?: OpenAIImageAnalysis;
        truthscan_analysis?: TruthScanAnalysis;
        detector_disagreement?: DetectorDisagreementInfo;
      }>(`/api/admin/claims/${claimId}/images/${imageId}/detectra-review`);

      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          images: prev.images.map((img) =>
            img.id === imageId
              ? {
                  ...img,
                  ...(res.openai_analysis ? { openai_analysis: res.openai_analysis } : {}),
                  ...(res.truthscan_analysis ? { truthscan_analysis: res.truthscan_analysis } : {}),
                  ...(res.detector_disagreement
                    ? { detector_disagreement: res.detector_disagreement }
                    : {}),
                  detectra_review_running: false,
                }
              : img
          ),
        };
      });
      load(true);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run Detectra manual review.');
    } finally {
      setDetectraReviewingIds((prev) => {
        const next = { ...prev };
        delete next[imageId];
        return next;
      });
    }
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4 lg:p-6"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          className="bg-white sm:border sm:border-slate-200 rounded-none sm:rounded-2xl w-full max-w-6xl h-[100dvh] sm:h-auto sm:max-h-[92dvh] flex flex-col overflow-hidden shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
        {/* Header */}
        <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="hidden sm:flex w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 items-center justify-center text-blue-600 shrink-0">
              <ScanSearch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <h2 className="font-display font-semibold text-sm sm:text-base text-slate-900 truncate">
                  {data ? `Claim · ${data.claim.claim_code}` : 'Claim Inspection'}
                </h2>
                {data?.claim.is_demo === 1 && <DemoDataTag />}
              </div>
              {data && (
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
                  {data.claim.customer_name} · {formatDateTime(data.claim.created_at)}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {data && data.claim.is_demo !== 1 && (
              <button
                type="button"
                onClick={handleReverify}
                disabled={reverifying}
                className="tl-btn-secondary inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-blue-600 ${reverifying ? 'animate-spin' : ''}`}
                />
                <span className="sm:hidden">{reverifying ? 'Checking...' : 'Re-check'}</span>
                <span className="hidden sm:inline">
                  {reverifying ? 'Analyzing...' : 'Re-run AI Check'}
                </span>
              </button>
            )}
            {data?.claim.is_demo === 1 && (
              <span className="hidden sm:inline-flex">
                <SimulatedTag />
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-5 h-5 sm:w-4 sm:h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-6 overflow-y-auto overscroll-contain flex-1 min-h-0 space-y-5 sm:space-y-6 tl-pb-safe">
          {loading ? (
            <div className="h-56 flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
              <RefreshCw className="w-5 h-5 text-blue-600 animate-spin" />
              <span>Loading claim inspection record...</span>
            </div>
          ) : data ? (
            <>
              {error && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{error}</span>
                </div>
              )}

              {/* Key summary metadata */}
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 tl-surface-inset rounded-2xl p-3.5 sm:p-4 text-xs">
                <div className="min-w-0">
                  <span className="text-slate-500 block mb-1.5">Claim Status</span>
                  <ClaimStatusLabel status={data.claim.status} />
                </div>
                <div className="min-w-0">
                  <span className="text-slate-500 block mb-1.5">Image Verification</span>
                  <AIAssessmentLabel
                    assessment={data.claim.overall_ai_assessment}
                    isSimulated={data.claim.is_demo === 1}
                    pending={data.claim.status === 'AI Verification Pending'}
                  />
                </div>
                <div className="min-w-0">
                  <span className="text-slate-500 block mb-1.5">Requested Refund</span>
                  <span className="font-mono-tabular text-sm font-semibold text-slate-900">
                    {formatCurrency(data.claim.claim_amount)}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-slate-500 block mb-1.5">Refund State</span>
                  {data.refund ? (
                    <div className="space-y-1 min-w-0">
                      <RefundStatusLabel
                        status={data.refund.refund_status}
                        claimStatus={data.claim.status}
                      />
                      {data.refund.notes && data.claim.status === 'Rejected' && (
                        <p className="text-[11px] text-rose-700 leading-snug break-words">
                          {data.refund.notes}
                        </p>
                      )}
                    </div>
                  ) : data.claim.status === 'Rejected' ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md border bg-slate-100 border-slate-200 text-slate-700 font-medium max-w-full">
                      <span className="truncate">Not Issued (Claim Rejected)</span>
                    </span>
                  ) : (
                    <span className="text-slate-500">No refund record</span>
                  )}
                </div>
              </div>

              {/* Product & damage descriptions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs tl-surface-inset rounded-2xl p-3.5 sm:p-5">
                <div className="space-y-1.5 min-w-0">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    Product & Category
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    {data.claim.product_name} ·{' '}
                    <span className="text-blue-600 font-medium">{data.claim.product_category}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">{data.claim.product_description}</p>
                </div>
                <div className="space-y-1.5 min-w-0 border-t border-slate-200 pt-3.5 md:border-t-0 md:pt-0 md:border-l md:pl-5">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    Return Reason & Reported Damage
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    {data.claim.return_reason}
                  </div>
                  <p className="text-slate-600 leading-relaxed">{data.claim.damage_description}</p>
                </div>
              </div>

              {/* Uploaded images & AI detection reports */}
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-semibold text-sm text-slate-900">
                    Evidence Images & Independent Detector Reports ({data.images.length})
                  </h3>
                  {hasPendingTruthScan && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-blue-700 font-medium">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Auto-refreshing live TruthScan status</span>
                    </span>
                  )}
                </div>

                {data.images.map((img) => {
                  const truthscan = (img.truthscan_analysis as TruthScanAnalysis | null) || null;
                  const isDetectraRunning = Boolean(
                    detectraReviewingIds[img.id] || img.detectra_review_running
                  );
                  const isScanningSummary =
                    reverifying ||
                    truthscan?.status === 'pending' ||
                    truthscan?.status === 'analyzing';

                  return (
                    <div
                      key={img.id}
                      className="tl-surface-inset rounded-2xl p-3.5 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5"
                    >
                      <div className="lg:col-span-3 space-y-2.5 min-w-0">
                        <div className="relative group aspect-4/3 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                          <img
                            src={authorizedUrl(`/api/images/${img.id}/file`)}
                            alt={`${img.view_type} view`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                          <button
                            type="button"
                            onClick={() => setZoomedImage(img)}
                            className="absolute bottom-2.5 right-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/95 hover:bg-blue-600 border border-slate-200 hover:border-blue-600 text-slate-700 hover:text-white shadow-sm transition-colors cursor-pointer"
                            aria-label="Inspect full size image"
                          >
                            <Maximize2 className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="capitalize font-medium text-slate-800 shrink-0">
                            {img.view_type} view
                          </span>
                          <span className="font-mono-tabular truncate">
                            {img.original_filename}
                          </span>
                        </div>
                      </div>

                      <div className="lg:col-span-9 space-y-3 text-xs min-w-0">
                        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-200">
                          <div className="flex flex-wrap items-center gap-2">
                            <AIAssessmentLabel
                              assessment={img.combined_assessment}
                              isSimulated={data.claim.is_demo === 1}
                              pending={isScanningSummary}
                            />
                            {img.verified_at && (
                              <span className="font-mono-tabular text-[11px] text-slate-500">
                                Checked {formatDateTime(img.verified_at)}
                              </span>
                            )}
                          </div>

                          {data.claim.is_demo !== 1 && (
                            <button
                              type="button"
                              onClick={() => handleRunDetectraReview(img.id)}
                              disabled={isDetectraRunning}
                              className="tl-btn-secondary w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-xl sm:rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {isDetectraRunning ? (
                                <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin" />
                              ) : (
                                <Cpu className="w-3.5 h-3.5 text-blue-600" />
                              )}
                              <span>
                                {isDetectraRunning ? 'Running Detectra...' : 'Run Detectra Review'}
                              </span>
                            </button>
                          )}
                        </div>

                        {img.detector_disagreement?.disagrees && (
                          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            <span className="font-medium">
                              {img.detector_disagreement.message ||
                                'Detector results differ. Manual review is recommended.'}
                            </span>
                          </div>
                        )}

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
                          <AdminTruthScanCard
                            truthscan={truthscan}
                            isDemo={data.claim.is_demo === 1}
                          />
                          <OpenAIAnalysisPanel
                            analysis={img.openai_analysis}
                            isDemo={data.claim.is_demo === 1}
                            surface="card"
                            pending={isDetectraRunning}
                          />
                        </div>

                        {img.decision_rule_notes && (
                          <p className="text-slate-600 leading-relaxed">
                            <span className="text-slate-900 font-medium">Review Guidance: </span>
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
                className="tl-surface-inset rounded-2xl p-3.5 sm:p-6 space-y-4 border border-slate-200"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display font-semibold text-sm text-slate-900">
                      Authorized Administrator Decision
                    </h3>
                    <p className="text-xs text-slate-500">
                      Detection results provide supporting evidence only. Final approval or rejection requires explicit administrator action.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setDecision('Accepted')}
                    className={`min-h-[46px] py-3 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      decision === 'Accepted'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800 shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Accept Claim</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecision('Additional Evidence Requested')}
                    className={`min-h-[46px] py-3 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      decision === 'Additional Evidence Requested'
                        ? 'border-amber-600 bg-amber-50 text-amber-800 shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <HelpCircle className="w-4 h-4" />
                    <span>Request Evidence</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecision('Rejected')}
                    className={`min-h-[46px] py-3 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      decision === 'Rejected'
                        ? 'border-rose-600 bg-rose-50 text-rose-800 shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Reject Claim</span>
                  </button>
                </div>

                {decision === 'Rejected' && (
                  <div>
                    <label className="block text-xs font-medium text-rose-700 mb-1.5">
                      Mandatory Rejection Reason *
                    </label>
                    <input
                      type="text"
                      required
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Specify verified policy or evidence reason for rejecting this claim..."
                      className="tl-input w-full min-h-[46px] sm:min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm border-rose-300 focus:border-rose-500"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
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
                    className="tl-input w-full px-3.5 py-2.5 rounded-xl text-base sm:text-sm resize-y"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="tl-btn-primary w-full sm:w-auto min-h-[48px] sm:min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Saving Decision...' : `Record Decision: ${decision}`}
                  </button>
                </div>
              </form>

              {/* Past admin reviews */}
              {data.reviews.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="font-display font-semibold text-sm text-slate-900">
                    Audit Decision Log
                  </h3>
                  {data.reviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="tl-surface-inset rounded-xl p-4 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {rev.decision} · by {rev.admin_name}
                        </span>
                        <span className="font-mono-tabular text-slate-500">
                          {formatDateTime(rev.reviewed_at)}
                        </span>
                      </div>
                      {rev.reason && <div className="text-rose-700">Reason: {rev.reason}</div>}
                      {rev.remarks && (
                        <div className="text-slate-600 leading-relaxed">Remarks: {rev.remarks}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )
          )}
        </div>
      </div>

      {/* Responsive lightbox for zoomed image inspection */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-6"
          onClick={() => setZoomedImage(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-4xl h-[100dvh] sm:h-auto sm:max-h-[92dvh] bg-white sm:border border-slate-200 rounded-none sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3.5 sm:px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                <span className="capitalize font-mono-tabular text-xs font-medium text-slate-800 truncate max-w-full">
                  {zoomedImage.view_type} view · {zoomedImage.original_filename}
                </span>
                <AIAssessmentLabel
                  assessment={zoomedImage.combined_assessment}
                  isSimulated={data?.claim.is_demo === 1}
                />
              </div>
              <button
                type="button"
                onClick={() => setZoomedImage(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer shrink-0"
                aria-label="Close zoom preview"
              >
                <X className="w-5 h-5 sm:w-4 sm:h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 bg-slate-100 flex items-center justify-center p-3 sm:p-4 overflow-auto overscroll-contain tl-pb-safe">
              <img
                src={authorizedUrl(`/api/images/${zoomedImage.id}/file`)}
                alt={zoomedImage.original_filename}
                referrerPolicy="no-referrer"
                className="max-h-full sm:max-h-[75dvh] max-w-full w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
    </ModalPortal>
  );
}
