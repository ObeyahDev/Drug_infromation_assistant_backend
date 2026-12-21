# Drug Information Assistant — Backend

Express 5 + TypeScript + PostgreSQL (Prisma) API for a bilingual (Arabic / English) drug-information chatbot:
email/password and Google sign-in, per-user chat history, and answers from a RAG service.

Design reference: `../drug-information-assistant-backend-reference.md`.

---

## التشغيل لأول مرة

**المتطلبات:** Node.js 24+، وقاعدة PostgreSQL في أي مكان (على جهازك، أو جهاز تاني، أو على الإنترنت).
لجهاز Mac عبر شبكات مختلفة شوف [docs/postgres-mac-setup.md](docs/postgres-mac-setup.md).

**1. على سيرفر قاعدة البيانات (مرة واحدة):** اعمل المستخدم وقاعدة البيانات.

```bash
psql postgres -f docs/database-setup.sql
psql postgres -c "\password drug_app"
```

**2. على جهاز التطوير:**

```powershell
npm install
npm run setup
```

أول مرة، `npm run setup` بيعمل ملف `.env` فيه `JWT_SECRET` عشوائي. افتح `.env` وعدّل `DATABASE_URL`، وبعدين شغّل `npm run setup` تاني. المرة دي بيتأكد من:

- الإعدادات
- الاتصال بقاعدة البيانات
- إن قاعدة البيانات UTF8 (ضروري للعربي)

وبعدها بيعمل كل الجداول.

**3. التشغيل:**

```powershell
npm run dev
```

ثم افتح `http://localhost:4000/api/v1/health`.

> للتطوير على `http://localhost`: المتصفحات بتقبل الـ Secure cookies على localhost.
> لو استخدمت Postman أو IP غير localhost، حط `COOKIE_SECURE=false` في `.env` (للتطوير بس).

### Scripts

| Command                       | What it does                                                          |
| ----------------------------- | --------------------------------------------------------------------- |
| `npm run setup`               | Create `.env`, check DB connection + UTF8, apply migrations           |
| `npm run dev`                 | Start with auto-reload                                                |
| `npm run build` / `npm start` | Compile to `dist/` / run compiled build                               |
| `npm test`                    | All tests against a throwaway embedded PostgreSQL (no install needed) |
| `npm run typecheck`           | TypeScript check                                                      |
| `npm run db:migrate`          | Apply migrations (production)                                         |
| `npm run db:migrate:dev`      | Create a new migration after editing `prisma/schema.prisma`           |
| `npm run db:status`           | Show applied / pending migrations                                     |

All configuration is documented in [.env.example](.env.example).

---

## API reference

Base path `/api/v1`. Protected routes need `Authorization: Bearer <accessToken>`.
Every response carries `X-Request-Id`.

### Auth

| Method | Route            | Body                                                    | Returns                                             |
| ------ | ---------------- | ------------------------------------------------------- | --------------------------------------------------- |
| POST   | `/auth/register` | `{ name, email, password (8-128), preferredLanguage? }` | 201 `{ user, accessToken }` + refresh cookie        |
| POST   | `/auth/login`    | `{ email, password }`                                   | `{ user, accessToken }` + refresh cookie            |
| POST   | `/auth/google`   | `{ idToken }` (Google Identity Services)                | `{ user, accessToken, isNewUser }` + refresh cookie |
| POST   | `/auth/refresh`  | — (cookie)                                              | `{ user, accessToken }` + rotated cookie            |
| POST   | `/auth/logout`   | — (cookie)                                              | `null`, cookie cleared                              |
| GET    | `/auth/me`       | —                                                       | `{ user }`                                          |
| PATCH  | `/users/me`      | `{ name?, preferredLanguage? }`                         | `{ user }`                                          |

`user` = `{ id, name, email, emailVerified, avatarUrl, preferredLanguage, hasPassword, createdAt }`.

**Tokens:** access token = JWT valid 15 min, keep it **in memory only**. Refresh token = httpOnly cookie valid 30 days,
rotated on every refresh. Send `credentials: 'include'` on `/auth/*` calls. On page load or any 401, call
`/auth/refresh`; if that fails, show the login screen. Reusing an old refresh token signs the user out everywhere.

