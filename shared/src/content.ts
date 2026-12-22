// The home page's content: /api/v1/banners, /api/v1/testimonials and /api/v1/newsletter. All sent bare.

export type BannerPlacement = 'hero' | 'side' | 'promo' | 'wide';

export interface Banner {
  _id: string;
  placement: BannerPlacement;
  tag: string;
  title: string;
  subtitle: string;
  cta: string;
  /** Slug of the category it opens, or ''. */
  category: string;
  image: string;
  theme: 'light' | 'dark';
  active: boolean;
  order: number;
}

/** GET /banners?placement= */
export type BannerListResponse = Banner[];

export interface Testimonial {
  _id: string;
  name: string;
  location: string;
  rating: number;
  text: string;
  product: string;
  active: boolean;
}

/** GET /testimonials */
export type TestimonialListResponse = Testimonial[];

/** POST /newsletter */
export interface SubscribeRequest {
  email: string;
}

export interface SubscribeResponse {
  message: string;
}
