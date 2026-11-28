import { Decimal } from 'decimal.js';
import { PaymentStatus } from '../../generated/prisma/client.js';

export type LeadPaymentState = 'NO_BILL' | 'UNPAID' | 'PARTIAL' | 'PAID';

export interface LeadFinancialSummary {
  activeQuotationId: string | null;
  activeQuoteNumber: string | null;
  activeRevision: number | null;
  totalBilled: number;
  totalPaid: number;
  dueAmount: number;
  confirmedCount: number;
  paymentStatus: LeadPaymentState;
  currency: string;
}

export type MonetaryInput =
  number | string | { toString(): string } | null | undefined;

export interface ApprovedQuoteLike {
  id: string;
  quoteNumber?: string | null;
  revision: number;
  grandTotal: MonetaryInput;
  currency?: string | null;
  approvedAt?: Date | string | null;
  createdAt?: Date | string | null;
}

export interface PaymentLike {
  amount: MonetaryInput;
  status: PaymentStatus;
  currency?: string | null;
}

function toDecimalSafe(value: MonetaryInput): Decimal {
  if (value === null || value === undefined || value === '') {
    return new Decimal(0);
  }
  return new Decimal(
    typeof value === 'object' ? value.toString() : String(value),
  );
}

/**
 * Computes authoritative bill, paid, and remaining due amounts for a Lead
 * using the latest approved quotation and confirmed (non-voided) payments.
 */
export function computeLeadFinancialSummary(params: {
  approvedQuotations: ApprovedQuoteLike[];
  payments: PaymentLike[];
  fallbackCurrency?: string;
}): LeadFinancialSummary {
  const sortedQuotes = [...params.approvedQuotations].sort((a, b) => {
    const aTime = a.approvedAt ? new Date(a.approvedAt).getTime() : 0;
    const bTime = b.approvedAt ? new Date(b.approvedAt).getTime() : 0;
    if (bTime !== aTime) return bTime - aTime;
    if (b.revision !== a.revision) return b.revision - a.revision;
    const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return bCreated - aCreated;
  });

  const activeQuote = sortedQuotes[0] ?? null;

  const totalBilled = activeQuote
    ? toDecimalSafe(activeQuote.grandTotal).toDecimalPlaces(2)
    : new Decimal(0);

  const confirmedPayments = params.payments.filter(
    (p) => p.status === PaymentStatus.CONFIRMED,
  );

  const totalPaid = confirmedPayments
    .reduce((sum, item) => sum.plus(toDecimalSafe(item.amount)), new Decimal(0))
    .toDecimalPlaces(2);

  const rawDue = totalBilled.minus(totalPaid).toDecimalPlaces(2);
  const dueAmount = rawDue.greaterThan(0) ? rawDue : new Decimal(0);

  let paymentStatus: LeadPaymentState = 'NO_BILL';
  if (totalBilled.greaterThan(0)) {
    if (dueAmount.lessThanOrEqualTo(0)) {
      paymentStatus = 'PAID';
    } else if (totalPaid.greaterThan(0)) {
      paymentStatus = 'PARTIAL';
    } else {
      paymentStatus = 'UNPAID';
    }
  }

  return {
    activeQuotationId: activeQuote?.id ?? null,
    activeQuoteNumber: activeQuote?.quoteNumber ?? null,
    activeRevision: activeQuote?.revision ?? null,
    totalBilled: totalBilled.toNumber(),
    totalPaid: totalPaid.toNumber(),
    dueAmount: dueAmount.toNumber(),
    confirmedCount: confirmedPayments.length,
    paymentStatus,
    currency:
      activeQuote?.currency ||
      confirmedPayments[0]?.currency ||
      params.fallbackCurrency ||
      'BDT',
  };
}
