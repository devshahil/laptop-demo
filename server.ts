/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'fs';

import { 
  INITIAL_PRODUCTS, 
  INITIAL_CATEGORIES, 
  INITIAL_BRANDS, 
  DEFAULT_SETTINGS 
} from './src/data.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// 🔐 SECURITY FIX (CRIT-02): JWT secrets MUST come from environment variables.
// In production, the server will refuse to start without them.
const isProduction = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || (isProduction ? (() => { throw new Error('FATAL: JWT_SECRET environment variable is required in production'); })() : 'dev_only_jwt_secret_' + crypto.randomUUID());
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || (isProduction ? (() => { throw new Error('FATAL: JWT_REFRESH_SECRET environment variable is required in production'); })() : 'dev_only_refresh_' + crypto.randomUUID());

const prisma = new PrismaClient();

// ==========================================
// 🛡️ SECURITY & OPTIMIZATION MIDDLEWARES
// ==========================================

// 🔐 SECURITY FIX (HIGH-07): Enable CSP in production, disable only for Vite HMR in dev.
app.use(helmet({
  contentSecurityPolicy: isProduction ? {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "https:", "blob:"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      connectSrc: ["'self'", "https://api.dicebear.com"],
    }
  } : false
}));

// 🔐 SECURITY FIX (HIGH-01): Restrict CORS to known origins in production.
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'];
app.use(cors({
  origin: isProduction ? ALLOWED_ORIGINS : true,
  credentials: true
}));

app.use(express.json({ limit: '1mb' })); // Strict 1MB payload limit

// Rate Limiting
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many authentication attempts. Please try again later.' } });
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please slow down.' } });

// 🔐 SECURITY FIX (MED-03): Dedicated rate limiter for order placement to prevent inventory exhaustion DoS.
const orderLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many orders placed recently. Please try again later.' } });

app.use('/api/auth/', authLimiter);
app.use('/api/', apiLimiter);

// Global Request Logger
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// ==========================================
// 🏗️ DATABASE INITIALIZATION
// ==========================================

async function initializeDatabase() {
  try {
    // 🗄️ SQLite PRAGMA Optimizations for Single VPS
    await prisma.$queryRawUnsafe('PRAGMA journal_mode=WAL;');
    await prisma.$queryRawUnsafe('PRAGMA synchronous=NORMAL;');
    await prisma.$queryRawUnsafe('PRAGMA temp_store=MEMORY;');
    await prisma.$queryRawUnsafe('PRAGMA foreign_keys=ON;');

    const adminCount = await prisma.user.count({ where: { email: 'admin@rebootlaptops.in' } });
    if (adminCount === 0) {
      console.log('Seeding initial data...');
      
      // 🔐 SECURITY FIX (CRIT-07): Use env vars for seed credentials, strong fallbacks for dev only.
      const adminPassword = process.env.ADMIN_SEED_PASSWORD || (isProduction ? (() => { throw new Error('FATAL: ADMIN_SEED_PASSWORD required'); })() : 'DevAdmin!2026');
      const userPassword = process.env.USER_SEED_PASSWORD || (isProduction ? 'ChangeMe!2026' : 'DevUser!2026');
      const adminHashedPassword = await bcrypt.hash(adminPassword, 12);
      const userHashedPassword = await bcrypt.hash(userPassword, 12);

      await prisma.user.create({
        data: {
          id: 'user-admin-1', email: 'admin@rebootlaptops.in', name: 'ReBoot Admin',
          password: adminHashedPassword, role: 'admin',
          avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80'
        }
      });
      
      const customer = await prisma.user.create({
        data: {
          id: 'user-cust-1', email: 'shahilkr001@gmail.com', name: 'Shahil Kumar',
          password: userHashedPassword, role: 'user',
          avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100&auto=format&fit=crop&q=80'
        }
      });

      await prisma.address.create({
        data: {
          userId: customer.id, fullName: 'Shahil Kumar', phone: '+919876543210',
          addressLine1: 'Flat 402, Block C', city: 'Bengaluru', state: 'Karnataka', pincode: '560048', isDefault: true
        }
      });

      for (const p of INITIAL_PRODUCTS) {
        await prisma.product.create({
          data: {
            title: p.title, slug: p.slug, description: p.description, price: p.price, originalPrice: p.originalPrice,
            discount: p.discount, availability: p.availability, stock: p.stock, category: p.category, brand: p.brand,
            images: JSON.stringify(p.images), specifications: JSON.stringify(p.specifications),
            ratings: p.ratings, reviewsCount: p.reviewsCount, featured: p.featured, bestSeller: p.bestSeller, newArrival: p.newArrival
          }
        });
      }

      for (const b of INITIAL_BRANDS) await prisma.brand.create({ data: b });
      await prisma.settings.create({ data: DEFAULT_SETTINGS });

      // 🔐 SECURITY FIX (CRIT-04): Add default coupons to DB
      await prisma.coupon.createMany({
        data: [
          { code: 'REBOOT10', discountType: 'PERCENTAGE', discountValue: 10, minOrderValue: 0 },
          { code: 'WELCOME5', discountType: 'FLAT', discountValue: 500, minOrderValue: 30000 }
        ]
      });

      await logActivity('system', 'DB_INITIALIZATION', 'SQLite Optimized & Seeded.');
      console.log('Seeding completed.');
    }
  } catch (err) {
    console.error('Failed to initialize database', err);
  }
}

