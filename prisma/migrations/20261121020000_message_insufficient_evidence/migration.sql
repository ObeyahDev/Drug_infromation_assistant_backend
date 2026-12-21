-- AlterTable
-- Persist RAG's insufficient-evidence flag so chat history can show it again.
ALTER TABLE "messages" ADD COLUMN "insufficient_evidence" BOOLEAN NOT NULL DEFAULT false;
