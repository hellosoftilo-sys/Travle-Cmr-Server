import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  validateSync,
} from 'class-validator';

export enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

export class EnvironmentVariables {
  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV: Environment = Environment.Development;

  @IsNumber()
  @IsOptional()
  PORT: number = 5000;

  @IsString()
  DATABASE_URL: string = '';

  @IsString()
  @IsOptional()
  FRONTEND_URL: string = 'http://localhost:3000';

  @IsString()
  @IsOptional()
  JWT_ACCESS_SECRET: string = 'travelpilot-access-secret-min-32-chars-long';

  @IsString()
  @IsOptional()
  JWT_REFRESH_SECRET: string = 'travelpilot-refresh-secret-min-32-chars-long';

  @IsString()
  @IsOptional()
  JWT_ACCESS_EXPIRES_IN: string = '15m';

  @IsString()
  @IsOptional()
  JWT_REFRESH_EXPIRES_IN: string = '7d';

  @IsString()
  @IsOptional()
  OPENAI_API_KEY?: string;

  @IsString()
  @IsOptional()
  OPENAI_MODEL: string = 'gpt-4o-mini';

  @IsString()
  @IsOptional()
  CLOUDINARY_CLOUD_NAME?: string;

  @IsString()
  @IsOptional()
  CLOUDINARY_API_KEY?: string;

  @IsString()
  @IsOptional()
  CLOUDINARY_API_SECRET?: string;

  @IsString()
  @IsOptional()
  CLOUDINARY_UPLOAD_PRESET?: string;

  @IsString()
  @IsOptional()
  CLOUDINARY_FOLDER_PREFIX: string = 'softilo/dailyFly';

  @IsString()
  @IsOptional()
  PORTFOLIO_ALLOWED_IMAGE_FORMATS: string = 'jpg,jpeg,png,webp,avif,heic';

  @IsString()
  @IsOptional()
  PORTFOLIO_ALLOWED_VIDEO_FORMATS?: string;

  @IsNumber()
  @IsOptional()
  PORTFOLIO_MAX_IMAGE_BYTES: number = 15728640;

  @IsNumber()
  @IsOptional()
  PORTFOLIO_MAX_VIDEO_BYTES?: number;
}

export function validate(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    throw new Error(`Config validation error: ${errors.toString()}`);
  }

  return validatedConfig;
}
