import { Router } from 'express';

import { authController } from '../controllers/authController.js';
import { requireCitizen } from '../middleware/auth.js';

export const authRouter = Router();

// OTP login (citizens)
authRouter.post('/otp/request', authController.requestOtp);
authRouter.post('/otp/verify', authController.verifyOtp);

// Authenticated citizen
authRouter.get('/me', requireCitizen, authController.getMe);
authRouter.put('/profile', requireCitizen, authController.updateProfile);
authRouter.post('/household', requireCitizen, authController.registerHousehold);

// Session
authRouter.post('/refresh', authController.refreshToken);
authRouter.post('/logout', authController.logout);
