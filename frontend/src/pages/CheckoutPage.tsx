import { AlertCircle, Banknote, Loader2, Lock, MapPin, NotebookPen, Plus, ShoppingBag } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { accountApi } from '../api/accountApi.ts';
import { ApiError } from '../api/client.ts';
import { campaignApi } from '../api/campaignApi.ts';
import { couponApi } from '../api/couponApi.ts';
import type { CartLinePrice } from '../types/campaign.ts';
import { ordersApi } from '../api/ordersApi.ts';
import AddressForm, { emptyAddress } from '../components/account/AddressForm.tsx';
import SellerNoteField from '../components/checkout/SellerNoteField.tsx';
import CouponAppliedSummary from '../components/coupon/CouponAppliedSummary.tsx';
import CouponInput from '../components/coupon/CouponInput.tsx';
import SavedProductAlerts from '../components/alerts/SavedProductAlerts.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import { dropSince } from '../hooks/useCartPrices.ts';
import type { Address, AddressInput } from '../types/account.ts';
import type { Coupon, CouponQuote } from '../types/coupon.ts';
import { toast } from '../utils/toast.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { MAX_ITEM_QTY } from '../utils/cart.ts';
import { checkoutCode, orderNote } from '../utils/checkoutDraft.ts';
import { formatPrice } from '../utils/format.js';
import { fixedImg } from '../utils/image.js';
import { trackStep } from '../monitoring/sentry.ts';

// Same rules as the backend (models/Order.ts); the server recalculates everything anyway.
const FREE_SHIPPING_MIN = 999;
const SHIPPING_FEE = 60;

/** Random id for one order attempt. (crypto.randomUUID only exists on https and localhost.) */
const newRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

