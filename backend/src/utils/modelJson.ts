import type { Address, Banner, Order, SavedProduct, Testimonial } from '@shopsphere/shared';
import type { BeforeJson } from './apiResponse.ts';

// Where database documents become contract types. What they contain is decided by the models' toJSON,
// which TypeScript can't follow, so test/contracts.test.ts checks the real replies against the contract.

interface Doc {
  toJSON(): unknown;
}

export const orderJson = (order: Doc) => order.toJSON() as BeforeJson<Order>;

export const bannerJson = (banner: Doc) => banner.toJSON() as Banner;

export const testimonialJson = (testimonial: Doc) => testimonial.toJSON() as Testimonial;

export const addressJson = (address: Doc) => address.toJSON() as BeforeJson<Address>;

/**
 * A product with everything its model sends. `image` is only missing on drafts without photos, which
 * customers never get. The cost price is there only when it was asked for with select('+costPrice').
 */
type ProductJson = BeforeJson<Omit<SavedProduct, 'image'> & { _id: string; image: string; description: string; highlights: string[]; reviews: number }>;

export const productJson = (product: Doc) => product.toJSON() as ProductJson;
