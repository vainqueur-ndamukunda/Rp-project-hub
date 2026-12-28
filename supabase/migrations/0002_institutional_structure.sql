-- 0002: Institutional structure (campuses, departments, programmes, technologies,
-- qualification levels, academic years, valid academic offerings, chapter templates)

CREATE TABLE public.campuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id uuid NOT NULL REFERENCES public.campuses(id),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_departments_campus_id ON public.departments(campus_id);

CREATE TABLE public.programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id uuid NOT NULL REFERENCES public.departments(id),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_programmes_department_id ON public.programmes(department_id);

CREATE TABLE public.technologies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id uuid NOT NULL REFERENCES public.departments(id),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_technologies_department_id ON public.technologies(department_id);

CREATE TABLE public.qualification_levels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.academic_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL UNIQUE CHECK (length(trim(label)) > 0),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_academic_year_dates CHECK (ends_on > starts_on)
);

-- Valid combinations of department + (programme XOR technology) + qualification level.
-- Programme and technology are distinct entities and never interchangeable.
CREATE TABLE public.academic_offerings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id uuid NOT NULL REFERENCES public.departments(id),
  programme_id uuid REFERENCES public.programmes(id),
  technology_id uuid REFERENCES public.technologies(id),
  qualification_level_id uuid NOT NULL REFERENCES public.qualification_levels(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_offering_xor CHECK ((programme_id IS NOT NULL) <> (technology_id IS NOT NULL))
);

CREATE UNIQUE INDEX uq_academic_offering_combination
  ON public.academic_offerings (
    department_id,
    COALESCE(programme_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(technology_id, '00000000-0000-0000-0000-000000000000'::uuid),
    qualification_level_id
  );
CREATE INDEX idx_academic_offerings_department_id ON public.academic_offerings(department_id);
CREATE INDEX idx_academic_offerings_programme_id ON public.academic_offerings(programme_id);
CREATE INDEX idx_academic_offerings_technology_id ON public.academic_offerings(technology_id);
CREATE INDEX idx_academic_offerings_qualification_id ON public.academic_offerings(qualification_level_id);

-- Configurable department chapter templates; optional academic_offering_id override.
-- Chapter structures are never hardcoded in the frontend.
CREATE TABLE public.chapter_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id uuid NOT NULL REFERENCES public.departments(id),
  academic_offering_id uuid REFERENCES public.academic_offerings(id),
  position integer NOT NULL CHECK (position > 0),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  is_required boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_chapter_template_department_position
  ON public.chapter_templates(department_id, position)
  WHERE academic_offering_id IS NULL;
CREATE UNIQUE INDEX uq_chapter_template_offering_position
  ON public.chapter_templates(academic_offering_id, position)
  WHERE academic_offering_id IS NOT NULL;
CREATE INDEX idx_chapter_templates_department_id ON public.chapter_templates(department_id);
