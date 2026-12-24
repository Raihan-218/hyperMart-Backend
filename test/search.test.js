import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { api, createProduct } from './helpers/shop.js';

const variants = (color, stocks) => ({
    colors: [{ name: color }],
    sizes: Object.keys(stocks),
    inventory: Object.entries(stocks).map(([size, stock]) => ({ color, size, stock }))
});

before(async () => {
    await createProduct({ name: "Men's Polo", category: 'men', type: 'T-Shirt', price: 500, ...variants('Red', { S: 0, M: 3 }) });
    await createProduct({ name: "Women's Gown", category: 'women', type: 'Dress', price: 900, ...variants('red', { M: 2, '10': 1 }) });
    await createProduct({ name: 'Rain Jacket', category: 'kids', type: 'Jacket ', price: 700, ...variants('Blue', { XL: 0 }) });
    await createProduct({ name: 'Old Frock', category: 'women', type: 'party ', price: 300, colors: [], sizes: [], inventory: [] });
});

const browse = async (query) => {
    const response = await api('GET', `/products?${new URLSearchParams(query)}`);
    assert.equal(response.status, 200);
    return response.body;
};
const names = async (query) => (await browse({ sort: 'name', ...query })).products.map(({ name }) => name);
const [POLO, GOWN, JACKET, FROCK] = ["Men's Polo", "Women's Gown", 'Rain Jacket', 'Old Frock'];

test('search covers type, color and category, in the ways people type them', async () => {
    const cases = {
        polo: [POLO],
        tshirt: [POLO],
        't shirts': [POLO],
        'T-Shirt': [POLO],
        men: [POLO],
        "men's red": [POLO],
        womens: [FROCK, GOWN],
        'red dresses': [GOWN],
        red: [POLO, GOWN],
        'red jacket': [],
        '   ': [POLO, FROCK, JACKET, GOWN]
    };
    for (const [search, expected] of Object.entries(cases)) assert.deepEqual(await names({ search }), expected, search);
});

test('filters combine on the same color and size', async () => {
    const cases = [
        [{ color: 'RED' }, [POLO, GOWN]],
        [{ color: 'Red', size: 'S' }, [POLO]],
        [{ color: 'Red', size: 'S', inStock: 'true' }, []],
        [{ inStock: 'true' }, [POLO, FROCK, GOWN]],
        [{ type: 'party' }, [FROCK]],
        [{ minPrice: '500', maxPrice: '700' }, [POLO, JACKET]],
        [{ minPrice: 'abc' }, [POLO, FROCK, JACKET, GOWN]]
    ];
    for (const [query, expected] of cases) assert.deepEqual(await names(query), expected, JSON.stringify(query));
});

test('filter options describe the products being browsed', async () => {
    const all = await browse({});
    assert.deepEqual([all.types, all.colors.length, all.sizes], [['Dress', 'Jacket', 'party', 'T-Shirt'], 2, ['S', 'M', 'XL', '10']]);
    assert.deepEqual((await browse({ category: 'women', color: 'none' })).types, ['Dress', 'party']);
    assert.equal((await browse({ options: 'false' })).types, undefined);
});

test('repeated query parameters do not cause an error', async () => {
    for (const query of ['search=a&search=b', 'category=men&category=kids', 'type=a&type=b', 'minPrice=1&minPrice=2', 'sort=constructor']) {
        assert.equal((await api('GET', `/products?${query}`)).status, 200, query);
    }
});

test('products with the same price are never repeated between pages', async () => {
    await Promise.all(Array.from({ length: 9 }, (_, index) => createProduct({ name: `Sock ${index}`, price: 50 })));
    const pages = await Promise.all([1, 2, 3].map((page) => names({ search: 'sock', sort: 'price_asc', limit: 3, page })));
    assert.equal(new Set(pages.flat()).size, 9);
});
