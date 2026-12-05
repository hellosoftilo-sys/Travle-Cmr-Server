import { Injectable } from '@nestjs/common';
import { PDFDocument, PDFPage, StandardFonts } from 'pdf-lib';
import {
  A4_HEIGHT,
  A4_WIDTH,
  BRAND_COLORS,
  drawBrandedFooter,
  drawBrandedHeader,
  drawRightAlignedText,
  drawTopAccentBar,
  embedBrandLogo,
  formatPdfMoney,
  PDF_CONTENT_WIDTH,
  PDF_MARGIN_X,
  PDF_RIGHT_X,
  wrapPdfLines,
} from '../../common/utils/pdf-brand.util.js';

export interface PdfQuotationData {
  quoteNumber: string;
  revision: number;
  status: string;
  currency: string;
  subtotal: string | number;
  discount: string | number;
  taxAmount: string | number;
  grandTotal: string | number;
  totalPaid?: string | number;
  dueAmount?: string | number;
  paymentStatus?: string;
  payments?: Array<{
    receiptNumber: string;
    paidAt: Date | string;
    method: string;
    amount: string | number;
    note?: string | null;
  }>;
  createdAt: Date;
  validUntil: Date;
  termsAndConditions: string;
  notes?: string | null;
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  destination?: string | null;
  agencyName: string;
  agencyAddress?: string | null;
  agencyPhone?: string | null;
  agencyEmail?: string | null;
  agencyWebsite?: string | null;
  approvedByName?: string | null;
  approvedAt?: Date | null;
  items: Array<{
    title: string;
    description?: string | null;
    quantity: number;
    unitPrice: string | number;
    totalPrice: string | number;
  }>;
}

@Injectable()
export class QuotationPdfService {
  async generatePdf(data: PdfQuotationData): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    const pages: PDFPage[] = [];

    const addBrandedPage = (): { page: PDFPage; startY: number } => {
      const nextPage = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
      pages.push(nextPage);
      if (pages.length > 1) {
        drawTopAccentBar(nextPage);
        return { page: nextPage, startY: A4_HEIGHT - 36 };
      }
      return { page: nextPage, startY: A4_HEIGHT - 26 };
    };

    const { page: firstPage } = addBrandedPage();

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
    const logo = await embedBrandLogo(pdfDoc);

    const issueDateStr = new Date(data.createdAt).toISOString().split('T')[0];
    const validUntilStr = new Date(data.validUntil).toISOString().split('T')[0];

    const hasPayments = (data.payments?.length ?? 0) > 0;
    const dueNum =
      data.dueAmount !== undefined
        ? Math.max(0, Number(data.dueAmount))
        : undefined;

    const statusBadge =
      dueNum !== undefined && dueNum <= 0
        ? { label: 'PAID IN FULL', tone: 'green' as const }
        : data.paymentStatus === 'PARTIAL'
          ? { label: 'PARTIAL PAID', tone: 'gold' as const }
          : data.status === 'APPROVED'
            ? { label: 'APPROVED BILL', tone: 'green' as const }
            : { label: data.status, tone: 'gold' as const };

    let activePage = firstPage;
    let y = drawBrandedHeader({
      page: activePage,
      fontRegular,
      fontBold,
      fontItalic,
      logo,
      agencyName: data.agencyName,
      agencyAddress: data.agencyAddress,
      agencyPhone: data.agencyPhone,
      agencyEmail: data.agencyEmail,
      agencyWebsite: data.agencyWebsite,
      documentTitle: hasPayments ? 'BILLING STATEMENT' : 'OFFICIAL QUOTATION',
      documentNumberLabel: 'Statement #:',
      documentNumberValue: `${data.quoteNumber} (Rev ${data.revision})`,
      metaSummaryText: `Issued: ${issueDateStr}  •  Valid Until: ${validUntilStr}`,
      statusBadge,
    });

    const ensureSpace = (neededHeight: number) => {
      if (y - neededHeight < 65) {
        const next = addBrandedPage();
        activePage = next.page;
        y = next.startY;
      }
    };

    // 1. Two-Column Customer & Summary Card
    const colGap = 14;
    const colWidth = (PDF_CONTENT_WIDTH - colGap) / 2;
    const infoHeight = 92;
    const infoBottomY = y - infoHeight;

    activePage.drawRectangle({
      x: PDF_MARGIN_X,
      y: infoBottomY,
      width: colWidth,
      height: infoHeight,
      color: BRAND_COLORS.softSurface,
      borderColor: BRAND_COLORS.borderLight,
      borderWidth: 0.7,
    });
    activePage.drawRectangle({
      x: PDF_MARGIN_X,
      y: y - 2.5,
      width: colWidth,
      height: 2.5,
      color: BRAND_COLORS.midnightIndigo,
    });

