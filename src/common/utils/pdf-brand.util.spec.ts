import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  formatPdfMoney,
  loadBrandLogoBytes,
  sanitizePdfText,
} from './pdf-brand.util.js';
import { PaymentReceiptPdfService } from '../../modules/payments/payment-receipt-pdf.service.js';
import { QuotationPdfService } from '../../modules/quotations/quotation-pdf.service.js';

describe('Branded PDF Generators & Helpers', () => {
  it('loads the agency PDF logo bytes cleanly (JPEG or PNG)', () => {
    const bytes = loadBrandLogoBytes();
    expect(bytes).not.toBeNull();
    expect(bytes!.length).toBeGreaterThan(1000);
    const isPng =
      bytes![0] === 0x89 &&
      bytes![1] === 0x50 &&
      bytes![2] === 0x4e &&
      bytes![3] === 0x47;
    const isJpg =
      bytes![0] === 0xff && bytes![1] === 0xd8 && bytes![2] === 0xff;
    expect(isPng || isJpg).toBe(true);
  });

  it('sanitizes unsupported Unicode symbols and formats currency safely', () => {
    expect(sanitizePdfText('Total ৳15,000 → Paid ✓')).toBe(
      'Total BDT 15,000 -> Paid OK',
    );
    expect(formatPdfMoney(15000, 'BDT')).toBe('15,000.00 BDT');
  });

  it('generates a valid branded Invoice & Receipt PDF with embedded logo', async () => {
    const service = new PaymentReceiptPdfService();
    const bytes = await service.generateReceiptPdf({
      receiptNumber: 'PAY-202612-0001',
      paidAt: new Date('2026-12-01T12:00:00Z'),
      amount: 5000,
      currency: 'BDT',
      method: 'BKASH',
      reference: 'TRX-89421',
      note: '1st installment ৳5,000 received via bKash merchant',
      quoteNumber: 'Q-202612-0001',
      revision: 1,
      totalBilled: 15000,
      totalPaid: 5000,
      dueAmount: 10000,
      customerName: 'Mahmudul Hasan',
      customerPhone: '01700000000',
      customerEmail: 'client@example.com',
      destination: 'Romania Work Permit Assistance',
      recordedByName: 'Agency Admin',
      agencyName: 'Daily Fly Travel & Tours',
      agencyAddress:
        'Feni Center, 5th floor, Lift (4), Post Office Road, Feni, Bangladesh, 3900',
      agencyPhone: '01355-289399',
      agencyEmail: 'dailyflytraveltours@gmail.com',
      agencyWebsite: 'daily-fly.com',
    });

    const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
    expect(header).toBe('%PDF-');
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it('generates a valid branded Billing Statement / Quotation PDF with payment history', async () => {
    const service = new QuotationPdfService();
    const bytes = await service.generatePdf({
      quoteNumber: 'Q-202612-0001',
      revision: 1,
      status: 'APPROVED',
      currency: 'BDT',
      subtotal: 45000,
      discount: 2000,
      taxAmount: 0,
      grandTotal: 43000,
      totalPaid: 15000,
      dueAmount: 28000,
      paymentStatus: 'PARTIAL',
      payments: [
        {
          receiptNumber: 'PAY-202612-0001',
          paidAt: new Date('2026-12-01T10:00:00Z'),
          method: 'BANK_TRANSFER',
          amount: 15000,
          note: 'Initial booking deposit',
        },
      ],
      createdAt: new Date('2026-12-01T09:00:00Z'),
      validUntil: new Date('2026-12-08T09:00:00Z'),
      termsAndConditions:
        '1. Valid for 7 days.\n2. Embassy decisions remain at sole authority discretion.',
      customerName: 'Tanvir Ahmed',
      customerPhone: '01800000000',
      destination: 'Canada Visitor Visa (TRV) Assistance',
      agencyName: 'Daily Fly Travel & Tours',
      agencyAddress:
        'Feni Center, 5th floor, Lift (4), Post Office Road, Feni, Bangladesh',
      agencyPhone: '01355-289399',
      agencyEmail: 'dailyflytraveltours@gmail.com',
      agencyWebsite: 'www.daily-fly.com',
      approvedByName: 'Agency Admin',
      approvedAt: new Date('2026-12-01T09:30:00Z'),
      items: [
        {
          title: 'Canada Visitor Visa (TRV) File & Consultation',
          description: 'Document audit, portal preparation, and SOP review',
          quantity: 1,
          unitPrice: 45000,
          totalPrice: 45000,
        },
      ],
    });

    const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
    expect(header).toBe('%PDF-');
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});
