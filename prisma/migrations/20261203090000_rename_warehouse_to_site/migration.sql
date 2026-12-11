-- DropForeignKey
ALTER TABLE "locations" DROP CONSTRAINT "locations_warehouseId_organizationId_fkey";

-- RenameTable and Constraints (preserves all existing site records)
ALTER TABLE "warehouses" RENAME TO "sites";
ALTER TABLE "sites" RENAME CONSTRAINT "warehouses_pkey" TO "sites_pkey";
ALTER INDEX "warehouses_organizationId_status_idx" RENAME TO "sites_organizationId_status_idx";
ALTER INDEX "warehouses_organizationId_updatedAt_idx" RENAME TO "sites_organizationId_updatedAt_idx";
ALTER INDEX "warehouses_id_organizationId_key" RENAME TO "sites_id_organizationId_key";

-- RenameColumn and Indexes on locations
ALTER TABLE "locations" RENAME COLUMN "warehouseId" TO "siteId";
ALTER INDEX "locations_warehouseId_status_idx" RENAME TO "locations_siteId_status_idx";
ALTER INDEX "locations_organizationId_warehouseId_idx" RENAME TO "locations_organizationId_siteId_idx";

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_siteId_organizationId_fkey" FOREIGN KEY ("siteId", "organizationId") REFERENCES "sites"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
