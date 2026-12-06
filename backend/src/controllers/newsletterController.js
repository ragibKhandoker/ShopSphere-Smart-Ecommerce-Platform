import Subscriber from '../models/Subscriber.js';

// POST /api/newsletter  { email }
export const subscribe = async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();

  const existing = await Subscriber.findOne({ email });
  if (existing) {
    return res.json({ message: 'You are already subscribed. Thank you!' });
  }

  await Subscriber.create({ email });
  res.status(201).json({ message: 'Thanks for subscribing! Check your inbox for your discount code.' });
};
