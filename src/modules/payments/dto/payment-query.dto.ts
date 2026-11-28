import { IsDateString, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import {
  PaymentMethod,
  PaymentStatus,
} from '../../../generated/prisma/client.js';

export const PAYMENT_SEARCHABLE_FIELDS = ['receiptNumber', 'reference', 'note'];

export const PAYMENT_ALLOWED_SORT_FIELDS = [
  'paidAt',
  'createdAt',
  'amount',
  'receiptNumber',
  'status',
  'method',
];

export class PaymentQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  @IsOptional()
  method?: PaymentMethod;

  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsEnum(PaymentStatus)
  @IsOptional()
  status?: PaymentStatus;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  leadId?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  paidFrom?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  paidTo?: string;
}
