import { Router } from 'express';
import { verifyJWT } from '../middleware/auth.middleware.js';
import { handleWebhook, syncOrderPayment, verifyPayment } from '../controllers/payment.controller.js';

const router = Router();

router.post('/webhook', handleWebhook);
router.post('/verify', verifyJWT, verifyPayment);
router.post('/:orderId/sync', verifyJWT, syncOrderPayment);

export default router;
