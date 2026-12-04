import { ArrayMaxSize, IsArray, IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateTravelDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  origin: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  destination: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  places?: string[];

  @IsOptional()
  @IsIn(['BUSINESS', 'PERSONAL'])
  type?: 'BUSINESS' | 'PERSONAL';

  @IsISO8601()
  startAt: string;

  @IsISO8601()
  endAt: string;
}
