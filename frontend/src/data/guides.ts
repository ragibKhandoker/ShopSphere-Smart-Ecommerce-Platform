// The texts of the "How It Works" guides (docs/HOW_IT_WORKS.md). Only what the site really does: when a feature
// changes, change it here too. Order and names of the steps and tasks: backend/src/config/guideConfig.ts.
import {
  BadgeCheck,
  BarChart3,
  Boxes,
  ClipboardList,
  CreditCard,
  Heart,
  PackagePlus,
  Search,
  ShoppingCart,
  Star,
  Store,
  Truck,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import type { CustomerGuideStep, CustomerGuideTask, GuideStep, GuideTask, GuideType, SellerGuideStep, SellerGuideTask } from '../types/guide.ts';

/**
 * Where the button of a step leads.
 * page: for everyone; a page that needs an account asks for the sign-in first and comes back.
 * register: no account yet. cart: the drawer, as there is no cart page. checkout: the shop while the cart is empty.
 * shop: pages of the Seller Center, for seller accounts.
 */
export type GuideAction =
  | { kind: 'page' | 'shop'; label: string; to: string; needsAccount?: boolean; needsApproval?: boolean }
  | { kind: 'register'; label: string; seller?: boolean }
  | { kind: 'cart' | 'checkout'; label: string };

export interface GuideStepContent<Id extends GuideStep = GuideStep> {
  id: Id;
  icon: LucideIcon;
  /** In the list of steps. */
  short: string;
  title: string;
  description: string;
  points: string[];
  /** Good to know: a limit or a condition. */
  note?: string;
  action: GuideAction;
}
export interface GuideTaskContent<Id extends GuideTask = GuideTask> {
  id: Id;
  label: string;
}
export interface GuideContent<Step extends GuideStep = GuideStep, Task extends GuideTask = GuideTask> {
  type: GuideType;
  path: string;
  icon: LucideIcon;
  name: string;
  title: string;
  intro: string;
  steps: GuideStepContent<Step>[];
  tasks: GuideTaskContent<Task>[];
  faq: { question: string; answer: string }[];
  done: { title: string; text: string };
}

const SUPPORT = 'write to us through the Contact us page';

const customer: GuideContent<CustomerGuideStep, CustomerGuideTask> = {
  type: 'customer',
  path: '/how-it-works/customer',
  icon: ShoppingCart,
  name: 'Customer Guide',
  title: 'How to shop on ShopSphere',
  intro: 'From your first visit to a parcel at your door, in eight short steps.',
  steps: [
    {
      id: 'account',
      icon: UserPlus,
      short: 'Join',
      title: 'Join ShopSphere',
      description: 'Start your shopping journey by creating your ShopSphere account.',
      points: [
        'Choose Buyer on the sign-up page, then enter your name, email address and a password. Or continue with Google.',
        'We email you a 6-digit code. Enter it to verify your address and finish your account.',
        'New members get a welcome coupon. You find it by email and under My coupons.',
        'Next time, sign in to reach your orders, wishlist, coupons and saved addresses.',
      ],
      note: 'You can look around and fill your cart without an account. You need one to check out.',
      action: { kind: 'register', label: 'Create an Account' },
    },
    {
      id: 'discover',
      icon: Search,
      short: 'Explore',
      title: 'Explore Products',
      description: 'Browse our products and discover items that match your interests.',
      points: [
        'Open Shop by Category, or type a product or brand in the search bar.',
        'Narrow the list down by category, brand, price, rating, stock and deals.',
        'Sort by price, newest arrivals, best selling, top rated or biggest discounts.',
        'Open a product for its photos, description, price, rating, reviews and the shop that sells it.',
        'Not sure about something? Ask a question on the product page, or chat with the seller.',
      ],
      action: { kind: 'page', label: 'Start Exploring', to: '/shop' },
    },
    {
      id: 'wishlist',
      icon: Heart,
      short: 'Wishlist',
      title: 'Add Products to Wishlist',
      description: 'Save products you love and access them anytime.',
      points: [
        'Press the heart on any product to save it.',
        'Open your wishlist from the heart at the top of the page, on every device you sign in on.',
        'Press the heart again, or remove a product on the wishlist page, when you no longer want it.',
        'We tell you when a saved product gets cheaper or is almost sold out.',
        'Sold out? Press “Notify Me When Available” and we email you once it is back.',
      ],
      note: 'You choose which alerts you get under Account → Notification settings.',
      action: { kind: 'page', label: 'View Wishlist', to: '/wishlist', needsAccount: true },
    },
    {
      id: 'cart',
      icon: ShoppingCart,
      short: 'Cart',
      title: 'Add to Your Shopping Cart',
      description: 'Collect your favourite products in one place before placing an order.',
      points: [
        'Choose the quantity on the product page and press Add to cart.',
        'Open the cart at the top right at any time, on any page.',
        'Change quantities or remove products there. The subtotal follows at once.',
        'We show you when a price changed or not enough pieces are left.',
      ],
      action: { kind: 'cart', label: 'View Shopping Cart' },
    },
    {
      id: 'checkout',
      icon: ClipboardList,
      short: 'Order',
      title: 'Checkout Securely',
      description: 'Complete your order by providing the required information.',
      points: [
        'Check your items, then choose a saved delivery address or add a new one.',
        'Delivery costs ৳60, and is free when your products cost ৳999 or more. There is one delivery method, so nothing to choose.',
        'Have a coupon? Enter its code and see the new total right away. One coupon per order.',
        'You can leave a note for the seller, for example about the delivery.',
        'Check the total and place the order. You get a confirmation by email.',
      ],
      action: { kind: 'checkout', label: 'Continue Shopping' },
    },
    {
      id: 'payment',
      icon: CreditCard,
      short: 'Payment',
      title: 'Make Your Payment',
      description: 'Pay in cash when your order arrives.',
      points: [
        'Cash on Delivery is the payment method at checkout today. You pay nothing in advance.',
        'Have the total ready when the parcel arrives. It is on your order page and in the confirmation email.',
        'Once your payment is recorded, you get a receipt by email.',
        'The payment status is on the page of each order.',
      ],
      action: { kind: 'page', label: 'View My Orders', to: '/my-orders', needsAccount: true },
    },
    {
      id: 'track',
      icon: Truck,
      short: 'Track',
      title: 'Track Your Order',
      description: 'Stay updated about your purchase from order confirmation to delivery.',
      points: [
        'Open My orders and choose the order.',
        'Follow each step: confirmed, processing, packed, shipped, delivered.',
        'When the seller has entered them, you also see the courier, tracking number and expected date.',
        'Bought from several shops? Each one sends its own parcel, with its own status.',
        'We notify you about every important change, on the site and by email.',
      ],
      action: { kind: 'page', label: 'My Orders', to: '/my-orders', needsAccount: true },
    },
    {
      id: 'feedback',
      icon: Star,
      short: 'Review',
      title: 'Enjoy Your Purchase',
      description: 'Receive your product and share your experience with other shoppers.',
      points: [
        'Check the product when you receive it.',
        'Open the order and rate the product from 1 to 5 stars. Write a few words if you like.',
        'Your product ratings also make up the rating of the shop.',
        `Something wrong? Message the shop, ${SUPPORT}.`,
      ],
      note: 'You can review a seller’s product once its order is delivered and the payment is recorded.',
      action: { kind: 'page', label: 'Explore More Products', to: '/shop' },
    },
  ],
  tasks: [
    { id: 'create-account', label: 'Create an account' },
    { id: 'explore-products', label: 'Explore products' },
    { id: 'save-to-wishlist', label: 'Add a product to your wishlist' },
    { id: 'add-to-cart', label: 'Add a product to your cart' },
    { id: 'place-order', label: 'Place an order' },
    { id: 'complete-payment', label: 'Complete a payment' },
    { id: 'track-order', label: 'Track an order' },
    { id: 'write-review', label: 'Submit a product review' },
  ],
  faq: [
    {
      question: 'How do I create a ShopSphere account?',
      answer: 'Press Register, choose Buyer and fill in your name, email address and password. Then enter the 6-digit code we email you. You can also continue with Google.',
    },
    {
      question: 'How can I find a specific product?',
      answer: 'Type its name or brand in the search bar. On the results and in every category you can filter by brand, price, rating, stock and deals, and change the order.',
    },
    {
      question: 'How do I use a discount coupon?',
      answer: 'Enter the code at checkout, or pick one of your own coupons there. You see the discount before you order. Each order takes one coupon, and some need a minimum purchase.',
    },
    { question: 'How can I track my order?', answer: 'Sign in, open My orders and choose the order. You see where each parcel is and everything that happened so far.' },
    {
      question: 'What should I do if my order is delayed?',
      answer: `Delivery usually takes 1 to 2 days inside Dhaka and 3 to 5 days elsewhere. If it takes longer, look at the order page for news from the courier, then message the shop. We are happy to help as well: ${SUPPORT}.`,
    },
    { question: 'How can I contact customer support?', answer: `You can ${SUPPORT}. For a question about a product, use Chat with seller on its page.` },
    {
      question: 'How can I return or cancel an order?',
      answer: `To cancel, open the order under My orders. Until the shop starts preparing it you can cancel at once; after that you can ask the shop, until the parcel is shipped. To return delivered items, open the order and choose Return items within 7 days of delivery. Keep them unused and in their original box: the shop approves the request, you send them back, and ShopSphere refunds you once they arrive.`,
    },
  ],
  done: { title: 'You’re ready to shop!', text: 'You know the way from finding a product to reviewing it. Enjoy ShopSphere.' },
};

const seller: GuideContent<SellerGuideStep, SellerGuideTask> = {
  type: 'seller',
  path: '/how-it-works/seller',
  icon: Store,
  name: 'Seller Guide',
  title: 'How to sell on ShopSphere',
  intro: 'From opening your shop to happy customers, in eight short steps.',
  steps: [
    {
      id: 'account',
      icon: Store,
      short: 'Join',
      title: 'Join ShopSphere as a Seller',
      description: 'Start your online business by registering as a seller on ShopSphere.',
      points: [
        'Choose Seller on the sign-up page.',
        'Enter your name, email address and a password, or continue with Google.',
        'Signing up by email? Enter the 6-digit code we send you. No documents are needed.',
        'In the Seller Center, add your shop name, and whether you sell as an individual or a registered business.',
        'An admin then reviews your shop, and we tell you as soon as it is approved.',
      ],
      note: 'A shop has its own account. If you already shop here, register with another email address.',
      action: { kind: 'register', label: 'Become a Seller', seller: true },
    },
    {
      id: 'profile',
      icon: BadgeCheck,
      short: 'Shop profile',
      title: 'Build Your Seller Profile',
      description: 'Create a professional seller profile to build trust with customers.',
      points: [
        'Open Shop settings in your Seller Center.',
        'Enter your shop name and save: that sends your shop for review.',
        'Upload a logo and a banner.',
        'Describe what you sell, and choose your main category.',
        'Add your location, contact email and phone number for customers.',
        'Choose the address of your public store page. Customers can visit and follow it once your shop is approved.',
      ],
      note: 'You can do all of this while your shop is still under review.',
      action: { kind: 'shop', label: 'Manage My Store', to: '/seller/shop' },
    },
    {
      id: 'products',
      icon: PackagePlus,
      short: 'Products',
      title: 'List Your Products',
      description: 'Showcase your products and make them available to customers.',
      points: [
        'Open My products in the Seller Center and press Add product.',
        'Enter the name, brand, category and a clear description.',
        'Add the link to a good, square product photo.',
        'Set your selling price and the stock you have.',
        'Offering a discount? Enter the regular price too. It is shown crossed out.',
        'Press Publish product. It is in the shop right away, without another review.',
      ],
      note: 'You can add products as soon as your shop is approved.',
      action: { kind: 'shop', label: 'Add a Product', to: '/seller/products/new', needsApproval: true },
    },
    {
      id: 'inventory',
      icon: Boxes,
      short: 'Stock',
      title: 'Manage Product Stock',
      description: 'Keep your product inventory accurate and up to date.',
      points: [
        'Inventory alerts lists what is running low or sold out right now.',
        'Press Update stock to restock a product without opening its form.',
        'Choose for each product at how many pieces you want to be warned.',
        'You get an alert on the site and by email when a product runs low or sells out.',
        'Orders lower the stock and cancellations raise it by themselves. Stock history shows every change of that kind.',
      ],
      action: { kind: 'shop', label: 'Manage Inventory', to: '/seller/inventory-alerts' },
    },
    {
      id: 'orders',
      icon: ClipboardList,
      short: 'Orders',
      title: 'Manage Customer Orders',
      description: 'Stay organized and process incoming customer orders efficiently.',
      points: [
        'You are notified about each new order, on the site and by email.',
        'Open Shop orders to see your products, the quantities, the delivery address and the customer’s note.',
        'Confirm the order, then move it on to processing and packed.',
        'Can’t deliver? You can cancel your items, with a reason, until they are shipped.',
        'Once you are preparing an order, the customer can only ask to cancel. You accept or decline.',
      ],
      action: { kind: 'shop', label: 'View Orders', to: '/seller/orders' },
    },
    {
      id: 'shipping',
      icon: Truck,
      short: 'Delivery',
      title: 'Fulfil Customer Orders',
      description: 'Prepare orders and ensure customers receive their purchases.',
      points: [
        'Pack the products well and hand them to the courier you work with.',
        'Set the order to shipped. Add the courier, tracking number and expected date if you have them.',
        'Then set it to out for delivery and delivered. You can leave the first one out.',
        'Delivery failed? Record why, and send the parcel again.',
        'The customer is told about each step automatically.',
      ],
      action: { kind: 'shop', label: 'Manage Deliveries', to: '/seller/orders' },
    },
    {
      id: 'performance',
      icon: BarChart3,
      short: 'Sales',
      title: 'Track Your Business Performance',
      description: 'Monitor your sales and understand how your store is performing.',
      points: [
        'The shop overview shows your revenue, orders, products and units sold.',
        'Shop orders adds the order value, what customers have paid and what is still open.',
        'Shop settings shows the visits to your store page, your followers and your rating.',
        'A sale counts as revenue once the customer’s payment is recorded.',
      ],
      note: 'These are sales figures. Payouts are not part of the Seller Center.',
      action: { kind: 'shop', label: 'View Seller Dashboard', to: '/seller' },
    },
    {
      id: 'reputation',
      icon: Star,
      short: 'Reputation',
      title: 'Grow Your Store Reputation',
      description: 'Build long-term relationships with customers through excellent service.',
      points: [
        'Keep descriptions honest and stock up to date.',
        'Confirm and ship orders quickly.',
        'Answer customer messages and product questions. Answers on the product page help every visitor.',
        'Read the reviews on your store page. They make up your rating there.',
        'Use what customers tell you to improve your products and service.',
      ],
      action: { kind: 'shop', label: 'Manage My Store', to: '/seller/shop' },
    },
  ],
  tasks: [
    { id: 'create-seller-account', label: 'Create a seller account' },
    { id: 'complete-profile', label: 'Complete your shop profile: logo, description and contact' },
    { id: 'add-product', label: 'Add your first product' },
    { id: 'set-stock', label: 'Set the stock of a product' },
    { id: 'first-order', label: 'Receive your first order' },
    { id: 'process-order', label: 'Process an order' },
    { id: 'complete-delivery', label: 'Complete a delivery' },
    { id: 'review-analytics', label: 'Look at your sales figures' },
  ],
  faq: [
    {
      question: 'How do I become a seller?',
      answer: 'Press Register, choose Seller and create your account by email or with Google. Then add your shop name in the Seller Center, and an admin reviews your shop. Opening a shop is free.',
    },
    { question: 'How can I add a new product?', answer: 'In the Seller Center, open My products and press Add product. Fill in the form and publish it. Your shop has to be approved first.' },
    {
      question: 'How do I update product stock?',
      answer: 'Open Inventory alerts and press Update stock for products that are low or sold out. For any other product, open it under My products and change the stock there.',
    },
    { question: 'How can I manage incoming orders?', answer: 'They are all under Shop orders. You can search them, filter them by status, payment and date, and open each one for its address and products.' },
    {
      question: 'How do I update order status?',
      answer: 'Open the order and choose the next step: confirmed, processing, packed, shipped, out for delivery, delivered. Steps can’t be skipped or taken back; only out for delivery may be left out.',
    },
    { question: 'How can I view my sales?', answer: 'The shop overview shows your revenue and units sold. Shop orders shows what customers have paid and what is still open.' },
    { question: 'How can I contact seller support?', answer: `Our team helps sellers as well: ${SUPPORT}.` },
  ],
  done: { title: 'You’re ready to sell!', text: 'You know the way from opening a shop to building its reputation. We wish you many happy customers.' },
};

export const GUIDES: Record<GuideType, GuideContent> = { customer, seller };
