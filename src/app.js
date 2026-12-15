'use strict';
const path = require('node:path');
const express = require('express');
const { authenticate, csrfGuard } = require('./auth');
const { HttpError } = require('./util');

function createApp(db, opts = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', opts.trustProxy ?? 'loopback');
  app.locals.db = db;
  app.locals.uploadDir = opts.uploadDir || path.join(__dirname, '..', 'data', 'uploads');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    next();
  });
  // keep the raw body for provider signature checks (WhatsApp X-Hub-Signature-256)
  app.use(express.json({ limit: '25mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // provider callbacks (delivery receipts, inbound SMS/WhatsApp) authenticate themselves
  app.use('/hooks', require('./routes/hooks')(db));

  app.use('/api', authenticate(db), csrfGuard);
  app.use('/api/auth', require('./routes/auth')(db));
  app.use('/api/admin', require('./routes/admin')(db));
  app.use('/api/geo', require('./routes/geo')(db));
  app.use('/api/people', require('./routes/people')(db));
  app.use('/api/social', require('./routes/social')(db));
  app.use('/api/outreach', require('./routes/outreach')(db));
  app.use('/api/field', require('./routes/field')(db, app.locals.uploadDir));
  app.use('/api/dashboard', require('./routes/dashboard')(db));
  app.use('/api/integration', require('./routes/integration')(db));
  app.use('/api/v1', require('./routes/v1')(db));          // EMS / Situation Room, API-key auth
  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'dcms', time: new Date().toISOString() }));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'No such endpoint')));

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: opts.staticMaxAge ?? 0 }));
  app.get(/^\/(?!api|hooks).*/, (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.too.large') err = new HttpError(413, 'Upload too large');
    if (err.type === 'entity.parse.failed') err = new HttpError(400, 'Malformed JSON');
    if (/UNIQUE constraint failed/.test(err.message)) err = new HttpError(409, 'A record with those details already exists');
    if (/CHECK constraint failed|FOREIGN KEY constraint failed/.test(err.message)) err = new HttpError(400, 'Invalid value: ' + err.message.replace(/^.*failed: /, ''));
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Server error' : err.message, details: err.details });
  });
  return app;
}

module.exports = { createApp };
