import mongoose from "mongoose";
import { addressSchema } from "./users.models.js";
const Schema = mongoose.Schema;

// An online order the customer has not paid for yet. It holds no stock and is not shown to anyone.
export const AWAITING_PAYMENT = 'Awaiting Payment';

// This defines a single item within an order
const orderItemSchema = new Schema({
  product: {
    type: Schema.Types.ObjectId,
    ref: 'Product',
    required: true
  },
  name: { type: String, required: true }, // Denormalized for easy access
  price: { type: Number, required: true }, // Price at time of purchase
  quantity: { type: Number, required: true, min: 1 },
  color: { type: String },
  size: { type: String },
  gstRate: { type: Number }, // Percent
  taxAmount: { type: Number } // GST contained in price x quantity
}, { _id: false });

const orderSchema = new Schema({
  user: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  items: [orderItemSchema],
  totalAmount: {
    type: Number,
    required: true,
    min: 0
  },
  subtotal: { type: Number, min: 0, default: 0 },
  taxAmount: { type: Number, min: 0, default: 0 },
  // True when subtotal already contains taxAmount. Older orders had tax added on top.
  taxIncluded: { type: Boolean, default: false },
  shippingAmount: { type: Number, min: 0, default: 0 },
  discountAmount: { type: Number, min: 0, default: 0 },
  shippingAddress: {
    type: addressSchema,
    default: {}
  },
  contactPhone: { type: String, trim: true },
  // Orders placed before payments were added have no paymentMethod.
  paymentMethod: { type: String, enum: ['cod', 'razorpay'] },
  paymentStatus: {
    type: String,
    enum: ['pending', 'paid', 'refunded'],
    default: 'pending'
  },
  paidAt: { type: Date },
  razorpayOrderId: { type: String, index: true, sparse: true },
  paymentId: {
    type: String,
    required: true,
    default: 'pending'
  },
  refundStatus: {
    type: String,
    enum: ['not_required', 'pending', 'processed', 'failed'],
    default: 'not_required'
  },
  refundId: { type: String },
  status: {
    type: String,
    enum: [AWAITING_PAYMENT, 'Pending', 'Confirmed', 'Processing', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'],
    default: 'Pending'
  },
  cancelledAt: { type: Date },
  cancellationReason: { type: String, trim: true },
  deliveryPerson: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  trackingHistory: [{
    status: String,
    timestamp: { type: Date, default: Date.now }
  }]
}, { timestamps: true });

orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ createdAt: -1 });

export const Order = mongoose.model('Order', orderSchema);