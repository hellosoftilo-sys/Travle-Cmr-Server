import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import { PaymentReceiptPdfService } from './payment-receipt-pdf.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  PaymentMethod,
  PaymentStatus,
  QuotationStatus,
} from '../../generated/prisma/client.js';

describe('PaymentsService', () => {
  let service: PaymentsService;
  let prismaMock: any;
  let receiptPdfMock: any;

  beforeEach(() => {
    prismaMock = {
      lead: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        updateMany: vi.fn(),
        findMany: vi.fn(),
      },
      quotation: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
      },
      payment: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        count: vi.fn(),
      },
      agencySettings: {
        findFirst: vi.fn(),
      },
      auditLog: {
        create: vi.fn(),
      },
      $transaction: vi.fn((cb: any) => cb(prismaMock)),
    };
    receiptPdfMock = {
      generateReceiptPdf: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
    };
    service = new PaymentsService(
      prismaMock as unknown as PrismaService,
      receiptPdfMock as unknown as PaymentReceiptPdfService,
    );
  });

  it('records multiple partial installments and computes remaining due accurately', async () => {
    prismaMock.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      customerName: 'Hasan',
      trackingCode: 'WP-100001',
    });
    prismaMock.quotation.findMany.mockResolvedValue([
      {
        id: 'quote-1',
        quoteNumber: 'Q-202611-0001',
        revision: 1,
        status: QuotationStatus.APPROVED,
        grandTotal: 100000,
        currency: 'BDT',
        approvedAt: new Date('2026-11-28T10:00:00Z'),
      },
    ]);
    prismaMock.payment.findMany.mockResolvedValue([
      { amount: 30000, status: PaymentStatus.CONFIRMED, currency: 'BDT' },
    ]);
    prismaMock.payment.findFirst.mockResolvedValue({
      receiptNumber: 'PAY-202611-0001',
    });
    prismaMock.payment.create.mockResolvedValue({
      id: 'pay-2',
      receiptNumber: 'PAY-202611-0002',
      leadId: 'lead-1',
      quotationId: 'quote-1',
      amount: 45000,
      currency: 'BDT',
      method: PaymentMethod.BKASH,
      status: PaymentStatus.CONFIRMED,
    });

    const result = await service.createForLead(
      'lead-1',
      {
        amount: 45000,
        method: PaymentMethod.BKASH,
        reference: 'TRX123',
        note: '2nd installment',
      },
      'staff-1',
    );

    const now = new Date();
    const expectedYm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

    expect(prismaMock.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          receiptNumber: `PAY-${expectedYm}-0002`,
          amount: 45000,
          method: PaymentMethod.BKASH,
          status: PaymentStatus.CONFIRMED,
        }),
      }),
    );
    expect(result.financialSummary).toEqual(
      expect.objectContaining({
        totalBilled: 100000,
        totalPaid: 75000,
        dueAmount: 25000,
        paymentStatus: 'PARTIAL',
      }),
    );
  });

  it('blocks overpayment exceeding remaining due balance', async () => {
    prismaMock.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      customerName: 'Hasan',
    });
    prismaMock.quotation.findMany.mockResolvedValue([
      {
        id: 'quote-1',
        quoteNumber: 'Q-202611-0001',
        revision: 1,
        status: QuotationStatus.APPROVED,
        grandTotal: 100000,
        currency: 'BDT',
      },
    ]);
    prismaMock.payment.findMany.mockResolvedValue([
      { amount: 80000, status: PaymentStatus.CONFIRMED, currency: 'BDT' },
    ]);

    await expect(
      service.createForLead(
        'lead-1',
        { amount: 25000, method: PaymentMethod.CASH },
        'staff-1',
      ),
    ).rejects.toThrow(ConflictException);
    expect(prismaMock.payment.create).not.toHaveBeenCalled();
  });

  it('rejects payment when no approved bill/quotation exists and no total cost is set on the lead', async () => {
    prismaMock.lead.findFirst.mockResolvedValue({
      id: 'lead-no-quote',
      customerName: 'Karim',
      budget: null,
      visaService: null,
    });
    prismaMock.quotation.findMany.mockResolvedValue([]);

    await expect(
      service.createForLead(
        'lead-no-quote',
        { amount: 10000, method: PaymentMethod.CASH },
        'staff-1',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('auto-creates bill from lead VisaService total cost on first payment without manual quotation step', async () => {
    prismaMock.lead.findFirst.mockResolvedValue({
      id: 'lead-auto',
      customerName: 'Rafiq',
      trackingCode: 'SV-112233',
      travelerCount: 1,
      budget: 15000,
      visaService: {
        id: 'vs-1',
        title: 'Canada Visitor Visa',
        agencyServiceFee: 15000,
        currency: 'BDT',
        country: { name: 'Canada' },
      },
    });
    prismaMock.quotation.findMany.mockResolvedValue([]);
    prismaMock.quotation.findFirst.mockResolvedValue(null);
    prismaMock.quotation.create.mockResolvedValue({
      id: 'q-auto-1',
      quoteNumber: 'Q-202611-0001',
      revision: 1,
      status: QuotationStatus.APPROVED,
      grandTotal: 15000,
      currency: 'BDT',
    });
    prismaMock.payment.findMany.mockResolvedValue([]);
    prismaMock.payment.findFirst.mockResolvedValue(null);
    prismaMock.payment.create.mockResolvedValue({
      id: 'pay-auto-1',
      receiptNumber: 'PAY-202611-0001',
      leadId: 'lead-auto',
      quotationId: 'q-auto-1',
      amount: 5000,
      currency: 'BDT',
      method: PaymentMethod.CASH,
      status: PaymentStatus.CONFIRMED,
    });

    const res = await service.createForLead(
      'lead-auto',
      { amount: 5000, method: PaymentMethod.CASH },
      'staff-1',
    );

    expect(prismaMock.quotation.create).toHaveBeenCalledTimes(1);
    expect(res.financialSummary).toEqual(
      expect.objectContaining({
        totalBilled: 15000,
        totalPaid: 5000,
        dueAmount: 10000,
        paymentStatus: 'PARTIAL',
      }),
    );
  });

  it('voids a payment with audit trail and restores due balance', async () => {
    prismaMock.payment.findUnique.mockResolvedValue({
      id: 'pay-1',
      leadId: 'lead-1',
      quotationId: 'quote-1',
      receiptNumber: 'PAY-202611-0001',
      amount: 30000,
      currency: 'BDT',
      status: PaymentStatus.CONFIRMED,
    });
    prismaMock.payment.update.mockResolvedValue({
      id: 'pay-1',
      status: PaymentStatus.VOID,
      voidReason: 'Entered wrong amount',
    });
    prismaMock.quotation.findMany.mockResolvedValue([
      {
        id: 'quote-1',
        quoteNumber: 'Q-202611-0001',
        revision: 1,
        grandTotal: 100000,
        currency: 'BDT',
      },
    ]);
    prismaMock.payment.findMany.mockResolvedValue([]);

    const res = await service.voidPayment(
      'pay-1',
      'Entered wrong amount',
      'admin-1',
    );

    expect(res.payment.status).toBe(PaymentStatus.VOID);
    expect(res.financialSummary.dueAmount).toBe(100000);
    expect(res.financialSummary.paymentStatus).toBe('UNPAID');
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'PAYMENT_VOIDED',
          entityId: 'pay-1',
        }),
      }),
    );
  });

  it('rejects receipt PDF download for voided payment and missing lead payment list', async () => {
    prismaMock.payment.findUnique.mockResolvedValue({
      id: 'pay-void',
      status: PaymentStatus.VOID,
    });
    await expect(service.generateReceiptPdf('pay-void')).rejects.toThrow(
      BadRequestException,
    );

    prismaMock.lead.findFirst.mockResolvedValue(null);
    await expect(service.findByLead('missing-lead')).rejects.toThrow(
      NotFoundException,
    );
  });
});
