import { onCall } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import * as logger from "firebase-functions/logger";
import { getAuth } from "firebase-admin/auth";
import { db } from "../firebase-config";
import {
  createCompanyForUser,
  addUserToCompany,
  getUserByUid,
  getCompanyById,
  updateUserRole,
  getCompanyUsers,
  removeUserFromCompany,
} from "./userManagement";
import {
  createInvitation,
  getInvitationByToken,
  acceptInvitation,
  declineInvitation,
  getCompanyInvitations,
  cancelInvitation,
  cleanupExpiredInvitations,
} from "./invitationManagement";

// Локальные типы
enum UserRole {
  ADMIN = "admin",
  MANAGER = "manager",
  ANALYST = "analyst",
  VIEWER = "viewer",
}

/**
 * Триггер на создание пользователя в Firebase Auth
 * Автоматически создает компанию для первого пользователя
 */
export const onUserCreated = onDocumentCreated("users/{uid}", async (event) => {
  const snapshot = event.data;
  if (!snapshot) {
    logger.warn("❌ Пустой snapshot в onUserCreated");
    return;
  }

  const userData = snapshot.data();
  const uid = event.params.uid;

  logger.info("👤 Новый пользователь создан", {
    uid,
    email: userData.email,
    role: userData.role,
    companyId: userData.companyId,
  });

  // Если пользователь уже привязан к компании, ничего не делаем
  if (userData.companyId) {
    logger.info("✅ Пользователь уже привязан к компании", {
      uid,
      companyId: userData.companyId,
    });
    return;
  }

  // Если у пользователя уже указана роль - ничего не делаем
  if (userData.role) {
    logger.info(
      "ℹ️ Пользователь уже имеет роль, пропускаем автоматическое назначение",
      {
        uid,
        role: userData.role,
      }
    );
    return;
  }

  // Проверим, есть ли приглашение на этот email (если пользователь регистрировался по приглашению,
  // приглашение будет обрабатываться отдельной логикой)
  try {
    const email = (userData.email || "").toString().toLowerCase();
    if (!email) {
      logger.warn("⚠️ В onUserCreated отсутствует email у пользователя", {
        uid,
      });
      return;
    }

    const invitationsQuery = await db
      .collection("invitations")
      .where("email", "==", email)
      .where("status", "==", "pending")
      .limit(1)
      .get();

    if (!invitationsQuery.empty) {
      logger.info(
        "ℹ️ Найдено активное приглашение для email, не назначаем роль автоматически",
        {
          uid,
          email,
        }
      );
      return;
    }

    // Никаких приглашений не найдено — назначаем пользователю самую высокую роль (ADMIN)
    await db.collection("users").doc(uid).update({
      role: UserRole.ADMIN,
      updatedAt: Date.now(),
    });

    logger.info("✅ Новому пользователю автоматически назначена роль ADMIN", {
      uid,
      email,
    });
  } catch (err) {
    logger.error("❌ Ошибка при автоприсвоении роли пользователю", {
      uid,
      error: String(err),
    });
  }
});

/**
 * Создание компании при регистрации первого пользователя
 */
export const createCompany = onCall(
  {
    enforceAppCheck: false, // В продакшене лучше включить
    cors: true,
  },
  async (request) => {
    // Log incoming payload to help diagnose emulator/client mismatches
    logger.debug("inviteUser incoming request.data:", { data: request.data });
    const { auth, data } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const { companyName } = data;
    if (!companyName || typeof companyName !== "string") {
      throw new Error("Название компании обязательно");
    }

    const uid = auth.uid;
    const email = auth.token.email;

    if (!email) {
      throw new Error("Email пользователя не найден");
    }

    logger.info("🏢 Запрос на создание компании", {
      uid,
      email,
      companyName,
    });

    try {
      // Проверяем, не существует ли уже пользователь
      const existingUser = await getUserByUid(uid);
      if (existingUser) {
        throw new Error("Пользователь уже зарегистрирован в системе");
      }

      // Создаем компанию и пользователя
      const result = await createCompanyForUser(uid, email, companyName);

      logger.info("✅ Компания создана успешно", {
        companyId: result.company.id,
        uid,
        companyName,
      });

      return {
        success: true,
        company: result.company,
        user: result.user,
      };
    } catch (error) {
      logger.error("❌ Ошибка создания компании", {
        uid,
        email,
        companyName,
        error: String(error),
      });

      throw new Error(`Не удалось создать компанию: ${error}`);
    }
  }
);

