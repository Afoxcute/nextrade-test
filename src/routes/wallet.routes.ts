import { Router } from 'express';
import { getWallet, scanDeposits, getTransactions } from '../controllers/wallet.controller';
import { authMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.use(authMiddleware);
router.get('/', getWallet);
router.post('/scan', scanDeposits);
router.get('/transactions', getTransactions);

export default router;
