# التوثيق الشامل للمشروع — Drug Information Assistant (Backend)

> **الغرض من الملف:** مرجع تقني كامل ومُنظَّم باللغة العربية (مع المصطلحات الإنجليزية المعتمدة) للاستعداد لمناقشة المشروع، يغطي البنية المعمارية، قاعدة البيانات، الأمان والمصادقة، التكامل مع خدمة الـ RAG، الاختبارات، وأبرز أسئلة المناقشة المتوقعة وإجاباتها.

---

## 1. نظرة عامة على المشروع (Project Overview)

**Drug Information Assistant Backend** هو واجهة برمجية (RESTful API) مبنية باستخدام **Express 5** و**TypeScript** و**PostgreSQL (عبر Prisma ORM)** لخدمة مساعد ذكي للمعلومات الدوائية ثنائي اللغة (**العربية `ar` والإنجليزية `en`**).

### المسؤوليات الأساسية للـ Backend
1. **إدارة المستخدمين والمصادقة (Authentication & Users):** تسجيل حسابات بالبريد الإلكتروني وكلمة المرور، أو عبر **Google Sign-In (OAuth 2.0 ID Token)**، وإدارة الجلسات وتفضيلات اللغة.
2. **إدارة المحادثات (Chat History):** إنشاء المحادثات، تسميتها تلقائياً من أول سؤال، إعادة تسميتها، استعراضها بترتيب آخر نشاط، وحذفها.
3. **إدارة الرسائل والتكامل مع خدمة الذكاء الاصطناعي (Messaging & RAG Orchestration):** حفظ أسئلة المستخدم، إرسال السؤال مع سياق المحادثة المحدود لخدمة الـ **RAG (Retrieval-Augmented Generation)**، حفظ الإجابة والمصادر العلمية المرفقة (`MessageSource`)، والتعامل الآمن مع حالات الفشل أو نقص الأدلة (`insufficientEvidence`).

### مبدأ فصل المسؤوليات (Separation of Concerns)
هذا الخادم يدير **بيانات التطبيق فقط** (المستخدمون، الجلسات، المحادثات، الرسائل، لقطات المصادر). أما **المستندات الدوائية والـ Embeddings والـ Vector Database** فتُدار بالكامل داخل خدمة الـ RAG المستقلة (Python Service)، ولا يتم تخزين أي متجهات (Vectors) داخل قاعدة بيانات التطبيق.

---

## 2. التقنيات والمكتبات المستخدمة (Tech Stack)

| الفئة | التقنية / المكتبة | الدور وسبب الاختيار |
| :--- | :--- | :--- |
| **Runtime & Language** | Node.js (>=24) + TypeScript 7 (ESM) | أمان الأنواع (Type Safety) في وقت التطوير، ودعم حديث للوحدات (ES Modules) و`process.loadEnvFile` و`AbortSignal.timeout`. |
| **Web Framework** | Express 5 (`express@^5.3.0`) | يدعم الوعود (Async/Await) تلقائياً في الـ Route Handlers دون الحاجة لـ `try/catch` متكرر لتمرير الأخطاء إلى `errorHandler`. |
| **Database & ORM** | PostgreSQL + Prisma 7 (`@prisma/adapter-pg`) | قاعدة بيانات علائقية قوية تدعم UTF-8 (ضروري للنصوص العربية) والمعاملات (Transactions) والأقفال (Row Locks)، مع Prisma لكتابة استعلامات آمنة النوع. |
| **Validation** | Zod (`zod@^4.6.7`) | التحقق الصارم من مدخلات الطلبات (Request Body/Query) ومن متغيرات البيئة (`env.ts`) ومن مخرجات خدمة الـ RAG. |
| **Password Hashing** | `@node-rs/argon2` | يستخدم خوارزمية **Argon2id** (توصية OWASP الأولى) المقاومة لهجمات كروت الشاشة (GPU) والـ Side-channel. |
| **Tokens (JWT)** | `jose` | مكتبة خفيفة ومعتمدة لتوقيع والتحقق من الـ Access Tokens باستخدام `HS256` مع التحقق من `iss` و`aud` و`exp`. |
| **Google OAuth** | `google-auth-library` | التحقق الرسمي من صحة `idToken` القادم من Google Identity Services وتوقيعه ومطابقة `audience`. |
| **Security Middlewares** | `helmet`, `cors`, `express-rate-limit` | إضافة رؤوس الأمان (Security Headers)، تقييد الأصول المسموحة (CORS)، ومنع هجمات التخمين والضغط المفرط (Rate Limiting). |
| **Testing** | Vitest + Supertest + `embedded-postgres` | تشغيل اختبارات الوحدة والتكامل بسرعة ضد قاعدة PostgreSQL حقيقية مؤقتة في الذاكرة/القرص دون الحاجة لتثبيت خادم خارجي. |

