import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CreateUploadSignatureDto,
  MediaUploadScope,
} from './dto/create-upload-signature.dto.js';

export interface CloudinaryConfigShape {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  uploadPreset?: string;
  folderPrefix: string;
  allowedImageFormats: string[];
  maxImageBytes: number;
}

const MIME_TO_EXTENSIONS: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/jpg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/avif': ['avif'],
  'image/heic': ['heic'],
  'image/heif': ['heic', 'heif'],
};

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

@Injectable()
export class MediaService {
  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {}

  private getCloudinaryConfig(): CloudinaryConfigShape {
    const fromApp =
      this.configService.get<CloudinaryConfigShape>('app.cloudinary');
    if (fromApp) {
      return fromApp;
    }

    return {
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
    };
  }

  private assertAllowedFile(
    dto: CreateUploadSignatureDto,
    allowedImageFormats: string[],
    maxImageBytes: number,
  ): void {
    if (dto.fileSize !== undefined && dto.fileSize > maxImageBytes) {
      const maxMb = (maxImageBytes / (1024 * 1024))
        .toFixed(1)
        .replace(/\.0$/, '');
      throw new BadRequestException(
        `Image exceeds maximum allowed size of ${maxMb} MB`,
      );
    }

    const normalizedAllowed = new Set(
      allowedImageFormats.map((ext) => ext.trim().toLowerCase()),
    );

    const fileExt = dto.fileName?.includes('.')
      ? dto.fileName.split('.').pop()?.trim().toLowerCase()
      : undefined;

    if (fileExt && !normalizedAllowed.has(fileExt)) {
      throw new BadRequestException(
        `Unsupported image extension ".${fileExt}". Allowed: ${Array.from(normalizedAllowed).join(', ')}`,
      );
    }

    if (dto.mimeType) {
      const normalizedMime = dto.mimeType.trim().toLowerCase();
      const mappedExts = MIME_TO_EXTENSIONS[normalizedMime];
      const matchesMime =
        mappedExts?.some((candidate) => normalizedAllowed.has(candidate)) ??
        false;
      if (!matchesMime) {
        throw new BadRequestException(
          `Unsupported image MIME type "${dto.mimeType}". Allowed: ${Array.from(normalizedAllowed).join(', ')}`,
        );
      }
    }
  }

  createCloudinaryUploadSignature(dto: CreateUploadSignatureDto) {
    const cfg = this.getCloudinaryConfig();

    if (!cfg.cloudName || !cfg.apiKey || !cfg.apiSecret) {
      throw new ServiceUnavailableException(
        'Cloudinary upload credentials are not configured on the server',
      );
    }

    this.assertAllowedFile(dto, cfg.allowedImageFormats, cfg.maxImageBytes);

    const scope = dto.scope ?? MediaUploadScope.COUNTRIES;
    const prefix = cfg.folderPrefix.replace(/^\/+|\/+$/g, '');
    const folder = prefix ? `${prefix}/${scope}` : scope;
    const timestamp = Math.floor(Date.now() / 1000);

    const paramsToSign: Record<string, string | number> = {
      folder,
      timestamp,
    };

    if (cfg.uploadPreset) {
      paramsToSign['upload_preset'] = cfg.uploadPreset;
    }

    const canonicalString = Object.keys(paramsToSign)
      .sort()
      .map((key) => `${key}=${paramsToSign[key]}`)
      .join('&');

    const signature = createHash('sha1')
      .update(`${canonicalString}${cfg.apiSecret}`)
      .digest('hex');

    return {
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      timestamp,
      folder,
      signature,
      ...(cfg.uploadPreset ? { uploadPreset: cfg.uploadPreset } : {}),
      uploadUrl: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`,
      allowedFormats: cfg.allowedImageFormats,
      maxBytes: cfg.maxImageBytes,
    };
  }
}
