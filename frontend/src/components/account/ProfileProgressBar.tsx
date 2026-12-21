import { useEffect, useState } from 'react';

interface ProfileProgressBarProps {
  percentage: number;
  complete: boolean;
  label?: string;
}

// "Profile completion  60%" over a bar that slides to its new length whenever the value changes.
export default function ProfileProgressBar({ percentage, complete, label = 'Profile completion' }: ProfileProgressBarProps) {
  // Drawn empty first, so the bar also slides in when the page opens.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setWidth(percentage));
    return () => cancelAnimationFrame(frame);
  }, [percentage]);

  return (
    <div className={`setup-bar ${complete ? 'is-complete' : ''}`}>
      <div className="setup-bar__label">
        <span>{label}</span>
        <strong>{percentage}%</strong>
      </div>
      <div
        className="setup-bar__track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage}
      >
        <span style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}
