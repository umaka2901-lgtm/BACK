# SportMarket API

REST API спортивного маркетплейса: каталог товаров, корзина, заказы, кабинет продавца и модерация. Покупатели, продавцы и администраторы работают под разными ролями.

- Сайт: https://judoshop-int.netlify.app/
- API: https://back-dsb5.onrender.com (проверка: /health, каталог: /products)

Бесплатный хостинг засыпает без запросов, первый ответ может идти до минуты.

## Стек
- Node.js, Express
- PostgreSQL (Neon)
- JWT (access и refresh), bcryptjs
- zod, helmet, express-rate-limit, cors
- Фронтенд: один HTML-файл на чистом JavaScript (Netlify)
- Фото: Cloudinary (прямая загрузка из браузера)
- Хостинг: Render (API), Netlify (сайт)

## Возможности
- Регистрация и вход, роли buyer, seller, admin
- Access-токен 15 минут, refresh-токен 7 дней с ротацией (старый отзывается при обновлении)
- Каталог: поиск, фильтры по цене, категории, бренду, наличию, сортировка, пагинация
- Размеры товара с отдельными остатками (таблица product_variants)
- Корзина и заказ одной транзакцией со списанием остатков
- Mock-оплата (заглушка), откат заказа при сбое оплаты
- Отмена заказа с возвратом остатков
- Кабинет продавца: добавление товаров с размерами и фото, правка и скрытие только своих товаров
- Модерация: новые товары продавцов скрыты, пока админ их не одобрит
- Валидация входных данных (zod), лимит запросов, защитные заголовки, единый формат ошибок

## Как устроен заказ
POST /orders выполняется в одной транзакции:

1. Берёт позиции корзины, отсортированные по variant_id (одинаковый порядок блокировок защищает от взаимных блокировок).
2. Для каждой позиции выполняет UPDATE product_variants SET stock = stock - qty WHERE id = ? AND stock >= qty. Если строка не обновилась, транзакция откатывается и API отвечает 409.
3. Цена берётся из products и записывается в order_items.price_at_purchase, поэтому история заказов не меняется при смене цены.
4. Вызывается mock-оплата. При сбое транзакция откатывается и остатки возвращаются.
5. При успехе заказ получает статус paid, корзина очищается, выполняется COMMIT.

Дополнительная защита на уровне базы: CHECK (stock >= 0).

Тест на гонку (node race-test.js): 10 пользователей одновременно покупают последний товар. Успешным должен быть ровно один заказ, остальные получают 409.

## Безопасность
- Пароли хешируются bcrypt
- В базе хранится SHA-256 хеш refresh-токена, а не сам токен
- Все запросы к базе параметризованы, сортировка берётся из белого списка
- Продавец изменяет только свои товары: условие seller_id входит в WHERE
- Админа нельзя создать через API
- Лимиты: 120 запросов в минуту на IP, 20 попыток входа за 15 минут
- Секреты хранятся в переменных окружения, файл .env в .gitignore

## Схема базы данных
- users: email (уникальный), password_hash, role
- refresh_tokens: user_id, token_hash, expires_at, revoked
- categories, brands
- products: seller_id, category_id, brand_id, name, description, price, image_url, is_active, is_approved
- product_variants: product_id, size, stock (CHECK stock >= 0), уникальная пара (product_id, size)
- cart_items: user_id, variant_id, quantity
- orders: user_id, status, total, payment_id
- order_items: order_id, variant_id, quantity, price_at_purchase

## Запуск локально
    npm install

Создай файл .env:

    DATABASE_URL=postgresql://user:password@host/dbname?sslmode=require
    JWT_SECRET=длинная случайная строка, 40 символов и больше
    CORS_ORIGIN=адрес фронтенда (необязательно)

Запуск:

    node index.js

Сервер стартует на http://localhost:3000 (порт берётся из переменной PORT). Таблицы создаются SQL-скриптом, схема описана выше.

## Эндпоинты
Авторизация:
- POST /auth/register, /auth/login, /auth/refresh, /auth/logout

Каталог (публично):
- GET /products (параметры q, category_id, brand_id, min_price, max_price, in_stock, sort, page, limit)
- GET /products/:id
- GET /categories

Корзина (нужен токен):
- GET /cart
- POST /cart/items
- PATCH и DELETE /cart/items/:variantId

Заказы (нужен токен):
- POST /orders
- GET /orders, GET /orders/:id
- POST /orders/:id/cancel
- PATCH /orders/:id/status (admin)

Продавец (seller, admin):
- GET /seller/meta, GET /seller/products
- POST /seller/products, PUT /seller/products/:id, DELETE /seller/products/:id
- PATCH /seller/variants/:id

Администратор:
- GET /admin/products/pending
- PATCH /admin/products/:id/approve

## Примеры
Каталог:

    curl "https://back-dsb5.onrender.com/products?q=mizuno&sort=price_asc&limit=5"

Вход:

    curl -X POST https://back-dsb5.onrender.com/auth/login -H "Content-Type: application/json" -d '{"email":"a@b.com","password":"123456"}'

Добавление в корзину:

    curl -X POST https://back-dsb5.onrender.com/cart/items -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d '{"variant_id":2,"quantity":1}'

## Что можно улучшить
- Токены в httpOnly-cookie вместо localStorage
- Лимиты запросов в Redis при нескольких экземплярах сервера
- Реальный платёжный провайдер вместо заглушки
- Отзывы, рейтинг и избранное на стороне сервера
- Юнит- и интеграционные тесты, CI на GitHub Actions
- OpenAPI/Swagger-документация
