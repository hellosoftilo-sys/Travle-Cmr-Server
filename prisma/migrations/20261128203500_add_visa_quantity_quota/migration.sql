-- AlterTable
ALTER TABLE "visa_services"
ADD COLUMN IF NOT EXISTS "totalQuantity" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN IF NOT EXISTS "availableQuantity" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "leads"
ADD COLUMN IF NOT EXISTS "visaServiceId" TEXT,
ADD COLUMN IF NOT EXISTS "allocatedSlots" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "visa_services_publicationStatus_availableQuantity_idx"
ON "visa_services"("publicationStatus", "availableQuantity");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "leads_visaServiceId_idx"
ON "leads"("visaServiceId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'leads_visaServiceId_fkey'
  ) THEN
    ALTER TABLE "leads"
    ADD CONSTRAINT "leads_visaServiceId_fkey"
    FOREIGN KEY ("visaServiceId") REFERENCES "visa_services"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
