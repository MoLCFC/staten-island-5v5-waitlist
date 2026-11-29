import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

const directory = resolve(process.env.DATA_DIR || 'data');
mkdirSync(directory, { recursive: true, mode: 0o700 });
const visitsFile = join(directory, 'visits.jsonl');
const waitlistFile = join(directory, 'waitlist.jsonl');
const landing = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const stylesheet = readFileSync(new URL('./style.css', import.meta.url));
const visitorPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const botPattern = /bot\b|crawler|spider|slurp|headless|facebookexternalhit|preview|monitor/i;

function readRecords(path) {
  try {
    return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function appendRecord(path, record) {
  appendFileSync(path, JSON.stringify(record) + '\n', { mode: 0o600, flush: true });
}

const visits = readRecords(visitsFile);
const waitlist = readRecords(waitlistFile);
const visitors = new Set(visits.map(visit => visit.visitor));
const emails = new Set(waitlist.map(entry => entry.email));
let totalVisits = visits.length;

function respond(response, status, type, body, headers = {}) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...headers,
  });
  response.end(body);
}

function page(response, status, message = '', headers = {}) {
  respond(response, status, 'text/html; charset=utf-8', landing.replace('<!-- status -->', message), headers);
}

function isAuthorized(request) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return false;
  const expected = Buffer.from('Bearer ' + token);
  const supplied = Buffer.from(request.headers.authorization || '');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

async function submit(request, response) {
  if (request.headers['sec-fetch-site'] === 'cross-site' ||
      request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    return respond(response, 415, 'text/plain; charset=utf-8', 'Unsupported form request.');
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 16000) {
      request.resume();
      return respond(response, 413, 'text/plain; charset=utf-8', 'Form is too large.');
    }
    chunks.push(chunk);
  }
  const form = new URLSearchParams(Buffer.concat(chunks).toString());
  const field = key => (form.get(key) || '').trim();
  const entry = {
    name: field('name'),
    birthDate: field('birthDate'),
    email: field('email').toLowerCase(),
    phone: field('phone'),
    reason: field('reason'),
  };
  const birth = new Date(entry.birthDate);
  const validBirth = /^\d{4}-\d{2}-\d{2}$/.test(entry.birthDate) &&
    !Number.isNaN(birth.valueOf()) && birth.toISOString().slice(0, 10) === entry.birthDate &&
    entry.birthDate >= '1900-01-01' && birth <= new Date();
  const phoneDigits = entry.phone.replace(/\D/g, '');
  if (!entry.name || entry.name.length > 120 || !validBirth ||
      entry.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email) ||
      entry.phone.length > 35 || !/^[+\d(). -]+$/.test(entry.phone) ||
      phoneDigits.length < 7 || phoneDigits.length > 15 ||
      !entry.reason || entry.reason.length > 1000) {
    return page(response, 422, '<p class="notice" role="alert">Check each field and enter a valid date of birth, email and phone number.</p>');
  }
  if (!emails.has(entry.email)) {
    appendRecord(waitlistFile, { ...entry, joinedAt: new Date().toISOString() });
    emails.add(entry.email);
  }
  respond(response, 303, 'text/plain; charset=utf-8', '', { Location: '/joined#waitlist' });
}

export const server = createServer(async (request, response) => {
  try {
    const path = (request.url || '/').split('?')[0];
    if (request.method === 'GET' && path === '/') {
      const agent = request.headers['user-agent'];
      const purpose = [request.headers.purpose, request.headers['sec-purpose']].join(' ');
      if (!agent || botPattern.test(agent) || /prefetch|prerender/i.test(purpose)) {
        return page(response, 200);
      }
      const cookie = request.headers.cookie?.match(/(?:^|;\s*)visitor=([^;]+)/)?.[1];
      const visitor = visitorPattern.test(cookie || '') ? cookie : randomUUID();
      appendRecord(visitsFile, { visitor, visitedAt: new Date().toISOString() });
      visitors.add(visitor);
      totalVisits++;
      const secure = process.env.SECURE_COOKIES === '1' ? '; Secure' : '';
      return page(response, 200, '', {
        'Set-Cookie': 'visitor=' + visitor + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax' + secure,
      });
    }
    if (request.method === 'GET' && path === '/style.css') {
      return respond(response, 200, 'text/css; charset=utf-8', stylesheet);
    }
    if (request.method === 'GET' && path === '/joined') {
      return page(response, 200, '<p class="notice" role="status">You’re on the waitlist. We’ll email you about the discount and opening updates.</p>');
    }
    if (request.method === 'POST' && path === '/waitlist') return await submit(request, response);
    if (request.method === 'GET' && ['/admin/stats', '/admin/waitlist'].includes(path)) {
      if (!isAuthorized(request)) return respond(response, 401, 'text/plain; charset=utf-8', 'Unauthorized');
      const data = path === '/admin/stats'
        ? { totalVisits, estimatedUniqueVisitors: visitors.size, signups: emails.size }
        : readRecords(waitlistFile);
      return respond(response, 200, 'application/json; charset=utf-8', JSON.stringify(data, null, 2));
    }
    respond(response, 404, 'text/plain; charset=utf-8', 'Not found');
  } catch (error) {
    console.error('Request failed', error.code || error.name);
    if (!response.headersSent) respond(response, 500, 'text/plain; charset=utf-8', 'Something went wrong. Please try again.');
    else response.destroy();
  }
});

server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => {
  console.log('Waitlist listening on port ' + server.address().port);
});
