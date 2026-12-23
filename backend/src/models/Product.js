import crypto from 'node:crypto';
import mongoose from 'mongoose';
import './Category.js'; // looked up below when a product is saved

export const PRODUCT_STATUSES = ['active', 'draft', 'archived'];
// public: listed in the shop and search. unlisted: only reachable by its link.
export const PRODUCT_VISIBILITIES = ['public', 'unlisted'];
// available: can be ordered. coming_soon / discontinued: shown, but can't be ordered.
export const PRODUCT_AVAILABILITIES = ['available', 'coming_soon', 'discontinued'];
export const IMAGE_PROVIDERS = ['cloudinary', 'local', 'external'];
export const MAX_IMAGES_HARD_LIMIT = 20;
export const DEFAULT_LOW_STOCK = 5;
export const INVENTORY_ALERT_STATUSES = ['normal', 'low_stock', 'sold_out'];
// What a product's semantic-search embedding is made of (services/semanticSearch/productText.ts, docs/SEMANTIC_SEARCH.md).
// A change to any of these makes its embedding out of date; stock, prices, views and the rest never do.
export const EMBEDDED_FIELDS = ['title', 'brand', 'category', 'categoryId', 'subcategory', 'shortDescription', 'description', 'highlights', 'tags'];

/** Names one version of a product's embedded text: changes with every edit of an embedded field. */
export const embeddingRevision = () => crypto.randomBytes(8).toString('hex');

// Listing moderation (docs/LISTING_MODERATION.md). Only `approved` listings are shown; products from before
// moderation have no status and stay as they were.
export const MODERATION_STATUSES = ['checking', 'approved', 'flagged', 'pending_review', 'rejected', 'changes_requested', 'suspended'];
export const MODERATION_HIDDEN = MODERATION_STATUSES.filter((s) => s !== 'approved');
// What a listing is checked on: a change to any of these is checked again. Stock, availability, visibility and the
// like never are.
export const MODERATED_FIELDS = ['title', 'brand', 'category', 'subcategory', 'sku', 'shortDescription', 'description', 'highlights', 'tags', 'price', 'oldPrice', 'images'];

// Products customers can open (by link): not drafts / archived, not hidden because their
// seller isn't approved, not held back by moderation. Older products without a status count as active.
export const LIVE = { isActive: { $ne: false }, status: { $nin: ['draft', 'archived'] }, 'moderation.status': { $nin: MODERATION_HIDDEN } };
// Products listed in the shop, search and category counts.
export const LISTED = { ...LIVE, visibility: { $ne: 'unlisted' } };
// Products that can be ordered right now.
export const ORDERABLE = { ...LIVE, availability: { $nin: ['coming_soon', 'discontinued'] } };

// One product photo. Cloudinary photos: public_id is Cloudinary's id. Local photos: the
// file name in LOCAL_UPLOAD_DIR. External photos (an https link, e.g. the demo data or a
// seller's photo link) are never deleted from anywhere.
const imageSchema = new mongoose.Schema(
  {
    public_id: { type: String, default: '' },
    secure_url: { type: String, required: true },
    provider: { type: String, enum: IMAGE_PROVIDERS, required: true },
    width: { type: Number, min: 0 },
    height: { type: Number, min: 0 },
    format: { type: String },
    bytes: { type: Number, min: 0 },
    isPrimary: { type: Boolean, default: false },
    order: { type: Number, default: 0, min: 0 },
  },
  { _id: true, id: true, toJSON: { virtuals: true } },
);

const productSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    // URL-friendly name, unique. Made from the title when the product is created.
    slug: { type: String, trim: true, lowercase: true },
    // The brand's name ('' for none) and the brand itself. The name follows the brand when it is renamed
    // (services/brands.ts). Products from before the brand list have only the name.
    brand: { type: String, trim: true, default: '' },
    brandId: { type: mongoose.Schema.Types.ObjectId, ref: 'Brand', default: null },
    // The category it is in (the deepest one chosen), by id, and that category's slug. The slug
    // follows the category when it is renamed; lists are always looked up by id.
    category: { type: String, required: true, lowercase: true, trim: true },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null },
    subcategory: { type: String, trim: true, default: '' },
    sku: { type: String, trim: true, uppercase: true },
    shortDescription: { type: String, trim: true, default: '' },
    description: { type: String, default: '' },
    highlights: { type: [String], default: [] },
    tags: { type: [String], default: [] },
    // What the customer pays. oldPrice is the regular price, shown crossed out when higher.
    price: { type: Number, required: true, min: 0 },
    oldPrice: { type: Number, min: 0 },
    // What the product costs the store: admins only, never sent to the shop.
    costPrice: { type: Number, min: 0, select: false },
    rating: { type: Number, default: 0, min: 0, max: 5 },
    reviews: { type: Number, default: 0, min: 0 },
    stock: { type: Number, default: 0, min: 0 },
    lowStockThreshold: { type: Number, default: DEFAULT_LOW_STOCK, min: 0 },
    // What the seller was last told about its stock (services/stockAlerts.ts, docs/INVENTORY_ALERTS.md).
    // Never sent to the shop.
    inventoryAlertStatus: { type: String, enum: INVENTORY_ALERT_STATUSES, select: false },
    inventoryAlert: {
      type: new mongoose.Schema(
        {
          // Goes up with every change of the status: names the alert, so it is sent once.
          round: { type: Number, default: 0 },
          // The seller still has to be told.
          due: { type: Boolean, default: false },
          // What was left at that moment.
          stock: { type: Number },
          at: { type: Date },
        },
        { _id: false },
      ),
      default: undefined,
      select: false,
    },
    // What the customers who saved it were last told (services/customerAlerts.ts, docs/CUSTOMER_ALERTS.md).
    // Never sent as it is.
    customerAlert: {
      type: new mongoose.Schema(
        {
          // Goes up with every change, so two changes at once can't undo each other.
          v: { type: Number, required: true },
          // What customers paid at the last look, flash sales included, and the product's own price.
          price: { type: Number },
          base: { type: Number },
          campaign: { type: String, default: null },
          // Names the price drop. due: the customers still have to be told.
          round: { type: Number, default: 0 },
          priceDue: { type: Boolean, default: false },
          droppedFrom: { type: Number },
          droppedAt: { type: Date },
          // The same for low stock. `low` stays true until there is more than the limit again.
          low: { type: Boolean, default: false },
          lowRound: { type: Number, default: 0 },
          lowDue: { type: Boolean, default: false },
        },
        { _id: false },
      ),
      default: undefined,
      select: false,
    },
    sold: { type: Number, default: 0, min: 0 },
    // The latest cancellations that put some of it back in stock, so none does so twice (services/inventory.ts).
    restockRefs: { type: [String], default: undefined, select: false },
    // The main photo's URL, kept in step with `images` (cards, cart and orders use it).
    // Required unless the product is a draft or archived (set below).
    image: { type: String },
    images: {
      type: [imageSchema],
      default: [],
      validate: {
        validator: (list) => list.length <= MAX_IMAGES_HARD_LIMIT,
        message: `A product can have at most ${MAX_IMAGES_HARD_LIMIT} photos`,
      },
    },
    isFlashSale: { type: Boolean, default: false },
    // When the flash deal ends. Missing / null: it runs until an admin ends it. After this moment the product
    // leaves Flash Deals (services/homepageShelves.ts, the shop's "flash" filter); its prices don't change.
    flashSaleEndsAt: { type: Date, default: null },
    isBestSeller: { type: Boolean, default: false },
    isNewArrival: { type: Boolean, default: false },
    isFeatured: { type: Boolean, default: false },
    status: { type: String, enum: PRODUCT_STATUSES, default: 'active' },
    visibility: { type: String, enum: PRODUCT_VISIBILITIES, default: 'public' },
    availability: { type: String, enum: PRODUCT_AVAILABILITIES, default: 'available' },
    // Search engines and shared links (docs/SEO.md): set by admins, missing = made from the product.
    seoTitle: { type: String, trim: true, maxlength: 70 },
    seoDescription: { type: String, trim: true, maxlength: 170 },
    seoImage: { type: String, trim: true, maxlength: 500 },
    // For a copy of another page: that page's address on the site.
    canonicalPath: { type: String, trim: true, maxlength: 200 },
    // The team's own notes: admins only, never sent to the shop.
    seoKeywords: { type: [String], default: undefined, select: false },
    // The seller who listed it; empty for ShopSphere's own products.
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    // false hides it from the shop (e.g. while its seller is not approved).
    isActive: { type: Boolean, default: true },
    // Listing moderation (docs/LISTING_MODERATION.md). Set by the backend only: no request can write it. The full
    // report is a ListingModeration; this is what the shop's filters read (LIVE). rev names the version checked, so a
    // background check that finishes after a newer edit is thrown away.
    moderation: {
      type: new mongoose.Schema(
        {
          status: { type: String, enum: MODERATION_STATUSES },
          rev: { type: String },
          checkedAt: { type: Date },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // Semantic search (docs/SEMANTIC_SEARCH.md): what the product's text means, as a vector of
    // OPENAI_EMBEDDING_DIMENSIONS numbers, searched by the Atlas Vector Search index on this field. Written only by
    // the embedding worker (services/semanticSearch/embeddingJobs.ts). Never sent to anybody, never loaded unless asked.
    embedding: { type: [Number], default: undefined, select: false },
    // How up to date the embedding is. Each field on its own, so a change of one is saved alone.
    embeddingSync: {
      // The embedding is missing or older than the text: the worker will (re)make it.
      stale: { type: Boolean, default: true, select: false },
      // See embeddingRevision. The worker only marks the embedding fresh if this didn't change meanwhile.
      rev: { type: String, default: embeddingRevision, select: false },
      // sha256 of the model and the text the embedding was made from: the same text is never embedded twice.
      hash: { type: String, select: false },
      model: { type: String, select: false },
      embeddedAt: { type: Date, select: false },
      // Failed tries since the last success, when to try again, and why it failed (no secrets: an error code and status).
      attempts: { type: Number, default: 0, select: false },
      retryAt: { type: Date, default: Date.now, select: false },
      lastError: { type: String, select: false },
      // Tried the most times: waits for an admin's retry or the next edit.
      gaveUp: { type: Boolean, default: false, select: false },
      // Taken by a worker until then, so two servers never embed the same product at once.
      lockedUntil: { type: Date, select: false },
      lockToken: { type: String, select: false },
    },
  },
  {
    timestamps: true,
    // Two admins saving the same product at once: the second save fails instead of
    // silently undoing the first one's changes.
    optimisticConcurrency: true,
  },
);

// Set apart from the schema options so Mongoose still infers the field types.
productSchema.set('toJSON', {
  virtuals: true,
  transform(_doc, ret) {
    // A product that was just made still has them.
    delete ret.inventoryAlertStatus;
    delete ret.inventoryAlert;
    delete ret.customerAlert;
    // Listing moderation: the seller and admins get it from the moderation APIs, never with the product.
    delete ret.moderation;
    // Semantic search: internal, and big (docs/SEMANTIC_SEARCH.md).
    delete ret.embedding;
    delete ret.embeddingSync;
    // Products from before multi-photo support: show their one photo as the gallery.
    if ((!ret.images || ret.images.length === 0) && ret.image) {
      ret.images = [{ id: 'legacy', public_id: '', secure_url: ret.image, provider: 'external', isPrimary: true, order: 0 }];
    }
    return ret;
  },
});

// Discount % is derived from price and oldPrice, so it can never go stale.
productSchema.virtual('discount').get(function () {
  if (!this.oldPrice || this.oldPrice <= this.price) return 0;
  return Math.round(((this.oldPrice - this.price) / this.oldPrice) * 100);
});

// The same prices under the names the admin form uses.
productSchema.virtual('regularPrice').get(function () {
  return this.oldPrice && this.oldPrice > this.price ? this.oldPrice : this.price;
});
productSchema.virtual('discountPrice').get(function () {
  return this.oldPrice && this.oldPrice > this.price ? this.price : null;
});

productSchema.virtual('stockStatus').get(function () {
  const threshold = this.lowStockThreshold ?? DEFAULT_LOW_STOCK;
  if (!(this.stock > 0)) return 'out_of_stock';
  return this.stock <= threshold ? 'low_stock' : 'in_stock';
});

export const slugify = (text, fallback = 'product') =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '') || fallback;