    let leftInfoY = y - 16;
    activePage.drawText('PREPARED FOR', {
      x: PDF_MARGIN_X + 12,
      y: leftInfoY,
      size: 7.8,
      font: fontBold,
      color: BRAND_COLORS.coralDark,
    });
    leftInfoY -= 15;

    const clientName = wrapPdfLines(
      data.customerName,
      fontBold,
      11.5,
      colWidth - 24,
      1,
    )[0];
    activePage.drawText(clientName || 'Valued Client', {
      x: PDF_MARGIN_X + 12,
      y: leftInfoY,
      size: 11.5,
      font: fontBold,
      color: BRAND_COLORS.textDark,
    });
    leftInfoY -= 13;

    const clientContact = [data.customerPhone, data.customerEmail]
      .filter(Boolean)
      .join('  •  ');
    if (clientContact) {
      const contactLines = wrapPdfLines(
        clientContact,
        fontRegular,
        8.2,
        colWidth - 24,
        2,
      );
      for (const line of contactLines) {
        activePage.drawText(line, {
          x: PDF_MARGIN_X + 12,
          y: leftInfoY,
          size: 8.2,
          font: fontRegular,
          color: BRAND_COLORS.textMuted,
        });
        leftInfoY -= 10.5;
      }
    }

    if (data.destination) {
      const destLines = wrapPdfLines(
        `Destination / Service: ${data.destination}`,
        fontBold,
        8.2,
        colWidth - 24,
        2,
      );
      for (const line of destLines) {
        activePage.drawText(line, {
          x: PDF_MARGIN_X + 12,
          y: leftInfoY,
          size: 8.2,
          font: fontBold,
          color: BRAND_COLORS.midnightIndigo,
        });
        leftInfoY -= 10.5;
      }
    }

    // Right Box: Authorization Summary
    const rightInfoX = PDF_MARGIN_X + colWidth + colGap;
    activePage.drawRectangle({
      x: rightInfoX,
      y: infoBottomY,
      width: colWidth,
      height: infoHeight,
      color: BRAND_COLORS.softSurface,
      borderColor: BRAND_COLORS.borderLight,
      borderWidth: 0.7,
    });
    activePage.drawRectangle({
      x: rightInfoX,
      y: y - 2.5,
      width: colWidth,
      height: 2.5,
      color: BRAND_COLORS.sunsetCoral,
    });

    let rightInfoY = y - 16;
    activePage.drawText('AUTHORIZATION & CURRENCY', {
      x: rightInfoX + 12,
      y: rightInfoY,
      size: 7.8,
      font: fontBold,
      color: BRAND_COLORS.coralDark,
    });
    rightInfoY -= 15;

    const approvedDateStr = data.approvedAt
      ? new Date(data.approvedAt).toISOString().split('T')[0]
      : issueDateStr;

    const summaryMeta: Array<[string, string]> = [
      ['Currency:', data.currency],
      ['Approved By:', data.approvedByName || 'Authorized Agency Officer'],
      ['Approved Date:', approvedDateStr],
      [
        'Payment Status:',
        data.paymentStatus || (dueNum === 0 ? 'PAID' : 'UNPAID'),
      ],
    ];

    for (const [k, v] of summaryMeta) {
      activePage.drawText(k, {
        x: rightInfoX + 12,
        y: rightInfoY,
        size: 8.2,
        font: fontRegular,
        color: BRAND_COLORS.textMuted,
      });
      const clipped =
        wrapPdfLines(v, fontBold, 8.2, colWidth - 105, 1)[0] || '';
      drawRightAlignedText(activePage, clipped, {
        rightX: rightInfoX + colWidth - 12,
        y: rightInfoY,
        size: 8.2,
        font: fontBold,
        color:
          k === 'Payment Status:'
            ? BRAND_COLORS.midnightIndigo
            : BRAND_COLORS.textDark,
      });
      rightInfoY -= 13.5;
    }

    y = infoBottomY - 22;

    // 2. Itemized Cost Table
    const drawTableHeader = () => {
      activePage.drawRectangle({
        x: PDF_MARGIN_X,
        y: y - 24,
        width: PDF_CONTENT_WIDTH,
        height: 24,
        color: BRAND_COLORS.deepIndigo,
      });

      activePage.drawText('SERVICE / ITEM DESCRIPTION', {
        x: PDF_MARGIN_X + 10,
        y: y - 15.5,
        size: 8.2,
        font: fontBold,
        color: BRAND_COLORS.white,
      });
      drawRightAlignedText(activePage, 'QTY', {
        rightX: PDF_MARGIN_X + 328,
        y: y - 15.5,
        size: 8.2,
        font: fontBold,
        color: BRAND_COLORS.white,
      });
      drawRightAlignedText(activePage, `UNIT (${data.currency})`, {
        rightX: PDF_MARGIN_X + 414,
        y: y - 15.5,
        size: 8.2,
        font: fontBold,
        color: BRAND_COLORS.white,
      });
      drawRightAlignedText(activePage, `TOTAL (${data.currency})`, {
        rightX: PDF_RIGHT_X - 10,
        y: y - 15.5,
        size: 8.2,
        font: fontBold,
        color: BRAND_COLORS.white,
      });

      y -= 24;
    };

