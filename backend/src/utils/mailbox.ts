/**
 * The inbox behind an address: "R.Ahmed+shop@googlemail.com" and "rahmed@gmail.com" are one. Only for
 * comparing: emails always go to the address as it was typed.
 */
export const mailbox = (email: string) => {
  const [name, domain = ''] = email.trim().toLowerCase().split('@');
  const plain = name.split('+')[0];
  return domain === 'gmail.com' || domain === 'googlemail.com' ? `${plain.replaceAll('.', '')}@gmail.com` : `${plain}@${domain}`;
};
