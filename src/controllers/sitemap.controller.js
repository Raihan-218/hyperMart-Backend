import { Product } from '../db/products.model.js';
import { escapeHtml, frontendUrl } from '../utils/email.utils.js';

const PAGES = [
    '/', '/men', '/women', '/kids', '/new-arrivals', '/about', '/help', '/contact', '/faq',
    '/shipping', '/returns', '/refunds', '/privacy', '/terms'
];
const MAX_PRODUCTS = 45000; // One sitemap may list 50,000 addresses.

export const getSitemap = async (req, res) => {
    try {
        if (!process.env.FRONTEND_URL) return res.status(404).send('FRONTEND_URL is not set.');
        const products = await Product.find().select('updatedAt').sort({ updatedAt: -1 }).limit(MAX_PRODUCTS).lean();
        const entry = (path, updatedAt) => (
            `<url><loc>${escapeHtml(frontendUrl(path))}</loc>${updatedAt ? `<lastmod>${updatedAt.toISOString()}</lastmod>` : ''}</url>`
        );
        const entries = [...PAGES.map((path) => entry(path)), ...products.map(({ _id, updatedAt }) => entry(`/product/${_id}`, updatedAt))];
        return res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(
            `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`
        );
    } catch (error) {
        console.error('Building the sitemap failed:', error);
        return res.status(500).send('Internal Server Error');
    }
};
