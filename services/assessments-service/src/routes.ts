import { Router } from 'express';
import * as ctrl from './controllers/assessmentsController';
import { authenticate, requireRoles } from '../../../libs/shared/requestAuth';

const router = Router();

router.get('/:id/questions/:questionId/execution-cases', ctrl.getExecutionCases);
router.get('/:id/questions/:questionId/grading-cases', ctrl.getGradingCases);
router.use(authenticate);
router.post('/questions', requireRoles('teacher', 'admin', 'institution_admin'), ctrl.createQuestion);
router.post('/', requireRoles('teacher', 'admin', 'institution_admin'), ctrl.createAssessment);
router.get('/', ctrl.listAssessments);
router.post('/:id/batches', requireRoles('teacher'), ctrl.assignAssessmentBatches);
router.get('/:id', ctrl.getAssessment);
router.delete('/:id', requireRoles('teacher', 'admin', 'institution_admin'), ctrl.deleteAssessment);
router.post('/:id/presign-resource', requireRoles('teacher', 'admin', 'institution_admin'), ctrl.presignResource);

export default router;