    ensureSpace(64);
    drawTableHeader();

    data.items.forEach((item, idx) => {
      const titleLines = wrapPdfLines(item.title, fontBold, 9.2, 268, 2);
      const descLines = item.description
        ? wrapPdfLines(item.description, fontRegular, 8, 268, 2)
        : [];
      const rowHeight = Math.max(
        26,
        12 + titleLines.length * 11.5 + descLines.length * 10,
      );

      if (y - rowHeight < 70) {
        const next = addBrandedPage();
        activePage = next.page;
        y = next.startY;
        drawTableHeader();
      }

      const rowBottomY = y - rowHeight;
      activePage.drawRectangle({
        x: PDF_MARGIN_X,
        y: rowBottomY,
        width: PDF_CONTENT_WIDTH,
        height: rowHeight,
        color: idx % 2 === 1 ? BRAND_COLORS.softSurface : BRAND_COLORS.white,
        borderColor: BRAND_COLORS.borderLight,
        borderWidth: 0.5,
      });

      let lineY = y - 13;
      for (const tLine of titleLines) {
        activePage.drawText(tLine, {
          x: PDF_MARGIN_X + 10,
          y: lineY,
          size: 9.2,
          font: fontBold,
          color: BRAND_COLORS.textDark,
        });
        lineY -= 11.5;
      }
      for (const dLine of descLines) {
        activePage.drawText(dLine, {
          x: PDF_MARGIN_X + 10,
          y: lineY,
          size: 8,
          font: fontRegular,
          color: BRAND_COLORS.textMuted,
        });
        lineY -= 10;
      }

      const numY = y - 14;
      drawRightAlignedText(activePage, String(item.quantity), {
        rightX: PDF_MARGIN_X + 328,
        y: numY,
        size: 9,
        font: fontRegular,
        color: BRAND_COLORS.textDark,
      });
      drawRightAlignedText(activePage, formatPdfMoney(item.unitPrice, ''), {
        rightX: PDF_MARGIN_X + 414,
        y: numY,
        size: 9,
        font: fontRegular,
        color: BRAND_COLORS.textDark,
      });
      drawRightAlignedText(activePage, formatPdfMoney(item.totalPrice, ''), {
        rightX: PDF_RIGHT_X - 10,
        y: numY,
        size: 9.2,
        font: fontBold,
        color: BRAND_COLORS.textDark,
      });

      y = rowBottomY;
    });

    // 3. Financial Summary Card (Right-Aligned Block)
    y -= 18;
    const summaryWidth = 252;
    const summaryX = PDF_RIGHT_X - summaryWidth;
    const discountNum = Number(data.discount ?? 0);
    const taxNum = Number(data.taxAmount ?? 0);

    ensureSpace(125);

    const drawSummaryLine = (
      label: string,
      value: string,
      options?: {
        highlightBg?: typeof BRAND_COLORS.softIndigo;
        color?: typeof BRAND_COLORS.textDark;
        bold?: boolean;
      },
    ) => {
      const h = options?.highlightBg ? 24 : 18;
      const bottom = y - h;
      if (options?.highlightBg) {
        activePage.drawRectangle({
          x: summaryX,
          y: bottom,
          width: summaryWidth,
          height: h,
          color: options.highlightBg,
          borderColor: BRAND_COLORS.borderLight,
          borderWidth: 0.6,
        });
      }
      const textY = bottom + (options?.highlightBg ? 7.5 : 5);
      activePage.drawText(label, {
        x: summaryX + 10,
        y: textY,
        size: options?.highlightBg ? 9.5 : 8.8,
        font: options?.bold ? fontBold : fontRegular,
        color: options?.color ?? BRAND_COLORS.textMuted,
      });
      drawRightAlignedText(activePage, value, {
        rightX: PDF_RIGHT_X - 10,
        y: textY,
        size: options?.highlightBg ? 10 : 9,
        font: fontBold,
        color: options?.color ?? BRAND_COLORS.textDark,
      });
      y = bottom;
    };

    drawSummaryLine('Subtotal:', formatPdfMoney(data.subtotal, data.currency));
    if (discountNum > 0) {
      drawSummaryLine(
        'Discount:',
        `- ${formatPdfMoney(discountNum, data.currency)}`,
        { color: BRAND_COLORS.crimson },
      );
    }
    if (taxNum > 0) {
      drawSummaryLine('Tax / VAT:', formatPdfMoney(taxNum, data.currency));
    }

