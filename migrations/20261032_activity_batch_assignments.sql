BEGIN;

CREATE TABLE IF NOT EXISTS public.practical_batch_assignments (
  practical_id UUID NOT NULL REFERENCES public.practicals(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (practical_id,batch_id)
);

CREATE INDEX IF NOT EXISTS idx_practical_batch_assignments_batch
  ON public.practical_batch_assignments(batch_id,practical_id);

CREATE TABLE IF NOT EXISTS public.assessment_batch_assignments (
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (assessment_id,batch_id)
);

CREATE INDEX IF NOT EXISTS idx_assessment_batch_assignments_batch
  ON public.assessment_batch_assignments(batch_id,assessment_id);

ALTER TABLE public.practicals
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES public.institutions(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.practical_submissions
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.batches(id) ON DELETE SET NULL;

ALTER TABLE public.assessment_submissions
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.batches(id) ON DELETE SET NULL;

UPDATE public.assessments a
SET institution_id=s.institution_id
FROM public.subjects s
WHERE a.subject_id=s.id AND a.institution_id IS NULL;

UPDATE public.practical_submissions s
SET batch_id=u.batch_id[1]
FROM public.users u
WHERE s.submitter_id=u.id AND s.batch_id IS NULL
  AND cardinality(u.batch_id)=1;

UPDATE public.assessment_submissions s
SET batch_id=u.batch_id[1]
FROM public.users u
WHERE s.submitter_id=u.id AND s.batch_id IS NULL
  AND cardinality(u.batch_id)=1;

COMMIT;
