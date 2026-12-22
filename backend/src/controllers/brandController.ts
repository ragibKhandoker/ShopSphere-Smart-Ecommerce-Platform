import type { BrandDetailsResponse, BrandPageResponse, BrandProductsResponse, BrandSearchResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { LISTED } from '../models/Product.js';
import { brandDetails, findActiveBrand, listActiveBrands, searchActiveBrands } from '../services/brands.ts';
import { loadCategoryTree } from '../services/categoryTree.ts';
import { listProductPage, productFacets, productFilter, productOrder } from '../services/productListing.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { brandBySlugRequest, brandProductsRequest, listBrandsRequest, searchBrandsRequest } from '../validators/brandValidator.ts';

// Brands as customers see them: only the active ones. Managing them: adminBrandController.ts.

const notFound = (res: Response) => fail(res, 404, 'BRAND_NOT_FOUND', 'Brand not found');

// GET /api/v1/brands?search=&page=&limit=
export const getBrands = async (req: Request, res: Reply<BrandPageResponse>) => {
  res.json({ success: true, ...(await listActiveBrands(validated(req, listBrandsRequest).query)) });
};

// GET /api/v1/brands/search?q=&limit=   Names to choose from, e.g. on the seller's product form.
export const searchBrands = async (req: Request, res: Reply<BrandSearchResponse>) => {
  const { q, limit } = validated(req, searchBrandsRequest).query;
  res.json({ success: true, brands: await searchActiveBrands(q, limit) });
};

// GET /api/v1/brands/:slug
export const getBrandBySlug = async (req: Request, res: Reply<BrandDetailsResponse>) => {
  const brand = await findActiveBrand(validated(req, brandBySlugRequest).params.slug);
  if (!brand) return notFound(res);
  res.json({ success: true, brand: await brandDetails(brand) });
};

// GET /api/v1/brands/:slug/products   Query: the filters and sorting of GET /api/v1/products, page, limit (12).
export const getBrandProducts = async (req: Request, res: Reply<BrandProductsResponse>) => {
  const { params, query } = validated(req, brandProductsRequest);
  const [brand, tree] = await Promise.all([findActiveBrand(params.slug), loadCategoryTree()]);
  if (!brand) return notFound(res);
  const base = { ...LISTED, brandId: brand._id };
  const [list, facets] = await Promise.all([
    listProductPage(productFilter(base, query, tree), productOrder(query, { isFeatured: -1, sold: -1 }), query),
    productFacets(base, query, tree),
  ]);
  res.json({ success: true, ...list, facets });
};
