import { Router } from 'express';
import {
  userRegister,
  userLogin,
  userLogOut,
  userProfile,
  getMyOrders,
  getMyOrder,
  cancelMyOrder,
  updateProfile,
  deleteUser,
  userAddress,
  updateAddress,
  deleteAddress,
  getWishlist,
  toggleWishlistItem,
  removeWishlistItem,
  verifyEmail,
  resendVerificationEmail
} from '../controllers/user.controller.js';
import { changePassword, forgotPassword, resetPassword } from '../controllers/password.controller.js';
import { changePasswordLimit, emailLimits, loginLimits, registerLimit, resetPasswordLimit } from '../middleware/rateLimit.middleware.js';
import { verifyJWT } from '../middleware/auth.middleware.js';

const router = Router();

router.post('/register', registerLimit, userRegister);
router.post('/login', loginLimits, userLogin);
router.post('/resend-verification', emailLimits, resendVerificationEmail);
router.post('/forgot-password', emailLimits, forgotPassword);
router.post('/reset-password', resetPasswordLimit, resetPassword);
router.post('/change-password', verifyJWT, changePasswordLimit, changePassword);
router.get('/verify-email', verifyEmail);
router.post('/logout', verifyJWT, userLogOut);

router.get('/profile', verifyJWT, userProfile);
router.get('/me', verifyJWT, userProfile);
router.get('/orders', verifyJWT, getMyOrders);
router.get('/orders/:orderId', verifyJWT, getMyOrder);
router.post('/orders/:orderId/cancel', verifyJWT, cancelMyOrder);
router.put('/profile', verifyJWT, updateProfile);
router.delete('/account', verifyJWT, deleteUser);
router.get('/wishlist', verifyJWT, getWishlist);
router.post('/wishlist/:productId', verifyJWT, toggleWishlistItem);
router.delete('/wishlist/:productId', verifyJWT, removeWishlistItem);
router.get('/address', verifyJWT, userAddress);
router.post('/address', verifyJWT, updateAddress);
router.delete('/address', verifyJWT, deleteAddress);

export default router;