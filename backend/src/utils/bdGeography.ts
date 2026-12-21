// Bangladesh's 8 divisions and 64 districts (zilas), for Order Locations analytics (docs/SELLER_ANALYTICS.md).
//
// Addresses on ShopSphere have no division and no coordinates: only country, "State / District", city and postcode,
// all typed by the customer. The district is recognised from the State / District field (or, failing that, the city)
// by its official name or a common spelling, and the division follows from it. The point on the map is the district's
// headquarters town: the analytics show where orders come from district by district, never a customer's own place.

export interface District {
  name: string;
  division: string;
  /** District headquarters, WGS84. */
  lat: number;
  lng: number;
  /** Other spellings people type, lower case. */
  aka?: string[];
}

export const BD_DIVISIONS = ['Barishal', 'Chattogram', 'Dhaka', 'Khulna', 'Mymensingh', 'Rajshahi', 'Rangpur', 'Sylhet'] as const;

export const BD_DISTRICTS: District[] = [
  // Dhaka
  { name: 'Dhaka', division: 'Dhaka', lat: 23.8103, lng: 90.4125, aka: ['dacca'] },
  { name: 'Gazipur', division: 'Dhaka', lat: 23.9999, lng: 90.4203 },
  { name: 'Narayanganj', division: 'Dhaka', lat: 23.6238, lng: 90.5 },
  { name: 'Narsingdi', division: 'Dhaka', lat: 23.9322, lng: 90.7151, aka: ['narshingdi', 'narsinghdi'] },
  { name: 'Manikganj', division: 'Dhaka', lat: 23.8617, lng: 90.0003 },
  { name: 'Munshiganj', division: 'Dhaka', lat: 23.5422, lng: 90.5305 },
  { name: 'Tangail', division: 'Dhaka', lat: 24.2513, lng: 89.9167 },
  { name: 'Kishoreganj', division: 'Dhaka', lat: 24.4449, lng: 90.7766, aka: ['kishorganj'] },
  { name: 'Faridpur', division: 'Dhaka', lat: 23.6071, lng: 89.8429 },
  { name: 'Gopalganj', division: 'Dhaka', lat: 23.005, lng: 89.8266 },
  { name: 'Madaripur', division: 'Dhaka', lat: 23.1641, lng: 90.1897 },
  { name: 'Rajbari', division: 'Dhaka', lat: 23.7574, lng: 89.6444 },
  { name: 'Shariatpur', division: 'Dhaka', lat: 23.2423, lng: 90.4348 },
  // Mymensingh
  { name: 'Mymensingh', division: 'Mymensingh', lat: 24.7471, lng: 90.4203, aka: ['mymenshingh'] },
  { name: 'Jamalpur', division: 'Mymensingh', lat: 24.9375, lng: 89.9372 },
  { name: 'Netrokona', division: 'Mymensingh', lat: 24.8709, lng: 90.7279, aka: ['netrakona'] },
  { name: 'Sherpur', division: 'Mymensingh', lat: 25.0205, lng: 90.0153 },
  // Chattogram
  { name: 'Chattogram', division: 'Chattogram', lat: 22.3569, lng: 91.7832, aka: ['chittagong', 'ctg'] },
  { name: "Cox's Bazar", division: 'Chattogram', lat: 21.4272, lng: 92.0058, aka: ['coxs bazar', 'cox bazar', 'coxsbazar', 'coxbazar'] },
  { name: 'Cumilla', division: 'Chattogram', lat: 23.4607, lng: 91.1809, aka: ['comilla'] },
  { name: 'Brahmanbaria', division: 'Chattogram', lat: 23.9571, lng: 91.1119, aka: ['b baria', 'bbaria'] },
  { name: 'Chandpur', division: 'Chattogram', lat: 23.2333, lng: 90.6713 },
  { name: 'Feni', division: 'Chattogram', lat: 23.0159, lng: 91.3976 },
  { name: 'Lakshmipur', division: 'Chattogram', lat: 22.9447, lng: 90.8282, aka: ['laxmipur', 'lakshipur'] },
  { name: 'Noakhali', division: 'Chattogram', lat: 22.8696, lng: 91.0995 },
  { name: 'Khagrachhari', division: 'Chattogram', lat: 23.1193, lng: 91.9847, aka: ['khagrachari'] },
  { name: 'Rangamati', division: 'Chattogram', lat: 22.6533, lng: 92.175 },
  { name: 'Bandarban', division: 'Chattogram', lat: 22.1953, lng: 92.2184 },
  // Sylhet
  { name: 'Sylhet', division: 'Sylhet', lat: 24.8949, lng: 91.8687 },
  { name: 'Moulvibazar', division: 'Sylhet', lat: 24.4829, lng: 91.7774, aka: ['maulvibazar', 'moulvi bazar'] },
  { name: 'Habiganj', division: 'Sylhet', lat: 24.3745, lng: 91.4155, aka: ['hobiganj'] },
  { name: 'Sunamganj', division: 'Sylhet', lat: 25.0658, lng: 91.395 },
  // Rajshahi
  { name: 'Rajshahi', division: 'Rajshahi', lat: 24.3745, lng: 88.6042 },
  { name: 'Bogura', division: 'Rajshahi', lat: 24.8465, lng: 89.3773, aka: ['bogra'] },
  { name: 'Pabna', division: 'Rajshahi', lat: 24.0064, lng: 89.2372 },
  { name: 'Sirajganj', division: 'Rajshahi', lat: 24.4534, lng: 89.7007, aka: ['serajganj'] },
  { name: 'Natore', division: 'Rajshahi', lat: 24.4206, lng: 89.0003 },
  { name: 'Naogaon', division: 'Rajshahi', lat: 24.7936, lng: 88.9318 },
  { name: 'Chapainawabganj', division: 'Rajshahi', lat: 24.5965, lng: 88.2776, aka: ['chapai nawabganj', 'nawabganj', 'chapai'] },
  { name: 'Joypurhat', division: 'Rajshahi', lat: 25.0968, lng: 89.0227, aka: ['jaipurhat'] },
  // Rangpur
  { name: 'Rangpur', division: 'Rangpur', lat: 25.7439, lng: 89.2752 },
  { name: 'Dinajpur', division: 'Rangpur', lat: 25.6217, lng: 88.6354 },
  { name: 'Kurigram', division: 'Rangpur', lat: 25.8072, lng: 89.6295 },
  { name: 'Gaibandha', division: 'Rangpur', lat: 25.3288, lng: 89.5287 },
  { name: 'Lalmonirhat', division: 'Rangpur', lat: 25.9923, lng: 89.2847 },
  { name: 'Nilphamari', division: 'Rangpur', lat: 25.931, lng: 88.856 },
  { name: 'Panchagarh', division: 'Rangpur', lat: 26.3411, lng: 88.5542, aka: ['panchagar'] },
  { name: 'Thakurgaon', division: 'Rangpur', lat: 26.0336, lng: 88.4616 },
  // Khulna
  { name: 'Khulna', division: 'Khulna', lat: 22.8456, lng: 89.5403 },
  { name: 'Jashore', division: 'Khulna', lat: 23.1664, lng: 89.2081, aka: ['jessore'] },
  { name: 'Satkhira', division: 'Khulna', lat: 22.7185, lng: 89.0705 },
  { name: 'Bagerhat', division: 'Khulna', lat: 22.6516, lng: 89.7859 },
  { name: 'Narail', division: 'Khulna', lat: 23.1725, lng: 89.5126 },
  { name: 'Magura', division: 'Khulna', lat: 23.4873, lng: 89.4199 },
  { name: 'Jhenaidah', division: 'Khulna', lat: 23.545, lng: 89.1726, aka: ['jhenidah', 'jhenaidaha'] },
  { name: 'Kushtia', division: 'Khulna', lat: 23.9013, lng: 89.1205 },
  { name: 'Chuadanga', division: 'Khulna', lat: 23.6402, lng: 88.8418 },
  { name: 'Meherpur', division: 'Khulna', lat: 23.7622, lng: 88.6318 },
  // Barishal
  { name: 'Barishal', division: 'Barishal', lat: 22.701, lng: 90.3535, aka: ['barisal'] },
  { name: 'Patuakhali', division: 'Barishal', lat: 22.3596, lng: 90.3299 },
  { name: 'Bhola', division: 'Barishal', lat: 22.6859, lng: 90.6482 },
  { name: 'Pirojpur', division: 'Barishal', lat: 22.5841, lng: 89.972 },
  { name: 'Barguna', division: 'Barishal', lat: 22.0953, lng: 90.1121 },
  { name: 'Jhalokati', division: 'Barishal', lat: 22.6406, lng: 90.1987, aka: ['jhalakathi', 'jhalokathi'] },
];

/** "Cox's Bazar Sadar", "DHAKA division", " Bogra  " → comparable words. */
export const placeKey = (text: unknown) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/[’'`.]/g, '')
    .replace(/[^a-z0-9\u0980-\u09ff]+/g, ' ')
    .replace(/\b(division|district|zila|zilla|sadar|city|city corporation)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const BY_KEY = new Map<string, District>();
for (const d of BD_DISTRICTS) for (const k of [d.name, ...(d.aka ?? [])]) BY_KEY.set(placeKey(k), d);

/** The district a typed place name means, if it is one. */
export const districtOf = (text: unknown): District | null => BY_KEY.get(placeKey(text)) ?? null;

const BANGLADESH = new Set(['bangladesh', 'bd', 'bgd', 'বাংলাদেশ']);
export const isBangladesh = (country: unknown) => BANGLADESH.has(placeKey(country)) || placeKey(country) === '';
