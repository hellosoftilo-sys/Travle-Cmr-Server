import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { VisaInquiriesService } from './visa-inquiries.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AgencyServiceStatus,
  CountryCoverageStatus,
  LeadSource,
  VisaCategory,
  VisaPublicationStatus,
} from '../../generated/prisma/client.js';

describe('VisaInquiriesService', () => {
  let service: VisaInquiriesService;
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      country: {
        findUnique: vi.fn(),
      },
      visaService: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        updateMany: vi.fn(),
        update: vi.fn(),
      },
      lead: {
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      visaInquiry: {
        create: vi.fn(),
        count: vi.fn(),
        findMany: vi.fn(),
      },
      auditLog: {
        create: vi.fn(),
      },
      $transaction: vi.fn((cb: any) => cb(prismaMock)),
    };
    service = new VisaInquiriesService(prismaMock as unknown as PrismaService);
  });

  it('should submit a valid visa inquiry and associate it with a CRM Lead', async () => {
    prismaMock.country.findUnique.mockResolvedValue({
      id: 'country-a',
      name: 'Example Destination A',
      coverageStatus: CountryCoverageStatus.ACTIVE,
    });
    prismaMock.visaService.findFirst.mockResolvedValue({
      id: 'vs-1',
      countryId: 'country-a',
      title: 'Student Visa Assistance',
      category: VisaCategory.STUDENT_VISA,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
      availableQuantity: 3,
      agencyServiceFee: 25000,
      requirements: [{ title: 'Valid Passport', isMandatory: true }],
    });
    prismaMock.visaService.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.visaService.findUnique.mockResolvedValue({
      availableQuantity: 2,
    });
    prismaMock.lead.findFirst.mockResolvedValue(null);
    prismaMock.lead.create.mockResolvedValue({
      id: 'lead-101',
      trackingCode: 'SV-123456',
      customerName: 'Applicant One',
    });
    prismaMock.visaInquiry.create.mockResolvedValue({
      id: 'inq-101',
      leadId: 'lead-101',
      createdAt: new Date(),
    });

    const res = await service.submitPublicInquiry({
      fullName: 'Applicant One',
      phone: '+8801711000000',
      email: 'applicant@example.com',
      countryId: 'country-a',
      visaServiceId: 'vs-1',
      message: 'Please advise on intake checklist.',
      consentGiven: true,
      source: LeadSource.WEBSITE,
    });

    expect(res.leadId).toBe('lead-101');
    expect(res.trackingCode).toBe('SV-123456');
    expect(prismaMock.visaService.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { availableQuantity: { decrement: 1 } },
      }),
    );
    expect(prismaMock.visaService.update).not.toHaveBeenCalled();
    expect(prismaMock.lead.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          visaServiceId: 'vs-1',
          allocatedSlots: 1,
        }),
      }),
    );
    expect(prismaMock.visaInquiry.create).toHaveBeenCalledTimes(1);
  });

  it('should reject inquiry submission when visa service is TEMPORARILY_PAUSED', async () => {
    prismaMock.country.findUnique.mockResolvedValue({
      id: 'country-a',
      name: 'Example Destination A',
      coverageStatus: CountryCoverageStatus.ACTIVE,
    });
    prismaMock.visaService.findFirst.mockResolvedValue({
      id: 'vs-2',
      countryId: 'country-a',
      title: 'Work Permit Assistance',
      category: VisaCategory.WORK_PERMIT,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
      availableQuantity: 2,
      requirements: [],
    });

    await expect(
      service.submitPublicInquiry({
        fullName: 'Applicant Two',
        phone: '+8801711999999',
        countryId: 'country-a',
        visaServiceId: 'vs-2',
        consentGiven: true,
        source: LeadSource.WEBSITE,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('should auto-unpublish visa service to DRAFT + TEMPORARILY_PAUSED when final slot reaches 0', async () => {
    prismaMock.country.findUnique.mockResolvedValue({
      id: 'country-a',
      name: 'Romania',
      coverageStatus: CountryCoverageStatus.ACTIVE,
    });
    prismaMock.visaService.findFirst.mockResolvedValue({
      id: 'vs-last',
      countryId: 'country-a',
      title: 'Romania Work Visa',
      category: VisaCategory.WORK_PERMIT,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
      availableQuantity: 1,
      agencyServiceFee: 300000,
      requirements: [],
    });
    prismaMock.visaService.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.visaService.findUnique.mockResolvedValue({
      availableQuantity: 0,
    });
    prismaMock.visaService.update.mockResolvedValue({
      id: 'vs-last',
      availableQuantity: 0,
      publicationStatus: VisaPublicationStatus.DRAFT,
      serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
    });
    prismaMock.lead.findFirst.mockResolvedValue(null);
    prismaMock.lead.create.mockResolvedValue({
      id: 'lead-last',
      trackingCode: 'WP-999999',
      customerName: 'Final Applicant',
    });
    prismaMock.visaInquiry.create.mockResolvedValue({
      id: 'inq-last',
      leadId: 'lead-last',
      createdAt: new Date(),
    });

    await service.submitPublicInquiry({
      fullName: 'Final Applicant',
      phone: '+8801711888888',
      countryId: 'country-a',
      visaServiceId: 'vs-last',
      consentGiven: true,
      source: LeadSource.WEBSITE,
    });

    expect(prismaMock.visaService.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'vs-last' },
        data: expect.objectContaining({
          availableQuantity: 0,
          publicationStatus: VisaPublicationStatus.DRAFT,
          serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
          isFeatured: false,
        }),
      }),
    );
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'VISA_SERVICE_AUTO_UNPUBLISHED',
          entityId: 'vs-last',
        }),
      }),
    );
  });

  it('should reject inquiry submission with ConflictException when availableQuantity is 0', async () => {
    prismaMock.country.findUnique.mockResolvedValue({
      id: 'country-a',
      name: 'Romania',
      coverageStatus: CountryCoverageStatus.ACTIVE,
    });
    prismaMock.visaService.findFirst.mockResolvedValue({
      id: 'vs-empty',
      countryId: 'country-a',
      title: 'Romania Work Visa',
      category: VisaCategory.WORK_PERMIT,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: AgencyServiceStatus.ACCEPTING_INQUIRIES,
      availableQuantity: 0,
      requirements: [],
    });

    await expect(
      service.submitPublicInquiry({
        fullName: 'Late Applicant',
        phone: '+8801711777777',
        countryId: 'country-a',
        visaServiceId: 'vs-empty',
        consentGiven: true,
        source: LeadSource.WEBSITE,
      }),
    ).rejects.toThrow(ConflictException);
  });
});
