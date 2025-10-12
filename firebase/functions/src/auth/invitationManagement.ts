import { db } from "../firebase-config";
import * as logger from "firebase-functions/logger";
import { FieldValue } from "firebase-admin/firestore";
import {
  getUserByUid,
  getCompanyById,
  addUserToCompany,
} from "./userManagement";
import { sendEmail } from "../emailService";

// Локальные типы для приглашений
enum UserRole {
  ADMIN = "admin",
  MANAGER = "manager",
  ANALYST = "analyst",
  VIEWER = "viewer",
}

interface Invitation {
  id: string;
  companyId: string;
  email: string;
  role: UserRole;
  invitedBy: string;
  status: "pending" | "accepted" | "expired" | "declined";
  createdAt: number;
  expiresAt: number;
  token: string;
}

/**
 * Генерирует уникальный токен приглашения
 */
function generateInvitationToken(): string {
  return (
    Math.random().toString(36).substring(2) +
    Date.now().toString(36) +
    Math.random().toString(36).substring(2)
  );
}

/**
 * Создает приглашение для нового пользователя
 */
export async function createInvitation(
  companyId: string,
  email: string,
  role: UserRole,
  invitedBy: string
): Promise<Invitation> {
  logger.info("📧 Создание приглашения", {
    companyId,
    email,
    role,
    invitedBy,
  });

  // Валидация входных данных
  if (!companyId || typeof companyId !== "string") {
    throw new Error("Неверный companyId");
  }

  const emailNorm = (email || "").toString().trim().toLowerCase();
  const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (!emailNorm || !emailRe.test(emailNorm)) {
    throw new Error("Неверный email");
  }

  if (!Object.values(UserRole).includes(role)) {
    throw new Error("Недопустимая роль для приглашения");
  }

  if (!invitedBy || typeof invitedBy !== "string") {
    throw new Error("Неверный invitedBy");
  }

  // Проверяем существование компании
  const company = await getCompanyById(companyId);
  if (!company) {
    throw new Error("Компания не найдена");
  }

  // Проверяем, что пользователь не существует в системе
  const existingUsersQuery = await db
    .collection("users")
    .where("email", "==", email)
    .get();

  if (!existingUsersQuery.empty) {
    throw new Error("Пользователь с таким email уже существует в системе");
  }

  // Проверяем, что нет активного приглашения для этого email
  const existingInvitationsQuery = await db
    .collection("invitations")
    .where("email", "==", email)
    .where("companyId", "==", companyId)
    .where("status", "==", "pending")
    .get();

  if (!existingInvitationsQuery.empty) {
    throw new Error("Активное приглашение для этого email уже существует");
  }

  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000; // 7 дней

  const invitationData: Omit<Invitation, "id"> = {
    companyId,
    email,
    role,
    invitedBy,
    status: "pending",
    createdAt: now,
    expiresAt,
    token: generateInvitationToken(),
  };

  const invitationRef = await db.collection("invitations").add(invitationData);
  const invitation: Invitation = {
    id: invitationRef.id,
    ...invitationData,
  };

  logger.info("✅ Приглашение создано", {
    invitationId: invitation.id,
    token: invitation.token,
    expiresAt: new Date(invitation.expiresAt).toISOString(),
  });

  // Отправляем email (placeholder)
  try {
    const inviteLink = `${
      process.env.FRONTEND_URL || "http://localhost:3000"
    }/invite/${invitation.token}`;
    await sendEmail({
      to: invitation.email,
      subject: `Приглашение в ${company.name}`,
      html: `<p>Вас пригласили в компанию <strong>${company.name}</strong>.</p><p>Чтобы принять приглашение, перейдите по ссылке: <a href="${inviteLink}">${inviteLink}</a></p>`,
    });
    logger.info("📧 Email приглашение отправлено", { to: invitation.email });
  } catch (err) {
    logger.error("❌ Ошибка отправки email приглашения", {
      err: String(err),
      email: invitation.email,
    });
  }

  return invitation;
}

/**
 * Получает приглашение по токену
 */
export async function getInvitationByToken(
  token: string
): Promise<Invitation | null> {
  if (!token || typeof token !== "string") return null;

  const invitationsQuery = await db
    .collection("invitations")
    .where("token", "==", token)
    .where("status", "==", "pending")
    .limit(1)
    .get();

  if (invitationsQuery.empty) {
    return null;
  }

  const doc = invitationsQuery.docs[0];
  return {
    id: doc.id,
    ...doc.data(),
  } as Invitation;
}

/**
 * Принимает приглашение и создает пользователя
 */
