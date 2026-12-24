import { escapeRegex, queryText } from './query.utils.js';

const CATEGORY_WORDS = {
    men: 'men', mens: 'men', man: 'men',
    women: 'women', womens: 'women', woman: 'women', ladies: 'women',
    kids: 'kids', kid: 'kids', children: 'kids', childrens: 'kids'
};

const singular = (word) => {
    if (/(ss|x|ch|sh)es$/.test(word)) return word.slice(0, -2);
    return word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
};

// Lets "tshirt", "t-shirt" and "t shirt" all find "T-Shirt".
const loosePattern = (word) => [...word].map(escapeRegex).join("[\\s'’-]?");

const wordFilter = (word) => {
    const pattern = loosePattern(singular(word));
    const category = Object.hasOwn(CATEGORY_WORDS, word) ? CATEGORY_WORDS[word] : null;
    // Matched from the start of a word, or "men" would also find "Women's Dress".
    if (category) return { $or: [{ category }, { name: new RegExp(`(^|[^a-z])${pattern}`, 'i') }] };
    const matches = new RegExp(pattern, 'i');
    return { $or: [{ name: matches }, { type: matches }, { 'colors.name': matches }] };
};

// Every word must match something, so "red shirt" finds red shirts and not everything red.
const searchFilters = (search) => (
    queryText(search).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)
        .map((word) => wordFilter(word.replace(/['’-]/g, '') || word))
);

// Ignores capitals and stray spaces, because some products were saved as "party ".
const exactly = (text) => new RegExp(`^\\s*${escapeRegex(text)}\\s*$`, 'i');

const variantFilter = ({ color, size, inStock }) => {
    const variant = {
        ...(color && { color: exactly(color) }),
        ...(size && { size: exactly(size) }),
        ...(inStock && { stock: { $gt: 0 } })
    };
    if (Object.keys(variant).length === 0) return [];
    const inventory = { $elemMatch: variant };
    if (inStock) return [{ inventory }];
    return [{
        $or: [
            { inventory },
            // Products without stock records are out of stock, but can still be found.
            {
                'inventory.0': { $exists: false },
                ...(color && { 'colors.name': exactly(color) }),
                ...(size && { sizes: exactly(size) })
            }
        ]
    }];
};

const priceFilter = (query) => {
    const [min, max] = [query.minPrice, query.maxPrice].map((value) => (queryText(value) ? Number(value) : NaN));
    const price = { ...(Number.isFinite(min) && { $gte: min }), ...(Number.isFinite(max) && { $lte: max }) };
    return Object.keys(price).length ? [{ price }] : [];
};

// base is what the shopper is browsing. filters narrows it down with the options on the page.
export const buildProductQuery = (query) => {
    const category = queryText(query.category);
    const type = queryText(query.type);
    const base = [...(category ? [{ category }] : []), ...searchFilters(query.search)];
    const filters = [
        ...(type ? [{ type: exactly(type) }] : []),
        ...priceFilter(query),
        ...variantFilter({ color: queryText(query.color), size: queryText(query.size), inStock: query.inStock === 'true' })
    ];
    const all = (conditions) => (conditions.length ? { $and: conditions } : {});
    return { base: all(base), full: all([...base, ...filters]) };
};

const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL'];

export const sortSizes = (sizes) => {
    const rank = (size) => {
        const index = SIZE_ORDER.indexOf(size.toUpperCase());
        return index < 0 ? SIZE_ORDER.length : index;
    };
    return [...sizes].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true }));
};

export const uniqueNames = (names) => (
    [...new Map(names.map((name) => String(name ?? '').trim()).filter(Boolean).map((name) => [name.toLowerCase(), name])).values()].sort((a, b) => a.localeCompare(b))
);
