import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Clock,
  ImagePlus,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  ApiRequestError,
  apiGet,
  authorizedUrl,
  uploadFormWithProgress,
} from '../../api/client';
import {
  MAX_IMAGES_PER_CLAIM,
  bufferSelectedFile,
  buildSafeUploadBatches,
  optimizeImageForUpload,
  validateSelectedImageFile,
} from '../../utils/imageUpload';
import {
  AIAssessmentLabel,
  ClaimStatusLabel,
  DemoDataTag,
  OpenAIAnalysisPanel,
  RefundStatusLabel,
  formatCurrency,
  formatDateTime,
} from '../../components/StatusIndicator';
import type {
  AdminReviewRecord,
  ClaimImageWithDetection,
  ClaimSummary,
  PreVerifyImagesResponse,
  RefundRecord,
} from '../../types';

interface ClaimDetailResponse {
  claim: ClaimSummary;
  images: ClaimImageWithDetection[];
  reviews: AdminReviewRecord[];
  refund: RefundRecord | null;
}

const AI_BLOCK_MODAL_TITLE = 'AI-Generated Image Detected';
const AI_BLOCK_MODAL_MESSAGE =
  'Our image verification system detected that this image may be AI-generated. You cannot submit this product return claim using this image. Please upload an original photograph of the actual product.';

