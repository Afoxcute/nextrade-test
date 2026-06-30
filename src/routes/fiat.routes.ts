import { Router } from 'express';
import { onramp, offramp, getFiatTransaction, listMyFiatTransactions } from '../controllers/fiat.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { validateRequest } from '../middleware/validation.middleware';
import { onrampSchema, offrampSchema } from '../schemas/fiat.schemas';

const router = Router();

router.use(authMiddleware);
router.post('/onramp', validateRequest(onrampSchema), onramp);
router.post('/offramp', validateRequest(offrampSchema), offramp);
router.get('/', listMyFiatTransactions);
router.get('/:id', getFiatTransaction);

export default router;
