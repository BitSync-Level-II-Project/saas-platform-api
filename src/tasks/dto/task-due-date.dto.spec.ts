import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateTaskDto } from './create-task.dto.js';
import { isCalendarDate } from './is-calendar-date.js';
import { UpdateTaskDto } from './update-task.dto.js';

const validCreate = {
  title: 'Morning equipment check',
  warehouse: 'Colombo',
  location: 'Machine room',
  templateVersionId: 'c1111111-89ab-4cde-bf01-23456789abcd',
  supervisorId: 'supervisor-1',
  dueDate: '2026-11-15',
};

const INVALID_DATES = [
  '2026-02-30',
  '2026-02-29',
  '2026-13-01',
  '2026-00-10',
  '2026-04-31',
  '2026-11-00',
  '2026-1-5',
  '2026-11-15T10:00:00Z',
  'not-a-date',
  '',
];

async function dueDateErrors(cls: new () => object, payload: object) {
  const errors = await validate(plainToInstance(cls, payload));
  return errors.filter((e) => e.property === 'dueDate');
}

describe('isCalendarDate', () => {
  it.each(['2026-11-15', '2026-12-31', '2028-02-29'])('accepts %s', (value) => {
    expect(isCalendarDate(value)).toBe(true);
  });

  it.each(INVALID_DATES)('rejects "%s"', (value) => {
    expect(isCalendarDate(value)).toBe(false);
  });

  it('rejects values that are not strings', () => {
    expect(isCalendarDate(undefined)).toBe(false);
    expect(isCalendarDate(20261115)).toBe(false);
  });
});

describe('CreateTaskDto dueDate', () => {
  it('accepts a real calendar date', async () => {
    const errors = await validate(plainToInstance(CreateTaskDto, validCreate));
    expect(errors).toHaveLength(0);
  });

  it.each(INVALID_DATES)('rejects "%s"', async (dueDate) => {
    const errors = await dueDateErrors(CreateTaskDto, { ...validCreate, dueDate });
    expect(errors).toHaveLength(1);
  });
});

describe('UpdateTaskDto dueDate', () => {
  it('accepts a real calendar date and an omitted date', async () => {
    expect(await dueDateErrors(UpdateTaskDto, { dueDate: '2026-12-31' })).toHaveLength(0);
    expect(await dueDateErrors(UpdateTaskDto, {})).toHaveLength(0);
  });

  it.each(INVALID_DATES)('rejects "%s"', async (dueDate) => {
    const errors = await dueDateErrors(UpdateTaskDto, { dueDate });
    expect(errors).toHaveLength(1);
  });
});