'use strict';

/* =============================================================================
   ChatBot-2026-pro — логика статического сайта (ванильный JavaScript, ES6+)

   Что делает этот файл:
     • загружает каталог программ из programs.json (fetch) и рисует карточки;
     • фильтрация по категориям;
     • модальное окно «Скачать / Подробнее» с инструкцией и ссылкой на релиз/GitHub;
     • подписка на новости через Formspree (fetch, без перезагрузки страницы);
     • простая клиентская «Панель управления» (admin panel) с PIN-защитой:
         добавление / редактирование / удаление программ,
         экспорт обновлённого programs.json и копирование JSON в буфер обмена;
     • мобильное меню, всплывающие уведомления (toasts).

   Сайт — 100% статика. Никакого бэкенда, базы данных и регистрации.
   Изменения панели управления НЕ сохраняются на сервере: их нужно экспортировать
   кнопкой «Экспортировать programs.json», заменить файл в репозитории GitHub
   и закоммитить.
   ========================================================================== */

/* ------------------------------ Конфигурация ------------------------------ */

/** Путь к базе программ относительно index.html. */
const PROGRAMS_URL = 'programs.json';

/**
 * PIN-код для панели управления.
 * --------------------------------------------------------------------------
 * ЗАМЕНИТЕ '1234' НА СВОЙ КОД.
 * ВАЖНО: это защита только от СЛУЧАЙНОГО нажатия. Код хранится в открытом виде
 * в клиентском JavaScript и виден любому посетителю в исходном коде страницы.
 * Это НЕ настоящая система безопасности — не используйте пароли от других
 * сервисов. Настоящий контроль доступа обеспечивает сам GitHub
 * (только владелец репозитория может изменить programs.json в репозитории).
 * -------------------------------------------------------------------------- */
const ADMIN_PIN = '1234';

/**
 * Секретный маршрут панели управления — unlisted-ссылка «только для вас».
 * --------------------------------------------------------------------------
 * Публичные входы (пункт навигации, кнопка на странице, ссылка в подвале)
 * УБРАНЫ. Панель открывается ТОЛЬКО по секретному хешу в URL:
 *
 *     <адрес-сайта>#admin-<ADMIN_ACCESS_TOKEN>
 *
 * Ваша личная ссылка:
 *     https://snigers14-alt.github.io/chatbot-2026-pro/#admin-14af514a9ffa9d53de44fc7c
 *
 * ЗАМЕНИТЕ значение ADMIN_ACCESS_TOKEN на свой случайный токен — тогда старая
 * ссылка перестанет работать. Для входа всё равно требуется ADMIN_PIN выше.
 *
 * ЧЕСТНОЕ ОГРАНИЧЕНИЕ СТАТИКИ: сайт на GitHub Pages — весь код (включая этот
 * токен и PIN) виден в исходниках в браузере, а панель работает только локально
 * и ничего не пишет на сервер. Это «скрытая ссылка + PIN от случайного нажатия»,
 * НЕ настоящий контроль доступа. Реальная защита ваших данных — то, что
 * изменить репозиторий можете только вы (доступ к GitHub), а сохранить правки
 * можно лишь вручную: экспорт programs.json + ваш коммит. Не используйте
 * здесь пароли/секреты от других сервисов и не полагайтесь на эту панель как
 * на защиту чего-либо конфиденциального.
 * -------------------------------------------------------------------------- */
const ADMIN_ACCESS_TOKEN = '14af514a9ffa9d53de44fc7c';
const ADMIN_LINK_HASH = `#admin-${ADMIN_ACCESS_TOKEN}`;

/* Formspree: URL и «куда вставить ID» описаны в комментарии в index.html
   (атрибут action формы #subscribe-form). Плейсхолдер, который нужно заменить: */
const FORMSPREE_PLACEHOLDER = 'YOUR_FORMSPREE_ID';

/** Допустимые статусы программ. */
const PROGRAM_STATUSES = ['Релиз', 'Бета', 'В разработке'];

