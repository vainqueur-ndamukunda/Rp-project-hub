import { plainToInstance, Type } from 'class-transformer';
import { IsBooleanString, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min, validateSync } from 'class-validator';

export class EnvironmentVariables {
  @IsString() @IsNotEmpty() SUPABASE_URL!: string;
  @IsString() @IsNotEmpty() SUPABASE_ANON_KEY!: string;
  @IsString() @IsNotEmpty() SUPABASE_SERVICE_ROLE_KEY!: string;
  @IsString() @IsNotEmpty() SUPABASE_JWT_SECRET!: string;
  @IsString() @IsNotEmpty() DATABASE_URL!: string;

  @IsOptional() @IsBooleanString() DATABASE_SSL?: string;
  @IsOptional() @IsString() DATABASE_SSL_CA_PATH?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) DATABASE_POOL_MAX?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) PORT?: number;
  @IsOptional() @IsString() API_PREFIX?: string;
  @IsOptional() @IsString() CORS_ORIGINS?: string;
  @IsOptional() @IsString() SUBMISSIONS_BUCKET?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(60) @Max(300) SIGNED_URL_TTL_SECONDS?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) STAGING_UPLOAD_TTL_HOURS?: number;
  @IsOptional() @IsString() CONVERSION_MODE?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1000) CONVERSION_TIMEOUT_MS?: number;
  @IsOptional() @IsString() SOFFICE_BINARY_PATH?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1000) CONVERSION_POLL_MS?: number;
  @IsOptional() @IsBooleanString() CLEANUP_ENABLED?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1000) CLEANUP_INTERVAL_MS?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) CLEANUP_LOCK_MINUTES?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) CLEANUP_MAX_ATTEMPTS?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) CLEANUP_BATCH_SIZE?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) CLEANUP_BACKOFF_CAP_SECONDS?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) CLEANUP_DONE_RETENTION_DAYS?: number;
}

export function validateEnvironment(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, { enableImplicitConversion: true });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration: ${errors.map((e) => e.toString()).join('; ')}`);
  }
  const ttl = Number(validated.SIGNED_URL_TTL_SECONDS ?? 120);
  if (ttl > 300) {
    throw new Error('SIGNED_URL_TTL_SECONDS must be between 60 and 300');
  }
  return validated;
}
