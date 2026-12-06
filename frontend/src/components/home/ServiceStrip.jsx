import { Headphones, RotateCcw, ShieldCheck, Truck } from 'lucide-react';
import { services } from '../../data/siteContent.js';

const ICONS = { Truck, RotateCcw, ShieldCheck, Headphones };

export default function ServiceStrip() {
  return (
    <section className="container">
      <div className="services">
        {services.map((s) => {
          const Icon = ICONS[s.icon];
          return (
            <div key={s.title} className="service">
              <span className="service__icon">
                <Icon size={26} strokeWidth={1.8} />
              </span>
              <div>
                <h4>{s.title}</h4>
                <p>{s.text}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
