import { v4 as uuidv4 } from 'uuid';
import { getPool } from '../utils/db';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name?: string | null;
  role: string;
  institution_id: string | null;
  batch_id: string[];
  created_at: Date;
}

export async function createUser(data: {
  email: string;
  password_hash: string;
}) {
  const pool = getPool();
  const id = uuidv4();
  const result = await pool.query(
    `INSERT INTO users (id,email,password_hash,role,institution_id,batch_id,created_at)
     VALUES ($1,$2,$3,'student',NULL,'{}'::uuid[],NOW())
     RETURNING id,email,name,role,institution_id,batch_id`,
    [id, data.email, data.password_hash]
  );
  return result.rows[0];
}

export async function completeUserProfile(userId: string, name: string, batchId: string) {
  const pool = getPool();
  const result = await pool.query(
    `UPDATE users u
     SET name=COALESCE(NULLIF($2,''),u.name),batch_id=ARRAY[b.id],institution_id=b.institution_id
     FROM batches b
     WHERE u.id=$1 AND LOWER(u.role)='student' AND cardinality(u.batch_id)=0
       AND (u.institution_id IS NULL OR u.institution_id=b.institution_id)
       AND b.id=$3
     RETURNING u.id,u.email,u.name,u.role,u.institution_id,u.batch_id`,
    [userId,name.trim(),batchId]
  );
  return result.rows[0] || null;
}

export async function listBatches(institutionId: string) {
  const pool = getPool();
  const result = await pool.query(
    `SELECT b.id,b.institution_id,b.domain,b.year,b.div,i.name AS institution_name
     FROM batches b JOIN institutions i ON i.id=b.institution_id
     WHERE b.institution_id=$1
     ORDER BY b.domain,b.year,b.div`,
    [institutionId]
  );
  return result.rows;
}

export async function listTeachers(institutionId: string) {
  const pool = getPool();
  const result = await pool.query(
    `SELECT id,email,name,role,institution_id,batch_id
     FROM users WHERE LOWER(role)='teacher' AND institution_id=$1
     ORDER BY name,email`,
    [institutionId]
  );
  return result.rows;
}

export async function listStudents(institutionId: string) {
  const pool = getPool();
  const result = await pool.query(
    `SELECT u.id,u.name,u.email,u.institution_id,u.batch_id,b.domain,b.year,b.div
     FROM users u LEFT JOIN batches b ON b.id=u.batch_id[1]
     WHERE LOWER(u.role)='student' AND u.institution_id=$1
     ORDER BY u.name,u.email LIMIT 500`,
    [institutionId]
  );
  return result.rows;
}

export async function listPendingUsers() {
  const pool = getPool();
  const result = await pool.query(
    `SELECT id,email,name,role,institution_id,batch_id
     FROM users
     WHERE institution_id IS NULL AND LOWER(role)='student'
     ORDER BY created_at DESC LIMIT 500`
  );
  return result.rows;
}

export async function setStudentBatch(studentId: string, batchId: string, institutionId: string) {
  const pool = getPool();
  const result = await pool.query(
    `UPDATE users u SET batch_id=ARRAY[$2::uuid]
     WHERE u.id=$1 AND LOWER(u.role)='student' AND u.institution_id=$3
       AND EXISTS (SELECT 1 FROM batches b WHERE b.id=$2 AND b.institution_id=$3)
     RETURNING u.id,u.name,u.email,u.institution_id,u.batch_id`,
    [studentId,batchId,institutionId]
  );
  return result.rows[0] || null;
}

export async function listTeacherBatches(teacherId: string, institutionId: string) {
  const pool = getPool();
  const result = await pool.query(
    `SELECT b.id,b.institution_id,b.domain,b.year,b.div,i.name AS institution_name
     FROM users u
     JOIN batches b ON b.id=ANY(u.batch_id)
     JOIN institutions i ON i.id=b.institution_id
     WHERE u.id=$1 AND u.institution_id=$2 AND LOWER(u.role)='teacher'
     ORDER BY b.domain,b.year,b.div`,
    [teacherId,institutionId]
  );
  return result.rows;
}

export async function setTeacherBatches(teacherId: string, batchIds: string[], institutionId: string) {
  const pool = getPool();
  const batches = await pool.query(
    'SELECT id FROM batches WHERE id=ANY($1::uuid[]) AND institution_id=$2',
    [batchIds,institutionId]
  );
  if (batches.rowCount !== batchIds.length) throw new Error('BATCHES_NOT_FOUND');
  const result = await pool.query(
    `UPDATE users SET batch_id=$2::uuid[]
     WHERE id=$1 AND LOWER(role)='teacher' AND institution_id=$3
     RETURNING id,email,name,role,institution_id,batch_id`,
    [teacherId,batchIds,institutionId]
  );
  return result.rows[0] || null;
}

export async function promoteUserToTeacher(userId: string, batchIds: string[], institutionId: string, allowUnassigned: boolean) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const batches = await client.query(
      'SELECT id FROM batches WHERE id=ANY($1::uuid[]) AND institution_id=$2',
      [batchIds,institutionId]
    );
    if (batches.rowCount !== batchIds.length) throw new Error('BATCHES_NOT_FOUND');
    const promoted = await client.query(
      `UPDATE users
       SET role='teacher',institution_id=$3,batch_id=$2::uuid[]
       WHERE id=$1 AND LOWER(role)='student'
         AND (institution_id=$3 OR (institution_id IS NULL AND $4))
       RETURNING id,email,name,role,institution_id,batch_id`,
      [userId,batchIds,institutionId,allowUnassigned]
    );
    if (!promoted.rows[0]) throw new Error('USER_NOT_FOUND');
    await client.query('COMMIT');
    return promoted.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function findUserByEmail(email: string) {
  const pool = getPool();
  const result = await pool.query('SELECT * FROM users WHERE LOWER(email)=LOWER($1) LIMIT 1', [email]);
  return result.rows[0] as UserRow | undefined;
}

export async function findUserById(id: string) {
  const pool = getPool();
  const result = await pool.query(
    'SELECT id,email,name,role,institution_id,batch_id FROM users WHERE id=$1 LIMIT 1',
    [id]
  );
  return result.rows[0];
}

export async function savePasswordResetToken(userId: string, tokenHash: string, expiresAt: Date) {
  const pool = getPool();
  await pool.query(
    `INSERT INTO password_reset_tokens (user_id,token_hash,expires_at)
     VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE
     SET token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at,created_at=NOW()`,
    [userId, tokenHash, expiresAt]
  );
}

export async function resetPasswordWithToken(tokenHash: string, passwordHash: string) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const token = await client.query(
      `DELETE FROM password_reset_tokens
       WHERE token_hash=$1 AND expires_at>NOW()
       RETURNING user_id`,
      [tokenHash]
    );
    if (!token.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [token.rows[0].user_id, passwordHash]);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