---

## 3. الهيكل المعماري للمشروع (Project Structure)

يتبع المشروع بنية **Modular Architecture** مقسمة حسب النطاق الوظيفي (Feature/Module-based):

```text
├── prisma/
│   ├── schema.prisma          # تعريف الجداول والعلاقات والفهارس
│   └── migrations/            # سجل ترحيلات قاعدة البيانات
├── scripts/
│   └── setup.ts               # سكربت الإعداد الأولي (إنشاء .env، فحص UTF8، تشغيل migrations)
├── src/
│   ├── server.ts              # نقطة الدخول: تحميل .env، تشغيل الخادم، Graceful Shutdown (SIGINT/SIGTERM)
│   ├── app.ts                 # تجميع التطبيق (createApp) وحقن التبعيات (Dependency Injection) لتسهيل الاختبار
│   ├── config/
│   │   └── env.ts             # التحقق من متغيرات البيئة عبر Zod (يرفض التشغيل إذا نقصت أو تعارضت في الإنتاج)
│   ├── lib/
│   │   ├── prisma.ts          # تهيئة PrismaClient مع محول pg
│   │   ├── errors.ts          # تعريف AppError وأكواد الأخطاء الموحدة (ERROR_CODES)
│   │   └── pagination.ts      # منطق Cursor-based (Keyset) Pagination المشفر بـ Base64URL
│   ├── middlewares/
│   │   ├── request-context.ts # توليد X-Request-Id وتسجيل الطلبات بصيغة JSON دون تسريب بيانات حساسة
│   │   ├── auth.ts            # requireAuth (Bearer JWT) و requireAllowedOrigin (حماية CSRF)
│   │   ├── rate-limit.ts      # تقييد المعدل: per-IP للمصادقة، و per-User للرسائل
│   │   └── error-handler.ts   # المعالج المركزي للأخطاء (AppError / ZodError / body-parser / 500)
│   └── modules/
│       ├── auth/              # التسجيل، الدخول، Google OAuth، تدوير التوكن، الخروج
│       ├── users/             # عرض وتحديث بيانات المستخدم (DTO)
│       ├── chats/             # إدارة المحادثات (CRUD + ملكية المستخدم)
│       ├── messages/          # إرسال الأسئلة، جلب التاريخ، بناء السياق
│       └── rag/               # نمط المحول (Adapter Pattern): واجهة RagClient + MockRagClient + HttpRagClient
└── tests/
    ├── unit/                  # اختبارات التحقق من البيئة وموثق جوجل
    └── integration/           # اختبارات شاملة للمسارات والأمان وقاعدة البيانات
```

### ميزة تصميم `createApp(deps)` (Dependency Injection)
في `src/app.ts`، يتم تمرير `env` و`db` واختيارياً `googleVerifier` و`ragClient` كمعاملات للدالة `createApp`. هذا التصميم يسمح في الاختبارات بتمرير Mock لـ Google أو RAG دون تعديل كود الإنتاج.

---

## 4. تصميم قاعدة البيانات (Database Schema)

