import { Injectable } from '@nestjs/common';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  A4_HEIGHT,
  A4_WIDTH,
  BRAND_COLORS,
  drawBrandedFooter,
  drawBrandedHeader,
  drawRightAlignedText,
  embedBrandLogo,
  formatPdfMoney,
  PDF_CONTENT_WIDTH,
  PDF_MARGIN_X,
  PDF_RIGHT_X,
  sanitizePdfText,
  wrapPdfLines,
} from '../../common/utils/pdf-brand.util.js';

export interface PdfPaymentReceiptData {
  receiptNumber: string;
  paidAt: Date;
  amount: string | number;
  currency: string;
  method: string;
  reference?: string | null;
  note?: string | null;
  quoteNumber: string;
  revision: number;
  totalBilled: string | number;
  totalPaid: string | number;
  dueAmount: string | number;
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  destination?: string | null;
  recordedByName?: string | null;
  agencyName: string;
  agencyAddress?: string | null;
  agencyPhone?: string | null;
  agencyEmail?: string | null;
  agencyWebsite?: string | null;
}

@Injectable()
export class PaymentReceiptPdfService {
  async generateReceiptPdf(data: PdfPaymentReceiptData): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
    const logo = await embedBrandLogo(pdfDoc);

    const paidDateStr = new Date(data.paidAt).toISOString().split('T')[0];
    const dueNum = Math.max(0, Number(data.dueAmount ?? 0));
    const totalBilledNum = Number(data.totalBilled ?? 0);
    const totalPaidNum = Number(data.totalPaid ?? 0);
    const amountNum = Number(data.amount ?? 0);

    const settlementBadge =
      dueNum <= 0
        ? { label: 'PAID IN FULL', tone: 'green' as const }
        : { label: 'PARTIAL PAYMENT', tone: 'gold' as const };

    let y = drawBrandedHeader({
      page,
      fontRegular,
      fontBold,
      fontItalic,
      logo,
      agencyName: data.agencyName,
      agencyAddress: data.agencyAddress,
      agencyPhone: data.agencyPhone,
      agencyEmail: data.agencyEmail,
      agencyWebsite: data.agencyWebsite,
      documentTitle: 'INVOICE & RECEIPT',
      documentNumberLabel: 'Invoice #:',
      documentNumberValue: data.receiptNumber,
      metaSummaryText: `Date: ${paidDateStr}  •  Bill Ref: ${data.quoteNumber} (Rev ${data.revision})`,
      statusBadge: settlementBadge,
    });

    // Two-column Client & Transaction Details Cards
    const colGap = 14;
    const colWidth = (PDF_CONTENT_WIDTH - colGap) / 2;
    const cardHeight = 98;
    const cardBottomY = y - cardHeight;

    // Left Card: Received From
    page.drawRectangle({
      x: PDF_MARGIN_X,
      y: cardBottomY,
      width: colWidth,
      height: cardHeight,
      color: BRAND_COLORS.softSurface,
      borderColor: BRAND_COLORS.borderLight,
      borderWidth: 0.7,
    });
    page.drawRectangle({
      x: PDF_MARGIN_X,
      y: y - 2.5,
      width: colWidth,
      height: 2.5,
      color: BRAND_COLORS.midnightIndigo,
    });

    let leftCardY = y - 17;
    page.drawText('ISSUED TO / RECEIVED FROM', {
      x: PDF_MARGIN_X + 12,
      y: leftCardY,
      size: 7.8,
      font: fontBold,
      color: BRAND_COLORS.coralDark,
    });
    leftCardY -= 16;

    const customerNameLines = wrapPdfLines(
      data.customerName,
      fontBold,
      11.5,
      colWidth - 24,
      1,
    );
    page.drawText(customerNameLines[0] || 'Valued Client', {
      x: PDF_MARGIN_X + 12,
      y: leftCardY,
      size: 11.5,
      font: fontBold,
      color: BRAND_COLORS.textDark,
    });
    leftCardY -= 14;

    const customerContact = [data.customerPhone, data.customerEmail]
      .filter(Boolean)
      .join('  •  ');
    if (customerContact) {
      const contactLines = wrapPdfLines(
        customerContact,
        fontRegular,
        8.5,
        colWidth - 24,
        2,
      );
      for (const line of contactLines) {
        page.drawText(line, {
          x: PDF_MARGIN_X + 12,
          y: leftCardY,
          size: 8.5,
          font: fontRegular,
          color: BRAND_COLORS.textMuted,
        });
        leftCardY -= 11;
      }
    }

    if (data.destination) {
      const destLines = wrapPdfLines(
        `Service: ${data.destination}`,
        fontRegular,
        8.5,
        colWidth - 24,
        2,
      );
      for (const line of destLines) {
        page.drawText(line, {
          x: PDF_MARGIN_X + 12,
          y: leftCardY,
          size: 8.5,
          font: fontBold,
          color: BRAND_COLORS.midnightIndigo,
        });
        leftCardY -= 11;
      }
    }

