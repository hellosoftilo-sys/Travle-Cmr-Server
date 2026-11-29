import {
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentMethod } from '../../../generated/prisma/client.js';

export class CreatePaymentDto {
  @ApiPropertyOptional({
    description:
      'Optional approved quotation ID (defaults to the lead latest approved quotation)',
  })
  @IsUUID()
  @IsOptional()
  quotationId?: string;

  @ApiPropertyOptional({
    description:
      'Optional total bill cost if recording payment on a custom lead that has no catalog price yet',
    minimum: 0.01,
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @IsOptional()
  totalCost?: number;

  @ApiProperty({ example: 50000, minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive({ message: 'Payment amount must be greater than 0' })
  amount!: number;

  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.CASH })
  @IsEnum(PaymentMethod)
  @IsOptional()
  method: PaymentMethod = PaymentMethod.CASH;

  @ApiPropertyOptional({
    example: 'BKASH-TRX9A82C',
    description: 'Transaction ID, bank ref, or cheque reference',
  })
  @IsString()
  @IsOptional()
  @MaxLength(160)
  reference?: string;

  @ApiPropertyOptional({
    example: 'Booking advance (1st installment)',
  })
  @IsString()
  @IsOptional()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ example: '2026-11-29T00:00:00Z' })
  @IsDateString()
  @IsOptional()
  paidAt?: string;
}
