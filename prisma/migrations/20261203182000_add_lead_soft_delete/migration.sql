-- AlterTable: Add soft-delete fields to leads for non-destructive hiding and developer recovery
ALTER TABLE "leads"
ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "deletedById" TEXT,
ADD COLUMN IF NOT EXISTS "deletionReason" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "leads_deletedAt_idx" ON "leads"("deletedAt");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "leads" ADD CONSTRAINT "leads_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "staff_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
