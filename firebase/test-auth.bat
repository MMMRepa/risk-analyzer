@echo off
echo 🚀 Тестирование auth функций через Firebase Emulator
echo.

REM Устанавливаем переменные
set EMULATOR_HOST=http://localhost:5001
set PROJECT_ID=demo-project

echo 1️⃣ Создаем тестового пользователя в Auth Emulator
echo ─────────────────────────────────────────────────────
curl -s -X POST "%EMULATOR_HOST%/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key" ^
  -H "Content-Type: application/json" ^
  -d "{\"email\":\"admin@test.com\",\"password\":\"test123456\",\"returnSecureToken\":true}" > user_response.json

echo Создан пользователь в Auth Emulator
type user_response.json
echo.

REM Извлекаем idToken из ответа (для Windows без jq)
for /f "tokens=2 delims=:" %%a in ('findstr "idToken" user_response.json') do (
  set TOKEN_PART=%%a
)
REM Очищаем от кавычек и запятых
set TOKEN_PART=%TOKEN_PART:"=%
set TOKEN_PART=%TOKEN_PART:,=%
set ID_TOKEN=%TOKEN_PART: =%

echo 2️⃣ Тестируем функцию createCompany
echo ─────────────────────────────────────────────────────
curl -s -X POST "%EMULATOR_HOST%/%PROJECT_ID%/us-central1/createCompany" ^
  -H "Content-Type: application/json" ^
  -H "Authorization: Bearer %ID_TOKEN%" ^
  -d "{\"data\":{\"companyName\":\"Тестовая Компания\"}}" | jq .
echo.

echo 3️⃣ Тестируем функцию getCurrentUser
echo ─────────────────────────────────────────────────────
curl -s -X POST "%EMULATOR_HOST%/%PROJECT_ID%/us-central1/getCurrentUser" ^
  -H "Content-Type: application/json" ^
  -H "Authorization: Bearer %ID_TOKEN%" ^
  -d "{\"data\":{}}" | jq .
echo.

echo 4️⃣ Тестируем функцию getCompanyMembers
echo ─────────────────────────────────────────────────────
curl -s -X POST "%EMULATOR_HOST%/%PROJECT_ID%/us-central1/getCompanyMembers" ^
  -H "Content-Type: application/json" ^
  -H "Authorization: Bearer %ID_TOKEN%" ^
  -d "{\"data\":{}}" | jq .
echo.

echo 5️⃣ Создаем второго пользователя для тестирования ролей
echo ─────────────────────────────────────────────────────
curl -s -X POST "%EMULATOR_HOST%/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key" ^
  -H "Content-Type: application/json" ^
  -d "{\"email\":\"viewer@test.com\",\"password\":\"test123456\",\"returnSecureToken\":true}" > user2_response.json

echo Создан второй пользователь
type user2_response.json
echo.

REM Извлекаем idToken для второго пользователя
for /f "tokens=2 delims=:" %%a in ('findstr "idToken" user2_response.json') do (
  set TOKEN2_PART=%%a
)
set TOKEN2_PART=%TOKEN2_PART:"=%
set TOKEN2_PART=%TOKEN2_PART:,=%
set ID_TOKEN2=%TOKEN2_PART: =%

echo 6️⃣ Тестируем getCurrentUser для пользователя без компании
echo ─────────────────────────────────────────────────────
curl -s -X POST "%EMULATOR_HOST%/%PROJECT_ID%/us-central1/getCurrentUser" ^
  -H "Content-Type: application/json" ^
  -H "Authorization: Bearer %ID_TOKEN2%" ^
  -d "{\"data\":{}}" | jq .
echo.

echo 7️⃣ Пытаемся получить список пользователей компании от неавторизованного пользователя
echo ─────────────────────────────────────────────────────
curl -s -X POST "%EMULATOR_HOST%/%PROJECT_ID%/us-central1/getCompanyMembers" ^
  -H "Content-Type: application/json" ^
  -H "Authorization: Bearer %ID_TOKEN2%" ^
  -d "{\"data\":{}}"
echo.
echo.

echo ✅ Тестирование завершено!
echo.
echo 📝 Для просмотра данных откройте:
echo   - Auth Emulator UI: http://localhost:4000/auth
echo   - Firestore Emulator UI: http://localhost:4000/firestore
echo   - Functions Emulator UI: http://localhost:4000/functions
echo.

REM Очистка временных файлов
del user_response.json 2>nul
del user2_response.json 2>nul

pause
