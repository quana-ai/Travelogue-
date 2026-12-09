import { IsOptional, IsString, IsBoolean, Matches, Validate, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';
import { Transform } from 'class-transformer';

/** Accepts an empty value, or a real calendar date in YYYY-MM-DD form. */
@ValidatorConstraint({ name: 'billDate' })
class BillDateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (value === undefined || value === null || value === '') return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }
  defaultMessage() {
    return 'Enter the bill date as a valid date (YYYY-MM-DD).';
  }
}

// "₹1,305.20" / " 1 305.20 " -> "1305.20". Anything else is left for validation to reject.
const cleanAmount = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[\s,₹$€£¥]/g, '').replace(/^(rs\.?|inr)/i, '') : value;

const AMOUNT = /^(\d{1,13}(\.\d{1,4})?)?$/;

export class ConfirmBillDto {
  @IsString()
  merchant: string;

  @IsOptional()
  @IsString()
  @Validate(BillDateConstraint)
  date?: string;

  @IsOptional()
  @IsString()
  billNo?: string;

  @Transform(cleanAmount)
  @IsString()
  @Matches(AMOUNT, { message: 'Enter the total as a number, for example 1305.20.' })
  total: string;

  @IsOptional()
  @Transform(cleanAmount)
  @IsString()
  @Matches(AMOUNT, { message: 'Enter the tax as a number, for example 45.50.' })
  tax?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'Currency must be a 3-letter code such as INR or USD.' })
  currency?: string;

  @IsOptional()
  @IsString()
  payment?: string;

  @IsOptional()
  @IsString()
  items?: string;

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
  @IsBoolean()
  isPersonal?: boolean;
}
