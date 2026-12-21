-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('user', 'admin');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "role" "UserRole" NOT NULL DEFAULT 'user';

-- CreateTable
CREATE TABLE "drugs" (
    "id" UUID NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200) NOT NULL,
    "active_ingredient" VARCHAR(300) NOT NULL,
    "indications" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "dosages" JSONB NOT NULL DEFAULT '[]',
    "side_effects" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "interactions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "warnings" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "source_name" VARCHAR(255),
    "source_url" VARCHAR(2048) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "drugs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "drugs_name_en_idx" ON "drugs"("name_en");
CREATE INDEX "drugs_name_ar_idx" ON "drugs"("name_ar");
CREATE INDEX "drugs_active_ingredient_idx" ON "drugs"("active_ingredient");

-- AddForeignKey
ALTER TABLE "drugs" ADD CONSTRAINT "drugs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
