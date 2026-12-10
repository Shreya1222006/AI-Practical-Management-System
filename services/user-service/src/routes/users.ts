import { Router } from 'express';
import { getUser, listUsers, updateUser } from '../controllers/userController';
import { authenticate, requireRoles } from '../../../../libs/shared/requestAuth';

const router = Router();

router.use(authenticate, requireRoles('admin', 'institution_admin'));
router.get('/', listUsers);
router.get('/:id', getUser);
router.put('/:id', updateUser);

export default router;
