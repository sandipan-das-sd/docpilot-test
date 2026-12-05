import path from 'node:path';

export const config = {
  port: Number(process.env.PORT) || 4000,
  dbPath: process.env.DB_PATH || path.resolve('data/db.json'),
  // Same secret the payment gateway uses to sign webhooks (test value).
  webhookSecret: process.env.WEBHOOK_SECRET || 'whsec_test_123',
  // Signs auth tokens so they can't be forged (test value).
  authSecret: process.env.AUTH_SECRET || 'auth_test_secret_change_me',
};