تم تصميم القاعدة في `prisma/schema.prisma` وتحتوي على **6 جداول** و**4 أنواع تعداد (Enums)**:

### الـ Enums
- `AuthProvider`: `local` | `google`
- `Language`: `ar` | `en`
- `MessageRole`: `user` | `assistant`
- `MessageStatus`: `pending` | `completed` | `failed`

### الجداول والعلاقات
1. **`users`**:
   - يخزن بيانات المستخدم الأساسية (`id` UUID, `name`, `email` Unique, `emailVerified`, `passwordHash` اختياري لحسابات Google فقط، `avatarUrl`, `preferredLanguage` الافتراضي `ar`).
2. **`auth_identities`**:
   - يربط المستخدم بمزود الهوية (`provider` + `providerUserId` فريد مركب `@@unique([provider, providerUserId])`).
   - يسمح للمستخدم الواحد أن يمتلك أكثر من طريقة دخول (مثلاً Local + Google) مرتبطة بنفس حساب `User`.
3. **`refresh_tokens`**:
   - يخزن **Hash (SHA-256)** فقط للتوكن (`tokenHash` بطول 64 حرفاً)، وليس التوكن الخام أبداً.
   - يحتوي على `expiresAt`, `revokedAt`, `replacedBy` لتتبع سلسلة التدوير (Rotation Chain) واكتشاف إعادة الاستخدام.
4. **`chats`**:
   - `title` يكون `null` عند الإنشاء، ويُملأ تلقائياً بأول ~50 حرفاً من أول سؤال (باستخدام `Array.from` حتى لا تنكسر الحروف العربية المركبة أو الإيموجي).
   - `updatedAt` يتحدث **عند إضافة رسالة جديدة فقط** وليس عند تعديل العنوان (`rename`)، حتى لا يتغير ترتيب المحادثات لمجرد تغيير الاسم.
   - مفهرس بـ `@@index([userId, updatedAt(sort: Desc), id(sort: Desc)])` لتسريع استعلام القائمة والـ Cursor Pagination.
5. **`messages`**:
   - تخزن رسائل `user` و`assistant` مع `status` (`pending` -> `completed` أو `failed`) وحقل `insufficientEvidence` لرسائل المساعد.
   - مفهرسة بـ `@@index([chatId, createdAt, id])`.
6. **`message_sources`**:
   - لقطة (Snapshot) للمصادر العلمية المرجعة مع كل إجابة (`documentId`, `chunkId`, `title`, `sourceUrl`, `excerpt`, `relevanceScore`, `position`).
   - **ملاحظة مهمة:** `documentId` و`chunkId` هي معرفات نصية قادمة من خدمة الـ RAG وليست Foreign Keys، لأن قاعدة البيانات هذه لا تملك مستندات الـ RAG.

> **سياسة الحذف:** جميع العلاقات تستخدم `onDelete: Cascade`؛ فعند حذف محادثة تُحذف رسائلها ومصادرها تلقائياً، وعند حذف مستخدم تُحذف جلساته وهوياته ومحادثاته.

---

## 5. نظام المصادقة والأمان (Authentication & Security)

هذا الجزء من أقوى نقاط المشروع ويحتوي على دفاعات متقدمة على مستوى الصناعة:

### أ. استراتيجية التوكن المزدوج (Dual-Token Architecture)
1. **Access Token (JWT):**
   - قصير العمر (15 دقيقة افتراضياً)، يُوقّع بـ `HS256` عبر مكتبة `jose`.
   - يُرسل في جسم الاستجابة (JSON) ويحتفظ به الـ Frontend **في الذاكرة (In-Memory) فقط** (لا يُخزن في `localStorage` للحماية من XSS).
   - يُرسل في الهيدر: `Authorization: Bearer <accessToken>`.