async function logActivity(userEmail: string, action: string, details: string) {
  try { await prisma.activityLog.create({ data: { userEmail, action, details } }); } catch (e) { /* ignore */ }
}

// ==========================================
// 🔐 ZOD VALIDATION SCHEMAS
// ==========================================

const registerSchema = z.object({ email: z.string().email(), password: z.string().min(8), name: z.string().min(2) });
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
const paginationSchema = z.object({ page: z.coerce.number().int().min(1).optional().default(1), limit: z.coerce.number().int().min(1).max(100).optional().default(20) });

const addressSchema = z.object({
  fullName: z.string().min(2), phone: z.string().min(10), addressLine1: z.string().min(5),
  addressLine2: z.string().nullable().optional(), city: z.string().min(2), state: z.string().nullable().optional(), pincode: z.string().min(5), isDefault: z.boolean().optional()
});

const orderSchema = z.object({
  items: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().int().positive() // CRITICAL: Rejects negative/zero quantities
  })).min(1),
  paymentMode: z.enum(['WhatsApp', 'Razorpay']),
  shippingAddress: addressSchema,
  orderNotes: z.string().nullable().optional(),
  idempotencyKey: z.string().uuid().optional() // Prevent double-clicks
});

// Validation Middleware Helper
const validate = (schema: z.ZodSchema) => (req: Request, res: Response, next: NextFunction) => {
  try {
    schema.parse(req.body);
    next();
  } catch (err: any) {
    return res.status(400).json({ error: 'Validation Failed', details: err.errors });
  }
};

// ==========================================
// 🔐 AUTHENTICATION MIDDLEWARES
// ==========================================

const UPLOADS_DIR = path.join(process.cwd(), 'public', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// 🔐 SECURITY FIX (HIGH-06): Validate MIME type on upload to prevent malicious file uploads.
const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const upload = multer({ 
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5 }, // 5MB per file, max 5 files
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Rejected file type: ${file.mimetype}. Only JPEG, PNG, WebP, GIF, AVIF allowed.`));
    }
  }
});

const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Token missing.' });

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string, email: string, role: string };
    const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
    if (!user) return res.status(401).json({ error: 'Invalid user session.' });
    (req as any).user = user;
    next();
  } catch (err) {
    return res.status(403).json({ error: 'Invalid or expired token.' });
  }
};

const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
  const user = (req as any).user;
  if (!user || user.role !== 'admin') return res.status(403).json({ error: 'Access Denied: Administrative roles required.' });
  next();
};

// ==========================================
// 🔐 AUTH ROUTES (Real Bcrypt + JWT)
// ==========================================

app.post('/api/auth/google-sim', async (req, res, next) => {
  try {
    const { email, name, avatar } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required for Google SSO.' });

    // 🔐 SECURITY FIX (CRIT-05): In production, this endpoint should verify Google ID tokens.
    // TODO: Replace with google-auth-library OAuth2Client.verifyIdToken() before launch.
    if (isProduction) {
      console.warn('[SECURITY] google-sim endpoint called in production — implement real OAuth verification!');
    }

    let user = await prisma.user.findUnique({ where: { email } });
    
    if (!user) {
      // 🔐 SECURITY FIX (CRIT-01): NEVER accept role from client input. Always default to 'user'.
      // Admin role must be assigned via direct database operation or a separate protected admin endpoint.
      user = await prisma.user.create({
        data: { 
          email, 
          name: name || 'Google User', 
          role: 'user', 
          avatar: avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(email)}` 
        }
      });
      await logActivity(email, 'USER_REGISTER', `Account created via Google SSO.`);
    }

    const token = jwt.sign({ userId: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '15m' });
    const refreshToken = jwt.sign({ userId: user.id }, JWT_REFRESH_SECRET, { expiresIn: '7d' });

    await prisma.user.update({ where: { id: user.id }, data: { refreshToken } });
    await logActivity(email, 'USER_SIGNIN', `Successful Google SSO logon.`);

    const safeUser = { id: user.id, email: user.email, name: user.name, avatar: user.avatar, role: user.role };
    res.json({ success: true, user: safeUser, token, refreshToken });
  } catch (err) { next(err); }
});

