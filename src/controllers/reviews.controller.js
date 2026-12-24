import mongoose from "mongoose";
import { Review } from "../db/reviews.model.js";
import { Product } from "../db/products.model.js";
import { Order } from "../db/orders.model.js";

// Only a delivered order counts, so nobody can review something they cancelled or never received.
const hasReceived = async (userId, productId) => (
    Boolean(await Order.exists({ user: userId, status: "Delivered", "items.product": productId }))
);


const updateProductRating = async (productId) => {
    const reviews = await Review.find({ product: productId }).select("rating").lean();
    const averageRating = reviews.length
        ? reviews.reduce((total, review) => total + Number(review.rating || 0), 0) / reviews.length
        : 0;
    const summary = { averageRating, numReviews: reviews.length };

    await Product.findByIdAndUpdate(productId, summary);
    return summary;
};

export const deleteReview = async (req, res) => {
    try {
        const userId = req.user?._id
        const { commentId } = req.params

        if (!userId)
            return res.status(400).json({ message: "unauthorised request" })

        const review  = await Review.findOneAndUpdate(
            {
                "comments._id": commentId,
                user: userId
            },
            {
                $pull: { comments: { _id: commentId } }
            },
            { returnDocument: 'after' }
        );

        if (!review)
            return res.status(404).json({ message: "review not found" })
        
        // Once its last comment is gone the review is deleted, so its rating stops counting.
        if (review.comments.length === 0) {
            await Review.deleteOne({ _id: review._id, comments: { $size: 0 } });
        }
        const productRating = await updateProductRating(review.product);

        return res.status(200).json({ message: "Review Deleted successfully", review, ...productRating })

    } catch (error) {
        console.log(error);

        return res.status(500).json({ message: "Internal Server Error" })
    }
}

export const addReviews = async (req, res) => {
    try {
        const { id } = req.params;
        const { rating, text, comment } = req.body;
        const userId = req.user?._id;
        const reviewText = typeof text === "string" ? text : typeof comment === "string" ? comment : "";

        if (!id) {
            return res.status(400).json({ message: "Product Id is required" });
        }

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ message: "Invalid product ID" });
        }

        const numericRating = Number(rating);
        if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
            return res.status(400).json({ message: "Rating must be an integer from 1 to 5" });
        }

        const product = await Product.findById(id).select("_id");
        if (!product) {
            return res.status(404).json({ message: "Product not found" });
        }
        if (!(await hasReceived(userId, id))) {
            return res.status(403).json({ message: "You can review this product after an order with it has been delivered to you." });
        }

        const existing = await Review.findOne({
            product: id,
            user: userId
        });

        let newReview;
        const payload = reviewText.trim() ? { text: reviewText.trim() } : null;

        if (!existing) {
            newReview = await Review.create({
                product: id,
                user: userId,
                rating: numericRating,
                comments: payload ? [payload] : []
            });
        } else {
            existing.rating = numericRating;
            if (payload) {
                existing.comments.push(payload);
            }
            newReview = await existing.save();
        }

        await updateProductRating(id);

        return res.status(201).json({
            message: "Review added successfully",
            review: newReview
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};


export const getCanReview = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: "Invalid product ID" });
        return res.status(200).json({ canReview: await hasReceived(req.user._id, id) });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ message: "Internal Server Error" });
    }
};

export const getReviews = async (req, res) => {
    try {
        const { id } = req.params;

        if (!id)
            return res.status(400).json({ message: "Product Id is required" })

        if (!mongoose.isValidObjectId(id))
            return res.status(400).json({ message: "Invalid product ID" })

        const reviews = (await Review.find({ product: id }).populate("user", "fullName").sort({ createdAt: -1 }));

        return res.status(200).json({ reviews })

    } catch (error) {
        console.error(error)
        return res.status(500).json({ message: "Internal Server ERROR" })

    }
}