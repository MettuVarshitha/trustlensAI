import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileImage,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { ApiRequestError, apiDelete, uploadFormWithProgress } from '../../api/client';
import {
  bufferSelectedFile,
  buildSafeUploadBatches,
  optimizeImageForUpload,
  validateSelectedImageFile,
} from '../../utils/imageUpload';
import type { ClaimSummary, PreVerifyImageResult, PreVerifyImagesResponse } from '../../types';

type ViewKey = 'front' | 'back' | 'side' | 'damaged';

type SlotVerifyState = 'idle' | 'verifying' | 'verified' | 'error';

interface ImageSlot {
  view: ViewKey;
  label: string;
  hint: string;
  file: File | null;
  previewUrl: string | null;
  verifyState: SlotVerifyState;
  verification: PreVerifyImageResult | null;
  verifyError?: string;
}

const INITIAL_SLOTS: ImageSlot[] = [
  {
    view: 'front',
    label: 'Front View',
    hint: 'Primary product face in clear lighting',
    file: null,
    previewUrl: null,
    verifyState: 'idle',
    verification: null,
  },
  {
    view: 'back',
    label: 'Back View',
    hint: 'Rear panel, serial label, or packaging',
    file: null,
    previewUrl: null,
    verifyState: 'idle',
    verification: null,
  },
  {
    view: 'side',
    label: 'Side View',
    hint: 'Profile angle showing structural condition',
    file: null,
    previewUrl: null,
    verifyState: 'idle',
    verification: null,
  },
  {
    view: 'damaged',
    label: 'Damaged Area',
    hint: 'Close-up of the defect or damage claimed',
    file: null,
    previewUrl: null,
    verifyState: 'idle',
    verification: null,
  },
];

const CATEGORIES = [
  'Electronics & Audio',
  'Apparel & Footwear',
  'Home Appliances',
  'Watches & Accessories',
  'Computer Peripherals',
  'Beauty & Personal Care',
  'Other Merchandise',
];

const RETURN_REASONS = [
  'Arrived Physically Damaged',
  'Defective / Not Functioning',
  'Incorrect Item Delivered',
  'Missing Components or Accessories',
  'Cosmetic Defect / Scratches',
];

