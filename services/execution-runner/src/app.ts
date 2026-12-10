import express, { Request, Response } from 'express';
import cors from 'cors';
import { v4 as uuidv4 } from 'uuid';
import IORedis from 'ioredis';
import { resolveEnvironment, ENVIRONMENTS } from './environments';
import { executeJob } from './worker';
import { JobStore, isMongoConnected } from './utils/mongo';
import { CodeExecutionRequest, ExecutionJobDoc } from './types';
import axios from 'axios';
import * as jwt from 'jsonwebtoken';

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

type ExecutionUser = { sub: string; role: string; institution_id: string; batch_id: string[] };

function authenticateRequest(req: Request, res: Response, next: express.NextFunction) {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return res.status(401).json({ error: 'authentication required' });
  try {
    const secret = process.env.JWT_ACCESS_TOKEN_SECRET || 'dev_access_secret_key_123';
    const claims = jwt.verify(token, secret);
    if (typeof claims === 'string' || typeof claims.sub !== 'string' || typeof claims.role !== 'string' ||
        typeof claims.institution_id !== 'string' || !Array.isArray(claims.batch_id)) {
      return res.status(401).json({ error: 'invalid token' });
    }
    (req as Request & { user: ExecutionUser }).user = {
      sub: claims.sub,
      role: claims.role.toLowerCase(),
      institution_id: claims.institution_id,
      batch_id: claims.batch_id as string[],
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'invalid token' });
  }
}

async function ensureActivityAccess(req: Request, res: Response, body: CodeExecutionRequest) {
  const user = (req as Request & { user: ExecutionUser }).user;
  if (!body.practical_id && !body.assessment_id) {
    if (user.role === 'student') {
      res.status(400).json({ error: 'an assigned activity is required to run code' });
      return false;
    }
    return true;
  }
  if (body.practical_id && body.assessment_id) {
    res.status(400).json({ error: 'provide exactly one activity ID' });
    return false;
  }
  try {
    const token = req.headers.authorization;
    if (body.practical_id) {
      const base = process.env.PRACTICALS_SERVICE_URL || 'http://localhost:4070';
      await axios.get(`${base.replace(/\/$/, '')}/practicals/${encodeURIComponent(body.practical_id)}`, {
        headers: { authorization: token },
        timeout: 5000,
      });
    } else {
      if (!body.question_id) {
        res.status(400).json({ error: 'question_id required for assessment execution' });
        return false;
      }
      const base = process.env.ASSESSMENTS_SERVICE_URL || 'http://localhost:4050';
      const assessment = await axios.get(`${base.replace(/\/$/, '')}/assessments/${encodeURIComponent(body.assessment_id!)}`, {
        headers: { authorization: token },
        timeout: 5000,
      });
      if (!Array.isArray(assessment.data.questions) ||
          !assessment.data.questions.some((question: { id: string }) => question.id === body.question_id)) {
        res.status(404).json({ error: 'question not found in assigned assessment' });
        return false;
      }
    }
    return true;
  } catch (error) {
    if (axios.isAxiosError(error) && (error.response?.status === 401 || error.response?.status === 403 || error.response?.status === 404)) {
      res.status(403).json({ error: 'activity is not available to this account' });
    } else {
      console.error('activity access check failed', error);
      res.status(503).json({ error: 'activity access could not be verified' });
    }
    return false;
  }
}

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
let queueRedis: IORedis | null = null;

try {
  queueRedis = new IORedis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  queueRedis.connect().catch(() => {
    // handled gracefully
  });
} catch {
  queueRedis = null;
}

/**
 * Health check endpoint
 */
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'execution-runner',
    mongo: isMongoConnected() ? 'connected' : 'in-memory-fallback',
    redis: queueRedis && queueRedis.status === 'ready' ? 'connected' : 'disconnected',
    environments: Object.keys(ENVIRONMENTS)
  });
});

app.use(authenticateRequest);

/**
 * List available execution environments and their components
 */
app.get('/environments', (_req: Request, res: Response) => {
  res.json({
    count: Object.keys(ENVIRONMENTS).length,
    environments: Object.values(ENVIRONMENTS)
  });
});

