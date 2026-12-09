import { useEffect, useState } from 'react';
import { ExternalLink, Image as ImageIcon, Maximize2, Search, X } from 'lucide-react';
import { apiGet, authorizedUrl } from '../../api/client';
import { ModalPortal } from '../../components/ModalPortal';
import {
  AIAssessmentLabel,
  DemoDataTag,
  EmptyState,
  formatDateTime,
} from '../../components/StatusIndicator';
import type { CombinedAssessment } from '../../types';

interface UploadedImageRow {
  id: number;
  claim_id: number;
  view_type: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  is_demo?: number;
  uploaded_at: string;
  claim_code: string;
  product_name: string;
  customer_name: string;
  combined_assessment: CombinedAssessment | null;
  combined_confidence: number | null;
  openai_assessment: string | null;
}

export function AdminImagesView({
  onInspectClaim,
}: {
  onInspectClaim: (claimId: number) => void;
}) {
  const [images, setImages] = useState<UploadedImageRow[]>([]);
  const [search, setSearch] = useState('');
  const [viewFilter, setViewFilter] = useState('all');
  const [assessmentFilter, setAssessmentFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [activeImage, setActiveImage] = useState<UploadedImageRow | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (viewFilter !== 'all') params.set('view', viewFilter);
      if (assessmentFilter !== 'all') params.set('assessment', assessmentFilter);
      apiGet<{ images: UploadedImageRow[] }>(`/api/admin/images?${params.toString()}`)
        .then((res) => setImages(res.images))
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [search, viewFilter, assessmentFilter]);

  useEffect(() => {
    if (!activeImage) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveImage(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeImage]);

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="tl-card rounded-2xl p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 flex-1">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID, customer, filename..."
              className="tl-input w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl text-base sm:text-sm"
            />
          </div>

          <select
            value={viewFilter}
            onChange={(e) => setViewFilter(e.target.value)}
            className="tl-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm"
          >
            <option value="all">All Views</option>
            <option value="front">Front View</option>
            <option value="back">Back View</option>
            <option value="side">Side View</option>
            <option value="damaged">Damaged Area</option>
          </select>

          <select
            value={assessmentFilter}
            onChange={(e) => setAssessmentFilter(e.target.value)}
            className="tl-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-base sm:text-sm"
          >
            <option value="all">All Assessments</option>
            <option value="Likely AI-Generated">Likely AI-Generated</option>
            <option value="Likely Genuine">Likely Genuine</option>
            <option value="Uncertain – Manual Review Required">Uncertain</option>
            <option value="Detection Unavailable">Detection Unavailable</option>
          </select>
        </div>

        <div className="text-xs font-mono-tabular text-slate-500 shrink-0">
          {loading ? 'Loading...' : `${images.length} ${images.length === 1 ? 'image' : 'images'}`}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-64 rounded-2xl tl-card animate-pulse" />
          ))}
        </div>
      ) : images.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title="No uploaded images found"
          description="Product photographs uploaded by customers during claim submission will appear here for visual inspection."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
          {images.map((img) => (
            <div
              key={img.id}
              className="group tl-card tl-card-interactive rounded-2xl overflow-hidden flex flex-col min-w-0"
            >
              <div className="relative aspect-4/3 bg-slate-100 overflow-hidden">
                <img
                  src={authorizedUrl(`/api/images/${img.id}/file`)}
                  alt={img.original_filename}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <button
                  type="button"
                  onClick={() => setActiveImage(img)}
                  className="absolute bottom-2.5 right-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/95 hover:bg-blue-600 border border-slate-200 hover:border-blue-600 text-slate-700 hover:text-white shadow-sm transition-colors cursor-pointer"
                  aria-label="Open image inspector"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3.5 sm:p-4 space-y-2.5 text-xs flex-1 flex flex-col justify-between min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono-tabular font-semibold text-slate-900 truncate">
                        {img.claim_code}
                      </span>
                      {img.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <span className="capitalize text-slate-500 shrink-0 text-[11px]">
                      {img.view_type} view
                    </span>
                  </div>
                  <div className="text-slate-900 font-medium mt-1 truncate">{img.product_name}</div>
                  <div className="text-slate-500 text-[11px] truncate mt-0.5">
                    By {img.customer_name} · {formatDateTime(img.uploaded_at)}
                  </div>
                </div>
                <div className="pt-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <AIAssessmentLabel
                    assessment={img.combined_assessment}
                    isSimulated={img.is_demo === 1}
                  />
                  <button
                    type="button"
                    onClick={() => onInspectClaim(img.claim_id)}
                    className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 font-medium cursor-pointer whitespace-nowrap transition-colors min-h-[36px] py-1"
                  >
                    <span>Open Claim</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeImage && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 lg:p-6"
            onClick={() => setActiveImage(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              className="bg-white sm:border border-slate-200 rounded-none sm:rounded-2xl max-w-4xl w-full h-[100dvh] sm:h-auto sm:max-h-[92dvh] flex flex-col overflow-hidden shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-display font-semibold text-sm text-slate-900 flex-wrap">
                    <span className="truncate max-w-full">
                      {activeImage.claim_code} · {activeImage.product_name} ({activeImage.view_type} view)
                    </span>
                    {activeImage.is_demo === 1 && <DemoDataTag />}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    Uploaded by {activeImage.customer_name} · {activeImage.original_filename} ·{' '}
                    <span className="font-mono-tabular">{(activeImage.file_size / 1024).toFixed(1)} KB</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveImage(null)}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer shrink-0"
                  aria-label="Close image inspector"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 min-h-0 bg-slate-100 flex items-center justify-center p-3 sm:p-4 overflow-auto overscroll-contain">
                <img
                  src={authorizedUrl(`/api/images/${activeImage.id}/file`)}
                  alt={activeImage.original_filename}
                  referrerPolicy="no-referrer"
                  className="max-h-full sm:max-h-[65dvh] max-w-full object-contain rounded-lg"
                />
              </div>
              <div className="px-3.5 sm:px-6 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 tl-pb-safe">
                <AIAssessmentLabel
                  assessment={activeImage.combined_assessment}
                  isSimulated={activeImage.is_demo === 1}
                />
                <button
                  type="button"
                  onClick={() => {
                    const cid = activeImage.claim_id;
                    setActiveImage(null);
                    onInspectClaim(cid);
                  }}
                  className="tl-btn-primary min-h-[44px] px-4 py-2 rounded-xl font-medium cursor-pointer w-full sm:w-auto"
                >
                  Inspect Full Claim & Verification Report
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
