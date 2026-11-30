import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsCalendarDate } from './is-calendar-date.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Status is not editable here. It changes only through workflow events
// (submitted, approved, rejected) so the review flow stays consistent.
export class UpdateTaskDto {
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  supervisorId?: string;

  // A real calendar date in YYYY-MM-DD format
  @ValidateIf((_, value) => value !== undefined)
  @IsCalendarDate()
  dueDate?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  instructions?: string;
}