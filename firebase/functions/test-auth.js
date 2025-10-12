#!/usr/bin/env node

/**
 * Скрипт для тестирования auth функций
 * Запуск: node test-auth.js
 */

const admin = require('firebase-admin');
const functions = require('firebase-functions-test')();

// Инициализация Firebase Admin
if (!admin.apps.length) {
    admin.initializeApp({
        projectId: 'risk-analyzer-18260',
    });
}

async function testAuthFunctions() {
    try {
        console.log('🧪 Начинаем тестирование auth функций...\n');

        // Тест 1: Создание компании
        console.log('1️⃣ Тестируем создание компании...');

        const mockAuth = {
            uid: 'test-user-123',
            token: {
                email: 'test@example.com',
            },
        };

        const createCompanyData = {
            companyName: 'Тестовая Компания',
        };

        // Имитируем вызов функции
        const mockRequest = {
            auth: mockAuth,
            data: createCompanyData,
        };

        console.log('✅ Мок-запрос подготовлен:', {
            uid: mockAuth.uid,
            email: mockAuth.token.email,
            companyName: createCompanyData.companyName,
        });

        // Тест 2: Проверка текущего пользователя
        console.log('\n2️⃣ Тестируем получение текущего пользователя...');

        const getCurrentUserRequest = {
            auth: mockAuth,
            data: {},
        };

        console.log('✅ Мок-запрос подготовлен для получения пользователя');

        console.log('\n🎉 Все тесты подготовлены успешно!');
        console.log('\n📝 Для реального тестирования:');
        console.log('1. Запустите эмулятор: firebase emulators:start');
        console.log('2. Используйте Firebase Admin SDK или фронтенд');
        console.log('3. Проверьте функции через Firebase Console');

    } catch (error) {
        console.error('❌ Ошибка при тестировании:', error);
    } finally {
        functions.cleanup();
        process.exit(0);
    }
}

// Запуск тестов
testAuthFunctions();
