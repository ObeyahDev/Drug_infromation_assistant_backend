import type { Env } from '../../config/env.js';
import { HttpRagClient } from './http-rag.client.js';
import { MockRagClient } from './mock-rag.client.js';
import type { RagClient } from './rag.types.js';

export function createRagClient(env: Env): RagClient {
  switch (env.RAG_MODE) {
    case 'mock':
      return new MockRagClient();
    case 'http':
      // parseEnv guarantees RAG_BASE_URL is set when RAG_MODE=http.
      return new HttpRagClient({ baseUrl: env.RAG_BASE_URL!, timeoutMs: env.RAG_TIMEOUT_MS, apiKey: env.RAG_API_KEY });
  }
}
