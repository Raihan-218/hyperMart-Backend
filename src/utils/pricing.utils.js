// Product prices include GST. Ready-made garments are taxed at 5% while their value before
// tax is at most Rs 2,500 per piece, and at 18% above that (rates from 22 September 2025).
const LOWER_GST_RATE = 5;
const HIGHER_GST_RATE = 18;
const LOWER_RATE_LIMIT_IN_PAISE = 2500 * 100;

export const toPaise = (amount) => Math.round((Number(amount) + Number.EPSILON) * 100);

export const getGstRate = (priceInPaise) => (
    priceInPaise * 100 <= LOWER_RATE_LIMIT_IN_PAISE * (100 + LOWER_GST_RATE) ? LOWER_GST_RATE : HIGHER_GST_RATE
);

// Works in paise so that sums never pick up rounding errors. lines: [{ price, quantity }]
export const priceLines = (lines) => {
    let subtotal = 0;
    let tax = 0;
    const lineTaxes = lines.map(({ price, quantity }) => {
        const unitPrice = toPaise(price);
        const lineTotal = unitPrice * Number(quantity);
        const gstRate = getGstRate(unitPrice);
        const lineTax = Math.round((lineTotal * gstRate) / (100 + gstRate));
        subtotal += lineTotal;
        tax += lineTax;
        return { gstRate, taxAmount: lineTax / 100 };
    });
    const shipping = 0;
    const discount = 0;

    return {
        lineTaxes,
        totals: {
            subtotal: subtotal / 100,
            taxAmount: tax / 100,
            taxIncluded: true,
            shippingAmount: shipping / 100,
            discountAmount: discount / 100,
            totalAmount: (subtotal + shipping - discount) / 100
        }
    };
};
