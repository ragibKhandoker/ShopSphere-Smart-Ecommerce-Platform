import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { tagRequest } from '../services/monitoring.ts';

// Every response carries an X-Request-Id (docs/MONITORING.md): the one the caller sent, when it looks like an
// id (a proxy's, or a test's), or a new one. It is on the error reports and in res.locals.requestId.
const SAFE_ID = /^[\w.:-]{8,100}$/;

export const requestId = (req: Request, res: Response, next: NextFunction) => {
  const sent = req.get('x-request-id');
  const id = sent && SAFE_ID.test(sent) ? sent : randomUUID();
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  tagRequest(id);
  next();
};
