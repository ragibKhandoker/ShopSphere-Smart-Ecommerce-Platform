import type { Banner as PublicBanner, BannerListResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import Banner, { BANNER_PLACEMENTS } from '../models/Banner.js';
import type { Reply } from '../utils/apiResponse.ts';
import { bannerJson } from '../utils/modelJson.ts';

// GET /api/banners?placement=hero|side|promo|wide
export const getBanners = async (req: Request, res: Reply<BannerListResponse>) => {
  const { placement } = req.query;
  const known = typeof placement === 'string' && BANNER_PLACEMENTS.includes(placement);
  const filter = { active: true, ...(known && { placement }) };

  const banners = await Banner.find(filter).sort({ placement: 1, order: 1 });
  res.json(banners.map(bannerJson));
};

// POST /api/banners
export const createBanner = async (req: Request, res: Reply<PublicBanner>) => {
  const banner = await Banner.create(req.body);
  res.status(201).json(bannerJson(banner));
};
