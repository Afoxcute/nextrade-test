import { Router } from 'express';
import { triggerSweep, listSweeps } from '../controllers/admin.controller';

// NOTE: In a real deployment these would sit behind admin-only auth (role check
// or a separate internal network/API key). Left open here for MVP demo/testing
// convenience — see README trade-offs section.
const router = Router();

router.post('/sweep/run', triggerSweep);
router.get('/sweep', listSweeps);

export default router;
