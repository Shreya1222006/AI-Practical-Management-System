import { getPool } from '../utils/db';
import type { AuthenticatedUser } from '../../../../libs/shared/requestAuth';

export class PracticalReferenceError extends Error {}

async function resolveInstitutionId(value: string) {
  const pool = getPool();
  const res = await pool.query('SELECT id FROM institutions WHERE id::text = $1 OR code = $1 LIMIT 1', [value]);
  if (!res.rows[0]) throw new PracticalReferenceError(`Institution not found: ${value}`);
  return res.rows[0].id;
}

async function resolveSubjectId(value: string, institutionId: string) {
  const pool = getPool();
  const res = await pool.query(
    'SELECT id FROM subjects WHERE institution_id = $1 AND (id::text = $2 OR code = $2) LIMIT 1',
    [institutionId, value]
  );
  if (!res.rows[0]) throw new PracticalReferenceError(`Subject not found: ${value}`);
  return res.rows[0].id;
}

async function resolveEnvironmentId(value: string | undefined) {
  if (!value) return null;
  const pool = getPool();
  const res = await pool.query(
    'SELECT id FROM execution_environments WHERE id::text = $1 OR slug = $1 LIMIT 1',
    [value]
  );
  if (!res.rows[0]) throw new PracticalReferenceError(`Environment not found: ${value}`);
  return res.rows[0].id;
}

async function validateBatchAssignments(batchIds: string[], user: AuthenticatedUser, institutionId?: string) {
  if (!Array.isArray(batchIds) || batchIds.length === 0 || batchIds.some((id) => typeof id !== 'string') ||
      new Set(batchIds).size !== batchIds.length) {
    throw new PracticalReferenceError('At least one valid batch_id is required');
  }
  const pool = getPool();
  const result = await pool.query(
    `SELECT b.id FROM batches b
     WHERE b.id=ANY($1::uuid[])
       AND b.institution_id=$3
       AND ($2 IN ('admin','institution_admin') OR ($2='teacher' AND EXISTS (
         SELECT 1 FROM users u
         WHERE u.id=$4 AND LOWER(u.role)='teacher'
           AND u.institution_id=b.institution_id
           AND b.id=ANY(u.batch_id)
       )))`,
    [batchIds, user.role, institutionId || user.institution_id, user.sub]
  );
  if (result.rowCount !== new Set(batchIds).size) {
    throw new PracticalReferenceError('One or more batches are missing or outside your teaching assignment');
  }
}

export async function createPractical(data: any, user: AuthenticatedUser) {
  const pool = getPool();
  const batchIds: string[] = data.batch_ids || [];
  const institutionId = await resolveInstitutionId(data.institution_id);
  await validateBatchAssignments(batchIds, user, institutionId);
  const subjectId = await resolveSubjectId(data.subject_id, institutionId);
  const environmentId = await resolveEnvironmentId(data.environment_id || data.environment);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `INSERT INTO practicals(id, institution_id, subject_id, environment_id, title, description, metadata, max_marks, due_date, language, created_by, created_at, updated_at)
       VALUES(gen_random_uuid(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW()) RETURNING *`,
      [institutionId, subjectId, environmentId, data.title, data.description || null, data.metadata || {}, data.max_marks || null, data.due_date || null, data.language || null, user.sub]
    );
    for (const batchId of batchIds) {
      await client.query(
        'INSERT INTO practical_batch_assignments (practical_id,batch_id,assigned_by) VALUES ($1,$2,$3)',
        [res.rows[0].id, batchId, user.sub]
      );
    }
    await client.query('COMMIT');
    return res.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listPracticals(user: AuthenticatedUser, limit = 100) {
  const pool = getPool();
  const res = await pool.query(
    `SELECT DISTINCT p.id,p.institution_id,p.subject_id,p.environment_id,p.title,p.description,p.metadata,
            p.max_marks,p.due_date,p.language,p.created_by,p.created_at,p.updated_at,
            COALESCE(array_agg(DISTINCT pba.batch_id) FILTER (WHERE pba.batch_id IS NOT NULL AND (
              $1 IN ('teacher','admin','institution_admin') OR
              pba.batch_id=ANY($3::uuid[])
            )), '{}') AS batch_ids
     FROM practicals p
     LEFT JOIN practical_batch_assignments pba ON pba.practical_id=p.id
     WHERE p.archived_at IS NULL AND p.institution_id=$2 AND (
       $1 IN ('teacher','admin','institution_admin') OR
       pba.batch_id=ANY($3::uuid[])
     )
     GROUP BY p.id ORDER BY p.created_at DESC LIMIT $4`,
    [user.role, user.institution_id, user.batch_id, limit]
  );
  return res.rows;
}