/** Базовый порядок категорий + обязательные категории. */
const PREFERRED_CATEGORIES = ['Чат-боты', 'Утилиты', 'AI-инструменты'];

/** Категория по умолчанию, если у программы она не указана. */
const DEFAULT_CATEGORY = 'Прочее';

/* ------------------------------ Состояние --------------------------------- */

let programs = [];              // текущий список программ (источник правды на странице)
let activeCategory = 'all';     // выбранный фильтр категории ('all' = «Все»)
let adminUnlocked = false;      // открыта ли панель управления (после PIN)
let editingId = null;           // id редактируемой программы или null
let lastFocusedBeforeModal = null;

/* ------------------------------ DOM-хелперы ------------------------------- */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function show(el) { if (el) el.classList.remove('hidden'); }
function hide(el) { if (el) el.classList.add('hidden'); }

/* ------------------------------ Утилиты ----------------------------------- */

/** Экранирование HTML, чтобы данные из JSON/формы не ломали вёрстку и не давали XSS. */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusClass(status) {
  switch (status) {
    case 'Релиз': return 'status-release';
    case 'Бета': return 'status-beta';
    default: return 'status-dev'; // «В разработке» и прочее
  }
}

function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9а-яё]+/gi, '-')
    .replace(/^-+|-+$/g, '');
}

/** Генерация уникального id для новой программы. */
function makeId(name) {
  const base = slugify(name) || 'program';
  let id = base;
  let n = 2;
  while (programs.some(p => String(p.id) === id)) id = `${base}-${n++}`;
  return id;
}

/** Безопасная проверка email. */
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/* ------------------------------ Тосты ------------------------------------- */

