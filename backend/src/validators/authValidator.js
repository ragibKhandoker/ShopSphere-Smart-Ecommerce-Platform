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

  if (phone && !PHONE_RE.test(phone)) errors.phone = 'Please enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)';

  // `role` and any other field from the request body are deliberately ignored.
  return { data: { name, email, password, phone }, errors };
};

export const validateLogin = (body = {}) => {
  const email = str(body.email).trim().toLowerCase();
  const password = str(body.password);
  const errors = {};

  if (!email) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(email)) errors.email = 'Please enter a valid email address';
  if (!password) errors.password = 'Password is required';

  return { data: { email, password }, errors };
};
