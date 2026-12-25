import type {
  SellerInfoResponse,
  SellerOverviewResponse,
  SellerProductListResponse,
  SellerProductResponse,
  ShopStatsResponse,
} from '@shopsphere/shared';
import { summariesFor } from '../services/listingModeration/listing-moderation.service.ts';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { uploadConfig } from '../config/uploadConfig.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Product, { LIVE } from '../models/Product.js';
import User from '../models/User.js';
import { tellAdminsSellerApplied } from '../services/accountNotifications.ts';
import { audit } from '../services/auditLog.ts';
import { cleanupUploadedImages, ImageError, uploadImage, validateImageFiles, type StoredImage } from '../services/imageStorage.ts';
import { ABOVE_LIMIT, needsRestocking } from '../services/inventoryAlerts.ts';
import { latestSellerOrders, OPEN_STATUSES, sellerOrderStats } from '../services/sellerOrders.ts';
import { IS_LOW } from '../services/stockAlerts.ts';
import { nameTaken, slugTaken } from '../services/stores.ts';
import { sellerStats } from '../services/storeStats.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { productJson } from '../utils/modelJson.ts';
import { sellerResponse, shopNameTaken } from './authController.ts';
import { skipFor } from '../validators/commonValidator.ts';
import {
  listSellerProductsRequest,
  sellerProductRequest,
  shopPhotoRequest,
  updateShopRequest,
} from '../validators/sellerValidator.ts';

// Seller Center: a seller's own shop and products. Their orders: sellerOrderController.ts.
// The seller always comes from the verified JWT; nothing here can reach another seller's data.

type AuthUser = { id: string; role: string };
const sellerId = (req: Request) => new mongoose.Types.ObjectId((req as Request & { user: AuthUser }).user.id);

const sellerNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Seller account not found');

interface SellerDoc {
  _id: mongoose.Types.ObjectId;
  name: string;
  seller?: Parameters<typeof sellerResponse>[0];
}

const loadSeller = async (req: Request) =>
  (await User.findById(sellerId(req)).select('name seller').lean()) as SellerDoc | null;

// GET /api/v1/seller/overview
export const getOverview = async (req: Request, res: Reply<SellerOverviewResponse>) => {
  const me = sellerId(req);
  const user = await loadSeller(req);
  if (!user) return sellerNotFound(res);

  const [productStats, orderStats, recent, lowStock] = await Promise.all([
    Product.aggregate([
      { $match: { seller: me } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          live: {
            $sum: { $cond: [{ $and: [{ $ne: ['$isActive', false] }, { $not: [{ $in: ['$status', ['draft', 'archived']] }] }] }, 1, 0] },
          },
          outOfStock: { $sum: { $cond: [{ $lte: ['$stock', 0] }, 1, 0] } },
          lowStock: { $sum: { $cond: [IS_LOW, 1, 0] } },
        },
      },
    ]),
    sellerOrderStats(me),
    latestSellerOrders(me, 5),
    Product.find(needsRestocking(me))
      .sort({ stock: 1 })
      .limit(5)
      .select('title image stock price')
      .lean(),
  ]);

  const p = productStats[0] ?? { total: 0, live: 0, outOfStock: 0, lowStock: 0 };

  res.json({
    success: true,
    // null until the shop is set up.
    seller: user.seller ? sellerResponse(user.seller) : null,
    stats: {
      products: p.total,
      liveProducts: p.live,
      outOfStock: p.outOfStock,
      lowStock: p.lowStock,
      orders: orderStats.totalOrders,
      pendingOrders: OPEN_STATUSES.reduce((sum, status) => sum + (orderStats.byStatus[status] ?? 0), 0),
      unitsSold: orderStats.itemsSold,
      revenue: orderStats.paymentsReceived,
    },
    recentOrders: recent,
    lowStock: lowStock.map((x) => ({ id: String(x._id), title: x.title, image: x.image ?? '', stock: x.stock, price: x.price })),
  });
};

