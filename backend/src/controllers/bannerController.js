import Banner, { BANNER_PLACEMENTS } from '../models/Banner.js';

// GET /api/banners?placement=hero|side|promo|wide
export const getBanners = async (req, res) => {
  const filter = { active: true };
  if (BANNER_PLACEMENTS.includes(req.query.placement)) filter.placement = req.query.placement;

  const banners = await Banner.find(filter).sort({ placement: 1, order: 1 });
  res.json(banners);
};

// POST /api/banners
export const createBanner = async (req, res) => {
  const banner = await Banner.create(req.body);
  res.status(201).json(banner);
};
