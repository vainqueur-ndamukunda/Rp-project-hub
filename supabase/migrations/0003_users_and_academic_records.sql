-- 0003: Profiles, department memberships, trainees, supervisors, system settings

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (length(trim(full_name)) > 0),
  email text NOT NULL,
  role public.user_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_profiles_role ON public.profiles(role);

CREATE TABLE public.department_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  department_id uuid NOT NULL REFERENCES public.departments(id),
  role_in_department text NOT NULL DEFAULT 'MEMBER',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, department_id)
);
CREATE INDEX idx_department_memberships_department_id ON public.department_memberships(department_id);

CREATE TABLE public.system_settings (
  key text PRIMARY KEY CHECK (length(trim(key)) > 0),
  value jsonb NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.trainees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_number text NOT NULL UNIQUE CHECK (length(trim(registration_number)) > 0),
  full_name text NOT NULL CHECK (length(trim(full_name)) > 0),
  institutional_email text NOT NULL,
  department_id uuid NOT NULL REFERENCES public.departments(id),
  programme_id uuid REFERENCES public.programmes(id),
  technology_id uuid REFERENCES public.technologies(id),
  qualification_level_id uuid NOT NULL REFERENCES public.qualification_levels(id),
  academic_offering_id uuid NOT NULL REFERENCES public.academic_offerings(id),
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id),
  claimed_profile_id uuid UNIQUE REFERENCES public.profiles(id),
  claimed_at timestamptz,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_trainee_programme_xor CHECK ((programme_id IS NOT NULL) <> (technology_id IS NOT NULL)),
  CONSTRAINT chk_trainee_claim_consistency CHECK ((claimed_profile_id IS NULL) = (claimed_at IS NULL))
);
CREATE INDEX idx_trainees_department_id ON public.trainees(department_id);
CREATE INDEX idx_trainees_programme_id ON public.trainees(programme_id);
CREATE INDEX idx_trainees_technology_id ON public.trainees(technology_id);
CREATE INDEX idx_trainees_qualification_id ON public.trainees(qualification_level_id);
CREATE INDEX idx_trainees_academic_year_id ON public.trainees(academic_year_id);
CREATE INDEX idx_trainees_institutional_email ON public.trainees(lower(institutional_email));

CREATE TABLE public.supervisors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid UNIQUE REFERENCES public.profiles(id),
  employee_number text UNIQUE CHECK (employee_number IS NULL OR length(trim(employee_number)) > 0),
  full_name text NOT NULL CHECK (length(trim(full_name)) > 0),
  email text NOT NULL,
  department_id uuid NOT NULL REFERENCES public.departments(id),
  programme_id uuid REFERENCES public.programmes(id),
  technology_id uuid REFERENCES public.technologies(id),
  max_workload_override integer CHECK (max_workload_override IS NULL OR max_workload_override > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_supervisors_department_id ON public.supervisors(department_id);
CREATE INDEX idx_supervisors_programme_id ON public.supervisors(programme_id);
CREATE INDEX idx_supervisors_technology_id ON public.supervisors(technology_id);
