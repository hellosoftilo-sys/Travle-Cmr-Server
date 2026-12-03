import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import {
  PaymentStatus,
  Prisma,
  QuotationStatus,
  ServiceCategory,
  VisaCategory,
} from '../../generated/prisma/client.js';
import { computeLeadFinancialSummary } from '../../common/utils/finance.util.js';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import { UpdateLeadDto } from './dto/update-lead.dto.js';
import { DeleteLeadDto } from './dto/delete-lead.dto.js';
import {
  LEAD_ALLOWED_SORT_FIELDS,
  LEAD_SEARCHABLE_FIELDS,
  LeadQueryDto,
} from './dto/lead-query.dto.js';
import { CreateLeadNoteDto } from './dto/create-lead-note.dto.js';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import {
  buildPrismaQuery,
  createPaginatedResponse,
} from '../../common/utils/query-builder.util.js';
import {
  buildDefaultDocumentChecklist,
  buildDefaultMilestoneChecklist,
  evaluateLeadEligibility,
  generateTrackingCode,
  type SectorCategoryKey,
} from '../../common/utils/sector-templates.util.js';
import { consumeVisaServiceSlot } from '../../common/utils/visa-quota.util.js';

@Injectable()
export class LeadsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(createLeadDto: CreateLeadDto, actorId?: string) {
    const assignedToId = createLeadDto.assignedToId || actorId || null;
    const paxCount = Math.max(1, createLeadDto.travelerCount ?? 1);

    return this.prisma.$transaction(async (tx) => {
      const catalogContext = await this.resolveCatalogContext(
        tx,
        createLeadDto,
        actorId,
        paxCount,
      );
      const category = catalogContext.category;
      const trackingCode = generateTrackingCode(category);
      const mergedMetadata = {
        ...createLeadDto.metadata,
        ...catalogContext.metadata,
      };
      const resolvedBudget = catalogContext.budget;
      const eligibility = evaluateLeadEligibility(
        category,
        mergedMetadata,
        resolvedBudget,
      );
      const documentChecklist =
        createLeadDto.documentChecklist &&
        createLeadDto.documentChecklist.length > 0
          ? createLeadDto.documentChecklist
          : (catalogContext.documentChecklist ??
            buildDefaultDocumentChecklist(category));
      const milestoneChecklist =
        catalogContext.milestoneChecklist ??
        buildDefaultMilestoneChecklist(category);

      const lead = await tx.lead.create({
        data: {
          trackingCode,
          category,
          customerName: createLeadDto.customerName.trim(),
          customerPhone: createLeadDto.customerPhone?.trim(),
          customerEmail: createLeadDto.customerEmail?.toLowerCase().trim(),
          source: createLeadDto.source,
          destination: catalogContext.destination,
          travelStartDate: createLeadDto.travelStartDate
            ? new Date(createLeadDto.travelStartDate)
            : null,
          travelEndDate: createLeadDto.travelEndDate
            ? new Date(createLeadDto.travelEndDate)
            : null,
          travelerCount: createLeadDto.travelerCount,
          budget: resolvedBudget,
          requirements: createLeadDto.requirements?.trim(),
          stage: createLeadDto.stage,
          eligibilityStatus: eligibility.status,
          documentChecklist: documentChecklist as any,
          milestoneChecklist: milestoneChecklist as any,
          metadata: {
            eligibilitySummary: eligibility.summary,
            eligibilityReasons: eligibility.reasons,
            eligibilityScore: eligibility.score,
            ...mergedMetadata,
          } as any,
          visaServiceId: catalogContext.visaServiceId ?? null,
          allocatedSlots: catalogContext.visaServiceId ? paxCount : 1,
          assignedToId,
        },
        include: {
          assignedTo: {
            select: { id: true, name: true, email: true },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actorId ?? null,
          action: 'LEAD_CREATED',
          entityType: 'Lead',
          entityId: lead.id,
          metadata: {
            trackingCode: lead.trackingCode,
            category: lead.category,
            customerName: lead.customerName,
            source: lead.source,
            stage: lead.stage,
            eligibilityStatus: lead.eligibilityStatus,
            assignedToId: lead.assignedToId,
            visaServiceId: lead.visaServiceId,
            allocatedSlots: lead.allocatedSlots,
          },
        },
      });

      return lead;
    });
  }

  private mapVisaCategoryToSector(
    visaCategory: VisaCategory,
  ): SectorCategoryKey {
    switch (visaCategory) {
      case VisaCategory.WORK_VISA:
      case VisaCategory.WORK_PERMIT:
        return ServiceCategory.WORK_PERMIT;
      case VisaCategory.STUDENT_VISA:
        return ServiceCategory.STUDENT_VISA;
      case VisaCategory.TOURIST_VISA:
      case VisaCategory.BUSINESS_VISA:
      case VisaCategory.OTHER:
      default:
        return ServiceCategory.TOUR;
    }
  }

