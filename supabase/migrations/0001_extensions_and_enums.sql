-- 0001: Extensions and shared ENUM types

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('ADMIN', 'HOD', 'SUPERVISOR', 'TRAINEE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.chapter_status AS ENUM ('NOT_STARTED', 'PENDING', 'IN_REVIEW', 'IN_PROGRESS', 'DONE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.project_overall_status AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'PENDING_APPROVAL', 'APPROVED', 'PUBLISHED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.submission_kind AS ENUM ('CHAPTER', 'FINAL_BOOK');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.conversion_status AS ENUM ('NOT_REQUIRED', 'PROCESSING', 'READY', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.staging_status AS ENUM ('PENDING', 'FINALIZED', 'EXPIRED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.cleanup_reason AS ENUM ('REPLACED', 'ORPHAN_UPLOAD', 'CONVERSION_TEMP', 'STAGING_EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.cleanup_status AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'DEAD', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.annotation_resolution AS ENUM ('OPEN', 'RESOLVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.publication_status AS ENUM ('PENDING', 'APPROVED', 'PUBLISHED', 'UNPUBLISHED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
