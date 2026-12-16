// Checks the security headers a page of the shop was served with (/admin/security). The page asks its own
// address again (HEAD, same origin, so every header is readable) and grades what came back. The rules are the
// ones of frontend/security-headers.mjs and docs/SECURITY_HEADERS.md.

export type CheckLevel = 'pass' | 'warn' | 'fail' | 'info';

export interface HeaderCheck {
  name: string;
  value: string | null;
  level: CheckLevel;
  note: string;
}

export type CspMode = 'enforced' | 'report-only' | 'none';

export interface HeaderReport {
  mode: CspMode;
  checks: HeaderCheck[];
}

/** "a b; c d" -> { a: ["b"], c: ["d"] } */
export const parsePolicy = (policy: string) => {
  const directives: Record<string, string[]> = {};
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) directives[name.toLowerCase()] = sources;
  }
  return directives;
};

const UNSAFE = ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'"];

/** What is loose about a policy, in words; empty when nothing is. */
export const policyProblems = (policy: string) => {
  const d = parsePolicy(policy);
  const problems: string[] = [];
  for (const [name, sources] of Object.entries(d)) {
    const unsafe = sources.filter((s) => UNSAFE.includes(s.toLowerCase()));
    if (unsafe.length) problems.push(`${name} allows ${unsafe.join(', ')}`);
    if (sources.includes('*')) problems.push(`${name} allows any site (*)`);
  }
  if (!d['object-src']?.includes("'none'")) problems.push("object-src isn't 'none'");
  if (!d['frame-ancestors']) problems.push('no frame-ancestors');
  if (!d['base-uri']) problems.push('no base-uri');
  return problems;
};

/** Grades the headers of one response. `https`: the page was loaded over HTTPS. */
export const checkHeaders = (headers: Headers, https: boolean): HeaderReport => {
  const get = (name: string) => headers.get(name);
  const csp = get('content-security-policy');
  const reportOnly = get('content-security-policy-report-only');
  const strictEnforced = Boolean(csp) && policyProblems(csp as string).length === 0;
  const mode: CspMode = strictEnforced ? 'enforced' : reportOnly ? 'report-only' : csp ? 'enforced' : 'none';
  const checks: HeaderCheck[] = [];

  const cspProblems = csp ? policyProblems(csp) : [];
  checks.push({
    name: 'Content-Security-Policy',
    value: csp,
    level: !csp ? 'fail' : cspProblems.length === 0 ? 'pass' : reportOnly ? 'warn' : 'fail',
    note: !csp
      ? 'No policy: this is normal on the development server only (npm run dev).'
      : cspProblems.length === 0
        ? 'The strict policy is enforced.'
        : reportOnly
          ? `The earlier policy, kept during the Report-Only roll-out: ${cspProblems.join('; ')}.`
          : `Loose: ${cspProblems.join('; ')}.`,
  });

  if (reportOnly || !strictEnforced) {
    const problems = reportOnly ? policyProblems(reportOnly) : [];
    checks.push({
      name: 'Content-Security-Policy-Report-Only',
      value: reportOnly,
      level: !reportOnly ? 'info' : problems.length ? 'warn' : 'pass',
      note: !reportOnly
        ? 'Not sent.'
        : problems.length
          ? `Loose: ${problems.join('; ')}.`
          : 'The strict policy, reported only. Browsers send what it would block to the report endpoint; switch to enforced once the list below stays empty.',
    });
  }

  const exact = (name: string, expected: string, why: string) => {
    const value = get(name);
    checks.push({
      name,
      value,
      level: !value ? 'fail' : value.toLowerCase() === expected.toLowerCase() ? 'pass' : 'warn',
      note: !value ? `Missing. ${why}` : value.toLowerCase() === expected.toLowerCase() ? why : `Expected ${expected}. ${why}`,
    });
  };
  exact('X-Frame-Options', 'DENY', 'No other site can show the shop in a frame (clickjacking).');
  exact('X-Content-Type-Options', 'nosniff', 'Browsers use files only as the type they are served as.');
  exact('Referrer-Policy', 'strict-origin-when-cross-origin', 'Other sites see only the shop’s address, never the page path.');
  exact('Cross-Origin-Opener-Policy', 'same-origin-allow-popups', 'Other windows can’t reach this one; the Google sign-in popup still can.');
  exact('Cross-Origin-Resource-Policy', 'same-origin', 'Other sites can’t embed the shop’s own files.');

  const permissions = get('permissions-policy');
  const off = ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'accelerometer', 'gyroscope'];
  const missing = permissions ? off.filter((f) => !new RegExp(`(^|[ ,])${f}=\\(\\)`).test(permissions)) : off;
  checks.push({
    name: 'Permissions-Policy',
    value: permissions,
    level: !permissions ? 'fail' : missing.length ? 'warn' : 'pass',
    note: !permissions ? 'Missing.' : missing.length ? `Not turned off: ${missing.join(', ')}.` : 'Camera, microphone, location, payment, USB and motion sensors are off.',
  });

  const hsts = get('strict-transport-security');
  const maxAge = Number(/max-age=(\d+)/i.exec(hsts ?? '')?.[1] ?? 0);
  checks.push({
    name: 'Strict-Transport-Security',
    value: hsts,
    level: !https ? 'info' : !hsts ? 'fail' : maxAge >= 31_536_000 ? 'pass' : 'warn',
    note: !https
      ? 'Only sent over HTTPS: this page was loaded over HTTP (local).'
      : !hsts
        ? 'Missing: browsers may still try plain HTTP first.'
        : maxAge >= 31_536_000
          ? 'Browsers use HTTPS only for this site.'
          : 'max-age is under a year.',
  });

  return { mode, checks };
};
