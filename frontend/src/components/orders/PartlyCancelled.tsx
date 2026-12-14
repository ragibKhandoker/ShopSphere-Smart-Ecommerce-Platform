import { CircleSlash2 } from 'lucide-react';

/** Next to the status of an order of which some items were cancelled. */
export default function PartlyCancelled() {
  return (
    <span className="order-badge order-badge--partly">
      <CircleSlash2 size={14} aria-hidden="true" />
      Partially cancelled
    </span>
  );
}
