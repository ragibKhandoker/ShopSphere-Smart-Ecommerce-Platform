import { services } from '../../data/siteContent.js';

export default function ServiceStrip() {
  return (
    <section className="container">
      <ul className="services">
        {services.map((s) => (
          <li key={s.title} className="service">
            <h4>{s.title}</h4>
            <p>{s.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
