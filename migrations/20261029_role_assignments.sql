BEGIN;

CREATE TABLE IF NOT EXISTS teacher_batch_assignments (
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (teacher_id, batch_id)
);

CREATE INDEX IF NOT EXISTS idx_teacher_batch_assignments_batch
  ON teacher_batch_assignments(batch_id, teacher_id);

CREATE TABLE IF NOT EXISTS practical_batch_assignments (
  practical_id UUID NOT NULL REFERENCES practicals(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (practical_id, batch_id)
);

CREATE INDEX IF NOT EXISTS idx_practical_batch_assignments_batch
  ON practical_batch_assignments(batch_id, practical_id);

CREATE TABLE IF NOT EXISTS assessment_batch_assignments (
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (assessment_id, batch_id)
);

CREATE INDEX IF NOT EXISTS idx_assessment_batch_assignments_batch
  ON assessment_batch_assignments(batch_id, assessment_id);

ALTER TABLE practicals ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE assessments ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE assessments ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES institutions(id) ON DELETE CASCADE;
ALTER TABLE assessments ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE practical_submissions ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES batches(id) ON DELETE SET NULL;
ALTER TABLE assessment_submissions ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES batches(id) ON DELETE SET NULL;

UPDATE assessments a SET institution_id=s.institution_id
FROM subjects s WHERE a.subject_id=s.id AND a.institution_id IS NULL;

UPDATE practical_submissions s SET batch_id=u.batch_id
FROM users u WHERE s.submitter_id=u.id AND s.batch_id IS NULL;
UPDATE assessment_submissions s SET batch_id=u.batch_id
FROM users u WHERE s.submitter_id=u.id AND s.batch_id IS NULL;

COMMIT;
