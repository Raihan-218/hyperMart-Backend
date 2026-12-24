# HyperMart Backend 

A scalable and secure backend for the **HyperMart E-Commerce Platform** built using **Node.js**, **Express.js**, **MongoDB**, and **JWT Authentication**.
This backend powers authentication, product management, cart operations, order processing, reviews, and admin functionalities for the HyperMart fashion store. 

---

# ✨ Features

## 🔐 Authentication & Authorization

* User Registration
* User Login & Logout
* JWT Access & Refresh Tokens
* Cookie-based authentication
* Protected routes
* Role-based access control

  * User
  * Admin
  * Employee

---

## 👕 Product Management

* Add Products
* Update Products
* Delete Products
* Get Single Product
* Get All Products
* Product category filtering
* Cloudinary image upload support
* Multiple image uploads using Multer

---

## 🛒 Cart System

* Add items to cart
* Remove cart items
* Fetch user cart
* Checkout flow
* Order generation from cart

---

## ⭐ Reviews System

* Add product reviews, only after a delivered order
* Delete reviews
* Product rating calculation
* Review fetching per product

---

## 📦 Orders Management

* Create orders
* Track order history
* Update order status
* Assign delivery personnel
* Admin order management

---

## ☁️ Cloudinary Integration

* Upload product images
* Delete images from Cloudinary
* Optimized image handling

---

# 🧱 Tech Stack

## Backend

* Node.js 20.19 or newer
* Express.js

## Database

* MongoDB
* Mongoose ODM

## Authentication

* JWT
* bcrypt
* Cookie Parser

## File Uploads

* Multer
* Cloudinary

## Development Tools

* Nodemon
* Prettier

---

# 📂 Project Structure

```bash id="uwtzkt"
src/
│
├── controllers/
│   ├── admin.controller.js
│   ├── cart.controller.js
│   ├── products.controller.js
│   ├── reviews.controller.js
│   └── user.controller.js
│
├── middleware/
│   ├── auth.middleware.js
│   ├── admin.middleware.js
│   └── multer.middleware.js
│
├── routes/
│   ├── user.routes.js
│   ├── products.route.js
│   ├── carts.routes.js
│   ├── review.routes.js
│   └── admin.routes.js
│
├── db/
│   ├── users.models.js
│   ├── products.model.js
│   ├── carts.model.js
│   ├── orders.model.js
│   └── reviews.model.js
│
├── config/
│   └── cloudinary.config.js
│
├── utils/
│   └── cloudinary.utils.js
│
├── app.js
└── main.js
```

---

# ⚙️ Installation

## 1️⃣ Clone Repository

```bash id="czmrvn"
git clone https://github.com/your-username/hypermart-backend.git
cd hypermart-backend
```

---

## 2️⃣ Install Dependencies

```bash id="ng8c2s"
npm install
```

---

# 🔑 Environment Variables

Create a `.env` file in the root directory.

```env id="yvztgf"
PORT=5000

DB_URI=your_mongodb_connection_string

CORS_ORIGIN=http://localhost:5173,http://localhost:5174

AccessTokenSecret=your_access_token_secret
AccessTokenExpiry=1d

RefreshTokenSecret=your_refresh_token_secret
# Customers stay signed in this long after their last visit
RefreshTokenExpiry=30d

CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret

RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
RAZORPAY_WEBHOOK_SECRET=a_long_random_text_you_choose

# The address of the shop, used for links in emails and in the sitemap
FRONTEND_URL=http://localhost:5173

EMAIL_HOST=your_smtp_host
EMAIL_PORT=587
EMAIL_USER=your_smtp_user
EMAIL_PASSWORD=your_smtp_password
EMAIL_FROM=HyperMart <shop@example.com>
# Who is told about new orders and cancellations by customers. Separate several with commas. Leave empty to tell every admin.
ORDER_ALERT_EMAIL=
EMAIL_VERIFICATION_ENABLED=false
```

---

# 🚀 Running the Server

## Development Mode

```bash id="lsc9f9"
npm run dev
```

## Production Mode

```bash id="fbe9ph"
npm start
```

Server runs on:

```bash id="bdn8tp"
http://localhost:5000
```

---

# 🧪 Tests

```bash
npm test
```

The tests use a temporary MongoDB, a local mail server and a stand-in for Razorpay, so they never touch real data. The first run downloads MongoDB. GitHub runs them on every pull request and every push to `main`.

---

# 🔌 API Base URL

```bash id="n5oxwp"
/api/v1
```

