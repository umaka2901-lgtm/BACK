const express = require("express");
const router = express.Router();

const E = [
  ["get", "/health", "Система", "Проверка сервера и базы", 0],
  ["get", "/me", "Авторизация", "Текущий пользователь", 1],
  ["post", "/auth/register", "Авторизация", "Регистрация (роль: buyer, seller, trainer, club)", 0, { email: "string", password: "string", "role?": "string" }],
  ["post", "/auth/login", "Авторизация", "Вход, возвращает access_token и refresh_token", 0, { email: "string", password: "string" }],
  ["post", "/auth/refresh", "Авторизация", "Обновить токены по refresh_token", 0, { refresh_token: "string" }],
  ["post", "/auth/logout", "Авторизация", "Выход, отзывает refresh_token", 0, { "refresh_token?": "string" }],

  ["get", "/categories", "Каталог", "Категории (два уровня)", 0],
  ["get", "/products", "Каталог", "Товары с фильтрами и страницами", 0, null, ["page", "limit", "q", "category_id", "brand_id", "min_price", "max_price", "in_stock", "sort"]],
  ["get", "/products/{id}", "Каталог", "Карточка товара: размеры, ссылка на покупку, QR, предупреждение", 0],

  ["get", "/seller/meta", "Продавец", "Бренды и категории для формы товара", 1],
  ["get", "/seller/products", "Продавец", "Мои товары", 1],
  ["post", "/seller/products", "Продавец", "Создать товар (уходит на модерацию)", 1, { name: "string", price: "number", category_id: "integer", brand_id: "integer", variants: "array", "description?": "string", "image_url?": "string", "buy_url?": "string", "qr_image_url?": "string" }],
  ["put", "/seller/products/{id}", "Продавец", "Изменить товар (возвращается на модерацию)", 1, { name: "string", price: "number", category_id: "integer", brand_id: "integer", "description?": "string", "image_url?": "string", "buy_url?": "string", "qr_image_url?": "string" }],
  ["patch", "/seller/variants/{id}", "Продавец", "Изменить остаток размера", 1, { stock: "integer" }],
  ["delete", "/seller/products/{id}", "Продавец", "Скрыть товар", 1],

  ["get", "/places", "Секции и услуги", "Список с фильтрами и страницами", 0, null, ["page", "limit", "q", "kind", "category_id", "city", "sort"]],
  ["get", "/places/mine", "Секции и услуги", "Мои секции и услуги", 1],
  ["get", "/places/{id}", "Секции и услуги", "Карточка секции или услуги", 0],
  ["get", "/places/{id}/reviews", "Секции и услуги", "Отзывы", 0],
  ["post", "/places/{id}/reviews", "Секции и услуги", "Оставить или изменить свой отзыв", 1, { rating: "integer", "text?": "string" }],
  ["post", "/places", "Секции и услуги", "Создать секцию или услугу (уходит на модерацию)", 1, { kind: "string", title: "string", category_id: "integer", city: "string", address: "string", "description?": "string", "phone?": "string", "website?": "string", "price_from?": "number", "hours?": "object", "photos?": "array" }],
  ["delete", "/places/{id}", "Секции и услуги", "Скрыть секцию или услугу", 1],

  ["get", "/profiles/feed", "Профили и подписки", "Лента подписок", 1],
  ["patch", "/profiles/me", "Профили и подписки", "Изменить свой профиль", 1, { "display_name?": "string", "avatar_url?": "string", "bio?": "string", "contact_phone?": "string", "contact_email_public?": "boolean", "contact_phone_public?": "boolean" }],
  ["get", "/profiles/{id}", "Профили и подписки", "Публичный профиль с товарами и секциями", 0],
  ["post", "/profiles/{id}/follow", "Профили и подписки", "Подписаться", 1],
  ["delete", "/profiles/{id}/follow", "Профили и подписки", "Отписаться", 1],
  ["get", "/profiles/{id}/followers", "Профили и подписки", "Подписчики", 0],
  ["get", "/profiles/{id}/following", "Профили и подписки", "Подписки", 0],

  ["post", "/chat/start", "Чат", "Начать диалог по товару или секции", 1, { "place_id?": "integer", "product_id?": "integer" }],
  ["get", "/chat/conversations", "Чат", "Мои диалоги со счётчиком непрочитанных", 1],
  ["get", "/chat/unread", "Чат", "Общее число непрочитанных сообщений", 1],
  ["get", "/chat/{id}", "Чат", "Собеседник и тема диалога", 1],
  ["get", "/chat/{id}/messages", "Чат", "Сообщения диалога", 1, null, ["after"]],
  ["post", "/chat/{id}/messages", "Чат", "Отправить текст, ссылку или картинку (в том числе QR)", 1, { "body?": "string", "image_url?": "string" }],
  ["post", "/chat/{id}/read", "Чат", "Отметить прочитанным", 1],

  ["get", "/notifications", "Уведомления", "Мои уведомления", 1, null, ["unread"]],
  ["get", "/notifications/unread-count", "Уведомления", "Число непрочитанных", 1],
  ["post", "/notifications/read-all", "Уведомления", "Отметить все прочитанными", 1],
  ["post", "/notifications/{id}/read", "Уведомления", "Отметить одно прочитанным", 1],
  ["get", "/notifications/settings", "Уведомления", "Настройки уведомлений", 1],
  ["put", "/notifications/settings", "Уведомления", "Изменить настройки push и категорий", 1, { "push_enabled?": "boolean", "push_messages?": "boolean", "push_subscriptions?": "boolean", "push_recommendations?": "boolean", "push_system?": "boolean" }],
  ["get", "/notifications/push/public-key", "Уведомления", "Публичный ключ VAPID для браузера", 1],
  ["post", "/notifications/push/subscribe", "Уведомления", "Сохранить подписку браузера на push", 1, { endpoint: "string", keys: "object" }],
  ["post", "/notifications/push/unsubscribe", "Уведомления", "Удалить подписку браузера", 1, { endpoint: "string" }],

  ["post", "/upload", "Загрузка файлов", "Загрузить картинку (JPG, PNG, WebP до 2 МБ), возвращает ссылку", 1, { file: "file" }],

  ["post", "/verification", "Подтверждение профиля", "Подать заявку на галочку", 1, { message: "string", "document_url?": "string" }],
  ["get", "/verification/me", "Подтверждение профиля", "Статус моей заявки", 1],

  ["get", "/recommendations/home", "Рекомендации", "Все блоки главной страницы одним запросом", 0],
  ["get", "/recommendations/for-you", "Рекомендации", "Рекомендуем вам (без входа возвращает популярное)", 0],
  ["get", "/recommendations/popular", "Рекомендации", "Популярное", 0],
  ["get", "/recommendations/recent", "Рекомендации", "Недавно добавленные", 0],
  ["get", "/recommendations/discover", "Рекомендации", "Возможно, вас заинтересует", 0],
  ["get", "/recommendations/sections", "Рекомендации", "Рекомендуемые секции", 0],
  ["get", "/recommendations/similar/{id}", "Рекомендации", "Похожие товары", 0],
  ["post", "/recommendations/view/{id}", "Рекомендации", "Записать просмотр товара", 1],
  ["get", "/recommendations/interests", "Рекомендации", "Мои интересы", 1],
  ["put", "/recommendations/interests", "Рекомендации", "Задать интересы списком категорий", 1, { category_ids: "array" }],

  ["post", "/reports", "Жалобы", "Пожаловаться (place, product, conversation, user)", 1, { target_type: "string", target_id: "integer", reason: "string", "details?": "string" }],

  ["get", "/orders", "Заказы (устарели)", "История старых заказов", 1],
  ["get", "/orders/{id}", "Заказы (устарели)", "Старый заказ", 1],
  ["post", "/orders", "Заказы (устарели)", "Оформление отключено: всегда 410, покупка идёт вне SMarket", 1],
  ["post", "/orders/{id}/cancel", "Заказы (устарели)", "Отмена старого заказа", 1],
  ["patch", "/orders/{id}/status", "Заказы (устарели)", "Статус старого заказа", 2, { status: "string" }],

  ["get", "/banners", "Баннеры", "Активные баннеры главного экрана", 0],
  ["get", "/admin/banners", "Администратор", "Все баннеры", 2],
  ["post", "/admin/banners", "Администратор", "Добавить баннер", 2, { title: "string", "subtitle?": "string", "image_url?": "string", "link?": "string" }],
  ["patch", "/admin/banners/{id}", "Администратор", "Изменить, скрыть или переставить баннер", 2, { "title?": "string", "subtitle?": "string", "image_url?": "string", "link?": "string", "is_active?": "boolean", "sort?": "integer" }],
  ["delete", "/admin/banners/{id}", "Администратор", "Удалить баннер", 2],
  ["get", "/admin/stats", "Администратор", "Показатели платформы", 2],
  ["get", "/admin/users", "Администратор", "Пользователи с поиском", 2, null, ["q", "role", "blocked", "page", "limit"]],
  ["patch", "/admin/users/{id}/block", "Администратор", "Заблокировать (отзывает токены, закрывает чат)", 2, { "hide_content?": "boolean" }],
  ["patch", "/admin/users/{id}/unblock", "Администратор", "Разблокировать", 2],
  ["get", "/admin/products/pending", "Администратор", "Товары на модерации", 2],
  ["patch", "/admin/products/{id}/approve", "Администратор", "Одобрить товар, уведомить автора и подписчиков", 2],
  ["patch", "/admin/products/{id}/reject", "Администратор", "Отклонить товар", 2, { "reason?": "string" }],
  ["delete", "/admin/products/{id}", "Администратор", "Удалить запрещённый товар", 2, { "reason?": "string" }],
  ["get", "/admin/places/pending", "Администратор", "Секции и услуги на модерации", 2],
  ["patch", "/admin/places/{id}/approve", "Администратор", "Одобрить секцию или услугу", 2],
  ["patch", "/admin/places/{id}/reject", "Администратор", "Отклонить секцию или услугу", 2, { "reason?": "string" }],
  ["post", "/admin/categories", "Администратор", "Добавить категорию", 2, { name: "string", "parent_id?": "integer" }],
  ["patch", "/admin/categories/{id}", "Администратор", "Изменить категорию", 2, { "name?": "string", "parent_id?": "integer" }],
  ["delete", "/admin/categories/{id}", "Администратор", "Удалить неиспользуемую категорию", 2],
  ["post", "/admin/broadcast", "Администратор", "Системная рассылка (ровно одна аудитория: role, user_ids или all)", 2, { title: "string", "body?": "string", "link?": "string", "role?": "string", "user_ids?": "array", "all?": "boolean" }],
  ["get", "/admin/verification/pending", "Администратор", "Заявки на подтверждение, оплаченные первыми", 2],
  ["patch", "/admin/verification/{id}/paid", "Администратор", "Отметить, что проверка оплачена вне платформы", 2],
  ["patch", "/admin/verification/{id}/approve", "Администратор", "Подтвердить профиль", 2, { "comment?": "string" }],
  ["patch", "/admin/verification/{id}/reject", "Администратор", "Отклонить заявку", 2, { "comment?": "string" }],
  ["get", "/admin/reports", "Администратор", "Новые жалобы", 2],
  ["get", "/admin/reports/{id}/messages", "Администратор", "Последние сообщения диалога из жалобы", 2],
  ["post", "/admin/reports/{id}/resolve", "Администратор", "Закрыть жалобу: dismiss, hide или block", 2, { action: "string" }],
];

