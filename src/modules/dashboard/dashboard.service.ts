import { Injectable } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { PrismaService } from '../../database/prisma.service.js';
import { computeLeadFinancialSummary } from '../../common/utils/finance.util.js';
import {
  FollowUpStatus,
  LeadStage,
  PaymentStatus,
  QuotationStatus,
} from '../../generated/prisma/client.js';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary() {
    const now = new Date();

    const [
      leadStageGroups,
      quotationStatusGroups,
      activePackages,
      openFollowUps,
      overdueFollowUps,
      wonRevenueRaw,
      upcomingTasks,
      billedLeads,
    ] = await Promise.all([
      this.prisma.lead.groupBy({
        by: ['stage'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.quotation.groupBy({
        by: ['status'],
        where: {
          status: { in: [QuotationStatus.DRAFT, QuotationStatus.APPROVED] },
          lead: { deletedAt: null },
        },
        _count: { _all: true },
      }),
      this.prisma.package.count({ where: { isArchived: false } }),
      this.prisma.followUpTask.count({
        where: { status: FollowUpStatus.OPEN, lead: { deletedAt: null } },
      }),
      this.prisma.followUpTask.count({
        where: {
          status: FollowUpStatus.OPEN,
          dueAt: { lt: now },
          lead: { deletedAt: null },
        },
      }),
      this.prisma.quotation.aggregate({
        where: {
          status: QuotationStatus.APPROVED,
          lead: { stage: LeadStage.WON, deletedAt: null },
        },
        _sum: {
          grandTotal: true,
        },
      }),
      this.prisma.followUpTask.findMany({
        where: { status: FollowUpStatus.OPEN, lead: { deletedAt: null } },
        orderBy: { dueAt: 'asc' },
        take: 5,
        include: {
          lead: {
            select: {
              id: true,
              customerName: true,
              customerPhone: true,
              stage: true,
            },
          },
          assignedTo: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      }),
      this.prisma.lead.findMany({
        where: {
          deletedAt: null,
          OR: [
            { quotations: { some: { status: QuotationStatus.APPROVED } } },
            { payments: { some: { status: PaymentStatus.CONFIRMED } } },
          ],
        },
        select: {
          id: true,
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
            select: {
              amount: true,
              status: true,
              currency: true,
            },
          },
        },
      }),
    ]);

    const leadsByStage: Record<LeadStage, number> = {
      [LeadStage.NEW]: 0,
      [LeadStage.QUALIFIED]: 0,
      [LeadStage.QUOTED]: 0,
      [LeadStage.FOLLOW_UP]: 0,
      [LeadStage.WON]: 0,
      [LeadStage.LOST]: 0,
    };
    let totalLeads = 0;
    for (const row of leadStageGroups) {
      const count = row._count._all;
      leadsByStage[row.stage] = count;
      totalLeads += count;
    }

    let draftQuotes = 0;
    let approvedQuotes = 0;
    for (const row of quotationStatusGroups) {
      if (row.status === QuotationStatus.DRAFT) {
        draftQuotes = row._count._all;
      } else if (row.status === QuotationStatus.APPROVED) {
        approvedQuotes = row._count._all;
      }
    }

    let totalBilled = new Decimal(0);
    let totalCollected = new Decimal(0);
    let totalDue = new Decimal(0);
    let confirmedPaymentsCount = 0;
    let paidFilesCount = 0;
    let partialFilesCount = 0;
    let unpaidFilesCount = 0;

    for (const lead of billedLeads ?? []) {
      const summary = computeLeadFinancialSummary({
        approvedQuotations: lead.quotations ?? [],
        payments: lead.payments ?? [],
      });
      totalBilled = totalBilled.plus(summary.totalBilled);
      totalCollected = totalCollected.plus(summary.totalPaid);
      totalDue = totalDue.plus(summary.dueAmount);
      confirmedPaymentsCount += summary.confirmedCount;

      if (summary.paymentStatus === 'PAID') paidFilesCount += 1;
      else if (summary.paymentStatus === 'PARTIAL') partialFilesCount += 1;
      else if (summary.paymentStatus === 'UNPAID') unpaidFilesCount += 1;
    }

    return {
      leads: {
        total: totalLeads,
        byStage: leadsByStage,
      },
      quotations: {
        total: draftQuotes + approvedQuotes,
        draft: draftQuotes,
        approved: approvedQuotes,
        draftCount: draftQuotes,
        approvedCount: approvedQuotes,
        wonRevenue: Number(wonRevenueRaw._sum.grandTotal || 0),
      },
      finances: {
        totalBilled: totalBilled.toDecimalPlaces(2).toNumber(),
        totalCollected: totalCollected.toDecimalPlaces(2).toNumber(),
        totalDue: totalDue.toDecimalPlaces(2).toNumber(),
        confirmedPaymentsCount,
        paidFilesCount,
        partialFilesCount,
        unpaidFilesCount,
      },
      followUps: {
        openCount: openFollowUps,
        overdueCount: overdueFollowUps,
        upcomingTasks: upcomingTasks ?? [],
      },
      packages: {
        activeCount: activePackages,
      },
      generatedAt: now.toISOString(),
    };
  }
}
