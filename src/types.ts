export type UserRole = 'customer' | 'admin';

export type UserId = string | number;

export interface User {
  id: UserId;
  full_name: string;
  email: string;
  role: UserRole;
  phone: string;
  address: string;
  is_demo?: number;
  created_at: string;
}

export type ClaimStatus =
  | 'Submitted'
  | 'AI Verification Pending'
  | 'AI Verification Completed'
  | 'Manual Review Required'
  | 'Additional Evidence Requested'
  | 'Accepted'
  | 'Rejected'
  | 'Refund Processing'
  | 'Refund Completed';

export type CombinedAssessment =
  | 'Likely AI-Generated'
  | 'Likely Genuine'
  | 'Uncertain – Manual Review Required'
  | 'Detection Unavailable';

export type RefundStatus = 'Pending' | 'Processing' | 'Completed' | 'Failed';

export interface ClaimSummary {
  id: number;
  claim_code: string;
  customer_id?: UserId;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_address?: string;
  product_name: string;
  product_category: string;
  product_description?: string;
  purchase_date?: string | null;
  return_reason?: string;
  damage_description?: string;
  claim_amount: number;
  status: ClaimStatus;
  overall_ai_assessment: CombinedAssessment;
  overall_confidence_score: number | null;
  overall_confidence_level?: 'Low' | 'Moderate' | 'High' | null;
  detection_engine?: string | null;
  ai_status?: OpenAIReadinessStatus | null;
  image_count?: number;
  latest_remarks?: string | null;
  latest_reason?: string | null;
  admin_remarks?: string | null;
  refund_status?: RefundStatus | null;
  reviewed_at?: string | null;
  is_demo?: number;
  created_at: string;
  updated_at?: string;
}

export type OpenAIReadinessStatus =
  | 'ready'
  | 'not_configured'
  | 'unsupported_format'
  | 'rate_limited'
  | 'api_error';

export type OpenAIAssessmentCategory =
  | 'ai_generated'
  | 'photographic'
  | 'edited'
  | 'inconclusive'
  | 'unavailable';

export type StructuredImageClassification =
  | 'Likely AI-Generated'
  | 'Likely Genuine Photograph'
  | 'Uncertain – Manual Review Required';

export type VisionSignalLevel = 'Low' | 'Medium' | 'High';

export interface ProviderComparisonResult {
  provider: 'detectra' | 'openai' | 'gemini';
  model: string;
  available: boolean;
  status: OpenAIReadinessStatus;
  image_classification: StructuredImageClassification | 'Detection Unavailable';
  assessment: OpenAIAssessmentCategory;
  ai_signal_level: VisionSignalLevel | null;
  confidence: VisionSignalLevel | null;
  visual_indicators: string[];
  genuine_indicators: string[];
  explanation: string;
  limitations: string;
  error_message?: string | null;
}

export interface OpenAIImageAnalysis {
  provider: 'detectra' | 'openai' | 'gemini';
  engine_name?: string;
  model: string;
  available: boolean;
  status: OpenAIReadinessStatus;
  assessment: OpenAIAssessmentCategory;
  assessment_label: string;
  image_classification?: StructuredImageClassification;
  ai_signal_level?: VisionSignalLevel | null;
  visual_indicators?: string[];
  genuine_indicators?: string[];
  confidence?: VisionSignalLevel | null;
  detectra_score?: number | null;
  detectra_logit?: number | null;
  detectra_band?: 'low_ai_signal' | 'uncertain_manual_review' | 'elevated_ai_signal' | null;
  inference_ms?: number | null;
  explanation: string;
  observations: string[];
  confidence_level: 'Low' | 'Moderate' | 'High' | null;
  confidence_description: string;
  limitations: string;
  fallback_from?: string | null;
  error_message?: string | null;
  provider_results?: {
    detectra?: ProviderComparisonResult | null;
    openai?: ProviderComparisonResult | null;
    gemini?: ProviderComparisonResult | null;
  } | null;
}

export interface ClaimImageWithDetection {
  id: number;
  claim_id: number;
  view_type: 'front' | 'back' | 'side' | 'damaged';
  file_path: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  uploaded_at: string;
  openai_analysis?: OpenAIImageAnalysis | null;
  combined_assessment: CombinedAssessment | null;
  combined_confidence: number | null;
  decision_rule_notes: string | null;
  model_status_message: string | null;
  is_demo?: number;
  verified_at: string | null;
}