/**
 * Создает минимальную запись users/{uid} для нового пользователя.
 * Вызывается с клиента сразу после успешной аутентификации, чтобы
 * обеспечить наличие документа в Firestore (требуется для RequireAuth и др.).
 */
export const createUserRecord = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const uid = auth.uid;
    const email = auth.token.email;

    if (!email) {
      throw new Error("Email пользователя не найден");
    }

    try {
      const existingUser = await getUserByUid(uid);
      if (existingUser) {
        return {
          success: true,
          user: existingUser,
          needsSetup: false,
        };
      }

      // Если нет приглашения для этого email, создаём компанию и делаем
      // пользователя администратором сразу (удобно для первого пользователя).
      // Если есть активное приглашение, мы не создаём компанию здесь — приглашение
      // будет обрабатываться через acceptInvite и addUserToCompany.
      const emailLower = (email || "").toString().toLowerCase();
      const invitationsQuery = await db
        .collection("invitations")
        .where("email", "==", emailLower)
        .where("status", "==", "pending")
        .limit(1)
        .get();

      if (!invitationsQuery.empty) {
        // Просто создаём минимальную запись пользователя; company/role будет
        // назначена при принятии приглашения.
        const now = Date.now();
        const userData = {
          uid,
          email,
          createdAt: now,
          updatedAt: now,
        } as any;
        await db.collection("users").doc(uid).set(userData);

        logger.info(
          "ℹ️ Создана минимальная запись пользователя (есть приглашение)",
          { uid, email }
        );

        return {
          success: true,
          user: userData,
          needsSetup: true,
        };
      }

      // Нет приглашений — создаём компанию и пользователя как ADMIN
      const defaultCompanyName = `${emailLower.split("@")[0]}'s company`;
      const result = await createCompanyForUser(uid, email, defaultCompanyName);

      logger.info(
        "✅ Создана компания и пользователь (автоматическая инициализация)",
        {
          uid,
          email,
          companyId: result.company.id,
        }
      );

      return {
        success: true,
        user: result.user,
        company: result.company,
        needsSetup: false,
      };
    } catch (error) {
      logger.error("❌ Ошибка создания записи пользователя", {
        uid,
        error: String(error),
      });
      throw new Error(`Не удалось создать запись пользователя: ${error}`);
    }
  }
);

/**
 * Получение информации о текущем пользователе и его компании
 */
export const getCurrentUser = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const uid = auth.uid;

    try {
      const user = await getUserByUid(uid);
      if (!user) {
        return {
          success: true,
          user: null,
          company: null,
          needsSetup: true,
        };
      }

      const company = await getCompanyById(user.companyId);

      return {
        success: true,
        user,
        company,
        needsSetup: false,
      };
    } catch (error) {
      logger.error("❌ Ошибка получения пользователя", {
        uid,
        error: String(error),
      });

      throw new Error(`Не удалось получить данные пользователя: ${error}`);
    }
  }
);

/**
 * Получение всех пользователей компании (только для админов и менеджеров)
 */
export const getCompanyMembers = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const uid = auth.uid;

    try {
      const currentUser = await getUserByUid(uid);
      if (!currentUser) {
        throw new Error("Пользователь не найден");
      }

      // Проверяем права доступа
      if (![UserRole.ADMIN, UserRole.MANAGER].includes(currentUser.role)) {
        throw new Error("Недостаточно прав для просмотра списка пользователей");
      }

      const users = await getCompanyUsers(currentUser.companyId);

      return {
        success: true,
        users,
      };
    } catch (error) {
      logger.error("❌ Ошибка получения списка пользователей", {
        uid,
        error: String(error),
      });

      throw new Error(`Не удалось получить список пользователей: ${error}`);
    }
  }
);

/**
 * Обновление роли пользователя (только для админов)
 */
