import type { SubscribeResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import Subscriber from '../models/Subscriber.js';
import type { Reply } from '../utils/apiResponse.ts';
import { subscribeRequest } from '../validators/contentValidator.ts';

// POST /api/v1/newsletter  { email }
export const subscribe = async (req: Request, res: Reply<SubscribeResponse>) => {
  const { email } = validated(req, subscribeRequest).body;

  const existing = await Subscriber.findOne({ email });
  if (existing) {
    return res.json({ message: 'You are already subscribed. Thank you!' });
  }

  await Subscriber.create({ email });
  res.status(201).json({ message: 'Thanks for subscribing! Check your inbox for your discount code.' });
};
