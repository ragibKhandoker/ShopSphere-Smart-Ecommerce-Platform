import { Mail, Send } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client.js';

export default function Newsletter() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState({ type: '', message: '' });
  const [sending, setSending] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    setSending(true);
    setStatus({ type: '', message: '' });
    try {
      const res = await api.subscribe(email);
      setStatus({ type: 'success', message: res.message });
      setEmail('');
    } catch (err) {
      setStatus({ type: 'error', message: err.message });
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="section container">
      <div className="newsletter">
        <div className="newsletter__text">
          <span className="newsletter__icon">
            <Mail size={28} />
          </span>
          <div>
            <h2>Join Our Newsletter</h2>
            <p>Get exclusive deals, new arrivals and ৳500 off your first order — straight to your inbox.</p>
          </div>
        </div>
        <form className="newsletter__form" onSubmit={onSubmit}>
          <input
            type="email"
            required
            placeholder="Enter your email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label="Email address"
          />
          <button className="btn btn--accent" disabled={sending}>
            {sending ? 'Subscribing…' : 'Subscribe'} <Send size={16} />
          </button>
          {status.message && <p className={`newsletter__status is-${status.type}`}>{status.message}</p>}
        </form>
      </div>
    </section>
  );
}