    // Right Card: Transaction Details
    const rightCardX = PDF_MARGIN_X + colWidth + colGap;
    page.drawRectangle({
      x: rightCardX,
      y: cardBottomY,
      width: colWidth,
      height: cardHeight,
      color: BRAND_COLORS.softSurface,
      borderColor: BRAND_COLORS.borderLight,
      borderWidth: 0.7,
    });
    page.drawRectangle({
      x: rightCardX,
      y: y - 2.5,
      width: colWidth,
      height: 2.5,
      color: BRAND_COLORS.sunsetCoral,
    });

    let rightCardY = y - 17;
    page.drawText('PAYMENT DETAILS', {
      x: rightCardX + 12,
      y: rightCardY,
      size: 7.8,
      font: fontBold,
      color: BRAND_COLORS.coralDark,
    });
    rightCardY -= 16;

    const txRows: Array<[string, string]> = [
      ['Payment Method:', data.method.replace(/_/g, ' ')],
      ['Reference / TrxID:', data.reference?.trim() || 'Direct Office Desk'],
      [
        'Recorded By:',
        data.recordedByName?.trim() || 'Authorized Agency Staff',
      ],
      ['Status:', 'CONFIRMED'],
    ];

    for (const [k, v] of txRows) {
      page.drawText(k, {
        x: rightCardX + 12,
        y: rightCardY,
        size: 8.5,
        font: fontRegular,
        color: BRAND_COLORS.textMuted,
      });
      const clipped =
        wrapPdfLines(v, fontBold, 8.5, colWidth - 115, 1)[0] || '';
      drawRightAlignedText(page, clipped, {
        rightX: rightCardX + colWidth - 12,
        y: rightCardY,
        size: 8.5,
        font: fontBold,
        color:
          k === 'Status:' ? BRAND_COLORS.settledGreen : BRAND_COLORS.textDark,
      });
      rightCardY -= 14;
    }

    y = cardBottomY - 22;

    // Hero Installment Payment Box
    const noteLines = data.note
      ? wrapPdfLines(
          `Note: ${data.note}`,
          fontRegular,
          8.8,
          PDF_CONTENT_WIDTH - 36,
          2,
        )
      : [];
    const heroHeight =
      78 + (noteLines.length > 0 ? noteLines.length * 12 + 8 : 0);
    const heroBottomY = y - heroHeight;

    page.drawRectangle({
      x: PDF_MARGIN_X,
      y: heroBottomY,
      width: PDF_CONTENT_WIDTH,
      height: heroHeight,
      color: BRAND_COLORS.softIndigo,
      borderColor: BRAND_COLORS.midnightIndigo,
      borderWidth: 0.8,
    });
    page.drawRectangle({
      x: PDF_MARGIN_X,
      y: heroBottomY,
      width: 5,
      height: heroHeight,
      color: BRAND_COLORS.sunsetCoral,
    });

    page.drawText('AMOUNT RECEIVED THIS INSTALLMENT', {
      x: PDF_MARGIN_X + 18,
      y: y - 19,
      size: 8.4,
      font: fontBold,
      color: BRAND_COLORS.coralDark,
    });

    page.drawText(formatPdfMoney(amountNum, data.currency), {
      x: PDF_MARGIN_X + 18,
      y: y - 47,
      size: 21.5,
      font: fontBold,
      color: BRAND_COLORS.midnightIndigo,
    });

    const confirmLabel = 'CONFIRMED';
    const confirmLabelWidth = fontBold.widthOfTextAtSize(confirmLabel, 8);
    const confirmBadgeWidth = confirmLabelWidth + 28;
    const confirmBadgeX = PDF_RIGHT_X - confirmBadgeWidth - 14;
    page.drawRectangle({
      x: confirmBadgeX,
      y: y - 34,
      width: confirmBadgeWidth,
      height: 18,
      color: BRAND_COLORS.settledGreen,
    });
    page.drawText(confirmLabel, {
      x: confirmBadgeX + (confirmBadgeWidth - confirmLabelWidth) / 2,
      y: y - 28,
      size: 8,
      font: fontBold,
      color: BRAND_COLORS.white,
    });

    drawRightAlignedText(page, `Received on ${paidDateStr}`, {
      rightX: PDF_RIGHT_X - 14,
      y: y - 50,
      size: 8.4,
      font: fontRegular,
      color: BRAND_COLORS.textMuted,
    });

