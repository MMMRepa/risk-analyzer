import { getUserByUid } from "./userManagement";
import * as logger from "firebase-functions/logger";
import { auth } from "../firebase-config";
import { Request, Response, NextFunction } from "express";

// Локальные типы
enum UserRole {
  ADMIN = "admin",
  MANAGER = "manager",
  ANALYST = "analyst",
  VIEWER = "viewer",
}

/**
 * Middleware для проверки роли пользователя
 */
export async function checkUserRole(
  uid: string,
  requiredRoles: UserRole[]
): Promise<{ user: any; hasAccess: boolean }> {
  try {
    const user = await getUserByUid(uid);

    if (!user) {
      return { user: null, hasAccess: false };
    }

    const hasAccess = requiredRoles.includes(user.role);

    logger.info("🔐 Проверка роли пользователя", {
      uid,
      userRole: user.role,
      requiredRoles,
      hasAccess,
    });

    return { user, hasAccess };
  } catch (error) {
    logger.error("❌ Ошибка проверки роли", {
      uid,
      requiredRoles,
      error: String(error),
    });

    return { user: null, hasAccess: false };
  }
}

/**
 * Проверяет, принадлежат ли два пользователя одной компании
 */
export async function checkSameCompany(
  uid1: string,
  uid2: string
): Promise<boolean> {
  try {
    const [user1, user2] = await Promise.all([
      getUserByUid(uid1),
      getUserByUid(uid2),
    ]);

    if (!user1 || !user2) {
      return false;
    }

    return user1.companyId === user2.companyId;
  } catch (error) {
    logger.error("❌ Ошибка проверки принадлежности к компании", {
      uid1,
      uid2,
      error: String(error),
    });

    return false;
  }
}

/**
 * Проверяет административные права пользователя
 */
export async function requireAdmin(uid: string): Promise<any> {
  const { user, hasAccess } = await checkUserRole(uid, ["admin" as UserRole]);

  if (!hasAccess) {
    throw new Error("Требуются права администратора");
  }

  return user;
}

/**
 * Проверяет права менеджера или выше
 */
export async function requireManager(uid: string): Promise<any> {
  const { user, hasAccess } = await checkUserRole(uid, [
    "admin" as UserRole,
    "manager" as UserRole,
  ]);

  if (!hasAccess) {
    throw new Error("Требуются права менеджера или администратора");
  }

  return user;
}

// -------------------- Express middleware wrappers --------------------

/**
 * Извлекает uid из Authorization Bearer токена и верифицирует через Firebase Auth
 */
async function extractUidFromAuthHeader(req: Request): Promise<string | null> {
  try {
    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (!authHeader || typeof authHeader !== "string") return null;
    const parts = authHeader.split(" ");
    if (parts.length !== 2) return null;
    const token = parts[1];
    const decoded = await auth.verifyIdToken(token);
    return decoded.uid;
  } catch (err) {
    logger.warn("Не удалось извлечь uid из токена", { err: String(err) });
    return null;
  }
}

/**
 * Express middleware: require one of roles
 */
export function requireRoleMiddleware(requiredRoles: UserRole[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = await extractUidFromAuthHeader(req);
      if (!uid) return res.status(401).json({ error: "Unauthorized" });

      const { user, hasAccess } = await checkUserRole(uid, requiredRoles);
      if (!hasAccess) return res.status(403).json({ error: "Forbidden" });

      // attach user to request for handlers
      (req as any).user = user;
      next();
    } catch (err) {
      logger.error("Middleware requireRole error", { err: String(err) });
      res.status(500).json({ error: "Internal server error" });
    }
  };
}

/**
 * Express middleware: require membership in same company as path param :companyId
 */
export function requireCompanyMemberMiddleware(
  paramCompanyIdKey = "companyId"
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const uid = await extractUidFromAuthHeader(req);
      if (!uid) return res.status(401).json({ error: "Unauthorized" });

      const companyId =
        req.params?.[paramCompanyIdKey] || req.body?.[paramCompanyIdKey];
      if (!companyId)
        return res.status(400).json({ error: "companyId not provided" });

      const user = await getUserByUid(uid);
      if (!user) return res.status(403).json({ error: "Forbidden" });

      if (user.companyId !== companyId)
        return res.status(403).json({ error: "Forbidden" });

      (req as any).user = user;
      next();
    } catch (err) {
      logger.error("Middleware requireCompanyMember error", {
        err: String(err),
      });
      res.status(500).json({ error: "Internal server error" });
    }
  };
}
