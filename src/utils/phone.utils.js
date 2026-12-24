// Accepts common ways of writing a number, e.g. "+91 98765 43210", "0091-98765-43210" or "098765 43210".
export const normalizePhoneNumber = (value) => String(value)
    .replace(/[\s().-]/g, '')
    .replace(/^00/, '+')
    .replace(/^0(?=\d{10}$)/, '');

// Long enough to be a real number that a courier can call.
export const isCallablePhoneNumber = (value) => /^\+?[1-9]\d{9,14}$/.test(value);
