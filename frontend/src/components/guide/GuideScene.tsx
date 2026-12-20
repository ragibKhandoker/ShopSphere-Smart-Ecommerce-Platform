import {
  Armchair,
  BadgeCheck,
  Banknote,
  Bell,
  Camera,
  Check,
  Headphones,
  Heart,
  ImagePlus,
  Laptop,
  Lamp,
  MailCheck,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  PackageCheck,
  Plus,
  Search,
  Shirt,
  ShoppingCart,
  Star,
  Store,
  TicketPercent,
  TriangleAlert,
  Truck,
  UserRound,
  Watch,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { CustomerGuideStep, GuideStep, GuideType, SellerGuideStep } from '../../types/guide.ts';

// The pictures of the guides: small drawings of the real pages, made of boxes and the site's icons, so they follow
// the theme and weigh nothing. Decoration only: the text next to them says it all.

const Window = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="scene-window">
    <div className="scene-window__bar">
      <i />
      <i />
      <i />
      <span>{title}</span>
    </div>
    <div className="scene-window__body">{children}</div>
  </div>
);
const Float = ({ icon: Icon, tone = 'primary', children }: { icon: LucideIcon; tone?: 'primary' | 'accent' | 'good'; children: ReactNode }) => (
  <div className={`scene-float scene-float--${tone}`}>
    <Icon size={18} />
    <span>{children}</span>
  </div>
);
const Field = ({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) => (
  <div className="scene-field">
    <Icon size={15} /> {children}
  </div>
);
const Button = ({ children }: { children: ReactNode }) => <div className="scene-button">{children}</div>;
const Photo = ({ icon: Icon, tone = 1 }: { icon: LucideIcon; tone?: 1 | 2 | 3 }) => (
  <div className={`scene-photo scene-photo--${tone}`}>
    <Icon size={26} />
  </div>
);
const Tile = ({ icon, tone, price, saved }: { icon: LucideIcon; tone?: 1 | 2 | 3; price: string; saved?: boolean }) => (
  <div className="scene-tile">
    <Photo icon={icon} tone={tone} />
    <b>{price}</b>
    {saved !== undefined && <Heart size={15} className={saved ? 'is-saved' : ''} />}
  </div>
);
const Row = ({ icon, tone, name, end }: { icon: LucideIcon; tone?: 1 | 2 | 3; name: string; end: ReactNode }) => (
  <div className="scene-row">
    <Photo icon={icon} tone={tone} />
    <span>{name}</span>
    {end}
  </div>
);
const Pill = ({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'info'; children: ReactNode }) => <em className={`scene-pill scene-pill--${tone}`}>{children}</em>;
const Sum = ({ label, value, total }: { label: string; value: string; total?: boolean }) => (
  <div className={`scene-sum ${total ? 'is-total' : ''}`}>
    <span>{label}</span>
    <b>{value}</b>
  </div>
);
const Stars = () => (
  <div className="scene-stars">
    {[1, 2, 3, 4, 5].map((n) => (
      <Star key={n} size={22} />
    ))}
  </div>
);
const Track = ({ steps, at }: { steps: [LucideIcon, string][]; at: number }) => (
  <div className="scene-track">
    {steps.map(([Icon, label], i) => (
      <div key={label} className={i <= at ? 'is-reached' : ''}>
        <i>
          <Icon size={16} />
        </i>
        {label}
      </div>
    ))}
  </div>
);

const CUSTOMER: Record<CustomerGuideStep, ReactNode> = {
  account: (
    <>
      <Window title="Create your account">
        <Field icon={UserRound}>Nadia Islam</Field>
        <Field icon={MailCheck}>nadia@example.com</Field>
        <div className="scene-code">
          {['4', '8', '1', '5', '0', '2'].map((d, i) => (
            <b key={i}>{d}</b>
          ))}
        </div>
        <Button>Verify email</Button>
      </Window>
      <Float icon={TicketPercent} tone="accent">
        Welcome coupon
      </Float>
    </>
  ),
  discover: (
    <>
      <Window title="Shop">
        <Field icon={Search}>headphones</Field>
        <div className="scene-tiles">
          <Tile icon={Headphones} price="৳2,450" />
          <Tile icon={Watch} tone={2} price="৳3,900" />
          <Tile icon={Shirt} tone={3} price="৳850" />
        </div>
        <div className="scene-chips">
          <span>Brand</span>
          <span>Price</span>
          <span>4 stars +</span>
        </div>
      </Window>
      <Float icon={Star} tone="accent">
        Top rated
      </Float>
    </>
  ),
  wishlist: (
    <>
      <Window title="My wishlist">
        <div className="scene-tiles">
          <Tile icon={Armchair} tone={2} price="৳7,200" saved />
          <Tile icon={Lamp} tone={3} price="৳1,150" saved />
          <Tile icon={Laptop} price="৳62,000" saved={false} />
        </div>
      </Window>
      <Float icon={Bell} tone="good">
        Price dropped
      </Float>
    </>
  ),
  cart: (
    <>
      <Window title="Shopping cart">
        {(
          [
            [Headphones, 1, 'Headphones', 1],
            [Shirt, 3, 'Cotton shirt', 2],
          ] as const
        ).map(([icon, tone, name, n]) => (
          <Row
            key={name}
            icon={icon}
            tone={tone}
            name={name}
            end={
              <div className="scene-qty">
                <Minus size={12} /> {n} <Plus size={12} />
              </div>
            }
          />
        ))}
        <Sum label="Subtotal" value="৳4,150" total />
      </Window>
      <Float icon={ShoppingCart}>3 items</Float>
    </>
  ),
  checkout: (
    <>
      <Window title="Checkout">
        <Field icon={MapPin}>House 12, Road 5, Dhaka</Field>
        <Sum label="Products" value="৳4,150" />
        <Sum label="Coupon" value="−৳415" />
        <Sum label="Delivery" value="Free" />
        <Sum label="Total" value="৳3,735" total />
        <Button>Place order</Button>
      </Window>
      <Float icon={TicketPercent} tone="accent">
        Coupon applied
      </Float>
    </>
  ),
  payment: (
    <>
      <Window title="Payment">
        <div className="scene-pay">
          <Banknote size={30} />
          <span>
            <b>Cash on Delivery</b>
            Pay when it arrives
          </span>
          <Check size={18} />
        </div>
        <Sum label="To pay" value="৳3,735" total />
      </Window>
      <Float icon={BadgeCheck} tone="good">
        Payment received
      </Float>
    </>
  ),
  track: (
    <>
      <Window title="My order">
        <Track
          at={2}
          steps={[
            [Check, 'Confirmed'],
            [Package, 'Packed'],
            [Truck, 'Shipped'],
            [PackageCheck, 'Delivered'],
          ]}
        />
        <Field icon={Truck}>Tracking number added</Field>
      </Window>
      <Float icon={Bell}>On its way!</Float>
    </>
  ),
  feedback: (
    <>
      <Window title="Your review">
        <Row icon={Headphones} name="Headphones" end={<Pill tone="good">Delivered</Pill>} />
        <Stars />
        <Field icon={MessageCircle}>Great sound, fast delivery!</Field>
        <Button>Post review</Button>
      </Window>
      <Float icon={Star} tone="accent">
        Thank you!
      </Float>
    </>
  ),
};

const SELLER: Record<SellerGuideStep, ReactNode> = {
  account: (
    <>
      <Window title="Become a seller">
        <Field icon={Store}>Gadget House</Field>
        <Field icon={MailCheck}>shop@example.com</Field>
        <div className="scene-chips">
          <span className="is-on">Individual</span>
          <span>Registered business</span>
        </div>
        <Button>Open my shop</Button>
      </Window>
      <Float icon={BadgeCheck} tone="good">
        Shop approved
      </Float>
    </>
  ),
  profile: (
    <>
      <Window title="Gadget House">
        <div className="scene-banner">
          <span>
            <Store size={26} />
          </span>
        </div>
        <div className="scene-lines">
          <i />
          <i />
        </div>
        <div className="scene-chips">
          <span>Dhanmondi, Dhaka</span>
          <span>Electronics</span>
        </div>
      </Window>
      <Float icon={Camera}>Logo added</Float>
    </>
  ),
  products: (
    <>
      <Window title="Add a new product">
        <div className="scene-upload">
          <ImagePlus size={28} />
          <div>
            <Field icon={Headphones}>Headphones</Field>
            <div className="scene-pair">
              <span>৳2,450</span>
              <span>25 pieces</span>
            </div>
          </div>
        </div>
        <Button>Publish product</Button>
      </Window>
      <Float icon={Check} tone="good">
        Live in the shop
      </Float>
    </>
  ),
  inventory: (
    <>
      <Window title="Inventory">
        <Row icon={Headphones} name="Headphones" end={<Pill tone="good">25 left</Pill>} />
        <Row icon={Watch} tone={2} name="Smart watch" end={<Pill tone="warn">3 left</Pill>} />
        <Row icon={Lamp} tone={3} name="Desk lamp" end={<Pill tone="bad">Sold out</Pill>} />
      </Window>
      <Float icon={TriangleAlert} tone="accent">
        Time to restock
      </Float>
    </>
  ),
  orders: (
    <>
      <Window title="Shop orders">
        <Row icon={Headphones} name="1 × Headphones" end={<Pill tone="info">New</Pill>} />
        <Row icon={Watch} tone={2} name="2 × Smart watch" end={<Pill tone="warn">Processing</Pill>} />
        <Button>Confirm order</Button>
      </Window>
      <Float icon={Bell}>New order!</Float>
    </>
  ),
  shipping: (
    <>
      <Window title="Ship the order">
        <Track
          at={1}
          steps={[
            [Package, 'Packed'],
            [Truck, 'Shipped'],
            [MapPin, 'Out for delivery'],
            [PackageCheck, 'Delivered'],
          ]}
        />
        <Field icon={Truck}>Courier and tracking number</Field>
      </Window>
      <Float icon={Bell} tone="good">
        Customer informed
      </Float>
    </>
  ),
  performance: (
    <>
      <Window title="Seller Center">
        <div className="scene-pair scene-pair--stats">
          <span>
            Revenue<b>৳48,200</b>
          </span>
          <span>
            Orders<b>36</b>
          </span>
        </div>
        <div className="scene-chart">
          {[34, 52, 44, 68, 60, 86, 100].map((h, i) => (
            <i key={i} style={{ height: `${h}%` }} />
          ))}
        </div>
      </Window>
      <Float icon={PackageCheck} tone="good">
        Units sold: 51
      </Float>
    </>
  ),
  reputation: (
    <>
      <Window title="Customer reviews">
        <Stars />
        <Field icon={MessageCircle}>Fast reply, great shop!</Field>
        <Field icon={MessageCircle}>Exactly as described.</Field>
      </Window>
      <Float icon={Heart} tone="accent">
        New follower
      </Float>
    </>
  ),
};

const SCENES: Record<GuideType, Partial<Record<GuideStep, ReactNode>>> = { customer: CUSTOMER, seller: SELLER };

export default function GuideScene({ guide, step }: { guide: GuideType; step: GuideStep }) {
  return (
    <div className={`scene scene--${guide}`} aria-hidden="true">
      {SCENES[guide][step]}
    </div>
  );
}
