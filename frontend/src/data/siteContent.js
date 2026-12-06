// Static store copy (navigation, footer, service promises). Not database content.
export const store = {
  name: 'ShopSphere',
  hotline: '+880 1700-000000',
  email: 'support@shopsphere.com.bd',
  address: 'House 12, Road 5, Gulshan-1, Dhaka 1212',
};

export const announcements = [
  'Free delivery on orders over ৳999 across Bangladesh',
  'Use code SPHERE500 for ৳500 off your first order',
  '0% EMI on all major credit cards for 3–12 months',
];

export const navLinks = [
  { label: 'Home', to: '/' },
  { label: 'Shop', to: '/shop' },
  { label: 'Flash Deals', to: '/shop?deal=flash' },
  { label: 'New Arrivals', to: '/shop?deal=new' },
  { label: 'Best Sellers', to: '/shop?deal=best' },
];

export const services = [
  { icon: 'Truck', title: 'Free Delivery', text: 'On all orders over ৳999' },
  { icon: 'RotateCcw', title: '7-Day Easy Returns', text: 'Hassle-free return policy' },
  { icon: 'ShieldCheck', title: '100% Secure Payment', text: 'bKash, Nagad, Cards & COD' },
  { icon: 'Headphones', title: '24/7 Customer Support', text: 'Dedicated help, any time' },
];

export const footerColumns = [
  {
    title: 'Shop',
    links: [
      { label: 'All Products', to: '/shop' },
      { label: 'Flash Deals', to: '/shop?deal=flash' },
      { label: 'New Arrivals', to: '/shop?deal=new' },
      { label: 'Best Sellers', to: '/shop?deal=best' },
    ],
  },
  {
    title: 'Customer Care',
    links: [
      { label: 'Help Center', to: '#' },
      { label: 'Track Your Order', to: '#' },
      { label: 'Returns & Refunds', to: '#' },
      { label: 'Shipping Information', to: '#' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About Us', to: '#' },
      { label: 'Careers', to: '#' },
      { label: 'Privacy Policy', to: '#' },
      { label: 'Terms & Conditions', to: '#' },
    ],
  },
];

export const paymentMethods = ['bKash', 'Nagad', 'Rocket', 'VISA', 'Mastercard', 'AMEX', 'COD'];