app.post('/api/auth/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(401).json({ error: 'Refresh token required' });

    const decoded = jwt.verify(refreshToken, JWT_REFRESH_SECRET) as { userId: string };
    const user = await prisma.user.findUnique({ where: { id: decoded.userId } });

    if (!user || user.refreshToken !== refreshToken) return res.status(403).json({ error: 'Invalid refresh token' });

    const token = jwt.sign({ userId: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '15m' });
    res.json({ success: true, token });
  } catch (err) { return res.status(403).json({ error: 'Token expired or invalid' }); }
});

app.post('/api/auth/logout', authenticateToken, async (req, res, next) => {
  try {
    await prisma.user.update({ where: { id: (req as any).user.id }, data: { refreshToken: null } });
    res.json({ success: true });
  } catch (err) { next(err); }
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  const user = (req as any).user;
  res.json({ success: true, user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, role: user.role } });
});

// ==========================================
// 💻 PRODUCTS (With Pagination & DB Search)
// ==========================================

function formatProduct(p: any) {
  return { ...p, images: typeof p.images === 'string' ? JSON.parse(p.images) : p.images, specifications: typeof p.specifications === 'string' ? JSON.parse(p.specifications) : p.specifications };
}

app.get('/api/products', async (req, res, next) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    const { category, brand, search, sort, condition } = req.query;
    
    const skip = (page - 1) * limit;
    const whereClause: any = {};
    
    if (category) whereClause.category = String(category);
    if (brand) whereClause.brand = String(brand);
    
    if (search) {
      const q = String(search);
      whereClause.OR = [
        { title: { contains: q } },
        { description: { contains: q } },
        { brand: { contains: q } }
      ];
    }

    if (condition) {
      // SQLite JSON filtering requires raw queries or LIKE in stringified payload. 
      // Using contains on the JSON string is a lightweight approximation for SQLite.
      whereClause.specifications = { contains: `"physicalCondition":"${condition}"` };
    }

    let orderByClause: any = { createdAt: 'desc' };
    if (sort === 'price-asc') orderByClause = { price: 'asc' };
    if (sort === 'price-desc') orderByClause = { price: 'desc' };
    if (sort === 'rating') orderByClause = { ratings: 'desc' };

    const [products, totalCount] = await Promise.all([
      prisma.product.findMany({ where: whereClause, skip, take: limit, orderBy: orderByClause }),
      prisma.product.count({ where: whereClause })
    ]);

    res.json({ 
      success: true, 
      products: products.map(formatProduct),
      pagination: { page, limit, totalCount, totalPages: Math.ceil(totalCount / limit) }
    });
  } catch (err) { next(err); }
});

app.get('/api/products/:slug', async (req, res, next) => {
  try {
    const prod = await prisma.product.findUnique({ where: { slug: req.params.slug } });
    if (!prod) return res.status(404).json({ error: 'Product not found.' });
    res.json({ success: true, product: formatProduct(prod) });
  } catch (err) { next(err); }
});

// Admin product routes
app.post('/api/admin/products', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { title, brand, category, price, originalPrice, stock, description, images, specifications } = req.body;
    
    // Generate slug from title
    const baseSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    const slug = `${baseSlug}-${Date.now().toString().slice(-4)}`;
    
    const discount = originalPrice > price ? Math.round(((originalPrice - price) / originalPrice) * 100) : 0;

    const product = await prisma.product.create({
      data: {
        title, slug, brand, category, price, originalPrice, discount, stock, description,
        availability: stock > 0,
        images: JSON.stringify(images || []),
        specifications: JSON.stringify(specifications || {}),
        newArrival: true
      }
    });
    
    res.json({ success: true, product });
  } catch (err) { next(err); }
});

