# Staten Island indoor 5v5 waitlist

Run with Node.js 20.10 or newer. The site has no npm dependencies.

```powershell
npm start
```

Open http://127.0.0.1:3000. The landing page and form work with JavaScript disabled.

## Visit and signup counts

Set `ADMIN_TOKEN` to a long random secret before starting the server to enable private reporting.

```powershell
$headers = @{ Authorization = "Bearer $env:ADMIN_TOKEN" }
Invoke-RestMethod http://127.0.0.1:3000/admin/stats -Headers $headers
```

- **Total visits** counts landing-page requests before any interaction, including repeat loads. Requests identified as bots or prefetches, assets, form submissions, and confirmation loads are excluded.
- **Estimated unique visitors** counts random first-party browser cookies. Clearing cookies, blocking them, or using multiple browsers can increase the estimate. Shared browsers can reduce it. Some automated traffic can still count as visits.
- **Signups** counts accepted submissions by distinct email address. The private `/admin/waitlist` endpoint returns the full records for the operators.

## Deployment

Run one Node process behind HTTPS with a persistent volume. Configure `HOST` and `PORT` for the host, point `DATA_DIR` at the volume, set `SECURE_COOKIES=1`, and configure `ADMIN_TOKEN` through the host's secret settings. Forward each landing-page request to the server so it can count it. Keep the data volume and backups private. The service appends to separate files for visits and signups, with no sign-up details stored in the visit file.

The confirmation page appears after a successful submission. Operators can use the waitlist export to send opening and discount details when those are ready.