/** If the name is taken (or is an address under /api/v1/products) a short random tail is added. */
export const uniqueProductSlug = async (title, id) => {
  const base = slugify(title);
  const taken = ['brands', 'search-suggestions', 'semantic-search'].includes(base) || (await mongoose.model('Product').exists({ slug: base, _id: { $ne: id } }));
  return taken ? `${base}-${crypto.randomBytes(3).toString('hex')}` : base;
};

productSchema.pre('validate', async function () {
  // Keep the category id in step with the chosen slug.
  if (this.isModified('category') || !this.categoryId) {
    const category = await mongoose.model('Category').findOne({ slug: this.category }).select('_id').lean();
    this.categoryId = category?._id ?? null;
  }

  // Photos: numbered in order, exactly one primary, and `image` = the primary photo.
  if (this.images.length) {
    const sorted = [...this.images].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const primaryAt = Math.max(0, sorted.findIndex((img) => img.isPrimary));
    sorted.forEach((img, i) => {
      img.order = i;
      img.isPrimary = i === primaryAt;
    });
    if (sorted.some((img, i) => img !== this.images[i])) this.images = sorted;
    this.image = sorted[primaryAt].secure_url;
  } else if (this.isModified('images') && !this.isNew) {
    // Every photo removed (allowed for drafts only: see `image` above).
    this.image = undefined;
  }

  if (this.sku === '') this.sku = undefined;

  // A new product starts with the stock it has: its seller typed it in, so that is no news. Later changes are.
  if (this.isNew) {
    const { stockStatus } = this;
    this.inventoryAlertStatus = stockStatus === 'out_of_stock' ? 'sold_out' : stockStatus === 'low_stock' ? 'low_stock' : 'normal';
    this.customerAlert = { v: 1, price: this.price, base: this.price, low: stockStatus !== 'in_stock' };
  }

  // Made once: it stays when the product is renamed, so shared links keep working.
  if (!this.slug) this.slug = await uniqueProductSlug(this.title, this._id);
});