**Google linking:** a Google sign-in whose verified email matches an existing account joins that account.
If that account's email was never verified, its password is removed and its sessions are revoked
(protects against someone pre-registering a victim's email). The user then signs in with Google.

### Chats

| Method | Route            | Body / query                       | Returns                                                |
| ------ | ---------------- | ---------------------------------- | ------------------------------------------------------ |
| POST   | `/chats`         | `{ title? }`                       | 201 `{ chat }`                                         |
| GET    | `/chats`         | `?limit=20&cursor=` (limit max 50) | `{ items: chat[], nextCursor }`, newest activity first |
| GET    | `/chats/:chatId` | —                                  | `{ chat }`                                             |
| PATCH  | `/chats/:chatId` | `{ title }` (1-200)                | `{ chat }`                                             |
| DELETE | `/chats/:chatId` | —                                  | `null` (messages deleted too)                          |

`chat` = `{ id, title, createdAt, updatedAt }`. **`title` is `null`** until the first question; show a localized
"محادثة جديدة / New chat". The first question becomes the title automatically. Renaming does not reorder the list.

### Messages

| Method | Route                     | Body / query                                   | Returns                                                                |
| ------ | ------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| GET    | `/chats/:chatId/messages` | `?limit=20&cursor=`                            | `{ items: message[], nextCursor }`                                     |
| POST   | `/chats/:chatId/messages` | `{ content (1-2000), language? ('ar'\|'en') }` | 201 `{ userMessage, assistantMessage, sources, insufficientEvidence }` |

`message` = `{ id, role, content, language, status, insufficientEvidence, sources[], createdAt }`;
`source` = `{ documentId, chunkId, title, sourceUrl, excerpt, relevanceScore }` (`sourceUrl`, `excerpt`, `relevanceScore` may be `null`).

- **History paging:** the first page is the **latest** messages; `nextCursor` loads **older** ones.
  Inside each page items are oldest → newest, so prepend a page as-is.
- **Language:** if `language` is omitted, the user's `preferredLanguage` is used.
- **Failures:** if RAG fails, the question is kept with `status: "failed"`, no answer is created, and the error has
  `details.userMessageId`. Show a retry button that sends the question again.
- **One at a time:** sending while the previous answer is still pending → 409 `MESSAGE_IN_PROGRESS`.

### Errors

```json
{
  "success": false,
  "error": {
    "code": "EMAIL_TAKEN",
    "message": "Email is already registered",
    "details": null
  }
}
```

Translate by `code`; `message` is an English developer hint.

| HTTP            | code                                                                                   |
| --------------- | -------------------------------------------------------------------------------------- |
| 400             | `VALIDATION_ERROR` (`details` = `[{ path, message }]`)                                 |
| 401             | `UNAUTHORIZED`, `INVALID_CREDENTIALS`, `GOOGLE_TOKEN_INVALID`, `REFRESH_TOKEN_INVALID` |
| 403             | `FORBIDDEN` (request from an origin not in `CORS_ORIGINS`)                             |
| 404             | `NOT_FOUND` (also for other users' chats)                                              |
| 409             | `EMAIL_TAKEN`, `PASSWORD_NOT_SET` (Google-only account), `MESSAGE_IN_PROGRESS`         |
| 429             | `RATE_LIMITED`                                                                         |
| 500             | `INTERNAL_ERROR`                                                                       |
| 502 / 503 / 504 | `RAG_UNAVAILABLE` / `GOOGLE_AUTH_DISABLED` / `RAG_TIMEOUT`                             |

### Mock RAG (`RAG_MODE=mock`, default)

Answers are labelled `[MOCK]` / `[رد تجريبي]` and are **not medical information**. Put these words in a question
to test UI states: `#insufficient` (no evidence), `#fail` (502), `#timeout` (504).

`RAG_MODE=http` calls `POST {RAG_BASE_URL}/api/v1/rag/query` using the **proposed** contract
(reference guide, section 7), which still needs the RAG team's confirmation.
It is implemented only in `src/modules/rag/http-rag.client.ts`.

---

## Project layout

```text
prisma/schema.prisma, migrations/   app-owned tables only (no vectors)
scripts/setup.ts                    npm run setup
src/config/env.ts                   typed, validated configuration
src/lib/                            errors, pagination, prisma client
src/middlewares/                    auth, errors, rate limits, request id/log
src/modules/auth|users|chats|messages|rag/
tests/unit, tests/integration       vitest + supertest + embedded PostgreSQL
docs/                               database setup SQL, Mac/Tailscale guide
```

## Not done yet

- Confirm the RAG contract (auth, limits, errors, streaming) and adjust `http-rag.client.ts`.
- Google Cloud OAuth client: set `GOOGLE_CLIENT_ID` and add the frontend origins.
- Later decisions: email verification, password reset, streaming, refresh-token cleanup job,
  shared rate-limit store (Redis) if more than one server instance runs.
