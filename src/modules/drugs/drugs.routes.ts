import { Router } from "express";
import { parseId } from "../../lib/pagination.js";
import { currentUserId } from "../../middlewares/auth.js";
import {
  createDrugSchema,
  listDrugsQuerySchema,
  updateDrugSchema,
} from "./drugs.schemas.js";
import { toPublicDrug, type DrugsService } from "./drugs.service.js";

/** Mounted at /api/v1/admin/drugs behind requireAuth + requireAdmin(db). */
export function adminDrugsRouter(deps: { drugs: DrugsService }) {
  const { drugs } = deps;
  const router = Router();

  router.get("/", async (req, res) => {
    const { q, limit } = listDrugsQuerySchema.parse(req.query);
    const items = await drugs.list(q, limit);
    res.json({
      success: true,
      data: { items: items.map(toPublicDrug) },
    });
  });

  // Must be declared before /:drugId so Express doesn't treat "requests" as a UUID param.
  router.get("/requests", async (_req, res) => {
    const items = await drugs.listMissingRequests(50);
    res.json({
      success: true,
      data: {
        items: items.map((r) => ({
          id: r.id,
          query: r.query,
          language: r.language,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
        })),
      },
    });
  });

  router.patch("/requests/:requestId/resolve", async (req, res) => {
    await drugs.resolveMissingRequest(
      parseId(req.params.requestId, "Request"),
    );
    res.json({ success: true, data: null });
  });

  router.get("/:drugId", async (req, res) => {
    const drug = await drugs.getById(parseId(req.params.drugId, "Drug"));
    res.json({
      success: true,
      data: { drug: toPublicDrug(drug) },
    });
  });

  router.post("/", async (req, res) => {
    const input = createDrugSchema.parse(req.body);
    const drug = await drugs.create(currentUserId(req), input);
    res.status(201).json({
      success: true,
      data: { drug: toPublicDrug(drug) },
    });
  });

  router.patch("/:drugId", async (req, res) => {
    const id = parseId(req.params.drugId, "Drug");
    const input = updateDrugSchema.parse(req.body);
    const drug = await drugs.update(id, input);
    res.json({
      success: true,
      data: { drug: toPublicDrug(drug) },
    });
  });

  router.delete("/:drugId", async (req, res) => {
    await drugs.remove(parseId(req.params.drugId, "Drug"));
    res.json({ success: true, data: null });
  });

  return router;
}
