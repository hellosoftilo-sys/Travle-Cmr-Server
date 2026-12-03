import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  PaymentMethod,
  PaymentStatus,
  Prisma,
  QuotationStatus,
} from '../../generated/prisma/client.js';
import {
  buildPrismaQuery,
  createPaginatedResponse,
} from '../../common/utils/query-builder.util.js';
import { computeLeadFinancialSummary } from '../../common/utils/finance.util.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import {
  PAYMENT_ALLOWED_SORT_FIELDS,
  PAYMENT_SEARCHABLE_FIELDS,
  PaymentQueryDto,
} from './dto/payment-query.dto.js';
import { PaymentReceiptPdfService } from './payment-receipt-pdf.service.js';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly receiptPdfService: PaymentReceiptPdfService,
  ) {}

  private async generateNextReceiptNumber(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const datePrefix = new Date().toISOString().slice(0, 7).replace('-', '');
    const prefix = `PAY-${datePrefix}-`;
    const latest = await tx.payment.findFirst({
      where: {
        receiptNumber: { startsWith: prefix },
      },
      orderBy: { receiptNumber: 'desc' },
      select: { receiptNumber: true },
    });

    let nextSeq = 1;
    if (latest?.receiptNumber) {
      const tail = Number(latest.receiptNumber.slice(prefix.length));
      if (Number.isFinite(tail) && tail >= 1) {
        nextSeq = tail + 1;
      }
    }

    return `${prefix}${String(nextSeq).padStart(4, '0')}`;
  }

  private async generateNextQuoteNumber(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const datePrefix = new Date().toISOString().slice(0, 7).replace('-', '');
    const prefix = `Q-${datePrefix}-`;
    const latest = await tx.quotation.findFirst({
      where: { quoteNumber: { startsWith: prefix } },
      orderBy: { quoteNumber: 'desc' },
      select: { quoteNumber: true },
    });

    let nextSeq = 1;
    if (latest?.quoteNumber) {
      const tail = Number(latest.quoteNumber.slice(prefix.length));
      if (Number.isFinite(tail) && tail >= 1) {
        nextSeq = tail + 1;
      }
    }

    return `${prefix}${String(nextSeq).padStart(4, '0')}`;
  }

  async createForLead(
    leadId: string,
    dto: CreatePaymentDto,
    recorderId: string,
  ) {
    const amountDec = new Decimal(dto.amount).toDecimalPlaces(2);
    if (amountDec.lessThanOrEqualTo(0)) {
      throw new BadRequestException('Payment amount must be greater than 0');
    }

    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { id: leadId, deletedAt: null },
        select: {
          id: true,
          customerName: true,
          trackingCode: true,
          destination: true,
          travelerCount: true,
          budget: true,
          metadata: true,
          visaService: {
            select: {
              id: true,
              title: true,
              agencyServiceFee: true,
              currency: true,
              country: { select: { name: true } },
            },
          },
        },
      });

      if (!lead) {
        throw new NotFoundException(`Lead with ID ${leadId} not found`);
      }

      // Serialize concurrent payment entries on the same lead row
      await tx.lead.updateMany({
        where: { id: leadId },
        data: { updatedAt: new Date() },
      });

      const approvedQuotes = await tx.quotation.findMany({
        where: {
          leadId,
          status: QuotationStatus.APPROVED,
        },
        orderBy: [
          { approvedAt: 'desc' },
          { revision: 'desc' },
          { createdAt: 'desc' },
        ],
      });

      let targetQuote = approvedQuotes[0];
      if (dto.quotationId) {
        const matched = approvedQuotes.find((q) => q.id === dto.quotationId);
        if (!matched) {
          const existsOther = await tx.quotation.findFirst({
            where: { id: dto.quotationId, leadId },
            select: { id: true, status: true },
          });
          if (!existsOther) {
            throw new NotFoundException(
              `Quotation ${dto.quotationId} not found for this lead`,
            );
          }
          throw new ConflictException(
            'Payments can only be recorded against an APPROVED quotation/bill',
          );
        }
        targetQuote = matched;
      }

      // Auto-create & approve the underlying bill from the Lead's selected service/cost if none exists yet
      if (!targetQuote) {
        const paxCount = Math.max(1, lead.travelerCount ?? 1);
        const catalogRate =
          lead.visaService?.agencyServiceFee !== null &&
          lead.visaService?.agencyServiceFee !== undefined
            ? new Decimal(String(lead.visaService.agencyServiceFee))
            : null;
        const leadBudget =
          lead.budget !== null && lead.budget !== undefined
            ? new Decimal(String(lead.budget))
            : null;
        const explicitTotal =
          dto.totalCost !== undefined && dto.totalCost > 0
            ? new Decimal(dto.totalCost)
            : null;

        let autoTotalDec: Decimal | null = null;
        if (catalogRate && catalogRate.greaterThan(0)) {
          autoTotalDec = catalogRate.times(paxCount).toDecimalPlaces(2);
        } else if (leadBudget && leadBudget.greaterThan(0)) {
          autoTotalDec = leadBudget.toDecimalPlaces(2);
        } else if (explicitTotal) {
          autoTotalDec = explicitTotal.toDecimalPlaces(2);
        }

        if (!autoTotalDec || autoTotalDec.lessThanOrEqualTo(0)) {
          throw new ConflictException(
            'No total cost set on this file yet. Enter Total Cost before recording payment.',
          );
        }

        const settings = await tx.agencySettings.findFirst();
        const billCurrency =
          lead.visaService?.currency || settings?.defaultCurrency || 'BDT';
        const quoteNumber = await this.generateNextQuoteNumber(tx);

        const rawMeta =
          lead.metadata && typeof lead.metadata === 'object'
            ? (lead.metadata as Record<string, unknown>)
            : {};
        const metaPkgTitle =
          typeof rawMeta['packageTitle'] === 'string'
            ? rawMeta['packageTitle']
            : null;
        const itemTitle = lead.visaService?.title
          ? `${lead.visaService.title}${lead.visaService.country?.name ? ` (${lead.visaService.country.name})` : ''}`
          : metaPkgTitle || `${lead.destination || 'Travel & Visa'} Service`;

        const useCatalogPerUnit = Boolean(
          catalogRate && catalogRate.greaterThan(0),
        );
        const itemQty = useCatalogPerUnit ? paxCount : 1;
        const itemUnitPrice = useCatalogPerUnit
          ? catalogRate!.toDecimalPlaces(2).toNumber()
          : autoTotalDec.toNumber();

        targetQuote = await tx.quotation.create({
          data: {
            leadId,
            quoteNumber,
            revision: 1,
            status: QuotationStatus.APPROVED,
            currency: billCurrency,
            subtotal: autoTotalDec.toNumber(),
            discount: 0,
            taxAmount: 0,
            grandTotal: autoTotalDec.toNumber(),
            validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            termsAndConditions:
              settings?.quotationTerms ||
              'Standard agency payment terms apply.',
            createdById: recorderId,
            approvedById: recorderId,
            approvedAt: new Date(),
            items: {
              create: [
                {
                  title: itemTitle,
                  quantity: itemQty,
                  unitPrice: itemUnitPrice,
                  totalPrice: autoTotalDec.toNumber(),
                  currency: billCurrency,
                  orderIndex: 0,
                },
              ],
            },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: recorderId,
            action: 'QUOTATION_AUTO_APPROVED_ON_PAYMENT',
            entityType: 'Quotation',
            entityId: targetQuote.id,
            metadata: {
              leadId,
              quoteNumber,
              grandTotal: autoTotalDec.toNumber(),
              currency: billCurrency,
            },
          },
        });
      }

      const existingPayments = await tx.payment.findMany({
        where: {
          leadId,
          status: PaymentStatus.CONFIRMED,
        },
        select: {
          amount: true,
          status: true,
          currency: true,
        },
      });

      const currentSummary = computeLeadFinancialSummary({
        approvedQuotations: [targetQuote],
        payments: existingPayments,
      });

      const dueDec = new Decimal(currentSummary.dueAmount);
      if (dueDec.lessThanOrEqualTo(0)) {
        throw new ConflictException(
          'This bill is already fully paid (0 due remaining)',
        );
      }

      if (amountDec.greaterThan(dueDec)) {
        throw new ConflictException(
          `Overpayment blocked: amount (${amountDec.toFixed(2)}) exceeds remaining due (${dueDec.toFixed(2)} ${targetQuote.currency})`,
        );
      }

      const receiptNumber = await this.generateNextReceiptNumber(tx);
      const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();

      const payment = await tx.payment.create({
        data: {
          receiptNumber,
          leadId,
          quotationId: targetQuote.id,
          amount: amountDec.toNumber(),
          currency: targetQuote.currency,
          method: dto.method ?? PaymentMethod.CASH,
          reference: dto.reference?.trim() || null,
          note: dto.note?.trim() || null,
          paidAt,
          status: PaymentStatus.CONFIRMED,
          recordedById: recorderId,
        },
        include: {
          quotation: {
            select: {
              id: true,
              quoteNumber: true,
              revision: true,
              grandTotal: true,
              currency: true,
            },
          },
          recordedBy: {
            select: { id: true, name: true, email: true },
          },
        },
      });

      const updatedSummary = computeLeadFinancialSummary({
        approvedQuotations: [targetQuote],
        payments: [...existingPayments, payment],
      });

      await tx.auditLog.create({
        data: {
          actorId: recorderId,
          action: 'PAYMENT_RECORDED',
          entityType: 'Payment',
          entityId: payment.id,
          metadata: {
            receiptNumber,
            leadId,
            trackingCode: lead.trackingCode,
            quotationId: targetQuote.id,
            quoteNumber: targetQuote.quoteNumber,
            amount: amountDec.toNumber(),
            currency: targetQuote.currency,
            method: payment.method,
            remainingDueAfter: updatedSummary.dueAmount,
          },
        },
      });

      return {
        payment,
        financialSummary: updatedSummary,
      };
    });
  }

  async findByLead(leadId: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, deletedAt: null },
      select: { id: true },
    });

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${leadId} not found`);
    }

    const [approvedQuotations, payments] = await Promise.all([
      this.prisma.quotation.findMany({
        where: { leadId, status: QuotationStatus.APPROVED },
        orderBy: [
          { approvedAt: 'desc' },
          { revision: 'desc' },
          { createdAt: 'desc' },
        ],
        select: {
          id: true,
          quoteNumber: true,
          revision: true,
          grandTotal: true,
          currency: true,
          approvedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: { leadId },
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          quotation: {
            select: { id: true, quoteNumber: true, revision: true },
          },
          recordedBy: {
            select: { id: true, name: true, email: true },
          },
          voidedBy: {
            select: { id: true, name: true, email: true },
          },
        },
      }),
    ]);

    const summary = computeLeadFinancialSummary({
      approvedQuotations,
      payments,
    });

    return {
      summary,
      payments,
    };
  }

  async findAll(query: PaymentQueryDto) {
    const { where, skip, take, orderBy, page, limit } = buildPrismaQuery({
      query,
      searchableFields: PAYMENT_SEARCHABLE_FIELDS,
      exactFilterFields: ['method', 'status', 'leadId'],
      dateRanges: [
        {
          field: 'paidAt',
          from: query.paidFrom,
          to: query.paidTo,
        },
      ],
      allowedSortFields: PAYMENT_ALLOWED_SORT_FIELDS,
      defaultSortBy: 'paidAt',
      defaultSortOrder: 'desc',
      baseWhere: { lead: { deletedAt: null } },
    });

    const [total, data] = await Promise.all([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          lead: {
            select: {
              id: true,
              trackingCode: true,
              customerName: true,
              customerPhone: true,
              destination: true,
              stage: true,
            },
          },
          quotation: {
            select: {
              id: true,
              quoteNumber: true,
              revision: true,
              grandTotal: true,
              currency: true,
            },
          },
          recordedBy: {
            select: { id: true, name: true, email: true },
          },
          voidedBy: {
            select: { id: true, name: true, email: true },
          },
        },
      }),
    ]);

    return createPaginatedResponse(data, total, page, limit);
  }

  async getFinancesOverview() {
    const billedLeads = await this.prisma.lead.findMany({
      where: {
        deletedAt: null,
        OR: [
          { quotations: { some: { status: QuotationStatus.APPROVED } } },
          { payments: { some: { status: PaymentStatus.CONFIRMED } } },
        ],
      },
      select: {
        id: true,
        trackingCode: true,
        customerName: true,
        customerPhone: true,
        destination: true,
        stage: true,
        assignedTo: { select: { id: true, name: true } },
        quotations: {
          where: { status: QuotationStatus.APPROVED },
          orderBy: [
            { approvedAt: 'desc' },
            { revision: 'desc' },
            { createdAt: 'desc' },
          ],
          select: {
            id: true,
            quoteNumber: true,
            revision: true,
            grandTotal: true,
            currency: true,
            approvedAt: true,
            createdAt: true,
          },
        },
        payments: {
          where: { status: PaymentStatus.CONFIRMED },
          orderBy: { paidAt: 'desc' },
          select: {
            id: true,
            amount: true,
            currency: true,
            method: true,
            paidAt: true,
            status: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    let totalBilledDec = new Decimal(0);
    let totalCollectedDec = new Decimal(0);
    let totalDueDec = new Decimal(0);
    let todayCollectedDec = new Decimal(0);
    let monthCollectedDec = new Decimal(0);
    let paidFilesCount = 0;
    let partialFilesCount = 0;
    let unpaidFilesCount = 0;
    let confirmedPaymentsCount = 0;

    const byMethodTotals: Record<PaymentMethod, Decimal> = {
      [PaymentMethod.CASH]: new Decimal(0),
      [PaymentMethod.BANK_TRANSFER]: new Decimal(0),
      [PaymentMethod.BKASH]: new Decimal(0),
      [PaymentMethod.NAGAD]: new Decimal(0),
      [PaymentMethod.ROCKET]: new Decimal(0),
      [PaymentMethod.CARD]: new Decimal(0),
      [PaymentMethod.OTHER]: new Decimal(0),
    };

    const receivables = billedLeads.map((lead) => {
      const summary = computeLeadFinancialSummary({
        approvedQuotations: lead.quotations,
        payments: lead.payments,
      });

      totalBilledDec = totalBilledDec.plus(summary.totalBilled);
      totalCollectedDec = totalCollectedDec.plus(summary.totalPaid);
      totalDueDec = totalDueDec.plus(summary.dueAmount);
      confirmedPaymentsCount += summary.confirmedCount;

      if (summary.paymentStatus === 'PAID') paidFilesCount += 1;
      else if (summary.paymentStatus === 'PARTIAL') partialFilesCount += 1;
      else if (summary.paymentStatus === 'UNPAID') unpaidFilesCount += 1;

      for (const p of lead.payments) {
        const amt = new Decimal(String(p.amount));
        byMethodTotals[p.method] = byMethodTotals[p.method].plus(amt);
        const pDate = new Date(p.paidAt);
        if (pDate >= startOfToday) {
          todayCollectedDec = todayCollectedDec.plus(amt);
        }
        if (pDate >= startOfMonth) {
          monthCollectedDec = monthCollectedDec.plus(amt);
        }
      }

      return {
        leadId: lead.id,
        trackingCode: lead.trackingCode,
        customerName: lead.customerName,
        customerPhone: lead.customerPhone,
        destination: lead.destination,
        stage: lead.stage,
        assignedTo: lead.assignedTo,
        activeQuotationId: summary.activeQuotationId,
        activeQuoteNumber: summary.activeQuoteNumber,
        activeRevision: summary.activeRevision,
        totalBilled: summary.totalBilled,
        totalPaid: summary.totalPaid,
        dueAmount: summary.dueAmount,
        paymentStatus: summary.paymentStatus,
        currency: summary.currency,
        paymentsCount: summary.confirmedCount,
        lastPaidAt: lead.payments[0]?.paidAt ?? null,
      };
    });

    receivables.sort(
      (a, b) => b.dueAmount - a.dueAmount || b.totalBilled - a.totalBilled,
    );

    const byMethod: Record<string, number> = {};
    for (const [methodKey, dec] of Object.entries(byMethodTotals)) {
      byMethod[methodKey] = dec.toDecimalPlaces(2).toNumber();
    }

    return {
      totals: {
        totalBilled: totalBilledDec.toDecimalPlaces(2).toNumber(),
        totalCollected: totalCollectedDec.toDecimalPlaces(2).toNumber(),
        totalDue: totalDueDec.toDecimalPlaces(2).toNumber(),
        todayCollected: todayCollectedDec.toDecimalPlaces(2).toNumber(),
        monthCollected: monthCollectedDec.toDecimalPlaces(2).toNumber(),
        confirmedPaymentsCount,
        paidFilesCount,
        partialFilesCount,
        unpaidFilesCount,
      },
      byMethod,
      receivables,
    };
  }

  async voidPayment(id: string, reason: string, actorId: string) {
    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new BadRequestException('Void reason is required');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({
        where: { id },
        select: {
          id: true,
          leadId: true,
          lead: { select: { deletedAt: true } },
          quotationId: true,
          receiptNumber: true,
          amount: true,
          currency: true,
          status: true,
        },
      });

      if (!existing || existing.lead?.deletedAt) {
        throw new NotFoundException(`Payment with ID ${id} not found`);
      }

      if (existing.status === PaymentStatus.VOID) {
        throw new ConflictException('Payment has already been voided');
      }

      const voided = await tx.payment.update({
        where: { id },
        data: {
          status: PaymentStatus.VOID,
          voidedById: actorId,
          voidReason: cleanReason,
          voidedAt: new Date(),
        },
        include: {
          quotation: {
            select: { id: true, quoteNumber: true, revision: true },
          },
          recordedBy: {
            select: { id: true, name: true, email: true },
          },
          voidedBy: {
            select: { id: true, name: true, email: true },
          },
        },
      });

      const [approvedQuotes, remainingPayments] = await Promise.all([
        tx.quotation.findMany({
          where: {
            leadId: existing.leadId,
            status: QuotationStatus.APPROVED,
          },
          orderBy: [
            { approvedAt: 'desc' },
            { revision: 'desc' },
            { createdAt: 'desc' },
          ],
          select: {
            id: true,
            quoteNumber: true,
            revision: true,
            grandTotal: true,
            currency: true,
            approvedAt: true,
            createdAt: true,
          },
        }),
        tx.payment.findMany({
          where: {
            leadId: existing.leadId,
            status: PaymentStatus.CONFIRMED,
          },
          select: {
            amount: true,
            status: true,
            currency: true,
          },
        }),
      ]);

      const financialSummary = computeLeadFinancialSummary({
        approvedQuotations: approvedQuotes,
        payments: remainingPayments,
      });

      await tx.auditLog.create({
        data: {
          actorId,
          action: 'PAYMENT_VOIDED',
          entityType: 'Payment',
          entityId: id,
          metadata: {
            receiptNumber: existing.receiptNumber,
            leadId: existing.leadId,
            amount: Number(existing.amount),
            currency: existing.currency,
            reason: cleanReason,
            remainingDueAfter: financialSummary.dueAmount,
          },
        },
      });

      return {
        payment: voided,
        financialSummary,
      };
    });
  }

  async generateReceiptPdf(id: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: {
        lead: true,
        quotation: true,
        recordedBy: { select: { id: true, name: true, email: true } },
      },
    });

    if (!payment || payment.lead?.deletedAt) {
      throw new NotFoundException(`Payment with ID ${id} not found`);
    }

    if (payment.status === PaymentStatus.VOID) {
      throw new BadRequestException(
        'Cannot download an official receipt for a voided payment',
      );
    }

    const [approvedQuotes, confirmedPayments, settings] = await Promise.all([
      this.prisma.quotation.findMany({
        where: {
          leadId: payment.leadId,
          status: QuotationStatus.APPROVED,
        },
        orderBy: [
          { approvedAt: 'desc' },
          { revision: 'desc' },
          { createdAt: 'desc' },
        ],
        select: {
          id: true,
          quoteNumber: true,
          revision: true,
          grandTotal: true,
          currency: true,
          approvedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: {
          leadId: payment.leadId,
          status: PaymentStatus.CONFIRMED,
        },
        select: { amount: true, status: true, currency: true },
      }),
      this.prisma.agencySettings.findFirst(),
    ]);

    const summary = computeLeadFinancialSummary({
      approvedQuotations: approvedQuotes,
      payments: confirmedPayments,
      fallbackCurrency: payment.currency,
    });

    const buffer = await this.receiptPdfService.generateReceiptPdf({
      receiptNumber: payment.receiptNumber,
      paidAt: payment.paidAt,
      amount: payment.amount.toString(),
      currency: payment.currency,
      method: payment.method,
      reference: payment.reference,
      note: payment.note,
      quoteNumber: payment.quotation.quoteNumber,
      revision: payment.quotation.revision,
      totalBilled: summary.totalBilled,
      totalPaid: summary.totalPaid,
      dueAmount: summary.dueAmount,
      customerName: payment.lead.customerName,
      customerPhone: payment.lead.customerPhone,
      customerEmail: payment.lead.customerEmail,
      destination: payment.lead.destination,
      recordedByName: payment.recordedBy?.name,
      agencyName: settings?.agencyName || 'Daily Fly Travel & Tours',
      agencyAddress:
        settings?.address ||
        'Feni Center, 5th floor, Lift (4), Post Office Road, Feni, Bangladesh, 3900',
      agencyPhone: settings?.phone || '01355-289399',
      agencyEmail: settings?.email || 'dailyflytraveltours@gmail.com',
      agencyWebsite: settings?.website || 'daily-fly.com',
    });

    return {
      buffer,
      filename: `${payment.receiptNumber}.pdf`,
    };
  }
}
