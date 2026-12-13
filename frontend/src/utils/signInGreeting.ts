import type { SignInType, User } from '../types/account.ts';

/** The toast after a sign-in, as arguments for notify(). `type`: the option chosen on the form. */
export const signInGreeting = (user: User, type: SignInType): [message: string, options: { title: string; variant?: 'info' }] => {
  const first = user.name.split(' ')[0];
  if (user.role === 'admin') return [`Welcome back, ${first}! Opening your admin dashboard.`, { title: 'Signed in as admin' }];
  if (type === 'seller' && user.role !== 'seller') {
    // Signed in on the seller tab with a shopping account: say so instead of failing.
    return [
      `You’re signed in with your shopping account, ${first}. To sell, open a seller account with another email.`,
      { title: 'This isn’t a seller account', variant: 'info' },
    ];
  }
  if (user.role === 'seller') return [`Welcome back, ${first}! Opening your Seller Center.`, { title: 'Signed in successfully' }];
  return [`Welcome back, ${first}! Good to see you again.`, { title: 'Signed in successfully' }];
};
