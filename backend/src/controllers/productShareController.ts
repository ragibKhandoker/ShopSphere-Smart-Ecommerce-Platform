import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import Product from '../models/Product.js';
import { shopProductJson } from '../services/campaignPricing.ts';
import { liveProduct } from '../services/productListing.ts';
import { productPageRequest } from '../validators/productValidator.ts';
import { missingProductPage, productLinkPreviewPage } from '../views/pages/productLinkPreview.ts';

// GET /api/v1/products/:id/link-preview
// The product as a small HTML page with Open Graph tags. Facebook, WhatsApp, X, Telegram… don't run the React app,
// so the website hands them this page for /product/:id (frontend/vercel.json). The same products as GET /products/:id.
export const getProductLinkPreview = async (req: Request, res: Response) => {
  const { id } = validated(req, productPageRequest).params;
  const product = await Product.findOne(liveProduct(id));
  res.type('html');
  if (!product) {
    res.status(404).send(missingProductPage());
    return;
  }

  // Photos kept on this server are served from here, not from the website.
  const apiOrigin = `${req.protocol}://${req.get('host')}`;
  // Never kept: a new price, name or photo is in the next preview at once.
  res.set('Cache-Control', 'no-cache').send(productLinkPreviewPage({ ...shopProductJson(product), id: product.id }, apiOrigin));
};
