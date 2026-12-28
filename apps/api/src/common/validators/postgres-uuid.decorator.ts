import { Matches } from 'class-validator';

/**
 * PostgreSQL accepts any 128-bit hex UUID, including fixed institutional seed IDs
 * that do not carry RFC 4122 version/variant bits. class-validator's @IsUUID()
 * rejects those, so use this validator for public.* UUID columns.
 */
export const POSTGRES_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function IsPostgresUuid(): PropertyDecorator {
  return Matches(POSTGRES_UUID_REGEX, { message: 'must be a UUID' });
}
