import { registerDecorator, type ValidationOptions } from 'class-validator';

// True only for real calendar dates written as YYYY-MM-DD.
// Rejects 2026-02-30 and 2026-13-01 instead of letting Date roll them over.
export function isCalendarDate(value: unknown): boolean {
  if (typeof value !== 'string') return false;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function IsCalendarDate(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isCalendarDate',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown) => isCalendarDate(value),
        defaultMessage: () =>
          `${propertyName} must be a valid calendar date in YYYY-MM-DD format`,
      },
    });
  };
}