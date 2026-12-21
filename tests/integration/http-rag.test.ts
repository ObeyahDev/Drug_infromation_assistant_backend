import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpRagClient, safeSourceUrl } from '../../src/modules/rag/http-rag.client.js';
import type { RagQuery } from '../../src/modules/rag/rag.types.js';

/** A fake Python RAG service on a real local port. */
type Behaviour = { status?: number; delayMs?: number; body?: unknown; raw?: string };
let behaviour: Behaviour = {};
let lastRequest: { url?: string; headers: IncomingMessage['headers']; body: unknown } | undefined;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      lastRequest = { url: req.url, headers: req.headers, body: JSON.parse(data || 'null') };
      setTimeout(() => {
        if (res.destroyed) return;
        res.writeHead(behaviour.status ?? 200, { 'Content-Type': 'application/json' });
        res.end(behaviour.raw ?? JSON.stringify(behaviour.body));
      }, behaviour.delayMs ?? 0);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

beforeEach(() => {
  behaviour = {};
  lastRequest = undefined;
});

const okBody = {
  answer: 'Aspirin may cause...',
  language: 'en',
  sources: [
    { document_id: 'doc-123', chunk_id: 'chunk-456', title: 'Drug Reference', source_url: 'https://example.invalid/reference', excerpt: 'Aspirin may cause...', relevance_score: 0.94 },
  ],
  insufficient_evidence: false,
};

const query: RagQuery = {
  question: 'What are the side effects of aspirin?',
  language: 'en',
  conversationContext: [
    { role: 'user', content: 'What is aspirin?' },
    { role: 'assistant', content: 'Aspirin is a medication...' },
  ],
};

const silent = () => {};
const client = (extra: Partial<ConstructorParameters<typeof HttpRagClient>[0]> = {}) =>
  new HttpRagClient({ baseUrl, timeoutMs: 2000, log: silent, ...extra });

describe('HttpRagClient (proposed contract, reference guide section 7)', () => {
  it('sends the snake_case request and maps the response to camelCase', async () => {
    behaviour = { body: okBody };
    const answer = await client({ apiKey: 'rag-key' }).query(query, { requestId: 'req-1' });

    expect(lastRequest?.url).toBe('/api/v1/rag/query');
    expect(lastRequest?.body).toEqual({
      question: query.question,
      language: 'en',
      conversation_context: [
        { role: 'user', content: 'What is aspirin?' },
        { role: 'assistant', content: 'Aspirin is a medication...' },
      ],
    });
    expect(lastRequest?.headers['x-request-id']).toBe('req-1');
    expect(lastRequest?.headers.authorization).toBe('Bearer rag-key');

    expect(answer).toEqual({
      answer: 'Aspirin may cause...',
      language: 'en',
      insufficientEvidence: false,
      sources: [
        { documentId: 'doc-123', chunkId: 'chunk-456', title: 'Drug Reference', sourceUrl: 'https://example.invalid/reference', excerpt: 'Aspirin may cause...', relevanceScore: 0.94 },
      ],
    });
  });

  it('accepts missing optional source fields and insufficient evidence', async () => {
    behaviour = { body: { ...okBody, sources: [{ document_id: 'd', chunk_id: 'c', title: 't' }], insufficient_evidence: true } };
    const answer = await client().query(query);
    expect(answer.insufficientEvidence).toBe(true);
    expect(answer.sources[0]).toEqual({ documentId: 'd', chunkId: 'c', title: 't', sourceUrl: null, excerpt: null, relevanceScore: null });
  });

  it('drops unsafe source URLs', async () => {
    behaviour = { body: { ...okBody, sources: [{ ...okBody.sources[0], source_url: 'javascript:alert(1)' }] } };
    expect((await client().query(query)).sources[0]?.sourceUrl).toBeNull();
    expect(safeSourceUrl('data:text/html,hi')).toBeNull();
    expect(safeSourceUrl('not a url')).toBeNull();
    expect(safeSourceUrl('http://example.invalid/x')).toBe('http://example.invalid/x');
  });

  it.each([
    ['HTTP 500', { status: 500, body: { detail: 'boom' } }],
    ['HTTP 429', { status: 429, body: { detail: 'slow down' } }],
    ['invalid JSON', { raw: '<html>oops' }],
    ['missing fields', { body: { answer: 'x' } }],
    ['unknown language', { body: { ...okBody, language: 'fr' } }],
  ])('maps %s to RAG_UNAVAILABLE', async (_label, b) => {
    behaviour = b as Behaviour;
    await expect(client().query(query)).rejects.toMatchObject({ code: 'RAG_UNAVAILABLE', status: 502 });
  });

  it('maps a slow response to RAG_TIMEOUT', async () => {
    behaviour = { body: okBody, delayMs: 1500 };
    await expect(client({ timeoutMs: 1000 }).query(query)).rejects.toMatchObject({ code: 'RAG_TIMEOUT', status: 504 });
  });

  it('maps an unreachable service to RAG_UNAVAILABLE', async () => {
    await expect(new HttpRagClient({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 2000, log: silent }).query(query)).rejects.toMatchObject({
      code: 'RAG_UNAVAILABLE',
    });
  });
});