---

# 🧑‍💻 Authentication Routes

| Method | Endpoint          | Description          |
| ------ | ----------------- | -------------------- |
| POST   | `/users/register` | Register user        |
| POST   | `/users/login`    | Login user           |
| POST   | `/users/logout`   | Logout user          |
| POST   | `/users/forgot-password` | Email a password reset link |
| POST   | `/users/reset-password` | Set a new password with `{ token, password }` |
| POST   | `/users/change-password` | Change password with `{ currentPassword, newPassword }` |
| GET    | `/users/wishlist` | Get authenticated user's wishlist |
| POST   | `/users/wishlist/:productId` | Toggle a product in the wishlist |
| DELETE | `/users/wishlist/:productId` | Remove a product from the wishlist |
| GET    | `/users/me`       | Current user profile |
| GET    | `/users/orders`   | Authenticated user's order history |
| GET    | `/users/orders/:orderId` | One of the authenticated user's orders |
| PUT    | `/users/profile`  | Update profile       |
| DELETE | `/users/account`  | Delete account       |

New passwords need at least 8 characters. A reset link works once and expires after 1 hour. Changing or resetting a password signs out every other device. Reset emails need the `EMAIL_` variables and `FRONTEND_URL`.

**Rate limits:** requests over a limit get `429` with a `Retry-After` header. The limits are in `src/middleware/rateLimit.middleware.js`, and the counts are stored in MongoDB.

| Action | Limit |
| ------ | ----- |
| Login | 10 per 15 minutes for one email from one IP address, 100 per 15 minutes per IP address |
| Register | 30 per hour per IP address |
| Forgot password, resend verification | 5 per hour per email for each, 30 per hour per IP address in total |
| Reset password | 30 per hour per IP address |
| Change password | 10 per 15 minutes per user |

Visitor IP addresses are read from the proxy only on Vercel. On another host, set `trust proxy` in `src/app.js`, or all visitors will share one limit.

---

# 👕 Product Routes

| Method | Endpoint                      | Description         |
| ------ | ----------------------------- | ------------------- |
| GET    | `/products`                   | Get all products    |
| GET    | `/products/:id`               | Get single product  |
| POST   | `/products/addproducts`       | Add product (Admin) |
| PUT    | `/products/updateProduct/:id` | Update product      |
| PATCH  | `/products/:id/stock`         | Update variant stock (Admin) |
| DELETE | `/products/delete/:id`        | Delete product      |

`GET /products` takes `search`, `category`, `type`, `color`, `size`, `minPrice`, `maxPrice`, `inStock=true`, `sort` (`newest`, `price_asc`, `price_desc`, `rating`, `name`), `page` and `limit`. Search looks at the name, type, color and category, and every word must match. The response also lists the `types`, `colors` and `sizes` to filter by, unless `options=false`. Descriptions are only returned by `GET /products/:id`.

`GET /sitemap.xml` (without `/api/v1`) lists every product page for search engines. It uses `FRONTEND_URL`.

Product records provide `colors` (`[{ name, hex? }]`), `sizes` (string array), and `inventory` (`[{ color, size, stock }]`). Inventory is the source of stock availability for each color-size variant, and a product without it counts as out of stock. Product detail clients should use `GET /products/:id` for these options and submit the selected `color` and `size` with cart additions.

`PATCH /products/:id/stock` takes `{ "changes": [{ "color", "size", "from", "to" }] }`. It returns `409` with the latest product if any `from` value is out of date, so an admin edit cannot overwrite a new order. When `PUT /products/updateProduct/:id` includes `inventory`, send the original list as `expectedInventory` to get the same protection. Every product needs at least one color and one size.

---

# 🛒 Cart Routes

| Method | Endpoint                    | Description      |
| ------ | --------------------------- | ---------------- |
| GET    | `/carts`                    | Fetch cart       |
| POST   | `/carts/add`                | Add to cart      |
| DELETE | `/carts/remove/:product_id` | Remove cart item |
| POST   | `/carts/checkout`           | Place a cash on delivery order or start an online payment |

---

# 💳 Payment Routes

| Method | Endpoint                   | Description |
| ------ | -------------------------- | ----------- |
| POST   | `/payments/verify`         | Confirm a payment using Razorpay's signature |
| POST   | `/payments/:orderId/sync`  | Ask Razorpay whether an order was paid |
| POST   | `/payments/webhook`        | Receive events from Razorpay |