  private isUuid(value: unknown): value is string {
    return (
      typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    );
  }

  private async resolveCatalogContext(
    tx: Prisma.TransactionClient,
    createLeadDto: CreateLeadDto,
    actorId: string | undefined,
    paxCount: number,
  ) {
    const fallbackCategory = (createLeadDto.category ??
      'TOUR') as SectorCategoryKey;
    const rawMeta = createLeadDto.metadata ?? {};
    const visaServiceId =
      createLeadDto.visaServiceId ?? rawMeta['visaServiceId'];
    const packageId = rawMeta['packageId'];

    if (this.isUuid(visaServiceId)) {
      await consumeVisaServiceSlot(tx, {
        visaServiceId,
        slots: paxCount,
        actorId: actorId ?? null,
        trigger: 'STAFF_LEAD_CREATED',
      });

      const visaService = await tx.visaService.findUnique({
        where: { id: visaServiceId },
        include: {
          country: { select: { id: true, name: true } },
          requirements: { orderBy: { displayOrder: 'asc' } },
        },
      });

      if (visaService) {
        const category = this.mapVisaCategoryToSector(visaService.category);
        const destination =
          createLeadDto.destination?.trim() || visaService.country?.name;
        const budget =
          createLeadDto.budget !== undefined
            ? createLeadDto.budget
            : visaService.agencyServiceFee !== null &&
                visaService.agencyServiceFee !== undefined
              ? Number(visaService.agencyServiceFee) * paxCount
              : undefined;
        const documentChecklist =
          visaService.requirements.length > 0
            ? visaService.requirements.map((req, idx) => ({
                key: `DOC_${idx + 1}`,
                title: req.title,
                required: req.isMandatory,
                status: 'PENDING',
                ...(req.description ? { note: req.description } : {}),
              }))
            : undefined;
        const nowIso = new Date().toISOString();
        const milestoneChecklist =
          visaService.applicationProcessSteps.length > 0
            ? visaService.applicationProcessSteps.map((title, idx) => ({
                key: `STEP_${idx + 1}`,
                title,
                status: idx === 0 ? 'DONE' : 'PENDING',
                ...(idx === 0 ? { completedAt: nowIso } : {}),
              }))
            : undefined;

        return {
          visaServiceId: visaService.id,
          category,
          destination,
          budget,
          documentChecklist,
          milestoneChecklist,
          metadata: {
            visaServiceId: visaService.id,
            visaServiceTitle: visaService.title,
            countryId: visaService.countryId,
            countryName: visaService.country?.name ?? null,
            visaCategory: visaService.category,
          },
        };
      }
    }

    if (this.isUuid(packageId)) {
      const pkg = await tx.package.findUnique({
        where: { id: packageId },
      });

      if (pkg) {
        const category = pkg.category as SectorCategoryKey;
        const destination =
          createLeadDto.destination?.trim() || pkg.destination;
        const budget =
          createLeadDto.budget !== undefined
            ? createLeadDto.budget
            : Number(pkg.basePrice) * paxCount;
        const documentChecklist =
          pkg.requiredDocuments && pkg.requiredDocuments.length > 0
            ? buildDefaultDocumentChecklist(category, pkg.requiredDocuments)
            : undefined;

        return {
          visaServiceId: null as string | null,
          category,
          destination,
          budget,
          documentChecklist,
          milestoneChecklist: undefined,
          metadata: {
            packageId: pkg.id,
            packageTitle: pkg.title,
          },
        };
      }
    }

    return {
      visaServiceId: null as string | null,
      category: fallbackCategory,
      destination: createLeadDto.destination?.trim(),
      budget: createLeadDto.budget,
      documentChecklist: undefined,
      milestoneChecklist: undefined,
      metadata: {},
    };
  }

  async createPublicInquiry(createLeadDto: CreateLeadDto) {
    const category = (createLeadDto.category ?? 'TOUR') as SectorCategoryKey;
    const eligibility = evaluateLeadEligibility(
      category,
      createLeadDto.metadata,
      createLeadDto.budget,
    );

    createLeadDto.source = createLeadDto.source ?? 'WEBSITE';
    createLeadDto.metadata = {
      ...createLeadDto.metadata,
      eligibilitySummary: eligibility.summary,
      eligibilityReasons: eligibility.reasons,
      eligibilityScore: eligibility.score,
    };

    const lead = await this.create(createLeadDto);

    return {
      trackingCode: lead.trackingCode,
      category: lead.category,
      customerName: lead.customerName,
      destination: lead.destination,
      stage: lead.stage,
      eligibility,
      milestoneChecklist: lead.milestoneChecklist,
      documentChecklist: lead.documentChecklist,
      createdAt: lead.createdAt,
    };
  }

