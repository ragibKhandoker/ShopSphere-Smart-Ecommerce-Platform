// Mirrors the backend password rules (backend/src/validators/authValidator.js).
export const PASSWORD_RULES = [
  { id: 'length', label: '8+ characters', test: (p) => p.length >= 8 },
  { id: 'lower', label: 'Lowercase letter', test: (p) => /[a-z]/.test(p) },
  { id: 'upper', label: 'Uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { id: 'number', label: 'Number', test: (p) => /\d/.test(p) },
];

const LEVELS = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'];

/** @param {string} p */
export const isStrongPassword = (p) => PASSWORD_RULES.every((r) => r.test(p));

/** @param {{ password: string }} props */
export default function PasswordStrength({ password }) {
  const passed = PASSWORD_RULES.filter((r) => r.test(password)).length;
  // A symbol on top of all rules earns the top level.
  const score = passed === PASSWORD_RULES.length && /[^A-Za-z0-9]/.test(password) ? 4 : Math.min(passed, 3);

  return (
    <div className="strength" aria-live="polite">
      <div className="strength__bar">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={password && i < Math.max(score, 1) ? `is-on level-${score}` : ''} />
        ))}
        <small>{password ? LEVELS[score] : 'Password strength'}</small>
      </div>
      <ul className="strength__rules">
        {PASSWORD_RULES.map((r) => (
          <li key={r.id} className={r.test(password) ? 'is-met' : ''}>
            {r.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
