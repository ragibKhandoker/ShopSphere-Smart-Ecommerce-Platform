import type { OnboardingRole } from '../../types/onboarding.ts';

// The two tours. Every step points at something that is really on the page, marked with data-tour="…". The number of
// steps has to be the same as in backend/src/config/onboardingConfig.ts.

export interface TourStep {
  title: string;
  text: string;
  /** Where it is. Without one it is on every page. */
  path?: string;
  /** data-tour names, the best one first. None: in the middle of the page. */
  targets: string[];
  /** The cart has to be open for it. */
  cart?: boolean;
}

/** The last step: what the button says, and where it leads. */
export const TOUR_END: Record<OnboardingRole, { label: string; to: string }> = {
  customer: { label: 'Start Shopping', to: '/shop' },
  seller: { label: 'Go to Seller Dashboard', to: '/seller' },
};

const CUSTOMER: TourStep[] = [
  {
    title: 'Your Personal Dashboard',
    text: 'This is your personal space where you can manage your account, orders, wishlist, and shopping activities.',
    path: '/account',
    targets: ['account-hero'],
  },
  {
    title: 'Discover Amazing Products',
    text: 'Browse products, explore categories, search for your favourite items, and discover exciting deals.',
    path: '/shop',
    targets: ['search'],
  },
  {
    title: 'Save Your Favourite Products',
    text: 'Use the wishlist feature to save products you love and find them easily later. Just tap the heart on a product.',
    targets: ['wishlist'],
  },
  {
    title: 'Your Shopping Cart',
    text: 'Add products to your cart, update quantities, and review your selected items before checkout.',
    targets: ['cart'],
  },
  {
    title: 'Easy Checkout',
    text: 'Complete your purchases by providing delivery information and confirming your order. The checkout button is here as soon as there is something in your cart, and you pay in cash when it arrives.',
    targets: ['checkout', 'cart-empty'],
    cart: true,
  },
  {
    title: 'Track Your Orders',
    text: 'Stay updated about your purchases and monitor order progress from your customer dashboard.',
    path: '/account',
    targets: ['nav:/my-orders'],
  },
  {
    title: 'Stay Updated',
    text: 'Receive important updates about your orders, payments, promotions, and other activities.',
    targets: ['bell'],
  },
  {
    title: 'You’re All Set! 🎉',
    text: 'You are now ready to explore ShopSphere and enjoy your shopping experience.',
    targets: [],
  },
];

const sellerSteps = (approved: boolean): TourStep[] => [
  {
    title: 'Your Seller Dashboard',
    text: 'Manage your store, monitor sales, and access important business information from one place.',
    path: '/seller',
    targets: ['seller-hero'],
  },
  {
    title: 'Set Up Your Store',
    text: 'Create a professional storefront by adding your store name, logo, description, and other available business information.',
    path: '/seller',
    targets: ['nav:/seller/shop'],
  },
  {
    title: 'Add Your First Product',
    text: `Create product listings by adding product names, descriptions, prices, images, categories, and stock information.${approved ? '' : ' This opens as soon as your shop is approved.'}`,
    path: '/seller',
    targets: ['nav:/seller/products'],
  },
  {
    title: 'Manage Your Inventory',
    text: 'Monitor available stock, update product quantities, and keep your inventory accurate.',
    path: '/seller',
    targets: ['nav:/seller/inventory-alerts'],
  },
  {
    title: 'Manage Customer Orders',
    text: 'View incoming orders, review customer information, and update order statuses.',
    path: '/seller',
    targets: ['nav:/seller/orders'],
  },
  {
    title: 'Never Miss an Update',
    text: 'Stay informed about new orders, low-stock alerts, product updates, and important seller activities.',
    path: '/seller',
    targets: ['bell'],
  },
  {
    title: 'Track Your Business Performance',
    text: 'Monitor sales, revenue, orders, and product performance using your seller dashboard.',
    path: '/seller',
    targets: ['seller-stats'],
  },
  approved
    ? {
        title: 'Your Store Is Ready! 🎉',
        text: 'You have completed the basic seller introduction. Start managing your store and growing your business on ShopSphere.',
        targets: [],
      }
    : {
        title: 'You Know Your Way Around! 🎉',
        text: 'You have completed the basic seller introduction. Our team still has to approve your shop: complete your store profile meanwhile, and we’ll tell you as soon as you can sell.',
        targets: [],
      },
];

export const tourSteps = (role: OnboardingRole, shopApproved: boolean): TourStep[] => (role === 'customer' ? CUSTOMER : sellerSteps(shopApproved));
