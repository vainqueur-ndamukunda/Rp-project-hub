import { Allow, ArrayNotEmpty, IsArray, IsString, Matches } from 'class-validator';

export class UpdateEmailDomainsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Matches(/^@?[a-z0-9.-]+\.[a-z]{2,}$/i, { each: true })
  domains!: string[];
}

export class UpdatePolicySettingDto {
  /** Shape is validated per setting key in AdminService.normalizePolicySetting. */
  @Allow()
  value!: unknown;
}
