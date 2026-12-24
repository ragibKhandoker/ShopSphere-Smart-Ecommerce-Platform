import type { User } from '../types/account.ts';

/** The toast after a sign-in, as arguments for notify(). */
export const signInGreeting = (user: User): [message: string, options: { title: string }] => {
  const first = user.name.split(' ')[0];
  if (user.role === 'admin') return [`Welcome back, ${first}! Opening your admin dashboard.`, { title: 'Signed in as admin' }];
  if (user.role === 'seller') return [`Welcome back, ${first}! Opening your Seller Center.`, { title: 'Signed in successfully' }];
  return [`Welcome back, ${first}! Good to see you again.`, { title: 'Signed in successfully' }];
};

/** After signing up as a seller: the shop comes next. */
export const newSellerGreeting = (user: User): [message: string, options: { title: string }] => [
  `Welcome, ${user.name.split(' ')[0]}! Set up your shop next, and we’ll review it.`,
  { title: 'Seller account created' },
];
