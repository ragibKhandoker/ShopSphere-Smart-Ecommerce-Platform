// Static store copy (navigation, footer, service promises). Not database content.
export const store = {
  name: 'ShopSphere',
  hotline: '+880 1700-000000',
  email: 'support@shopsphere.com.bd',
  address: 'House 12, Road 5, Gulshan-1, Dhaka 1212',
};

export const announcements = [
  'Free delivery on orders over ৳999 across Bangladesh',
  '0% EMI on all major credit cards for 3–12 months',
];

export const navLinks = [
  { label: 'Home', to: '/' },
  { label: 'Shop', to: '/shop' },
  { label: 'Brands', to: '/brands' },
  { label: 'Flash Sales', to: '/campaigns', badge: { text: 'HOT', tone: 'hot' } },
  { label: 'New Arrivals', to: '/shop?sort=newest', badge: { text: 'NEW', tone: 'new' } },
  { label: 'Best Sellers', to: '/collections/best-sellers' },
  { label: 'Trending', to: '/collections/trending' },
  { label: 'Top Rated', to: '/shop?sort=rating' },
];

export const services = [
  { title: 'Free delivery', text: 'On orders over ৳999' },
  { title: '7-day returns', text: 'Changed your mind? Send it back' },
  { title: 'Pay your way', text: 'bKash, Nagad, card or cash on delivery' },
  { title: 'Real people on support', text: 'Call or chat, 9 am to 11 pm' },
];

export const footerColumns = [
  {
    title: 'Shop',
    links: [
      { label: 'All Products', to: '/shop' },
      { label: 'All Brands', to: '/brands' },
      { label: 'Flash Deals', to: '/shop?deal=flash' },
      { label: 'New Arrivals', to: '/shop?sort=newest' },
      { label: 'Best Sellers', to: '/collections/best-sellers' },
      { label: 'Under ৳500', to: '/shop?max=500&stock=in_stock&sort=price_asc' },
    ],
  },
  {
    title: 'Customer Care',
    links: [
      { label: 'How It Works', to: '/how-it-works' },
      { label: 'Help Center', to: '/help' },
      { label: 'Track Your Order', to: '/help/tracking-your-order' },
      { label: 'Return & Refund Policy', to: '/return-refund-policy' },
      { label: 'Shipping Information', to: '/help/delivery-fees-and-times' },
      { label: 'Contact Us', to: '/contact' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About Us', to: '/about' },
      { label: 'Sell on ShopSphere', to: '/how-it-works/seller' },
      { label: 'Seller Policy', to: '/seller-policy' },
      { label: 'Terms & Conditions', to: '/terms-and-conditions' },
      { label: 'Privacy Policy', to: '/privacy-policy' },
      { label: 'Cookie Policy', to: '/cookie-policy' },
      // Opens the cookie preferences panel instead of a page (components/layout/Footer.jsx).
      { label: 'Cookie Preferences', action: 'cookie-preferences' },
    ],
  },
];

export const paymentMethods = ['bKash', 'Nagad', 'Rocket', 'VISA', 'Mastercard', 'AMEX', 'COD'];
