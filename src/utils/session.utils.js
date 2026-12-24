import jwt from 'jsonwebtoken';

export const authCookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: 'none'
};

// A cookie lasts as long as its token, so closing the browser does not sign anyone out.
const setTokenCookie = (res, name, token) => {
    res.cookie(name, token, { ...authCookieOptions, maxAge: jwt.decode(token).exp * 1000 - Date.now() });
};

export const issueSession = (user, res) => {
    const accessToken = user.generateAccessToken();
    setTokenCookie(res, 'accessToken', accessToken);
    setTokenCookie(res, 'refreshToken', user.generateRefreshToken());
    return accessToken;
};
