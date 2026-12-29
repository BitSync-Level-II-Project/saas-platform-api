import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { prepareTemplateSnapshot } from './prepare-template-snapshot.js';

const field = {
  id: 'equipment-id',
  type: 'short-text',
  label: 'Equipment ID',
  required: true,
};

function draft(fields: Prisma.JsonValue) {
  return {
    name: 'Equipment Inspection',
    metadata: { site: 'colombo' },
    fields,
  };
}

describe('prepareTemplateSnapshot', () => {
  it('accepts a complete template', () => {
    const result = prepareTemplateSnapshot(draft([field]));

    expect(result.fields).toEqual([field]);
    expect(result.metadata).toEqual({ site: 'colombo' });
  });

  it('normalizes legacy metadata.warehouse into metadata.site when publishing a pre-rename draft', () => {
    const result = prepareTemplateSnapshot({
      name: 'Pre-Rename Inspection',
      metadata: { industry: 'Logistics', warehouse: 'colombo' },
      fields: [field],
    });

    expect(result.metadata).toEqual({
      industry: 'Logistics',
      site: 'colombo',
    });
    expect(result.fields).toEqual([field]);
  });

  const invalidCases: Array<{
    name: string;
    fields: Prisma.JsonValue;
  }> = [
    { name: 'empty fields', fields: [] },
    {
      name: 'blank label',
      fields: [{ ...field, label: ' ' }],
    },
    {
      name: 'duplicate field IDs',
      fields: [field, { ...field, label: 'Another field' }],
    },
    {
      name: 'unsupported field type',
      fields: [{ ...field, type: 'unsupported' }],
    },
    {
      name: 'duplicate dropdown options',
      fields: [{
        ...field,
        type: 'dropdown',
        options: ['Good', ' good '],
      }],
    },
    {
      name: 'invalid number range',
      fields: [{
        ...field,
        type: 'number',
        min: 10,
        max: 1,
      }],
    },
  ];

  it.each(invalidCases)('rejects $name', ({ fields }) => {
    expect(() => prepareTemplateSnapshot(draft(fields)))
      .toThrow(BadRequestException);
  });

  it('preserves intervalSeconds on configurable timed station photo and date-time pairs', () => {
    const timedFields = [
      { id: 'photo_1', type: 'photo', label: 'Photo 1', required: true, intervalSeconds: 10 },
      { id: 'captured_1', type: 'date-time', label: 'Captured 1 (UTC)', required: true },
      { id: 'photo_2', type: 'photo', label: 'Photo 2', required: true, intervalSeconds: 15 },
      { id: 'captured_2', type: 'date-time', label: 'Captured 2 (UTC)', required: true },
    ];

    const result = prepareTemplateSnapshot({
      name: 'Custom Timed Bay Check',
      metadata: { site: 'colombo' },
      fields: timedFields,
    });

    expect(result.fields).toEqual(timedFields);
  });

  const invalidTimedCases: Array<{
    name: string;
    fields: Prisma.JsonValue;
  }> = [
    {
      name: 'intervalSeconds on non-photo field',
      fields: [{ ...field, intervalSeconds: 5 }],
    },
    {
      name: 'intervalSeconds below 1',
      fields: [
        { id: 'photo_1', type: 'photo', label: 'Photo 1', required: true, intervalSeconds: 0 },
        { id: 'captured_1', type: 'date-time', label: 'Captured 1', required: true },
      ],
    },
    {
      name: 'timed photo mixed with manual field',
      fields: [
        { id: 'photo_1', type: 'photo', label: 'Photo 1', required: true, intervalSeconds: 5 },
        { id: 'captured_1', type: 'date-time', label: 'Captured 1', required: true },
        field,
      ],
    },
    {
      name: 'unpaired timed photo without date-time field',
      fields: [
        { id: 'photo_1', type: 'photo', label: 'Photo 1', required: true, intervalSeconds: 5 },
      ],
    },
    {
      name: 'optional timed photo field',
      fields: [
        { id: 'photo_1', type: 'photo', label: 'Photo 1', required: false, intervalSeconds: 5 },
        { id: 'captured_1', type: 'date-time', label: 'Captured 1', required: true },
      ],
    },
  ];

  it.each(invalidTimedCases)('rejects $name', ({ fields }) => {
    expect(() => prepareTemplateSnapshot(draft(fields))).toThrow(
      BadRequestException,
    );
  });
});