import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { PaymentReceiptPdfService } from './payment-receipt-pdf.service.js';

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, PaymentReceiptPdfService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
