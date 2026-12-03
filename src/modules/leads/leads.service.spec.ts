import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { LeadsService } from './leads.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AgencyServiceStatus,
  VisaPublicationStatus,
} from '../../generated/prisma/client.js';

describe('LeadsService', () => {
  let service: LeadsService;

  const mockPrismaService: any = {
    lead: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    leadNote: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    visaService: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    package: {
      findUnique: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    $transaction: vi.fn((cb: any) => cb(mockPrismaService)),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeadsService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<LeadsService>(LeadsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should support reusable search, filtering, sorting, and pagination in findAll', async () => {
    mockPrismaService.lead.count.mockResolvedValue(25);
    mockPrismaService.lead.findMany.mockResolvedValue([
      { id: 'lead-1', customerName: 'Tanvir Ahmed', stage: 'QUALIFIED' },
    ]);

    const result = await service.findAll(
      {
        page: 2,
        limit: 10,
        search: 'Cox',
        stage: 'QUALIFIED' as any,
        source: 'WHATSAPP' as any,
        minBudget: 10000,
        maxBudget: 50000,
        sortBy: 'budget',
        sortOrder: 'asc',
      },
      {
        id: 'staff-1',
        email: 'admin@travelpilot.internal',
        name: 'Admin',
        role: 'OWNER_ADMIN' as any,
        status: 'ACTIVE' as any,
      },
    );

    expect(mockPrismaService.lead.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        orderBy: { budget: 'asc' },
        where: expect.objectContaining({
          deletedAt: null,
          stage: 'QUALIFIED',
          source: 'WHATSAPP',
          budget: { gte: 10000, lte: 50000 },
          OR: expect.arrayContaining([
            { customerName: { contains: 'Cox', mode: 'insensitive' } },
            { destination: { contains: 'Cox', mode: 'insensitive' } },
          ]),
        }),
      }),
    );

    expect(result.meta).toEqual({
      total: 25,
      page: 2,
      limit: 10,
      totalPages: 3,
      hasNextPage: true,
      hasPrevPage: true,
    });
  });

  it('should auto-derive sector, destination, fee budget, docs, steps, and deduct quota from VisaService when visaServiceId is linked', async () => {
    const visaServiceId = '11111111-1111-4111-8111-111111111111';
    mockPrismaService.visaService.findFirst.mockResolvedValue({
      id: visaServiceId,
      title: 'Romania Work Permit Assistance',
      countryId: '22222222-2222-4222-8222-222222222222',
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
      availableQuantity: 5,
    });
    mockPrismaService.visaService.updateMany.mockResolvedValue({ count: 1 });
    mockPrismaService.visaService.findUnique
      .mockResolvedValueOnce({ availableQuantity: 3 })
      .mockResolvedValueOnce({
        id: visaServiceId,
        countryId: '22222222-2222-4222-8222-222222222222',
        category: 'WORK_PERMIT',
        title: 'Romania Work Permit Assistance',
        agencyServiceFee: 25000,
        applicationProcessSteps: ['Document Review', 'Permit Submission'],
        country: {
          id: '22222222-2222-4222-8222-222222222222',
          name: 'Romania',
        },
        requirements: [
          {
            title: 'Original Passport',
            description: '12 months validity',
            isMandatory: true,
          },
        ],
      });
    mockPrismaService.lead.create.mockResolvedValue({
      id: 'lead-visa-1',
      trackingCode: 'WP-123456',
      category: 'WORK_PERMIT',
      customerName: 'Hasan Mahmud',
      source: 'WALK_IN',
      stage: 'NEW',
      eligibilityStatus: 'HIGH_MATCH',
      visaServiceId,
      allocatedSlots: 2,
      assignedToId: 'staff-1',
    });

    await service.create(
      {
        category: 'TOUR' as any,
        customerName: 'Hasan Mahmud',
        source: 'WALK_IN' as any,
        travelerCount: 2,
        stage: 'NEW' as any,
        visaServiceId,
        metadata: { visaServiceId },
      },
      'staff-1',
    );

    expect(mockPrismaService.visaService.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: visaServiceId,
          availableQuantity: { gte: 2 },
        }),
        data: { availableQuantity: { decrement: 2 } },
      }),
    );
    expect(mockPrismaService.visaService.update).not.toHaveBeenCalled();

    expect(mockPrismaService.lead.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          category: 'WORK_PERMIT',
          destination: 'Romania',
          budget: 50000,
          visaServiceId,
          allocatedSlots: 2,
          documentChecklist: [
            expect.objectContaining({
              title: 'Original Passport',
              required: true,
              status: 'PENDING',
              note: '12 months validity',
            }),
          ],
          milestoneChecklist: [
            expect.objectContaining({
              title: 'Document Review',
              status: 'DONE',
            }),
            expect.objectContaining({
              title: 'Permit Submission',
              status: 'PENDING',
            }),
          ],
          metadata: expect.objectContaining({
            visaServiceId,
            visaServiceTitle: 'Romania Work Permit Assistance',
            countryName: 'Romania',
          }),
        }),
      }),
    );
  });

  it('should auto-unpublish VisaService when staff lead consumes remaining slots down to 0', async () => {
    const visaServiceId = '33333333-3333-4333-8333-333333333333';
    mockPrismaService.visaService.findFirst.mockResolvedValue({
      id: visaServiceId,
      title: 'Poland Seasonal Work Visa',
      countryId: '22222222-2222-4222-8222-222222222222',
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
      availableQuantity: 2,
    });
    mockPrismaService.visaService.updateMany.mockResolvedValue({ count: 1 });
    mockPrismaService.visaService.findUnique
      .mockResolvedValueOnce({ availableQuantity: 0 })
      .mockResolvedValueOnce({
        id: visaServiceId,
        countryId: '22222222-2222-4222-8222-222222222222',
        category: 'WORK_PERMIT',
        title: 'Poland Seasonal Work Visa',
        agencyServiceFee: 30000,
        applicationProcessSteps: [],
        country: { id: '22222222-2222-4222-8222-222222222222', name: 'Poland' },
        requirements: [],
      });
    mockPrismaService.visaService.update.mockResolvedValue({
      id: visaServiceId,
      availableQuantity: 0,
      publicationStatus: VisaPublicationStatus.DRAFT,
      serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
    });
    mockPrismaService.lead.create.mockResolvedValue({
      id: 'lead-visa-2',
      trackingCode: 'WP-654321',
      category: 'WORK_PERMIT',
      customerName: 'Nadia Akter',
      source: 'PHONE',
      stage: 'NEW',
      eligibilityStatus: 'HIGH_MATCH',
      visaServiceId,
      allocatedSlots: 2,
      assignedToId: 'staff-1',
    });

    await service.create(
      {
        category: 'WORK_PERMIT' as any,
        customerName: 'Nadia Akter',
        source: 'PHONE' as any,
        travelerCount: 2,
        stage: 'NEW' as any,
        visaServiceId,
      },
      'staff-1',
    );

    expect(mockPrismaService.visaService.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: visaServiceId },
        data: expect.objectContaining({
          availableQuantity: 0,
          publicationStatus: VisaPublicationStatus.DRAFT,
          serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
          isFeatured: false,
        }),
      }),
    );
    expect(mockPrismaService.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'VISA_SERVICE_AUTO_UNPUBLISHED',
          entityId: visaServiceId,
        }),
      }),
    );
  });

  it('should reject staff lead creation when travelerCount exceeds available visa quota', async () => {
    const visaServiceId = '44444444-4444-4444-8444-444444444444';
    mockPrismaService.visaService.findFirst.mockResolvedValue({
      id: visaServiceId,
      title: 'Portugal Job Seeker Visa',
      countryId: '22222222-2222-4222-8222-222222222222',
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.LIMITED,
      availableQuantity: 2,
    });

    await expect(
      service.create(
        {
          category: 'WORK_PERMIT' as any,
          customerName: 'Karim Uddin',
          source: 'WALK_IN' as any,
          travelerCount: 3,
          stage: 'NEW' as any,
          visaServiceId,
        },
        'staff-1',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('should soft-delete an active lead with reason, confirmation, and audit log without hard deleting', async () => {
    mockPrismaService.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      trackingCode: 'WP-213236',
      customerName: 'Ahsanul Hoque Sabbir',
      category: 'WORK_PERMIT',
      stage: 'LOST',
    });
    mockPrismaService.lead.update.mockImplementation(({ data }: any) =>
      Promise.resolve({
        id: 'lead-1',
        deletedAt: data.deletedAt,
        deletionReason: data.deletionReason,
      }),
    );

    const res = await service.softDelete(
      'lead-1',
      {
        reason: '  Duplicate entry created by mistake  ',
        confirmation: ' CONFIRM ',
      },
      'admin-1',
    );

    expect(mockPrismaService.lead.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lead-1', deletedAt: null },
      }),
    );
    expect(mockPrismaService.lead.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lead-1' },
        data: expect.objectContaining({
          deletedById: 'admin-1',
          deletionReason: 'Duplicate entry created by mistake',
          deletedAt: expect.any(Date),
        }),
      }),
    );
    expect(mockPrismaService.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: 'admin-1',
          action: 'LEAD_SOFT_DELETED',
          entityType: 'Lead',
          entityId: 'lead-1',
          metadata: expect.objectContaining({
            reason: 'Duplicate entry created by mistake',
            trackingCode: 'WP-213236',
          }),
        }),
      }),
    );
    expect(res.id).toBe('lead-1');
    expect(res.deletionReason).toBe('Duplicate entry created by mistake');
  });

  it('should reject soft-delete when confirmation is not "confirm" or lead is already deleted', async () => {
    await expect(
      service.softDelete(
        'lead-1',
        { reason: 'Duplicate lead', confirmation: 'delete' },
        'admin-1',
      ),
    ).rejects.toThrow(BadRequestException);

    mockPrismaService.lead.findFirst.mockResolvedValue(null);
    await expect(
      service.softDelete(
        'lead-already-deleted',
        { reason: 'Duplicate lead', confirmation: 'confirm' },
        'admin-1',
      ),
    ).rejects.toThrow(NotFoundException);
  });
});
