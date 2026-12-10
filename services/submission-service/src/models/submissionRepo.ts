import { getPool } from '../utils/db';
import { v4 as uuidv4 } from 'uuid';
import type { AuthenticatedUser } from '../../../../libs/shared/requestAuth';

export type Submission = {
  id: string;
  submitter_id: string;
  assessment_id?: string | null;
  question_id?: string | null;
  practical_id?: string | null;
  metadata?: any;
  attachments?: any[];
  status?: string;
  grader_results?: any[];
  score?: number | null;
  graded?: boolean;
  grading_details?: any;
  created_at?: string;
  updated_at?: string;
};

export async function createAssessmentSubmission(s: Partial<Submission> & {
  submitter_id: string;
  batch_id: string;
  assessment_id: string;
  question_id: string;
}): Promise<Submission> {
  const pool = getPool();
  const id = s.id || uuidv4();
  const now = new Date().toISOString();
  const r = await pool.query(
    `INSERT INTO assessment_submissions
      (id, submitter_id, batch_id, assessment_id, question_id, metadata, attachments, status, grader_results, score, graded, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,'[]'::jsonb,NULL,FALSE,$9,$9)
     ON CONFLICT (submitter_id, assessment_id, question_id)
     DO UPDATE SET
       id = EXCLUDED.id,
       metadata = EXCLUDED.metadata,
       attachments = EXCLUDED.attachments,
       status = EXCLUDED.status,
       grader_results = '[]'::jsonb,
       score = NULL,
       graded = FALSE,
       grading_details = NULL,
       created_at = EXCLUDED.created_at,
       updated_at = EXCLUDED.updated_at
     RETURNING *`,
    [id, s.submitter_id, s.batch_id, s.assessment_id, s.question_id, JSON.stringify(s.metadata || {}),
      JSON.stringify(s.attachments || []), s.status || 'pending', now]
  );
  return r.rows[0];
}

export async function createPracticalSubmission(s: Partial<Submission> & {
  submitter_id: string;
  batch_id: string;
  practical_id: string;
}): Promise<Submission> {
  const pool = getPool();
  const id = s.id || uuidv4();
  const now = new Date().toISOString();
  const r = await pool.query(
    `INSERT INTO practical_submissions
      (id, submitter_id, batch_id, practical_id, metadata, attachments, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$8) RETURNING *`,
    [id, s.submitter_id, s.batch_id, s.practical_id, JSON.stringify(s.metadata || {}),
      JSON.stringify(s.attachments || []), s.status || 'pending', now]
  );
  return r.rows[0];
}

export async function findById(id: string): Promise<Submission | null> {
  const pool = getPool();
  const assessment = await pool.query('SELECT * FROM assessment_submissions WHERE id=$1', [id]);
  if (assessment.rows[0]) return assessment.rows[0];
  const practical = await pool.query('SELECT * FROM practical_submissions WHERE id=$1', [id]);
  return practical.rows[0] || null;
}

export async function listRecent(limit = 50, institutionId?: string): Promise<Submission[]> {
  const pool = getPool();
  const r = await pool.query(
    `SELECT * FROM (
       SELECT id, submitter_id, assessment_id, question_id, NULL::uuid AS practical_id,
              metadata, attachments, status, grader_results, score, graded, grading_details,
              created_at, updated_at
       FROM assessment_submissions
       UNION ALL
       SELECT id, submitter_id, NULL::uuid AS assessment_id, NULL::uuid AS question_id,
              practical_id, metadata, attachments, status, NULL::jsonb AS grader_results,
              NULL::numeric AS score, NULL::boolean AS graded, NULL::jsonb AS grading_details,
              created_at, updated_at
       FROM practical_submissions
     ) AS all_submissions
     WHERE $2::uuid IS NULL OR submitter_id IN (SELECT id FROM users WHERE institution_id=$2)
     ORDER BY created_at DESC LIMIT $1`, [limit,institutionId || null]
  );
  return r.rows;
}

export async function findBySubmitter(submitter_id: string): Promise<Submission[]> {
  const pool = getPool();
  const r = await pool.query(
    `SELECT * FROM (
       SELECT id, submitter_id, assessment_id, question_id, NULL::uuid AS practical_id,
              metadata, attachments, status, grader_results, score, graded, grading_details,
              created_at, updated_at
       FROM assessment_submissions WHERE submitter_id=$1
       UNION ALL
       SELECT id, submitter_id, NULL::uuid AS assessment_id, NULL::uuid AS question_id,
              practical_id, metadata, attachments, status, NULL::jsonb AS grader_results,
              NULL::numeric AS score, NULL::boolean AS graded, NULL::jsonb AS grading_details,
              created_at, updated_at
       FROM practical_submissions WHERE submitter_id=$1
     ) AS all_submissions
     ORDER BY created_at DESC LIMIT 100`, [submitter_id]
  );
  return r.rows;
}

