-- RenameColumn on tasks (preserves all existing task records)
ALTER TABLE "tasks" RENAME COLUMN "warehouse" TO "site";