    if (noteLines.length > 0) {
      let noteY = y - 70;
      page.drawLine({
        start: { x: PDF_MARGIN_X + 18, y: noteY + 8 },
        end: { x: PDF_RIGHT_X - 14, y: noteY + 8 },
        thickness: 0.5,
        color: BRAND_COLORS.borderLight,
      });
      for (const line of noteLines) {
        page.drawText(line, {
          x: PDF_MARGIN_X + 18,
          y: noteY - 2,
          size: 8.8,
          font: fontRegular,
          color: BRAND_COLORS.textDark,
        });
        noteY -= 12;
      }
    }

    y = heroBottomY - 28;

    // Account Balance Summary Table
    page.drawText('ACCOUNT BALANCE SUMMARY', {
      x: PDF_MARGIN_X,
      y,
      size: 9.5,
      font: fontBold,
      color: BRAND_COLORS.midnightIndigo,
    });
    page.drawRectangle({
      x: PDF_MARGIN_X,
      y: y - 5,
      width: 72,
      height: 2,
      color: BRAND_COLORS.sunsetCoral,
    });
    y -= 20;

    const summaryRows: Array<{
      label: string;
      value: string;
      bg: typeof BRAND_COLORS.white;
      labelColor: typeof BRAND_COLORS.textDark;
      valueColor: typeof BRAND_COLORS.textDark;
      bold?: boolean;
    }> = [
      {
        label: 'Total Agreed Cost',
        value: formatPdfMoney(totalBilledNum, data.currency),
        bg: BRAND_COLORS.white,
        labelColor: BRAND_COLORS.textMuted,
        valueColor: BRAND_COLORS.textDark,
      },
      {
        label: 'Total Paid To Date (Confirmed Installments)',
        value: formatPdfMoney(totalPaidNum, data.currency),
        bg: BRAND_COLORS.softSurface,
        labelColor: BRAND_COLORS.midnightIndigo,
        valueColor: BRAND_COLORS.settledGreen,
        bold: true,
      },
      {
        label:
          dueNum <= 0
            ? 'Remaining Balance Due (Settled)'
            : 'Remaining Balance Due',
        value: formatPdfMoney(dueNum, data.currency),
        bg: dueNum <= 0 ? BRAND_COLORS.softIndigo : BRAND_COLORS.softCoral,
        labelColor:
          dueNum <= 0 ? BRAND_COLORS.midnightIndigo : BRAND_COLORS.coralDark,
        valueColor:
          dueNum <= 0 ? BRAND_COLORS.settledGreen : BRAND_COLORS.coralDark,
        bold: true,
      },
    ];

    const rowHeight = 28;
    for (const row of summaryRows) {
      const rowBottom = y - rowHeight;
      page.drawRectangle({
        x: PDF_MARGIN_X,
        y: rowBottom,
        width: PDF_CONTENT_WIDTH,
        height: rowHeight,
        color: row.bg,
        borderColor: BRAND_COLORS.borderLight,
        borderWidth: 0.6,
      });

      page.drawText(row.label, {
        x: PDF_MARGIN_X + 14,
        y: rowBottom + 10,
        size: row.bold ? 9.5 : 9.2,
        font: row.bold ? fontBold : fontRegular,
        color: row.labelColor,
      });
      drawRightAlignedText(page, row.value, {
        rightX: PDF_RIGHT_X - 14,
        y: rowBottom + 10,
        size: row.bold ? 10 : 9.5,
        font: fontBold,
        color: row.valueColor,
      });

      y = rowBottom;
    }

    // Verification Note & Official Authorization Strip
    y -= 34;
    const noticeText = sanitizePdfText(
      `This official invoice & payment receipt is issued electronically by ${data.agencyName} for invoice ${data.receiptNumber}.`,
      fontRegular,
    );
    const noticeLines = wrapPdfLines(noticeText, fontRegular, 8.3, 300, 3);
    let noticeY = y;
    for (const line of noticeLines) {
      page.drawText(line, {
        x: PDF_MARGIN_X,
        y: noticeY,
        size: 8.3,
        font: fontRegular,
        color: BRAND_COLORS.textMuted,
      });
      noticeY -= 11.5;
    }

    page.drawLine({
      start: { x: PDF_RIGHT_X - 175, y: y - 14 },
      end: { x: PDF_RIGHT_X, y: y - 14 },
      thickness: 0.8,
      color: BRAND_COLORS.midnightIndigo,
    });
    drawRightAlignedText(
      page,
      `Authorized Accounts Desk • ${data.agencyName}`,
      {
        rightX: PDF_RIGHT_X,
        y: y - 26,
        size: 8,
        font: fontBold,
        color: BRAND_COLORS.midnightIndigo,
      },
    );

    drawBrandedFooter(page, fontRegular, fontBold, {
      agencyName: data.agencyName,
      agencyWebsite: data.agencyWebsite,
      subtitle: 'Official Payment Invoice & Receipt',
      pageNumber: 1,
      totalPages: 1,
    });

    return pdfDoc.save();
  }
}
