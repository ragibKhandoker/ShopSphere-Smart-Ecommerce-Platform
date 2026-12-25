/**
 * How much cheaper `price` is than `regular`, in whole percent. 0 when it isn't cheaper (or by less than half a
 * percent). Never 100 for something that still costs money.
 */
export const percentOff = (regular: number, price: number) => {
  if (!(regular > 0 && price < regular)) return 0;
  const off = Math.round(((regular - price) / regular) * 100);
  return price > 0 ? Math.min(99, off) : off;
};
