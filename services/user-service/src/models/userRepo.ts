import { getPool } from '../utils/db';

export async function findUserById(id: string, institutionId: string) {
  const pool = getPool();
  const res = await pool.query(
    'SELECT id,email,name,role,institution_id,batch_id,created_at FROM users WHERE id=$1 AND institution_id=$2 LIMIT 1',
    [id,institutionId]
  );
  return res.rows[0];
}

export async function findAllUsers(institutionId: string) {
  const pool = getPool();
  const res = await pool.query(
    'SELECT id,email,name,role,institution_id,batch_id,created_at FROM users WHERE institution_id=$1 ORDER BY created_at DESC LIMIT 100',
    [institutionId]
  );
  return res.rows;
}

//purpose : Updates a user row in the database with only the fields provided in patch ,returning the updated row. patch contains fields to change.
export async function updateUserById(id: string, patch: any, institutionId: string) {
  const pool = getPool();
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;
  for (const k of ['name']) {
    if (patch[k] !== undefined) {
      fields.push(`${k}=$${idx++}`);
      values.push(patch[k]);
    }
  }
  if (fields.length === 0) return findUserById(id,institutionId);
  values.push(id);
  values.push(institutionId);
  const q = `UPDATE users SET ${fields.join(',')} WHERE id=$${idx} AND institution_id=$${idx + 1} RETURNING id,email,name,role,institution_id,batch_id,created_at`;
  const res = await pool.query(q, values);
  return res.rows[0];
}
