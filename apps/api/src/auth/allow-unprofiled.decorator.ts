import { SetMetadata } from '@nestjs/common';

/**
 * Marks a route that requires a verified Supabase Auth token but not an existing
 * public.profiles row. Used only by claim-completion endpoints, which create the profile.
 */
export const ALLOW_UNPROFILED_KEY = 'allowUnprofiled';
export const AllowUnprofiled = () => SetMetadata(ALLOW_UNPROFILED_KEY, true);