`POST /carts/checkout` takes `{ shippingAddress, phone, paymentMethod, expectedTotal }`, where `paymentMethod` is `cod` or `razorpay`. An online order stays `Awaiting Payment`, without taking stock or emptying the cart, until the payment is confirmed. If an item sells out first, the order is cancelled and refunded.

**Razorpay setup:** set the three `RAZORPAY_` variables. In the Razorpay dashboard, add a webhook to `https://<backend>/api/v1/payments/webhook` with the same secret and the events `payment.authorized`, `payment.captured`, `refund.processed` and `refund.failed`.

**Tax:** product prices include GST. The rate is 5% while an item's price before tax is at most ₹2,500, and 18% above that (`src/utils/pricing.utils.js`).

---

# ⭐ Review Routes

| Method | Endpoint                      | Description         |
| ------ | ----------------------------- | ------------------- |
| GET    | `/reviews/:id`                | Get product reviews |
| GET    | `/reviews/:id/can-review`     | Whether the signed-in customer may review this product |
| POST   | `/reviews/:id`                | Add review. Only for customers with a delivered order for this product |
| DELETE | `/reviews/comment/:commentId` | Delete review       |

`POST /reviews/:id` accepts `{ "rating": 1, "comment": "..." }` through `{ "rating": 5, "comment": "..." }`. `GET /reviews/:id` returns review ratings and their associated comments.

---

# 🛠️ Admin Routes

| Method | Endpoint             | Description         |
| ------ | -------------------- | ------------------- |
| GET    | `/admin/stats`       | Sales, best sellers and low stock for the last `days` (7, 30 or 90) |
| GET    | `/admin/users`       | List people. Filters: `search`, `role`, `page`, `limit` |
| PATCH  | `/admin/users/:userId/role` | Set `role` to `user`, `employee` or `admin`. Your own role cannot be changed |
| GET    | `/admin/orders`      | List orders. Filters: `search`, `status`, `refund=due`, `page`, `limit` |
| POST   | `/admin/orders/:orderId/cancel` | Cancel an order that has not shipped, with a `reason` the customer sees |
| PUT    | `/admin/orders/:orderId/status` | Update order status. The customer gets an email when it becomes `Shipped` or `Delivered` |
| POST   | `/admin/orders/:orderId/refund` | Retry or check a refund |

---

# 🔐 JWT Authentication

Authentication uses:

* Access tokens, which last for `AccessTokenExpiry`
* Refresh tokens, which last for `RefreshTokenExpiry`. `verifyJWT` uses them to renew an expired session, so each visit extends it
* HTTP-only cookies
* Middleware-based route protection

Protected routes use:

```js id="7cggyr"
verifyJWT
```

Admin routes use:

```js id="jlwmow"
isAdmin
```

---

# ☁️ Cloudinary Upload System

Images are:

1. Uploaded locally using Multer (up to 4 MB each, because Vercel refuses requests over about 4.5 MB in total)
2. Sent to Cloudinary
3. Stored using secure URLs
4. Deleted automatically from local storage

---

# 📦 Database Models

## User Model

Includes:

* Full Name
* Email
* Password hashing
* Roles
* Address
* Wishlist

## Product Model

Includes:

* Name
* Description
* Price
* Category
* Inventory
* Images
* Ratings

## Cart Model

Includes:

* User
* Product
* Quantity
* Price

## Order Model

Includes:

* Order items
* Tracking history
* Shipping address
* Delivery status

## Review Model

Includes:

* Rating
* Comments
* Product reference
* User reference

---

# 👑 Make User Admin

Run the admin promotion script:

```bash id="2i6mde"
node scripts/makeAdmin.js user@example.com
```

This promotes the user to admin role. 

---

# 🌐 Deployment

This backend can be deployed on:

* Vercel
* Render
* Railway

Current project includes:

* `vercel.json`
* Environment variable support
* Production-ready structure

---

# 🧹 Code Formatting

Format code using:

```bash id="8sgh0l"
npm run format
```

Uses:

* Prettier
* ESLint friendly structure

---

# 🔮 Future Improvements

* Razorpay/Stripe Integration
* Email Verification
* Forgot Password System
* Wishlist API
* Coupon System
* Inventory Analytics
* Search & Filtering
* Pagination
* Real-time Order Tracking
* Redis Caching

---

# 🤝 Contributing

```bash id="wxoohw"
Fork the repository
Create your feature branch
Commit your changes
Push to the branch
Create a Pull Request
```

---

# 👨‍💻 Author

Developed by Sheikh Raihan 
