-- Additive migration applied to Neon on 2026-12-17. Do not re-run on an already migrated database.
CREATE TABLE IF NOT EXISTS public.school_branding (school_id BIGINT PRIMARY KEY REFERENCES public.school(id) ON DELETE CASCADE, logo_data TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS public.school_branch (id BIGSERIAL PRIMARY KEY, school_id BIGINT NOT NULL REFERENCES public.school(id) ON DELETE CASCADE, name VARCHAR(255) NOT NULL, address TEXT, email VARCHAR(100), phone VARCHAR(20), active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(school_id,id), UNIQUE(school_id,name));
ALTER TABLE public.lead ADD COLUMN branch_id BIGINT, ADD CONSTRAINT lead_school_branch_fk FOREIGN KEY (school_id,branch_id) REFERENCES public.school_branch(school_id,id);
ALTER TABLE public.application ADD COLUMN branch_id BIGINT, ADD COLUMN general_register_no VARCHAR(50), ADD CONSTRAINT application_school_branch_fk FOREIGN KEY (school_id,branch_id) REFERENCES public.school_branch(school_id,id), ADD CONSTRAINT application_school_gr_unique UNIQUE(school_id,general_register_no);
ALTER TABLE public.student ADD COLUMN branch_id BIGINT, ADD COLUMN general_register_no VARCHAR(50), ADD CONSTRAINT student_school_branch_fk FOREIGN KEY (school_id,branch_id) REFERENCES public.school_branch(school_id,id), ADD CONSTRAINT student_school_gr_unique UNIQUE(school_id,general_register_no);
CREATE INDEX IF NOT EXISTS lead_school_branch_idx ON public.lead(school_id,branch_id);
CREATE INDEX IF NOT EXISTS application_school_branch_idx ON public.application(school_id,branch_id);
CREATE INDEX IF NOT EXISTS student_school_branch_idx ON public.student(school_id,branch_id);