export async function assignPracticalBatches(id: string, batchIds: string[], user: AuthenticatedUser) {
  if (!Array.isArray(batchIds) || batchIds.length === 0 ||
      batchIds.some((batchId) => typeof batchId !== 'string') ||
      new Set(batchIds).size !== batchIds.length) {
    throw new PracticalReferenceError('At least one unique batch_id is required');
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const activity = await client.query(
      'SELECT institution_id FROM practicals WHERE id=$1 AND archived_at IS NULL',
      [id]
    );
    if (!activity.rows[0] || activity.rows[0].institution_id !== user.institution_id) {
      throw new PracticalReferenceError('Practical not found or outside your institution');
    }

    await validateBatchAssignments(batchIds, user, activity.rows[0].institution_id);
    let added = 0;
    for (const batchId of batchIds) {
      const result = await client.query(
        `INSERT INTO practical_batch_assignments (practical_id,batch_id,assigned_by)
         VALUES ($1,$2,$3) ON CONFLICT (practical_id,batch_id) DO NOTHING`,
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

export async function getPracticalById(id: string, user?: AuthenticatedUser) {
  const pool = getPool();
  const res = await pool.query(
    `SELECT p.id,p.institution_id,p.subject_id,p.environment_id,p.title,p.description,p.metadata,p.max_marks,
            p.due_date,p.language,p.created_by,p.created_at,p.updated_at,
            COALESCE(array_agg(DISTINCT pba.batch_id) FILTER (WHERE pba.batch_id IS NOT NULL AND (
              $2 IN ('teacher','admin','institution_admin') OR
              pba.batch_id=ANY($4::uuid[])
            )), '{}') AS batch_ids
     FROM practicals p LEFT JOIN practical_batch_assignments pba ON pba.practical_id=p.id
     WHERE p.id=$1 AND p.archived_at IS NULL AND p.institution_id=$3 AND (
       $2 IN ('teacher','admin','institution_admin') OR pba.batch_id=ANY($4::uuid[])
     )
     GROUP BY p.id LIMIT 1`,
    [id, user?.role || '', user?.institution_id || '', user?.batch_id || []]
  );
  return res.rows[0];
}

async function assertCanManage(id: string, user: AuthenticatedUser) {
  const row = await getPool().query(
    `SELECT p.id FROM practicals p
     WHERE p.id=$1 AND p.archived_at IS NULL AND (
       ($2 IN ('admin','institution_admin') AND p.institution_id=$3) OR
       ($2='teacher' AND EXISTS (
         SELECT 1 FROM practical_batch_assignments pba
         WHERE pba.practical_id=p.id AND $4::uuid[] @> ARRAY[pba.batch_id]
       ))
     )`,
    [id, user.role, user.institution_id, user.batch_id]
  );
  if (!row.rows[0]) throw new PracticalReferenceError('Practical not found or outside your permissions');
}

export async function updatePractical(id: string, patch: any, user: AuthenticatedUser) {
  const pool = getPool();
  await assertCanManage(id, user);
  if (patch.batch_ids !== undefined) {
    const activity = await pool.query('SELECT institution_id FROM practicals WHERE id=$1', [id]);
    await validateBatchAssignments(patch.batch_ids, user, activity.rows[0]?.institution_id);
    await pool.query('DELETE FROM practical_batch_assignments WHERE practical_id=$1', [id]);
    for (const batchId of patch.batch_ids) {
      await pool.query(
        'INSERT INTO practical_batch_assignments (practical_id,batch_id,assigned_by) VALUES ($1,$2,$3)',
        [id, batchId, user.sub]
      );
    }
  }
  const fields: string[] = [];
  const vals: any[] = [];
  let idx = 1;
  for (const k of ['title', 'description', 'metadata', 'max_marks', 'due_date', 'language', 'environment_id']) {
    if (patch[k] !== undefined) {
      fields.push(`${k}=$${idx++}`);
      vals.push(patch[k]);
    }
  }
  if (fields.length === 0) return getPracticalById(id, user);
  vals.push(id);
  const q = `UPDATE practicals SET ${fields.join(',')}, updated_at=NOW() WHERE id=$${idx} RETURNING id,institution_id,subject_id,environment_id,title,description,metadata,max_marks,due_date,language,created_by,created_at,updated_at`;
  const res = await pool.query(q, vals);
  return res.rows[0];
}

export async function archivePractical(id: string, user: AuthenticatedUser) {
  await assertCanManage(id, user);
  const result = await getPool().query(
    'UPDATE practicals SET archived_at=NOW(),updated_at=NOW() WHERE id=$1 RETURNING id',
    [id]
  );
  return result.rows[0];
}

//EXPLANATION OF THE ABOVE CODE:
//id(string): The unique identifier of the practical to update.
//patch(object): An object containing the fields to update. Only the fields present in this object will be updated in the database.

//const pool = getPool(): gets a Postgres connection pool used to run queries
//const fields: string[] = []; -array to collect column=$n fragments for SQL SET clause

//const vals: any:[];-array to collect parameter values corresponding to the placeholders
//let idx = 1;- next parameter index for placeholder($1,$2,$3,...).

//3. Build dynamic SET clause:for(const k of ['title','description','metadata','max_marks','due_date','language','environment_id'])
 //iterate only allowed/updatable columns(whitelist)


// *******************Concrete Example:*********************************
// @Call: await updatePractical('p-123', {title:'Lab 1-Arrays', max_marks:50})
// @Execution steps:
//    * Start : fields=[], vals=[], idx=1
//    * For k='title' : present->push title=$1 , vals.push('Lab 1 - Arrays'), now idx = 2.
//    * for k='description': not present -> skip
//    * ...skip others until k='max_marks': present -> push max_marks=$2, Vals.push(50), now idx = 3
//    * After loop: fields=['title=$1','max_marks=$2'], vals = ['Lab 1 - Arrays', 50 ], idx =3
//    * vals.push(id) -> vals = ['Lab 1 -Arrays', 50, 'p-123'].
//    * q becomes:
//    * UPDATE practicals SET title=$1,max_marks=$2, updated_at=NOW() WHERE id=$3 
//    * RETURNING id, institution_id , subject_id, environment_id, title,description,metadata,max_marks,due_date,language,created_by,created_at,updated_at
//    *
//    * the DB calls Pool.query(q, vals) runs with the parameter array above. The updated row(with new title, max_marks, and updated_at) is returned