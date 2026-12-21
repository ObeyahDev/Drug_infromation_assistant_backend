# API Integration Guide

This document describes how the frontend and the RAG service integrate with the Drug Information Assistant backend.

## Environments and base URL

- Local development base URL: `http://localhost:4000/api/v1`
- Every API response includes an `X-Request-Id` response header. Send it to support when reporting a failure.
- JSON responses use the envelope `{ "success": true, "data": ... }` unless an error occurs.
- The backend currently uses PostgreSQL for users, sessions, chats, messages, and RAG source snapshots.
- The RAG adapter is configured by `RAG_MODE`. Current default: `mock`; real HTTP integration requires `RAG_MODE=http` and the RAG service details below.

## Frontend authentication and session handling

### Access token

Registration, login, Google login, and refresh return an access token. Keep the access token in memory and send it on protected requests:

```http
Authorization: Bearer <accessToken>
```

The default access-token lifetime is 15 minutes. On a `401`, call `POST /auth/refresh` with cookies enabled. If refresh fails, return the user to sign-in.

### Refresh cookie

The backend sets `refresh_token` as an `HttpOnly` cookie with path `/api/v1/auth`, `SameSite=Strict`, and `Secure` according to `COOKIE_SECURE`. JavaScript cannot read it. Send cookies on auth requests with browser `credentials: "include"` (or equivalent). The refresh cookie is rotated on refresh; logout clears it. Auth cookie endpoints check the request `Origin` against `CORS_ORIGINS`.

### CORS

Set `CORS_ORIGINS` to a comma-separated list of exact frontend origins, for example `http://localhost:5173`. In production, all allowed origins must use HTTPS.

## Response and error formats

Success:

```json
{ "success": true, "data": { "...": "..." } }
```

