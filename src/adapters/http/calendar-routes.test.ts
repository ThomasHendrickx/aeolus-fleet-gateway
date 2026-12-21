import Fastify from 'fastify';
import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { ok } from '../../core/shared/result.js';
import { registerCalendarRoutes } from './calendar-routes.js';

it('takes the subscriber identity from its authenticated crew', async () => {
  const app = Fastify();
  const subscribers: string[] = [];
  registerCalendarRoutes(app, {
    authenticate: () => Promise.resolve(ok({ kind: 'ship', fleetId: FLEET_ID, shipId: SHIP_ID, scopes: [] })),
    subscriptions: {
      subscribe: ({ subscriberShipId }) => { subscribers.push(subscriberShipId); return Promise.resolve('accepted'); },
      unsubscribe: () => Promise.resolve('accepted'),
      status: () => Promise.resolve(undefined),
    },
    notify: () => Promise.resolve('unknown'),
  });
  try {
    const headers = { authorization: 'Bearer fixture' };
    const accepted = await app.inject({ method: 'POST', url: '/api/v1/calendar/subscribe', headers, payload: { party: 'calendar', calendarId: 'watched' } });
    const forgery = await app.inject({ method: 'POST', url: '/api/v1/calendar/subscribe', headers, payload: { party: 'calendar', calendarId: 'watched', subscriberShipId: 'arbitrary' } });
    expect(accepted.statusCode).toBe(204);
    expect(forgery.statusCode).toBe(400);
    expect(subscribers).toEqual([SHIP_ID]);
  } finally {
    await app.close();
  }
});

it('answers a verified webhook with failure while a fleet send is outstanding', async () => {
  const app = Fastify();
  registerCalendarRoutes(app, {
    authenticate: () => Promise.resolve(ok({ kind: 'ship', fleetId: FLEET_ID, shipId: SHIP_ID, scopes: [] })),
    subscriptions: {
      subscribe: () => Promise.resolve('accepted'), unsubscribe: () => Promise.resolve('accepted'), status: () => Promise.resolve(undefined),
    },
    notify: () => Promise.resolve('unavailable'),
  });
  try {
    const response = await app.inject({
      method: 'POST', url: `/webhooks/calendar/${FLEET_ID}`,
      headers: { 'x-goog-channel-id': 'ef452894-fdeb-4b24-bdd8-6261837d2115', 'x-goog-channel-token': 'verification', 'x-goog-resource-id': 'resource' },
    });
    expect(response.statusCode).toBe(503);
  } finally {
    await app.close();
  }
});
