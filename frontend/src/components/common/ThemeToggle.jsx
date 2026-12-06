import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext.jsx';

// Round sun / moon button that switches between day and night mode.
export default function ThemeToggle({ className = '' }) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? 'Switch to day mode' : 'Switch to night mode';

  return (
    <button
      type="button"
      className={`header__circle header__icon-btn theme-toggle ${className}`}
      onClick={toggleTheme}
      aria-label={label}
      title={label}
    >
      <Sun size={20} className="theme-toggle__sun" aria-hidden="true" />
      <Moon size={20} className="theme-toggle__moon" aria-hidden="true" />
    </button>
  );
}