2. **Refresh Token (Opaque Cookie):**
   - عشوائي (32 بايت `base64url`) صالح لمدة 30 يوماً.
   - يُخزن في **Cookie** بخصائص أمان قصوى: `httpOnly: true` (لا يقرأه JavaScript)، `sameSite: "strict"`، `secure: true` (في الإنتاج)، ومقيّد بالمسار `path: "/api/v1/auth"` حتى لا يُرسل مع كل طلب API.
   - يُخزن في قاعدة البيانات كـ **SHA-256 Hash** فقط، بحيث لو تسربت قاعدة البيانات لا يستطيع المهاجم استخدام التوكنات.

### ب. تدوير الـ Refresh Token واكتشاف السرقة (Token Rotation & Reuse Detection)
في `AuthService.refresh`:
- كل مرة يُستخدم فيها الـ Refresh Token، يتم إصدار توكن جديد وتعليم القديم بـ `revokedAt` و`replacedBy`.
- **الحماية من السباق (Race Condition):** يتم التحديث بشرط `where: { id: stored.id, revokedAt: null }`. إذا قام طلبان متوازيان بتدوير نفس التوكن، ينجح واحد فقط (`count === 1`) ويفشل الآخر.
- **اكتشاف إعادة الاستخدام (Reuse Detection):** إذا حاول أحد استخدام توكن سبق إبطاله (`stored.revokedAt !== null`)، يعتبر النظام أن التوكن مسروق، فيقوم فوراً بـ **إلغاء جميع جلسات هذا المستخدم (`revokeAllForUser`)** لإجباره على تسجيل الدخول مجدداً.

### ج. حماية كلمات المرور وهجمات التوقيت (Argon2id & Timing Attack Defence)
- تُشفر كلمات المرور بـ **Argon2id**.
- عند تسجيل الدخول ببريد إلكتروني غير موجود، تستدعي الدالة `burnPasswordCheck(password)` التي تقوم بعملية تحقق وهمية بنفس تكلفة Argon2، حتى **لا يكشف زمن الاستجابة** ما إذا كان البريد مسجلاً في النظام أم لا (User Enumeration Defence).

### د. تسجيل الدخول بـ Google والدفاع ضد Pre-Account Takeover
في `AuthService.loginWithGoogle`:
1. التحقق من أن `emailVerified === true` في توكن Google.
2. البحث أولاً بـ `(provider: 'google', providerUserId: sub)` وليس بالإيميل فقط.
3. إذا لم يوجد، نبحث بالإيميل في جدول `users`:
   - إذا وُجد مستخدم بنفس الإيميل وكان **غير مؤكد (`emailVerified: false`)**، فهناك احتمال أن شخصاً آخر سجل هذا الإيميل مسبقاً قبل المالك الحقيقي (هجوم Pre-Account Takeover).
   - **الدفاع:** بما أن Google أثبت ملكية الإيميل الآن، يقوم الخادم داخل Transaction بـ: ربط هوية Google، **حذف `passwordHash` القديم**، **وإلغاء كل `refreshTokens` السابقة**، وتفعيل `emailVerified: true`.

### هـ. دفاعات إضافية (CORS, CSRF, Rate Limit, Privacy Logging)
- **حماية CSRF لمسارات الكوكيز:** مسارات `/auth/refresh` و`/auth/logout` محمية بـ `requireAllowedOrigin(env.CORS_ORIGINS)` الذي يرفض أي طلب متصفح يحمل `Origin` غير مدرج في القائمة البيضاء بـ `403 FORBIDDEN`.
- **Rate Limiting:**
  - مسارات المصادقة: 20 طلب / 15 دقيقة **لكل IP** (لحماية الدخول من Brute-force).
  - مسار إرسال الرسائل: 20 طلب / دقيقة **لكل مستخدم (`userId`)** لأن كل سؤال يستهلك استدعاء LLM مكلف.
