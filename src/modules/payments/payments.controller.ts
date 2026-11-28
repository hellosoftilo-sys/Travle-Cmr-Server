import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { PaymentsService } from './payments.service.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { VoidPaymentDto } from './dto/void-payment.dto.js';
import { PaymentQueryDto } from './dto/payment-query.dto.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { StaffRole } from '../../generated/prisma/client.js';

@ApiTags('Payments & Finances')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get('leads/:id/payments')
  @Roles(StaffRole.OWNER_ADMIN, StaffRole.SALES_AGENT)
  @ApiOperation({
    summary:
      'Get financial summary (billed, paid, due) and payment history for a lead',
  })
  @ApiResponse({ status: 200, description: 'Lead payment ledger and summary' })
  async findByLead(@Param('id', ParseUUIDPipe) leadId: string) {
    return this.paymentsService.findByLead(leadId);
  }

  @Post('leads/:id/payments')
  @Roles(StaffRole.OWNER_ADMIN, StaffRole.SALES_AGENT)
  @ApiOperation({
    summary:
      'Record an installment payment against an approved quotation/bill for a lead',
  })
  @ApiResponse({
    status: 201,
    description: 'Payment recorded and updated financial summary returned',
  })
  async createForLead(
    @Param('id', ParseUUIDPipe) leadId: string,
    @Body() dto: CreatePaymentDto,
    @CurrentUser('id') recorderId: string,
  ) {
    return this.paymentsService.createForLead(leadId, dto, recorderId);
  }

  @Get('payments')
  @Roles(StaffRole.OWNER_ADMIN, StaffRole.SALES_AGENT)
  @ApiOperation({
    summary: 'List paginated installment payment ledger with filters',
  })
  @ApiResponse({ status: 200, description: 'Paginated payment records' })
  async findAll(@Query() query: PaymentQueryDto) {
    return this.paymentsService.findAll(query);
  }

  @Get('finances/overview')
  @Roles(StaffRole.OWNER_ADMIN, StaffRole.SALES_AGENT)
  @ApiOperation({
    summary:
      'Get agency-wide financial summary, collections by method, and per-file due receivables',
  })
  @ApiResponse({ status: 200, description: 'Finances overview & receivables' })
  async getFinancesOverview() {
    return this.paymentsService.getFinancesOverview();
  }

  @Post('payments/:id/void')
  @Roles(StaffRole.OWNER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Void a mistaken payment entry with mandatory reason (OWNER_ADMIN only)',
  })
  @ApiResponse({ status: 200, description: 'Payment voided and logged' })
  async voidPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidPaymentDto,
    @CurrentUser('id') actorId: string,
  ) {
    return this.paymentsService.voidPayment(id, dto.reason, actorId);
  }

  @Get('payments/:id/receipt')
  @Roles(StaffRole.OWNER_ADMIN, StaffRole.SALES_AGENT)
  @ApiOperation({ summary: 'Download official payment receipt PDF' })
  @ApiResponse({ status: 200, description: 'PDF binary stream' })
  async downloadReceipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const { buffer, filename } =
      await this.paymentsService.generateReceiptPdf(id);

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });

    res.end(Buffer.from(buffer));
  }
}