export const changeUserRole = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth, data } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const { targetUserId, newRole } = data;

    if (!targetUserId || !newRole) {
      throw new Error("Не указан пользователь или новая роль");
    }

    if (!Object.values(UserRole).includes(newRole)) {
      throw new Error("Недопустимая роль");
    }

    const currentUid = auth.uid;

    try {
      const currentUser = await getUserByUid(currentUid);
      if (!currentUser) {
        throw new Error("Текущий пользователь не найден");
      }

      // Только админы могут изменять роли
      if (currentUser.role !== UserRole.ADMIN) {
        throw new Error("Недостаточно прав для изменения ролей");
      }

      const targetUser = await getUserByUid(targetUserId);
      if (!targetUser) {
        throw new Error("Целевой пользователь не найден");
      }

      // Проверяем, что пользователи в одной компании
      if (currentUser.companyId !== targetUser.companyId) {
        throw new Error("Пользователи находятся в разных компаниях");
      }

      // Нельзя изменить роль самому себе
      if (currentUid === targetUserId) {
        throw new Error("Нельзя изменить собственную роль");
      }

      await updateUserRole(targetUserId, newRole, currentUid);

      logger.info("✅ Роль пользователя изменена", {
        targetUserId,
        newRole,
        changedBy: currentUid,
      });

      return {
        success: true,
        message: "Роль пользователя успешно изменена",
      };
    } catch (error) {
      logger.error("❌ Ошибка изменения роли", {
        currentUid,
        targetUserId,
        newRole,
        error: String(error),
      });

      throw new Error(`Не удалось изменить роль: ${error}`);
    }
  }
);

/**
 * Удаление пользователя из компании (только для админов)
 */
export const removeUser = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth, data } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const { targetUserId } = data;

    if (!targetUserId) {
      throw new Error("Не указан пользователь для удаления");
    }

    const currentUid = auth.uid;

    try {
      const currentUser = await getUserByUid(currentUid);
      if (!currentUser) {
        throw new Error("Текущий пользователь не найден");
      }

      // Только админы могут удалять пользователей
      if (currentUser.role !== UserRole.ADMIN) {
        throw new Error("Недостаточно прав для удаления пользователей");
      }

      const targetUser = await getUserByUid(targetUserId);
      if (!targetUser) {
        throw new Error("Целевой пользователь не найден");
      }

      // Проверяем, что пользователи в одной компании
      if (currentUser.companyId !== targetUser.companyId) {
        throw new Error("Пользователи находятся в разных компаниях");
      }

      // Нельзя удалить самого себя
      if (currentUid === targetUserId) {
        throw new Error("Нельзя удалить самого себя");
      }

      await removeUserFromCompany(targetUserId);

      // Также удаляем пользователя из Firebase Auth
      await getAuth().deleteUser(targetUserId);

      logger.info("✅ Пользователь удален", {
        targetUserId,
        removedBy: currentUid,
      });

      return {
        success: true,
        message: "Пользователь успешно удален",
      };
    } catch (error) {
      logger.error("❌ Ошибка удаления пользователя", {
        currentUid,
        targetUserId,
        error: String(error),
      });

      throw new Error(`Не удалось удалить пользователя: ${error}`);
    }
  }
);

/**
 * Создание приглашения для нового пользователя
 */
export const inviteUser = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    // Debug incoming request to diagnose missing payload in emulator
    logger.debug("inviteUser handler - request.auth:", { auth: request.auth });
    logger.debug("inviteUser handler - request.data:", { data: request.data });
    const { auth, data } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const { email, role } = data;

    if (!email || !role) {
      throw new Error("Не указан email или роль");
    }

    if (!Object.values(UserRole).includes(role)) {
      throw new Error("Недопустимая роль");
    }

    const currentUid = auth.uid;

    try {
      const currentUser = await getUserByUid(currentUid);
      if (!currentUser) {
        throw new Error("Текущий пользователь не найден");
      }

      // Проверяем права на создание приглашений
      if (![UserRole.ADMIN, UserRole.MANAGER].includes(currentUser.role)) {
        throw new Error("Недостаточно прав для создания приглашений");
      }

      // Создаем приглашение
      const invitation = await createInvitation(
        currentUser.companyId,
        email,
        role,
        currentUid
      );

      logger.info("✅ Приглашение создано", {
        invitationId: invitation.id,
        email,
        role,
        createdBy: currentUid,
      });

      return {
        success: true,
        invitation: {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          token: invitation.token,
          expiresAt: invitation.expiresAt,
          inviteLink: `${
            process.env.FRONTEND_URL || "http://localhost:3000"
          }/invite/${invitation.token}`,
        },
      };
    } catch (error) {
      logger.error("❌ Ошибка создания приглашения", {
        currentUid,
        email,
        role,
        error: String(error),
      });

      throw new Error(`Не удалось создать приглашение: ${error}`);
    }
  }
);

/**
 * Получение информации о приглашении по токену
 */
