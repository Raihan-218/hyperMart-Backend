import { hashToken, User } from '../db/users.models.js';
import { escapeHtml, frontendUrl, isEmailConfigured, sendMail } from '../utils/email.utils.js';
import { getPasswordProblem } from '../utils/password.utils.js';
import { issueSession } from '../utils/session.utils.js';

export const forgotPassword = async (req, res) => {
    try {
        const email = String(req.body?.email ?? '').trim().toLowerCase();
        if (!email) return res.status(400).json({ message: 'Email is required.' });
        if (!isEmailConfigured()) {
            return res.status(503).json({ message: 'Password reset emails are not available right now. Please contact support.' });
        }

        const user = await User.findOne({ email });
        if (user) {
            const token = user.setPasswordResetToken();
            await user.save({ validateBeforeSave: false });
            try {
                const link = frontendUrl(`/reset-password?token=${token}`);
                await sendMail({
                    to: user.email,
                    subject: 'Reset your HyperMart password',
                    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1f2937;">
        <h2>Hello ${escapeHtml(user.fullName)},</h2>
        <p>We received a request to reset your HyperMart password.</p>
        <p><a href="${link}" style="display: inline-block; padding: 12px 20px; background: #111827; color: #fff; text-decoration: none; border-radius: 8px;">Choose a new password</a></p>
        <p>If the button does not work, use this link:</p>
        <p>${link}</p>
        <p>The link works once and expires in 1 hour. If you did not ask for this, you can ignore this email.</p>
      </div>`
                });
            } catch (error) {
                console.error('Password reset email failed to send:', error.message);
            }
        }

        // The same answer either way, so this cannot be used to find out who has an account.
        return res.status(200).json({ message: 'If an account exists for that email, a password reset link is on its way.' });
    } catch (error) {
        console.error('Password reset request failed:', error);
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};

export const resetPassword = async (req, res) => {
    try {
        const { token, password } = req.body ?? {};
        const problem = getPasswordProblem(password);
        if (problem) return res.status(400).json({ message: problem });

        // Finding the token also removes it, so two requests cannot both use the same link.
        const user = typeof token === 'string' && token
            ? await User.findOneAndUpdate(
                { passwordResetToken: hashToken(token), passwordResetExpires: { $gt: new Date() } },
                { $unset: { passwordResetToken: 1, passwordResetExpires: 1 } },
                { returnDocument: 'after' }
            )
            : null;
        if (!user) {
            return res.status(400).json({ message: 'This reset link is invalid or has expired. Please request a new one.' });
        }

        user.setNewPassword(password);
        // Opening the emailed link proves that the address belongs to this customer.
        if (!user.isEmailVerified) user.clearEmailVerificationToken();
        await user.save({ validateBeforeSave: false });

        return res.status(200).json({ message: 'Your password has been changed. You can now log in.' });
    } catch (error) {
        console.error('Password reset failed:', error);
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};

export const changePassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body ?? {};
        const problem = getPasswordProblem(newPassword);
        if (problem) return res.status(400).json({ message: problem });

        const user = await User.findById(req.user._id);
        if (!user || typeof currentPassword !== 'string' || !(await user.isPasswordCorrect(currentPassword))) {
            return res.status(400).json({ message: 'Your current password is incorrect.' });
        }

        user.setNewPassword(newPassword);
        await user.save({ validateBeforeSave: false });
        issueSession(user, res); // Keeps this device signed in while others are signed out.

        return res.status(200).json({ message: 'Password changed. Other devices have been signed out.' });
    } catch (error) {
        console.error('Changing password failed:', error);
        return res.status(500).json({ message: 'Internal Server Error' });
    }
};
