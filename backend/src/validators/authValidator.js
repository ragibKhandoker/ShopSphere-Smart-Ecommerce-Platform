// Input validation & sanitising for the auth endpoints.
// Each validator returns { data, errors }: `data` holds only the allowed, cleaned fields,
// `errors` maps field name -> message (empty when the input is valid).

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Bangladeshi mobile numbers: 01XXXXXXXXX, optionally prefixed with +88 / 88.
export const PHONE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;

const str = (v) => (typeof v === 'string' ? v : '');

export const passwordIssues = (password) => {
  const issues = [];
  if (password.length < 8) issues.push('at least 8 characters');
  if (!/[a-z]/.test(password)) issues.push('a lowercase letter');
  if (!/[A-Z]/.test(password)) issues.push('an uppercase letter');
  if (!/\d/.test(password)) issues.push('a number');
  return issues;
};

export const ACCOUNT_TYPES = ['buyer', 'seller'];
const BUSINESS_TYPES = ['individual', 'company'];
// Letters (any language, e.g. Bangla), numbers, spaces and a little punctuation.
const SHOP_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.-]*$/u;

/** "Gadget House BD" -> "gadget-house-bd" (used for the unique shop address). */
export const shopSlug = (name) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** Shop name check, shared by seller sign-up and the shop settings page. Returns an error or ''. */
export const shopNameError = (shopName) => {
  if (!shopName) return 'Shop name is required';
  if (shopName.length < 3 || shopName.length > 50) return 'Shop name must be 3–50 characters';
  if (!SHOP_NAME_RE.test(shopName) || !shopSlug(shopName)) return 'Use letters, numbers, spaces, & . - or \' only';
  return '';
};

export const validateRegister = (body = {}) => {
  const name = str(body.name).trim().replace(/\s+/g, ' ');
  const email = str(body.email).trim().toLowerCase();
  const password = str(body.password);
  const phone = str(body.phone).replace(/[\s-]/g, '');
  const errors = {};

  if (!name) errors.name = 'Full name is required';
  else if (name.length < 2 || name.length > 60) errors.name = 'Full name must be 2–60 characters';
  else if (/[<>{}$]/.test(name)) errors.name = 'Full name contains invalid characters';

  if (!email) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(email) || email.length > 254) errors.email = 'Please enter a valid email address';

  if (!password) errors.password = 'Password is required';
  else if (password.length > 128) errors.password = 'Password must be at most 128 characters';
  else {
    const issues = passwordIssues(password);
    if (issues.length) errors.password = `Password must contain ${issues.join(', ')}`;
  }

  const confirmPassword = str(body.confirmPassword);
  if (!confirmPassword) errors.confirmPassword = 'Please confirm your password';
  else if (confirmPassword !== password) errors.confirmPassword = 'Passwords don’t match';

  // Must be chosen on the form: buyer ("customer" is accepted as the same thing) or seller.
  // Anything else, or nothing, is rejected, never guessed.
  const accountType = body.accountType === 'customer' ? 'buyer' : body.accountType;
  if (!ACCOUNT_TYPES.includes(accountType)) errors.accountType = 'Choose an account type: customer or seller';
  const isSeller = accountType === 'seller';

  if (isSeller && !phone) errors.phone = 'Phone number is required for seller accounts';
  else if (phone && !PHONE_RE.test(phone)) errors.phone = 'Please enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)';

  let seller;
  if (isSeller) {
    const shopName = str(body.shopName).trim().replace(/\s+/g, ' ');
    const businessType = body.businessType === undefined ? 'individual' : body.businessType;
    const shopError = shopNameError(shopName);
    if (shopError) errors.shopName = shopError;
    if (!BUSINESS_TYPES.includes(businessType)) errors.businessType = 'Choose individual or registered business';
    seller = { shopName, slug: shopSlug(shopName), businessType };
  }

  // `role` and any other field from the request body are deliberately ignored:
  // the role comes only from accountType (buyer -> customer, seller -> seller), never admin.
  // confirmPassword was only needed for the check above, so it isn't passed on.
  return { data: { name, email, password, phone, accountType, seller }, errors };
};

export const validateLogin = (body = {}) => {
  const email = str(body.email).trim().toLowerCase();
  const password = str(body.password);
  const errors = {};

  if (!email) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(email)) errors.email = 'Please enter a valid email address';
  if (!password) errors.password = 'Password is required';

  // Which option was chosen on the sign-in form. Only "admin" changes anything: it narrows who
  // may sign in and never grants a role.
  const loginAs = body.loginAs === 'admin' ? 'admin' : undefined;

  return { data: { email, password, loginAs }, errors };
};
