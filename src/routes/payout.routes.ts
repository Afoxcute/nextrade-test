import { Router } from 'express';
import { createPayout, getPayoutById, listMyPayouts } from '../controllers/payout.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { validateRequest } from '../middleware/validation.middleware';
import { createPayoutSchema } from '../schemas/payout.schemas';

const router = Router();

router.use(authMiddleware);
router.post('/', validateRequest(createPayoutSchema), createPayout);
router.get('/', listMyPayouts);
router.get('/:id', getPayoutById);

export default router;
