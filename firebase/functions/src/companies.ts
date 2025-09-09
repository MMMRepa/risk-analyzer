import { Request, Response } from "express";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { z } from "zod";

// Инициализируем Firebase Admin (если еще не инициализирован)
try {
  initializeApp();
} catch (error) {
  // App уже инициализирован
}

const db = getFirestore();
const auth = getAuth();

// Схемы валидации
const WhatsAppGroupSchema = z.object({
  id: z.string(),
  name: z.string().min(1, "Название группы обязательно"),
  groupId: z.string().min(1, "ID группы обязателен"),
  description: z.string().optional(),
  isActive: z.boolean().default(true),
});

const CompanySettingsSchema = z.object({
  autoNotifications: z.boolean().default(true),
  requireApproval: z.boolean().default(false),
});

const CreateCompanySchema = z.object({
  name: z.string().min(1, "Название компании обязательно"),
  description: z.string().optional(),
  pdfPassword: z.string().optional(),
  whatsappGroups: z
    .array(WhatsAppGroupSchema)
    .min(1, "Добавьте хотя бы одну WhatsApp группу"),
  defaultWhatsAppGroupId: z.string().optional(),
  settings: CompanySettingsSchema.optional(),
});

const UpdateCompanySchema = CreateCompanySchema.partial().extend({
  id: z.string().optional(),
});

// Middleware для проверки аутентификации
async function verifyAuth(
  req: Request
): Promise<{ uid: string; email: string }> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Не авторизован");
  }

  const token = authHeader.split("Bearer ")[1];
  const decodedToken = await auth.verifyIdToken(token);

  return {
    uid: decodedToken.uid,
    email: decodedToken.email || "",
  };
}

// Создание компании
export async function createCompany(req: Request, res: Response) {
  try {
    const user = await verifyAuth(req);
    const validatedData = CreateCompanySchema.parse(req.body);

    // Генерируем ID для компании
    const companyRef = db.collection("companies").doc();
    const companyId = companyRef.id;

    // Обрабатываем WhatsApp группы
    const whatsappGroups = validatedData.whatsappGroups.map((group) => ({
      ...group,
      id:
        group.id ||
        `group_${Date.now()}_${Math.random().toString(36).substring(2)}`,
    }));

    // Устанавливаем группу по умолчанию
    const defaultWhatsAppGroupId =
      validatedData.defaultWhatsAppGroupId || whatsappGroups[0]?.id;

    const now = Date.now();
    const companyData = {
      id: companyId,
      name: validatedData.name,
      description: validatedData.description || "",
      pdfPassword: validatedData.pdfPassword || "",
      whatsappGroups,
      defaultWhatsAppGroupId,
      settings: {
        autoNotifications: validatedData.settings?.autoNotifications ?? true,
        requireApproval: validatedData.settings?.requireApproval ?? false,
      },
      createdAt: now,
      updatedAt: now,
      createdBy: user.uid,
    };

    await companyRef.set(companyData);

    console.log(`Company created: ${companyId} by user: ${user.uid}`);

    res.status(201).json({
      success: true,
      data: companyData,
      message: "Компания успешно создана",
    });
  } catch (error) {
    console.error("Error creating company:", error);

    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: "Ошибка валидации данных",
        details: error.issues,
      });
    }

    res.status(500).json({
      success: false,
      error:
        error instanceof Error ? error.message : "Внутренняя ошибка сервера",
    });
  }
}

// Получение списка компаний
export async function getCompanies(req: Request, res: Response) {
  try {
    const user = await verifyAuth(req);

    // Получаем все компании (в будущем можно добавить фильтрацию по пользователю)
    const companiesSnapshot = await db
      .collection("companies")
      .orderBy("createdAt", "desc")
      .get();

    const companies = companiesSnapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    res.json({
      success: true,
      data: companies,
    });
  } catch (error) {
    console.error("Error fetching companies:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error ? error.message : "Внутренняя ошибка сервера",
    });
  }
}