- **خصوصية السجلات (Privacy-Preserving Logging):** ملف `request-context.ts` يسجل سطر JSON يحتوي على `requestId`, `method`, `path`, `status`, `durationMs`, `userId` فقط — **ولا يسجل أبداً** `headers` أو `body` أو `query` لأن الأسئلة الطبية بيانات صحية حساسة والهيدرز تحتوي على التوكنات.
- **عزل البيانات (Authorization):** جميع استعلامات `ChatsService` و`MessagesService` مقيدة بـ `userId`. إذا طلب مستخدم محادثة مستخدم آخر، يحصل على `404 NOT_FOUND` (وليس 403) حتى لا يعرف أصلاً بوجود المعرف.

---

## 6. دورة حياة الرسالة والتكامل مع خدمة الـ RAG

### خطوات تنفيذ `POST /api/v1/chats/:chatId/messages` في `MessagesService.send`:
1. **منع التزامن (Concurrency Serialization):**
   - تبدأ معاملة (Transaction) وتستخدم قفل صف على قاعدة البيانات:
     `SELECT title FROM chats WHERE id = ... AND user_id = ... FOR UPDATE`
   - هذا القفل يمنع إرسال سؤالين في نفس اللحظة لنفس المحادثة.
2. **تنظيف الرسائل المعلقة القديمة (Stale Pending Recovery):**
   - أي رسالة بقيت بحالة `pending` لأكثر من دقيقتين (`STALE_PENDING_MS`) تُحوَّل إلى `failed` (لحماية المستخدم لو تعطل الخادم فجأة).
   - إذا كانت هناك رسالة `pending` حالية، يرفض الطلب بـ `409 MESSAGE_IN_PROGRESS`.
3. **حفظ سؤال المستخدم وتحديث العنوان:**
   - تُحفظ رسالة المستخدم بحالة `pending`، وإذا كان `chat.title === null` يتم توليده من أول 50 حرفاً من السؤال.
4. **بناء السياق (Context Building):**
   - تُجلب آخر `N` رسائل مكتملة (`status: "completed"`، والافتراضي `RAG_CONTEXT_MAX_MESSAGES = 10`) بترتيب من الأقدم للأحدث (الرسائل الفاشلة تُستبعد).
5. **استدعاء خدمة الـ RAG (`RagClient`):**
   - يُطبق نمط **Adapter Pattern**: الواجهة `RagClient` تفصل منطق الأعمال عن التفاصيل التقنية للاتصال.
   - في وضع التطوير (`RAG_MODE=mock`) يعمل `MockRagClient` ويدعم كلمات اختبار خاصة: `#insufficient`, `#fail`, `#timeout`.
   - في وضع الإنتاج (`RAG_MODE=http`) يعمل `HttpRagClient` ويرسل طلب `POST {RAG_BASE_URL}/api/v1/rag/query` مع مهلة زمنية `AbortSignal.timeout(RAG_TIMEOUT_MS)` وتمرير `X-Request-Id` لتتبع الأخطاء عبر الخدمتين.
   - **الخصوصية:** لا يتم إرسال اسم المستخدم أو بريده أو معرّفه إلى خدمة الـ RAG مطلقاً (فقط السؤال واللغة وسياق المحادثة).
   - **تطهير الروابط (`safeSourceUrl`):** أي رابط مصدر لا يبدأ بـ `http://` أو `https://` (مثل `javascript:` أو `data:`) يتحول إلى `null` لمنع XSS في الواجهة الأمامية.
6. **حفظ النتيجة أو معالجة الفشل:**
   - **عند النجاح:** داخل Transaction، تتحول رسالة المستخدم إلى `completed`، وتُنشأ رسالة المساعد مع `sources` و`insufficientEvidence`.
   - **عند الفشل:** تتحول رسالة المستخدم إلى `failed` ولا تُنشأ أي إجابة وهمية، ويُرجع الخادم خطأ (`502 RAG_UNAVAILABLE` أو `504 RAG_TIMEOUT`) وبداخله `details: { userMessageId }` ليعرض التطبيق زر إعادة المحاولة.

---

## 7. الترقيم المعتمد على المؤشر (Cursor-Based Pagination)