export interface PreVerifyImageResult {
  index: number;
  filename: string;
  combined_assessment: CombinedAssessment;
  combined_confidence: number | null;
  confidence_level: 'Low' | 'Moderate' | 'High' | null;
  engine_name: string;
  provider: 'detectra' | 'openai' | 'gemini';
  model: string;
  advisory_label: string;
  explanation: string;
  blocked: boolean;
  manual_review_notice: boolean;
  unavailable: boolean;
}

export interface PreVerifyImagesResponse {
  allPassed: boolean;
  blocked: boolean;
  flaggedCount: number;
  blockTitle?: string;
  blockMessage?: string;
  results: PreVerifyImageResult[];
}

export interface AdminReviewRecord {
  id: number;
  claim_id: number;
  admin_id: UserId;
  admin_name: string;
  decision: string;
  reason: string;
  remarks: string;
  reviewed_at: string;
}

export interface RefundRecord {
  id: number;
  claim_id: number;
  claim_code: string;
  product_name: string;
  claim_status: ClaimStatus;
  customer_id: UserId;
  customer_name?: string;
  customer_email?: string;
  refund_amount: number;
  refund_status: RefundStatus;
  transaction_ref: string;
  notes: string;
  is_demo?: number;
  initiated_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: number;
  user_id: UserId;
  claim_id: number | null;
  claim_code?: string | null;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  is_read: number;
  is_demo?: number;
  created_at: string;
}

export interface AIHealthStatus {
  mode: 'active' | 'not_configured';
  provider: 'detectra' | 'openai' | 'gemini';
  model: string;
  detectra?: {
    available: boolean;
    status: OpenAIReadinessStatus;
    model: string;
    message: string;
  };
  openai: {
    available: boolean;
    status: OpenAIReadinessStatus;
    model: string;
    message: string;
  };
  gemini?: {
    available: boolean;
    status: OpenAIReadinessStatus;
    model: string;
    message: string;
  };
  forensic_detector?: {
    available: boolean;
    configured: boolean;
    provider: string;
    message: string;
  };
}

export interface AdminReportRow {
  claim_code: string;
  customer_name: string;
  customer_email: string;
  product_name: string;
  product_category: string;
  claim_amount: number;
  claim_status: string;
  overall_ai_assessment: string;
  overall_confidence_score: number | null;
  detection_engine: string;
  detection_confidence_display: string;
  openai_outputs: string;
  admin_decision: string | null;
  admin_remarks: string | null;
  rejection_reason: string | null;
  reviewed_at: string | null;
  refund_status: string | null;
  payment_refund_status: string;
  is_demo: number;
  created_at: string;
}

export interface DemoStatusResponse {
  demoModeEnabled: boolean;
  hasDemoData: boolean;
  demoCounts: {
    customers: number;
    claims: number;
    images: number;
    refunds: number;
  };
  realCounts: {
    customers: number;
    claims: number;
    images: number;
    refunds: number;
  };
}

export interface AdminDashboardResponse {
  demoMode?: boolean;
  stats: {
    totalMembers: number;
    totalImages: number;
    acceptedClaims: number;
    rejectedClaims: number;
    pendingClaims: number;
    totalRefundAmount: number;
    deltas: {
      members: number | null;
      images: number | null;
      accepted: number | null;
      rejected: number | null;
    };
  };
  charts: {
    monthlyUploadTrends: Array<{ month: string; count: number }>;
    claimStatusSummary: { accepted: number; rejected: number; pending: number };
    aiPredictionBreakdown: Array<{ label: string; count: number }>;
    refundAnalytics: Array<{ status: string; count: number; amount: number }>;
  };
  recentSubmissions: ClaimSummary[];
}

export interface CustomerDashboardResponse {
  stats: {
    totalClaims: number;
    acceptedClaims: number;
    rejectedClaims: number;
    pendingClaims: number;
    totalRefundAmount: number;
  };
  statusBreakdown: Array<{ status: string; count: number }>;
  recentClaims: ClaimSummary[];
}
