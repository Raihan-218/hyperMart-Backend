import { User } from '../db/users.models.js';
import { issueSession } from '../utils/session.utils.js';
import jwt from 'jsonwebtoken';

const findUser = async (token, secret) => {
    let claims;
    try {
        claims = jwt.verify(token, secret);
    } catch {
        return null; // Missing, expired or not ours.
    }
    const user = await User.findById(claims._id).select('-password');
    // Changing a password raises tokenVersion, which ends every earlier session.
    return user && claims.tokenVersion === user.tokenVersion ? user : null;
};

export const verifyJWT = async (req, res, next) => {
    const accessToken = req.cookies?.accessToken || req.header('Authorization')?.replace('Bearer ', '');
    const refreshToken = req.cookies?.refreshToken;

    try {
        let user = await findUser(accessToken, process.env.AccessTokenSecret);
        if (!user) {
            // The short access token has run out. The refresh token starts a new session,
            // so customers who keep coming back stay signed in.
            user = await findUser(refreshToken, process.env.RefreshTokenSecret);
            if (user) issueSession(user, res);
        }
        if (!user) {
            return res.status(401).json({
                message: accessToken || refreshToken ? 'Your session has ended. Please log in again.' : 'Please log in to continue.'
            });
        }
        req.user = user;
    } catch (error) {
        console.error('Checking the session failed:', error);
        return res.status(500).json({ message: 'We could not check your login right now. Please try again.' });
    }
    return next();
};
