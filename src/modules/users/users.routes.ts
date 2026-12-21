import { Router } from "express";
import { AppError } from "../../lib/errors.js";
import type { Db } from "../../lib/prisma.js";
import { currentUserId, requireAuth } from "../../middlewares/auth.js";
import { updateMeSchema } from "../auth/auth.schemas.js";
import type { AccessTokens } from "../auth/tokens.js";
import { toPublicUser } from "./user.dto.js";

export function usersRouter(deps: { db: Db; accessTokens: AccessTokens }) {
  const { db, accessTokens } = deps;
  const router = Router();
  router.use(requireAuth(accessTokens));

  router.patch("/me", async (req, res) => {
    const { name, preferredLanguage } = updateMeSchema.parse(req.body);
    const id = currentUserId(req);
    const { count } = await db.user.updateMany({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(preferredLanguage !== undefined ? { preferredLanguage } : {}),
      },
    });
    if (count === 0)
      throw new AppError("UNAUTHORIZED", "Account no longer exists");
    const user = await db.user.findUniqueOrThrow({ where: { id } });
    res.json({ success: true, data: { user: toPublicUser(user) } });
  });

  return router;
}