// GET /api/v1/seller/products?search=&stock=all|in_stock|low_stock|out_of_stock|hidden&page=&limit=
export const getMyProducts = async (req: Request, res: Reply<SellerProductListResponse>) => {
  const { stock, search, page, limit } = validated(req, listSellerProductsRequest).query;

  const me = sellerId(req);
  const filter: Record<string, unknown> = { seller: me };
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ title: re }, { brand: re }];
  }
  // Low: at or below the product's own limit.
  if (stock === 'in_stock') Object.assign(filter, ABOVE_LIMIT);
  if (stock === 'low_stock') filter.$expr = IS_LOW;
  if (stock === 'out_of_stock') filter.stock = { $lte: 0 };
  // Everything customers can't open: drafts, archived ones and those moderation holds back too.
  if (stock === 'hidden') filter.$nor = [LIVE];

  const [products, total] = await Promise.all([
    Product.find(filter).sort({ createdAt: -1 }).skip(skipFor({ page, limit })).limit(limit),
    Product.countDocuments(filter),
  ]);
  // Listing moderation: where each one stands (docs/LISTING_MODERATION.md).
  const moderation = await summariesFor(products as unknown as Parameters<typeof summariesFor>[0]);
  res.json({
    success: true,
    products: products.map((p) => ({ ...productJson(p), ...(moderation.has(String(p._id)) && { moderation: moderation.get(String(p._id)) }) })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  });
};

// GET /api/v1/seller/products/:id   (to fill the edit form; own products only)
export const getMyProduct = async (req: Request, res: Reply<SellerProductResponse>) => {
  const { id } = validated(req, sellerProductRequest).params;
  const product = await Product.findOne({ _id: id, seller: sellerId(req) });
  if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');
  const moderation = (await summariesFor([product as unknown as Parameters<typeof summariesFor>[0][number]])).get(String(product._id));
  res.json({ success: true, product: { ...productJson(product), ...(moderation && { moderation }) } });
};

// ---------- Shop settings ----------

/** Links to older addresses keep working, up to this many moves back. */
const MAX_PREVIOUS_SLUGS = 10;

const storeUrlTaken = (res: Response) =>
  fail(res, 409, 'STORE_URL_TAKEN', 'This store address is already taken. Please choose another.', {
    errors: { slug: 'This store address is already taken' },
  });

/** Another seller took the name or the address since it was checked. Any other error is thrown again. */
const shopTakenMeanwhile = (res: Response, err: unknown) => {
  const e = err as { code?: number; keyPattern?: Record<string, unknown> };
  if (e.code !== 11000) throw err;
  return e.keyPattern?.['seller.slug'] ? storeUrlTaken(res) : shopNameTaken(res);
};

interface ShopDoc {
  seller: { status: string; slug: string; previousSlugs?: string[]; logo?: StoredImage; banner?: StoredImage };
}

const loadShop = async (me: mongoose.Types.ObjectId) =>
  (await User.findOne({ _id: me, role: 'seller', seller: { $exists: true } }).select('seller').lean()) as ShopDoc | null;

/**
 * The first time a seller saves the shop's details: that is their application, and an admin reviews it.
 * null: the account has a shop already (saved in another tab a moment ago), or is gone.
 */
const openShop = async (req: Request, { fields, slug, nameKey }: ReturnType<typeof validated<typeof updateShopRequest>>['body']) => {
  const me = sellerId(req);
  const user = (await User.findOneAndUpdate(
    { _id: me, role: 'seller', seller: { $exists: false } },
    { $set: { seller: { ...fields, slug: slug ?? nameKey, nameKey, status: 'pending', appliedAt: new Date() } } },
    { returnDocument: 'after', runValidators: true },
  )
    .select('seller')
    .lean()) as SellerDoc | null;
  if (!user?.seller) return null;
  const { shopName } = user.seller;
  audit(req, { action: 'seller.applied', category: 'business', description: 'Applied to sell on ShopSphere', resourceType: 'seller', resourceId: me, metadata: { shopName } });
  void tellAdminsSellerApplied(me, shopName);
  return user.seller;
};

