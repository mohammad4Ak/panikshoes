CREATE TYPE "ProductStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

ALTER TABLE "Product"
  ADD COLUMN "status" "ProductStatus" NOT NULL DEFAULT 'PUBLISHED',
  ALTER COLUMN "price" DROP NOT NULL,
  ALTER COLUMN "categoryId" DROP NOT NULL;

ALTER TABLE "Product" ADD CONSTRAINT "Product_published_details_required"
  CHECK ("status" <> 'PUBLISHED' OR ("price" IS NOT NULL AND "price" > 0 AND "categoryId" IS NOT NULL));

ALTER TABLE "Product" ALTER COLUMN "status" SET DEFAULT 'DRAFT';

CREATE INDEX "Product_status_createdAt_idx" ON "Product"("status", "createdAt");