// Получение компании по ID
export async function getCompany(req: Request, res: Response) {
  try {
    const user = await verifyAuth(req);
    const { companyId } = req.params;

    if (!companyId) {
      return res.status(400).json({
        success: false,
        error: "ID компании не указан",
      });
    }

    const companyDoc = await db.collection("companies").doc(companyId).get();

    if (!companyDoc.exists) {
      return res.status(404).json({
        success: false,
        error: "Компания не найдена",
      });
    }

    res.json({
      success: true,
      data: {
        id: companyDoc.id,
        ...companyDoc.data(),
      },
    });
  } catch (error) {
    console.error("Error fetching company:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error ? error.message : "Внутренняя ошибка сервера",
    });
  }
}

// Обновление компании
export async function updateCompany(req: Request, res: Response) {
  try {
    const user = await verifyAuth(req);
    const { companyId } = req.params;
    const validatedData = UpdateCompanySchema.parse(req.body);

    if (!companyId) {
      return res.status(400).json({
        success: false,
        error: "ID компании не указан",
      });
    }

    const companyRef = db.collection("companies").doc(companyId);
    const companyDoc = await companyRef.get();

    if (!companyDoc.exists) {
      return res.status(404).json({
        success: false,
        error: "Компания не найдена",
      });
    }

    // Подготавливаем данные для обновления
    const updateData: any = {
      updatedAt: Date.now(),
    };

    if (validatedData.name !== undefined) updateData.name = validatedData.name;
    if (validatedData.description !== undefined)
      updateData.description = validatedData.description;
    if (validatedData.pdfPassword !== undefined)
      updateData.pdfPassword = validatedData.pdfPassword;
    if (validatedData.defaultWhatsAppGroupId !== undefined)
      updateData.defaultWhatsAppGroupId = validatedData.defaultWhatsAppGroupId;

    if (validatedData.whatsappGroups) {
      updateData.whatsappGroups = validatedData.whatsappGroups.map((group) => ({
        ...group,
        id:
          group.id ||
          `group_${Date.now()}_${Math.random().toString(36).substring(2)}`,
      }));
    }

    if (validatedData.settings) {
      updateData.settings = validatedData.settings;
    }

    await companyRef.update(updateData);

    // Получаем обновленные данные
    const updatedDoc = await companyRef.get();
    const updatedData = {
      id: updatedDoc.id,
      ...updatedDoc.data(),
    };

    console.log(`Company updated: ${companyId} by user: ${user.uid}`);

    res.json({
      success: true,
      data: updatedData,
      message: "Компания успешно обновлена",
    });
  } catch (error) {
    console.error("Error updating company:", error);

    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: "Ошибка валидации данных",
        details: error.issues,
      });
    }

    res.status(500).json({
      success: false,
      error:
        error instanceof Error ? error.message : "Внутренняя ошибка сервера",
    });
  }
}

// Удаление компании
export async function deleteCompany(req: Request, res: Response) {
  try {
    const user = await verifyAuth(req);
    const { companyId } = req.params;

    if (!companyId) {
      return res.status(400).json({
        success: false,
        error: "ID компании не указан",
      });
    }

    const companyRef = db.collection("companies").doc(companyId);
    const companyDoc = await companyRef.get();

    if (!companyDoc.exists) {
      return res.status(404).json({
        success: false,
        error: "Компания не найдена",
      });
    }

    // TODO: Проверить, есть ли связанные отчеты и предупредить пользователя

    await companyRef.delete();

    console.log(`Company deleted: ${companyId} by user: ${user.uid}`);

    res.json({
      success: true,
      message: "Компания успешно удалена",
    });
  } catch (error) {
    console.error("Error deleting company:", error);

    res.status(500).json({
      success: false,
      error:
        error instanceof Error ? error.message : "Внутренняя ошибка сервера",
    });
  }
}
