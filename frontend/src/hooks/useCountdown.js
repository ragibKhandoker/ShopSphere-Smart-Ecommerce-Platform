import { useEffect, useState } from 'react';

const secondsUntilMidnight = () => {
  const now = new Date();
  const end = new Date(now);
  end.setHours(24, 0, 0, 0);
  return Math.max(0, Math.floor((end - now) / 1000));
};

// Counts down to the end of the current day: { hours, minutes, seconds }.
export default function useCountdown() {
  const [left, setLeft] = useState(secondsUntilMidnight);

  useEffect(() => {
    const t = setInterval(() => setLeft(secondsUntilMidnight()), 1000);
    return () => clearInterval(t);
  }, []);

  return {
    hours: Math.floor(left / 3600),
    minutes: Math.floor((left % 3600) / 60),
    seconds: left % 60,
  };
}
