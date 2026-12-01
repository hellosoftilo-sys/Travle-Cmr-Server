import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export enum MediaUploadScope {
  COUNTRIES = 'countries',
}

export class CreateUploadSignatureDto {
  @ApiPropertyOptional({
    enum: MediaUploadScope,
    default: MediaUploadScope.COUNTRIES,
  })
  @IsEnum(MediaUploadScope)
  @IsOptional()
  scope: MediaUploadScope = MediaUploadScope.COUNTRIES;

  @ApiPropertyOptional({ example: 'malaysia-skyline.jpg' })
  @IsString()
  @IsOptional()
  @MaxLength(200)
  fileName?: string;

  @ApiPropertyOptional({ example: 'image/jpeg' })
  @IsString()
  @IsOptional()
  @MaxLength(100)
  mimeType?: string;

  @ApiPropertyOptional({ example: 1048576 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  fileSize?: number;
}
