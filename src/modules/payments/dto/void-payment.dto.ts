import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class VoidPaymentDto {
  @ApiProperty({ example: 'Duplicate entry / incorrect amount entered' })
  @IsString()
  @IsNotEmpty({ message: 'Void reason is required' })
  @MaxLength(300)
  reason!: string;
}