// PUT /api/v1/seller/shop   body: { shopName, businessType, description, slug?, category?, location?, contactEmail?, contactPhone? }
// Opens the shop when the seller has none yet.
export const updateShop = async (req: Request, res: Reply<SellerInfoResponse>): Promise<unknown> => {
  const { body } = validated(req, updateShopRequest);
  const { fields, slug, nameKey } = body;

  const me = sellerId(req);
  const current = await loadShop(me);
  if (!current) {
    if (await nameTaken(nameKey, me)) return shopNameTaken(res);
    if (await slugTaken(slug ?? nameKey, me)) return slug ? storeUrlTaken(res) : shopNameTaken(res);
    try {
      const opened = await openShop(req, body);
      // Sent twice at the same moment: the other one opened it, so this is a normal change.
      if (!opened) return (await loadShop(me)) ? updateShop(req, res) : sellerNotFound(res);
      return void res.json({ success: true, message: 'Shop details saved and sent for review', seller: sellerResponse(opened) });
    } catch (err) {
      return shopTakenMeanwhile(res, err);
    }
  }
  const { status, slug: oldSlug, previousSlugs = [] } = current.seller;

  if (await nameTaken(nameKey, me)) return shopNameTaken(res);
  const moves = slug !== undefined && slug !== oldSlug;
  if (moves && (await slugTaken(slug, me))) return storeUrlTaken(res);

  // A rejected seller who fixes their details applies again: back to the admin's review list.
  const reapply = status === 'rejected';

  try {
    const user = (await User.findOneAndUpdate(
      { _id: me, role: 'seller' },
      {
        $set: {
          ...Object.fromEntries(Object.entries(fields).map(([name, value]) => [`seller.${name}`, value])),
          'seller.nameKey': nameKey,
          ...(moves && {
            'seller.slug': slug,
            'seller.previousSlugs': [...previousSlugs.filter((s) => s !== slug && s !== oldSlug), oldSlug].slice(-MAX_PREVIOUS_SLUGS),
          }),
          ...(reapply && { 'seller.status': 'pending', 'seller.statusReason': '', 'seller.appliedAt': new Date() }),
        },
      },
      { returnDocument: 'after', runValidators: true },
    )
      .select('seller')
      .lean()) as SellerDoc | null;
    if (!user?.seller) return sellerNotFound(res);
    audit(req, {
      action: 'seller.shop_updated',
      category: 'business',
      description: reapply ? `Shop details changed and sent for review again: ${user.seller.shopName}` : `Shop details changed: ${user.seller.shopName}`,
      resourceType: 'seller',
      resourceId: me,
      metadata: { shopName: user.seller.shopName, fields: Object.keys(fields).slice(0, 15), storeUrlChanged: moves, reapplied: reapply },
    });
    // Applied again: admins are told, like for a new application.
    if (reapply) void tellAdminsSellerApplied(me, user.seller.shopName, String(Date.now()));
    res.json({
      success: true,
      message: reapply ? 'Shop details saved and sent for review again' : 'Shop details saved',
      seller: sellerResponse(user.seller),
    });
  } catch (err) {
    return shopTakenMeanwhile(res, err);
  }
};

/** Puts the photo in place of the old one, or removes it, and deletes the old file. */
const replacePhoto = async (req: Request, res: Reply<SellerInfoResponse>, image: StoredImage | null) => {
  const { photo } = validated(req, shopPhotoRequest).params;
  const field = `seller.${photo}`;
  const saved = image && { secure_url: image.secure_url, public_id: image.public_id, provider: image.provider };
  // The document as it was: two uploads at once each delete the one they replaced.
  const before = (await User.findOneAndUpdate(
    { _id: sellerId(req), role: 'seller', seller: { $exists: true } },
    saved ? { $set: { [field]: saved } } : { $unset: { [field]: 1 } },
    { returnDocument: 'before', runValidators: true },
  )
    .select('seller')
    .lean()) as ShopDoc | null;
  if (!before) {
    if (image) await cleanupUploadedImages([image], { checkReferences: false });
    return sellerNotFound(res);
  }
  const old = before.seller[photo];
  if (old) await cleanupUploadedImages([old]);

  const user = await loadSeller(req);
  if (!user?.seller) return sellerNotFound(res);
  const name = photo === 'logo' ? 'Logo' : 'Banner';
  audit(req, { action: 'seller.shop_updated', category: 'business', description: `Shop ${photo} ${image ? 'changed' : 'removed'}`, resourceType: 'seller', resourceId: sellerId(req), metadata: { fields: [photo] } });
  res.json({ success: true, message: image ? `${name} saved` : `${name} removed`, seller: sellerResponse(user.seller) });
};

// PUT /api/v1/seller/shop/photos/:photo   (logo | banner)   multipart/form-data with the photo in "images"
export const saveShopPhoto = async (req: Request, res: Reply<SellerInfoResponse>) => {
  const cfg = { ...uploadConfig(), maxImages: 1, cloudinaryFolder: 'shops' };
  let image: StoredImage;
  try {
    const [file] = await validateImageFiles(uploadedImages(req), cfg);
    if (!file) throw new ImageError(400, 'INVALID_UPLOAD', 'Choose a photo first');
    ({ image } = await uploadImage(file, cfg));
  } catch (err) {
    if (!(err instanceof ImageError)) throw err;
    return fail(res, err.status, err.code, err.message, { errors: { images: err.message } });
  }
  return replacePhoto(req, res, image);
};

// DELETE /api/v1/seller/shop/photos/:photo
export const deleteShopPhoto = (req: Request, res: Reply<SellerInfoResponse>) => replacePhoto(req, res, null);

// GET /api/v1/seller/shop/stats   Counted now; nothing here can be changed by the seller.
export const getShopStats = async (req: Request, res: Reply<ShopStatsResponse>) => {
  res.json({ success: true, stats: await sellerStats(sellerId(req)) });
};