export const getInvitationInfo = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { data } = request;
    const { token } = data;

    if (!token) {
      throw new Error("Не указан токен приглашения");
    }

    try {
      const invitation = await getInvitationByToken(token);

      if (!invitation) {
        throw new Error("Приглашение не найдено или уже использовано");
      }

      // Проверяем срок действия
      if (Date.now() > invitation.expiresAt) {
        throw new Error("Срок действия приглашения истек");
      }

      // Получаем информацию о компании
      const company = await getCompanyById(invitation.companyId);
      if (!company) {
        throw new Error("Компания не найдена");
      }

      return {
        success: true,
        invitation: {
          email: invitation.email,
          role: invitation.role,
          companyName: company.name,
          expiresAt: invitation.expiresAt,
        },
      };
    } catch (error) {
      logger.error("❌ Ошибка получения приглашения", {
        token,
        error: String(error),
      });

      throw new Error(`Не удалось получить приглашение: ${error}`);
    }
  }
);

/**
 * Принятие приглашения
 */
export const acceptInvite = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth, data } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const { token } = data;

    if (!token) {
      throw new Error("Не указан токен приглашения");
    }

    const uid = auth.uid;
    const email = auth.token.email;

    if (!email) {
      throw new Error("Email пользователя не найден");
    }

    try {
      const result = await acceptInvitation(token, uid, email);

      logger.info("🎉 Приглашение принято", {
        invitationId: result.invitation.id,
        userId: uid,
        companyId: result.company.id,
        role: result.user.role,
      });

      return {
        success: true,
        user: result.user,
        company: result.company,
        message: "Добро пожаловать в компанию!",
      };
    } catch (error) {
      logger.error("❌ Ошибка принятия приглашения", {
        uid,
        email,
        token,
        error: String(error),
      });

      throw new Error(`Не удалось принять приглашение: ${error}`);
    }
  }
);

/**
 * Получение всех приглашений компании
 */
export const getInvitations = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const uid = auth.uid;

    try {
      const currentUser = await getUserByUid(uid);
      if (!currentUser) {
        throw new Error("Пользователь не найден");
      }

      // Проверяем права доступа
      if (![UserRole.ADMIN, UserRole.MANAGER].includes(currentUser.role)) {
        throw new Error("Недостаточно прав для просмотра приглашений");
      }

      const invitations = await getCompanyInvitations(currentUser.companyId);

      return {
        success: true,
        invitations: invitations.map((inv) => ({
          id: inv.id,
          email: inv.email,
          role: inv.role,
          status: inv.status,
          createdAt: inv.createdAt,
          expiresAt: inv.expiresAt,
          invitedBy: inv.invitedBy,
        })),
      };
    } catch (error) {
      logger.error("❌ Ошибка получения приглашений", {
        uid,
        error: String(error),
      });

      throw new Error(`Не удалось получить приглашения: ${error}`);
    }
  }
);

/**
 * Отмена приглашения
 */
export const cancelInvite = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth, data } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const { invitationId } = data;

    if (!invitationId) {
      throw new Error("Не указан ID приглашения");
    }

    const currentUid = auth.uid;

    try {
      await cancelInvitation(invitationId, currentUid);

      logger.info("✅ Приглашение отменено", {
        invitationId,
        cancelledBy: currentUid,
      });

      return {
        success: true,
        message: "Приглашение отменено",
      };
    } catch (error) {
      logger.error("❌ Ошибка отмены приглашения", {
        currentUid,
        invitationId,
        error: String(error),
      });

      throw new Error(`Не удалось отменить приглашение: ${error}`);
    }
  }
);

/**
 * Очистка истекших приглашений (служебная функция)
 */
export const cleanupInvitations = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
  async (request) => {
    const { auth } = request;

    if (!auth) {
      throw new Error("Пользователь не аутентифицирован");
    }

    const uid = auth.uid;

    try {
      const currentUser = await getUserByUid(uid);
      if (!currentUser) {
        throw new Error("Пользователь не найден");
      }

      // Только админы могут очищать приглашения
      if (currentUser.role !== UserRole.ADMIN) {
        throw new Error("Недостаточно прав для очистки приглашений");
      }

      const cleanedCount = await cleanupExpiredInvitations();

      logger.info("✅ Очистка приглашений завершена", {
        cleanedCount,
        cleanedBy: uid,
      });

      return {
        success: true,
        message: `Очищено ${cleanedCount} истекших приглашений`,
        cleanedCount,
      };
    } catch (error) {
      logger.error("❌ Ошибка очистки приглашений", {
        uid,
        error: String(error),
      });

      throw new Error(`Не удалось очистить приглашения: ${error}`);
    }
  }
);