export async function findLatestBySubmitterPractical(submitter_id: string, practical_id: string): Promise<Submission | null> {
  const pool = getPool();
  const r = await pool.query(
    'SELECT * FROM practical_submissions WHERE submitter_id=$1 AND practical_id=$2 ORDER BY created_at DESC LIMIT 1',
    [submitter_id, practical_id]
  );
  return r.rows[0] || null;
}

export async function studentCanSubmitActivity(
  user: AuthenticatedUser,
  activityId: string,
  kind: 'practical' | 'assessment',
  questionId?: string
) {
  const pool = getPool();
  const result = kind === 'practical'
    ? await pool.query(
      `SELECT 1 FROM practical_batch_assignments pba JOIN practicals p ON p.id=pba.practical_id
       JOIN users student ON student.id=$2 AND student.institution_id=$3
         AND student.batch_id @> ARRAY[pba.batch_id] AND LOWER(student.role)='student'
       WHERE pba.practical_id=$1 AND p.archived_at IS NULL LIMIT 1`,
      [activityId,user.sub,user.institution_id]
    )
    : await pool.query(
      `SELECT 1 FROM assessment_batch_assignments aba
       JOIN assessments a ON a.id=aba.assessment_id
       JOIN assessment_questions aq ON aq.assessment_id=a.id
       JOIN users student ON student.id=$3 AND student.institution_id=$4
         AND student.batch_id @> ARRAY[aba.batch_id] AND LOWER(student.role)='student'
       WHERE aba.assessment_id=$1 AND a.archived_at IS NULL
         AND aq.question_id=$2 LIMIT 1`,
      [activityId,questionId || null,user.sub,user.institution_id]
    );
  return Boolean(result.rows[0]);
}

export async function listAccessible(user: AuthenticatedUser): Promise<Submission[]> {
  const pool = getPool();
  if (user.role === 'admin' || user.role === 'institution_admin') return listRecent(200,user.institution_id);
  if (user.role === 'student') return findBySubmitter(user.sub);
  const result = await pool.query(
    `SELECT * FROM (
       SELECT s.id,s.submitter_id,s.assessment_id,s.question_id,NULL::uuid AS practical_id,
              s.metadata,s.attachments,s.status,s.grader_results,s.score,s.graded,s.grading_details,
              s.created_at,s.updated_at,student.name AS submitter_name,student.email AS submitter_email,
              COALESCE(s.batch_id,student.batch_id[1]) AS batch_id
       FROM assessment_submissions s
       JOIN assessment_batch_assignments aba ON aba.assessment_id=s.assessment_id
       JOIN assessments a ON a.id=s.assessment_id
       JOIN users teacher ON teacher.institution_id=a.institution_id AND LOWER(teacher.role)='teacher'
       JOIN users student ON student.id=s.submitter_id AND student.institution_id=teacher.institution_id
       WHERE teacher.id=$1 AND teacher.batch_id @> ARRAY[aba.batch_id]
         AND COALESCE(s.batch_id,student.batch_id[1])=aba.batch_id
       UNION ALL
       SELECT s.id,s.submitter_id,NULL::uuid AS assessment_id,NULL::uuid AS question_id,s.practical_id,
              s.metadata,s.attachments,s.status,NULL::jsonb AS grader_results,NULL::numeric AS score,
              NULL::boolean AS graded,NULL::jsonb AS grading_details,s.created_at,s.updated_at,
              student.name AS submitter_name,student.email AS submitter_email,
              COALESCE(s.batch_id,student.batch_id[1]) AS batch_id
       FROM practical_submissions s
       JOIN practical_batch_assignments pba ON pba.practical_id=s.practical_id
       JOIN practicals p ON p.id=s.practical_id
       JOIN users teacher ON teacher.institution_id=p.institution_id AND LOWER(teacher.role)='teacher'
       JOIN users student ON student.id=s.submitter_id AND student.institution_id=teacher.institution_id
       WHERE teacher.id=$1 AND teacher.batch_id @> ARRAY[pba.batch_id]
         AND COALESCE(s.batch_id,student.batch_id[1])=pba.batch_id
     ) submissions ORDER BY created_at DESC LIMIT 200`,
    [user.sub]
  );
  return result.rows;
}