export function CustomerClaimDetailModal({
  claimId,
  onClose,
  onUpdated,
}: {
  claimId: number;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [data, setData] = useState<ClaimDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [extraFiles, setExtraFiles] = useState<File[]>([]);
  const [verifyingExtra, setVerifyingExtra] = useState(false);
  const [extraBlocked, setExtraBlocked] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [aiBlockPopup, setAiBlockPopup] = useState<{
    open: boolean;
    title: string;
    message: string;
    flagged: string[];
  }>({
    open: false,
    title: AI_BLOCK_MODAL_TITLE,
    message: AI_BLOCK_MODAL_MESSAGE,
    flagged: [],
  });

  const prevStatusRef = useRef<string | null>(null);

  const load = (silent = false) => {
    if (!silent) setLoading(true);
    apiGet<ClaimDetailResponse>(`/api/customer/claims/${claimId}`)
      .then((res) => {
        const prevStatus = prevStatusRef.current;
        const nextStatus = res?.claim?.status ?? null;
        prevStatusRef.current = nextStatus;
        setData(res);
        if (
          prevStatus === 'AI Verification Pending' &&
          nextStatus &&
          nextStatus !== 'AI Verification Pending'
        ) {
          onUpdated();
        }
      })
      .catch((err) => {
        if (!silent) setError(err instanceof Error ? err.message : 'Failed to load claim.');
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    prevStatusRef.current = null;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimId]);

  useEffect(() => {
    if (data?.claim?.status !== 'AI Verification Pending') return;
    const timer = window.setInterval(() => {
      load(true);
    }, 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimId, data?.claim?.status]);

  const handleAdditionalFilesSelected = async (fileList: FileList | null) => {
    setError('');
    setExtraBlocked(false);
    const selected = Array.from(fileList || []);
    if (selected.length === 0) {
      setExtraFiles([]);
      return;
    }
    if (selected.length > MAX_IMAGES_PER_CLAIM) {
      setError(`You can upload up to ${MAX_IMAGES_PER_CLAIM} images per submission.`);
      setExtraFiles([]);
      return;
    }

    const buffered: File[] = [];
    for (const file of selected) {
      const validationErr = validateSelectedImageFile(file);
      if (validationErr) {
        setError(validationErr);
        setExtraFiles([]);
        return;
      }
      try {
        buffered.push(await bufferSelectedFile(file));
      } catch {
        setError(`Could not read "${file.name}". Please select the file again.`);
        setExtraFiles([]);
        return;
      }
    }
    setExtraFiles(buffered);

    // Pre-verify additional evidence photos via Detectra v3
    setVerifyingExtra(true);
    try {
      const prepared: Array<{ file: File }> = [];
      for (const f of buffered) {
        prepared.push({ file: await optimizeImageForUpload(f) });
      }
      const batches = buildSafeUploadBatches(prepared);
      const flaggedNames: string[] = [];

      for (const batch of batches) {
        const fd = new FormData();
        batch.forEach((item) => fd.append('images', item.file, item.file.name));
        fd.append('view_types', JSON.stringify(batch.map(() => 'damaged')));
        const res = await uploadFormWithProgress<PreVerifyImagesResponse>(
          '/api/customer/claims/verify-images',
          fd,
          () => {}
        );
        for (const r of res.results || []) {
          if (r.blocked) flaggedNames.push(r.filename);
        }
      }

      if (flaggedNames.length > 0) {
        setExtraBlocked(true);
        setAiBlockPopup({
          open: true,
          title: AI_BLOCK_MODAL_TITLE,
          message: AI_BLOCK_MODAL_MESSAGE,
          flagged: flaggedNames,
        });
      }
    } catch {
      // Server-side POST /evidence still enforces blocking
    } finally {
      setVerifyingExtra(false);
    }
  };

  const handleAdditionalEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading || verifyingExtra || extraBlocked || extraFiles.length === 0) return;
    setUploading(true);
    setUploadProgress(5);
    setError('');
    const makeIdempotencyKey = () =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const prepared: Array<{ file: File }> = [];
      for (const f of extraFiles) {
        prepared.push({ file: await optimizeImageForUpload(f) });
      }
      const batches = buildSafeUploadBatches(prepared);
      const totalBatches = batches.length;

      for (let bIdx = 0; bIdx < totalBatches; bIdx++) {
        const fd = new FormData();
        const views: string[] = [];
        for (const item of batches[bIdx]) {
          fd.append('images', item.file, item.file.name);
          views.push('damaged');
        }
        fd.append('view_types', JSON.stringify(views));
        await uploadFormWithProgress(
          `/api/customer/claims/${claimId}/evidence`,
          fd,
          (pct) => setUploadProgress(Math.round((bIdx * 100 + pct) / totalBatches)),
          { idempotencyKey: makeIdempotencyKey() }
        );
      }

      setExtraFiles([]);
      load();
      onUpdated();
    } catch (err) {
      if (
        err instanceof ApiRequestError &&
        (err.status === 422 || err.code === 'AI_GENERATED_IMAGE_DETECTED')
      ) {
        setExtraBlocked(true);
        const flagged = Array.isArray(err.flaggedImages)
          ? (err.flaggedImages as Array<{ original_filename?: string }>).map(
              (f) => f.original_filename || 'Uploaded image'
            )
          : [];
        setAiBlockPopup({
          open: true,
          title: err.title || AI_BLOCK_MODAL_TITLE,
          message: err.message || AI_BLOCK_MODAL_MESSAGE,
          flagged,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Failed to upload additional evidence.');
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
              <ScanSearch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display font-semibold text-base text-slate-900 truncate">
                  {data ? `Claim ${data.claim.claim_code} — Verification Report` : 'Claim Details'}
                </h2>
                {data?.claim.is_demo === 1 && <DemoDataTag />}
              </div>
              {data && (
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {data.claim.product_name} · Submitted {formatDateTime(data.claim.created_at)}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-6">
          {loading ? (
            <div className="h-52 flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
              <RefreshCw className="w-5 h-5 text-blue-600 animate-spin" />
              <span>Loading verification report...</span>
            </div>
          ) : error && !data ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800">
              {error}
            </div>
          ) : data ? (
            <>
              {error && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{error}</span>
                </div>
              )}

              {/* Summary strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tl-surface-inset rounded-2xl p-4 text-xs">
                <div>
                  <span className="text-slate-500 block mb-1.5">Claim Status</span>
                  <ClaimStatusLabel status={data.claim.status} />
                </div>
                <div>
                  <span className="text-slate-500 block mb-1.5">Overall AI Assessment</span>
                  <AIAssessmentLabel
                    assessment={data.claim.overall_ai_assessment}
                    isSimulated={data.claim.is_demo === 1}
                    pending={data.claim.status === 'AI Verification Pending'}
                  />
                </div>
                <div>
                  <span className="text-slate-500 block mb-1.5">Requested Amount</span>
                  <span className="font-mono-tabular text-sm font-semibold text-slate-900">
                    {formatCurrency(data.claim.claim_amount)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block mb-1.5">Payment / Refund Status</span>
                  {data.refund ? (
                    <RefundStatusLabel
                      status={data.refund.refund_status}
                      claimStatus={data.claim.status}
                    />
                  ) : data.claim.status === 'Rejected' ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200 bg-slate-100 text-slate-700 font-medium">
                      Not Issued (Claim Rejected)
                    </span>
                  ) : (
                    <span className="text-slate-500">Not initiated</span>
                  )}
                </div>
              </div>

              {/* Additional evidence prompt if requested */}
              {data.claim.status === 'Additional Evidence Requested' && (
                <form
                  onSubmit={handleAdditionalEvidence}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    if (e.dataTransfer?.files?.length) {
                      void handleAdditionalFilesSelected(e.dataTransfer.files);
                    }
                  }}
                  className={`rounded-2xl border p-4 sm:p-5 space-y-3.5 transition-colors ${
                    dragActive
                      ? 'bg-blue-50 border-blue-400'
                      : 'bg-amber-50/70 border-amber-200'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Administrator Requested Additional Evidence</span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {data.reviews[0]?.remarks ||
                      'Please upload clearer original photographs of the product damage.'}
                  </p>
                  {extraBlocked && (
                    <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>Selected photo was flagged as AI-generated. Please choose an original photograph.</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="tl-btn-secondary inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer">
                      <ImagePlus className="w-4 h-4 text-blue-600" />
                      <span>
                        {extraFiles.length > 0
                          ? `${extraFiles.length} file(s) selected`
                          : 'Choose or Drop Additional Photos'}
                      </span>
                      <input
                        type="file"
                        multiple
                        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleAdditionalFilesSelected(e.target.files)}
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={extraFiles.length === 0 || uploading || verifyingExtra || extraBlocked}
                      className="tl-btn-primary inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium disabled:opacity-50 cursor-pointer"
                    >
                      {uploading || verifyingExtra ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <UploadCloud className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {verifyingExtra
                          ? 'Screening...'
                          : uploading
                          ? `Uploading ${uploadProgress}%`
                          : 'Submit Evidence'}
                      </span>
                    </button>
                  </div>
                </form>
              )}

              {/* Per-image AI verification report */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-semibold text-sm text-slate-900">
                    Uploaded Images & Detection Report ({data.images.length})
                  </h3>
                  {data.claim.status === 'AI Verification Pending' && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-blue-700 font-medium">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Auto-refreshing live status</span>
                    </span>
                  )}
                </div>

                {data.images.map((img) => {
                  const isScanning =
                    data.claim.status === 'AI Verification Pending' && !img.openai_analysis;
                  return (
                    <div
                      key={img.id}
                      className="tl-surface-inset rounded-2xl p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-5"
                    >
                      <div className="md:col-span-4 space-y-2.5">
                        <div className="relative aspect-4/3 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                          <img
                            src={authorizedUrl(`/api/images/${img.id}/file`)}
                            alt={`${img.view_type} view`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span className="capitalize font-medium text-slate-800">{img.view_type} view</span>
                          <span className="font-mono-tabular">{(img.file_size / 1024).toFixed(0)} KB</span>
                        </div>
                      </div>

                      <div className="md:col-span-8 space-y-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
                          <AIAssessmentLabel
                            assessment={img.combined_assessment}
                            isSimulated={data.claim.is_demo === 1}
                            pending={isScanning}
                          />
                          <span className="text-slate-500 font-mono-tabular inline-flex items-center gap-1.5">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>
                              {data.claim.status === 'AI Verification Pending' && !img.verified_at
                                ? 'Analyzing...'
                                : `Verified: ${formatDateTime(img.verified_at)}`}
                            </span>
                          </span>
                        </div>

                        <OpenAIAnalysisPanel
                          analysis={img.openai_analysis}
                          isDemo={data.claim.is_demo === 1}
                          surface="card"
                          pending={data.claim.status === 'AI Verification Pending'}
                        />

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

              {/* Admin review history */}
              <div className="space-y-3">
                <h3 className="font-display font-semibold text-sm text-slate-900">
                  Administrator Review History
                </h3>
                {data.reviews.length === 0 ? (
                  <div className="tl-surface-inset rounded-xl p-4 text-xs text-slate-600 flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>
                      Awaiting authorized administrator review. Detection outputs serve only as supporting evidence.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {data.reviews.map((rev) => (
                      <div
                        key={rev.id}
                        className="tl-surface-inset rounded-xl p-4 text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            Decision: {rev.decision} · Reviewed by {rev.admin_name}
                          </span>
                          <span className="font-mono-tabular text-slate-500">
                            {formatDateTime(rev.reviewed_at)}
                          </span>
                        </div>
                        {rev.reason && (
                          <div className="text-rose-700 font-medium">Reason: {rev.reason}</div>
                        )}
                        {rev.remarks && (
                          <div className="text-slate-700 leading-relaxed">Remarks: {rev.remarks}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* AI-Generated Image Detection Blocking Popup */}
      {aiBlockPopup.open && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[60] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-rose-200 rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <h3 className="font-display font-bold text-base text-slate-900">
                  {aiBlockPopup.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAiBlockPopup((p) => ({ ...p, open: false }))}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close warning"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">{aiBlockPopup.message}</p>
            {aiBlockPopup.flagged.length > 0 && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-1">
                <div className="font-semibold">Flagged image(s):</div>
                <ul className="list-disc list-inside space-y-0.5">
                  {aiBlockPopup.flagged.map((item, idx) => (
                    <li key={idx} className="break-all">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setAiBlockPopup((p) => ({ ...p, open: false }))}
                className="tl-btn-primary min-h-[44px] px-5 py-2 rounded-xl text-sm font-semibold cursor-pointer w-full sm:w-auto"
              >
                Upload Original Photograph
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
