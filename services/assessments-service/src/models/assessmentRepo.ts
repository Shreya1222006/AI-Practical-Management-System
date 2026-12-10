import { getPool } from '../utils/db';
import { v4 as uuidv4 } from 'uuid';
import type { AuthenticatedUser } from '../../../../libs/shared/requestAuth';

export type Assessment = {
  id: string;
  title: string;
  subject_id: string;
  description?: string;
  metadata?: any;
  test_cases?: any;
  resources?: any[];
  question_ids?: string[];
  questions?: AssessmentQuestion[];
  created_at?: string;
  updated_at?: string;
};

export type AssessmentQuestion = {
  id: string;
  assessment_id: string;
  position: number;
  title: string;
  prompt: string;
  language: string;
  environment: string;
  time_limit_sec: number;
  memory_limit_mb: number;
  test_cases: AssessmentTestCase[];
};

export type QuestionInput = {
  title: string;
  prompt: string;
  language?: string;
  environment?: string;
  time_limit_sec?: number;
  memory_limit_mb?: number;
  test_cases: TestCaseInput[];
};

export type TestCaseInput = {
  input?: string;
  expected_output: string;
  points?: number;
  is_hidden?: boolean;
};

export type AssessmentTestCase = {
  id: string;
  question_id: string;
  position: number;
  input: string;
  expected_output: string;
  points: number;
  is_hidden: boolean;
};

export class AssessmentReferenceError extends Error {}

async function validateBatchAssignments(batchIds: string[], subjectId: string, user: AuthenticatedUser, client: any) {
  if (!Array.isArray(batchIds) || batchIds.length === 0 || batchIds.some((id) => typeof id !== 'string')) {
    throw new AssessmentReferenceError('BATCH_IDS_REQUIRED');
  }
  const result = await client.query(
    `SELECT b.id FROM batches b
     JOIN subjects s ON s.id=$2 AND s.institution_id=b.institution_id
     WHERE b.id=ANY($1::uuid[])
       AND b.institution_id=$5
       AND ($3 IN ('admin','institution_admin') OR ($3='teacher' AND EXISTS (
         SELECT 1 FROM users u
         WHERE u.id=$4 AND LOWER(u.role)='teacher'
           AND u.institution_id=b.institution_id
           AND b.id=ANY(u.batch_id)
       )))`,
    [batchIds, subjectId, user.role, user.sub, user.institution_id]
  );
  if (result.rowCount !== new Set(batchIds).size) throw new AssessmentReferenceError('BATCH_ASSIGNMENT_FORBIDDEN');
}

async function validateExistingAssessmentBatches(batchIds: string[], institutionId: string, user: AuthenticatedUser, client: any) {
  const result = await client.query(
    `SELECT b.id FROM batches b
     WHERE b.id=ANY($1::uuid[])
       AND b.institution_id=$2
       AND ($3 IN ('admin','institution_admin') OR ($3='teacher' AND EXISTS (
         SELECT 1 FROM users u
         WHERE u.id=$4 AND LOWER(u.role)='teacher'
           AND u.institution_id=b.institution_id
           AND b.id=ANY(u.batch_id)
       )))`,
    [batchIds, institutionId, user.role, user.sub]
  );
  if (result.rowCount !== new Set(batchIds).size) {
    throw new AssessmentReferenceError('BATCH_ASSIGNMENT_FORBIDDEN');
  }
}