    y -= 4;
    drawSummaryLine(
      'TOTAL AGREED COST',
      formatPdfMoney(data.grandTotal, data.currency),
      {
        highlightBg: BRAND_COLORS.softIndigo,
        color: BRAND_COLORS.midnightIndigo,
        bold: true,
      },
    );

    if (data.totalPaid !== undefined && dueNum !== undefined) {
      y -= 3;
      drawSummaryLine(
        'Total Paid To Date:',
        formatPdfMoney(data.totalPaid, data.currency),
        { color: BRAND_COLORS.settledGreen, bold: true },
      );
      drawSummaryLine(
        dueNum <= 0 ? 'REMAINING DUE (SETTLED)' : 'REMAINING BALANCE DUE',
        formatPdfMoney(dueNum, data.currency),
        {
          highlightBg:
            dueNum <= 0 ? BRAND_COLORS.softIndigo : BRAND_COLORS.softCoral,
          color:
            dueNum <= 0 ? BRAND_COLORS.settledGreen : BRAND_COLORS.coralDark,
          bold: true,
        },
      );
    }

    // 4. Installment Payment History
    if (data.payments && data.payments.length > 0) {
      y -= 24;
      ensureSpace(65);

      activePage.drawText('PAYMENT HISTORY (CONFIRMED INSTALLMENTS)', {
        x: PDF_MARGIN_X,
        y,
        size: 9,
        font: fontBold,
        color: BRAND_COLORS.midnightIndigo,
      });
      activePage.drawRectangle({
        x: PDF_MARGIN_X,
        y: y - 4,
        width: 80,
        height: 2,
        color: BRAND_COLORS.sunsetCoral,
      });
      y -= 16;

      for (const p of data.payments.slice(0, 15)) {
        ensureSpace(24);
        const rowH = 20;
        const bottom = y - rowH;
        activePage.drawRectangle({
          x: PDF_MARGIN_X,
          y: bottom,
          width: PDF_CONTENT_WIDTH,
          height: rowH,
          color: BRAND_COLORS.softSurface,
          borderColor: BRAND_COLORS.borderLight,
          borderWidth: 0.5,
        });

        const paidDateStr = new Date(p.paidAt).toISOString().split('T')[0];
        const methodLabel = p.method.replace(/_/g, ' ');
        const notePart = p.note ? ` • ${p.note}` : '';
        const leftDesc =
          wrapPdfLines(
            `${p.receiptNumber}  |  ${paidDateStr}  |  ${methodLabel}${notePart}`,
            fontRegular,
            8.2,
            PDF_CONTENT_WIDTH - 140,
            1,
          )[0] || p.receiptNumber;

        activePage.drawText(leftDesc, {
          x: PDF_MARGIN_X + 10,
          y: bottom + 6.5,
          size: 8.2,
          font: fontRegular,
          color: BRAND_COLORS.textDark,
        });
        drawRightAlignedText(
          activePage,
          formatPdfMoney(p.amount, data.currency),
          {
            rightX: PDF_RIGHT_X - 10,
            y: bottom + 6.5,
            size: 8.4,
            font: fontBold,
            color: BRAND_COLORS.midnightIndigo,
          },
        );
        y = bottom;
      }
    }

    // 5. Terms & Conditions
    y -= 24;
    ensureSpace(55);
    activePage.drawText('TERMS & CONDITIONS', {
      x: PDF_MARGIN_X,
      y,
      size: 9,
      font: fontBold,
      color: BRAND_COLORS.midnightIndigo,
    });
    activePage.drawRectangle({
      x: PDF_MARGIN_X,
      y: y - 4,
      width: 56,
      height: 2,
      color: BRAND_COLORS.sunsetCoral,
    });
    y -= 14;

    const termsWrapped = wrapPdfLines(
      data.termsAndConditions,
      fontRegular,
      8.2,
      PDF_CONTENT_WIDTH,
      10,
    );
    for (const line of termsWrapped) {
      ensureSpace(16);
      activePage.drawText(line, {
        x: PDF_MARGIN_X,
        y,
        size: 8.2,
        font: fontRegular,
        color: BRAND_COLORS.textMuted,
      });
      y -= 11.5;
    }

    // Footer across all pages
    pages.forEach((pg, idx) => {
      drawBrandedFooter(pg, fontRegular, fontBold, {
        agencyName: data.agencyName,
        agencyWebsite: data.agencyWebsite,
        subtitle: 'Official Agency Quotation & Billing Statement',
        pageNumber: idx + 1,
        totalPages: pages.length,
      });
    });

    return pdfDoc.save();
  }
}