يعتمد النظام في قوائم المحادثات (`GET /chats`) وتاريخ الرسائل (`GET /chats/:chatId/messages`) على **Keyset / Cursor Pagination** بدلاً من `OFFSET / LIMIT`:
- **آلية العمل:** المؤشر عبارة عن `(timestamp, id)` مشفّر بـ `Base64URL` (مثلاً `2026-12-10T10:00:00.000Z|uuid`).
- **لماذا ثنائي `(timestamp, id)`؟** لأن رسالتين أو محادثتين قد تشتركان في نفس اللحظة الزمنية (Millisecond)، ووجود الـ `id` يضمن عدم تكرار أو تخطي أي عنصر أبداً.
- **لماذا `limit + 1`؟** يجلب الخادم `limit + 1` صفوف؛ إذا عاد `limit + 1` فهذا يعني أن هناك صفحة تالية دون الحاجة لاستعلام `COUNT(*)` مكلف.
- **اتجاه عرض الرسائل:** الاستعلام يجلب أحدث الرسائل (`ORDER BY createdAt DESC`)، ثم يعكس المصفوفة (`page.items.reverse()`) قبل الإرسال؛ لتصل الصفحة الأولى مرتبة من الأقدم للأحدث وجاهزة للعرض، وعند التمرير للأعلى يجلب `nextCursor` الرسائل الأقدم.

---

## 8. ملخص نقاط النهاية (API Endpoints) والأخطاء القياسية

المسار الأساسي لجميع الطلبات: `/api/v1`

| المجموعة | المسار | الوصف | الحماية |
| :--- | :--- | :--- | :--- |
| **Health** | `GET /health` | فحص حالة الخادم والاتصال بقاعدة البيانات (`SELECT 1`) | عام |
| **Auth** | `POST /auth/register` | إنشاء حساب جديد + جلسة | Rate Limit (IP) |
| **Auth** | `POST /auth/login` | تسجيل دخول بالبريد وكلمة المرور | Rate Limit (IP) |
| **Auth** | `POST /auth/google` | تسجيل دخول/ربط عبر Google ID Token | Rate Limit (IP) |
| **Auth** | `POST /auth/refresh` | تدوير Refresh Cookie وإصدار Access Token جديد | Rate Limit + Origin Check |
| **Auth** | `POST /auth/logout` | إبطال Refresh Token ومسح الكوكي | Origin Check |
| **Auth** | `GET /auth/me` | جلب بيانات المستخدم الحالي | Bearer JWT |
| **Users** | `PATCH /users/me` | تحديث الاسم أو اللغة المفضلة (`ar` / `en`) | Bearer JWT |
| **Chats** | `POST /chats`, `GET /chats` | إنشاء محادثة جديدة / عرض قائمة المحادثات | Bearer JWT |
| **Chats** | `GET/PATCH/DELETE /chats/:chatId` | عرض محادثة / تعديل العنوان / حذف نهائي | Bearer JWT + ملكية |
| **Messages** | `GET /chats/:chatId/messages` | جلب تاريخ الرسائل بـ Cursor Pagination | Bearer JWT + ملكية |
| **Messages** | `POST /chats/:chatId/messages` | إرسال سؤال والحصول على إجابة RAG + المصادر | Bearer JWT + Rate Limit (User) |

### صيغة الأخطاء الموحدة (`AppError`)
كل الأخطاء تخرج بصيغة ثابتة ليستطيع الـ Frontend ترجمتها بناءً على `code`:
```json
{
  "success": false,
  "error": {
    "code": "MESSAGE_IN_PROGRESS",
    "message": "Wait for the previous answer before sending another question",
    "details": null
  }
}
```

---

## 9. استراتيجية الاختبارات (Testing Strategy)

