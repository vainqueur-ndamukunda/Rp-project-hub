import { ArrayNotEmpty, IsArray, IsString, Matches } from 'class-validator';

export class UpdateEmailDomainsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @Matches(/^@?[a-z0-9.-]+\.[a-z]{2,}$/i, { each: true })
  domains!: string[];
}
