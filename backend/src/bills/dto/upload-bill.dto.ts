import { IsOptional, IsString, IsBooleanString } from 'class-validator';

export class UploadBillDto {
  @IsOptional()
  @IsString()
  viewId?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  subcategory?: string;

  @IsOptional()
  @IsBooleanString()
  isPersonal?: string;

  /** Optional explicit travel; when omitted the bill joins the currently active travel, if any. */
  @IsOptional()
  @IsString()
  travelId?: string;
}

