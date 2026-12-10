import { Router } from 'express';
import { createPractical, listPracticals, getPractical, updatePractical, presignAttachment, deletePractical, assignPracticalBatches } from '../controllers/practicalsController';
import { authenticate, requireRoles } from '../../../../libs/shared/requestAuth';

const router = Router();

router.post('/', authenticate, requireRoles('teacher', 'admin', 'institution_admin'), createPractical);
router.get('/', authenticate, listPracticals);
router.post('/:id/batches', authenticate, requireRoles('teacher'), assignPracticalBatches);
router.get('/:id', authenticate, getPractical);
router.put('/:id', authenticate, requireRoles('teacher', 'admin', 'institution_admin'), updatePractical);
router.delete('/:id', authenticate, requireRoles('teacher', 'admin', 'institution_admin'), deletePractical);
router.post('/:id/presign-attachment', authenticate, requireRoles('teacher', 'admin', 'institution_admin'), presignAttachment);

export default router;
