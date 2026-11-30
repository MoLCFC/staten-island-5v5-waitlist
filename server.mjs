import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createAdmin, escapeHtml, setupAdmin } from './admin.mjs';

const directory = resolve(process.env.DATA_DIR || 'data');
mkdirSync(directory, { recursive: true, mode: 0o700 });
const visitsFile = join(directory, 'visits.jsonl');
const waitlistFile = join(directory, 'waitlist.jsonl');
const landing = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const stylesheet = readFileSync(new URL('./style.css', import.meta.url));
const adminSearch = readFileSync(new URL('./admin-search.js', import.meta.url));
const images = new Map([
  ['five-aside-logo.png', 'image/png'],
  ['five-aside-hero.jpg', 'image/jpeg'],
  ['five-aside-kit.jpg', 'image/jpeg'],
].map(([file, type]) => ['/' + file, { type, body: readFileSync(new URL('./' + file, import.meta.url)) }]));
const visitorPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const botPattern = /bot\b|crawler|spider|slurp|headless|facebookexternalhit|preview|monitor/i;
const newYorkDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });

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

const getWaitlist = () => readRecords(waitlistFile);
const signupKey = entry => entry.email
  ? 'email:' + entry.email.toLowerCase()
  : 'phone:' + entry.phone.replace(/\D/g, '');
const existingSignups = getWaitlist();
const signupKeys = new Set(existingSignups.map(signupKey));
let signups = existingSignups.length;
const visitors = new Set();
const visitsByDay = new Map();
let totalVisits = 0;

function countVisit({ visitor, visitedAt }) {
  const day = newYorkDay.format(new Date(visitedAt));
  visitsByDay.set(day, (visitsByDay.get(day) || 0) + 1);
  visitors.add(visitor);
  totalVisits++;
}

for (const visit of readRecords(visitsFile)) countVisit(visit);

function getStats() {
  return { totalVisits, estimatedUniqueVisitors: visitors.size, signups };
}

function getDailyVisits() {
  const date = new Date(newYorkDay.format(new Date()) + 'T00:00:00Z');
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(date.getTime() - (6 - index) * 86400000).toISOString().slice(0, 10);
    return { day, count: visitsByDay.get(day) || 0 };
  });
}

function respond(response, status, type, body, headers = {}) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; script-src 'self'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...headers,
  });
  response.end(body);
}

function page(response, status, { message = '', headers = {}, joined = false, entry = {}, errors = {} } = {}) {
  let html = landing.replace(/<!-- status -->|\{\{today\}\}|\{\{(value|error|invalid):(\w+)\}\}/g, (token, kind, field) => {
    if (token === '<!-- status -->') return message;
    if (token === '{{today}}') return newYorkDay.format(new Date());
    if (kind === 'value') return escapeHtml(entry[field]);
    if (kind === 'error') return escapeHtml(errors[field]);
    return errors[field] ? 'aria-invalid="true"' : '';
  });
  html = html.replace(/<!-- preview-start -->[\s\S]*?<!-- preview-end -->/, '')
    .replace('<!-- discount-cta -->About the waitlist', 'Join for a discount')
    .replace('href="./style.css"', 'href="/style.css"')
    .replaceAll('src="./five-aside-', 'src="/five-aside-')
    .replace('href="./"', 'href="/"');
  html = joined
    ? html.replace(/<!-- live-form[\s\S]*?live-form -->/, '')
    : html.replace('<!-- live-form', '').replace('live-form -->', '');
  respond(response, status, 'text/html; charset=utf-8', html, headers);
}

function isAuthorized(request) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return false;
  const expected = Buffer.from('Bearer ' + token);
  const supplied = Buffer.from(request.headers.authorization || '');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

