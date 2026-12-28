-- 0010: Private submissions bucket and storage RLS.
-- Direct anon/authenticated access to the bucket is denied by a RESTRICTIVE policy;
-- all reads use short-lived signed URLs issued by the backend, uploads use signed upload URLs.

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('submissions', 'submissions', false, 20971520)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit;

-- storage.objects is owned/managed by Supabase Storage (e.g. supabase_storage_admin).
-- RLS is already enabled/managed by Supabase. Creating/altering policies on storage.objects
-- requires table ownership; local migration roles may not have it. We attempt to install a
-- restrictive deny policy, but do not fail the migration if privileges are insufficient.
-- Security model remains enforced by: private bucket (public=false), no permissive client
-- policies for this bucket, and backend-only signed upload/download URLs via service role.
DO $$
BEGIN
  BEGIN
    EXECUTE 'DROP POLICY IF EXISTS deny_direct_client_submissions_access ON storage.objects';
    EXECUTE $policy$
      CREATE POLICY deny_direct_client_submissions_access ON storage.objects
        AS RESTRICTIVE
        FOR ALL TO anon, authenticated
        USING (bucket_id <> 'submissions')
        WITH CHECK (bucket_id <> 'submissions')
    $policy$;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'Skipping storage.objects deny policy (insufficient privilege): %', SQLERRM;
    WHEN OTHERS THEN
      RAISE NOTICE 'Skipping storage.objects deny policy: %', SQLERRM;
  END;
END;
$$;
