BEGIN;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS institution_id UUID;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS batch_ids UUID[] NOT NULL DEFAULT '{}';

DO $migration$
DECLARE
  batch_type TEXT;
BEGIN
  SELECT data_type INTO batch_type
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='users' AND column_name='batch_id';

  IF batch_type = 'uuid' THEN
    EXECUTE 'UPDATE public.users SET batch_ids=ARRAY[batch_id] WHERE batch_id IS NOT NULL AND cardinality(batch_ids)=0';
  ELSIF batch_type = 'ARRAY' THEN
    EXECUTE 'UPDATE public.users SET batch_ids=batch_id WHERE batch_id IS NOT NULL AND cardinality(batch_ids)=0';
  END IF;
END
$migration$;

DO $migration$
BEGIN
  IF to_regclass('public.teacher_batch_assignments') IS NOT NULL THEN
    UPDATE public.users u
    SET batch_ids=(
      SELECT COALESCE(array_agg(DISTINCT b.id), '{}'::uuid[])
      FROM public.teacher_batch_assignments tba
      JOIN public.batches b ON b.id=tba.batch_id
      WHERE tba.teacher_id=u.id
    )
    WHERE LOWER(u.role)='teacher';
  END IF;
END
$migration$;

UPDATE public.users u
SET institution_id=b.institution_id
FROM public.batches b
WHERE u.institution_id IS NULL
  AND cardinality(u.batch_ids)=1
  AND b.id=u.batch_ids[1];

UPDATE public.users u
SET institution_id=(
  SELECT MIN(b.institution_id::text)::uuid
  FROM public.batches b
  WHERE b.id=ANY(u.batch_ids)
)
WHERE u.institution_id IS NULL AND cardinality(u.batch_ids)>0;

UPDATE public.users
SET institution_id=(SELECT MIN(id::text)::uuid FROM public.institutions)
WHERE institution_id IS NULL
  AND (SELECT COUNT(*) FROM public.institutions)=1;

DO $migration$
DECLARE
  mismatch_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO mismatch_count
  FROM public.users u
  WHERE u.institution_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM unnest(u.batch_ids) AS assigned_batches(id)
      JOIN public.batches b ON b.id=assigned_batches.id
      WHERE b.institution_id<>u.institution_id
    );
  IF mismatch_count > 0 THEN
    RAISE EXCEPTION 'Cannot migrate users: one or more users have batches from another institution';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE institution_id IS NULL) THEN
    RAISE EXCEPTION 'Cannot migrate users: assign an institution_id to every user before applying this migration';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE LOWER(role)='student' AND cardinality(batch_ids)<>1
  ) THEN
    RAISE EXCEPTION 'Cannot migrate users: every student must have exactly one batch';
  END IF;
END
$migration$;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_batch_id_roll_number_key,
  DROP CONSTRAINT IF EXISTS users_student_requires_batch_check,
  DROP CONSTRAINT IF EXISTS users_batch_id_fkey,
  DROP CONSTRAINT IF EXISTS users_institution_id_fkey;

DROP INDEX IF EXISTS public.idx_users_batch;

ALTER TABLE public.users DROP COLUMN IF EXISTS batch_id;
ALTER TABLE public.users RENAME COLUMN batch_ids TO batch_id;
ALTER TABLE public.users
  ALTER COLUMN institution_id SET NOT NULL,
  ADD CONSTRAINT users_institution_id_fkey
    FOREIGN KEY (institution_id) REFERENCES public.institutions(id) ON DELETE CASCADE,
  ADD CONSTRAINT users_student_requires_one_batch_check
    CHECK (LOWER(role)<>'student' OR cardinality(batch_id)=1),
  ADD CONSTRAINT users_supported_role_check
    CHECK (LOWER(role) IN ('student','teacher','admin','institution_admin','institutional_admin'));

CREATE OR REPLACE FUNCTION public.validate_user_batch_institution()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM unnest(NEW.batch_id) AS assigned_batches(id)
    LEFT JOIN public.batches b ON b.id=assigned_batches.id
    WHERE b.id IS NULL OR b.institution_id<>NEW.institution_id
  ) THEN
    RAISE EXCEPTION 'User batches must exist and belong to the user institution';
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS users_batch_institution_guard ON public.users;
CREATE TRIGGER users_batch_institution_guard
BEFORE INSERT OR UPDATE OF institution_id,batch_id ON public.users
FOR EACH ROW EXECUTE FUNCTION public.validate_user_batch_institution();

CREATE INDEX IF NOT EXISTS idx_users_institution ON public.users(institution_id);
CREATE INDEX IF NOT EXISTS idx_users_batch_gin ON public.users USING GIN(batch_id);

DROP TABLE IF EXISTS public.teacher_batch_assignments;
DROP TABLE IF EXISTS public.user_roles;
DROP TABLE IF EXISTS public.role_permissions;
DROP TABLE IF EXISTS public.permissions;
DROP TABLE IF EXISTS public.roles;

COMMIT;
