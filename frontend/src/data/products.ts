// Demo data for the home page. Images are served by dummyjson.com's CDN.
// Replace with data from the ShopSphere backend once the products API exists.

export type Product = {
  id: string;
  title: string;
  brand: string;
  price: number;
  oldPrice: number;
  discount: number;
  rating: number;
  reviews: number;
  image: string;
};

export type Category = {
  id: string;
  name: string;
  icon: string;
  tint: string;
};

export type Banner = {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  cta: string;
  background: string;
  accent: string;
  image: string;
};

const img = (path: string) =>
  `https://cdn.dummyjson.com/product-images/${path}/thumbnail.webp`;

export const categories: Category[] = [
  {id: 'phones', name: 'Phones', icon: '📱', tint: '#EEF2FF'},
  {id: 'laptops', name: 'Laptops', icon: '💻', tint: '#ECFDF5'},
  {id: 'fashion', name: 'Fashion', icon: '👕', tint: '#FFF7ED'},
  {id: 'shoes', name: 'Shoes', icon: '👟', tint: '#FEF2F2'},
  {id: 'watches', name: 'Watches', icon: '⌚', tint: '#F0F9FF'},
  {id: 'beauty', name: 'Beauty', icon: '💄', tint: '#FDF2F8'},
  {id: 'audio', name: 'Audio', icon: '🎧', tint: '#F5F3FF'},
  {id: 'home', name: 'Home', icon: '🛋️', tint: '#FEFCE8'},
];

export const banners: Banner[] = [
  {
    id: 'b1',
    tag: 'MEGA SALE',
    title: 'Up to 50% Off\nSmartphones',
    subtitle: 'Latest flagships, best prices',
    cta: 'Shop Now',
    background: '#5B3DF5',
    accent: '#7C5CFF',
    image: img('smartphones/iphone-13-pro'),
  },
  {
    id: 'b2',
    tag: 'NEW ARRIVAL',
    title: 'Step Up Your\nSneaker Game',
    subtitle: 'Fresh drops every week',
    cta: 'Explore',
    background: '#FF6B35',
    accent: '#FF8A5C',
    image: img('mens-shoes/nike-air-jordan-1-red-and-black'),
  },
  {
    id: 'b3',
    tag: 'PREMIUM AUDIO',
    title: 'Hear Every\nDetail',
    subtitle: 'Free delivery on headphones',
    cta: 'Buy Now',
    background: '#0F766E',
    accent: '#14B8A6',
    image: img('mobile-accessories/apple-airpods-max-silver'),
  },
];

export const flashSaleProducts: Product[] = [
  {
    id: '7',
    title: 'Chanel Coco Noir Eau De Parfum',
    brand: 'Chanel',
    price: 15860,
    oldPrice: 19000,
    discount: 17,
    rating: 4.3,
    reviews: 214,
    image: img('fragrances/chanel-coco-noir-eau-de'),
  },
  {
    id: '101',
    title: 'Apple AirPods Max Silver',
    brand: 'Apple',
    price: 67100,
    oldPrice: 77730,
    discount: 14,
    rating: 4.6,
    reviews: 892,
    image: img('mobile-accessories/apple-airpods-max-silver'),
  },
  {
    id: '106',
    title: 'Apple Watch Series 4 Gold',
    brand: 'Apple',
    price: 42700,
    oldPrice: 48530,
    discount: 12,
    rating: 4.4,
    reviews: 536,
    image: img('mobile-accessories/apple-watch-series-4-gold'),
  },
  {
    id: '82',
    title: 'Dell XPS 13 9300 Laptop',
    brand: 'Dell',
    price: 183000,
    oldPrice: 207690,
    discount: 12,
    rating: 4.5,
    reviews: 321,
    image: img('laptops/new-dell-xps-13-9300-laptop'),
  },
];

export const popularProducts: Product[] = [
  {
    id: '123',
    title: 'iPhone 13 Pro',
    brand: 'Apple',
    price: 134200,
    oldPrice: 148070,
    discount: 9,
    rating: 4.8,
    reviews: 1240,
    image: img('smartphones/iphone-13-pro'),
  },
  {
    id: '133',
    title: 'Samsung Galaxy S10',
    brand: 'Samsung',
    price: 85400,
    oldPrice: 90460,
    discount: 6,
    rating: 4.5,
    reviews: 978,
    image: img('smartphones/samsung-galaxy-s10'),
  },
  {
    id: '78',
    title: 'MacBook Pro 14" Space Grey',
    brand: 'Apple',
    price: 244000,
    oldPrice: 256010,
    discount: 5,
    rating: 4.9,
    reviews: 642,
    image: img('laptops/apple-macbook-pro-14-inch-space-grey'),
  },
  {
    id: '88',
    title: 'Nike Air Jordan 1 Red & Black',
    brand: 'Nike',
    price: 18300,
    oldPrice: 19090,
    discount: 4,
    rating: 4.8,
    reviews: 1530,
    image: img('mens-shoes/nike-air-jordan-1-red-and-black'),
  },
  {
    id: '90',
    title: 'Puma Future Rider Trainers',
    brand: 'Puma',
    price: 10980,
    oldPrice: 11460,
    discount: 4,
    rating: 4.7,
    reviews: 410,
    image: img('mens-shoes/puma-future-rider-trainers'),
  },
  {
    id: '93',
    title: 'Brown Leather Belt Watch',
    brand: 'Fossil',
    price: 10980,
    oldPrice: 11680,
    discount: 6,
    rating: 4.2,
    reviews: 287,
    image: img('mens-watches/brown-leather-belt-watch'),
  },
  {
    id: '107',
    title: 'Beats Flex Wireless Earphones',
    brand: 'Beats',
    price: 6100,
    oldPrice: 6470,
    discount: 6,
    rating: 4.4,
    reviews: 765,
    image: img('mobile-accessories/beats-flex-wireless-earphones'),
  },
  {
    id: '154',
    title: 'Black Sun Glasses',
    brand: 'Ray-Ban',
    price: 3660,
    oldPrice: 3850,
    discount: 5,
    rating: 4.4,
    reviews: 198,
    image: img('sunglasses/black-sun-glasses'),
  },
];