  async trackPublicStatus(trackingCode: string) {
    const normalizedCode = trackingCode.trim().toUpperCase();
    const lead = await this.prisma.lead.findFirst({
      where: { trackingCode: normalizedCode, deletedAt: null },
    });

    if (!lead) {
      throw new NotFoundException(
        `No application or file found with tracking code ${normalizedCode}`,
      );
    }

    return {
      trackingCode: lead.trackingCode,
      category: lead.category,
      customerName: lead.customerName,
      destination: lead.destination,
      stage: lead.stage,
      eligibilityStatus: lead.eligibilityStatus,
      milestoneChecklist: lead.milestoneChecklist ?? [],
      documentChecklist: lead.documentChecklist ?? [],
      updatedAt: lead.updatedAt,
      createdAt: lead.createdAt,
    };
  }

  async findAll(query: LeadQueryDto, _user: AuthenticatedUser) {
    const { where, skip, take, orderBy, page, limit } = buildPrismaQuery({
      query,
      searchableFields: LEAD_SEARCHABLE_FIELDS,
      exactFilterFields: [
        'category',
        'eligibilityStatus',
        'stage',
        'source',
        'assignedToId',
      ],
      partialFilterFields: ['destination'],
      numericRanges: [
        {
          field: 'budget',
          min: query.minBudget,
          max: query.maxBudget,
        },
      ],
      dateRanges: [
        {
          field: 'travelStartDate',
          from: query.travelFrom,
          to: query.travelTo,
        },
        {
          field: 'createdAt',
          from: query.createdFrom,
          to: query.createdTo,
        },
      ],
      allowedSortFields: LEAD_ALLOWED_SORT_FIELDS,
      defaultSortBy: 'createdAt',
      defaultSortOrder: 'desc',
      baseWhere: { deletedAt: null },
    });

    const [total, data] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          assignedTo: {
            select: { id: true, name: true, email: true },
          },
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
          _count: {
            select: {
              notes: true,
              quotations: true,
              followUpTasks: true,
            },
          },
        },
      }),
    ]);

    const enriched = data.map((lead) => ({
      ...lead,
      financialSummary: computeLeadFinancialSummary({
        approvedQuotations: lead.quotations ?? [],
        payments: lead.payments ?? [],
      }),
    }));

    return createPaginatedResponse(enriched, total, page, limit);
  }

  async findOne(id: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, deletedAt: null },
      include: {
        assignedTo: {
          select: { id: true, name: true, email: true },
        },
        visaService: {
          select: {
            id: true,
            title: true,
            category: true,
            agencyServiceFee: true,
            currency: true,
            country: { select: { id: true, name: true } },
          },
        },
        notes: {
          orderBy: { createdAt: 'desc' },
          include: {
            author: { select: { id: true, name: true } },
          },
        },
        followUpTasks: {
          orderBy: { dueAt: 'asc' },
          include: {
            assignedTo: { select: { id: true, name: true } },
          },
        },
        quotations: {
          orderBy: [{ quoteNumber: 'desc' }, { revision: 'desc' }],
          include: {
            items: { orderBy: { orderIndex: 'asc' } },
            createdBy: { select: { id: true, name: true, email: true } },
            approvedBy: { select: { id: true, name: true, email: true } },
          },
        },
        payments: {
          orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
          include: {
            quotation: {
              select: { id: true, quoteNumber: true, revision: true },
            },
            recordedBy: { select: { id: true, name: true, email: true } },
            voidedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }

    const approvedQuotations = (lead.quotations ?? []).filter(
      (q) => q.status === QuotationStatus.APPROVED,
    );
    const financialSummary = computeLeadFinancialSummary({
      approvedQuotations,
      payments: lead.payments ?? [],
    });

    return {
      ...lead,
      financialSummary,
    };
  }

  async update(id: string, updateLeadDto: UpdateLeadDto, actorId: string) {
    const current = await this.findOne(id);

    const data: Record<string, unknown> = {};
    if (updateLeadDto.category !== undefined)
      data['category'] = updateLeadDto.category;
    if (updateLeadDto.customerName !== undefined)
      data['customerName'] = updateLeadDto.customerName.trim();
    if (updateLeadDto.customerPhone !== undefined)
      data['customerPhone'] = updateLeadDto.customerPhone?.trim();
    if (updateLeadDto.customerEmail !== undefined)
      data['customerEmail'] = updateLeadDto.customerEmail?.toLowerCase().trim();
    if (updateLeadDto.source !== undefined)
      data['source'] = updateLeadDto.source;
    if (updateLeadDto.destination !== undefined)
      data['destination'] = updateLeadDto.destination?.trim();
    if (updateLeadDto.travelStartDate !== undefined) {
      data['travelStartDate'] = updateLeadDto.travelStartDate
        ? new Date(updateLeadDto.travelStartDate)
        : null;
    }
    if (updateLeadDto.travelEndDate !== undefined) {
      data['travelEndDate'] = updateLeadDto.travelEndDate
        ? new Date(updateLeadDto.travelEndDate)
        : null;
    }
    if (updateLeadDto.travelerCount !== undefined)
      data['travelerCount'] = updateLeadDto.travelerCount;
    if (updateLeadDto.budget !== undefined)
      data['budget'] = updateLeadDto.budget;
    if (updateLeadDto.requirements !== undefined)
      data['requirements'] = updateLeadDto.requirements?.trim();
    if (updateLeadDto.stage !== undefined) data['stage'] = updateLeadDto.stage;
    if (updateLeadDto.assignedToId !== undefined)
      data['assignedToId'] = updateLeadDto.assignedToId;
    if (updateLeadDto.eligibilityStatus !== undefined)
      data['eligibilityStatus'] = updateLeadDto.eligibilityStatus;
    if (updateLeadDto.documentChecklist !== undefined)
      data['documentChecklist'] = updateLeadDto.documentChecklist;
    if (updateLeadDto.milestoneChecklist !== undefined)
      data['milestoneChecklist'] = updateLeadDto.milestoneChecklist;
    if (updateLeadDto.metadata !== undefined)
      data['metadata'] = updateLeadDto.metadata;

    const updated = await this.prisma.lead.update({
      where: { id },
      data,
      include: {
        assignedTo: { select: { id: true, name: true, email: true } },
      },
    });

    await this.prisma.auditLog.create({
      data: {
        actorId,
        action: 'LEAD_UPDATED',
        entityType: 'Lead',
        entityId: id,
        metadata: {
          before: { stage: current.stage, assignedToId: current.assignedToId },
          after: { stage: updated.stage, assignedToId: updated.assignedToId },
        },
      },
    });

    return updated;
  }

  async softDelete(id: string, dto: DeleteLeadDto, actorId: string) {
    const cleanReason = (dto.reason ?? '').trim();
    const cleanConfirmation = (dto.confirmation ?? '').trim();

    if (cleanReason.length < 3) {
      throw new BadRequestException(
        'Deletion reason must be at least 3 characters',
      );
    }

    if (!/^confirm$/i.test(cleanConfirmation)) {
      throw new BadRequestException(
        'You must type "confirm" to delete this lead',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { id, deletedAt: null },
        select: {
          id: true,
          trackingCode: true,
          customerName: true,
          category: true,
          stage: true,
        },
      });

      if (!lead) {
        throw new NotFoundException(`Lead with ID ${id} not found`);
      }

      const deletedAt = new Date();
      const updated = await tx.lead.update({
        where: { id },
        data: {
          deletedAt,
          deletedById: actorId,
          deletionReason: cleanReason,
        },
        select: {
          id: true,
          deletedAt: true,
          deletionReason: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          action: 'LEAD_SOFT_DELETED',
          entityType: 'Lead',
          entityId: id,
          metadata: {
            trackingCode: lead.trackingCode,
            customerName: lead.customerName,
            category: lead.category,
            stage: lead.stage,
            reason: cleanReason,
            deletedAt: deletedAt.toISOString(),
          },
        },
      });

      return {
        message: 'Lead deleted successfully',
        id: updated.id,
        deletedAt: updated.deletedAt,
        deletionReason: updated.deletionReason,
      };
    });
  }

  private async ensureLeadExists(id: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!lead) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }
  }

  async addNote(
    leadId: string,
    createNoteDto: CreateLeadNoteDto,
    authorId: string,
  ) {
    await this.ensureLeadExists(leadId);

    const note = await this.prisma.leadNote.create({
      data: {
        leadId,
        authorId,
        content: createNoteDto.content.trim(),
      },
      include: {
        author: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    return note;
  }

  async getNotes(leadId: string) {
    const [lead, notes] = await Promise.all([
      this.prisma.lead.findFirst({
        where: { id: leadId, deletedAt: null },
        select: { id: true },
      }),
      this.prisma.leadNote.findMany({
        where: { leadId },
        orderBy: { createdAt: 'desc' },
        include: {
          author: {
            select: { id: true, name: true, email: true },
          },
        },
      }),
    ]);

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${leadId} not found`);
    }

    return notes;
  }
}
