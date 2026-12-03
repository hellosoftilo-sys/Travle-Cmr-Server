import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class DeleteLeadDto {
  @ApiProperty({
    example: 'Duplicate inquiry entered by mistake',
    description: 'Mandatory reason explaining why this lead is being removed',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Deletion reason is required' })
  @MinLength(3, { message: 'Deletion reason must be at least 3 characters' })
  @MaxLength(500, { message: 'Deletion reason must not exceed 500 characters' })
  reason!: string;

  @ApiProperty({
    example: 'confirm',
    description:
      'Must type "confirm" (case-insensitive) to verify soft deletion',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Please type "confirm" to confirm deletion' })
  @Matches(/^confirm$/i, {
    message: 'You must type "confirm" to delete this lead',
  })
  confirmation!: string;
}
