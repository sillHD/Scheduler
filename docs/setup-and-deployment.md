# Local Setup and Deployment

## Local run

1. Install Node.js 24 or newer.
2. Copy `.env.example` to `.env`; all current settings have defaults.
3. Run `npm start` and open `http://localhost:3000`.
4. Use the top-right profile selector to switch between the fictional owner and employees.
5. Remove `data/scheduling.sqlite` to reset the local database after stopping the server.

No real employee data or credentials are needed. `npm test` runs the API integration suite.

## Configuration

- `HOST`: bind address, default `0.0.0.0`.
- `PORT`: HTTP port, default `3000`.
- `DATABASE_PATH`: SQLite file path, default `./data/scheduling.sqlite`.
- OpenRouter, n8n, and messaging variables are placeholders for future work and are not read in the current milestone.

## PWA behavior

The manifest and service worker cache the app shell. API responses are not cached. Install prompts depend on browser support and serving over localhost or HTTPS. The first service worker install needs the app shell to be reachable.

## Production work still required

- Replace profile switching with a real identity provider and secure role binding.
- Add CSRF protection, secure-cookie settings behind HTTPS, rate limiting, request logging, and operational error reporting.
- Review SQLite hosting, concurrent writes, backups, and restore procedures.
- Add schema migrations, deployment automation, monitoring, and secret management.
- Add provider-specific webhook verification and identity binding only after Telegram or WhatsApp is chosen.
- Set and verify a public HTTPS origin and PWA icons for the actual deployment.

The current app is a local portfolio demonstration, not a production-ready scheduling service.
