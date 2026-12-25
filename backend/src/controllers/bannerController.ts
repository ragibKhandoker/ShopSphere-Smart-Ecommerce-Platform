import type { Banner as PublicBanner, BannerListResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import Banner from '../models/Banner.js';
import type { Reply } from '../utils/apiResponse.ts';
import { bannerJson } from '../utils/modelJson.ts';
import { createBannerRequest, listBannersRequest } from '../validators/contentValidator.ts';

// GET /api/v1/banners?placement=hero|side|promo|wide
export const getBanners = async (req: Request, res: Reply<BannerListResponse>) => {
  const { placement } = validated(req, listBannersRequest).query;
  const filter = { active: true, ...(placement && { placement }) };

  const banners = await Banner.find(filter).sort({ placement: 1, order: 1 });
  res.json(banners.map(bannerJson));
};

// POST /api/v1/banners   (admin)
export const createBanner = async (req: Request, res: Reply<PublicBanner>) => {
  const banner = await Banner.create(validated(req, createBannerRequest).body);
  res.status(201).json(bannerJson(banner));
};