يستخدم المشروع **Vitest** مع **Supertest** و**`embedded-postgres`** (قاعدة PostgreSQL حقيقية تعمل تلقائياً أثناء الاختبار وتُحذف بعده):
- **Unit Tests (`tests/unit/`):**
  - `env.test.ts`: التأكد من رفض الإعدادات الخاطئة (مثل `COOKIE_SECURE=false` أو CORS بدون `https://` في الإنتاج).
  - `google-verifier.test.ts`: التحقق من معالجة توكنات Google الصالحة وغير الصالحة.
- **Integration Tests (`tests/integration/`):**
  - `auth.test.ts` & `google-auth.test.ts`: التسجيل، الدخول، تدوير التوكن، اكتشاف إعادة الاستخدام، وربط حساب Google غير المؤكد.
  - `chats.test.ts` & `messages.test.ts`: عزل المستخدمين، الترقيم، العنوان التلقائي، التزامن (`409`)، وحفظ المصادر.
  - `http-rag.test.ts`: محاكاة خادم RAG عبر HTTP واختبار الـ Timeout والأخطاء والروابط الضارة.
  - `security.test.ts`: اختبار CSRF Origin check، Rate Limiting، وHelmet.

---

## 10. أسئلة المناقشة المتوقعة وإجاباتها النموذجية (Defense Q&A)

### س1: لماذا فصلتم قاعدة بيانات التطبيق عن قاعدة بيانات الـ RAG (الـ Vectors)؟
**الإجابة:** لفصل المسؤوليات (Separation of Concerns) وتحسين الأداء وقابلية التوسع. بيانات التطبيق (مستخدمون، جلسات، محادثات) هي بيانات علائقية تحتاج ACID Transactions، بينما البحث الدلالي والـ Embeddings يتم داخل خدمة Python المتخصصة في الـ RAG. تطبيقنا يحتفظ فقط بلقطة (Snapshot) من المصادر في `message_sources` حتى تبقى الإجابات التاريخية موثقة حتى لو تغيرت المستندات في خدمة الـ RAG لاحقاً.

### س2: كيف تضمن عدم سرقة جلسة المستخدم (Session Hijacking) باستخدام التوكنات؟
**الإجابة:** نستخدم نظام Dual-Token: الـ Access Token عمره 15 دقيقة فقط ويُحفظ في الذاكرة (لا في `localStorage` لمنع XSS). أما الـ Refresh Token فيُحفظ في `httpOnly`, `sameSite: strict` Cookie مقيدة بمسار `/api/v1/auth`، ويُخزن في القاعدة كـ SHA-256 Hash فقط. والأهم أننا نطبق **Token Rotation with Reuse Detection**: كل تحديث يُبطل التوكن القديم ويصدر جديداً؛ فإذا استُخدم توكن قديم مرة أخرى (دليل على سرقته)، نُلغي فوراً جميع جلسات المستخدم.

### س3: ماذا يحدث لو أرسل المستخدم طلبين متزامنين لـ `/auth/refresh` في نفس اللحظة؟
**الإجابة:** داخل Transaction في `AuthService.refresh`، ننفذ تحديثاً شرطياً (`updateMany` بشرط `revokedAt: null`). قاعدة البيانات تضمن أن طلباً واحداً فقط سيحصل على `count === 1` وينجح، بينما يحصل الطلب الثاني على `count === 0` ويرفض بـ `REFRESH_TOKEN_INVALID`.

### س4: ماذا لو ضغط المستخدم على زر الإرسال مرتين بسرعة في نفس المحادثة؟
**الإجابة:** في `MessagesService.send`، نستخدم قفل صف في PostgreSQL (`SELECT ... FROM chats WHERE ... FOR UPDATE`) داخل Transaction. هذا القفل يجعل الطلب الثاني ينتظر انتهاء إنشاء رسالة المستخدم الأولى بحالة `pending`، ثم يكتشف وجود رسالة `pending` فيرجع فوراً `409 MESSAGE_IN_PROGRESS` بدلاً من إرسال سؤالين متكررين للـ RAG.

