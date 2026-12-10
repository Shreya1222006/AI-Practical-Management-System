import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { listBatches, listPendingUsers, listStudents, listTeacherBatches, listTeachers, promoteUserToTeacher, setStudentBatch, setTeacherBatches } from '../models/userRepo';
import { getPool } from '../utils/db';

export async function getAdminBatches(_req: Request, res: Response) {
  try {
    res.json(await listBatches(_req.user!.institution_id));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to list batches' });
  }
}

export async function getTeachers(_req: Request, res: Response) {
  try {
    res.json(await listTeachers(_req.user!.institution_id));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to list teachers' });
  }
}

export async function getStudents(_req: Request, res: Response) {
  try {
    res.json(await listStudents(_req.user!.institution_id));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to list students' });
  }
}

export async function getPendingUsers(_req: Request, res: Response) {
  try {
    res.json(await listPendingUsers());
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to list pending users' });
  }
}

export async function promoteStudentToTeacher(req: Request, res: Response) {
  const batch_id = req.body?.batch_id;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!Array.isArray(batch_id) || batch_id.length === 0 ||
      batch_id.some((id: unknown) => typeof id !== 'string' || !uuidPattern.test(id)) ||
      new Set(batch_id).size !== batch_id.length) {
    return res.status(400).json({ error: 'batch_id must contain unique batch IDs' });
  }
  try {
    const promoted = await promoteUserToTeacher(
      String(req.params.id),batch_id,req.user!.institution_id,req.user!.role === 'admin'
    );
    res.json(promoted);
  } catch (error) {
    if (error instanceof Error && error.message === 'BATCHES_NOT_FOUND') {
      return res.status(400).json({ error: 'one or more batches do not belong to your institution' });
    }
    if (error instanceof Error && error.message === 'USER_NOT_FOUND') {
      return res.status(404).json({ error: 'student not found in your institution' });
    }
    console.error(error);
    res.status(500).json({ error: 'failed to assign teacher role' });
  }
}

export async function updateStudentBatch(req: Request, res: Response) {
  const batch_id = req.body?.batch_id;
  if (!Array.isArray(batch_id) || batch_id.length !== 1 || typeof batch_id[0] !== 'string') {
    return res.status(400).json({ error: 'student batch_id must contain exactly one batch ID' });
  }
  try {
    const updated = await setStudentBatch(String(req.params.id), batch_id[0], req.user!.institution_id);
    if (!updated) return res.status(404).json({ error: 'student or batch not found' });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to update student batch' });
  }
}

export async function getMyBatches(req: Request, res: Response) {
  try {
    res.json(await listTeacherBatches(req.user!.sub, req.user!.institution_id));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to list assigned batches' });
  }
}

export async function updateTeacherBatches(req: Request, res: Response) {
  const { batch_id } = req.body;
  if (!Array.isArray(batch_id) || batch_id.some((id: unknown) => typeof id !== 'string') ||
      new Set(batch_id).size !== batch_id.length) {
    return res.status(400).json({ error: 'batch_id must be an array of unique batch IDs' });
  }
  try {
    const updated = await setTeacherBatches(String(req.params.id), batch_id, req.user!.institution_id);
    if (!updated) return res.status(404).json({ error: 'teacher not found' });
    res.json(updated);
  } catch (error) {
    if (error instanceof Error && error.message === 'BATCHES_NOT_FOUND') {
      return res.status(400).json({ error: 'one or more batches do not exist' });
    }
    console.error(error);
    res.status(500).json({ error: 'failed to update teacher batches' });
  }
}

export async function bootstrapAdmin(req: Request, res: Response) {
  const secret = process.env.ADMIN_BOOTSTRAP_SECRET;
  if (!secret || req.header('x-admin-bootstrap-secret') !== secret) {
    return res.status(404).json({ error: 'not found' });
  }
  const { email, password, name, institution_id, role = 'admin' } = req.body;
  if (typeof email !== 'string' || typeof password !== 'string' || typeof name !== 'string' ||
      typeof institution_id !== 'string' || !['admin', 'institution_admin', 'institutional_admin'].includes(role) || password.length < 12) {
    return res.status(400).json({ error: 'name, email, institution_id, a valid admin role, and a password of at least 12 characters are required' });
  }
  try {
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(834720119)');
      const existing = await client.query(
        `SELECT 1 FROM users WHERE LOWER(role) IN ('admin','institution_admin','institutional_admin') OR LOWER(email)=$1 LIMIT 1`,
        [email.trim().toLowerCase()]
      );
      if (existing.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'an admin already exists or this email is in use' });
      }
      const hash = await bcrypt.hash(password, Number(process.env.BCRYPT_SALT_ROUNDS || 10));
      const created = await client.query(
        `INSERT INTO users (id,email,password_hash,name,role,institution_id,batch_id,created_at)
         SELECT gen_random_uuid(),$1,$2,$3,$4,id,'{}'::uuid[],NOW()
         FROM institutions WHERE id=$5
         RETURNING id,email,name,role,institution_id,batch_id`,
        [email.trim().toLowerCase(), hash, name.trim(), role, institution_id]
      );
      if (!created.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'institution not found' });
      }
      await client.query('COMMIT');
      res.status(201).json(created.rows[0]);
    } finally {
      client.release();
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to bootstrap admin' });
  }
}