export async function findAccessible(id: string, user: AuthenticatedUser): Promise<Submission | null> {
  const pool = getPool();
  const result = await pool.query(
    `SELECT * FROM (
       SELECT s.id,s.submitter_id,s.assessment_id,s.question_id,NULL::uuid AS practical_id,
              s.metadata,s.attachments,s.status,s.grader_results,s.score,s.graded,s.grading_details,
              s.created_at,s.updated_at,COALESCE(s.batch_id,student.batch_id[1]) AS batch_id,
              student.name AS submitter_name,student.email AS submitter_email
       FROM assessment_submissions s JOIN users student ON student.id=s.submitter_id
       UNION ALL
       SELECT s.id,s.submitter_id,NULL::uuid AS assessment_id,NULL::uuid AS question_id,s.practical_id,
              s.metadata,s.attachments,s.status,NULL::jsonb AS grader_results,NULL::numeric AS score,
              NULL::boolean AS graded,NULL::jsonb AS grading_details,s.created_at,s.updated_at,
              COALESCE(s.batch_id,student.batch_id[1]) AS batch_id,
              student.name AS submitter_name,student.email AS submitter_email
       FROM practical_submissions s JOIN users student ON student.id=s.submitter_id
     ) all_submissions
     WHERE id=$1 AND (
       (($2 IN ('admin','institution_admin')) AND EXISTS (
         SELECT 1 FROM users scoped WHERE scoped.id=all_submissions.submitter_id AND scoped.institution_id=$4
       )) OR
       ($2='student' AND submitter_id=$3 AND EXISTS (
         SELECT 1 FROM users own WHERE own.id=$3 AND own.institution_id=$4
       )) OR
       ($2='teacher' AND (
         EXISTS (SELECT 1 FROM assessment_batch_assignments aba
           JOIN assessments a ON a.id=aba.assessment_id
           JOIN users teacher ON teacher.id=$3 AND teacher.institution_id=a.institution_id
           WHERE aba.assessment_id=all_submissions.assessment_id AND teacher.batch_id @> ARRAY[aba.batch_id]
             AND aba.batch_id=all_submissions.batch_id)
         OR EXISTS (SELECT 1 FROM practical_batch_assignments pba
           JOIN practicals p ON p.id=pba.practical_id
           JOIN users teacher ON teacher.id=$3 AND teacher.institution_id=p.institution_id
           WHERE pba.practical_id=all_submissions.practical_id AND teacher.batch_id @> ARRAY[pba.batch_id]
             AND pba.batch_id=all_submissions.batch_id)
       ))
     ) LIMIT 1`,
    [id,user.role,user.sub,user.institution_id]
  );
  return result.rows[0] || null;
}

export async function teacherDashboard(user: AuthenticatedUser) {
  const pool = getPool();
  const result = await pool.query(
    `SELECT * FROM (
       SELECT 'practical'::text AS activity_type,p.id AS activity_id,p.title,b.id AS batch_id,
              b.domain || ' ' || b.year || ' ' || b.div AS batch_name,
              COUNT(DISTINCT student.id)::int AS student_count,
              COUNT(DISTINCT submission.submitter_id)::int AS submitted_count
       FROM practical_batch_assignments pba
       JOIN practicals p ON p.id=pba.practical_id AND p.archived_at IS NULL
       JOIN batches b ON b.id=pba.batch_id
       JOIN users student ON student.batch_id @> ARRAY[b.id] AND student.institution_id=b.institution_id AND LOWER(student.role)='student'
       LEFT JOIN practical_submissions submission
         ON submission.practical_id=p.id AND submission.submitter_id=student.id AND submission.batch_id=b.id
       WHERE p.institution_id=$3 AND (
         $1 IN ('admin','institution_admin') OR EXISTS (
           SELECT 1 FROM users teacher
           WHERE teacher.id=$2 AND teacher.institution_id=p.institution_id
             AND teacher.batch_id @> ARRAY[b.id]
         )
       )
       GROUP BY p.id,p.title,b.id,b.domain,b.year,b.div
       UNION ALL
       SELECT 'assessment'::text AS activity_type,a.id AS activity_id,a.title,b.id AS batch_id,
              b.domain || ' ' || b.year || ' ' || b.div AS batch_name,
              COUNT(DISTINCT student.id)::int AS student_count,
              COUNT(DISTINCT submission.submitter_id)::int AS submitted_count
       FROM assessment_batch_assignments aba
       JOIN assessments a ON a.id=aba.assessment_id AND a.archived_at IS NULL
       JOIN batches b ON b.id=aba.batch_id
       JOIN users student ON student.batch_id @> ARRAY[b.id] AND student.institution_id=b.institution_id AND LOWER(student.role)='student'
       LEFT JOIN assessment_submissions submission
         ON submission.assessment_id=a.id AND submission.submitter_id=student.id AND submission.batch_id=b.id
       WHERE a.institution_id=$3 AND (
         $1 IN ('admin','institution_admin') OR EXISTS (
           SELECT 1 FROM users teacher
           WHERE teacher.id=$2 AND teacher.institution_id=a.institution_id
             AND teacher.batch_id @> ARRAY[b.id]
         )
       )
       GROUP BY a.id,a.title,b.id,b.domain,b.year,b.div
     ) activity_progress ORDER BY batch_name,title`,
    [user.role,user.sub,user.institution_id]
  );
  return result.rows.map((row) => ({
    ...row,
    not_submitted_count: Math.max(0, row.student_count - row.submitted_count),
  }));
}