const AI_BLOCK_MODAL_TITLE = 'AI-Generated Image Detected';
const AI_BLOCK_MODAL_MESSAGE =
  'Our image verification system detected that this image may be AI-generated. You cannot submit this product return claim using this image. Please upload an original photograph of the actual product.';

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function SubmitClaimView({
  onClaimCreated,
}: {
  onClaimCreated: (claimId: number) => void;
}) {
  const [step, setStep] = useState(1);
  const [productName, setProductName] = useState('');
  const [productCategory, setProductCategory] = useState(CATEGORIES[0]);
  const [claimAmount, setClaimAmount] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [productDescription, setProductDescription] = useState('');
  const [returnReason, setReturnReason] = useState(RETURN_REASONS[0]);
  const [damageDescription, setDamageDescription] = useState('');
  const [slots, setSlots] = useState<ImageSlot[]>(INITIAL_SLOTS);
  const [dragOverView, setDragOverView] = useState<ViewKey | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [aiBlockPopup, setAiBlockPopup] = useState<{
    open: boolean;
    title: string;
    message: string;
    flaggedLabels: string[];
  }>({
    open: false,
    title: AI_BLOCK_MODAL_TITLE,
    message: AI_BLOCK_MODAL_MESSAGE,
    flaggedLabels: [],
  });

  const slotTokenRef = useRef<Record<ViewKey, number>>({
    front: 0,
    back: 0,
    side: 0,
    damaged: 0,
  });

  useEffect(() => {
    return () => {
      slots.forEach((s) => {
        if (s.previewUrl) URL.revokeObjectURL(s.previewUrl);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedSlots = slots.filter((s) => s.file !== null);
  const selectedImagesCount = selectedSlots.length;
  const anyVerifying = selectedSlots.some((s) => s.verifyState === 'verifying');
  const blockedSlots = selectedSlots.filter((s) => s.verification?.blocked);
  const hasBlockedImage = blockedSlots.length > 0;
  const hasManualReviewNotice = selectedSlots.some(
    (s) => s.verification?.manual_review_notice || s.verification?.unavailable
  );

  const openAiBlockModal = (
    flaggedLabels: string[],
    customTitle?: string,
    customMessage?: string
  ) => {
    setAiBlockPopup({
      open: true,
      title: customTitle || AI_BLOCK_MODAL_TITLE,
      message: customMessage || AI_BLOCK_MODAL_MESSAGE,
      flaggedLabels,
    });
  };

  const verifySingleSlot = async (view: ViewKey, file: File, token: number, slotLabel: string) => {
    try {
      const optimized = await optimizeImageForUpload(file);
      const fd = new FormData();
      fd.append('images', optimized, optimized.name);
      fd.append('view_types', JSON.stringify([view]));

      const res = await uploadFormWithProgress<PreVerifyImagesResponse>(
        '/api/customer/claims/verify-images',
        fd,
        () => {}
      );

      if (slotTokenRef.current[view] !== token) return;

      const result = res.results?.[0] || null;
      setSlots((prev) =>
        prev.map((slot) =>
          slot.view === view
            ? {
                ...slot,
                verifyState: 'verified',
                verification: result,
                verifyError: undefined,
              }
            : slot
        )
      );

      if (result?.blocked || res.blocked) {
        openAiBlockModal([`${slotLabel} (${file.name})`], res.blockTitle, res.blockMessage);
      }
    } catch (err) {
      if (slotTokenRef.current[view] !== token) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Pre-check unavailable; image will be checked on submission.';
      setSlots((prev) =>
        prev.map((slot) =>
          slot.view === view
            ? {
                ...slot,
                verifyState: 'error',
                verification: null,
                verifyError: msg,
              }
            : slot
        )
      );
    }
  };

  const handleFileChange = async (view: ViewKey, fileList: FileList | null) => {
    setError('');
    if (!fileList || fileList.length === 0) return;
    const rawFile = fileList[0];

    const validationError = validateSelectedImageFile(rawFile);
    if (validationError) {
      setError(validationError);
      return;
    }

    const slotMeta = slots.find((s) => s.view === view);
    const nextToken = (slotTokenRef.current[view] || 0) + 1;
    slotTokenRef.current[view] = nextToken;

    try {
      const safeFile = await bufferSelectedFile(rawFile);
      const previewUrl = URL.createObjectURL(safeFile);
      setSlots((prev) =>
        prev.map((slot) => {
          if (slot.view !== view) return slot;
          if (slot.previewUrl) URL.revokeObjectURL(slot.previewUrl);
          return {
            ...slot,
            file: safeFile,
            previewUrl,
            verifyState: 'verifying',
            verification: null,
            verifyError: undefined,
          };
        })
      );

      void verifySingleSlot(view, safeFile, nextToken, slotMeta?.label || view);
    } catch {
      setError(
        `Could not read "${rawFile.name}". Please ensure the file is accessible on your device and try selecting it again.`
      );
    }
  };

  const handleDragOver = (e: React.DragEvent, view: ViewKey) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragOverView !== view) {
      setDragOverView(view);
    }
  };

  const handleDragLeave = (e: React.DragEvent, view: ViewKey) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragOverView === view) {
      setDragOverView(null);
    }
  };

  const handleDrop = (e: React.DragEvent, view: ViewKey) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverView(null);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void handleFileChange(view, e.dataTransfer.files);
    }
  };

  const removeSlotFile = (view: ViewKey) => {
    slotTokenRef.current[view] = (slotTokenRef.current[view] || 0) + 1;
    setSlots((prev) =>
      prev.map((slot) => {
        if (slot.view !== view) return slot;
        if (slot.previewUrl) URL.revokeObjectURL(slot.previewUrl);
        return {
          ...slot,
          file: null,
          previewUrl: null,
          verifyState: 'idle',
          verification: null,
          verifyError: undefined,
        };
      })
    );
  };

  const validateStep = (targetStep: number): boolean => {
    setError('');
    if (step === 1 && targetStep > 1) {
      if (productName.trim().length < 2) {
        setError('Please enter a valid product name.');
        return false;
      }
      const amt = Number(claimAmount);
      if (claimAmount === '' || Number.isNaN(amt) || amt <= 0) {
        setError('Please enter a valid positive refund claim amount.');
        return false;
      }
      if (productDescription.trim().length < 10) {
        setError('Please provide a brief product description (at least 10 characters).');
        return false;
      }
    }
    if (step === 2 && targetStep > 2) {
      if (damageDescription.trim().length < 10) {
        setError(
          'Please describe the observed damage or defect in detail (at least 10 characters).'
        );
        return false;
      }
    }
    if (step === 3 && targetStep > 3) {
      if (selectedImagesCount === 0) {
        setError('Please upload at least one product evidence image before continuing.');
        return false;
      }
      if (anyVerifying) {
        setError('Please wait a moment while uploaded images finish authenticity screening.');
        return false;
      }
      if (hasBlockedImage) {
        openAiBlockModal(
          blockedSlots.map((s) => `${s.label}${s.file ? ` (${s.file.name})` : ''}`)
        );
        return false;
      }
    }
    return true;
  };

  const goNext = () => {
    const next = step + 1;
    if (validateStep(next)) {
      setStep(next);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (selectedImagesCount === 0) {
      setError('At least one evidence image is required.');
      return;
    }
    if (anyVerifying) {
      setError('Please wait for image verification to finish before submitting.');
      return;
    }
    if (hasBlockedImage) {
      openAiBlockModal(
        blockedSlots.map((s) => `${s.label}${s.file ? ` (${s.file.name})` : ''}`)
      );
      return;
    }

    setError('');
    setSubmitting(true);
    setProgress(5);

    const makeIdempotencyKey = () =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    let createdClaimId: number | null = null;

    try {
      const prepared: Array<{ file: File; view: ViewKey }> = [];
      for (const slot of slots) {
        if (slot.file) {
          const optimized = await optimizeImageForUpload(slot.file);
          prepared.push({ file: optimized, view: slot.view });
        }
      }

      if (prepared.length === 0) {
        throw new Error('At least one valid evidence image is required.');
      }

      const batches = buildSafeUploadBatches(prepared);
      const firstBatch = batches[0];

      const formData = new FormData();
      formData.append('product_name', productName.trim());
      formData.append('product_category', productCategory);
      formData.append('claim_amount', claimAmount);
      formData.append('purchase_date', purchaseDate);
      formData.append('product_description', productDescription.trim());
      formData.append('return_reason', returnReason);
      formData.append('damage_description', damageDescription.trim());
      for (const item of firstBatch) {
        formData.append('images', item.file, item.file.name);
      }
      formData.append('view_types', JSON.stringify(firstBatch.map((b) => b.view)));

      const totalBatches = batches.length;
      const res = await uploadFormWithProgress<{
        claim: ClaimSummary;
        uploadedImages?: Array<{ id: number }>;
        aiPending?: boolean;
      }>(
        '/api/customer/claims',
        formData,
        (pct) => setProgress(Math.max(5, Math.round(pct / totalBatches))),
        { idempotencyKey: makeIdempotencyKey() }
      );

      if (!res?.claim?.id) {
        throw new Error('Server did not return a valid claim confirmation. Please try again.');
      }
      if (Array.isArray(res.uploadedImages) && res.uploadedImages.length < firstBatch.length) {
        throw new Error('Not all evidence images were saved by the server. Please try again.');
      }

      createdClaimId = res.claim.id;

      for (let bIdx = 1; bIdx < batches.length; bIdx++) {
        const extraFd = new FormData();
        for (const item of batches[bIdx]) {
          extraFd.append('images', item.file, item.file.name);
        }
        extraFd.append('view_types', JSON.stringify(batches[bIdx].map((b) => b.view)));
        const extraRes = await uploadFormWithProgress<{
          uploadedCount?: number;
          uploadedImages?: Array<{ id: number }>;
          aiPending?: boolean;
        }>(
          `/api/customer/claims/${createdClaimId}/evidence?initial=1`,
          extraFd,
          (pct) => setProgress(Math.round((bIdx * 100 + pct) / totalBatches)),
          { idempotencyKey: makeIdempotencyKey() }
        );
        if (
          typeof extraRes?.uploadedCount === 'number' &&
          extraRes.uploadedCount < batches[bIdx].length
        ) {
          throw new Error('One or more evidence images failed to save on the server.');
        }
      }

      for (const slot of slots) {
        if (slot.previewUrl) URL.revokeObjectURL(slot.previewUrl);
      }

      setProgress(100);
      onClaimCreated(res.claim.id);
    } catch (err) {
      if (createdClaimId !== null) {
        try {
          await apiDelete(`/api/customer/claims/${createdClaimId}/abort`);
        } catch {
          // Best-effort rollback if follow-up batch failed
        }
      }

      if (
        err instanceof ApiRequestError &&
        (err.status === 422 || err.code === 'AI_GENERATED_IMAGE_DETECTED')
      ) {
        const flagged = Array.isArray(err.flaggedImages)
          ? (err.flaggedImages as Array<{ view_type?: string; original_filename?: string }>).map(
              (f) => `${f.view_type || 'Image'}${f.original_filename ? ` (${f.original_filename})` : ''}`
            )
          : [];
        openAiBlockModal(flagged, err.title, err.message);
        setStep(3);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to submit return claim.');
      }
      setSubmitting(false);
    }
  };

  const steps = [
    { num: 1, title: 'Product Details', subtitle: 'Item & amount' },
    { num: 2, title: 'Return & Damage', subtitle: 'Defect context' },
    { num: 3, title: 'Evidence Upload', subtitle: 'Authenticity check' },
    { num: 4, title: 'Review & Submit', subtitle: 'Final confirmation' },
  ];

  const renderSlotBadge = (slot: ImageSlot) => {
    if (!slot.file) return null;
    if (slot.verifyState === 'verifying') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
          <RefreshCw className="w-2.5 h-2.5 animate-spin" />
          Screening...
        </span>
      );
    }
    if (slot.verification?.blocked) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
          <ShieldAlert className="w-2.5 h-2.5" />
          AI-Generated (Blocked)
        </span>
      );
    }
    if (slot.verification?.combined_assessment === 'Likely Genuine') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
          <Check className="w-2.5 h-2.5" />
          Genuine ({slot.verification.engine_name})
        </span>
      );
    }
    if (slot.verification?.manual_review_notice) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
          <AlertTriangle className="w-2.5 h-2.5" />
          Manual Review
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
        <Cpu className="w-2.5 h-2.5" />
        Ready
      </span>
    );
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Step progress header */}
      <div className="tl-card rounded-2xl p-4 sm:p-5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {steps.map((s) => {
            const completed = step > s.num;
            const current = step === s.num;
            return (
              <div
                key={s.num}
                className={`flex items-center gap-3 p-3 rounded-xl border transition-colors ${
                  current
                    ? 'border-blue-300 bg-blue-50 text-blue-950'
                    : completed
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg text-xs font-mono-tabular font-semibold flex items-center justify-center shrink-0 ${
                    current
                      ? 'bg-blue-600 text-white'
                      : completed
                      ? 'bg-emerald-100 border border-emerald-200 text-emerald-700'
                      : 'bg-white border border-slate-200 text-slate-500'
                  }`}
                >
                  {completed ? <Check className="w-3.5 h-3.5" /> : s.num}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{s.title}</div>
                  <div className="text-[11px] text-slate-500 truncate hidden sm:block">
                    {s.subtitle}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-rose-50 border border-rose-200 p-4 flex items-start gap-3 text-sm text-rose-800"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {hasBlockedImage && (
        <div
          role="alert"
          className="rounded-xl bg-rose-50 border border-rose-200 p-4 flex items-start gap-3 text-xs sm:text-sm text-rose-900"
        >
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
          <div className="space-y-1">
            <div className="font-semibold">{AI_BLOCK_MODAL_TITLE}</div>
            <p className="text-xs text-rose-800 leading-relaxed">{AI_BLOCK_MODAL_MESSAGE}</p>
            <p className="text-xs font-medium text-rose-700">
              Flagged upload{blockedSlots.length > 1 ? 's' : ''}:{' '}
              {blockedSlots.map((s) => s.label).join(', ')}. Replace or remove the flagged image to continue.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="tl-card rounded-2xl p-5 sm:p-7 space-y-6">
        {step === 1 && (
          <div className="space-y-5">
            <div className="pb-4 border-b border-slate-200">
              <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-blue-600 font-semibold">
                Step 01 of 04
              </div>
              <h2 className="font-display font-semibold text-lg text-slate-900 mt-1">
                Product Information
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Provide item specifications for the return claim. No third-party marketplace integration is required.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Product Name *
                </label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="e.g., Sony WH-1000XM5 Wireless Headphones"
                  className="tl-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Product Category *
                </label>
                <select
                  value={productCategory}
                  onChange={(e) => setProductCategory(e.target.value)}
                  className="tl-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Requested Refund Amount ($) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={claimAmount}
                  onChange={(e) => setClaimAmount(e.target.value)}
                  placeholder="249.99"
                  className="tl-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Purchase Date (Optional)
                </label>
                <input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="tl-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-mono-tabular"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Product Description *
              </label>
              <textarea
                rows={3}
                value={productDescription}
                onChange={(e) => setProductDescription(e.target.value)}
                placeholder="Describe model variant, color, packaging condition, and serial markings..."
                className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm resize-y"
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="pb-4 border-b border-slate-200">
              <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-blue-600 font-semibold">
                Step 02 of 04
              </div>
              <h2 className="font-display font-semibold text-lg text-slate-900 mt-1">
                Return Reason & Damage Assessment
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Explain why the item is being returned so administrators can correlate text claims with uploaded imagery.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Reason for Return *
              </label>
              <select
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="tl-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm"
              >
                {RETURN_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Description of Damage / Defect *
              </label>
              <textarea
                rows={4}
                value={damageDescription}
                onChange={(e) => setDamageDescription(e.target.value)}
                placeholder="Specify the exact location, severity, and when the issue was first discovered..."
                className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm resize-y"
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div className="pb-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-blue-600 font-semibold">
                  Step 03 of 04 · Product Image Upload
                </div>
                <h2 className="font-display font-semibold text-lg text-slate-900 mt-1">
                  Product Evidence Images
                </h2>
                <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
                  Upload original photographs of the actual product from multiple angles (JPG, PNG, WEBP up to 10 MB each). Images are automatically screened by Detectra v3 before claim submission.
                </p>
              </div>
              <div className="tl-surface-inset rounded-xl px-3.5 py-2 text-xs flex items-center gap-2 shrink-0">
                <ScanSearch className="w-4 h-4 text-blue-600" />
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {selectedImagesCount} / 4
                </span>
                <span className="text-slate-500">angles ready</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {slots.map((slot) => {
                const isDragging = dragOverView === slot.view;
                const isBlocked = Boolean(slot.verification?.blocked);
                return (
                  <div
                    key={slot.view}
                    onDragOver={(e) => handleDragOver(e, slot.view)}
                    onDragLeave={(e) => handleDragLeave(e, slot.view)}
                    onDrop={(e) => handleDrop(e, slot.view)}
                    className={`rounded-2xl border p-4 flex flex-col gap-3 transition-colors ${
                      isDragging
                        ? 'border-blue-500 bg-blue-50/70'
                        : isBlocked
                        ? 'border-rose-300 bg-rose-50/40'
                        : slot.file
                        ? 'border-slate-300 bg-white'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{slot.label}</span>
                          {renderSlotBadge(slot)}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">{slot.hint}</div>
                      </div>
                      {slot.file && (
                        <button
                          type="button"
                          onClick={() => removeSlotFile(slot.view)}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors cursor-pointer shrink-0"
                          aria-label={`Remove ${slot.label}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {slot.previewUrl ? (
                      <div className="space-y-2.5">
                        <div className="relative aspect-4/3 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                          <img
                            src={slot.previewUrl}
                            alt={`${slot.label} preview`}
                            className="w-full h-full object-cover"
                          />
                          {slot.verifyState === 'verifying' && (
                            <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center">
                              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-medium shadow-sm">
                                <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
                                Checking authenticity...
                              </span>
                            </div>
                          )}
                          {isDragging && (
                            <div className="absolute inset-0 bg-blue-900/70 flex items-center justify-center text-xs font-medium text-white">
                              Drop image to replace {slot.label}
                            </div>
                          )}
                        </div>

                        {isBlocked && (
                          <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] text-rose-800 leading-relaxed">
                            Flagged as potentially AI-generated. Remove or replace this file with an original photograph.
                          </div>
                        )}

                        {slot.verification && !isBlocked && slot.verification.manual_review_notice && (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800 leading-relaxed">
                            {slot.verification.unavailable
                              ? 'Automated screening unavailable — image will be routed for manual review.'
                              : 'Uncertain result — image is allowed and will receive manual administrator review.'}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FileImage className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="text-slate-700 truncate">{slot.file?.name}</span>
                            {slot.file && (
                              <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                                ({formatFileSize(slot.file.size)})
                              </span>
                            )}
                          </div>
                          <label className="text-blue-600 hover:text-blue-700 font-medium cursor-pointer whitespace-nowrap py-1 px-2 rounded-md hover:bg-blue-50">
                            Replace
                            <input
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={(e) => handleFileChange(slot.view, e.target.files)}
                            />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <label
                        className={`relative aspect-4/3 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-2.5 p-5 text-center cursor-pointer transition-colors overflow-hidden ${
                          isDragging
                            ? 'border-blue-500 bg-blue-50'
                            : 'border-slate-300 hover:border-blue-400 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
                          <UploadCloud className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5">
                          <span className="block text-xs font-semibold text-slate-900">
                            {isDragging ? `Drop ${slot.label} here` : `Drag & drop or browse ${slot.label}`}
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            JPG, PNG, WEBP · up to 10 MB
                          </span>
                        </div>
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => handleFileChange(slot.view, e.target.files)}
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            <div className="pb-4 border-b border-slate-200">
              <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-blue-600 font-semibold">
                Step 04 of 04
              </div>
              <h2 className="font-display font-semibold text-lg text-slate-900 mt-1">
                Review & Submit Claim
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Confirm your claim details before uploading photos and finalizing submission.
              </p>
            </div>

            {hasManualReviewNotice && !hasBlockedImage && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  One or more photos require manual administrator verification. You may still submit your claim safely.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs tl-surface-inset rounded-2xl p-5">
              <div>
                <span className="text-slate-500 block mb-0.5">Product</span>
                <span className="text-slate-900 font-semibold text-sm">{productName}</span>
              </div>
              <div>
                <span className="text-slate-500 block mb-0.5">Category & Amount</span>
                <span className="text-slate-900 font-medium text-sm">
                  {productCategory} ·{' '}
                  <span className="font-mono-tabular text-blue-700 font-semibold">
                    ${Number(claimAmount).toFixed(2)}
                  </span>
                </span>
              </div>
              <div>
                <span className="text-slate-500 block mb-0.5">Return Reason</span>
                <span className="text-slate-900 font-medium">{returnReason}</span>
              </div>
              <div>
                <span className="text-slate-500 block mb-0.5">Purchase Date</span>
                <span className="text-slate-900 font-mono-tabular">
                  {purchaseDate || 'Not provided'}
                </span>
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-slate-200">
                <span className="text-slate-500 block mb-1">Damage Description</span>
                <p className="text-slate-700 leading-relaxed">{damageDescription}</p>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-semibold text-slate-800">
                  Selected Evidence Images ({selectedImagesCount})
                </span>
                <span className="text-[11px] text-slate-500 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                  <span>Screened by Detectra v3</span>
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {slots
                  .filter((s) => s.previewUrl)
                  .map((slot) => (
                    <div
                      key={slot.view}
                      className={`rounded-xl overflow-hidden border bg-white ${
                        slot.verification?.blocked ? 'border-rose-300' : 'border-slate-200'
                      }`}
                    >
                      <div className="relative aspect-square overflow-hidden bg-slate-100">
                        <img
                          src={slot.previewUrl!}
                          alt={slot.label}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="px-2.5 py-2 space-y-1 text-[11px]">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-medium text-slate-900 truncate">{slot.label}</span>
                          {slot.file && (
                            <span className="font-mono-tabular text-slate-500 shrink-0">
                              {formatFileSize(slot.file.size)}
                            </span>
                          )}
                        </div>
                        {renderSlotBadge(slot)}
                      </div>
                    </div>
                  ))}
              </div>
            </div>

            {submitting && (
              <div className="rounded-2xl bg-blue-50 border border-blue-200 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs gap-3">
                  <span className="text-blue-800 font-medium flex items-center gap-2">
                    <RefreshCw className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                    <span>
                      {progress < 100
                        ? 'Uploading evidence images securely...'
                        : 'Finalizing claim & verification records...'}
                    </span>
                  </span>
                  <span className="font-mono-tabular font-semibold text-blue-800">{progress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-white overflow-hidden border border-blue-200">
                  <div
                    className="h-full bg-blue-600 transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div className="pt-5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          {step > 1 ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setStep((s) => s - 1)}
              className="tl-btn-secondary inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>
          ) : (
            <div />
          )}

          {step < 4 ? (
            <button
              type="button"
              disabled={step === 3 && (anyVerifying || hasBlockedImage || selectedImagesCount === 0)}
              onClick={goNext}
              className="tl-btn-primary inline-flex items-center gap-1.5 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              <span>{step === 3 && anyVerifying ? 'Screening Images...' : 'Continue'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={submitting || anyVerifying || hasBlockedImage}
              className="tl-btn-primary inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              <UploadCloud className="w-4 h-4" />
              <span>{submitting ? 'Submitting & Verifying...' : 'Submit Return Claim'}</span>
            </button>
          )}
        </div>
      </form>

      {/* AI-Generated Image Detection Blocking Popup */}
      {aiBlockPopup.open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-block-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-rose-200 rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <h3
                  id="ai-block-modal-title"
                  className="font-display font-bold text-base text-slate-900"
                >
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

            {aiBlockPopup.flaggedLabels.length > 0 && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-1">
                <div className="font-semibold text-rose-900">Flagged image(s):</div>
                <ul className="list-disc list-inside space-y-0.5">
                  {aiBlockPopup.flaggedLabels.map((lbl, i) => (
                    <li key={i} className="break-all">
                      {lbl}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="pt-2 flex justify-end">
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
