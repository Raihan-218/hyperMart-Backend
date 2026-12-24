import crypto from 'crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';

const Schema = mongoose.Schema;

// Fields that must never be sent to a client. Older accounts may still have a stored refreshToken.
export const PRIVATE_USER_FIELDS = ['password', 'refreshToken', 'emailVerificationToken', 'emailVerificationExpires', 'passwordResetToken', 'passwordResetExpires', 'tokenVersion'];
export const PUBLIC_USER_PROJECTION = PRIVATE_USER_FIELDS.map((field) => `-${field}`).join(' ');

// Only hashes are stored, so a leaked database cannot be used to open emailed links.
export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export const addressSchema = new Schema({
  street: {
    type: String,
    trim: true,
    default: ''
  },
  city: {
    type: String,
    trim: true,
    default: ''
  },
  state: {
    type: String,
    trim: true,
    default: ''
  },
  postalCode: {
    type: String,
    trim: true,
    default: ''
  },
  country: {
    type: String,
    trim: true,
    default: 'India'
  }
}, { _id: false });

const userSchema = new Schema({
  fullName: {
    type: String,
    required: [true, 'Full name is required'],
    trim: true
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    trim: true,
    match: [/^.+@.+\..+$/, 'Please enter a valid email address']
  },
  password: {
    type: String,
    required: [true, 'Password is required']
  },
  phoneNumber: {
    type: String,
    default: '',
    match: [/^(?:\+?[1-9]\d{1,14})?$/, 'Please enter a valid phone number']
  },
  role: {
    type: String,
    enum: ['user', 'admin', 'employee'],
    default: 'user'
  },
  address: {
    type: addressSchema,
    default: {}
  },
  wishlist: [{
    type: Schema.Types.ObjectId,
    ref: 'Product'
  }],
  isEmailVerified: {
    type: Boolean,
    default: false
  },
  emailVerificationToken: {
    type: String,
    default: ''
  },
  emailVerificationExpires: {
    type: Date,
    default: null
  },
  emailVerifiedAt: {
    type: Date,
    default: null
  },
  passwordResetToken: {
    type: String
  },
  passwordResetExpires: {
    type: Date
  },
  // Stored in every login token. Raising it signs the user out everywhere.
  tokenVersion: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

userSchema.pre('save', async function () {
  if (this.isModified('password')) this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.isPasswordCorrect = async function (password) {
  try {
    return await bcrypt.compare(password, this.password);
  } catch (error) {
    console.log('Error comparing the password:', error);
    return false;
  }
};

userSchema.methods.generateAccessToken = function () {
  const secret = process.env.AccessTokenSecret;
  const expiresIn = process.env.AccessTokenExpiry;
  if (!secret || !expiresIn) {
    throw new Error('Access token configuration is incomplete');
  }

  return jwt.sign({
    _id: this._id,
    tokenVersion: this.tokenVersion,
    fullName: this.fullName,
    email: this.email,
    phoneNumber: this.phoneNumber
  }, secret, {
    expiresIn
  });
};

userSchema.methods.generateRefreshToken = function () {
  const secret = process.env.RefreshTokenSecret;
  const expiresIn = process.env.RefreshTokenExpiry;
  if (!secret || !expiresIn) {
    throw new Error('Refresh token configuration is incomplete');
  }

  return jwt.sign({
    _id: this._id,
    tokenVersion: this.tokenVersion
  }, secret, {
    expiresIn
  });
};

userSchema.methods.setEmailVerificationToken = function () {
  const token = crypto.randomBytes(32).toString('hex');
  this.emailVerificationToken = hashToken(token);
  this.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return token;
};

userSchema.methods.clearEmailVerificationToken = function () {
  this.isEmailVerified = true;
  this.emailVerificationToken = '';
  this.emailVerificationExpires = null;
  this.emailVerifiedAt = new Date();
};

userSchema.methods.setPasswordResetToken = function () {
  const token = crypto.randomBytes(32).toString('hex');
  this.passwordResetToken = hashToken(token);
  this.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
  return token;
};

// The new password is hashed by the save hook. Any unused reset link stops working too.
userSchema.methods.setNewPassword = function (password) {
  this.password = password;
  this.tokenVersion += 1;
  this.passwordResetToken = undefined;
  this.passwordResetExpires = undefined;
};

export const User = mongoose.model('User', userSchema);