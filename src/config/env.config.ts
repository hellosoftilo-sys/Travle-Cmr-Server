import { registerAs } from '@nestjs/config';

function cleanEnvValue(value: string | undefined, fallback = ''): string {
  const trimmed = (value ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed || fallback;
}

export const appConfig = registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5000', 10),
  databaseUrl: process.env.DATABASE_URL || '',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  jwt: {
    accessSecret:
      process.env.JWT_ACCESS_SECRET ||
      'travelpilot-access-secret-min-32-chars-long',
    refreshSecret:
      process.env.JWT_REFRESH_SECRET ||
      'travelpilot-refresh-secret-min-32-chars-long',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },
  ai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  },
  cloudinary: {
    cloudName: cleanEnvValue(process.env.CLOUDINARY_CLOUD_NAME),
    apiKey: cleanEnvValue(process.env.CLOUDINARY_API_KEY),
    apiSecret: cleanEnvValue(process.env.CLOUDINARY_API_SECRET),
    uploadPreset: cleanEnvValue(process.env.CLOUDINARY_UPLOAD_PRESET),
    folderPrefix: cleanEnvValue(
      process.env.CLOUDINARY_FOLDER_PREFIX,
      'softilo/dailyFly',
    ).replace(/^\/+|\/+$/g, ''),
    allowedImageFormats: cleanEnvValue(
      process.env.PORTFOLIO_ALLOWED_IMAGE_FORMATS,
      'jpg,jpeg,png,webp,avif,heic',
    )
      .split(',')
      .map((ext) => ext.trim().toLowerCase())
      .filter(Boolean),
    maxImageBytes: Math.max(
      1,
      parseInt(process.env.PORTFOLIO_MAX_IMAGE_BYTES || '15728640', 10) ||
        15728640,
    ),
  },
}));
