import { useEffect, useState } from 'react';
import { ExternalLink, Image as ImageIcon, Maximize2, Search, X } from 'lucide-react';
import { apiGet, authorizedUrl } from '../../api/client';
import {
  AIAssessmentLabel,
  DemoDataTag,
  EmptyState,
  ForensicReticle,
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

function reticleTone(
  assessment: CombinedAssessment | null | undefined
): 'violet' | 'emerald' | 'rose' | 'amber' {
  if (assessment === 'Likely Genuine') return 'emerald';
  if (assessment === 'Likely AI-Generated') return 'rose';
  if (assessment === 'Uncertain – Manual Review Required') return 'amber';
  return 'violet';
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

  return (
    <div className="space-y-5">
      <div className="tl-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search claim ID, customer, filename..."
              className="tl-input w-full pl-10 pr-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>

          <select
            value={viewFilter}
            onChange={(e) => setViewFilter(e.target.value)}
            className="tl-input px-3.5 py-2.5 rounded-xl text-sm"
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
            className="tl-input px-3.5 py-2.5 rounded-xl text-sm"
          >
            <option value="all">All AI Assessments</option>
            <option value="Likely AI-Generated">Likely AI-Generated</option>
            <option value="Likely Genuine">Likely Genuine</option>
            <option value="Uncertain – Manual Review Required">Uncertain</option>
            <option value="Detection Unavailable">Detection Unavailable</option>
          </select>
        </div>

        <div className="text-xs font-mono-tabular text-slate-400">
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {images.map((img) => (
            <div
              key={img.id}
              className="group tl-card tl-card-interactive rounded-2xl overflow-hidden flex flex-col"
            >
              <div className="relative aspect-4/3 bg-[#080414] overflow-hidden">
                <img
                  src={authorizedUrl(`/api/images/${img.id}/file`)}
                  alt={img.original_filename}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <ForensicReticle tone={reticleTone(img.combined_assessment)} />
                <button
                  type="button"
                  onClick={() => setActiveImage(img)}
                  className="absolute bottom-2.5 right-2.5 p-2 rounded-lg bg-[#0B061A]/85 hover:bg-purple-600 border border-purple-400/30 hover:border-purple-300 text-white transition-colors cursor-pointer"
                  aria-label="Open image inspector"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="p-4 space-y-2.5 text-xs flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono-tabular font-semibold text-slate-100 truncate">
                        {img.claim_code}
                      </span>
                      {img.is_demo === 1 && <DemoDataTag />}
                    </div>
                    <span className="capitalize text-slate-400 shrink-0 text-[11px]">
                      {img.view_type} view
                    </span>
                  </div>
                  <div className="text-slate-200 font-medium mt-1 truncate">{img.product_name}</div>
                  <div className="text-slate-400 text-[11px] truncate mt-0.5">
                    By {img.customer_name} · {formatDateTime(img.uploaded_at)}
                  </div>
                </div>
                <div className="pt-2.5 border-t border-purple-400/15 flex items-center justify-between gap-2">
                  <AIAssessmentLabel
                    assessment={img.combined_assessment}
                    isSimulated={img.is_demo === 1}
                  />
                  <button
                    type="button"
                    onClick={() => onInspectClaim(img.claim_id)}
                    className="inline-flex items-center gap-1 text-violet-300 hover:text-violet-200 font-medium cursor-pointer whitespace-nowrap transition-colors"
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
        <div
          className="fixed inset-0 z-50 bg-[#04020B]/88 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setActiveImage(null)}
        >
          <div
            className="tl-card rounded-2xl max-w-4xl w-full p-5 sm:p-6 space-y-4 border-purple-400/20 shadow-2xl shadow-black/70"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 font-display font-semibold text-sm text-slate-100 flex-wrap">
                  <span>
                    {activeImage.claim_code} · {activeImage.product_name} ({activeImage.view_type} view)
                  </span>
                  {activeImage.is_demo === 1 && <DemoDataTag />}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Uploaded by {activeImage.customer_name} · {activeImage.original_filename} ·{' '}
                  <span className="font-mono-tabular">{(activeImage.file_size / 1024).toFixed(1)} KB</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveImage(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
                aria-label="Close image inspector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative bg-[#070412] border border-purple-400/20 rounded-xl overflow-hidden flex items-center justify-center max-h-[65vh]">
              <img
                src={authorizedUrl(`/api/images/${activeImage.id}/file`)}
                alt={activeImage.original_filename}
                referrerPolicy="no-referrer"
                className="max-h-[65vh] object-contain"
              />
              <ForensicReticle tone={reticleTone(activeImage.combined_assessment)} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs pt-1">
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
                className="tl-btn-primary px-4 py-2 rounded-xl font-medium cursor-pointer"
              >
                Inspect Full Claim & AI Report
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
