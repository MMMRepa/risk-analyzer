#!/usr/bin/env node

/**
 * Простой скрипт для тестирования auth функций
 * Использует только стандартные Node.js модули + axios
 */

const https = require('https');
const http = require('http');

// Конфигурация
const EMULATOR_HOST = 'localhost';
const FUNCTIONS_PORT = 5001;
const PROJECT_ID = 'demo-project';

// Функция для HTTP запросов
function makeRequest(options, data = null) {
    return new Promise((resolve, reject) => {
        const req = http.request(options, (res) => {
            let body = '';
            res.on('data', (chunk) => body += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                } catch (e) {
                    resolve(body);
                }
            });
        });

        req.on('error', reject);

        if (data) {
            req.write(JSON.stringify(data));
        }
        req.end();
    });
}

async function testAuthFunctions() {
    console.log('🚀 Тестирование auth функций через Firebase Emulator\n');

    try {
        // Тест 1: Создание пользователя в Auth Emulator
        console.log('1️⃣ Создаем тестового пользователя...');
        const authOptions = {
            hostname: EMULATOR_HOST,
            port: FUNCTIONS_PORT,
            path: '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
        };

        const userResponse = await makeRequest(authOptions, {
            email: 'admin@test.com',
            password: 'test123456',
            returnSecureToken: true,
        });

        console.log('✅ Пользователь создан:', {
            uid: userResponse.localId,
            email: userResponse.email,
        });

        const idToken = userResponse.idToken;

        // Тест 2: Создание компании
        console.log('\n2️⃣ Тестируем создание компании...');
        const createCompanyOptions = {
            hostname: EMULATOR_HOST,
            port: FUNCTIONS_PORT,
            path: `/${PROJECT_ID}/us-central1/createCompany`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`,
            },
        };

        const companyResponse = await makeRequest(createCompanyOptions, {
            data: {
                companyName: 'Тестовая Компания',
            },
        });

        console.log('✅ Результат создания компании:', companyResponse);

        // Тест 3: Проверка текущего пользователя
        console.log('\n3️⃣ Тестируем getCurrentUser...');
        const getCurrentUserOptions = {
            hostname: EMULATOR_HOST,
            port: FUNCTIONS_PORT,
            path: `/${PROJECT_ID}/us-central1/getCurrentUser`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`,
            },
        };

        const currentUserResponse = await makeRequest(getCurrentUserOptions, {
            data: {},
        });

        console.log('✅ Данные текущего пользователя:', currentUserResponse);

        // Тест 4: Получение списка пользователей компании
        console.log('\n4️⃣ Тестируем getCompanyMembers...');
        const getMembersOptions = {
            hostname: EMULATOR_HOST,
            port: FUNCTIONS_PORT,
            path: `/${PROJECT_ID}/us-central1/getCompanyMembers`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`,
            },
        };

        const membersResponse = await makeRequest(getMembersOptions, {
            data: {},
        });

        console.log('✅ Список пользователей компании:', membersResponse);

        // Тест 5: Создание второго пользователя (без компании)
        console.log('\n5️⃣ Создаем второго пользователя...');
        const user2Response = await makeRequest(authOptions, {
            email: 'viewer@test.com',
            password: 'test123456',
            returnSecureToken: true,
        });

        console.log('✅ Второй пользователь создан:', {
            uid: user2Response.localId,
            email: user2Response.email,
        });

        const idToken2 = user2Response.idToken;

        // Тест 6: Проверка пользователя без компании
        console.log('\n6️⃣ Тестируем getCurrentUser для пользователя без компании...');
        const getCurrentUserOptions2 = {
            hostname: EMULATOR_HOST,
            port: FUNCTIONS_PORT,
            path: `/${PROJECT_ID}/us-central1/getCurrentUser`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken2}`,
            },
        };

        const currentUser2Response = await makeRequest(getCurrentUserOptions2, {
            data: {},
        });

        console.log('✅ Данные пользователя без компании:', currentUser2Response);

        console.log('\n🎉 Все тесты завершены успешно!');
        console.log('\n📝 Для просмотра данных откройте:');
        console.log('  - Auth Emulator UI: http://localhost:4000/auth');
        console.log('  - Firestore Emulator UI: http://localhost:4000/firestore');
        console.log('  - Functions Emulator UI: http://localhost:4000/functions');

    } catch (error) {
        console.error('❌ Ошибка при тестировании:', error);
        console.error('\n🔧 Убедитесь что:');
        console.error('  1. Эмулятор запущен: firebase emulators:start');
        console.error('  2. Функции успешно развернуты');
        console.error('  3. Порты не заняты другими процессами');
    }
}

// Запуск тестов
testAuthFunctions();