async function readForm(request, response, limit) {
  if (request.headers['sec-fetch-site'] === 'cross-site' ||
      request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    respond(response, 415, 'text/plain; charset=utf-8', 'Unsupported form request.');
    return null;
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) {
      request.resume();
      respond(response, 413, 'text/plain; charset=utf-8', 'Form is too large.');
      return null;
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

async function submit(request, response) {
  const form = await readForm(request, response, 16000);
  if (!form) return;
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
    entry.birthDate >= '1900-01-01' && entry.birthDate <= newYorkDay.format(new Date());
  const phoneDigits = entry.phone.replace(/\D/g, '');
  const errors = {};
  if (!entry.name || entry.name.length > 120) errors.name = 'Enter a name of 1 to 120 characters.';
  if (entry.birthDate && !validBirth) errors.birthDate = 'Enter a date of birth between January 1, 1900 and today.';
  if (!entry.email && !entry.phone) errors.email = 'Enter an email address or a phone number.';
  if (entry.email && (entry.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email))) {
    errors.email = 'Enter a valid email address.';
  }
  if (entry.phone && (entry.phone.length > 35 || !/^[+\d(). -]+$/.test(entry.phone) || phoneDigits.length < 7 || phoneDigits.length > 15)) {
    errors.phone = 'Enter a phone number with 7 to 15 digits.';
  }
  if (entry.reason.length > 1000) errors.reason = 'Keep your response to 1,000 characters or fewer.';
  if (Object.keys(errors).length) {
    const firstField = Object.keys(errors)[0];
    return page(response, 422, {
      message: `<p class="notice notice-error" role="alert">Please check the highlighted fields. <a href="#${firstField}">Go to the first error</a>.</p>`,
      entry,
      errors,
    });
  }
  const key = signupKey(entry);
  if (!signupKeys.has(key)) {
    appendRecord(waitlistFile, { ...entry, joinedAt: new Date().toISOString() });
    signupKeys.add(key);
    signups++;
  }
  respond(response, 303, 'text/plain; charset=utf-8', '', { Location: '/joined#waitlist' });
}

const handleAdmin = createAdmin(directory, { respond, readForm, getStats, getDailyVisits, getWaitlist });

export const server = createServer(async (request, response) => {
  try {
    const path = (request.url || '/').split('?')[0].replace(/\/+$/, '') || '/';
    if (request.method === 'GET' && path === '/') {
      const agent = request.headers['user-agent'];
      const purpose = [request.headers.purpose, request.headers['sec-purpose']].join(' ');
      if (!agent || botPattern.test(agent) || /prefetch|prerender/i.test(purpose)) {
        return page(response, 200);
      }
      const cookie = request.headers.cookie?.match(/(?:^|;\s*)visitor=([^;]+)/)?.[1];
      const visitor = visitorPattern.test(cookie || '') ? cookie : randomUUID();
      const visit = { visitor, visitedAt: new Date().toISOString() };
      appendRecord(visitsFile, visit);
      countVisit(visit);
      const secure = process.env.SECURE_COOKIES === '1' ? '; Secure' : '';
      return page(response, 200, { headers: {
        'Set-Cookie': 'visitor=' + visitor + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax' + secure,
      } });
    }
    if (request.method === 'GET' && path === '/style.css') {
      return respond(response, 200, 'text/css; charset=utf-8', stylesheet);
    }
    const image = images.get(path);
    if (request.method === 'GET' && image) {
      return respond(response, 200, image.type, image.body, { 'Cache-Control': 'public, max-age=3600' });
    }
    if (request.method === 'GET' && path === '/admin/search.js') {
      return respond(response, 200, 'text/javascript; charset=utf-8', adminSearch);
    }
    if (request.method === 'GET' && path === '/joined') {
      return page(response, 200, {
        message: '<div class="notice success-panel" role="status"><strong>You’re on the waitlist.</strong><p>We’ll contact you about the discount and opening updates.</p></div>',
        joined: true,
      });
    }
    if (request.method === 'POST' && path === '/waitlist') return await submit(request, response);
    if (request.method === 'GET' && ['/admin/stats', '/admin/waitlist'].includes(path)) {
      if (!isAuthorized(request)) return respond(response, 401, 'text/plain; charset=utf-8', 'Unauthorized');
      const data = path === '/admin/stats' ? getStats() : getWaitlist();
      return respond(response, 200, 'application/json; charset=utf-8', JSON.stringify(data, null, 2));
    }
    if (path === '/admin' || path.startsWith('/admin/')) return await handleAdmin(request, response, path);
    respond(response, 404, 'text/plain; charset=utf-8', 'Not found');
  } catch (error) {
    console.error('Request failed', error.code || error.name);
    if (!response.headersSent) respond(response, 500, 'text/plain; charset=utf-8', 'Something went wrong. Please try again.');
    else response.destroy();
  }
});

if (process.argv[2] === '--setup-admin') {
  try {
    setupAdmin(directory);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    console.error('An admin account already exists. Set ADMIN_PASSWORD to override its password.');
    process.exitCode = 1;
  }
} else {
  server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => {
    console.log('Waitlist listening on port ' + server.address().port);
  });
}
