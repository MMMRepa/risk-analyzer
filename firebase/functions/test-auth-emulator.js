#!/usr/bin/env node

/**
 * Скрипт для тестирования auth функций через Firebase Emulator
 * Запуск: node test-auth-emulator.js
 */

const { initializeApp } = require('firebase/app');
const { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } = require('firebase/auth');
const { getFunctions, httpsCallable, connectFunctionsEmulator } = require('firebase/functions');
const { getFirestore, connectFirestoreEmulator, collection, doc, getDoc, getDocs, query, where } = require('firebase/firestore');

// Конфигурация для эмулятора
const firebaseConfig = {
    apiKey: "demo-key",
    authDomain: "demo-project.firebaseapp.com",
    projectId: "demo-project",
    storageBucket: "demo-project.appspot.com",
    messagingSenderId: "123456789",
    appId: "demo-app-id"
};

// Инициализация Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const functions = getFunctions(app);
const db = getFirestore(app);

// Подключение к эмуляторам
connectFunctionsEmulator(functions, 'localhost', 5001);
connectFirestoreEmulator(db, 'localhost', 8080);

// Тестовые данные
const testUsers = [
    { email: 'admin@test.com', password: 'test123456', companyName: 'Тестовая Компания 1' },
    { email: 'manager@test.com', password: 'test123456' },
    { email: 'analyst@test.com', password: 'test123456' },
    { email: 'viewer@test.com', password: 'test123456' },
];

async function testAuthFlow() {
    console.log('🚀 Начинаем тестирование auth функций через эмулятор\n');

    try {
        // Тест 1: Регистрация первого пользователя и создание компании
        console.log('1️⃣ Тест: Регистрация админа и создание компании');
        console.log('─'.repeat(50));

        const adminUser = testUsers[0];

        // Создаем пользователя в Firebase Auth
        const userCredential = await createUserWithEmailAndPassword(auth, adminUser.email, adminUser.password);
        console.log('✅ Пользователь создан в Firebase Auth:', userCredential.user.uid);

        // Вызываем функцию создания компании
        const createCompany = httpsCallable(functions, 'createCompany');
        const companyResult = await createCompany({ companyName: adminUser.companyName });

        console.log('✅ Компания создана:', {
            companyId: companyResult.data.company.id,
            companyName: companyResult.data.company.name,
            ownerId: companyResult.data.company.ownerId,
            userRole: companyResult.data.user.role
        });

        // Проверяем данные в Firestore
        const userDoc = await getDoc(doc(db, 'users', userCredential.user.uid));
        const companyDoc = await getDoc(doc(db, 'companies', companyResult.data.company.id));

        console.log('✅ Данные пользователя в Firestore:', userDoc.data());
        console.log('✅ Данные компании в Firestore:', companyDoc.data());

        await signOut(auth);
        console.log('✅ Админ вышел из системы\n');

        // Тест 2: Проверка getCurrentUser для существующего пользователя
        console.log('2️⃣ Тест: Проверка getCurrentUser для существующего пользователя');
        console.log('─'.repeat(50));

        await signInWithEmailAndPassword(auth, adminUser.email, adminUser.password);
        console.log('✅ Админ вошел в систему');

        const getCurrentUser = httpsCallable(functions, 'getCurrentUser');
        const currentUserResult = await getCurrentUser();

        console.log('✅ Данные текущего пользователя:', {
            needsSetup: currentUserResult.data.needsSetup,
            userRole: currentUserResult.data.user?.role,
            companyId: currentUserResult.data.user?.companyId,
            companyName: currentUserResult.data.company?.name
        });

        await signOut(auth);
        console.log('✅ Пользователь вышел из системы\n');

        // Тест 3: Проверка getCurrentUser для нового пользователя
        console.log('3️⃣ Тест: Проверка getCurrentUser для нового пользователя');
        console.log('─'.repeat(50));

        const newUser = { email: 'newuser@test.com', password: 'test123456' };
        const newUserCredential = await createUserWithEmailAndPassword(auth, newUser.email, newUser.password);
        console.log('✅ Новый пользователь создан в Firebase Auth:', newUserCredential.user.uid);

        const newUserResult = await getCurrentUser();
        console.log('✅ Данные нового пользователя:', {
            needsSetup: newUserResult.data.needsSetup,
            user: newUserResult.data.user,
            company: newUserResult.data.company
        });

        await signOut(auth);
        console.log('✅ Новый пользователь вышел из системы\n');

        // Тест 4: Попытка создать вторую компанию существующим пользователем
        console.log('4️⃣ Тест: Попытка создать вторую компанию существующим пользователем');
        console.log('─'.repeat(50));

        await signInWithEmailAndPassword(auth, adminUser.email, adminUser.password);
        console.log('✅ Админ вошел в систему');

        try {
            await createCompany({ companyName: 'Вторая компания' });
            console.log('❌ ОШИБКА: Удалось создать вторую компанию!');
        } catch (error) {
            console.log('✅ Правильно: нельзя создать вторую компанию -', error.message);
        }

        await signOut(auth);
        console.log('✅ Админ вышел из системы\n');

        // Тест 5: Проверка getCompanyMembers
        console.log('5️⃣ Тест: Получение списка пользователей компании');
        console.log('─'.repeat(50));

        await signInWithEmailAndPassword(auth, adminUser.email, adminUser.password);
        console.log('✅ Админ вошел в систему');

        const getCompanyMembers = httpsCallable(functions, 'getCompanyMembers');
        const membersResult = await getCompanyMembers();

        console.log('✅ Список пользователей компании:', {
            count: membersResult.data.users.length,
            users: membersResult.data.users.map(u => ({
                email: u.email,
                role: u.role,
                joinedAt: new Date(u.joinedAt).toLocaleString()
            }))
        });

        await signOut(auth);
        console.log('✅ Админ вышел из системы\n');

        console.log('🎉 Все тесты завершены успешно!');

    } catch (error) {
        console.error('❌ Ошибка при тестировании:', error);
        console.error('Стек ошибки:', error.stack);
    }
}

// Запуск тестов
testAuthFlow().then(() => {
    console.log('\n📝 Для дополнительного тестирования:');
    console.log('1. Откройте Firestore Emulator UI: http://localhost:4000/firestore');
    console.log('2. Откройте Auth Emulator UI: http://localhost:4000/auth');
    console.log('3. Проверьте созданные коллекции: users, companies, riskMatrixRules');
    process.exit(0);
}).catch(error => {
    console.error('❌ Критическая ошибка:', error);
    process.exit(1);
});
