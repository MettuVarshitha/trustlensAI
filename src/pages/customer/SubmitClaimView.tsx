import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  FileImage,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { apiDelete, uploadFormWithProgress } from '../../api/client';
import { ForensicReticle } from '../../components/StatusIndicator';
import {
  bufferSelectedFile,
  buildSafeUploadBatches,
  optimizeImageForUpload,
  validateSelectedImageFile,
} from '../../utils/imageUpload';
import type { ClaimSummary } from '../../types';

type ViewKey = 'front' | 'back' | 'side' | 'damaged';

interface ImageSlot {
  view: ViewKey;
  label: string;
  hint: string;
  file: File | null;
  previewUrl: string | null;
}

const INITIAL_SLOTS: ImageSlot[] = [
  { view: 'front', label: 'Front View', hint: 'Primary product face in clear lighting', file: null, previewUrl: null },
  { view: 'back', label: 'Back View', hint: 'Rear panel, serial label, or packaging', file: null, previewUrl: null },
  { view: 'side', label: 'Side View', hint: 'Profile angle showing structural condition', file: null, previewUrl: null },
  { view: 'damaged', label: 'Damaged Area', hint: 'Close-up of the defect or damage claimed', file: null, previewUrl: null },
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

  const selectedImagesCount = slots.filter((s) => s.file !== null).length;

  const handleFileChange = async (view: ViewKey, fileList: FileList | null) => {
    setError('');
    if (!fileList || fileList.length === 0) return;
    const rawFile = fileList[0];

    const validationError = validateSelectedImageFile(rawFile);
    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      // Buffer file bytes into memory immediately so navigating from Step 3 to Step 4
      // cannot trigger Chrome's ERR_UPLOAD_FILE_CHANGED / detached file handle error.
      const safeFile = await bufferSelectedFile(rawFile);
      const previewUrl = URL.createObjectURL(safeFile);
      setSlots((prev) =>
        prev.map((slot) => {
          if (slot.view !== view) return slot;
          if (slot.previewUrl) URL.revokeObjectURL(slot.previewUrl);
          return { ...slot, file: safeFile, previewUrl };
        })
      );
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
    setSlots((prev) =>
      prev.map((slot) => {
        if (slot.view !== view) return slot;
        if (slot.previewUrl) URL.revokeObjectURL(slot.previewUrl);
        return { ...slot, file: null, previewUrl: null };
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
        setError('Please describe the observed damage or defect in detail (at least 10 characters).');
        return false;
      }
    }
    if (step === 3 && targetStep > 3) {
      if (selectedImagesCount === 0) {
        setError('Please upload at least one product evidence image before continuing.');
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

      // Split into proxy-safe multipart/form-data batches (<= 3.5 MB per request)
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
      // Roll back partially created claim if a follow-up image batch failed
      if (createdClaimId !== null) {
        try {
          await apiDelete(`/api/customer/claims/${createdClaimId}/abort`);
        } catch {
          // Best-effort cleanup; still report the primary upload error below
        }
      }
      setError(err instanceof Error ? err.message : 'Failed to submit return claim.');
      setSubmitting(false);
    }
  };

  const steps = [
    { num: 1, title: 'Product Details', subtitle: 'Item & amount' },
    { num: 2, title: 'Return & Damage', subtitle: 'Defect context' },
    { num: 3, title: 'Evidence Upload', subtitle: 'Multi-angle photos' },
    { num: 4, title: 'Review & Submit', subtitle: 'AI Vision check' },
  ];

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
                    ? 'border-purple-400/50 bg-purple-600/15 text-purple-50 shadow-[0_0_24px_-10px_rgba(168,85,247,0.75)]'
                    : completed
                    ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-200'
                    : 'border-purple-400/15 bg-[#120A26]/70 text-purple-200/60'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg text-xs font-mono-tabular font-semibold flex items-center justify-center shrink-0 ${
                    current
                      ? 'bg-gradient-to-br from-violet-600 to-purple-500 text-white shadow-sm'
                      : completed
                      ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                      : 'bg-purple-500/10 border border-purple-400/15 text-purple-200/65'
                  }`}
                >
                  {completed ? <Check className="w-3.5 h-3.5" /> : s.num}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{s.title}</div>
                  <div className="text-[11px] text-slate-400 truncate hidden sm:block">{s.subtitle}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 flex items-start gap-3 text-sm text-rose-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="tl-card rounded-2xl p-6 sm:p-7 space-y-6"
      >
        {step === 1 && (
          <div className="space-y-5">
            <div className="pb-4 border-b border-purple-400/15">
              <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-violet-300">
                Step 01 of 04
              </div>
              <h2 className="font-display font-semibold text-lg text-slate-50 mt-1">
                Product Information
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Provide item specifications for the return claim. No third-party marketplace integration is required.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Product Name *
                </label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="e.g., Sony WH-1000XM5 Wireless Headphones"
                  className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Product Category *
                </label>
                <select
                  value={productCategory}
                  onChange={(e) => setProductCategory(e.target.value)}
                  className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Requested Refund Amount ($) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={claimAmount}
                  onChange={(e) => setClaimAmount(e.target.value)}
                  placeholder="249.99"
                  className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Purchase Date (Optional)
                </label>
                <input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono-tabular"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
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
            <div className="pb-4 border-b border-purple-400/15">
              <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-violet-300">
                Step 02 of 04
              </div>
              <h2 className="font-display font-semibold text-lg text-slate-50 mt-1">
                Return Reason & Damage Assessment
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Explain why the item is being returned so administrators can correlate text claims with uploaded imagery.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Reason for Return *
              </label>
              <select
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="tl-input w-full px-3.5 py-2.5 rounded-xl text-sm"
              >
                {RETURN_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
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
            <div className="pb-4 border-b border-purple-400/15 flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-violet-300">
                  Step 03 of 04 · Forensic Evidence Intake
                </div>
                <h2 className="font-display font-semibold text-lg text-slate-50 mt-1">
                  Product Evidence Images
                </h2>
                <p className="text-xs text-slate-400 mt-1 max-w-2xl leading-relaxed">
                  Drag and drop or select clear photographs from multiple angles (JPG, JPEG, PNG, WEBP up to 10 MB each). Every uploaded frame is queued for TrustLens AI Vision inspection as supporting evidence for human reviewers.
                </p>
              </div>
              <div className="tl-surface-inset rounded-xl px-3.5 py-2 text-xs flex items-center gap-2 shrink-0">
                <ScanSearch className="w-4 h-4 text-violet-400" />
                <span className="font-mono-tabular font-semibold text-slate-100">
                  {selectedImagesCount} / 4
                </span>
                <span className="text-slate-400">angles ready</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {slots.map((slot) => {
                const isDragging = dragOverView === slot.view;
                return (
                  <div
                    key={slot.view}
                    onDragOver={(e) => handleDragOver(e, slot.view)}
                    onDragLeave={(e) => handleDragLeave(e, slot.view)}
                    onDrop={(e) => handleDrop(e, slot.view)}
                    className={`rounded-2xl border p-4 flex flex-col gap-3 transition-all ${
                      isDragging
                        ? 'border-purple-400 bg-purple-500/15 shadow-[0_0_28px_-8px_rgba(168,85,247,0.75)]'
                        : slot.file
                        ? 'border-purple-400/35 bg-[#150B2E]/85'
                        : 'border-purple-400/15 bg-[#110924]/75 hover:border-purple-400/35'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-100">{slot.label}</span>
                          {slot.file && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono-tabular font-medium text-emerald-300 bg-emerald-500/12 border border-emerald-500/30 px-1.5 py-0.5 rounded">
                              <Check className="w-2.5 h-2.5" />
                              Ready
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">{slot.hint}</div>
                      </div>
                      {slot.file && (
                        <button
                          type="button"
                          onClick={() => removeSlotFile(slot.view)}
                          className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/12 border border-transparent hover:border-rose-500/25 transition-colors cursor-pointer"
                          aria-label={`Remove ${slot.label}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {slot.previewUrl ? (
                      <div className="space-y-2.5">
                        <div className="relative aspect-4/3 rounded-xl overflow-hidden border border-purple-400/20 bg-[#080414]">
                          <img
                            src={slot.previewUrl}
                            alt={`${slot.label} preview`}
                            className="w-full h-full object-cover"
                          />
                          <ForensicReticle tone="violet" />
                          {isDragging && (
                            <div className="absolute inset-0 bg-violet-950/75 backdrop-blur-xs flex items-center justify-center text-xs font-medium text-violet-100">
                              Drop image to replace {slot.label}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FileImage className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                            <span className="text-slate-300 truncate">{slot.file?.name}</span>
                            {slot.file && (
                              <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                                ({formatFileSize(slot.file.size)})
                              </span>
                            )}
                          </div>
                          <label className="text-violet-300 hover:text-violet-200 font-medium cursor-pointer whitespace-nowrap">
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
                        className={`relative aspect-4/3 rounded-xl border border-dashed flex flex-col items-center justify-center gap-2.5 p-5 text-center cursor-pointer transition-all overflow-hidden tl-forensic-grid ${
                          isDragging
                            ? 'border-purple-400 bg-purple-500/18'
                            : 'border-purple-400/25 hover:border-purple-400/65 bg-[#0B061A]/75 hover:bg-purple-500/[0.07]'
                        }`}
                      >
                        <div className="w-11 h-11 rounded-xl bg-violet-500/12 border border-violet-500/25 flex items-center justify-center text-violet-300">
                          <UploadCloud className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5">
                          <span className="block text-xs font-semibold text-slate-100">
                            {isDragging ? `Drop ${slot.label} here` : `Drag & drop or browse ${slot.label}`}
                          </span>
                          <span className="block text-[11px] text-slate-400">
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
            <div className="pb-4 border-b border-purple-400/15">
              <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-violet-300">
                Step 04 of 04
              </div>
              <h2 className="font-display font-semibold text-lg text-slate-50 mt-1">
                Review & Submit Claim
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Confirm your claim details before uploading photos and initiating AI Vision visual analysis.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs tl-surface-inset rounded-2xl p-5">
              <div>
                <span className="text-slate-400 block mb-0.5">Product</span>
                <span className="text-slate-100 font-semibold text-sm">{productName}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Category & Amount</span>
                <span className="text-slate-100 font-medium text-sm">
                  {productCategory} ·{' '}
                  <span className="font-mono-tabular text-violet-200 font-semibold">
                    ${Number(claimAmount).toFixed(2)}
                  </span>
                </span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Return Reason</span>
                <span className="text-slate-100 font-medium">{returnReason}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Purchase Date</span>
                <span className="text-slate-100 font-mono-tabular">{purchaseDate || 'Not provided'}</span>
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-purple-400/15">
                <span className="text-slate-400 block mb-1">Damage Description</span>
                <p className="text-slate-200 leading-relaxed">{damageDescription}</p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-semibold text-slate-200">
                  Selected Evidence Images ({selectedImagesCount})
                </span>
                <span className="text-[11px] text-slate-400 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-violet-400" />
                  <span>Queued for AI Vision inspection</span>
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {slots
                  .filter((s) => s.previewUrl)
                  .map((slot) => (
                    <div
                      key={slot.view}
                      className="rounded-xl overflow-hidden border border-purple-400/20 bg-[#120A26]"
                    >
                      <div className="relative aspect-square overflow-hidden bg-[#080414]">
                        <img
                          src={slot.previewUrl!}
                          alt={slot.label}
                          className="w-full h-full object-cover"
                        />
                        <ForensicReticle scanning={submitting} tone="violet" />
                      </div>
                      <div className="px-2.5 py-2 flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-medium text-slate-200 truncate">{slot.label}</span>
                        {slot.file && (
                          <span className="font-mono-tabular text-slate-500 shrink-0">
                            {formatFileSize(slot.file.size)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>

            {submitting && (
              <div className="rounded-2xl bg-violet-500/[0.08] border border-violet-500/30 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs gap-3">
                  <span className="text-violet-200 font-medium flex items-center gap-2">
                    <RefreshCw className="w-4 h-4 text-violet-300 animate-spin shrink-0" />
                    <span>
                      {progress < 100
                        ? 'Uploading evidence images securely...'
                        : 'Finalizing claim & queueing AI Vision inspection...'}
                    </span>
                  </span>
                  <span className="font-mono-tabular font-semibold text-violet-200">{progress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#0A0518] overflow-hidden border border-purple-400/25">
                  <div
                    className="h-full bg-gradient-to-r from-violet-600 via-purple-500 to-fuchsia-400 transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div className="pt-5 border-t border-purple-400/15 flex items-center justify-between gap-4">
          {step > 1 ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setStep((s) => s - 1)}
              className="tl-btn-secondary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-medium cursor-pointer disabled:opacity-50"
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
              onClick={goNext}
              className="tl-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer"
            >
              <span>Continue</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={submitting}
              className="tl-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              <UploadCloud className="w-4 h-4" />
              <span>{submitting ? 'Submitting & Analyzing...' : 'Submit Return Claim'}</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