export async function acceptInvitation(
  token: string,
  uid: string,
  email: string
): Promise<{ user: any; company: any; invitation: Invitation }> {
  logger.info("✅ Принятие приглашения", {
    token,
    uid,
    email,
  });

  // Валидация
  if (!token || typeof token !== "string") throw new Error("Неверный токен");
  if (!uid || typeof uid !== "string") throw new Error("Неверный uid");
  if (!email || typeof email !== "string") throw new Error("Неверный email");

  // Получаем приглашение
  const invitation = await getInvitationByToken(token);
  if (!invitation) {
    throw new Error("Приглашение не найдено или уже использовано");
  }

  // Проверяем срок действия
  if (Date.now() > invitation.expiresAt) {
    // Обновляем статус на expired
    await db.collection("invitations").doc(invitation.id).update({
      status: "expired",
      updatedAt: Date.now(),
    });
    throw new Error("Срок действия приглашения истек");
  }

  // Проверяем email
  if (invitation.email.toLowerCase() !== email.toLowerCase()) {
    throw new Error("Email не совпадает с приглашением");
  }

  // Проверяем, что пользователь не существует
  const existingUser = await getUserByUid(uid);
  if (existingUser) {
    throw new Error("Пользователь уже зарегистрирован в системе");
  }

  // Создаем пользователя
  const user = await addUserToCompany(
    uid,
    email,
    invitation.companyId,
    invitation.role,
    invitation.invitedBy
  );

  // Обновляем статус приглашения
  await db.collection("invitations").doc(invitation.id).update({
    status: "accepted",
    acceptedAt: Date.now(),
    acceptedBy: uid,
  });

  // Получаем данные компании
  const company = await getCompanyById(invitation.companyId);

  logger.info("🎉 Приглашение принято успешно", {
    invitationId: invitation.id,
    userId: uid,
    companyId: invitation.companyId,
    role: invitation.role,
  });

  return { user, company, invitation };
}

/**
 * Отклоняет приглашение
 */
export async function declineInvitation(token: string): Promise<void> {
  logger.info("❌ Отклонение приглашения", { token });

  const invitation = await getInvitationByToken(token);
  if (!invitation) {
    throw new Error("Приглашение не найдено");
  }

  await db.collection("invitations").doc(invitation.id).update({
    status: "declined",
    declinedAt: Date.now(),
  });

  logger.info("✅ Приглашение отклонено", { invitationId: invitation.id });
}

/**
 * Получает все приглашения компании
 */
export async function getCompanyInvitations(
  companyId: string
): Promise<Invitation[]> {
  const invitationsQuery = await db
    .collection("invitations")
    .where("companyId", "==", companyId)
    .orderBy("createdAt", "desc")
    .get();

  return invitationsQuery.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  })) as Invitation[];
}

/**
 * Отменяет приглашение (только создатель или админ)
 */
export async function cancelInvitation(
  invitationId: string,
  cancelledBy: string
): Promise<void> {
  logger.info("🚫 Отмена приглашения", {
    invitationId,
    cancelledBy,
  });

  const invitationDoc = await db
    .collection("invitations")
    .doc(invitationId)
    .get();
  if (!invitationDoc.exists) {
    throw new Error("Приглашение не найдено");
  }

  const invitation = invitationDoc.data() as Invitation;

  // Проверяем права на отмену
  const cancellerUser = await getUserByUid(cancelledBy);
  if (!cancellerUser) {
    throw new Error("Пользователь не найден");
  }

  const canCancel =
    invitation.invitedBy === cancelledBy || // Создатель приглашения
    cancellerUser.role === UserRole.ADMIN; // Или админ

  if (!canCancel) {
    throw new Error("Недостаточно прав для отмены приглашения");
  }

  // Проверяем, что приглашение можно отменить
  if (invitation.status !== "pending") {
    throw new Error("Можно отменить только ожидающие приглашения");
  }

  await db.collection("invitations").doc(invitationId).update({
    status: "expired",
    cancelledAt: Date.now(),
    cancelledBy,
  });

  logger.info("✅ Приглашение отменено", { invitationId });
}

/**
 * Очищает истекшие приглашения (вспомогательная функция)
 */
export async function cleanupExpiredInvitations(): Promise<number> {
  logger.info("🧹 Очистка истекших приглашений");

  const now = Date.now();
  const expiredInvitationsQuery = await db
    .collection("invitations")
    .where("status", "==", "pending")
    .where("expiresAt", "<", now)
    .get();

  if (expiredInvitationsQuery.empty) {
    logger.info("✅ Истекших приглашений не найдено");
    return 0;
  }

  const batch = db.batch();
  expiredInvitationsQuery.docs.forEach((doc) => {
    batch.update(doc.ref, {
      status: "expired",
      expiredAt: now,
    });
  });

  await batch.commit();

  const count = expiredInvitationsQuery.docs.length;
  logger.info("✅ Очищено истекших приглашений", { count });

  return count;
}
