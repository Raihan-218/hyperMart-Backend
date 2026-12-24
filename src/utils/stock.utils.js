// Says why a product cannot be sold in this color, size and quantity, or returns null when it can.
// A product without stock records counts as out of stock, because nobody knows its sizes or how many there are.
export const stockProblem = (product, { color, size }, quantity) => {
    if (!product.inventory?.some(({ stock }) => stock > 0)) return 'This product is out of stock.';
    if (!color || !size) return 'Choose a color and size. If this is already in your cart, remove it and add it again.';

    const variant = product.inventory.find((item) => item.color === color && item.size === size);
    if (!variant) return 'This color and size is not available.';
    if (variant.stock === 0) return 'This color and size is out of stock.';
    if (quantity > variant.stock) return `Only ${variant.stock} left in this color and size.`;
    return null;
};
