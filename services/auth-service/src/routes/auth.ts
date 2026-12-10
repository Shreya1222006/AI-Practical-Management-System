import { Router } from 'express';
import { completeProfile, register, login, me, requestPasswordReset, resetPassword } from '../controllers/authController';
import { authMiddleware } from '../utils/authMiddleware';
import { getAdminBatches, getMyBatches, getPendingUsers, getStudents, getTeachers, promoteStudentToTeacher, updateStudentBatch, updateTeacherBatches, bootstrapAdmin } from '../controllers/adminController';
import { requireRoles } from '../../../../libs/shared/requestAuth';

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.post('/password-reset/request', requestPasswordReset);
router.post('/password-reset/confirm', resetPassword);
router.get('/me', authMiddleware, me);
router.put('/profile', authMiddleware, completeProfile);
router.post('/bootstrap-admin', bootstrapAdmin);
router.get('/teacher/batches', authMiddleware, requireRoles('teacher'), getMyBatches);
router.get('/admin/batches', authMiddleware, requireRoles('admin', 'institution_admin'), getAdminBatches);
router.get('/admin/teachers', authMiddleware, requireRoles('admin', 'institution_admin'), getTeachers);
router.get('/admin/students', authMiddleware, requireRoles('admin', 'institution_admin'), getStudents);
router.get('/admin/pending-users', authMiddleware, requireRoles('admin'), getPendingUsers);
router.put('/admin/students/:id/batch', authMiddleware, requireRoles('admin', 'institution_admin'), updateStudentBatch);
router.put('/admin/users/:id/teacher', authMiddleware, requireRoles('admin', 'institution_admin'), promoteStudentToTeacher);
router.put('/admin/teachers/:id/batches', authMiddleware, requireRoles('admin', 'institution_admin'), updateTeacherBatches);

export default router;
