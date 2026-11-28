import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { VisaServicesService } from './visa-services.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AgencyServiceStatus,
  VisaCategory,
  VisaPublicationStatus,
} from '../../generated/prisma/client.js';

describe('VisaServicesService', () => {
  let service: VisaServicesService;
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      country: {
        findUnique: vi.fn(),
        count: vi.fn(),
      },
      visaService: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        count: vi.fn(),
        groupBy: vi.fn(),
      },
      visaServiceRequirement: {
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
      visaInquiry: {
        count: vi.fn(),
      },
      lead: {
        count: vi.fn(),
      },
      auditLog: {
        create: vi.fn(),
      },
      $transaction: vi.fn((cb: any) => cb(prismaMock)),
    };
    service = new VisaServicesService(prismaMock as unknown as PrismaService);
  });

  it('should create multiple visa services for one country', async () => {
    prismaMock.country.findUnique.mockResolvedValue({
      id: 'country-a',
      name: 'Example Destination A',
    });
    prismaMock.visaService.findUnique.mockResolvedValue(null);

    prismaMock.visaService.create.mockResolvedValueOnce({
      id: 'vs-1',
      countryId: 'country-a',
      title: 'Student Visa Assistance',
      slug: 'student-visa-assistance',
      category: VisaCategory.STUDENT_VISA,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
    });

    const s1 = await service.create(
      {
        countryId: 'country-a',
        category: VisaCategory.STUDENT_VISA,
        title: 'Student Visa Assistance',
        shortDescription: 'Example content for development only',
        fullDescription: 'Full example description for development only.',
        currency: 'BDT',
        displayOrder: 1,
        isFeatured: true,
        publicationStatus: VisaPublicationStatus.PUBLISHED,
        serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
        requirements: [
          {
            title: 'Valid Passport',
            isMandatory: true,
            displayOrder: 1,
          },
        ],
      },
      'admin-1',
    );

    expect(s1.slug).toBe('student-visa-assistance');

    prismaMock.visaService.create.mockResolvedValueOnce({
      id: 'vs-2',
      countryId: 'country-a',
      title: 'Work Permit Assistance',
      slug: 'work-permit-assistance',
      category: VisaCategory.WORK_PERMIT,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
    });

    const s2 = await service.create(
      {
        countryId: 'country-a',
        category: VisaCategory.WORK_PERMIT,
        title: 'Work Permit Assistance',
        shortDescription: 'Example content for development only',
        fullDescription: 'Full example description for development only.',
        currency: 'BDT',
        displayOrder: 2,
        isFeatured: false,
        publicationStatus: VisaPublicationStatus.PUBLISHED,
        serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
      },
      'admin-1',
    );

    expect(s2.serviceStatus).toBe(AgencyServiceStatus.TEMPORARILY_PAUSED);
  });

  it('should strictly filter for PUBLISHED status on public listing and detail', async () => {
    prismaMock.visaService.count.mockResolvedValue(1);
    prismaMock.visaService.findMany.mockResolvedValue([
      {
        id: 'vs-1',
        title: 'Student Visa Assistance',
        publicationStatus: VisaPublicationStatus.PUBLISHED,
      },
    ]);

    const publicList = await service.findPublicAll({
      page: 1,
      limit: 20,
      sortOrder: 'asc',
    });

    expect(publicList.data).toHaveLength(1);
    expect(prismaMock.visaService.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          publicationStatus: VisaPublicationStatus.PUBLISHED,
        }),
      }),
    );

    // Unpublished service should throw NotFoundException on public detail
    prismaMock.visaService.findFirst.mockResolvedValue(null);
    await expect(
      service.findPublicByCountryAndServiceSlug(
        'example-destination-a',
        'draft-service',
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('should safely soft-archive a referenced visa service', async () => {
    prismaMock.visaService.findUnique.mockResolvedValue({
      id: 'vs-1',
      title: 'Student Visa Assistance',
      country: { name: 'Example Destination A' },
    });
    prismaMock.visaService.update.mockResolvedValue({
      id: 'vs-1',
      publicationStatus: VisaPublicationStatus.ARCHIVED,
      serviceStatus: AgencyServiceStatus.NOT_OFFERED,
    });

    const res = await service.softArchive('vs-1', 'admin-1');
    expect(res.publicationStatus).toBe(VisaPublicationStatus.ARCHIVED);
    expect(res.serviceStatus).toBe(AgencyServiceStatus.NOT_OFFERED);
  });

  it('returns country details and relatedServices from single detail query', async () => {
    prismaMock.visaService.findFirst.mockResolvedValue({
      id: 'vs-1',
      slug: 'student-visa-assistance',
      title: 'Student Visa Assistance',
      country: {
        id: 'country-a',
        name: 'Example Destination A',
        slug: 'example-destination-a',
        visaServices: [
          {
            id: 'vs-2',
            slug: 'work-permit-assistance',
            title: 'Work Permit Assistance',
          },
        ],
      },
      requirements: [],
    });

    const detail = await service.findPublicByCountryAndServiceSlug(
      'example-destination-a',
      'student-visa-assistance',
    );

    expect(prismaMock.visaService.findMany).not.toHaveBeenCalled();
    expect(detail.relatedServices).toHaveLength(1);
    expect((detail.country as any).visaServices).toBeUndefined();
  });

  it('aggregates admin overview counts using groupBy', async () => {
    prismaMock.country.count.mockResolvedValueOnce(4).mockResolvedValueOnce(3);
    prismaMock.visaService.groupBy.mockResolvedValue([
      {
        publicationStatus: VisaPublicationStatus.PUBLISHED,
        serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
        _count: { _all: 5 },
      },
      {
        publicationStatus: VisaPublicationStatus.PUBLISHED,
        serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
        _count: { _all: 2 },
      },
      {
        publicationStatus: VisaPublicationStatus.DRAFT,
        serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
        _count: { _all: 1 },
      },
    ]);
    prismaMock.visaInquiry.count.mockResolvedValue(9);
    prismaMock.lead.count.mockResolvedValue(7);

    const overview = await service.getAdminOverview();

    expect(overview).toEqual({
      totalCountries: 4,
      countriesWithPublishedServices: 3,
      publishedServicesCount: 7,
      acceptingInquiriesCount: 5,
      pausedServicesCount: 3,
      visaInquiriesCount: 9,
      visaLeadsCount: 7,
    });
  });

  it('defaults availableQuantity and totalQuantity to minimum 1 when creating a visa service', async () => {
    prismaMock.country.findUnique.mockResolvedValue({
      id: 'country-a',
      name: 'Example Destination A',
    });
    prismaMock.visaService.findUnique.mockResolvedValue(null);
    prismaMock.visaService.create.mockResolvedValue({
      id: 'vs-default-1',
      totalQuantity: 1,
      availableQuantity: 1,
    });

    await service.create(
      {
        countryId: 'country-a',
        category: VisaCategory.WORK_PERMIT,
        title: 'Romania Work Visa',
        shortDescription: 'Work visa guidance',
        fullDescription: 'Detailed work visa guidance',
        currency: 'BDT',
        displayOrder: 0,
        isFeatured: false,
        publicationStatus: VisaPublicationStatus.DRAFT,
        serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
      } as any,
      'admin-1',
    );

    expect(prismaMock.visaService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          totalQuantity: 1,
          availableQuantity: 1,
        }),
      }),
    );
  });

  it('rejects publishing a visa service when availableQuantity is 0', async () => {
    prismaMock.visaService.findUnique.mockResolvedValue({
      id: 'vs-zero',
      title: 'Empty Quota Visa',
      availableQuantity: 0,
      totalQuantity: 1,
      publicationStatus: VisaPublicationStatus.DRAFT,
      serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
      requirements: [],
    });

    await expect(
      service.update(
        'vs-zero',
        { publicationStatus: VisaPublicationStatus.PUBLISHED },
        'admin-1',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('forces DRAFT and TEMPORARILY_PAUSED when admin sets availableQuantity to 0', async () => {
    prismaMock.visaService.findUnique.mockResolvedValue({
      id: 'vs-active',
      title: 'Hungary Work Permit',
      availableQuantity: 2,
      totalQuantity: 2,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
      requirements: [],
    });
    prismaMock.visaService.update.mockResolvedValue({
      id: 'vs-active',
      title: 'Hungary Work Permit',
      availableQuantity: 0,
      totalQuantity: 2,
      publicationStatus: VisaPublicationStatus.DRAFT,
      serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
    });

    await service.update('vs-active', { availableQuantity: 0 }, 'admin-1');

    expect(prismaMock.visaService.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          availableQuantity: 0,
          totalQuantity: 2,
          publicationStatus: VisaPublicationStatus.DRAFT,
          serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
          isFeatured: false,
        }),
      }),
    );
  });
});
