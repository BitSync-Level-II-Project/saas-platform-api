import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { Prisma } from '../generated/prisma/client.js';
import { TemplateFieldDto, TemplateFieldType } from './dto/template-field.dto.js';

export function serializeTemplateField(
  field: TemplateFieldDto,
): Prisma.InputJsonObject {
  return {
    id: field.id,
    type: field.type,
    label: field.label,
    required: field.required,

    ...(field.type === 'dropdown' ? { options: field.options ?? [] } : {}),

    ...(field.type === 'number'
      ? {
          min: field.min ?? null,
          max: field.max ?? null,
        }
      : {}),

    ...(field.type === TemplateFieldType.Photo && field.intervalSeconds != null
      ? { intervalSeconds: field.intervalSeconds }
      : {}),
  };
}

type SnapshotSource = {
  name: string;
  metadata: Prisma.JsonValue;
  fields: Prisma.JsonValue;
};

export function prepareTemplateSnapshot(
  source: SnapshotSource,
): {
  metadata: Prisma.InputJsonObject;
  fields: Prisma.InputJsonArray;
} {
  const errors: string[] = [];

  if (source.name.trim() === '') {
    errors.push('Enter a template name.');
  }

  const rawMetadata: Record<string, Prisma.InputJsonValue | null> =
    source.metadata !== null &&
    typeof source.metadata === 'object' &&
    !Array.isArray(source.metadata)
      ? { ...(source.metadata as Record<string, Prisma.InputJsonValue | null>) }
      : {};

  const legacySiteKey = 'warehouse';
  const resolvedSite =
    typeof rawMetadata.site === 'string' && rawMetadata.site.trim() !== ''
      ? rawMetadata.site.trim()
      : typeof rawMetadata[legacySiteKey] === 'string' &&
          rawMetadata[legacySiteKey].trim() !== ''
        ? rawMetadata[legacySiteKey].trim()
        : '';

  delete rawMetadata[legacySiteKey];

  if (resolvedSite === '') {
    errors.push('Select an applicable site.');
  } else {
    rawMetadata.site = resolvedSite;
  }

  const metadata: Prisma.InputJsonObject = rawMetadata;

  if (
    !Array.isArray(source.fields) ||
    source.fields.length === 0 ||
    source.fields.length > 200
  ) {
    throw new BadRequestException([
      ...errors,
      'A published template must have between 1 and 200 fields.',
    ]);
  }

  const fields: Prisma.InputJsonObject[] = [];
  const fieldIds = new Set<string>();
  let timedPhotoCount = 0;
  let dateTimeCount = 0;
  let hasIncompatibleTimedMix = false;
  let hasOptionalTimedField = false;

  source.fields.forEach((rawField, index) => {
    const prefix = `Field ${index + 1}`;

    if (
      rawField === null ||
      typeof rawField !== 'object' ||
      Array.isArray(rawField)
    ) {
      errors.push(`${prefix}: Invalid configuration.`);
      return;
    }

    const field = plainToInstance(TemplateFieldDto, rawField);

    const structuralErrors = validateSync(field, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    if (structuralErrors.length > 0) {
      errors.push(`${prefix}: Invalid configuration.`);
      return;
    }

    if (fieldIds.has(field.id)) {
      errors.push(`${prefix}: Duplicate field ID.`);
    }

    fieldIds.add(field.id);

    if (field.label.trim() === '') {
      errors.push(`${prefix}: Enter a field label.`);
    }

    if (field.type === 'dropdown') {
      const options = field.options ?? [];

      if (
        options.length === 0 ||
        options.some((option) => option.trim() === '')
      ) {
        errors.push(`${prefix}: Add non-empty dropdown options.`);
      }

      const normalizedOptions = options.map((option) =>
        option.trim().toLowerCase(),
      );

      if (new Set(normalizedOptions).size !== options.length) {
        errors.push(`${prefix}: Remove duplicate dropdown options.`);
      }
    }

    if (
      field.type === 'number' &&
      field.min != null &&
      field.max != null &&
      field.min > field.max
    ) {
      errors.push(
        `${prefix}: Maximum must be greater than or equal to minimum.`,
      );
    }

    if (
      field.intervalSeconds != null &&
      field.type !== TemplateFieldType.Photo
    ) {
      errors.push(`${prefix}: Interval seconds only applies to Photo fields.`);
    }

    const isTimedPhoto =
      field.type === TemplateFieldType.Photo && field.intervalSeconds != null;
    if (isTimedPhoto) {
      timedPhotoCount += 1;
      if (!field.required) hasOptionalTimedField = true;
    } else if (field.type === TemplateFieldType.DateTime) {
      dateTimeCount += 1;
      if (!field.required) hasOptionalTimedField = true;
    } else {
      hasIncompatibleTimedMix = true;
    }

    fields.push(serializeTemplateField(field));
  });

  if (timedPhotoCount > 0) {
    if (hasIncompatibleTimedMix) {
      errors.push(
        'Timed station templates can only include Timed Station Photo and Date / Time fields.',
      );
    }
    if (hasOptionalTimedField) {
      errors.push('All fields in a timed station template must be required.');
    }
    if (timedPhotoCount !== dateTimeCount) {
      errors.push(
        'Each timed station photo must be paired with a Date / Time field.',
      );
    }
  }

  if (errors.length > 0) {
    throw new BadRequestException(errors);
  }

  return { metadata, fields };
}