export async function create(a: Partial<Assessment> & { question_ids: string[]; batch_ids: string[]; created_by: string }, user: AuthenticatedUser): Promise<Assessment> {
  const pool = getPool();
  const id = a.id || uuidv4();
  const now = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await validateBatchAssignments(a.batch_ids, a.subject_id!, user, client);
    const result = await client.query(
      `INSERT INTO assessments (id, title, subject_id, institution_id, created_by, description, metadata, resources, created_at, updated_at)
       SELECT $1,$2,$3,s.institution_id,$4,$5,$6,$7,$8,$8 FROM subjects s WHERE s.id=$3 RETURNING *`,
      [id, a.title, a.subject_id, a.created_by, a.description || null, a.metadata || null, a.resources || null, now]
    );
    if (!result.rows[0]) throw new Error('SUBJECT_NOT_FOUND');
    const assessment = result.rows[0];
    const availableQuestions = await client.query(
      'SELECT id FROM questions WHERE id = ANY($1::uuid[])', [a.question_ids]
    );
    if (availableQuestions.rowCount !== a.question_ids.length) {
      throw new Error('QUESTION_IDS_NOT_FOUND');
    }

    for (const [questionIndex, questionId] of a.question_ids.entries()) {
      await client.query(
        `INSERT INTO assessment_questions (assessment_id, question_id, position)
         VALUES ($1,$2,$3)`,
        [id, questionId, questionIndex]
      );
    }
    for (const batchId of a.batch_ids) {
      await client.query(
        'INSERT INTO assessment_batch_assignments (assessment_id,batch_id,assigned_by) VALUES ($1,$2,$3)',
        [id, batchId, user.sub]
      );
    }

    const createdQuestions = [];
    for (const [position, questionId] of a.question_ids.entries()) {
      const question = await client.query('SELECT * FROM questions WHERE id=$1', [questionId]);
      const cases = await client.query(
        'SELECT * FROM question_test_cases WHERE question_id=$1 ORDER BY position', [questionId]
      );
      createdQuestions.push({ ...question.rows[0], assessment_id: id, position, test_cases: cases.rows });
    }

    await client.query('COMMIT');
    return { ...assessment, questions: createdQuestions };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function createQuestion(input: QuestionInput) {
  const pool = getPool();
  const client = await pool.connect();
  const questionId = uuidv4();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO questions
        (id, title, prompt, language, environment, time_limit_sec, memory_limit_mb)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [questionId, input.title, input.prompt, input.language || 'cpp', input.environment || 'cpp-gcc',
        input.time_limit_sec || 5, input.memory_limit_mb || 256]
    );
    const testCases: AssessmentTestCase[] = [];
    for (const [position, testCase] of input.test_cases.entries()) {
      const createdTestCase: AssessmentTestCase = {
        id: uuidv4(),
        question_id: questionId,
        position,
        input: testCase.input ?? '',
        expected_output: testCase.expected_output,
        points: testCase.points ?? 1,
        is_hidden: testCase.is_hidden ?? true
      };
      await client.query(
        `INSERT INTO question_test_cases
          (id, question_id, position, input, expected_output, points, is_hidden)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [createdTestCase.id, questionId, position, createdTestCase.input, createdTestCase.expected_output,
          createdTestCase.points, createdTestCase.is_hidden]
      );
      testCases.push(createdTestCase);
    }
    await client.query('COMMIT');
    return { ...result.rows[0], test_cases: testCases };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function findById(id: string, user?: AuthenticatedUser): Promise<Assessment | null> {
  const pool = getPool();
  const r = await pool.query(
    `SELECT a.*,COALESCE(array_agg(DISTINCT aba.batch_id) FILTER (WHERE aba.batch_id IS NOT NULL AND (
       $2 IN ('teacher','admin','institution_admin') OR
       aba.batch_id=ANY($4::uuid[])
     )),'{}') AS batch_ids
     FROM assessments a LEFT JOIN assessment_batch_assignments aba ON aba.assessment_id=a.id
     WHERE a.id=$1 AND a.archived_at IS NULL AND a.institution_id=$3 AND (
       $2 IN ('teacher','admin','institution_admin') OR aba.batch_id=ANY($4::uuid[])
     ) GROUP BY a.id`,
    [id,user?.role || '',user?.institution_id || '',user?.batch_id || []]
  );
  if (!r.rows[0]) return null;
  const assessment = r.rows[0];
  const questions = await pool.query(
    `SELECT q.*, aq.assessment_id, aq.position
     FROM assessment_questions aq JOIN questions q ON q.id=aq.question_id
     WHERE aq.assessment_id=$1 ORDER BY aq.position`, [id]
  );
  const hydratedQuestions = await Promise.all(questions.rows.map(async (question) => {
    const cases = await pool.query(
      `SELECT id, position, input, expected_output, points, is_hidden
       FROM question_test_cases WHERE question_id=$1 AND is_hidden=FALSE ORDER BY position`, [question.id]
    );
    return { ...question, test_cases: cases.rows };
  }));
  return { ...assessment, questions: hydratedQuestions };
}

async function findQuestion(assessmentId: string, questionId: string) {
  const pool = getPool();
  const result = await pool.query(
    `SELECT q.*, aq.assessment_id, aq.position
     FROM assessment_questions aq JOIN questions q ON q.id=aq.question_id
     WHERE q.id=$1 AND aq.assessment_id=$2`,
    [questionId, assessmentId]
  );
  return result.rows[0] || null;
}

export async function listExecutionCases(assessmentId: string, questionId: string) {
  const pool = getPool();
  const question = await findQuestion(assessmentId, questionId);
  if (!question) return null;
  const cases = await pool.query(
    'SELECT id, input, position FROM question_test_cases WHERE question_id=$1 ORDER BY position',
    [questionId]
  );
  return { ...question, test_cases: cases.rows };
}

export async function findAssessmentQuestion(assessmentId: string, questionId: string) {
  return findQuestion(assessmentId, questionId);
}

export async function listGradingCases(assessmentId: string, questionId: string) {
  const pool = getPool();
  if (!await findQuestion(assessmentId, questionId)) return null;
  const cases = await pool.query(
    'SELECT id, expected_output, points, is_hidden, position FROM question_test_cases WHERE question_id=$1 ORDER BY position',
    [questionId]
  );
  return cases.rows;
}

export async function assignAssessmentBatches(id: string, batchIds: string[], user: AuthenticatedUser) {
  if (!Array.isArray(batchIds) || batchIds.length === 0 ||
      batchIds.some((batchId) => typeof batchId !== 'string') ||
      new Set(batchIds).size !== batchIds.length) {
    throw new AssessmentReferenceError('BATCH_IDS_REQUIRED');
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const activity = await client.query(
      'SELECT subject_id, institution_id FROM assessments WHERE id=$1 AND archived_at IS NULL',
      [id]
    );
    if (!activity.rows[0] || activity.rows[0].institution_id !== user.institution_id) {
      throw new AssessmentReferenceError('ACTIVITY_NOT_FOUND');
    }

    await validateExistingAssessmentBatches(batchIds, activity.rows[0].institution_id, user, client);
    let added = 0;
    for (const batchId of batchIds) {
      const result = await client.query(
        `INSERT INTO assessment_batch_assignments (assessment_id,batch_id,assigned_by)
         VALUES ($1,$2,$3) ON CONFLICT (assessment_id,batch_id) DO NOTHING`,
        [id, batchId, user.sub]
      );
      added += result.rowCount || 0;
    }
    await client.query('COMMIT');
    return { added };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function findBySubject(subject_id: string, user: AuthenticatedUser): Promise<Assessment[]> {
  const pool = getPool();
  const r = await pool.query(
    `SELECT DISTINCT a.*,COALESCE(array_agg(DISTINCT aba.batch_id) FILTER (WHERE aba.batch_id IS NOT NULL AND (
       $2 IN ('teacher','admin','institution_admin') OR
       aba.batch_id=ANY($4::uuid[])
     )),'{}') AS batch_ids
     FROM assessments a LEFT JOIN assessment_batch_assignments aba ON aba.assessment_id=a.id
     WHERE a.subject_id=$1 AND a.archived_at IS NULL AND a.institution_id=$3 AND (
       $2 IN ('teacher','admin','institution_admin') OR aba.batch_id=ANY($4::uuid[])
     ) GROUP BY a.id ORDER BY a.created_at DESC`,
    [subject_id,user.role,user.institution_id,user.batch_id]
  );
  return r.rows;
}

export async function listAll(user: AuthenticatedUser): Promise<Assessment[]> {
  const pool = getPool();
  const r = await pool.query(
    `SELECT DISTINCT a.*,COALESCE(array_agg(DISTINCT aba.batch_id) FILTER (WHERE aba.batch_id IS NOT NULL AND (
       $1 IN ('teacher','admin','institution_admin') OR
       aba.batch_id=ANY($3::uuid[])
     )),'{}') AS batch_ids
     FROM assessments a LEFT JOIN assessment_batch_assignments aba ON aba.assessment_id=a.id
     WHERE a.archived_at IS NULL AND a.institution_id=$2 AND (
       $1 IN ('teacher','admin','institution_admin') OR aba.batch_id=ANY($3::uuid[])
     ) GROUP BY a.id ORDER BY a.created_at DESC LIMIT 100`,
    [user.role,user.institution_id,user.batch_id]
  );
  return r.rows;
}

export async function archiveAssessment(id: string, user: AuthenticatedUser) {
  const result = await getPool().query(
    `UPDATE assessments a SET archived_at=NOW(),updated_at=NOW()
     WHERE a.id=$1 AND a.archived_at IS NULL AND (
       ($2 IN ('admin','institution_admin') AND a.institution_id=$3) OR
       ($2='teacher' AND EXISTS (
         SELECT 1 FROM assessment_batch_assignments aba
         WHERE aba.assessment_id=a.id AND $4::uuid[] @> ARRAY[aba.batch_id]
       ))
     ) RETURNING a.id`,
    [id,user.role,user.institution_id,user.batch_id]
  );
  return result.rows[0] || null;
}
