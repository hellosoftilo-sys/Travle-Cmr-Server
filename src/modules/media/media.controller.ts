import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { StaffRole } from '../../generated/prisma/client.js';
import { CreateUploadSignatureDto } from './dto/create-upload-signature.dto.js';
import { MediaService } from './media.service.js';

@ApiTags('Media')
@ApiBearerAuth()
@Controller('admin/media')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('upload-signature')
  @Roles(StaffRole.OWNER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Generate signed Cloudinary upload parameters for destination photos (Admin only)',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed Cloudinary upload parameters',
  })
  createUploadSignature(@Body() dto: CreateUploadSignatureDto) {
    return this.mediaService.createCloudinaryUploadSignature(dto);
  }
}