// /checkout: pick a saved delivery address, pay with cash on delivery, leave a note, apply a coupon and place
// the order (POST /api/v1/orders). The server works out every price again; if the total isn't what is shown here,
// it refuses the order and the new total is shown first.
export default function CheckoutPage() {
  const { user } = useAuth();
  const { cart, cartCount, subtotal, clearCart, updatePrices, setCartOpen } = useShop();
  const navigate = useNavigate();

  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [addressId, setAddressId] = useState('');
  const [adding, setAdding] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState('');
  const lastRequest = useRef({ id: '', contents: '' });

  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [quote, setQuote] = useState<CouponQuote | null>(null);
  const [couponError, setCouponError] = useState('');
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  const [removedCoupon, setRemovedCoupon] = useState(false);
  const couponCheck = useRef(0);

  const userId = user?.id ?? '';
  // The code that was applied before the page was reloaded; '' once the visitor does something with the codes.
  const [restored, setRestored] = useState(() => checkoutCode.read(userId));
  const [note, setNote] = useState(() => orderNote.read(userId));
  const [noteError, setNoteError] = useState('');
  const noteField = useRef<HTMLTextAreaElement>(null);
  const writeNote = (text: string) => {
    setNote(text);
    setNoteError('');
    orderNote.save(userId, text);
  };

  useEffect(() => {
    document.title = 'Checkout | ShopSphere';
    setCartOpen(false);
    // The trail sent with an error report, if one follows (docs/MONITORING.md).
    trackStep('checkout', 'Started checkout');
    accountApi
      .getAddresses()
      .then((res) => {
        setAddresses(res.addresses);
        setAddressId(res.addresses.find((a) => a.isDefault)?.id ?? res.addresses[0]?.id ?? '');
        if (res.addresses.length === 0) setAdding(true);
      })
      .catch((err) => setLoadError(readApiError(err).message));
    // Only suggestions: without them a code can still be typed in.
    couponApi
      .mine()
      .then((res) => setCoupons(res.coupons.filter((c) => c.state === 'active')))
      .catch(() => {});
  }, [setCartOpen]);

  // ---------- Coupon: the server says what it takes off ----------
  const items = cart.map((i) => ({ productId: i.id, quantity: i.qty }));
  const itemsKey = JSON.stringify(items);

  const applyCoupon = useCallback(
    async (code: string) => {
      const check = ++couponCheck.current;
      setCheckingCoupon(true);
      setCouponError('');
      try {
        const next = await couponApi.validate(code, JSON.parse(itemsKey));
        if (check !== couponCheck.current) return;
        updatePrices(next.prices);
        setQuote(next);
        checkoutCode.save(userId, next.coupon.code);
      } catch (err) {
        if (check !== couponCheck.current) return;
        setQuote(null);
        setCouponError(readApiError(err).message);
        // Refused. (After a lost connection, reloading the page tries it again.)
        if (err instanceof ApiError && err.code?.startsWith('COUPON_')) checkoutCode.save(userId, '');
      } finally {
        if (check === couponCheck.current) setCheckingCoupon(false);
      }
    },
    [itemsKey, updatePrices, userId],
  );

  const removeCoupon = () => {
    couponCheck.current++; // an answer still on its way is ignored
    setCheckingCoupon(false);
    setQuote(null);
    setCouponError('');
    checkoutCode.save(userId, '');
  };

  // Once, when the page opens: the server works the discount of the kept code out again.
  useEffect(() => {
    if (restored && itemsKey !== '[]') applyCoupon(restored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The cart can change here (in the cart drawer): the discount is then worked out again.
  const quotedFor = useRef(itemsKey);
  useEffect(() => {
    if (quotedFor.current === itemsKey) return;
    quotedFor.current = itemsKey;
    if (quote && itemsKey !== '[]') applyCoupon(quote.coupon.code);
  }, [itemsKey, quote, applyCoupon]);

  // ---------- Prices now: campaign prices start and end, so the server says what each line costs ----------
  const [linePrices, setLinePrices] = useState<Map<string, CartLinePrice>>(new Map());
  const [priceNotes, setPriceNotes] = useState<string[]>([]);
  const cartRef = useRef(cart);
  cartRef.current = cart;
  useEffect(() => {
    if (itemsKey === '[]') return;
    let gone = false;
    campaignApi
      .cartPrices(JSON.parse(itemsKey))
      .then((res) => {
        if (gone) return;
        const byId = new Map(res.prices.map((p) => [p.productId, p]));
        // Tell the customer what changed since the products went in the cart (a sale started, ended or sold out).
        const notes = cartRef.current.flatMap((item) => {
          const now = byId.get(item.id);
          if (!now || Math.abs(now.price - item.price) < 0.01) return [];
          if (now.price > item.price) {
            const why = now.campaign?.soldOut ? 'the sale stock is gone' : now.campaign && now.campaignAllowance === 0 ? 'you’ve reached the sale limit' : 'the sale price no longer applies';
            return [`“${item.title}” is now ${formatPrice(now.price)}: ${why}.`];
          }
          return [`“${item.title}” is now ${formatPrice(now.price)}${now.campaign ? ` in ${now.campaign.name}` : ''}.`];
        });
        setPriceNotes(notes);
        setLinePrices(byId);
        updatePrices(res.prices.map(({ productId, price, stock }) => ({ productId, price, stock })));
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [itemsKey, updatePrices]);

  const freeByCoupon = Boolean(quote?.shippingDiscount) && subtotal < FREE_SHIPPING_MIN;
  const shipping = subtotal >= FREE_SHIPPING_MIN || freeByCoupon ? 0 : SHIPPING_FEE;
  const discount = Math.min(quote?.discount ?? 0, subtotal);
  const total = subtotal - discount + shipping;
  const tooMany = cart.find((i) => i.qty > MAX_ITEM_QTY);

  const saveAddress = async (data: AddressInput) => {
    try {
      const res = await accountApi.addAddress(data);
      setAddresses(res.addresses);
      setAddressId(res.address.id);
      setAdding(false);
      return null;
    } catch (err) {
      return readApiError(err);
    }
  };

  const placeOrder = async () => {
    if (placing) return;
    setError('');
    if (!addressId) return setError('Please choose a delivery address.');
    if (tooMany) return setError(`You can order up to ${MAX_ITEM_QTY} of “${tooMany.title}”. Please lower the quantity.`);

    setPlacing(true);
    trackStep('checkout', 'Placing the order', { lines: items.length, coupon: Boolean(quote) });
    try {
      const input = {
        items,
        addressId,
        paymentMethod: 'cod' as const,
        ...(quote && { couponCode: quote.coupon.code }),
        ...(note.trim() && { sellerNote: note }),
        expectedTotal: total,
      };
      // Trying the same order again (the answer got lost on the way) keeps its id, so the server
      // returns the order it already made. A changed cart, address or note is a new order.
      const contents = JSON.stringify(input);
      if (lastRequest.current.contents !== contents) lastRequest.current = { id: newRequestId(), contents };
      const res = await ordersApi.place({ ...input, requestId: lastRequest.current.id });
      orderNote.save(userId, '');
      checkoutCode.save(userId, '');
      clearCart();
      trackStep('order', 'Order placed', { orderId: res.order.id });
      toast.success(`Order #${res.order.orderNumber}. We’ll email you the details.`, { id: 'checkout', title: 'Order placed' });
      navigate(`/my-orders/${res.order.id}`, { replace: true, state: { justPlaced: true } });
    } catch (err) {
      const { message, fields } = readApiError(err);
      // The reason stays above the button; the toast is for when that is off the screen.
      toast.error(message, { id: 'checkout', title: 'Your order wasn’t placed', quiet: true });
      // The coupon was refused after all (used or expired meanwhile): show the price without it.
      if (err instanceof ApiError && err.code?.startsWith('COUPON_')) {
        removeCoupon();
        setCouponError(message);
        setError('Your coupon couldn’t be used, so the total has changed. Please check it and place the order again.');
      } else {
        setError(message);
        if (fields.sellerNote) setNoteError(fields.sellerNote);
        // Show what it costs now; placing the order again accepts that.
        if (err instanceof ApiError && err.code === 'PRICE_CHANGED') {
          if (err.data.prices) updatePrices(err.data.prices);
          if (quote) applyCoupon(quote.coupon.code);
        }
      }
      setPlacing(false);
    }
  };

  if (cart.length === 0) {
    return (
      <div className="container checkout">
        <div className="acc-panel checkout-empty">
          <div className="acc-empty">
            <span className="acc-empty__icon" aria-hidden="true">
              <ShoppingBag size={26} />
            </span>
            <strong>Your cart is empty</strong>
            <p>Add a few products to your cart, then come back here to check out.</p>
            <Link to="/shop" className="btn btn--primary">
              Continue shopping
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container checkout">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <button type="button" className="breadcrumb__btn" onClick={() => setCartOpen(true)}>
          Cart
        </button>
        <span aria-hidden="true">/</span>
        <span>Checkout</span>
      </nav>

      <h1 className="checkout__title">Checkout</h1>

      <div className="checkout__layout">
        <div className="acc-stack">
          {/* ---------- 1. Address ---------- */}
          <section className="acc-panel">
            <header className="acc-panel__head">
              <div>
                <h2>
                  <span className="checkout__step">1</span> Delivery address
                </h2>
                <p>Where should we deliver your order?</p>
              </div>
            </header>
            <div className="acc-panel__body">
              {loadError ? (
                <p className="form-alert form-alert--tight" role="alert">
                  <AlertCircle size={18} /> {loadError}
                </p>
              ) : addresses === null ? (
                <div className="acc-loading">
                  <Loader2 size={18} className="spin" /> Loading your addresses…
                </div>
              ) : (
                <>
                  {addresses.length > 0 && (
                    <div className="checkout-addresses" role="radiogroup" aria-label="Delivery address">
                      {addresses.map((a) => (
                        <label key={a.id} className={`checkout-address ${addressId === a.id ? 'is-selected' : ''}`}>
                          <input
                            type="radio"
                            name="address"
                            value={a.id}
                            checked={addressId === a.id}
                            onChange={() => setAddressId(a.id)}
                          />
                          <span className="checkout-address__body">
                            <strong>
                              {a.fullName}
                              <em>{a.type}</em>
                              {a.isDefault && <em className="is-default">Default</em>}
                            </strong>
                            <span>
                              {a.street}, {a.city}, {a.state} {a.postalCode}, {a.country}
                            </span>
                            <small>{a.phone}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}

                  {adding ? (
                    <AddressForm
                      initial={{ ...emptyAddress(user?.name ?? '', user?.phone ?? ''), isDefault: addresses.length === 0 }}
                      isEdit={false}
                      lockedDefault={addresses.length === 0}
                      onSave={saveAddress}
                      onCancel={() => setAdding(false)}
                    />
                  ) : (
                    <button type="button" className="checkout__add" onClick={() => setAdding(true)}>
                      <Plus size={16} /> Add a new address
                    </button>
                  )}
                </>
              )}
            </div>
          </section>

          {/* ---------- 2. Payment ---------- */}
          <section className="acc-panel">
            <header className="acc-panel__head">
              <div>
                <h2>
                  <span className="checkout__step">2</span> Payment method
                </h2>
                <p>Choose how you’d like to pay.</p>
              </div>
            </header>
            <div className="acc-panel__body">
              <label className="checkout-address is-selected checkout-pay">
                <input type="radio" name="payment" value="cod" checked readOnly />
                <span className="checkout-pay__icon" aria-hidden="true">
                  <Banknote size={20} />
                </span>
                <span className="checkout-address__body">
                  <strong>Cash on Delivery</strong>
                  <small>Pay in cash when your order arrives.</small>
                </span>
              </label>
            </div>
          </section>

          {/* ---------- 3. Note ---------- */}
          <section className="acc-panel">
            <header className="acc-panel__head">
              <div>
                <h2>
                  <span className="checkout__step">3</span> Note to Seller
                </h2>
                <p>Add any special instructions for the seller regarding your order.</p>
              </div>
            </header>
            <div className="acc-panel__body">
              <SellerNoteField value={note} onChange={writeNote} error={noteError} disabled={placing} inputRef={noteField} />
            </div>
          </section>
        </div>

        {/* ---------- Summary ---------- */}
        <aside className="acc-panel checkout-summary" aria-label="Order summary">
          <header className="acc-panel__head">
            <div>
              <h2>Order summary</h2>
              <p>
                {cartCount} {cartCount === 1 ? 'item' : 'items'}
              </p>
            </div>
          </header>
          <div className="acc-panel__body">
            {priceNotes.length > 0 && (
              <div className="form-alert form-alert--tight checkout-price-notes" role="status">
                <AlertCircle size={16} aria-hidden="true" />
                <span>
                  Prices updated: {priceNotes.join(' ')}
                </span>
              </div>
            )}
            <ul className="checkout-items">
              {cart.map((i) => (
                <li key={i.id}>
                  <span className="checkout-items__img">
                    <img {...fixedImg(i.image, 56)} alt="" />
                    <em>{i.qty}</em>
                  </span>
                  <div className="checkout-items__info">
                    <span className="checkout-items__title">{i.title}</span>
                    {(() => {
                      const line = linePrices.get(i.id);
                      const sale = line?.campaign && line.price < line.regularPrice ? line.campaign : null;
                      if (!sale) return null;
                      const tooMany = (sale.remaining !== null && i.qty > sale.remaining) || (line!.campaignAllowance !== null && i.qty > line!.campaignAllowance);
                      return (
                        <small className={`checkout-items__sale ${tooMany ? 'is-warn' : ''}`}>
                          ⚡ {sale.name}: <del>{formatPrice(line!.regularPrice)}</del>
                          {tooMany && ` · only ${Math.min(sale.remaining ?? Infinity, line!.campaignAllowance ?? Infinity)} at this price`}
                        </small>
                      );
                    })()}
                    <SavedProductAlerts price={i.price} priceDrop={dropSince(linePrices.get(i.id), i.addedAt)} left={linePrices.get(i.id)?.lowStock ? linePrices.get(i.id)!.stock : null} />
                  </div>
                  <strong>{formatPrice(i.price * i.qty)}</strong>
                </li>
              ))}
            </ul>

            {quote ? (
              <CouponAppliedSummary
                quote={quote}
                checking={checkingCoupon}
                disabled={placing}
                takeFocus={!restored}
                onRemove={() => {
                  setRestored('');
                  removeCoupon();
                  setRemovedCoupon(true);
                }}
              />
            ) : (
              <CouponInput
                available={coupons}
                subtotal={subtotal}
                checking={checkingCoupon}
                error={couponError}
                disabled={placing}
                autoFocus={removedCoupon}
                onApply={(code) => {
                  setRestored('');
                  applyCoupon(code);
                }}
                onEdit={() => setCouponError('')}
              />
            )}

            <dl className="order-sum">
              <div>
                <dt>Product subtotal</dt>
                <dd>{formatPrice(subtotal)}</dd>
              </div>
              {discount > 0 && (
                <div>
                  <dt>Discount ({quote!.coupon.code})</dt>
                  <dd className="is-discount">−{formatPrice(discount)}</dd>
                </div>
              )}
              <div>
                <dt>Shipping fee{freeByCoupon && ` (${quote!.coupon.code})`}</dt>
                <dd className={shipping ? '' : 'is-free'}>
                  {freeByCoupon && <del>{formatPrice(SHIPPING_FEE)}</del>} {shipping ? formatPrice(shipping) : 'Free'}
                </dd>
              </div>
              {shipping > 0 && (
                <p className="checkout__hint">Add {formatPrice(FREE_SHIPPING_MIN - subtotal)} more for free delivery.</p>
              )}
              <div className="order-sum__total">
                <dt>Total</dt>
                <dd>{formatPrice(total)}</dd>
              </div>
            </dl>

            {note.trim() && (
              <div className="note-preview">
                <header>
                  <NotebookPen size={15} aria-hidden="true" />
                  <strong>Your note to the seller</strong>
                  <button type="button" onClick={() => noteField.current?.focus()} disabled={placing} aria-label="Edit your note to the seller">
                    Edit
                  </button>
                </header>
                <p>{note.trim()}</p>
              </div>
            )}

            {error && (
              <p className="form-alert" role="alert">
                <AlertCircle size={18} /> {error}
              </p>
            )}

            <button
              type="button"
              className="btn btn--primary btn--lg btn--block checkout__place"
              onClick={placeOrder}
              disabled={placing || checkingCoupon || !addressId || adding}
            >
              {placing ? <Loader2 size={18} className="spin" /> : <Lock size={16} />}
              {placing ? 'Placing your order…' : `Place order · ${formatPrice(total)}`}
            </button>
            <p className="checkout__note">
              <MapPin size={13} aria-hidden="true" /> Prices and stock are confirmed when you place the order.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
