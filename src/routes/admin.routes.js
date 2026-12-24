import { Router } from 'express'
import { isAdmin } from '../middleware/admin.middleware.js'
import { verifyJWT } from '../middleware/auth.middleware.js'
import { cancelOrderAsAdmin, getAllOrders, getDeliveryPeople, getOrderDetails, getStats, getUsers, retryRefund, updateOrderStatus, updateUserRole } from '../controllers/admin.controller.js';
const router = Router();


router.get('/stats', verifyJWT, isAdmin, getStats)
router.get('/users', verifyJWT, isAdmin, getUsers)
router.patch('/users/:userId/role', verifyJWT, isAdmin, updateUserRole)
router.get('/delivery-people', verifyJWT, isAdmin, getDeliveryPeople)
router.get('/orders', verifyJWT , isAdmin , getAllOrders )
router.get('/orders/:orderId', verifyJWT, isAdmin, getOrderDetails)
router.post('/orders/:orderId/cancel', verifyJWT, isAdmin, cancelOrderAsAdmin)
router.post('/orders/:orderId/refund', verifyJWT, isAdmin, retryRefund)
router.put('/orders/:orderId/status', verifyJWT , isAdmin , updateOrderStatus )


export default router;
