import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { IsCalendarDate } from './is-calendar-date.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateTaskDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  warehouse!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  location!: string;

  // The versionId returned when the template was published
  @IsUUID()
  templateVersionId!: string;

  // User ID of the Supervisor
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  supervisorId!: string;

  // A real calendar date in YYYY-MM-DD format
  @IsCalendarDate()
  dueDate!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  instructions?: string;
}