### س5: لو تعطل الخادم أثناء معالجة سؤال وبقيت الرسالة في حالة `pending`، هل يتوقف الشات للأبد؟
**الإجابة:** لا. عند أي محاولة إرسال جديدة، يفحص الخادم الرسائل الـ `pending` التي مر عليها أكثر من دقيقتين (`STALE_PENDING_MS`) ويحولها تلقائياً إلى `failed`، مما يسمح للمستخدم بإكمال المحادثة بشكل طبيعي.

### س6: ما هو هجوم Pre-Account Takeover وكيف تعاملتم معه في Google Login؟
**الإجابة:** يحدث هذا الهجوم عندما يقوم مهاجم بالتسجيل المسبق ببريد إلكتروني لشخص آخر لم يؤكد بريده بعد، منتظراً أن يدخل الضحية لاحقاً بـ Google فيرتبط بالحساب الذي يملك المهاجم كلمة مروره. في `loginWithGoogle`، إذا وجدنا حساباً محلياً غير مؤكد (`emailVerified: false`)، نقوم بحذف `passwordHash` وإلغاء جميع `refreshTokens` السابقة قبل ربط حساب Google، لأن Google أثبت الآن ملكية البريد الحقيقية.

### س7: كيف تحمون خصوصية البيانات الطبية للمستخدمين؟
**الإجابة:**
1. **في السجلات (Logs):** لا نسجل أبداً `req.body` أو `headers` أو `query`؛ نسجل فقط المعرفات والمسار ورمز الحالة.
2. **مع خدمة الـ RAG:** نرسل فقط نص السؤال واللغة وسياق آخر 10 رسائل، ولا نرسل اسم المستخدم أو بريده أو الـ `userId`.
3. **في الصلاحيات:** أي محاولة للوصول لمحادثة مستخدم آخر تُرجع `404` وليس `403` لمنع كشف وجود المعرفات (IDOR Protection).

### س8: لماذا استخدمتم Cursor-Based Pagination بدلاً من `OFFSET / LIMIT`؟
**الإجابة:** لأن `OFFSET` يصبح بطيئاً جداً مع تضخم الجداول (لأنه يمسح الصفوف المتخطاة)، كما أنه يسبب تكراراً أو فقداناً للعناصر إذا أُضيفت رسائل جديدة أثناء التصفح. أما Keyset/Cursor Pagination باستخدام `(timestamp, id)` فيعتمد مباشرة على الفهرس (Index) ويعطي أداءً ثابتاً $O(1)$ بغض النظر عن عمق الصفحة، ووجود `id` مع `timestamp` يحل مشكلة تساوي الأوقات.

### س9: لماذا استخدمتم `burnPasswordCheck` عند فشل العثور على الإيميل في تسجيل الدخول؟
**الإجابة:** لمنع هجمات التوقيت (Timing Attacks). خوارزمية Argon2id بطيئة عمداً؛ فلو رجعنا خطأً فورياً عند عدم وجود الإيميل، سيلاحظ المهاجم أن الرد السريع يعني أن الإيميل غير مسجل والرد البطيء يعني أنه مسجل. تنفيذ تحقق وهمي يساوي الزمن في الحالتين.

### س10: كيف تتعاملون مع عدم جاهزية خدمة الـ RAG أثناء التطوير أو تعطلها في الإنتاج؟
**الإجابة:** استخدمنا نمط المحول (**Adapter Pattern**) عبر واجهة `RagClient`. أثناء التطوير نستخدم `MockRagClient` (`RAG_MODE=mock`) الذي يدعم محاكاة الحالات الحدية (`#insufficient`, `#fail`, `#timeout`). وعند ربط الخدمة الحقيقية (`RAG_MODE=http`)، يقوم `HttpRagClient` بفرض مهلة زمنية (`AbortSignal.timeout`) والتحقق من استجابة الـ RAG عبر `Zod` وتطهير روابط المصادر (`safeSourceUrl`) لمنع XSS، دون الحاجة لتعديل أي كود في `MessagesService`.
