import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const username = 'admin';
const sessionAge = 8 * 60 * 60;
const retryWindow = 5 * 60 * 1000;
const dateTime = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York',
});
const dayLabel = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
});
const numbers = new Intl.NumberFormat('en-US');
const htmlCharacters = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => htmlCharacters[character]);

export function setupAdmin(directory) {
  const password = randomBytes(18).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  writeFileSync(join(directory, 'admin.json'), JSON.stringify({ salt, hash }), { flag: 'wx', mode: 0o600 });
  console.log('Admin username: ' + username);
  console.log('Admin password: ' + password);
}

function loadCredentials(directory) {
  const password = process.env.ADMIN_PASSWORD;
  if (password) {
    if (password.length < 16) throw new Error('ADMIN_PASSWORD must be at least 16 characters.');
    const salt = randomBytes(16).toString('hex');
    return { salt, hash: scryptSync(password, salt, 64) };
  }
  try {
    const { salt, hash } = JSON.parse(readFileSync(join(directory, 'admin.json'), 'utf8'));
    if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hash)) {
      throw new Error('Invalid admin credential file.');
    }
    return { salt, hash: Buffer.from(hash, 'hex') };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function layout(title, content, script = '') {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | Indoor 5v5</title>
  <link rel="stylesheet" href="/style.css">
  ${script}
</head>
<body class="admin">
  <main class="admin-wrap">${content}</main>
</body>
</html>`;
}

function loginPage(message = '') {
  return layout('Admin sign in', `
    <div class="login-card">
      <a class="wordmark" href="/"><span class="field-mark" aria-hidden="true"></span>Indoor 5v5</a>
      <h1>Admin sign in</h1>
      <p>View site traffic and waitlist entries.</p>
      ${message ? `<p class="notice notice-error" role="alert">${message}</p>` : ''}
      <form method="post" action="/admin/login" class="login-form">
        <label>Username <input name="username" autocomplete="username" maxlength="80" required></label>
        <label>Password <input name="password" type="password" autocomplete="current-password" maxlength="256" required></label>
        <button class="button" type="submit">Sign in</button>
      </form>
    </div>`);
}

function dashboard(stats, visits, entries) {
  const max = Math.max(1, ...visits.map(day => day.count));
  const chart = visits.map(({ day, count }) => {
    const label = dayLabel.format(new Date(day + 'T00:00:00Z'));
    return `<li><span>${label}</span>
      <meter min="0" max="${max}" value="${count}" aria-hidden="true"></meter>
      <strong>${numbers.format(count)}</strong></li>`;
  }).join('');
  const records = [...entries].reverse().map(entry => ({
    name: escapeHtml(entry.name),
    search: escapeHtml(entry.name + ' ' + entry.email),
    joined: escapeHtml(dateTime.format(new Date(entry.joinedAt))),
    fields: [
      ['Date of birth', escapeHtml(entry.birthDate)],
      ['Email', escapeHtml(entry.email)],
      ['Phone', escapeHtml(entry.phone)],
      ['Why they joined', escapeHtml(entry.reason)],
    ],
  }));
  const rows = records.map(({ name, joined, fields, search }) => `<tr data-entry="${search}">
    <th scope="row">${name}</th>
    ${fields.map(([, value]) => `<td>${value}</td>`).join('')}
    <td>${joined}</td>
  </tr>`).join('');
  const cards = records.map(({ name, joined, fields, search }) => `<li data-entry="${search}">
    <details>
      <summary><strong>${name}</strong><span>Joined ${joined} ET</span></summary>
      <dl>${fields.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    </details>
  </li>`).join('');
  return layout('Admin dashboard', `
    <header class="admin-heading">
      <div><h1>Waitlist dashboard</h1><p>Traffic and signups for the Staten Island 5v5 landing page.</p></div>
      <div class="admin-actions">
        <a class="button button-outline" href="#entries-heading">View entries</a>
        <form method="post" action="/admin/logout"><button class="button button-outline" type="submit">Sign out</button></form>
      </div>
    </header>
    <dl class="stats">
      <div><dt>Total visits</dt><dd>${numbers.format(stats.totalVisits)}</dd></div>
      <div><dt>Estimated unique visitors</dt><dd>${numbers.format(stats.estimatedUniqueVisitors)}</dd></div>
      <div><dt>Waitlist signups</dt><dd>${numbers.format(stats.signups)}</dd></div>
    </dl>
    <section class="admin-card" aria-labelledby="traffic-heading">
      <h2 id="traffic-heading">Visits by day</h2>
      <p>Past seven days, including today, in New York time.</p>
      <ol class="traffic-chart">${chart}</ol>
    </section>
    <section class="admin-card" aria-labelledby="entries-heading">
      <div class="entries-heading">
        <h2 id="entries-heading">Waitlist entries</h2>
        ${rows ? '<a class="button button-outline" href="/admin/waitlist.csv">Download CSV</a>' : ''}
      </div>
      ${rows ? `<div class="entry-search" hidden>
        <label for="entry-search">Search by name or email</label>
        <input id="entry-search" type="search" autocomplete="off" maxlength="254">
        <p class="search-count" role="status"></p>
      </div>
      <div class="table-scroll" role="region" aria-label="Waitlist entries table" tabindex="0">
        <table><thead><tr><th scope="col">Name</th><th scope="col">Date of birth</th><th scope="col">Email</th>
          <th scope="col">Phone</th><th scope="col">Why they joined</th><th scope="col">Joined (ET)</th></tr></thead>
          <tbody>${rows}</tbody></table>
      </div>
      <ul class="entry-cards" role="list" aria-label="Waitlist entries">${cards}</ul>` : '<p>Waitlist entries will appear here after people sign up.</p>'}
    </section>`, rows ? '<script src="/admin/search.js" defer></script>' : '');
}

function waitlistCsv(entries) {
  const header = ['Name', 'Date of birth', 'Email', 'Phone', 'Why they joined', 'Joined (UTC)'];
  const rows = [...entries].reverse().map(entry => [
    entry.name, entry.birthDate, entry.email, entry.phone, entry.reason, entry.joinedAt,
  ]);
  return '\uFEFF' + [header, ...rows].map(row => row.map(value => {
    const text = String(value ?? '');
    const safe = /^[\t\r\n]|^\s*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
}

export function createAdmin(directory, { respond, readForm, getStats, getDailyVisits, getWaitlist }) {
  const credentials = loadCredentials(directory);
  const sessions = new Map();
  let failures = 0;
  let retryAt = 0;

  function send(response, status, type, body, headers) {
    return respond(response, status, type, body, { 'X-Robots-Tag': 'noindex, nofollow', ...headers });
  }

  function cookie(value, age) {
    const secure = process.env.SECURE_COOKIES === '1' ? '; Secure' : '';
    return `admin_session=${value}; Path=/admin; Max-Age=${age}; HttpOnly; SameSite=Strict${secure}`;
  }

  function redirect(response, path, sessionCookie) {
    const headers = { Location: path };
    if (sessionCookie) headers['Set-Cookie'] = sessionCookie;
    return send(response, 303, 'text/plain; charset=utf-8', '', headers);
  }

  return async function handleAdmin(request, response, path) {
    const type = 'text/html; charset=utf-8';
    const id = request.headers.cookie?.match(/(?:^|;\s*)admin_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
    for (const [token, expiry] of sessions) {
      if (expiry <= Date.now()) sessions.delete(token);
    }
    const authenticated = sessions.has(id);
    if (request.method === 'GET' && path === '/admin') {
      if (!authenticated) return redirect(response, '/admin/login');
      return send(response, 200, type, dashboard(getStats(), getDailyVisits(), getWaitlist()));
    }
    if (request.method === 'GET' && path === '/admin/login') {
      if (authenticated) return redirect(response, '/admin');
      if (!credentials) return send(response, 503, type, loginPage('Admin setup is required on the server.'));
      return send(response, 200, type, loginPage());
    }
    if (request.method === 'POST' && ['same-site', 'cross-site'].includes(request.headers['sec-fetch-site'])) {
      return send(response, 403, 'text/plain; charset=utf-8', 'Cross-origin request rejected.');
    }
    if (request.method === 'POST' && path === '/admin/login') {
      if (!credentials) return send(response, 503, type, loginPage('Admin setup is required on the server.'));
      if (Date.now() >= retryAt) {
        failures = 0;
        retryAt = Date.now() + retryWindow;
      }
      if (failures >= 8) {
        return send(response, 429, type, loginPage('Too many attempts. Try again in a few minutes.'), {
          'Retry-After': String(Math.ceil((retryAt - Date.now()) / 1000)),
        });
      }
      const form = await readForm(request, response, 2048);
      if (!form) return;
      // Concurrent requests can finish reading after earlier attempts use the remaining quota.
      if (failures >= 8) return send(response, 429, type, loginPage('Too many attempts. Try again in a few minutes.'));
      const password = form.get('password') || '';
      if (form.get('username') !== username || password.length > 256 ||
          !timingSafeEqual(scryptSync(password, credentials.salt, 64), credentials.hash)) {
        failures++;
        return send(response, 401, type, loginPage('The username or password was incorrect.'));
      }
      failures = 0;
      const token = randomBytes(32).toString('base64url');
      sessions.set(token, Date.now() + sessionAge * 1000);
      return redirect(response, '/admin', cookie(token, sessionAge));
    }
    if (request.method === 'POST' && path === '/admin/logout') {
      sessions.delete(id);
      return redirect(response, '/admin/login', cookie('', 0));
    }
    if (request.method === 'GET' && path === '/admin/waitlist.csv') {
      if (!authenticated) return redirect(response, '/admin/login');
      return send(response, 200, 'text/csv; charset=utf-8', waitlistCsv(getWaitlist()), {
        'Content-Disposition': 'attachment; filename="staten-island-5v5-waitlist.csv"',
      });
    }
    return send(response, 404, 'text/plain; charset=utf-8', 'Not found');
  };
}
