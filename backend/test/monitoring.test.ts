// Error monitoring tests (docs/MONITORING.md): settings, the scrubbing every report goes through, which errors
// are reported, the reference a visitor gets, and X-Request-Id. No Sentry account needed: the SDK is never
// initialised here, and the reporting service is replaced where a report has to be seen.
//
//   npm test

import assert from 'node:assert/strict';
import { after, before, describe, it, mock } from 'node:test';
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import {
  consoleFingerprint,
  isDuplicateConsoleReport,
  monitoringConfig,
  prepareEvent,
  sampleRate,
  scrubEvent,
  scrubSpan,
  scrubText,
  scrubValue,
} from '../src/config/monitoring.ts';

describe('monitoring settings', () => {
  it('is off without a DSN', () => {
    assert.equal(monitoringConfig({}), null);
    assert.equal(monitoringConfig({ SENTRY_DSN: '   ' }), null);
  });

  it('reads environment, release and sample rate, with sensible defaults', () => {
    const prod = monitoringConfig({ SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1', NODE_ENV: 'production', RENDER_GIT_COMMIT: 'abcdef1234567890' });
    assert.ok(prod);
    assert.equal(prod.environment, 'production');
    assert.equal(prod.release, 'shopsphere-api@abcdef123456');
    assert.equal(prod.tracesSampleRate, 0.1);

    const dev = monitoringConfig({ SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1', APP_ENV: 'staging', APP_VERSION: '2.3.0', SENTRY_TRACES_SAMPLE_RATE: '0.5' });
    assert.equal(dev?.environment, 'staging');
    assert.equal(dev?.release, 'shopsphere-api@2.3.0');
    assert.equal(dev?.tracesSampleRate, 0.5);

    assert.equal(monitoringConfig({ SENTRY_DSN: 'x', SENTRY_RELEASE: 'custom@1' })?.release, 'custom@1');
  });

  it('ignores sample rates that are not between 0 and 1', () => {
    assert.equal(sampleRate('2', 0.1), 0.1);
    assert.equal(sampleRate('-1', 0.1), 0.1);
    assert.equal(sampleRate('abc', 0.1), 0.1);
    assert.equal(sampleRate('0', 0.1), 0);
    assert.equal(sampleRate(undefined, 1), 1);
  });
});

describe('scrubbing', () => {
  it('takes emails, tokens, secret query values and long numbers out of text', () => {
    const out = scrubText(
      'User jane.doe+shop@example.com failed with Bearer abc.def-123 token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJlMTIz ' +
        'at /reset?token=s3cret&page=2 phone 01712345678 card 4111 1111 1111 1111 on 2026-12-22 10:30',
    );
    assert.doesNotMatch(out, /jane|example\.com|abc\.def|eyJhbGci|s3cret|01712345678|4111/);
    assert.match(out, /\[email\]/);
    assert.match(out, /Bearer \[Filtered\]/);
    assert.match(out, /\[jwt\]/);
    assert.match(out, /token=\[Filtered\]&page=2/);
    assert.match(out, /\[number\]/);
    // Dates, times and ordinary ids stay readable.
    assert.match(out, /2026-12-22 10:30/);
  });

  it('filters secret and personal keys at any depth', () => {
    const out = scrubValue({ password: 'x', nested: { refreshToken: 'y', email: 'a@b.co', count: 3, note: 'mail me at a@b.co' }, list: [{ phone: '1' }] }) as Record<string, any>;
    assert.equal(out.password, '[Filtered]');
    assert.equal(out.nested.refreshToken, '[Filtered]');
    assert.equal(out.nested.email, '[Filtered]');
    assert.equal(out.nested.count, 3);
    assert.equal(out.nested.note, 'mail me at [email]');
    assert.equal(out.list[0].phone, '[Filtered]');
  });

  it('keeps only the id and role of the account, and no cookies, bodies or private headers', () => {
    const event = scrubEvent({
      user: { id: 'u1', role: 'customer', email: 'a@b.co', username: 'jane', ip_address: '1.2.3.4' },
      request: {
        url: 'https://api.example.com/api/v1/auth/reset?token=abc',
        headers: { authorization: 'Bearer x', cookie: 'refreshToken=y', 'user-agent': 'Mozilla', 'x-request-id': 'req-123456' },
        cookies: { refreshToken: 'y' },
        data: { password: 'hunter2' },
      },
      exception: { values: [{ type: 'Error', value: 'No account for a@b.co' }] },
    });
    assert.deepEqual(event.user, { id: 'u1', role: 'customer' });
    assert.deepEqual(event.request?.headers, { 'user-agent': 'Mozilla', 'x-request-id': 'req-123456' });
    assert.equal(event.request?.cookies, undefined);
    assert.equal(event.request?.data, undefined);
    assert.match(event.request?.url ?? '', /token=\[Filtered\]/);
    assert.equal(event.exception?.values?.[0].value, 'No account for [email]');
  });

  it('scrubs performance spans', () => {
    const span = scrubSpan({ name: 'GET /api/v1/auth/verify?code=123456', attributes: { 'url.full': 'https://x/?token=abc', 'http.request.header.cookie': 'a=b' } });
    assert.match(span.name, /code=\[Filtered\]/);
    assert.match(String(span.attributes['url.full']), /token=\[Filtered\]/);
    assert.equal(span.attributes['http.request.header.cookie'], '[Filtered]');
  });
});

describe('console.error reports', () => {
  it('drops the copy of a 500 that errorMiddleware reports itself', () => {
    assert.equal(isDuplicateConsoleReport({ logger: 'console', message: '[error] GET /api/v1/x: boom' }), true);
    assert.equal(prepareEvent({ logger: 'console', message: '[error] GET /api/v1/x: boom' }), null);
    assert.equal(isDuplicateConsoleReport({ logger: 'console', message: '[email] Sending failed' }), false);
  });

  it('groups background failures by their area', () => {
    assert.deepEqual(consoleFingerprint({ logger: 'console', message: '[email] Sending failed: timeout' }), ['console', 'email']);
    assert.deepEqual(consoleFingerprint({ logger: 'console', message: '❌ [campaigns] tick failed' }), ['console', 'campaigns']);
    assert.equal(consoleFingerprint({ logger: 'console', message: 'no area here' }), undefined);
    assert.equal(consoleFingerprint({ message: '[email] not from console' }), undefined);
    assert.deepEqual(prepareEvent({ logger: 'console', message: '[email] to a@b.co failed' })?.fingerprint, ['console', 'email']);
  });
});

describe('error responses and references', () => {
  const reported: unknown[] = [];
  let nextId: string | undefined;
  let app: express.Express;

  before(async () => {
    mock.module('../src/services/monitoring.ts', {
      namedExports: {
        monitoringOn: () => nextId !== undefined,
        setMonitoredUser: () => {},
        tagRequest: () => {},
        reportServerError: (err: unknown) => {
          if (nextId === undefined) return undefined;
          reported.push(err);
          return nextId;
        },
        reportProblem: () => undefined,
        flushMonitoring: async () => {},
      },
    });
    const { errorHandler, notFound } = await import('../src/middleware/errorMiddleware.ts');
    const { requestId } = await import('../src/middleware/requestIdMiddleware.ts');
    app = express();
    app.use(requestId);
    app.get('/boom', () => {
      throw new Error('database exploded');
    });
    app.get('/cast', () => {
      throw Object.assign(new Error('Cast to ObjectId failed'), { name: 'CastError' });
    });
    app.use(notFound);
    app.use((err: Error, req: Request, res: Response, next: NextFunction) => errorHandler(err, req, res, next));
  });

  after(() => mock.reset());

  it('reports a 500 and gives the visitor its report id as the reference', async () => {
    nextId = 'a'.repeat(32);
    const silence = mock.method(console, 'error', () => {});
    const res = await request(app).get('/boom').expect(500);
    silence.mock.restore();
    assert.equal(res.body.code, 'INTERNAL_ERROR');
    assert.equal(res.body.reference, nextId);
    assert.doesNotMatch(JSON.stringify(res.body), /database exploded/);
    assert.equal(reported.length, 1);
  });

  it('promises no reference when nothing was reported (monitoring off)', async () => {
    nextId = undefined;
    const silence = mock.method(console, 'error', () => {});
    const res = await request(app).get('/boom').expect(500);
    silence.mock.restore();
    assert.equal(res.body.reference, undefined);
  });

  it('never reports expected answers (4xx)', async () => {
    nextId = 'b'.repeat(32);
    const before = reported.length;
    await request(app).get('/cast').expect(404);
    await request(app).get('/nowhere').expect(404);
    assert.equal(reported.length, before);
  });

  it('puts an X-Request-Id on every response, keeping a safe one the caller sent', async () => {
    const fresh = await request(app).get('/nowhere');
    assert.match(fresh.headers['x-request-id'], /^[0-9a-f-]{36}$/);
    const kept = await request(app).get('/nowhere').set('X-Request-Id', 'proxy-abc-123456');
    assert.equal(kept.headers['x-request-id'], 'proxy-abc-123456');
    const replaced = await request(app).get('/nowhere').set('X-Request-Id', '<script>');
    assert.notEqual(replaced.headers['x-request-id'], '<script>');
  });
});
