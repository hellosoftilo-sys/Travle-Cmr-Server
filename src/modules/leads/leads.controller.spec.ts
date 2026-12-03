import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import { UpdateLeadDto } from './dto/update-lead.dto.js';
import { LeadQueryDto } from './dto/lead-query.dto.js';
import { DeleteLeadDto } from './dto/delete-lead.dto.js';
import { LeadSource, ServiceCategory } from '../../generated/prisma/client.js';
import { TokenService } from '../../common/services/token.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('LeadsController', () => {
  let controller: LeadsController;
  const validationPipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: {
      enableImplicitConversion: true,
    },
  });

  const mockLeadsService = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    softDelete: vi.fn(),
    getNotes: vi.fn(),
    addNote: vi.fn(),
  };

  const mockTokenService = {
    verifyAsync: vi.fn(),
  };

  const mockPrismaService = {
    staffUser: { findUnique: vi.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [LeadsController],
      providers: [
        { provide: LeadsService, useValue: mockLeadsService },
        { provide: TokenService, useValue: mockTokenService },
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    controller = module.get<LeadsController>(LeadsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should accept WALK_IN source in CreateLeadDto, UpdateLeadDto, and LeadQueryDto', async () => {
    const created = await validationPipe.transform(
      {
        category: ServiceCategory.WORK_PERMIT,
        customerName: 'Walk-In Customer',
        source: LeadSource.WALK_IN,
        travelStartDate: '2026-12-10',
        travelerCount: 2,
        budget: 50000,
      },
      { type: 'body', metatype: CreateLeadDto },
    );

    expect(created).toBeInstanceOf(CreateLeadDto);
    expect(created.source).toBe(LeadSource.WALK_IN);

    const updated = await validationPipe.transform(
      { source: LeadSource.WALK_IN },
      { type: 'body', metatype: UpdateLeadDto },
    );
    expect(updated).toBeInstanceOf(UpdateLeadDto);
    expect(updated.source).toBe(LeadSource.WALK_IN);

    const query = await validationPipe.transform(
      { source: LeadSource.WALK_IN },
      { type: 'query', metatype: LeadQueryDto },
    );
    expect(query).toBeInstanceOf(LeadQueryDto);
    expect(query.source).toBe(LeadSource.WALK_IN);
  });

  it('should reject unsupported lead source values in CreateLeadDto', async () => {
    await expect(
      validationPipe.transform(
        {
          customerName: 'Test Customer',
          source: 'UNKNOWN_SOURCE',
        },
        { type: 'body', metatype: CreateLeadDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('should validate DeleteLeadDto requiring both reason and "confirm" confirmation', async () => {
    const valid = await validationPipe.transform(
      {
        reason: '  Duplicate lead entry  ',
        confirmation: ' Confirm ',
      },
      { type: 'body', metatype: DeleteLeadDto },
    );

    expect(valid).toBeInstanceOf(DeleteLeadDto);
    expect(valid.reason).toBe('Duplicate lead entry');
    expect(valid.confirmation).toBe('Confirm');

    await expect(
      validationPipe.transform(
        {
          reason: 'Duplicate lead entry',
          confirmation: 'yes',
        },
        { type: 'body', metatype: DeleteLeadDto },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      validationPipe.transform(
        {
          reason: '  ',
          confirmation: 'confirm',
        },
        { type: 'body', metatype: DeleteLeadDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
