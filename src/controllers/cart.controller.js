
import { Cart } from '../db/carts.model.js';
import { Product } from '../db/products.model.js';
import { findUnseenPayment, placeCodOrder, startOnlineOrder } from '../services/payment.service.js';
import { priceLines } from '../utils/pricing.utils.js';
import { isRazorpayConfigured } from '../utils/razorpay.utils.js';

export const addCart = async (req, res) => {
    try {
        const { product_id, qty, color, size } = req.body;
        const user_id = req.user._id;

        if (!product_id || !Number.isInteger(Number(qty)) || Number(qty) < 1)
            return res.status(400).json({ message: "Cart Error : missing field" })

        const product = await Product.findById(product_id);
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }

        const price = product.price;
        const inventory = Array.isArray(product.inventory) ? product.inventory : [];
        let variant;

        if (inventory.length) {
            if (!color || !size)
                return res.status(400).json({ message: "Color and size are required for this product" });

            variant = inventory.find((item) => item.color === color && item.size === size);
            if (!variant)
                return res.status(400).json({ message: "This color and size combination is unavailable" });
            if (Number(qty) > variant.stock)
                return res.status(409).json({ message: "Requested quantity exceeds available stock for this variant" });
        }

        const cartVariant = { color: color || null, size: size || null };
        const productExistInCart = await Cart.findOne({ product: product_id, user: user_id, ...cartVariant });

        if (variant && productExistInCart && productExistInCart.qty + Number(qty) > variant.stock)
            return res.status(409).json({ message: "Requested quantity exceeds available stock for this variant" });

        if (productExistInCart) {
            productExistInCart.qty += Number(qty);
            productExistInCart.price = price;
            await productExistInCart.save();
            return res.status(200).json({ message: "Cart updated", productExistInCart })
        }

        const newCartItem = await Cart.create({
            user: user_id,
            product: product_id,
            qty: Number(qty),
            price,
            ...cartVariant
        })

        return res.status(201).json({ message: "Product added to cart", newCartItem })

    } catch (error) {
        console.log("ERROR :", error);
        return res.status(500).json({ message: "Internal Server Error" })
    }
}

export const getCart = async (req, res) => {
    try {
        const user_id = req.user._id;

        if (!user_id)
            return res.status(400).json({ message: "user id is required" })

        const cartItems = await Cart.find({ user: user_id }).populate("product").lean();

        const { totals } = priceLines(cartItems.map((item) => ({ price: item.product?.price ?? item.price, quantity: item.qty })));

        return res.status(200).json({
            message: cartItems.length === 0 ? "cart is empty" : "cart Fetched successfully",
            cartItems,
            totals,
            paymentMethods: isRazorpayConfigured() ? ['razorpay', 'cod'] : ['cod']
        })

    } catch (error) {
        console.log("ERROR :", error);
        return res.status(500).json({ message: "Internal Server Error" })
    }
}

export const updateCartItemQuantity = async (req, res) => {
    try {
        const { qty } = req.body;
        const { cartItemId } = req.params;
        const user_id = req.user._id;

        if (!cartItemId || !Number.isInteger(Number(qty)) || Number(qty) < 1) {
            return res.status(400).json({ message: "A valid quantity is required" });
        }

        const cartItem = await Cart.findOne({ _id: cartItemId, user: user_id }).populate('product');

        if (!cartItem) {
            return res.status(404).json({ message: "Cart item not found" });
        }

        const product = cartItem.product;
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }

        const inventory = Array.isArray(product.inventory) ? product.inventory : [];

        if (inventory.length > 0) {
            if (!cartItem.color || !cartItem.size) {
                return res.status(400).json({ message: "Color and size are required for this product" });
            }

            const variant = inventory.find((item) => item.color === cartItem.color && item.size === cartItem.size);
            if (!variant) {
                return res.status(400).json({ message: "This color and size combination is unavailable" });
            }

            if (Number(qty) > Number(variant.stock)) {
                return res.status(409).json({ message: "Requested quantity exceeds available stock for this variant" });
            }
        }

        cartItem.qty = Number(qty);
        cartItem.price = product.price;
        await cartItem.save();

        return res.status(200).json({
            message: "Cart item updated successfully",
            cartItem
        });
    } catch (error) {
        console.log("ERROR :", error);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

export const deleteCartItem = async (req, res) => {
    try {
        const user_id = req.user._id;
        const { product_id: cartItemId } = req.params;
        if (!cartItemId || !user_id)
            return res.status(400).json({ message: "all fields are required" })

        let itemDeleted = await Cart.findOneAndDelete({ _id: cartItemId, user: user_id });
        if (!itemDeleted) {
            itemDeleted = await Cart.findOneAndDelete({ user: user_id, product: cartItemId });
        }

        if (!itemDeleted)
            return res.status(404).json({ message: "Item not found" })

        return res.status(200).json({ message: "Item removed successfully" })

    } catch (error) {
        console.log("ERROR :", error);
        return res.status(500).json({ message: "Internal Server Error" })
    }
}

export const cartCheckout = async (req, res) => {
    try {
        const userId = req.user._id;
        const { paymentMethod = 'cod', ...details } = req.body || {};
        if (!['cod', 'razorpay'].includes(paymentMethod)) {
            return res.status(400).json({ message: "Choose a valid payment method." });
        }

        const alreadyPaid = await findUnseenPayment(userId);
        if (alreadyPaid) {
            return res.status(200).json({ message: "Your earlier payment went through.", orderDetails: alreadyPaid, alreadyPaid: true });
        }

        if (paymentMethod === 'razorpay') {
            const { order, payment } = await startOnlineOrder(userId, details);
            return res.status(201).json({ message: "Complete the payment to place your order.", orderDetails: order, payment });
        }

        const orderDetails = await placeCodOrder(userId, details);
        return res.status(200).json({ success: true, message: "Order created successfully", orderDetails });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        console.error("Checkout failed:", error);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};
