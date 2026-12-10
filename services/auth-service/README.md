# auth-service

Basic authentication service: register/login and JWT issuance.

Database setup (Postgres): apply the base schema and migrations `20261029_role_assignments.sql`, `20261030_users_institution_batch_array.sql`, `20261031_pending_signup_profiles.sql`, and `20261032_activity_batch_assignments.sql` in order. If the user-array migration is already applied and the activity-assignment tables are missing, apply only migration `20261032`. Every user row stores its role and `batch_id UUID[]`; new student registrations temporarily have a NULL institution and no batch until profile completion, when the institution is derived from their single selected batch. Name is optional.

Endpoints:
- `POST /auth/register` { email, password }
- `PUT /auth/profile` { batch_id: studentBatchId, name? } (authenticated, completes the student profile)
- `POST /auth/login` { email, password }
- `POST /auth/password-reset/request` { email }
- `POST /auth/password-reset/confirm` { token, password }
- `GET /auth/me` (Authorization: Bearer <token>)

Apply `migrations/20261119_password_reset_tokens.sql` after the existing user migrations to enable password reset for student, teacher, and admin accounts. Auth publishes email jobs to RabbitMQ queue `send-email`; the separate `mail-service` consumes the queue and sends them through SMTP. RabbitMQ and SMTP settings are read from the project-root `.env`, never stored in Postgres. Set `RABBITMQ_HOST`, `RABBITMQ_PORT`, `RABBITMQ_USERNAME`, `RABBITMQ_PASSWORD`, `SMTP_HOST`, `SMTP_PORT` (default `587`), `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASSWORD`; `SMTP_FROM` is optional and defaults to `SMTP_USER`. Set `FRONTEND_URL` to the browser-accessible frontend origin (defaults to `http://localhost:5173`). Reset links expire after 30 minutes and can be used once. Docker Compose overrides the RabbitMQ host to `rabbitmq` for container-to-container communication; use `localhost` for local development.

Env vars used: `POSTGRES_*`, `JWT_ACCESS_TOKEN_SECRET`, `JWT_REFRESH_TOKEN_SECRET`, `BCRYPT_SALT_ROUNDS`, `PORT_AUTH_SERVICE`, and the SMTP settings above.
# Auth Service

Simple scaffold for authentication service. Implements login/refresh and issues JWTs.

Local dev: `npm run dev`.
