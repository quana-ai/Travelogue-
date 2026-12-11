import { IsNotEmpty, IsString, Length, IsOptional, IsIn, MaxLength } from 'class-validator';

export class VerifyOtpDto {
  @IsString()
  @IsNotEmpty()
  contact: string;

  @IsString()
  @IsNotEmpty()
  @Length(6, 6, { message: 'OTP must be exactly 6 digits' })
  code: string;

  @IsOptional()
  @IsIn(['signin', 'signup'])
  mode?: 'signin' | 'signup';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string; // used only when creating an account
}