// A change to what the product is called or how it is described: its semantic-search embedding is made again in the
// background (services/semanticSearch/embeddingJobs.ts). New products start out waiting for theirs (the defaults).
// Edits made with updateOne / updateMany mark products themselves: markEmbeddingsStale.
productSchema.pre('save', function () {
  if (this.isNew || !EMBEDDED_FIELDS.some((field) => this.isModified(field))) return;
  this.set('embeddingSync.stale', true);
  this.set('embeddingSync.rev', embeddingRevision());
  this.set('embeddingSync.attempts', 0);
  this.set('embeddingSync.gaveUp', false);
  this.set('embeddingSync.retryAt', new Date());
});

// Only drafts and archived products may be without a photo.
productSchema.path('image').required(function () {
  return this.status !== 'draft' && this.status !== 'archived';
}, 'Add at least one product photo before publishing');

productSchema.index({ category: 1 });
// Category pages: their products, by price or newest first.
productSchema.index({ categoryId: 1, price: 1 });
productSchema.index({ categoryId: 1, createdAt: -1 });
// Brand pages: the same, and their usual order.
productSchema.index({ brandId: 1, price: 1 });
productSchema.index({ brandId: 1, createdAt: -1 });
productSchema.index({ brandId: 1, isFeatured: -1, sold: -1 });
// The shop, over all categories: one index per order it can be sorted in (price: both ways).
productSchema.index({ price: 1, _id: 1 });
productSchema.index({ sold: -1, _id: -1 });
productSchema.index({ reviews: -1, _id: -1 });
productSchema.index({ rating: -1, reviews: -1, _id: -1 });
productSchema.index({ createdAt: -1, _id: -1 });
productSchema.index({ slug: 1 }, { unique: true, sparse: true });
productSchema.index({ sku: 1 }, { unique: true, sparse: true });
productSchema.index({ tags: 1 });
productSchema.index({ status: 1, createdAt: -1 });
// Listings held back by moderation (the few that aren't approved).
productSchema.index({ 'moderation.status': 1 }, { partialFilterExpression: { 'moderation.status': { $type: 'string' } } });
// A seller's products that need restocking, the emptiest first.
productSchema.index({ seller: 1, stock: 1 });
// The few alerts that still have to be sent.
productSchema.index({ 'inventoryAlert.due': 1 }, { partialFilterExpression: { 'inventoryAlert.due': true } });
productSchema.index({ 'customerAlert.priceDue': 1 }, { partialFilterExpression: { 'customerAlert.priceDue': true } });
productSchema.index({ 'customerAlert.lowDue': 1 }, { partialFilterExpression: { 'customerAlert.lowDue': true } });
// Those whose price came from a flash sale at the last look.
productSchema.index({ 'customerAlert.campaign': 1 }, { partialFilterExpression: { 'customerAlert.campaign': { $type: 'string' } } });
// Flash Deals: the products marked as a deal, by when their deal ends.
productSchema.index({ isFlashSale: 1, flashSaleEndsAt: 1 });
// Finding the products that use a photo, before deleting it.
productSchema.index({ 'images.public_id': 1 });
// The embedding worker: the few products whose embedding is due (docs/SEMANTIC_SEARCH.md). The vector index on
// `embedding` itself is an Atlas Search index: npm run search:indexes.
productSchema.index(
  { 'embeddingSync.retryAt': 1 },
  { partialFilterExpression: { 'embeddingSync.stale': true }, name: 'embedding_due' },
);

export default mongoose.model('Product', productSchema);
