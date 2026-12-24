import mongoose from "mongoose";
const Schema = mongoose.Schema;

// A sub-schema for inventory management
const inventorySchema = new Schema({
  color: { type: String, required: true },
  size: { type: String, required: true },
  stock: { type: Number, required: true, min: 0, default: 0 }
}, { _id: false });

const colorSchema = new Schema({
  name: { type: String, required: true, trim: true },
  hex: { type: String, trim: true, match: /^#(?:[0-9a-fA-F]{3}){1,2}$/ }
}, { _id: false });

const productSchema = new Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    required: true
  },
  price: {
    type: Number,
    required: true,
    min: 0
  },
  category: {
    type: String,
    required: true,
    enum: ['men', 'women', 'kids']
  },
  type: {
    type: String, // e.g., 'Jacket', 'T-Shirt', 'Pants'
    required: true
  },
  images: [
    {
      url: { type: String, required: true },
      public_id: { type: String }
    }
  ],
  colors: {
    type: [colorSchema],
    default: []
  },
  sizes: {
    type: [{ type: String, trim: true }],
    default: []
  },
  averageRating: {
    type: Number,
    default: 0
  },
  numReviews: {
    type: Number,
    default: 0
  },
  // Use the inventory sub-schema
  inventory: [inventorySchema]
}, { timestamps: true },



);



productSchema.index({ category: 1, createdAt: -1 });
productSchema.index({ category: 1, price: 1 });
productSchema.index({ createdAt: -1 });

export const Product = mongoose.model('Product', productSchema);