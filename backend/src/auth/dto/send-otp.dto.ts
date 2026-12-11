import { IsNotEmpty, IsString, IsOptional, IsIn } from 'class-validator';

export class SendOtpDto {
  @IsString()
  @IsNotEmpty()
  contact: string; // Email or 10-digit mobile number

  @IsString()
  @IsOptional()
  name?: string; // Optional user name for sign up

  @IsOptional()
  @IsIn(['signin', 'signup'])
  mode?: 'signin' | 'signup'; // signin (default): account must exist; signup: account must not exist
}
