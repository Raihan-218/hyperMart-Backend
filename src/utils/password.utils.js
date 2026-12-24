const MIN_LENGTH = 8;
const MAX_BYTES = 72; // bcrypt ignores anything longer

// Returns a message for the customer, or null when the password is acceptable.
export const getPasswordProblem = (password) => {
    if (typeof password !== 'string' || password.length < MIN_LENGTH) {
        return `Password must be at least ${MIN_LENGTH} characters.`;
    }
    if (Buffer.byteLength(password) > MAX_BYTES) return `Password must be ${MAX_BYTES} characters or fewer.`;
    return null;
};
