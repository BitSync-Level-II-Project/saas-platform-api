import { IsString, Length, Matches } from 'class-validator';

export class StationedPairDto {
  @IsString()
  @Length(6, 6)
  @Matches(/^[0-9]{6}$/, { message: 'Enter exactly six digits.' })
  pin!: string;
}
