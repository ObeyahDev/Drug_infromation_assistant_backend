import type { Drug, Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";
import type { Db } from "../../lib/prisma.js";
import { safeSourceUrl } from "../rag/http-rag.client.js";
import type { Language, RagSource } from "../rag/rag.types.js";
import type {
  CreateDrugInput,
  DrugDosage,
  UpdateDrugInput,
} from "./drugs.schemas.js";

export interface PublicDrug {
  id: string;
  nameEn: string;
  nameAr: string;
  activeIngredient: string;
  indications: string[];
  dosages: DrugDosage[];
  sideEffects: string[];
  interactions: string[];
  warnings: string[];
  sourceName: string | null;
  sourceUrl: string;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

function parseDosages(raw: Prisma.JsonValue): DrugDosage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is Prisma.JsonObject =>
        item !== null && typeof item === "object" && !Array.isArray(item),
    )
    .map((d) => ({
      ageGroup: String(d.ageGroup ?? ""),
      dosageForm: String(d.dosageForm ?? ""),
      strength: String(d.strength ?? ""),
      routeAndDirections: String(d.routeAndDirections ?? ""),
    }));
}

export function toPublicDrug(drug: Drug): PublicDrug {
  return {
    id: drug.id,
    nameEn: drug.nameEn,
    nameAr: drug.nameAr,
    activeIngredient: drug.activeIngredient,
    indications: drug.indications,
    dosages: parseDosages(drug.dosages),
    sideEffects: drug.sideEffects,
    interactions: drug.interactions,
    warnings: drug.warnings,
    sourceName: drug.sourceName,
    sourceUrl: drug.sourceUrl,
    createdById: drug.createdById,
    createdAt: drug.createdAt.toISOString(),
    updatedAt: drug.updatedAt.toISOString(),
  };
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function questionMentions(questionLower: string, term: string): boolean {
  const clean = term.trim().toLowerCase();
  if (clean.length < 2) return false;
  // For ASCII/English terms check word boundaries to avoid false positives;
  // for Arabic/mixed terms check substring match.
  if (/^[a-z0-9\s-]+$/i.test(clean)) {
    const re = new RegExp(
      `(?:^|[^a-z0-9])${escapeRegex(clean)}(?:$|[^a-z0-9])`,
      "i",
    );
    return re.test(questionLower);
  }
  return questionLower.includes(clean);
}

export function drugToSourceSnapshot(
  drug: Drug,
  language: Language,
): RagSource {
  const ar = language === "ar";
  const label = ar
    ? `${drug.nameAr} (${drug.nameEn}) — ${drug.activeIngredient}`
    : `${drug.nameEn} (${drug.nameAr}) — ${drug.activeIngredient}`;
  const originLabel = drug.sourceName
    ? ar
      ? `قاعدة بيانات التطبيق · ${drug.sourceName}`
      : `App Database · ${drug.sourceName}`
    : ar
      ? "قاعدة بيانات التطبيق (غير مفهرس تلقائياً في RAG)"
      : "App Database (not auto-indexed in RAG)";

  const parts: string[] = [];
  if (drug.indications.length > 0) {
    parts.push(
      `${ar ? "الاستخدامات" : "Indications"}: ${drug.indications.slice(0, 3).join(ar ? "، " : ", ")}`,
    );
  }
  const dosages = parseDosages(drug.dosages);
  if (dosages.length > 0) {
    const d = dosages[0]!;
    parts.push(
      `${ar ? "الجرعة" : "Dosage"}: ${d.ageGroup} — ${d.dosageForm} ${d.strength} (${d.routeAndDirections})`,
    );
  }
  if (drug.warnings.length > 0) {
    parts.push(
      `${ar ? "تحذيرات" : "Warnings"}: ${drug.warnings.slice(0, 2).join(ar ? "، " : ", ")}`,
    );
  }

  return {
    documentId: `app-drug:${drug.id}`,
    chunkId: "db-record-v1",
    title: `${label} [${originLabel}]`,
    sourceUrl: safeSourceUrl(drug.sourceUrl),
    excerpt:
      parts.join(" | ") ||
      (ar ? "سجل دوائي مضاف من لوحة الإدارة." : "Admin-curated drug record."),
    relevanceScore: 1,
  };
}

export function formatDrugSupplementalContext(drug: Drug): string {
  const dosages = parseDosages(drug.dosages);
  const lines = [
    `[Supplemental verified record from application PostgreSQL database — NOT indexed in DailyMed RAG vector store]`,
    `Drug Name (EN): ${drug.nameEn}`,
    `Drug Name (AR): ${drug.nameAr}`,
    `Active Ingredient: ${drug.activeIngredient}`,
  ];
  if (drug.indications.length)
    lines.push(`Indications: ${drug.indications.join("; ")}`);
  if (dosages.length) {
    lines.push(
      `Dosages: ${dosages
        .map(
          (d) =>
            `${d.ageGroup} | ${d.dosageForm} | ${d.strength} | ${d.routeAndDirections}`,
        )
        .join(" ; ")}`,
    );
  }
  if (drug.sideEffects.length)
    lines.push(`Side Effects: ${drug.sideEffects.join("; ")}`);
  if (drug.interactions.length)
    lines.push(`Drug Interactions: ${drug.interactions.join("; ")}`);
  if (drug.warnings.length) lines.push(`Warnings: ${drug.warnings.join("; ")}`);
  lines.push(
    `Trusted Source: ${drug.sourceName ? `${drug.sourceName} - ` : ""}${drug.sourceUrl}`,
  );
  return lines.join("\n");
}

export function formatDrugFallbackAnswer(
  drugs: Drug[],
  language: Language,
): string {
  const ar = language === "ar";
  const intro = ar
    ? "تم العثور على معلومات الدواء من سجل قاعدة بيانات التطبيق (مصدر إضافي غير مفهرس تلقائياً في فهرس DailyMed RAG):"
    : "Drug information was retrieved from the application's verified database record (supplemental source, not automatically indexed in the DailyMed RAG store):";

  const sections = drugs.map((drug) => {
    const dosages = parseDosages(drug.dosages);
    const lines: string[] = [
      ar
        ? `• **${drug.nameAr} (${drug.nameEn})** — المادة الفعالة: ${drug.activeIngredient}`
        : `• **${drug.nameEn} (${drug.nameAr})** — Active Ingredient: ${drug.activeIngredient}`,
    ];
    if (drug.indications.length) {
      lines.push(
        ar
          ? `  - دواعي الاستخدام: ${drug.indications.join("، ")}`
          : `  - Indications: ${drug.indications.join(", ")}`,
      );
    }
    if (dosages.length) {
      lines.push(ar ? "  - الجرعات:" : "  - Dosages:");
      for (const d of dosages) {
        lines.push(
          ar
            ? `    • ${d.ageGroup} — ${d.dosageForm} (${d.strength}): ${d.routeAndDirections}`
            : `    • ${d.ageGroup} — ${d.dosageForm} (${d.strength}): ${d.routeAndDirections}`,
        );
      }
    }
    if (drug.sideEffects.length) {
      lines.push(
        ar
          ? `  - الآثار الجانبية: ${drug.sideEffects.join("، ")}`
          : `  - Side Effects: ${drug.sideEffects.join(", ")}`,
      );
    }
    if (drug.interactions.length) {
      lines.push(
        ar
          ? `  - التداخلات الدوائية: ${drug.interactions.join("، ")}`
          : `  - Interactions: ${drug.interactions.join(", ")}`,
      );
    }
    if (drug.warnings.length) {
      lines.push(
        ar
          ? `  - التحذيرات: ${drug.warnings.join("، ")}`
          : `  - Warnings: ${drug.warnings.join(", ")}`,
      );
    }
    lines.push(
      ar
        ? `  - المصدر الموثوق: ${drug.sourceName ? `${drug.sourceName} — ` : ""}${drug.sourceUrl}`
        : `  - Trusted Source: ${drug.sourceName ? `${drug.sourceName} — ` : ""}${drug.sourceUrl}`,
    );
    return lines.join("\n");
  });

  return `${intro}\n\n${sections.join("\n\n")}`;
}

export class DrugsService {
  constructor(private readonly db: Db) {}

  async list(q: string | undefined, limit: number) {
    const search = q?.trim();
    return this.db.drug.findMany({
      where: search
        ? {
            OR: [
              { nameEn: { contains: search, mode: "insensitive" } },
              { nameAr: { contains: search, mode: "insensitive" } },
              { activeIngredient: { contains: search, mode: "insensitive" } },
            ],
          }
        : undefined,
      orderBy: [{ updatedAt: "desc" }],
      take: limit,
    });
  }

  async getById(id: string) {
    const drug = await this.db.drug.findUnique({ where: { id } });
    if (!drug) throw new AppError("NOT_FOUND", "Drug not found");
    return drug;
  }

  async create(adminUserId: string, input: CreateDrugInput) {
    return this.db.drug.create({
      data: {
        nameEn: input.nameEn,
        nameAr: input.nameAr,
        activeIngredient: input.activeIngredient,
        indications: input.indications,
        dosages: input.dosages as unknown as Prisma.InputJsonValue,
        sideEffects: input.sideEffects,
        interactions: input.interactions,
        warnings: input.warnings,
        sourceName: input.sourceName ?? null,
        sourceUrl: input.sourceUrl,
        createdById: adminUserId,
      },
    });
  }

  async update(id: string, input: UpdateDrugInput) {
    await this.getById(id);
    return this.db.drug.update({
      where: { id },
      data: {
        ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
        ...(input.nameAr !== undefined ? { nameAr: input.nameAr } : {}),
        ...(input.activeIngredient !== undefined
          ? { activeIngredient: input.activeIngredient }
          : {}),
        ...(input.indications !== undefined
          ? { indications: input.indications }
          : {}),
        ...(input.dosages !== undefined
          ? { dosages: input.dosages as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.sideEffects !== undefined
          ? { sideEffects: input.sideEffects }
          : {}),
        ...(input.interactions !== undefined
          ? { interactions: input.interactions }
          : {}),
        ...(input.warnings !== undefined ? { warnings: input.warnings } : {}),
        ...(input.sourceName !== undefined
          ? { sourceName: input.sourceName }
          : {}),
        ...(input.sourceUrl !== undefined
          ? { sourceUrl: input.sourceUrl }
          : {}),
      },
    });
  }

  async remove(id: string) {
    const { count } = await this.db.drug.deleteMany({ where: { id } });
    if (count === 0) throw new AppError("NOT_FOUND", "Drug not found");
  }

  async logMissingRequest(query: string, language: Language) {
    const trimmed = query.trim().slice(0, 500);
    if (!trimmed) return;
    // Avoid flooding duplicate pending requests for the exact same query.
    const existing = await this.db.missingDrugRequest.findFirst({
      where: { query: trimmed, status: "pending" },
      select: { id: true },
    });
    if (existing) return;
    await this.db.missingDrugRequest.create({
      data: { query: trimmed, language, status: "pending" },
    });
  }

  async listMissingRequests(limit = 50) {
    return this.db.missingDrugRequest.findMany({
      where: { status: "pending" },
      orderBy: [{ createdAt: "desc" }],
      take: limit,
    });
  }

  async resolveMissingRequest(id: string) {
    const { count } = await this.db.missingDrugRequest.updateMany({
      where: { id },
      data: { status: "resolved" },
    });
    if (count === 0) throw new AppError("NOT_FOUND", "Request not found");
  }

  /**
   * Matches admin-curated PostgreSQL drugs mentioned in a user's question.
   * Returns up to 3 most relevant matches.
   */
  async findMatchingForQuestion(question: string): Promise<Drug[]> {
    const qLower = question.toLowerCase();
    // Fetch compact catalog and match accurately in JS (works smoothly for AR & EN).
    const allDrugs = await this.db.drug.findMany({
      orderBy: [{ updatedAt: "desc" }],
      take: 500,
    });
    const matched = allDrugs.filter(
      (drug) =>
        questionMentions(qLower, drug.nameEn) ||
        questionMentions(qLower, drug.nameAr) ||
        questionMentions(qLower, drug.activeIngredient),
    );
    return matched.slice(0, 3);
  }
}