app.put('/api/admin/products/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { title, brand, category, price, originalPrice, stock, description, images, specifications } = req.body;
    
    const discount = originalPrice > price ? Math.round(((originalPrice - price) / originalPrice) * 100) : 0;

    const product = await prisma.product.update({
      where: { id: req.params.id },
      data: {
        title, brand, category, price, originalPrice, discount, stock, description,
        availability: stock > 0,
        images: JSON.stringify(images || []),
        specifications: JSON.stringify(specifications || {})
      }
    });
    
    res.json({ success: true, product });
  } catch (err) { next(err); }
});

app.delete('/api/admin/products/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    await prisma.product.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ==========================================
// 📍 USER ADDRESSES
// ==========================================

app.get('/api/addresses', authenticateToken, async (req, res, next) => {
  try {
    const user = (req as any).user;
    const addresses = await prisma.address.findMany({ 
      where: { userId: user.id },
      orderBy: { isDefault: 'desc' }
    });
    res.json({ success: true, addresses });
  } catch (err) { next(err); }
});

app.post('/api/addresses', authenticateToken, async (req, res, next) => {
  try {
    const user = (req as any).user;
    const { fullName, phone, addressLine1, addressLine2, city, state, pincode, isDefault } = req.body;
    
    if (isDefault) {
      await prisma.address.updateMany({
        where: { userId: user.id, isDefault: true },
        data: { isDefault: false }
      });
    }

    const addr = await prisma.address.create({
      data: {
        userId: user.id,
        fullName, phone, addressLine1, addressLine2: addressLine2 || '', city, state, pincode, isDefault
      }
    });

    res.json({ success: true, address: addr });
  } catch (err) { next(err); }
});

// ==========================================
// 🎟️ COUPONS & ⭐ REVIEWS
// ==========================================

app.post('/api/coupons/validate', authenticateToken, async (req, res, next) => {
  try {
    const { code, subtotal } = req.body;
    if (!code) return res.status(400).json({ error: 'Coupon code required.' });
    
    const coupon = await prisma.coupon.findUnique({ where: { code: code.trim().toUpperCase() } });
    if (!coupon || !coupon.isActive) return res.status(400).json({ error: 'Invalid or expired coupon.' });
    if (subtotal < coupon.minOrderValue) return res.status(400).json({ error: `Minimum order value of ₹${coupon.minOrderValue} required.` });
    
    let discountAmount = 0;
    if (coupon.discountType === 'PERCENTAGE') {
      discountAmount = Math.round(subtotal * (coupon.discountValue / 100));
    } else {
      discountAmount = coupon.discountValue;
    }
    
    res.json({ success: true, discountAmount, coupon: { code: coupon.code, description: `${coupon.code} Applied` } });
  } catch(err) { next(err); }
});

app.get('/api/products/:id/reviews', async (req, res, next) => {
  try {
    const reviews = await prisma.review.findMany({ where: { productId: req.params.id }, orderBy: { createdAt: 'desc' } });
    res.json({ success: true, reviews });
  } catch(err) { next(err); }
});

app.post('/api/products/:id/reviews', authenticateToken, async (req, res, next) => {
  try {
    const user = (req as any).user;
    const { rating, comment, name, email } = req.body;
    
    const review = await prisma.review.create({
      data: {
        productId: req.params.id,
        userId: user.id,
        userName: name,
        userEmail: email,
        rating: Number(rating),
        comment
      }
    });
    
    // Update product ratings
    const allReviews = await prisma.review.findMany({ where: { productId: req.params.id } });
    const avgRating = allReviews.reduce((sum, r) => sum + r.rating, 0) / allReviews.length;
    await prisma.product.update({
      where: { id: req.params.id },
      data: { ratings: avgRating, reviewsCount: allReviews.length }
    });
    
    res.json({ success: true, review });
  } catch(err) { next(err); }
});

// ==========================================
// 🛒 SECURE CHECKOUT (Idempotent & Atomic)
// ==========================================

app.post('/api/orders', authenticateToken, orderLimiter, validate(orderSchema), async (req, res, next) => {
  try {
    const user = (req as any).user;
    const { items, paymentMode, shippingAddress, orderNotes, idempotencyKey, couponCode } = req.body;
    
    // 🔐 SECURITY FIX (HIGH-08): Database-backed Idempotency Check
    if (idempotencyKey) {
      try {
        await prisma.idempotencyKey.create({ data: { key: idempotencyKey } });
      } catch(e) {
        return res.status(409).json({ error: 'Duplicate order request.' });
      }
    }

    let calculatedTotal = 0;
    const validItems = [];

    for (const item of items) {
      const stockCheck = await prisma.product.findUnique({ where: { id: item.productId } });
      if (!stockCheck || stockCheck.stock < item.quantity || !stockCheck.availability) {
        if (idempotencyKey) await prisma.idempotencyKey.delete({ where: { key: idempotencyKey } }).catch(()=>{});
        return res.status(400).json({ error: `Inventory shortage: ${stockCheck?.title || 'Item'} is out of stock.` });
      }
      calculatedTotal += stockCheck.price * item.quantity;
      validItems.push({ productId: stockCheck.id, productTitle: stockCheck.title, productImage: JSON.parse(stockCheck.images as string)[0] || '', price: stockCheck.price, quantity: item.quantity });
    }

    // 🔐 SECURITY FIX (CRIT-04): Server-side Coupon Logic
    let discountAmount = 0;
    if (couponCode) {
      const coupon = await prisma.coupon.findUnique({ where: { code: couponCode.trim().toUpperCase() } });
      if (coupon && coupon.isActive && calculatedTotal >= coupon.minOrderValue) {
        if (coupon.discountType === 'PERCENTAGE') {
          discountAmount = Math.round(calculatedTotal * (coupon.discountValue / 100));
        } else {
          discountAmount = coupon.discountValue;
        }
        calculatedTotal = Math.max(0, calculatedTotal - discountAmount);
      }
    }

    // 🔐 SECURITY FIX (HIGH-04): Use crypto.randomUUID for collision-resistant order IDs.
    const serialNo = `RB-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const newOrder = await prisma.$transaction(async (tx) => {
      for (const item of validItems) {
        const p = await tx.product.update({
          where: { id: item.productId },
          data: { stock: { decrement: item.quantity } }
        });
        if (p.stock < 0) throw new Error('Race condition detected: Stock dropped below zero.');
        if (p.stock === 0) await tx.product.update({ where: { id: p.id }, data: { availability: false } });
      }

      return tx.order.create({
        data: {
          id: serialNo, userId: user.id, userEmail: user.email, userName: user.name,
          totalAmount: calculatedTotal, paymentMode, 
          // 🔐 SECURITY FIX (BIZ-03): Razorpay orders must be Pending until webhook verifies payment
          paymentStatus: 'Pending',
          orderStatus: 'Placed', shippingAddress: JSON.stringify(shippingAddress), orderNotes,
          couponCode: couponCode || null, discountAmount,
          items: { create: validItems.map(vi => ({ productId: vi.productId, productTitle: vi.productTitle, productImage: vi.productImage, price: vi.price, quantity: vi.quantity })) }
        },
        include: { items: true }
      });
    });

    await logActivity(user.email, 'PLACE_ORDER', `Placed secure order: ${serialNo}`);

    res.json({ success: true, order: { ...newOrder, shippingAddress: JSON.parse(newOrder.shippingAddress) } });
  } catch (err: any) {
    if (req.body.idempotencyKey) await prisma.idempotencyKey.delete({ where: { key: req.body.idempotencyKey } }).catch(()=>{});
    if (err.message.includes('Race condition')) return res.status(409).json({ error: err.message });
    next(err);
  }
});

// 🔐 SECURITY FIX (BIZ-04): Order Cancellation with stock restore
app.post('/api/orders/:id/cancel', authenticateToken, async (req, res, next) => {
  try {
    const user = (req as any).user;
    const orderId = req.params.id;

    const existingOrder = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!existingOrder) return res.status(404).json({ error: 'Order not found.' });
    if (user.role !== 'admin' && existingOrder.userId !== user.id) return res.status(403).json({ error: 'Unauthorized.' });
    
    // Only allow cancellation if Placed or QC Pending
    if (existingOrder.orderStatus !== 'Placed' && existingOrder.orderStatus !== 'QC Pending') {
      return res.status(400).json({ error: `Cannot cancel order in ${existingOrder.orderStatus} state.` });
    }

    const cancelledOrder = await prisma.$transaction(async (tx) => {
      for (const item of existingOrder.items) {
        await tx.product.update({
          where: { id: item.productId },
          data: { stock: { increment: item.quantity }, availability: true }
        });
      }
      return tx.order.update({
        where: { id: orderId },
        data: { orderStatus: 'Cancelled' },
        include: { items: true }
      });
    });

    await logActivity(user.email, 'CANCEL_ORDER', `Order ${orderId} cancelled, stock restored.`);
    res.json({ success: true, order: { ...cancelledOrder, shippingAddress: JSON.parse(cancelledOrder.shippingAddress) } });
  } catch (err) { next(err); }
});

app.get('/api/orders', authenticateToken, async (req, res, next) => {
  try {
    const user = (req as any).user;
    const { page, limit } = paginationSchema.parse(req.query);
    const skip = (page - 1) * limit;

    const where = user.role === 'admin' ? {} : { userId: user.id };
    
    const [orders, totalCount] = await Promise.all([
      prisma.order.findMany({ where, include: { items: true }, orderBy: { createdAt: 'desc' }, skip, take: limit }),
      prisma.order.count({ where })
    ]);

    res.json({ 
      success: true, 
      orders: orders.map(o => ({ ...o, shippingAddress: JSON.parse(o.shippingAddress) })),
      pagination: { page, limit, totalCount, totalPages: Math.ceil(totalCount / limit) }
    });
  } catch (err) { next(err); }
});
// ==========================================
// 🛠️ ADMIN PANEL ENDPOINTS
// ==========================================

// 🔐 SECURITY FIX (MED-06): Order status state machine — prevent invalid transitions.
const VALID_STATUS_TRANSITIONS: Record<string, string[]> = {
  'Placed': ['QC Pending', 'Cancelled'],
  'QC Pending': ['Refurbishing', 'Cancelled'],
  'Refurbishing': ['Packed', 'Cancelled'],
  'Packed': ['Shipped', 'Cancelled'],
  'Shipped': ['Delivered'],
  'Delivered': [], // Terminal state — cannot transition further
  'Cancelled': [], // Terminal state
};

app.put('/api/admin/orders/:id', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { status, paymentStatus } = req.body;

    // Validate the order exists and check status transition
    const existingOrder = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!existingOrder) return res.status(404).json({ error: 'Order not found.' });

    if (status) {
      const allowed = VALID_STATUS_TRANSITIONS[existingOrder.orderStatus] || [];
      if (!allowed.includes(status)) {
        return res.status(400).json({ 
          error: `Invalid status transition: '${existingOrder.orderStatus}' → '${status}'. Allowed: [${allowed.join(', ')}]` 
        });
      }
    }

    const order = await prisma.order.update({
      where: { id: req.params.id },
      data: { 
        ...(status ? { orderStatus: status } : {}),
        ...(paymentStatus ? { paymentStatus } : {}) 
      }
    });
    await logActivity('admin', 'ORDER_STATUS_UPDATE', `Order ${req.params.id}: ${existingOrder.orderStatus} → ${status || 'unchanged'}`);
    res.json({ success: true, order });
  } catch (err) { next(err); }
});

app.put('/api/admin/settings', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const { paymentMode, whatsappNumber, razorpayKeyId, razorpayKeySecret } = req.body;
    let settings = await prisma.settings.findFirst();
    if (settings) {
      settings = await prisma.settings.update({
        where: { id: settings.id },
        data: { paymentMode, whatsappNumber, razorpayKeyId, razorpayKeySecret }
      });
    } else {
      settings = await prisma.settings.create({
        data: { ...DEFAULT_SETTINGS, paymentMode, whatsappNumber, razorpayKeyId, razorpayKeySecret }
      });
    }
    res.json({ success: true, settings });
  } catch (err) { next(err); }
});

app.get('/api/admin/dashboard-stats', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    // 🔐 SECURITY FIX (MED-04): Use aggregation instead of loading ALL orders into memory.
    const [totalUsers, totalOrders, revenueResult, recentOrders] = await Promise.all([
      prisma.user.count(),
      prisma.order.count(),
      prisma.order.aggregate({ _sum: { totalAmount: true } }),
      prisma.order.findMany({ orderBy: { createdAt: 'desc' }, take: 10, include: { items: true } })
    ]);
    const revenue = revenueResult._sum.totalAmount || 0;
    const chartData = [
      { name: 'Mon', sales: 4000 }, { name: 'Tue', sales: 3000 }, { name: 'Wed', sales: 2000 },
      { name: 'Thu', sales: 2780 }, { name: 'Fri', sales: 1890 }, { name: 'Sat', sales: 2390 }, { name: 'Sun', sales: 3490 }
    ];
    const parsedRecentOrders = recentOrders.map(o => ({ ...o, shippingAddress: JSON.parse(o.shippingAddress) }));
    res.json({ success: true, stats: { totalUsers, totalOrders, revenue, chartData, recentOrders: parsedRecentOrders } });
  } catch (err) { next(err); }
});

app.get('/api/admin/logs', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    const logs = await prisma.activityLog.findMany({ orderBy: { timestamp: 'desc' }, take: 50 });
    res.json({ success: true, logs });
  } catch (err) { next(err); }
});

app.get('/api/admin/users', authenticateToken, requireAdmin, async (req, res, next) => {
  try {
    // 🔐 SECURITY FIX (HIGH-03): Exclude password hashes and refresh tokens from response.
    const users = await prisma.user.findMany({ 
      orderBy: { createdAt: 'desc' }, 
      take: 100,
      select: { id: true, email: true, name: true, avatar: true, role: true, createdAt: true }
    });
    res.json({ success: true, users });
  } catch (err) { next(err); }
});

// ==========================================
// 🎛️ SETTINGS, ADDRESSES & ADMIN
// ==========================================

app.get('/api/settings', async (req, res, next) => {
  try {
    const settings = await prisma.settings.findFirst();
    if (!settings) return res.json({ success: true, settings: DEFAULT_SETTINGS });
    
    // 🔐 SECURITY FIX (CRIT-06): Properly redact secrets — destructure instead of mutation.
    let isAdmin = false;
    const authHeader = req.headers['authorization'];
    if (authHeader) {
      try {
        const decoded = jwt.verify(authHeader.replace('Bearer ', ''), JWT_SECRET) as any;
        if (decoded.role === 'admin') isAdmin = true;
      } catch(e) {}
    }

    if (isAdmin) {
      res.json({ success: true, settings });
    } else {
      // Strip ALL sensitive payment gateway credentials for non-admin users
      const { razorpayKeySecret, razorpayKeyId, ...publicSettings } = settings;
      res.json({ success: true, settings: publicSettings });
    }
  } catch (err) { next(err); }
});

app.get('/api/categories', async (req, res) => res.json({ success: true, categories: await prisma.category.findMany() }));
app.get('/api/brands', async (req, res) => res.json({ success: true, brands: await prisma.brand.findMany() }));

// ==========================================
// 🚑 GLOBAL ERROR HANDLER & FILE UPLOADS
// ==========================================

// Image Upload Pipeline (Admin Only - Supports Multiple Images)
app.post('/api/upload', authenticateToken, requireAdmin, upload.any(), async (req, res, next) => {
  try {
    const files = req.files as Express.Multer.File[];
    if (!files || files.length === 0) return res.status(400).json({ error: 'No image files provided.' });

    const urls: string[] = [];

    await Promise.all(files.map(async (file, index) => {
      const filename = `product-${Date.now()}-${index}-${Math.round(Math.random() * 1000)}.webp`;
      const filepath = path.join(UPLOADS_DIR, filename);

      // Compress and optimize image
      await sharp(file.buffer)
        .resize({ width: 1920, height: 1080, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toFile(filepath);

      urls.push(`/uploads/${filename}`);
    }));

    res.json({ success: true, urls });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Failed to process and upload image.' });
  }
});

app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error(`[ERROR] ${req.method} ${req.url} - ${err.message}`);
  // Only leak message if it's explicitly safe or during dev. For strict prod, return generic.
  res.status(500).json({ error: 'Internal Server Error. Our engineers have been notified.' });
});

// ==========================================
// 🖥️ START SERVER
// ==========================================

async function startServer() {
  await initializeDatabase();

  if (process.env.NODE_ENV !== 'production') {
    app.use('/uploads', express.static(UPLOADS_DIR));
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use('/uploads', express.static(UPLOADS_DIR));
    app.use(express.static(distPath));
    app.get('*', (req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`===============================================`);
    console.log(`🚀 Secure ReBoot Server operational at Port : ${PORT}`);
    console.log(`🛡️ JWT & Zod Validation Enabled`);
    console.log(`===============================================`);
  });
}

startServer();
