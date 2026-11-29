import { Injectable } from '@nestjs/common';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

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
}

@Injectable()
export class PaymentReceiptPdfService {
  async generateReceiptPdf(data: PdfPaymentReceiptData): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const { width, height } = page.getSize();

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const primaryColor = rgb(0.04, 0.23, 0.14);
    const textColor = rgb(0.15, 0.15, 0.15);
    const mutedColor = rgb(0.42, 0.45, 0.48);
    const lightBg = rgb(0.95, 0.97, 0.96);

    let y = height - 50;

    page.drawText(data.agencyName, {
      x: 50,
      y,
      size: 19,
      font: fontBold,
      color: primaryColor,
    });
    page.drawText('INVOICE & RECEIPT', {
      x: width - 210,
      y,
      size: 16,
      font: fontBold,
      color: primaryColor,
    });

    y -= 18;
    if (data.agencyAddress) {
      page.drawText(data.agencyAddress, {
        x: 50,
        y,
        size: 9,
        font: fontRegular,
        color: mutedColor,
      });
    }
    page.drawText(`Invoice #: ${data.receiptNumber}`, {
      x: width - 210,
      y,
      size: 10,
      font: fontBold,
      color: textColor,
    });

    y -= 14;
    const contactText = [data.agencyPhone, data.agencyEmail]
      .filter(Boolean)
      .join(' | ');
    if (contactText) {
      page.drawText(contactText, {
        x: 50,
        y,
        size: 9,
        font: fontRegular,
        color: mutedColor,
      });
    }
    const paidDateStr = new Date(data.paidAt).toISOString().split('T')[0];
    page.drawText(`Date: ${paidDateStr}`, {
      x: width - 210,
      y,
      size: 9,
      font: fontRegular,
      color: mutedColor,
    });

    y -= 14;
    page.drawText(`Bill Ref: ${data.quoteNumber} (Rev ${data.revision})`, {
      x: width - 210,
      y,
      size: 9,
      font: fontRegular,
      color: mutedColor,
    });

    y -= 20;
    page.drawLine({
      start: { x: 50, y },
      end: { x: width - 50, y },
      thickness: 1,
      color: rgb(0.85, 0.87, 0.86),
    });

    y -= 26;
    page.drawText('RECEIVED FROM:', {
      x: 50,
      y,
      size: 9,
      font: fontBold,
      color: primaryColor,
    });
    y -= 16;
    page.drawText(data.customerName, {
      x: 50,
      y,
      size: 12,
      font: fontBold,
      color: textColor,
    });

    const customerContact = [data.customerPhone, data.customerEmail]
      .filter(Boolean)
      .join(' | ');
    if (customerContact) {
      y -= 14;
      page.drawText(customerContact, {
        x: 50,
        y,
        size: 9,
        font: fontRegular,
        color: mutedColor,
      });
    }
    if (data.destination) {
      y -= 14;
      page.drawText(`Service / Destination: ${data.destination}`, {
        x: 50,
        y,
        size: 9,
        font: fontRegular,
        color: textColor,
      });
    }

    y -= 30;
    page.drawRectangle({
      x: 50,
      y: y - 58,
      width: width - 100,
      height: 76,
      color: lightBg,
    });

    page.drawText('AMOUNT RECEIVED THIS INSTALLMENT', {
      x: 68,
      y: y - 2,
      size: 9,
      font: fontBold,
      color: mutedColor,
    });
    page.drawText(`${Number(data.amount).toFixed(2)} ${data.currency}`, {
      x: 68,
      y: y - 26,
      size: 20,
      font: fontBold,
      color: primaryColor,
    });
    page.drawText(`Method: ${data.method.replace(/_/g, ' ')}`, {
      x: 340,
      y: y - 10,
      size: 10,
      font: fontBold,
      color: textColor,
    });
    if (data.reference) {
      page.drawText(`Ref / TrxID: ${data.reference.slice(0, 32)}`, {
        x: 340,
        y: y - 26,
        size: 9,
        font: fontRegular,
        color: mutedColor,
      });
    }
    if (data.note) {
      page.drawText(`Note: ${data.note.slice(0, 68)}`, {
        x: 68,
        y: y - 46,
        size: 9,
        font: fontRegular,
        color: textColor,
      });
    }

    y -= 86;
    page.drawText('ACCOUNT BALANCE SUMMARY', {
      x: 50,
      y,
      size: 10,
      font: fontBold,
      color: primaryColor,
    });
    y -= 18;

    const rows: Array<[string, string, boolean]> = [
      [
        'Total Agreed Bill:',
        `${Number(data.totalBilled).toFixed(2)} ${data.currency}`,
        false,
      ],
      [
        'Total Paid To Date:',
        `${Number(data.totalPaid).toFixed(2)} ${data.currency}`,
        false,
      ],
      [
        'Remaining Balance Due:',
        `${Number(data.dueAmount).toFixed(2)} ${data.currency}`,
        true,
      ],
    ];

    for (const [label, val, highlight] of rows) {
      page.drawText(label, {
        x: 50,
        y,
        size: highlight ? 11 : 10,
        font: highlight ? fontBold : fontRegular,
        color: highlight ? primaryColor : mutedColor,
      });
      page.drawText(val, {
        x: 260,
        y,
        size: highlight ? 11 : 10,
        font: fontBold,
        color: highlight ? primaryColor : textColor,
      });
      y -= 18;
    }

    y -= 16;
    page.drawText(
      `Recorded By: ${data.recordedByName || 'Authorized Agency Staff'}`,
      {
        x: 50,
        y,
        size: 9,
        font: fontRegular,
        color: mutedColor,
      },
    );

    page.drawText(
      'Official Payment Receipt — Generated electronically for customer records',
      {
        x: width / 2 - 140,
        y: 25,
        size: 8,
        font: fontRegular,
        color: mutedColor,
      },
    );

    return pdfDoc.save();
  }
}
