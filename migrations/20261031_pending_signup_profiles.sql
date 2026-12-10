BEGIN;

ALTER TABLE public.users
  ALTER COLUMN institution_id DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS users_student_requires_one_batch_check,
  DROP CONSTRAINT IF EXISTS users_student_profile_batch_check,
  ADD CONSTRAINT users_student_profile_batch_check
    CHECK (LOWER(role)<>'student' OR cardinality(batch_id) IN (0,1));

CREATE INDEX IF NOT EXISTS idx_users_pending_profile
  ON public.users(created_at DESC)
  WHERE institution_id IS NULL AND LOWER(role)='student';

COMMIT;
