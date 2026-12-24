export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Repeated query parameters arrive as an array, so always reduce them to one piece of text.
export const queryText = (value, maxLength = 100) => (
    typeof value === 'string' ? value.trim().slice(0, maxLength) : ''
);

export const readPage = (query, { limit: defaultLimit, maxLimit }) => {
    const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
    const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit, 10) || defaultLimit));
    return { page, limit, skip: (page - 1) * limit };
};

export const pageInfo = ({ page, limit }, total) => ({ page, limit, total, pages: Math.ceil(total / limit) });
