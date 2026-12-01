import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaUploadScope } from './dto/create-upload-signature.dto.js';
import { MediaService } from './media.service.js';

describe('MediaService', () => {
  let service: MediaService;
  let configValues: Record<string, unknown>;

  beforeEach(() => {
    configValues = {
      cloudName: 'test-cloud',
      apiKey: '1234567890',
      apiSecret: 'unit-test-secret',
      uploadPreset: '',
      folderPrefix: 'softilo/dailyFly',
      allowedImageFormats: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'heic'],
      maxImageBytes: 15728640,
    };

    const configMock = {
      get: vi.fn((key: string) =>
        key === 'app.cloudinary' ? configValues : undefined,
      ),
    } as unknown as ConfigService;

    service = new MediaService(configMock);
  });

  it('generates a valid Cloudinary SHA-1 upload signature and hides apiSecret', () => {
    const result = service.createCloudinaryUploadSignature({
      scope: MediaUploadScope.COUNTRIES,
      fileName: 'malaysia.webp',
      mimeType: 'image/webp',
      fileSize: 512000,
    });

    expect(result.cloudName).toBe('test-cloud');
    expect(result.apiKey).toBe('1234567890');
    expect(result.folder).toBe('softilo/dailyFly/countries');
    expect(result.uploadUrl).toBe(
      'https://api.cloudinary.com/v1_1/test-cloud/image/upload',
    );
    expect((result as Record<string, unknown>).apiSecret).toBeUndefined();

    const expectedSig = createHash('sha1')
      .update(
        `folder=softilo/dailyFly/countries&timestamp=${result.timestamp}unit-test-secret`,
      )
      .digest('hex');
    expect(result.signature).toBe(expectedSig);
  });

  it('includes upload_preset in signature calculation when configured', () => {
    configValues.uploadPreset = 'dailyfly_signed';

    const result = service.createCloudinaryUploadSignature({
      scope: MediaUploadScope.COUNTRIES,
      fileName: 'romania.jpg',
      mimeType: 'image/jpeg',
      fileSize: 100000,
    });

    const expectedSig = createHash('sha1')
      .update(
        `folder=softilo/dailyFly/countries&timestamp=${result.timestamp}&upload_preset=dailyfly_signedunit-test-secret`,
      )
      .digest('hex');
    expect(result.uploadPreset).toBe('dailyfly_signed');
    expect(result.signature).toBe(expectedSig);
  });

  it('rejects files exceeding PORTFOLIO_MAX_IMAGE_BYTES', () => {
    expect(() =>
      service.createCloudinaryUploadSignature({
        scope: MediaUploadScope.COUNTRIES,
        fileName: 'huge.png',
        mimeType: 'image/png',
        fileSize: 16 * 1024 * 1024,
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects unsupported file extensions or MIME types', () => {
    expect(() =>
      service.createCloudinaryUploadSignature({
        scope: MediaUploadScope.COUNTRIES,
        fileName: 'script.svg',
        mimeType: 'image/svg+xml',
        fileSize: 2048,
      }),
    ).toThrow(BadRequestException);
  });

  it('throws ServiceUnavailableException when Cloudinary credentials are missing', () => {
    configValues.cloudName = '';
    configValues.apiSecret = '';

    expect(() =>
      service.createCloudinaryUploadSignature({
        scope: MediaUploadScope.COUNTRIES,
        fileName: 'canada.jpg',
        mimeType: 'image/jpeg',
        fileSize: 1024,
      }),
    ).toThrow(ServiceUnavailableException);
  });
});
