CREATE TYPE "SalesChannel" AS ENUM ('ONLINE', 'IN_PERSON', 'INSTAGRAM', 'OTHER_PLATFORM');

ALTER TABLE "Order"
  ALTER COLUMN "userId" DROP NOT NULL,
  ADD COLUMN "salesChannel" "SalesChannel" NOT NULL DEFAULT 'ONLINE',
  ADD COLUMN "salesPlatform" TEXT,
  ADD COLUMN "salesRecordedById" TEXT,
  ADD CONSTRAINT "Order_online_customer_required" CHECK ("salesChannel" <> 'ONLINE' OR "userId" IS NOT NULL);

CREATE INDEX "Order_salesChannel_createdAt_idx" ON "Order"("salesChannel", "createdAt");
