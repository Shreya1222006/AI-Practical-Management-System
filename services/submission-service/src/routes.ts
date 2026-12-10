import { Router } from 'express';
import * as ctrl from './controllers/submissionsController';
import { authenticate, requireRoles } from '../../../libs/shared/requestAuth';
import type { Request, Response, NextFunction } from 'express';

const router = Router();

function authenticateInternalOrUser(req: Request, res: Response, next: NextFunction) {
  const internalToken = process.env.ASSESSMENT_INTERNAL_TOKEN;
  if (internalToken && req.header('x-assessment-internal-token') === internalToken) {
    req.user = { sub: 'assessment-grader', role: 'admin', institution_id: '', batch_id: [] };
    return next();
  }
  return authenticate(req, res, next);
}

router.post('/', authenticate, ctrl.createSubmission);
router.get('/dashboard', authenticate, requireRoles('teacher', 'admin', 'institution_admin'), ctrl.getTeacherDashboard);
router.get('/', authenticate, ctrl.listSubmissions);
router.get('/:id', authenticateInternalOrUser, ctrl.getSubmission);

export default router;