const types = {
  string: { type: "string" },
  integer: { type: "integer" },
  number: { type: "number" },
  boolean: { type: "boolean" },
  array: { type: "array", items: {} },
  object: { type: "object" },
  file: { type: "string", format: "binary" },
};

function build() {
  const paths = {};
  const tags = [];
  for (const [method, path, tag, summary, auth, body, query] of E) {
    if (!tags.includes(tag)) tags.push(tag);
    const op = { tags: [tag], summary, responses: { 200: { description: "Успешно" } } };
    const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({
      name: m[1],
      in: "path",
      required: true,
      schema: { type: "integer" },
    }));
    for (const q of query || []) params.push({ name: q, in: "query", schema: { type: "string" } });
    if (params.length) op.parameters = params;
    if (body) {
      const props = {};
      const required = [];
      let multipart = false;
      for (const [k, t] of Object.entries(body)) {
        const optional = k.endsWith("?");
        const name = optional ? k.slice(0, -1) : k;
        props[name] = types[t];
        if (!optional) required.push(name);
        if (t === "file") multipart = true;
      }
      op.requestBody = {
        required: true,
        content: {
          [multipart ? "multipart/form-data" : "application/json"]: {
            schema: { type: "object", properties: props, ...(required.length ? { required } : {}) },
          },
        },
      };
      op.responses[422] = { description: "Неверные данные" };
    }
    if (auth) {
      op.security = [{ bearer: [] }];
      op.responses[401] = { description: "Нет или неверный токен" };
      if (auth === 2) op.responses[403] = { description: "Только для администратора" };
    }
    if (!paths[path]) paths[path] = {};
    paths[path][method] = op;
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "SMarket API",
      version: "1.0.0",
      description: "Токен доступа получают через POST /auth/login и вставляют в кнопку Authorize. SMarket не принимает платежи: покупка идёт по ссылке, QR-коду или через чат.",
    },
    servers: [{ url: "/" }],
    tags: tags.map((name) => ({ name })),
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } } },
    paths,
  };
}

const spec = build();

const page = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SMarket API</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui.css">
</head>
<body>
<div id="ui"></div>
<script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({ url: "/openapi.json", dom_id: "#ui", persistAuthorization: true });</script>
</body>
</html>`;

router.get("/openapi.json", (req, res) => res.json(spec));
router.get("/docs", (req, res) => res.type("html").send(page));

module.exports = router;
