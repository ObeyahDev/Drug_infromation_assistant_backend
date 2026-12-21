-- CreateTable
CREATE TABLE "missing_drug_requests" (
    "id" UUID NOT NULL,
    "query" TEXT NOT NULL,
    "language" "Language" NOT NULL DEFAULT 'ar',
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "missing_drug_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "missing_drug_requests_status_created_at_idx" ON "missing_drug_requests"("status", "created_at" DESC);
