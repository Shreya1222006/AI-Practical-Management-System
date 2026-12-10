import { Request, Response } from 'express';
import * as repo from '../models/submissionRepo';
import { getConfig } from '../../../../libs/shared/config';
import IORedis from 'ioredis';

// Load typed runtime configuration shared across services
const config = getConfig();

// Simple in-memory rate limiter fallback used when Redis isn't configured.
// Keys are client IPs and values track request count + reset timestamp.
const rateMap = new Map<string, { count: number; reset: number }>();

async function allowRequest(ip: string): Promise<boolean> {
  // Prefer Redis-backed counter when available for multi-instance safety.
  if (config.redisUrl) {
    const redis = new IORedis(config.redisUrl);
    const key = `rl:${ip}`; // Redis key namespace for rate limits
    const v = await redis.incr(key); // increment request counter
    if (v === 1) await redis.expire(key, 60); // first hit sets TTL to 60s
    const allowed = v <= 10; // allow up to 10 requests per minute
    redis.disconnect();
    return allowed;
  }

  // Fallback to local in-memory limiter for single-instance/dev usage
  const now = Date.now();
  const entry = rateMap.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > entry.reset) {
    // reset window
    entry.count = 1;
    entry.reset = now + 60_000;
  } else {
    // increment within window
    entry.count += 1;
  }
  rateMap.set(ip, entry);
  return entry.count <= 10;
}

export async function createSubmission(req: Request, res: Response) {
  // Identify client IP for rate-limiting and abuse protection
  const ip = req.ip || (req.headers['x-forwarded-for'] as string) || 'unknown';
  if (!(await allowRequest(ip))) return res.status(429).json({ error: 'rate limit exceeded' });

  // Destructure expected submission payload fields
  const { assessment_id, question_id, practical_id, metadata, attachments } = req.body;
  const submitter_id = req.user!.sub;
  if (req.user!.role !== 'student') return res.status(403).json({ error: 'only students can submit work' });
  if (req.user!.batch_id.length !== 1) return res.status(403).json({ error: 'student account must belong to exactly one batch' });
  if (Boolean(assessment_id) === Boolean(practical_id)) {
    return res.status(400).json({ error: 'exactly one of assessment_id or practical_id is required' });
  }
  if (assessment_id && !question_id) return res.status(400).json({ error: 'question_id required for assessment submissions' });
  if (practical_id && question_id) return res.status(400).json({ error: 'question_id is only valid for assessment submissions' });

  try {
    const activityAccessible = practical_id
      ? await repo.studentCanSubmitActivity(req.user!, practical_id, 'practical')
      : await repo.studentCanSubmitActivity(req.user!, assessment_id, 'assessment', question_id);
    if (!activityAccessible) return res.status(403).json({ error: 'activity is not assigned to your batch' });

    if (practical_id) {
      const lastP = await repo.findLatestBySubmitterPractical(submitter_id, practical_id);
      if (lastP && lastP.created_at) {
        const diffP = Date.now() - new Date(lastP.created_at).getTime();
        if (diffP < 10_000 && JSON.stringify(lastP.metadata) === JSON.stringify(metadata)) {
          return res.status(429).json({ error: 'too many similar submissions' });
        }
      }
    }

    const created = assessment_id
      ? await repo.createAssessmentSubmission({ submitter_id, batch_id: req.user!.batch_id[0], assessment_id, question_id, metadata, attachments })
      : await repo.createPracticalSubmission({ submitter_id, batch_id: req.user!.batch_id[0], practical_id, metadata, attachments });

    // Only assessment submissions enter the execution-and-grading pipeline.
    if (assessment_id) {
      if (config.redisUrl) {
        const redis = new IORedis(config.redisUrl);
        await redis.publish('submissions.events', JSON.stringify({ type: 'submission.created', data: created }));
        redis.disconnect();
      } else {
        console.log('submission.created', created.id);
      }
    }

    // Return the created submission to the client
    res.status(201).json(created);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'failed' });
  }
}

export async function listSubmissions(req: Request, res: Response) {
  try {
    res.json(await repo.listAccessible(req.user!));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'failed' });
  }
}

export async function getTeacherDashboard(req: Request, res: Response) {
  try {
    res.json(await repo.teacherDashboard(req.user!));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'failed to load activity dashboard' });
  }
}

export async function getSubmission(req: Request, res: Response) {
  const id = String(req.params.id);
  try {
    const internalToken = process.env.ASSESSMENT_INTERNAL_TOKEN;
    const isInternalRequest = internalToken && req.header('x-assessment-internal-token') === internalToken;
    const item = isInternalRequest
      ? await repo.findById(id)
      : await repo.findAccessible(id, req.user!);
    if (!item) return res.status(404).json({ error: 'not found' });
    res.json(item);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'failed' });
  }
}
