import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  AgencyServiceStatus,
  Prisma,
  VisaPublicationStatus,
} from '../../generated/prisma/client.js';

export type VisaQuotaTrigger = 'PUBLIC_VISA_INQUIRY' | 'STAFF_LEAD_CREATED';

export interface ConsumeVisaSlotOptions {
  visaServiceId: string;
  countryId?: string;
  slots: number;
  actorId?: string | null;
  trigger: VisaQuotaTrigger;
}

export interface ConsumeVisaSlotResult {
  visaServiceId: string;
  title: string;
  previousQuantity: number;
  remainingQuantity: number;
  autoUnpublished: boolean;
}

/**
 * Atomically reserves quota slots for a published VisaService inside an active
 * transaction and auto-unpublishes the service when remaining slots hit 0.
 */
export async function consumeVisaServiceSlot(
  tx: Prisma.TransactionClient,
  options: ConsumeVisaSlotOptions,
): Promise<ConsumeVisaSlotResult> {
  const slots = Math.max(1, Math.floor(options.slots || 1));

  const current = await tx.visaService.findFirst({
    where: {
      id: options.visaServiceId,
      ...(options.countryId ? { countryId: options.countryId } : {}),
    },
    select: {
      id: true,
      title: true,
      countryId: true,
      publicationStatus: true,
      serviceStatus: true,
      availableQuantity: true,
    },
  });

  if (
    !current ||
    current.publicationStatus !== VisaPublicationStatus.PUBLISHED
  ) {
    throw new NotFoundException(
      'Selected visa service offering is not available publicly',
    );
  }

  if (
    current.serviceStatus === AgencyServiceStatus.TEMPORARILY_PAUSED ||
    current.serviceStatus === AgencyServiceStatus.NOT_OFFERED
  ) {
    throw new ConflictException(
      `The agency is not currently accepting new inquiries for '${current.title}'`,
    );
  }

  if (current.availableQuantity < slots) {
    throw new ConflictException(
      current.availableQuantity <= 0
        ? `All quota slots for '${current.title}' are currently filled`
        : `Only ${current.availableQuantity} visa slot(s) remaining for '${current.title}', cannot allocate ${slots}`,
    );
  }

  const decremented = await tx.visaService.updateMany({
    where: {
      id: current.id,
      publicationStatus: VisaPublicationStatus.PUBLISHED,
      serviceStatus: {
        in: [
          AgencyServiceStatus.ACCEPTING_INQUIRIES,
          AgencyServiceStatus.LIMITED,
        ],
      },
      availableQuantity: { gte: slots },
    },
    data: {
      availableQuantity: { decrement: slots },
    },
  });

  if (decremented.count === 0) {
    throw new ConflictException(
      `Quota slots for '${current.title}' are no longer available`,
    );
  }

  const afterDecrement = await tx.visaService.findUnique({
    where: { id: current.id },
    select: { availableQuantity: true },
  });

  const remainingQuantity = Math.max(
    0,
    afterDecrement
      ? afterDecrement.availableQuantity
      : current.availableQuantity - slots,
  );

  let autoUnpublished = false;
  if (remainingQuantity <= 0) {
    await tx.visaService.update({
      where: { id: current.id },
      data: {
        availableQuantity: 0,
        publicationStatus: VisaPublicationStatus.DRAFT,
        serviceStatus: AgencyServiceStatus.TEMPORARILY_PAUSED,
        isFeatured: false,
        ...(options.actorId ? { updatedById: options.actorId } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: options.actorId ?? null,
        action: 'VISA_SERVICE_AUTO_UNPUBLISHED',
        entityType: 'VisaService',
        entityId: current.id,
        metadata: {
          title: current.title,
          countryId: current.countryId,
          reason: 'QUOTA_EXHAUSTED',
          trigger: options.trigger,
          slotsConsumed: slots,
          previousQuantity: current.availableQuantity,
          remainingQuantity: 0,
        },
      },
    });

    autoUnpublished = true;
  }

  return {
    visaServiceId: current.id,
    title: current.title,
    previousQuantity: current.availableQuantity,
    remainingQuantity,
    autoUnpublished,
  };
}
