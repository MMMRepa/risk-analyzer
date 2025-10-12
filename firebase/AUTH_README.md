# Authentication & Authorization System

Система аутентификации и авторизации для платформы анализа рисков.

## Архитектура

### Роли пользователей

- **ADMIN** - Полный доступ ко всем функциям компании
- **MANAGER** - Управление пользователями и отчетами, настройка матрицы рисков
- **ANALYST** - Создание и анализ отчетов, просмотр результатов
- **VIEWER** - Только просмотр отчетов и результатов

### Основные сущности

#### AppUser

```typescript
interface AppUser {
  uid: string; // Firebase Auth UID
  email: string; // Email пользователя
  role: UserRole; // Роль в компании
  companyId: string; // ID компании
  createdAt: number; // Время создания
  updatedAt: number; // Время обновления
  invitedBy?: string; // Кто пригласил (опционально)
  joinedAt: number; // Время присоединения к компании
}
```

#### Company

```typescript
interface Company {
  id: string; // Уникальный ID компании
  name: string; // Название компании
  ownerId: string; // UID владельца (первый администратор)
  driveFolderId?: string; // ID папки в Google Drive
  pdfPassword?: string; // Пароль для защиты PDF
  createdAt: number; // Время создания
  updatedAt: number; // Время обновления
  settings?: CompanySettings; // Настройки компании
}
```

## Cloud Functions

### Публичные функции (Callable)

#### `createCompany`

Создает новую компанию и делает вызывающего пользователя администратором.

**Вход:**

```typescript
{
  companyName: string;
}
```

**Выход:**

```typescript
{
  success: boolean;
  company: Company;
  user: AppUser;
}
```

**Использование:**

```javascript
const functions = getFunctions();
const createCompany = httpsCallable(functions, "createCompany");

const result = await createCompany({
  companyName: "Моя Компания",
});
```

#### `getCurrentUser`

Получает информацию о текущем пользователе и его компании.

**Выход:**

```typescript
{
  success: boolean;
  user: AppUser | null;
  company: Company | null;
  needsSetup: boolean;
}
```

#### `getCompanyMembers`

Получает список всех пользователей компании (только для админов и менеджеров).

**Выход:**

```typescript
{
  success: boolean;
  users: AppUser[];
}
```

#### `changeUserRole`

Изменяет роль пользователя (только для админов).

**Вход:**

```typescript
{
  targetUserId: string;
  newRole: UserRole;
}
```

#### `removeUser`

Удаляет пользователя из компании и Firebase Auth (только для админов).

**Вход:**

```typescript
{
  targetUserId: string;
}
```

### Триггеры

#### `onUserCreated`

Срабатывает при создании нового документа пользователя в Firestore.
Логирует создание и может выполнять дополнительные действия.

## Firestore Security Rules

Система использует детальные правила безопасности:

### Основные принципы

1. **Изоляция по компаниям** - пользователи видят только данные своей компании
2. **Роль-based доступ** - права зависят от роли пользователя
3. **Владение ресурсами** - пользователи могут изменять только свои ресурсы

### Права по ролям

| Операция                  | ADMIN | MANAGER | ANALYST | VIEWER |
| ------------------------- | ----- | ------- | ------- | ------ |
| Управление пользователями | ✅    | ✅      | ❌      | ❌     |
| Изменение ролей           | ✅    | ❌      | ❌      | ❌     |
| Настройка матрицы рисков  | ✅    | ✅      | ❌      | ❌     |
| Создание отчетов          | ✅    | ✅      | ✅      | ❌     |
| Просмотр отчетов          | ✅    | ✅      | ✅      | ✅     |
| Удаление отчетов          | ✅    | ✅      | ❌      | ❌     |
| Настройки компании        | ✅    | ❌      | ❌      | ❌     |

## Использование на фронтенде

### Инициализация

```typescript
// firebase-config.ts
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFunctions } from "firebase/functions";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const functions = getFunctions(app);
```

### Проверка статуса пользователя

```typescript
import { httpsCallable } from "firebase/functions";
import { functions } from "./firebase-config";

const getCurrentUser = httpsCallable(functions, "getCurrentUser");

async function checkUserStatus() {
  try {
    const result = await getCurrentUser();
    const data = result.data as any;

    if (data.needsSetup) {
      // Перенаправить на страницу создания компании
      router.push("/setup");
    } else {
      // Пользователь настроен, показать дашборд
      router.push("/dashboard");
    }
  } catch (error) {
    console.error("Ошибка проверки статуса:", error);
  }
}
```

### Создание компании

```typescript
const createCompany = httpsCallable(functions, "createCompany");

async function handleCreateCompany(companyName: string) {
  try {
    const result = await createCompany({ companyName });
    const data = result.data as any;

    if (data.success) {
      // Компания создана, перенаправить в дашборд
      router.push("/dashboard");
    }
  } catch (error) {
    console.error("Ошибка создания компании:", error);
  }
}
```

## Разработка и тестирование

### Запуск эмулятора

```bash
cd firebase
firebase emulators:start
```

### Тестирование функций

```bash
cd firebase/functions
node test-auth.js
```

### Деплой

```bash
cd firebase
firebase deploy --only functions,firestore
```

## Безопасность

### Основные принципы

1. Все операции требуют аутентификации
2. Пользователи изолированы по компаниям
3. Роли проверяются на уровне Security Rules
4. Административные операции логируются

### Рекомендации

- Регулярно проверяйте логи Firebase Functions
- Мониторьте активность пользователей
- Используйте App Check в продакшене
- Настройте алерты на подозрительную активность

## Ошибки и troubleshooting

### Частые проблемы

1. **"Пользователь уже зарегистрирован"** - пытаетесь создать компанию для существующего пользователя
2. **"Недостаточно прав"** - неправильная роль для операции
3. **"Компания не найдена"** - неверный companyId или пользователь не в компании

### Отладка

- Проверьте логи в Firebase Console
- Используйте Firebase Emulator для тестирования
- Проверьте правильность Security Rules
