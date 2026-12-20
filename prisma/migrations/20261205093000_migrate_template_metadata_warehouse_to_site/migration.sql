-- Migrate JSONB metadata.warehouse -> metadata.site in templates (preserves existing draft site values)
UPDATE "templates"
SET "metadata" = CASE
  WHEN jsonb_typeof("metadata"->'site') = 'string' AND btrim("metadata"->>'site') <> ''
    THEN "metadata" - 'warehouse'
  WHEN jsonb_typeof("metadata"->'warehouse') = 'string'
    THEN ("metadata" - 'warehouse') || jsonb_build_object('site', "metadata"->'warehouse')
  ELSE "metadata" - 'warehouse'
END
WHERE "metadata" ? 'warehouse';

-- Migrate JSONB metadata.warehouse -> metadata.site in template_versions (preserves existing published snapshots)
UPDATE "template_versions"
SET "metadata" = CASE
  WHEN jsonb_typeof("metadata"->'site') = 'string' AND btrim("metadata"->>'site') <> ''
    THEN "metadata" - 'warehouse'
  WHEN jsonb_typeof("metadata"->'warehouse') = 'string'
    THEN ("metadata" - 'warehouse') || jsonb_build_object('site', "metadata"->'warehouse')
  ELSE "metadata" - 'warehouse'
END
WHERE "metadata" ? 'warehouse';
