# Cricket Registration API

## Setup

1. Install Node.js 20+ and MongoDB (local service or MongoDB Atlas).
2. Copy `.env.example` to `.env` and set a strong `JWT_SECRET`, `MONGODB_URI`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` (at least 12 characters). Keep `.env` private. Use `HOST=0.0.0.0` only when the API must be reachable from another machine.
3. Run `npm install`.
4. Run `npm run seed:admin` once to create/update the bcrypt-hashed admin account.
5. Start the API with `npm run dev` (or `npm start`).

The API listens on `http://localhost:3001`. The Vite development server proxies `/api` to it. In production, serve the frontend from the same origin or set `FRONTEND_ORIGIN` to the deployed frontend origin.

## API

- `POST /api/registrations` — public registration submission.
- `POST /api/admin/login` — email/password login; returns an HttpOnly JWT cookie.
- `GET /api/admin/registrations` — protected, paginated list with `page`, `limit`, `search`, and `playingRole` query parameters.
- `GET /api/admin/registrations/:id` — protected registration detail.
- `DELETE /api/admin/registrations/:id` — protected deletion.
- `GET /api/admin/dashboard/stats` — protected dashboard totals.

The previous JSON-file server and frontend-stored admin password are no longer used.
