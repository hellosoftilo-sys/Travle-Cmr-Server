import { Test, TestingModule } from '@nestjs/testing';
import { LeadsService } from './leads.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('LeadsService', () => {
  let service: LeadsService;

  const mockPrismaService = {
    lead: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    leadNote: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    visaService: {
      findUnique: vi.fn(),
    },
    package: {
      findUnique: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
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

  it('should auto-derive sector, destination, fee budget, docs, and steps from VisaService when visaServiceId is linked', async () => {
    const visaServiceId = '11111111-1111-4111-8111-111111111111';
    mockPrismaService.visaService.findUnique.mockResolvedValue({
      id: visaServiceId,
      countryId: '22222222-2222-4222-8222-222222222222',
      category: 'WORK_PERMIT',
      title: 'Romania Work Permit Assistance',
      agencyServiceFee: 25000,
      applicationProcessSteps: ['Document Review', 'Permit Submission'],
      country: { id: '22222222-2222-4222-8222-222222222222', name: 'Romania' },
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
      assignedToId: 'staff-1',
    });

    await service.create(
      {
        category: 'TOUR' as any,
        customerName: 'Hasan Mahmud',
        source: 'WALK_IN' as any,
        travelerCount: 2,
        stage: 'NEW' as any,
        metadata: { visaServiceId },
      },
      'staff-1',
    );

    expect(mockPrismaService.lead.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          category: 'WORK_PERMIT',
          destination: 'Romania',
          budget: 50000,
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
});