function showToast(message, type = 'info', timeout = 4200) {
  const container = $('#toasts');
  if (!container) return;

  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="toast-msg">${escapeHtml(message)}</span>` +
                 `<button class="toast-close" type="button" aria-label="Закрыть уведомление">×</button>`;
  container.appendChild(el);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.classList.add('toast-hide');
    setTimeout(() => el.remove(), 260);
  };
  el.querySelector('.toast-close').addEventListener('click', close);
  setTimeout(close, timeout);
}

/* ------------------------------ Загрузка ---------------------------------- */

async function loadPrograms() {
  const grid = $('#cards-grid');
  const errorBox = $('#load-error');
  if (grid) { grid.innerHTML = '<p class="loading">Загрузка каталога…</p>'; grid.setAttribute('aria-busy', 'true'); }
  hide(errorBox);
  hide($('#empty-state'));

  try {
    // Важно: сайт должен открываться через HTTP(S) (GitHub Pages / локальный сервер),
    // а не как file:// — иначе браузер заблокирует fetch() по CORS.
    const response = await fetch(PROGRAMS_URL, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const list = Array.isArray(data) ? data : (Array.isArray(data.programs) ? data.programs : []);
    programs = normalizePrograms(list);
    renderFilters();
    renderCatalog();
    if (adminUnlocked) renderAdminList();
  } catch (err) {
    console.error('Не удалось загрузить programs.json:', err);
    programs = [];
    if (grid) grid.innerHTML = '';
    if (grid) grid.setAttribute('aria-busy', 'false');
    renderFilters();
    show(errorBox);
    if (errorBox) {
      errorBox.textContent =
        'Не удалось загрузить programs.json. Проверьте, что файл лежит рядом с index.html ' +
        'и сайт открыт через HTTP(S) (GitHub Pages или локальный сервер), а не как file://. ' +
        `Ошибка: ${err.message}`;
    }
  }
}

/** Приведение записей к ожидаемой форме (без падений на неполных данных). */
function normalizePrograms(list) {
  return list.filter(Boolean).map((p, i) => ({
    id: String(p.id ?? `program-${i + 1}`),
    name: String(p.name ?? 'Без названия'),
    category: (String(p.category ?? '').trim()) || DEFAULT_CATEGORY,
    version: String(p.version ?? '—'),
    status: p.status ? String(p.status) : 'В разработке',
    description: String(p.description ?? ''),
    tags: Array.isArray(p.tags) ? p.tags.map(t => String(t)) : [],
    download: p.download ? String(p.download) : '',
    github: p.github ? String(p.github) : '',
    instructions: p.instructions ? String(p.instructions) : ''
  }));
}

/* ------------------------------ Каталог ----------------------------------- */

function collectCategories() {
  const present = new Set(programs.map(p => p.category).filter(Boolean));
  const ordered = PREFERRED_CATEGORIES.filter(c => present.has(c));
  const rest = [...present].filter(c => !PREFERRED_CATEGORIES.includes(c)).sort((a, b) => a.localeCompare(b, 'ru'));
  return [...ordered, ...rest];
}

function renderFilters() {
  const container = $('#filters');
  if (!container) return;

  const categories = collectCategories();
  if (activeCategory !== 'all' && !categories.includes(activeCategory)) activeCategory = 'all';

  const buttons = [
    `<button type="button" class="filter-btn ${activeCategory === 'all' ? 'active' : ''}" data-category="all" aria-pressed="${activeCategory === 'all'}">Все</button>`,
    ...categories.map(cat => {
      const active = activeCategory === cat;
      return `<button type="button" class="filter-btn ${active ? 'active' : ''}" data-category="${escapeHtml(cat)}" aria-pressed="${active}">${escapeHtml(cat)}</button>`;
    })
  ];

  container.innerHTML = buttons.join('');
  $$('.filter-btn', container).forEach(btn => {
    btn.addEventListener('click', () => {
      activeCategory = btn.dataset.category || 'all';
      renderFilters();
      renderCatalog();
    });
  });
}

function renderCatalog() {
  const grid = $('#cards-grid');
  const empty = $('#empty-state');
  const count = $('#result-count');
  if (!grid) return;

  const list = programs.filter(p => activeCategory === 'all' || p.category === activeCategory);
  grid.innerHTML = list.map(renderCard).join('');
  grid.setAttribute('aria-busy', 'false');

  toggle(empty, list.length === 0);
  if (count) {
    count.textContent = programs.length
      ? `Показано ${list.length} из ${programs.length} программ`
      : '';
  }

  $$('.js-open-program', grid).forEach(btn =>
    btn.addEventListener('click', () => openProgramModal(btn.dataset.id))
  );
}

function toggle(el, on) { if (on) show(el); else hide(el); }

function renderCard(p) {
  const tagsHtml = (p.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');
  const id = escapeHtml(p.id);
  return `
    <article class="card" data-id="${id}">
      <div class="card-top">
        <span class="card-category">${escapeHtml(p.category || DEFAULT_CATEGORY)}</span>
        <span class="badge ${statusClass(p.status)}">${escapeHtml(p.status || 'В разработке')}</span>
      </div>
      <h3 class="card-title">${escapeHtml(p.name || 'Без названия')}</h3>
      <p class="card-version">Версия <span>${escapeHtml(p.version || '—')}</span></p>
      <p class="card-desc">${escapeHtml(p.description || '')}</p>
      <div class="card-tags">${tagsHtml}</div>
      <div class="card-actions">
        <button type="button" class="btn btn-primary btn-sm js-open-program" data-id="${id}">Скачать / Подробнее</button>
      </div>
    </article>`;
}

/* --------------------------- Модальные окна ------------------------------- */

function openModal(modal) {
  if (!modal) return;
  lastFocusedBeforeModal = document.activeElement;
  show(modal);
  document.body.classList.add('modal-open');
  const focusable = modal.querySelector(
    '[data-autofocus], button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
  );
  // не пытаемся фокусировать скрытые элементы
  if (focusable && !focusable.classList.contains('hidden')) focusable.focus();
}

function closeModal(modal) {
  if (!modal) return;
  hide(modal);
  if (modal.id === 'admin-modal') resetAdminLock();
  const stillOpen = $$('.modal').some(m => !m.classList.contains('hidden'));
  if (!stillOpen) document.body.classList.remove('modal-open');
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
    lastFocusedBeforeModal.focus();
  }
  lastFocusedBeforeModal = null;
}

function bindModalClosers() {
  // кнопки с data-close-modal и клик по крестику
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close-modal]');
    if (closer) {
      const modal = closer.closest('.modal');
      if (modal) closeModal(modal);
    }
  });
  // клик по затемнённому фону закрывает окно
  $$('.modal').forEach(modal => {
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(modal); });
  });
}

function onGlobalKeydown(e) {
  if (e.key !== 'Escape') return;
  // закрываем верхнее открытое модальное окно
  const openModals = $$('.modal').filter(m => !m.classList.contains('hidden'));
  if (openModals.length) {
    e.preventDefault();
    closeModal(openModals[openModals.length - 1]);
  }
}

/* ----------------------- Модалка программы -------------------------------- */

function openProgramModal(id) {
  const p = programs.find(x => String(x.id) === String(id));
  const modal = $('#program-modal');
  const body = $('#program-modal-body');
  if (!p || !modal || !body) return;

  const tagsHtml = (p.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');
  const instructions = (p.instructions || '').trim();
  const download = (p.download || '').trim();
  const github = (p.github || '').trim();

  body.innerHTML = `
    <div class="card-category">${escapeHtml(p.category || DEFAULT_CATEGORY)}</div>
    <h3 class="modal-title-lg" id="program-modal-title">${escapeHtml(p.name || 'Без названия')}</h3>
    <div class="modal-badges">
      <span class="badge ${statusClass(p.status)}">${escapeHtml(p.status || 'В разработке')}</span>
      <span class="badge status-dev">Версия ${escapeHtml(p.version || '—')}</span>
    </div>
    ${p.description ? `<p class="modal-desc">${escapeHtml(p.description)}</p>` : ''}
    ${tagsHtml ? `<div class="modal-tags">${tagsHtml}</div>` : ''}
    <section class="modal-section">
      <h4>Инструкция по установке / использованию</h4>
      <div class="modal-instructions">${escapeHtml(instructions || 'Инструкция не добавлена. Смотрите README в репозитории программы.')}</div>
    </section>
    <div class="modal-actions">
      ${download
        ? `<a class="btn btn-primary" href="${escapeHtml(download)}" target="_blank" rel="noopener noreferrer">Скачать / Перейти к релизу</a>`
        : `<span class="btn btn-ghost" aria-disabled="true" title="Ссылка на скачивание не указана">Ссылка на скачивание не указана</span>`}
      ${github ? `<a class="btn btn-ghost" href="${escapeHtml(github)}" target="_blank" rel="noopener noreferrer">GitHub-репозиторий</a>` : ''}
    </div>`;

  openModal(modal);
}

/* ------------------------------ Подписка ---------------------------------- */

function bindSubscribe() {
  const form = $('#subscribe-form');
  if (!form) return;

  const nameInput = form.elements['name'];
  const emailInput = form.elements['email'];
  const submitBtn = $('#submit-btn');
  const statusEl = $('#form-status');

  // снимаем подсветку ошибки при вводе
  [nameInput, emailInput].forEach(input => {
    if (!input) return;
    input.addEventListener('input', () => clearFieldError(input));
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormStatus(statusEl);
    clearFieldError(nameInput);
    clearFieldError(emailInput);

    // honeypot: если бот заполнил скрытое поле — тихо игнорируем
    const honeypot = form.querySelector('.honeypot');
    if (honeypot && honeypot.value.trim() !== '') return;

    const name = (nameInput?.value || '').trim();
    const email = (emailInput?.value || '').trim();

    // валидация имени (необязательное поле, но если заполнено — без мусора)
    if (name.length > 100) {
      setFieldError(nameInput, 'Имя слишком длинное (максимум 100 символов).');
      return;
    }
    // валидация email
    if (!email) {
      setFieldError(emailInput, 'Укажите email.');
      return;
    }
    if (!isValidEmail(email)) {
      setFieldError(emailInput, 'Введите корректный email, например you@example.com.');
      return;
    }

    // проверяем, что Formspree ID заменён на настоящий
    const action = form.getAttribute('action') || '';
    if (!action || action.includes(FORMSPREE_PLACEHOLDER)) {
      const msg = 'Подписка ещё не настроена: вставьте свой Formspree ID в атрибут action формы ' +
                  '(см. комментарий «FORMSPREE» в index.html) вместо YOUR_FORMSPREE_ID.';
      setFormStatus(statusEl, msg, 'error');
      showToast(msg, 'error', 6000);
      return;
    }

    const originalLabel = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Отправка…'; }

    try {
      // Formspree принимает JSON при заголовке Accept: application/json
      const response = await fetch(action, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          _subject: 'Новая подписка — ChatBot-2026-pro'
        })
      });

      if (response.ok) {
        form.reset();
        clearFieldError(nameInput);
        clearFieldError(emailInput);
        setFormStatus(statusEl, 'Спасибо! Вы успешно подписаны на новости.', 'success');
        showToast('Спасибо! Вы успешно подписаны на новости.', 'success');
      } else {
        let detail = '';
        try {
          const data = await response.json();
          if (data && Array.isArray(data.errors)) {
            detail = data.errors.map(er => er.message || er.field || '').filter(Boolean).join(', ');
          } else if (data && data.error) {
            detail = String(data.error);
          }
        } catch { /* тело ответа не JSON */ }
        throw new Error(detail || `Сервер вернул ошибку ${response.status}.`);
      }
    } catch (err) {
      console.error('Ошибка отправки подписки:', err);
      const msg = `Не удалось отправить подписку. ${err.message || 'Проверьте соединение и настройки Formspree.'}`;
      setFormStatus(statusEl, msg, 'error');
      showToast(msg, 'error', 6000);
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = originalLabel || 'Подписаться'; }
    }
  });
}

function setFieldError(input, message) {
  if (!input) return;
  input.classList.add('invalid');
  input.setAttribute('aria-invalid', 'true');
  const errorId = `${input.id}-error`;
  const errorEl = document.getElementById(errorId);
  if (errorEl) errorEl.textContent = message;
}
function clearFieldError(input) {
  if (!input) return;
  input.classList.remove('invalid');
  input.removeAttribute('aria-invalid');
  const errorEl = document.getElementById(`${input.id}-error`);
  if (errorEl) errorEl.textContent = '';
}
function setFormStatus(el, message, type) {
  if (!el) return;
  el.textContent = message;
  el.classList.remove('success', 'error');
  if (type) el.classList.add(type);
}
function clearFormStatus(el) { if (el) { el.textContent = ''; el.classList.remove('success', 'error'); } }

/* ------------------------- Панель управления ------------------------------ */

function bindAdmin() {
  // единственный вход в панель — секретный хеш-маршрут (см. ADMIN_LINK_HASH)
  window.addEventListener('hashchange', checkAdminRoute);

  // экран блокировки по PIN
  $('#admin-lock-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const pinInput = $('#admin-pin');
    const errorEl = $('#admin-lock-error');
    const pin = (pinInput?.value || '').trim();

    // сравнение строк; PIN всё равно виден в коде — это защита от случайного нажатия
    if (pin === String(ADMIN_PIN)) {
      adminUnlocked = true;
      hide($('#admin-lock'));
      show($('#admin-panel'));
      if (errorEl) errorEl.textContent = '';
      if (pinInput) pinInput.value = '';
      renderAdminList();
      showToast('Панель управления разблокирована.', 'success');
    } else {
      if (errorEl) errorEl.textContent = 'Неверный PIN-код.';
      showToast('Неверный PIN-код.', 'error');
    }
  });

  $('#admin-add-toggle')?.addEventListener('click', () => openAdminForm(null));
  $('#admin-form-cancel')?.addEventListener('click', closeAdminForm);
  $('#admin-form')?.addEventListener('submit', saveAdminForm);
  $('#admin-export')?.addEventListener('click', exportProgramsJson);
  $('#admin-copy')?.addEventListener('click', copyProgramsJson);
  $('#admin-reload')?.addEventListener('click', reloadPrograms);

  // делегирование кликов по списку программ
  $('#admin-list')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.js-admin-edit');
    const deleteBtn = e.target.closest('.js-admin-delete');
    if (editBtn) openAdminForm(editBtn.dataset.id);
    if (deleteBtn) deleteProgram(deleteBtn.dataset.id);
  });
}

/** Открывает панель управления, только если URL содержит секретный хеш. */
function checkAdminRoute() {
  if (window.location.hash === ADMIN_LINK_HASH) openAdminModal();
}

function openAdminModal() {
  resetAdminLock();
  openModal($('#admin-modal'));
  // фокус на PIN после открытия
  setTimeout(() => $('#admin-pin')?.focus(), 30);
}

function resetAdminLock() {
  adminUnlocked = false;
  editingId = null;
  show($('#admin-lock'));
  hide($('#admin-panel'));
  hide($('#admin-form'));
  const err = $('#admin-lock-error'); if (err) err.textContent = '';
  const pin = $('#admin-pin'); if (pin) pin.value = '';
}

function renderAdminList() {
  const list = $('#admin-list');
  if (!list) return;

  if (!programs.length) {
    list.innerHTML = '<li class="admin-empty">Пока нет ни одной программы. Нажмите «+ Добавить программу».</li>';
    return;
  }

  list.innerHTML = programs.map(p => `
    <li class="admin-item" data-id="${escapeHtml(p.id)}">
      <div class="admin-item-info">
        <strong>${escapeHtml(p.name || 'Без названия')}</strong>
        <span class="admin-item-meta">
          ${escapeHtml(p.category || DEFAULT_CATEGORY)} · v${escapeHtml(p.version || '—')} · ${escapeHtml(p.status || 'В разработке')}
        </span>
      </div>
      <div class="admin-item-actions">
        <button class="btn btn-ghost btn-sm js-admin-edit" type="button" data-id="${escapeHtml(p.id)}">Редактировать</button>
        <button class="btn btn-danger btn-sm js-admin-delete" type="button" data-id="${escapeHtml(p.id)}">Удалить</button>
      </div>
    </li>`).join('');
}

function openAdminForm(id) {
  if (!adminUnlocked) return;
  const form = $('#admin-form');
  if (!form) return;

  const p = id ? programs.find(x => String(x.id) === String(id)) : null;
  editingId = p ? String(p.id) : null;

  form.reset();
  clearFieldError(null);
  const errEl = $('#admin-form-error'); if (errEl) errEl.textContent = '';
  $('#admin-form-title').textContent = p ? 'Редактировать программу' : 'Добавить программу';

  const set = (name, value) => { if (form.elements[name]) form.elements[name].value = value ?? ''; };
  set('name', p?.name || '');
  set('category', p?.category || '');
  set('version', p?.version || '');
  set('status', p?.status && PROGRAM_STATUSES.includes(p.status) ? p.status : 'В разработке');
  set('download', p?.download || '');
  set('github', p?.github || '');
  set('description', p?.description || '');
  set('tags', (p?.tags || []).join(', '));
  set('instructions', p?.instructions || '');

  show(form);
  form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  form.elements['name']?.focus();
}

function closeAdminForm() {
  hide($('#admin-form'));
  editingId = null;
}

function saveAdminForm(e) {
  e.preventDefault();
  if (!adminUnlocked) return;

  const form = e.currentTarget;
  const errEl = $('#admin-form-error');
  const value = (name) => String(form.elements[name]?.value ?? '').trim();

  const name = value('name');
  const category = value('category');
  const version = value('version');
  const status = value('status');
  const download = value('download');
  const github = value('github');
  const description = value('description');
  const tagsRaw = value('tags');
  const instructions = String(form.elements['instructions']?.value ?? '').trim();

  // валидация обязательных полей
  const problems = [];
  if (!name) problems.push('Укажите название.');
  if (!category) problems.push('Укажите категорию.');
  if (!version) problems.push('Укажите версию.');
  if (!description) problems.push('Укажите краткое описание.');
  if (!download) problems.push('Укажите ссылку на скачивание.');
  if (download && !/^https?:\/\//i.test(download)) problems.push('Ссылка на скачивание должна начинаться с http:// или https://.');
  if (github && !/^https?:\/\//i.test(github)) problems.push('Ссылка на GitHub должна начинаться с http:// или https://.');
  if (!PROGRAM_STATUSES.includes(status)) problems.push('Выберите корректный статус.');

  if (problems.length) {
    if (errEl) errEl.textContent = problems.join(' ');
    showToast(problems[0], 'error');
    return;
  }

  const tags = tagsRaw ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean) : [];

  if (editingId) {
    const index = programs.findIndex(p => String(p.id) === editingId);
    if (index !== -1) {
      programs[index] = { ...programs[index], name, category, version, status, description, tags, download, github, instructions };
      showToast(`Программа «${name}» обновлена.`, 'success');
    }
  } else {
    programs.push({ id: makeId(name), name, category, version, status, description, tags, download, github, instructions });
    showToast(`Программа «${name}» добавлена. Не забудьте экспортировать programs.json.`, 'success');
  }

  // перерисовываем каталог и список админки
  renderFilters();
  renderCatalog();
  renderAdminList();
  closeAdminForm();
}

function deleteProgram(id) {
  if (!adminUnlocked) return;
  const p = programs.find(x => String(x.id) === String(id));
  if (!p) return;
  const ok = window.confirm(`Удалить программу «${p.name}»? Это действие можно отменить только «Восстановить из programs.json» или отменой коммита.`);
  if (!ok) return;

  programs = programs.filter(x => String(x.id) !== String(id));
  renderFilters();
  renderCatalog();
  renderAdminList();
  showToast(`Программа «${p.name}» удалена. Не забудьте экспортировать programs.json.`, 'info');
}

/* ------------------------------ Экспорт ----------------------------------- */

/** Скачивает обновлённый programs.json на компьютер (GitHub Pages не пишет на сервер). */
function exportProgramsJson() {
  const json = JSON.stringify(programs, null, 2) + '\n';
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'programs.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('programs.json скачан. Замените файл в репозитории GitHub и закоммитьте.', 'success', 6000);
}

/** Копирует JSON в буфер обмена. */
async function copyProgramsJson() {
  const json = JSON.stringify(programs, null, 2);
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(json);
    } else {
      // запасной вариант для небезопасного контекста / старых браузеров
      const ta = document.createElement('textarea');
      ta.value = json;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast('JSON скопирован в буфер обмена.', 'success');
  } catch (err) {
    console.error('Не удалось скопировать JSON:', err);
    showToast('Не удалось скопировать. Используйте кнопку «Экспортировать programs.json».', 'error');
  }
}

/** Восстанавливает исходный список, заново загружая programs.json (отменяет локальные правки). */
async function reloadPrograms() {
  closeAdminForm();
  await loadPrograms();
  renderAdminList();
  showToast('Список восстановлен из programs.json.', 'info');
}

/* ---------------------------- Мобильное меню ------------------------------ */

function bindMobileNav() {
  const toggle = $('#nav-toggle');
  const nav = $('#nav');
  if (!toggle || !nav) return;

  const close = () => {
    nav.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Открыть меню');
    document.body.classList.remove('nav-open');
  };

  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    document.body.classList.toggle('nav-open', open);
  });

  $$('a', nav).forEach(a => a.addEventListener('click', close));
}

/* --------------------------------- init ----------------------------------- */

async function init() {
  bindMobileNav();
  bindModalClosers();
  bindSubscribe();
  bindAdmin();
  document.addEventListener('keydown', onGlobalKeydown);

  const year = $('#year');
  if (year) year.textContent = String(new Date().getFullYear());

  await loadPrograms();

  // секретный вход в панель по ссылке (например ...#admin-<токен>)
  checkAdminRoute();
}

document.addEventListener('DOMContentLoaded', init);
