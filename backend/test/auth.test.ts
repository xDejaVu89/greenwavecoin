import request from 'supertest';
import app from '../src/index';
import { logAuthStartupWarnings } from '../src/middleware/auth';

describe('API key auth fails closed', () => {
  const previous = {
    admin: process.env.ADMIN_API_KEY,
    worker: process.env.WORKER_API_KEY,
  };

  afterEach(() => {
    if (previous.admin === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = previous.admin;
    if (previous.worker === undefined) delete process.env.WORKER_API_KEY;
    else process.env.WORKER_API_KEY = previous.worker;
  });

  it('rejects admin routes when ADMIN_API_KEY is unset', async () => {
    delete process.env.ADMIN_API_KEY;
    const res = await request(app).post('/api/tasks/create').send({ payload: 'x' });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/ADMIN_API_KEY/);
  });

  it('rejects admin routes when ADMIN_API_KEY is blank', async () => {
    process.env.ADMIN_API_KEY = '   ';
    const res = await request(app)
      .post('/api/tasks/create')
      .set('Authorization', 'Bearer something')
      .send({ payload: 'x' });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/ADMIN_API_KEY/);
  });

  it('rejects worker routes when WORKER_API_KEY is unset', async () => {
    delete process.env.WORKER_API_KEY;
    const res = await request(app).get('/api/tasks');
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/WORKER_API_KEY/);
  });

  it('rejects a missing or wrong worker key when one is configured', async () => {
    process.env.WORKER_API_KEY = 'expected-worker';
    const missing = await request(app).get('/api/tasks');
    expect(missing.status).toBe(401);
    const wrong = await request(app).get('/api/tasks').set('Authorization', 'Bearer nope');
    expect(wrong.status).toBe(401);
  });

  it('allows a worker request when the key matches', async () => {
    process.env.WORKER_API_KEY = 'expected-worker';
    const res = await request(app).get('/api/tasks').set('X-API-Key', 'expected-worker');
    expect(res.status).not.toBe(401);
  });

  it('logs a startup warning when either key is unset', () => {
    delete process.env.ADMIN_API_KEY;
    delete process.env.WORKER_API_KEY;
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    logAuthStartupWarnings();
    const messages = spy.mock.calls.map((call) => String(call[0]));
    expect(messages.some((message) => message.includes('ADMIN_API_KEY'))).toBe(true);
    expect(messages.some((message) => message.includes('WORKER_API_KEY'))).toBe(true);
    spy.mockRestore();
  });
});