/**
 * Execute code endpoint (asynchronous by default, supports ?sync=true)
 */
async function handleExecute(req: Request, res: Response) {
  const body = req.body as CodeExecutionRequest;
  if (!await ensureActivityAccess(req, res, body)) return;
  const user = (req as Request & { user: ExecutionUser }).user;

  if (!body.code && (!body.files || body.files.length === 0)) {
    return res.status(400).json({ error: 'Either "code" or "files" must be provided' });
  }

  const jobId = uuidv4();
  const env = resolveEnvironment(body.environment || body.language);

  // Initialize job document
  const jobDoc: ExecutionJobDoc = {
    _id: jobId,
    submission_id: body.submission_id || null,
    submitter_id: user.sub,
    assessment_id: body.assessment_id || null,
    question_id: body.question_id || null,
    practical_id: body.practical_id || null,
    language: env.language,
    environment: env.slug,
    image: env.dockerImage,
    code: body.code || '',
    status: 'queued',
    created_at: new Date(),
    updated_at: new Date(),
    logs: [],
    artifacts: []
  };

  await JobStore.insert(jobDoc);

  const payload = {
    ...body,
    submitter_id: user.sub,
    jobId,
    environment: env.slug,
    language: env.language
  };

  // Synchronous execution mode if requested
  if (req.query.sync === 'true' || body.sync === true) {
    try {
      const result = await executeJob(payload);
      return res.status(200).json({
        jobId,
        status: result.status,
        environment: env.slug,
        stdout: result.stdout,
        stderr: result.stderr,
        exit_code: result.exitCode,
        execution_time_ms: result.executionTimeMs,
        test_case_results: result.test_case_results,
        artifacts: result.artifacts,
        error: result.error
      });
    } catch (err: any) {
      return res.status(500).json({
        jobId,
        status: 'failed',
        error: err.message || 'Execution error'
      });
    }
  }

  // Asynchronous queue mode
  let enqueued = false;
  if (queueRedis && queueRedis.status === 'ready') {
    try {
      await queueRedis.rpush('job_queue', JSON.stringify(payload));
      enqueued = true;
    } catch (err) {
      console.warn('[Queue] Failed to push to Redis queue, executing locally in background:', err);
    }
  }

  // If Redis queue not active, run in background
  if (!enqueued) {
    executeJob(payload).catch((err) => {
      console.error(`[Worker] Background execution error for job ${jobId}:`, err);
    });
  }

  return res.status(202).json({
    job_id: jobId,
    jobId,
    status: 'queued',
    environment: env.slug,
    image: env.dockerImage,
    message: enqueued ? 'Job queued in Redis job_queue' : 'Job executing in background'
  });
}

app.post('/execute', handleExecute);
app.post('/run', handleExecute);

/**
 * Get job status and output
 */
async function handleGetJob(req: Request, res: Response) {
  const jobId = String(req.params.jobId);
  const job = await JobStore.get(jobId);

  if (!job) {
    return res.status(404).json({ error: 'Job not found', jobId });
  }
  const user = (req as Request & { user: ExecutionUser }).user;
  if (user.role === 'student' && job.submitter_id !== user.sub) {
    return res.status(404).json({ error: 'Job not found', jobId });
  }

  res.json({
    job_id: job._id,
    jobId: job._id,
    status: job.status,
    environment: job.environment,
    image: job.image,
    language: job.language,
    created_at: job.created_at,
    started_at: job.started_at,
    completed_at: job.completed_at,
    execution_time_ms: job.execution_time_ms,
    output: {
      stdout: job.stdout || '',
      stderr: job.stderr || '',
      exit_code: job.exit_code ?? null,
      execution_time_ms: job.execution_time_ms ?? 0,
      results: job.output?.results
    },
    test_case_results: job.test_case_results || [],
    stdout: job.stdout || '',
    stderr: job.stderr || '',
    exit_code: job.exit_code ?? null,
    artifacts: job.artifacts || [],
    logs: job.logs || [],
    error: job.error
  });
}

app.get('/jobs/:jobId', handleGetJob);
app.get('/status/:jobId', handleGetJob);

export default app;
