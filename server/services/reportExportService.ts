import PDFDocument from 'pdfkit';

export interface NormalizedReportRow {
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

export function derivePaymentRefundDisplayStatus(
  claimStatus: string,
  refundStatus: string | null | undefined
): string {
  const rs = refundStatus ? String(refundStatus).trim() : '';
  if (claimStatus === 'Rejected') {
    if (rs === 'Failed') return 'Cancelled (Claim Rejected)';
    if (!rs) return 'Not Issued (Claim Rejected)';
    return rs;
  }
  if (!rs) {
    if (claimStatus === 'Accepted') return 'Pending Issuance';
    return 'Not Applicable';
  }
  if (rs === 'Failed') return 'Cancelled / Halted';
  return rs;
}

export function formatConfidenceDisplay(
  score: number | null | undefined,
  assessment: string,
  engineLabel: string
): string {
  if (typeof score === 'number' && Number.isFinite(score)) {
    return `${(score * 100).toFixed(1)}%`;
  }
  if (assessment === 'Detection Unavailable' || engineLabel === 'Unavailable') {
    return 'Unavailable';
  }
  return 'Qualitative Only';
}

export function buildReportCsvContent(rows: NormalizedReportRow[]): string {
  const headers = [
    'Data Origin',
    'Claim ID',
    'Customer Name',
    'Customer Email',
    'Product Name',
    'Product Category',
    'Claim Amount',
    'Submission Date',
    'Claim Status',
    'Image Verification Result',
    'Detection Engine Used',
    'Detection Confidence Score',
    'Admin Review Decision',
    'Admin Remarks / Rejection Reason',
    'Review Date',
    'Payment / Refund Status',
  ];

  const escapeCsv = (val: unknown): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [headers.join(',')];
  for (const r of rows) {
    const isDemo = Number(r.is_demo) === 1;
    const remarksCombined = [r.rejection_reason, r.admin_remarks]
      .filter((s) => Boolean(s && String(s).trim()))
      .join(' | ');

    lines.push(
      [
        isDemo ? 'DEMO DATA' : 'LIVE SUBMISSION',
        r.claim_code,
        r.customer_name,
        r.customer_email,
        r.product_name,
        r.product_category,
        Number(r.claim_amount || 0).toFixed(2),
        r.created_at ? String(r.created_at).slice(0, 10) : '',
        r.claim_status,
        r.overall_ai_assessment,
        isDemo ? 'Simulated (Demo)' : r.detection_engine,
        r.detection_confidence_display,
        r.admin_decision || 'Pending Review',
        remarksCombined,
        r.reviewed_at ? String(r.reviewed_at).slice(0, 10) : '',
        r.payment_refund_status,
      ]
        .map(escapeCsv)
        .join(',')
    );
  }

  return lines.join('\n');
}

export async function generateClaimsReportPdfBuffer(params: {
  rows: NormalizedReportRow[];
  isDemoMode: boolean;
  filters: { startDate?: string; endDate?: string; status?: string; decision?: string };
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      layout: 'landscape',
      size: 'A4',
      margin: 32,
      bufferPages: true,
      info: {
        Title: 'TrustLens AI — Return Claims Audit Report',
        Author: 'TrustLens AI Platform',
        Subject: 'Reviewed Claims & Image Verification Audit Export',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const startX = doc.page.margins.left;

    const columns = [
      { key: 'claim_code', label: 'Claim ID', width: 66 },
      { key: 'customer', label: 'Customer', width: 88 },
      { key: 'product', label: 'Product & Amount', width: 92 },
      { key: 'submitted', label: 'Submitted', width: 58 },
      { key: 'verification', label: 'AI Result', width: 74 },
      { key: 'engine', label: 'Engine / Score', width: 78 },
      { key: 'decision', label: 'Decision', width: 68 },
      { key: 'remarks', label: 'Remarks / Reason', width: 120 },
      { key: 'reviewed', label: 'Reviewed', width: 56 },
      { key: 'payment', label: 'Payment / Refund', width: 77 },
    ];

    const drawHeader = () => {
      doc
        .fillColor('#0F172A')
        .font('Helvetica-Bold')
        .fontSize(15)
        .text('TrustLens AI — Return Claims Verification & Review Report', startX, 26);

      const filterSummary = [
        `Dataset: ${params.isDemoMode ? 'Demo Dataset' : 'Live Production'}`,
        `Total Claims: ${params.rows.length}`,
        params.filters.startDate ? `From: ${params.filters.startDate}` : null,
        params.filters.endDate ? `To: ${params.filters.endDate}` : null,
        params.filters.status && params.filters.status !== 'all'
          ? `Status: ${params.filters.status}`
          : null,
        params.filters.decision && params.filters.decision !== 'all'
          ? `Decision: ${params.filters.decision}`
          : null,
        `Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      ]
        .filter(Boolean)
        .join('  •  ');

      doc
        .fillColor('#475569')
        .font('Helvetica')
        .fontSize(8.5)
        .text(filterSummary, startX, 46, { width: pageWidth });

      const tableTop = 66;
      doc.rect(startX, tableTop, pageWidth, 22).fill('#EFF6FF');
      doc
        .moveTo(startX, tableTop)
        .lineTo(startX + pageWidth, tableTop)
        .strokeColor('#BFDBFE')
        .lineWidth(0.8)
        .stroke();
      doc
        .moveTo(startX, tableTop + 22)
        .lineTo(startX + pageWidth, tableTop + 22)
        .strokeColor('#CBD5E1')
        .lineWidth(0.8)
        .stroke();

      let cx = startX + 4;
      doc.fillColor('#1E3A8A').font('Helvetica-Bold').fontSize(7.5);
      for (const col of columns) {
        doc.text(col.label, cx, tableTop + 7, { width: col.width - 6, ellipsis: true });
        cx += col.width;
      }
      return tableTop + 24;
    };

    let y = drawHeader();
    const bottomLimit = doc.page.height - doc.page.margins.bottom - 24;

    if (params.rows.length === 0) {
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(10)
        .text('No claims match the selected report filters.', startX, y + 18);
    } else {
      for (let i = 0; i < params.rows.length; i++) {
        const r = params.rows[i];
        const remarksText =
          [r.rejection_reason, r.admin_remarks]
            .filter((v) => Boolean(v && String(v).trim()))
            .join(' — ') || '—';

        const cellTexts = [
          r.claim_code,
          `${r.customer_name}\n${r.customer_email}`,
          `${r.product_name}\n$${Number(r.claim_amount || 0).toFixed(2)}`,
          r.created_at ? String(r.created_at).slice(0, 10) : '—',
          r.overall_ai_assessment,
          `${Number(r.is_demo) === 1 ? 'Simulated' : r.detection_engine}\n${r.detection_confidence_display}`,
          r.admin_decision || 'Pending Review',
          remarksText,
          r.reviewed_at ? String(r.reviewed_at).slice(0, 10) : '—',
          r.payment_refund_status,
        ];

        doc.font('Helvetica').fontSize(7.5);
        let maxHeight = 20;
        for (let cIdx = 0; cIdx < columns.length; cIdx++) {
          const h = doc.heightOfString(cellTexts[cIdx], {
            width: columns[cIdx].width - 6,
          });
          if (h + 10 > maxHeight) maxHeight = Math.min(72, h + 10);
        }

        if (y + maxHeight > bottomLimit) {
          doc.addPage();
          y = drawHeader();
        }

        if (i % 2 === 1) {
          doc.rect(startX, y, pageWidth, maxHeight).fill('#F8FAFC');
        }

        let cx = startX + 4;
        for (let cIdx = 0; cIdx < columns.length; cIdx++) {
          const isBoldCol = cIdx === 0 || cIdx === 6;
          doc
            .font(isBoldCol ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(7.5)
            .fillColor(
              cIdx === 6 && r.admin_decision === 'Rejected'
                ? '#BE123C'
                : cIdx === 6 && r.admin_decision === 'Accepted'
                ? '#047857'
                : '#1E293B'
            )
            .text(cellTexts[cIdx], cx, y + 5, {
              width: columns[cIdx].width - 6,
              height: maxHeight - 6,
              ellipsis: true,
            });
          cx += columns[cIdx].width;
        }

        y += maxHeight;
        doc
          .moveTo(startX, y)
          .lineTo(startX + pageWidth, y)
          .strokeColor('#E2E8F0')
          .lineWidth(0.5)
          .stroke();
      }
    }

    const pageRange = doc.bufferedPageRange();
    for (let p = 0; p < pageRange.count; p++) {
      doc.switchToPage(p);
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(7.5)
        .text(
          `TrustLens AI Confidential Audit Export  •  Page ${p + 1} of ${pageRange.count}`,
          startX,
          doc.page.height - 24,
          { width: pageWidth, align: 'right' }
        );
    }

    doc.end();
  });
}