Error:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request",
    "details": [{ "path": "email", "message": "Invalid email" }]
  }
}
```

Translate/display errors by `error.code`; `message` is a developer-facing English hint. `details` may be `null`, an array of field errors, or an object (for example `{ "userMessageId": "..." }`). Common codes: `VALIDATION_ERROR`, `UNAUTHORIZED`, `INVALID_CREDENTIALS`, `FORBIDDEN`, `NOT_FOUND`, `EMAIL_TAKEN`, `PASSWORD_NOT_SET`, `MESSAGE_IN_PROGRESS`, `RATE_LIMITED`, `RAG_UNAVAILABLE`, `RAG_TIMEOUT`, `GOOGLE_AUTH_DISABLED`, `INTERNAL_ERROR`.

## Endpoints

All paths below are relative to `/api/v1`.

### Health

#### `GET /health`

No authentication. Checks the database connection too.

```json
{
  "success": true,
  "data": { "status": "ok", "database": "ok", "uptimeSeconds": 42 }
}
```

If the database is unavailable, returns HTTP `503` with `success: false` and `status: "degraded"`.

### Authentication

#### `POST /auth/register`

Create an account and session. Body:

```json
{
  "name": "Sara Ali",
  "email": "sara@example.com",
  "password": "at-least-8-chars",
  "preferredLanguage": "ar"
}
```

`name`: 1–100 characters; `email`: valid email; `password`: 8–128 characters; `preferredLanguage`: optional `ar` or `en` (defaults to Arabic). Returns HTTP `201`, `{ user, accessToken }`, and sets the refresh cookie. May return `409 EMAIL_TAKEN`.

#### `POST /auth/login`

Body: `{ "email": "sara@example.com", "password": "..." }`. Returns `{ user, accessToken }` and sets the refresh cookie. Invalid credentials return `401 INVALID_CREDENTIALS`; an account without a password returns `409 PASSWORD_NOT_SET`.

#### `POST /auth/google`

Body: `{ "idToken": "<Google Identity Services ID token>" }`. Returns `{ user, accessToken, isNewUser }` and sets the refresh cookie. Requires `GOOGLE_CLIENT_ID` configured on the backend; otherwise returns `503 GOOGLE_AUTH_DISABLED`. Invalid tokens return `401 GOOGLE_TOKEN_INVALID`.

#### `POST /auth/refresh`

No body. Requires the refresh cookie and an allowed `Origin`; include cookies. Returns a new `{ user, accessToken }` and rotates the cookie. Invalid/expired/reused cookies return `401 REFRESH_TOKEN_INVALID` and clear the cookie.

#### `POST /auth/logout`

No body. Requires an allowed `Origin`; include cookies. Revokes the current refresh session, clears the cookie, and returns `{ "success": true, "data": null }`.

#### `GET /auth/me`

Requires access token. Returns `{ "user": { ... } }`.

### Users

#### `PATCH /users/me`

Requires access token. Body must contain at least one field:

```json
{ "name": "Sara A.", "preferredLanguage": "en" }
```

`name` is 1–100 characters; `preferredLanguage` is `ar` or `en`. Returns the updated `{ user }`.

Public user shape (password hash is never returned):

```json
{
  "id": "uuid",
  "name": "Sara Ali",
  "email": "sara@example.com",
  "emailVerified": false,
  "avatarUrl": null,
  "preferredLanguage": "ar",
  "hasPassword": true,
  "createdAt": "2026-11-21T12:00:00.000Z"
}
```

### Chats

All chat endpoints require an access token. Chats are always scoped to the signed-in user; another user's chat returns `404 NOT_FOUND`.

#### `POST /chats`

Body optional: `{ "title": "Medication questions" }`. Title is optional and 1–200 characters. Returns HTTP `201` with `{ chat }`. A chat created without a title returns `title: null`; the first sent question sets the title automatically (up to 50 Unicode characters).

#### `GET /chats?limit=20&cursor=<nextCursor>`

Returns `{ items: Chat[], nextCursor: string | null }`. `limit` defaults to 20 and must be 1–50. Results are newest activity first. Pass the returned cursor unchanged to fetch the next (older) page.

Chat shape: `{ "id": "uuid", "title": "...", "createdAt": "ISO-8601", "updatedAt": "ISO-8601" }`.

#### `GET /chats/:chatId`

Returns `{ chat }`.

#### `PATCH /chats/:chatId`

Body: `{ "title": "Updated title" }`; title is 1–200 characters. Returns `{ chat }`. Renaming does not change chat activity ordering.

#### `DELETE /chats/:chatId`

Hard-deletes the chat, its messages, and source snapshots. Returns `{ "success": true, "data": null }`.

### Messages

#### `GET /chats/:chatId/messages?limit=20&cursor=<nextCursor>`

Requires access token. Pages walk backward to older messages. The first page is the latest messages; within each page, `items` are ordered oldest to newest so the frontend can prepend the next page directly. `limit` defaults to 20 and must be 1–50. Returns `{ items: Message[], nextCursor }`.

#### `POST /chats/:chatId/messages`

Requires access token. Body:

```json
{ "content": "ما الآثار الجانبية لهذا الدواء؟", "language": "ar" }
```

`content` is trimmed and must be 1–`MESSAGE_MAX_CHARS` characters (default 2000). `language` is optional `ar` or `en`; when omitted, the user's preferred language is used.

Successful response (HTTP `201`):

```json
{
  "success": true,
  "data": {
    "userMessage": {
      "id": "uuid",
      "role": "user",
      "content": "...",
      "language": "ar",
      "status": "completed",
      "insufficientEvidence": false,
      "sources": [],
      "createdAt": "ISO-8601"
    },
    "assistantMessage": {
      "id": "uuid",
      "role": "assistant",
      "content": "...",
      "language": "ar",
      "status": "completed",
      "insufficientEvidence": false,
      "sources": [],
      "createdAt": "ISO-8601"
    },
    "sources": [],
    "insufficientEvidence": false
  }
}
```

Message `status` is `pending`, `completed`, or `failed`. In the current synchronous API, successful calls return completed messages. If RAG fails, the user message is stored with `status: "failed"`, no fabricated assistant response is stored, and the error's `details.userMessageId` identifies the failed question. The UI can offer retry by posting the same question again. Only one in-progress question per chat is allowed; otherwise `409 MESSAGE_IN_PROGRESS`.

Each source has `{ documentId, chunkId, title, sourceUrl, excerpt, relevanceScore }`; optional source values can be `null`. Only HTTP(S) source URLs are returned.

### Pagination cursor

Treat `nextCursor` as opaque: do not decode, edit, or construct it. It is a URL-safe encoded timestamp and UUID. `nextCursor: null` means there are no more results.

## RAG service integration (backend-to-RAG)

The frontend should call the backend's message endpoint, not the RAG service directly. The backend owns chat authorization, context selection, persistence, and source snapshots.

### Current backend configuration

Set these environment variables on the backend:

```dotenv
RAG_MODE=http
RAG_BASE_URL=https://rag-service.example.com
RAG_API_KEY=<optional until auth scheme is confirmed>
RAG_TIMEOUT_MS=30000
RAG_CONTEXT_MAX_MESSAGES=10
```

The adapter currently sends `Authorization: Bearer <RAG_API_KEY>` only when a key is configured. The auth scheme and endpoint contract still require confirmation with the RAG service owner before production use.

### Proposed request contract

The current adapter calls `POST {RAG_BASE_URL}/api/v1/rag/query` with JSON:

```json
{
  "question": "What are common side effects?",
  "language": "en",
  "conversation_context": [
    { "role": "user", "content": "..." },
    { "role": "assistant", "content": "..." }
  ]
}
```

`conversation_context` contains up to `RAG_CONTEXT_MAX_MESSAGES` previous completed messages, oldest first. Failed and pending messages are excluded. No user name, email, or user ID is sent. The request may include `X-Request-Id` for correlation. The adapter uses a timeout and expects JSON.

### Proposed RAG response contract

HTTP `2xx` JSON:

```json
{
  "answer": "Answer grounded in the provided drug references.",
  "language": "en",
  "insufficient_evidence": false,
  "sources": [
    {
      "document_id": "document-123",
      "chunk_id": "chunk-456",
      "title": "Official product information",
      "source_url": "https://example.com/label",
      "excerpt": "Relevant supporting passage...",
      "relevance_score": 0.91
    }
  ]
}
```

`language` must be `ar` or `en`; `sources` must be an array of at most 50; each source must include non-empty `document_id`, `chunk_id`, and `title`. `source_url`, `excerpt`, and `relevance_score` may be absent or `null`. Non-HTTP(S) source URLs are returned to the frontend as `null`. A malformed response or non-2xx status becomes `502 RAG_UNAVAILABLE`; a timeout becomes `504 RAG_TIMEOUT`.

**Contract status:** this HTTP shape is implemented as a proposed contract in `src/modules/rag/http-rag.client.ts`; it has not yet been confirmed by the RAG service team. Confirm endpoint path, authentication, request/response schema, limits, timeout behavior, and error mapping with that team before enabling it in production. Streaming is not implemented.

## Rate limits and operational notes

- Auth endpoints are rate limited per client IP (default 20 requests per 15 minutes).
- Sending messages is rate limited per signed-in user (default 20 requests per minute).
- Rate-limited requests return `429 RATE_LIMITED`.
- Rate-limit state is in process memory; multiple backend instances need a shared store for globally consistent limits.
- Request bodies are limited to 100 KB.
- The current default RAG mode is `mock`. Mock answers are explicitly labelled as fake and must not be treated as medical information.
