# Staten Island indoor 5v5 waitlist

Run with Node.js 20.10 or newer. The site has no npm dependencies.

```powershell
npm start
```

Open http://127.0.0.1:3000. The landing page and form work with JavaScript disabled.

## Admin dashboard

Run `npm run admin:setup` once to create the `admin` login and generate a password. Save the password when it is printed. The server stores its hash in the data directory. Restart the server after setup, then sign in at http://127.0.0.1:3000/admin.

The dashboard shows the lifetime totals, daily visits for the past seven days in New York time, and the full waitlist with a CSV download. Sign in again after a server restart or after eight hours.

For automated reporting, set the optional `ADMIN_TOKEN` to a long random secret before starting the server.

```powershell
$headers = @{ Authorization = "Bearer $env:ADMIN_TOKEN" }
Invoke-RestMethod http://127.0.0.1:3000/admin/stats -Headers $headers
```

- **Total visits** counts landing-page requests before any interaction, including repeat loads. Requests identified as bots or prefetches, assets, form submissions, and confirmation loads are excluded.
- **Estimated unique visitors** counts random first-party browser cookies. Clearing cookies, blocking them, or using multiple browsers can increase the estimate. Shared browsers can reduce it. Some automated traffic can still count as visits.
- **Signups** counts accepted submissions. Duplicate submissions are identified by email when supplied and by normalized phone number for phone-only entries. The private `/admin/waitlist` endpoint returns the full records for the operators.

## Deployment

GitHub Pages publishes a static preview. Use the Node deployment for live signups, visit tracking, and the admin dashboard.

Run one Node process behind HTTPS with a persistent volume. Configure `HOST` and `PORT` for the host, point `DATA_DIR` at the volume, and set `SECURE_COOKIES=1`. Set `ADMIN_PASSWORD` through the host's secret settings to a new password of at least 16 characters. This takes precedence over the generated local password. Forward each landing-page request to the server so it can count it. Keep the data volume and backups private. The service appends to separate visit and signup files.

The confirmation page appears after a successful submission. Operators can use the waitlist export to send opening and discount details when those are ready.
