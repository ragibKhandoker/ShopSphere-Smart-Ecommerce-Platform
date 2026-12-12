import { ExternalLink, Truck } from 'lucide-react';
import type { Shipment } from '../../types/order.ts';

const formatDay = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

interface ShipmentInfoProps {
  shipment: Shipment;
  /** Off once the order has arrived (or was cancelled). */
  showEstimate: boolean;
}

// Courier and tracking details under the order timeline. Shows only what the store entered.
export default function ShipmentInfo({ shipment, showEstimate }: ShipmentInfoProps) {
  const { courier, trackingNumber, trackingUrl, estimatedDelivery } = shipment;
  const estimate = showEstimate && estimatedDelivery;
  if (!courier && !trackingNumber && !trackingUrl && !estimate) return null;

  return (
    <div className="order-ship">
      <Truck size={20} aria-hidden="true" />
      <dl>
        {courier && (
          <div>
            <dt>Courier</dt>
            <dd>{courier}</dd>
          </div>
        )}
        {trackingNumber && (
          <div>
            <dt>Tracking number</dt>
            <dd>{trackingNumber}</dd>
          </div>
        )}
        {estimate && (
          <div>
            <dt>Expected by</dt>
            <dd>{formatDay(estimate)}</dd>
          </div>
        )}
      </dl>
      {trackingUrl && (
        <a href={trackingUrl} target="_blank" rel="noopener noreferrer" className="btn btn--ghost btn--sm">
          Track parcel <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
