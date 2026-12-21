import type { OnboardingRole } from '../../types/onboarding.ts';

/** The picture on top of the welcome dialog: a shopping bag for customers, a shop front for sellers. */
export default function WelcomeArt({ role }: { role: OnboardingRole }) {
  return (
    <svg className="welcome__art" viewBox="0 0 320 136" aria-hidden="true">
      <g fill="#fff" opacity="0.14">
        <circle cx="44" cy="30" r="26" />
        <circle cx="286" cy="100" r="38" />
        <circle cx="248" cy="18" r="10" />
      </g>
      <g className="welcome__confetti">
        <rect x="78" y="26" width="9" height="9" rx="2" fill="#ffd2bf" transform="rotate(24 82 30)" />
        <rect x="236" y="42" width="9" height="9" rx="2" fill="#ffe08a" transform="rotate(-18 240 46)" />
        <circle cx="92" cy="90" r="5" fill="#8ef0c1" />
        <circle cx="230" cy="94" r="5" fill="#ffd2bf" />
        <path d="M66 62l6 10M258 66l-7 9" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      </g>
      {role === 'customer' ? (
        <g fill="none" strokeWidth="6" strokeLinecap="round">
          <path d="M126 46h68l8 74a8 8 0 0 1-8 9h-68a8 8 0 0 1-8-9z" fill="#fff" />
          <path d="M142 60V40a18 18 0 0 1 36 0v20" stroke="#ff6b35" />
          <path d="M143 88a17 17 0 0 0 34 0" stroke="#5b3df5" />
        </g>
      ) : (
        <g>
          <path d="M118 60h84v62a8 8 0 0 1-8 8h-68a8 8 0 0 1-8-8z" fill="#fff" />
          <path d="M118 26h84l12 32H106z" fill="#ff6b35" />
          <path d="M139 26h21v32h-27zM181 26h21l12 32h-27z" fill="#fff" />
          <path d="M106 58h27a13.5 13.5 0 0 1-27 0zM160 58h27a13.5 13.5 0 0 1-27 0z" fill="#ff6b35" />
          <path d="M133 58h27a13.5 13.5 0 0 1-27 0zM187 58h27a13.5 13.5 0 0 1-27 0z" fill="#ffe3d8" />
          <rect x="130" y="86" width="24" height="44" rx="4" fill="#5b3df5" />
          <rect x="164" y="86" width="27" height="22" rx="4" fill="#d9d2ff" />
        </g>
      )}
    </svg>
  );
}
