export const authCookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: 'none'
};

export const issueSession = async (user, res) => {
    const accessToken = user.generateAccessToken();
    const refreshToken = user.generateRefreshToken();
    user.refreshToken = refreshToken;
    await user.save({ validateBeforeSave: false });

    res.cookie('accessToken', accessToken, authCookieOptions);
    res.cookie('refreshToken', refreshToken, authCookieOptions);
    return { accessToken, refreshToken };
};
