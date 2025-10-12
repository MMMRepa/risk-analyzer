import { db } from "../firebase-config";
import * as logger from "firebase-functions/logger";
import { FieldValue } from "firebase-admin/firestore";

// Локальные типы для избежания проблем с импортом
enum UserRole {
  ADMIN = "admin",
  MANAGER = "manager",
  ANALYST = "analyst",
  VIEWER = "viewer",
}

interface AppUser {
  uid: string;
  email: string;
  role: UserRole;
  companyId: string;
  createdAt: number;
  updatedAt: number;
  invitedBy?: string;
  joinedAt: number;
}

interface Company {
  id: string;
  name: string;
  ownerId: string;
  driveFolderId?: string;
  pdfPassword?: string;
  createdAt: number;
  updatedAt: number;
  settings?: CompanySettings;
}

interface CompanySettings {
  allowFileUploads: boolean;
  maxFileSize: number;
  autoDeleteReports: boolean;
  autoDeleteDays: number;
  whatsappNotifications: boolean;
  emailNotifications: boolean;
}

/**
 * Создает компанию для нового пользователя
 */
export async function createCompanyForUser(
  uid: string,
  email: string,
  companyName: string
): Promise<{ company: Company; user: AppUser }> {
  logger.info("🏢 Создание компании для нового пользователя", {
    uid,
    email,
    companyName,
  });

  const now = Date.now();

  // Валидация входных данных
  if (!uid || typeof uid !== "string") throw new Error("Неверный uid");
  const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (!email || !emailRe.test(email)) throw new Error("Неверный email");
  if (!companyName || typeof companyName !== "string")
    throw new Error("Неверное имя компании");

  // Проверяем, не существует ли уже пользователь
  const existingUserDoc = await db.collection("users").doc(uid).get();
  if (existingUserDoc.exists) {
    const userData = existingUserDoc.data() as AppUser;
    logger.warn("⚠️ Пользователь уже существует", {
      uid,
      existingCompanyId: userData.companyId,
    });
    throw new Error("Пользователь уже зарегистрирован");
  }

  try {
    // Создаем компанию
    const defaultSettings: CompanySettings = {
      allowFileUploads: true,
      maxFileSize: 50, // 50 MB
      autoDeleteReports: false,
      autoDeleteDays: 90,
      whatsappNotifications: false,
      emailNotifications: true,
    };

    const companyData: Omit<Company, "id"> = {
      name: companyName,
      ownerId: uid,
      createdAt: now,
      updatedAt: now,
      settings: defaultSettings,
    };

    const companyRef = await db.collection("companies").add(companyData);
    const companyId = companyRef.id;

    // Создаем пользователя как администратора компании
    const userData: AppUser = {
      uid,
      email,
      role: UserRole.ADMIN,
      companyId,
      createdAt: now,
      updatedAt: now,
      joinedAt: now,
    };

    await db.collection("users").doc(uid).set(userData);

    // Создаем базовые настройки матрицы рисков для компании
    await createDefaultRiskMatrix(companyId);

    const company: Company = {
      id: companyId,
      ...companyData,
    };

    logger.info("✅ Компания и пользователь созданы успешно", {
      companyId,
      uid,
      companyName,
    });

    return { company, user: userData };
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

/**
 * Добавляет пользователя в существующую компанию
 */
export async function addUserToCompany(
  uid: string,
  email: string,
  companyId: string,
  role: UserRole,
  invitedBy: string
): Promise<AppUser> {
  logger.info("👤 Добавление пользователя в компанию", {
    uid,
    email,
    companyId,
    role,
    invitedBy,
  });

  // Валидация входных данных
  if (!uid || typeof uid !== "string") throw new Error("Неверный uid");
  const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (!email || !emailRe.test(email)) throw new Error("Неверный email");
  if (!companyId || typeof companyId !== "string")
    throw new Error("Неверный companyId");
  if (!Object.values(UserRole).includes(role))
    throw new Error("Недопустимая роль");

  // Проверяем существование компании
  const companyDoc = await db.collection("companies").doc(companyId).get();
  if (!companyDoc.exists) {
    throw new Error("Компания не найдена");
  }

  // Проверяем, не существует ли уже пользователь
  const existingUserDoc = await db.collection("users").doc(uid).get();
  if (existingUserDoc.exists) {
    throw new Error("Пользователь уже зарегистрирован");
  }

  const now = Date.now();
  const userData: AppUser = {
    uid,
    email,
    role,
    companyId,
    createdAt: now,
    updatedAt: now,
    invitedBy,
    joinedAt: now,
  };

  await db.collection("users").doc(uid).set(userData);

  logger.info("✅ Пользователь добавлен в компанию", {
    uid,
    companyId,
    role,
  });

  return userData;
}

/**
 * Получает данные пользователя по UID
 */
export async function getUserByUid(uid: string): Promise<AppUser | null> {
  const userDoc = await db.collection("users").doc(uid).get();
  if (!userDoc.exists) {
    return null;
  }
  return userDoc.data() as AppUser;
}

/**
 * Получает данные компании
 */
export async function getCompanyById(
  companyId: string
): Promise<Company | null> {
  const companyDoc = await db.collection("companies").doc(companyId).get();
  if (!companyDoc.exists) {
    return null;
  }
  return { id: companyDoc.id, ...companyDoc.data() } as Company;
}

/**
 * Обновляет роль пользователя
 */
export async function updateUserRole(
  uid: string,
  newRole: UserRole,
  updatedBy: string
): Promise<void> {
  logger.info("🔄 Обновление роли пользователя", {
    uid,
    newRole,
    updatedBy,
  });

  if (!uid || typeof uid !== "string") throw new Error("Неверный uid");
  if (!Object.values(UserRole).includes(newRole))
    throw new Error("Недопустимая роль");

  const userRef = db.collection("users").doc(uid);
  await userRef.update({
    role: newRole,
    updatedAt: Date.now(),
  });

  logger.info("✅ Роль пользователя обновлена", { uid, newRole });
}

/**
 * Получает всех пользователей компании
 */
export async function getCompanyUsers(companyId: string): Promise<AppUser[]> {
  const usersSnapshot = await db
    .collection("users")
    .where("companyId", "==", companyId)
    .get();

  return usersSnapshot.docs.map((doc) => doc.data() as AppUser);
}

/**
 * Удаляет пользователя из компании
 */
export async function removeUserFromCompany(uid: string): Promise<void> {
  logger.info("🗑️ Удаление пользователя из компании", { uid });

  // Получаем данные пользователя
  const user = await getUserByUid(uid);
  if (!user) {
    throw new Error("Пользователь не найден");
  }

  // Проверяем, что это не единственный администратор
  if (user.role === UserRole.ADMIN) {
    const companyUsers = await getCompanyUsers(user.companyId);
    const adminCount = companyUsers.filter(
      (u) => u.role === UserRole.ADMIN
    ).length;

    if (adminCount <= 1) {
      throw new Error("Нельзя удалить единственного администратора компании");
    }
  }

  // Удаляем пользователя
  await db.collection("users").doc(uid).delete();

  logger.info("✅ Пользователь удален из компании", { uid });
}

/**
 * Создает базовую матрицу рисков для новой компании
 */
async function createDefaultRiskMatrix(companyId: string): Promise<void> {
  logger.info("📋 Создание базовой матрицы рисков", { companyId });

  // validate companyId
  if (!companyId || typeof companyId !== "string") {
    throw new Error("Invalid companyId for creating default risk matrix");
  }

  const defaultRules = [
    {
      companyId,
      domainFullName: "МАХІНАЦІЇ З МАЙНОМ",
      subdomain: "Крадіжка майна",
      descriptions: {
        "1": "Немає свідоцтв крадіжки майна",
        "2": "Підозри або непрямі свідчення",
        "3": "Прямі свідчення крадіжки",
        "4": "Доведені факти систематичної крадіжки",
      },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    {
      companyId,
      domainFullName: "ФІНАНСОВІ МАХІНАЦІЇ",
      subdomain: "Розтрата коштів",
      descriptions: {
        "1": "Немає свідоцтв фінансових порушень",
        "2": "Підозри в неправильному обліку",
        "3": "Прямі свідчення розтрати",
        "4": "Доведені факти систематичних розтрат",
      },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    {
      companyId,
      domainFullName: "ІНФОРМАЦІЙНІ РИЗИКИ",
      subdomain: "Розголошення інформації",
      descriptions: {
        "1": "Немає свідоцтв розголошення",
        "2": "Підозри в порушенні конфіденційності",
        "3": "Прямі свідчення розголошення",
        "4": "Доведені факти систематичного розголошення",
      },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
  ];

  const batch = db.batch();
  defaultRules.forEach((rule) => {
    const ruleRef = db.collection("riskMatrixRules").doc();
    batch.set(ruleRef, rule);
  });

  await batch.commit();
  logger.info("✅ Базовая матрица рисков создана", { companyId });
}
