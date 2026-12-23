/* ============================================================
   Логика приложения:
   - продукты и исключения;
   - меню на неделю: 7 дней × (обед + ужин), каждое блюдо — с мясом;
   - выбор блюда в слот (список «можно приготовить» + «докупить»);
   - избранное, «не нравится», список покупок.
   ============================================================ */

const $ = (sel, root) => (root || document).querySelector(sel);
const LS_KEY = 'recipeApp.v4';
const AI_KEY = 'recipeApp.ai.v1';

/* ИИ-помощник: провайдеры и настройки (ключ хранится только на устройстве) */
const AI_PROVIDERS = {
  gemini: {
    label: 'Google Gemini (бесплатный ключ)',
    short: 'Google Gemini',
    model: 'gemini-3.8-flash',
    models: [
      { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash — основная, быстрая' },
      { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite — облегчённая, если закончился лимит' }
    ],
    hint: 'Ключ: <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> — вход через Google-аккаунт, банковская карта не нужна. Бесплатный тариф с суточным лимитом; если он закончился, выберите в списке модель <b>gemini-3.5-flash-lite</b> или другой сервис.'
  },
  openrouter: {
    label: 'OpenRouter (есть бесплатные модели)',
    short: 'OpenRouter',
    model: 'openrouter/free',
    models: [
      { id: 'openrouter/free', label: 'openrouter/free — сам выберет доступную бесплатную модель' }
    ],
    hint: 'Ключ: <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a> — регистрация без карты. Модель <b>openrouter/free</b> сама выбирает доступную бесплатную модель. На бесплатном тарифе около 50 запросов в день.'
  },
  groq: {
    label: 'Groq (бесплатный тариф)',
    short: 'Groq',
    model: 'openai/gpt-oss-120b',
    models: [
      { id: 'openai/gpt-oss-120b', label: 'openai/gpt-oss-120b — бесплатный тариф' }
    ],
    hint: 'Ключ: <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com/keys</a> — регистрация без карты. Модель <b>openai/gpt-oss-120b</b> работает на бесплатном тарифе с суточным лимитом.'
  },
  custom: {
    label: 'Другой OpenAI-совместимый API',
    short: 'свой API',
    model: '',
    hint: 'Подойдёт любой сервис с OpenAI-совместимым <b>/chat/completions</b>. Укажите полный адрес запроса, например https://api.example.com/v1/chat/completions, и название модели из документации сервиса.'
  }
};
const AI_PROVIDER_ORDER = ['gemini', 'openrouter', 'groq', 'custom'];
const MEAT_PRODUCTS = ['курица', 'фарш', 'говядина', 'сосиски', 'бекон', 'индейка', 'свинина', 'баранина', 'телятина', 'утка', 'ветчина', 'колбаса', 'печень'];
const AI_MEAT = MEAT_PRODUCTS;
const FISH_PRODUCTS = ['тунец', 'лосось', 'треска', 'минтай', 'горбуша', 'сельдь', 'скумбрия', 'судак'];
const AI_SYSTEM = [
  'Ты опытный домашний повар. Придумываешь простые вкусные рецепты на русском языке.',
  'Отвечай ТОЛЬКО одним валидным JSON-объектом без markdown, без пояснений и без текста вокруг.',
  'Формат ответа:',
  '{"title":"Название блюда","emoji":"🍲","category":"Основное","time_minutes":35,"servings":3,"kcal":480,"ingredients":[{"name":"курица","amount":"400 г"},{"name":"картофель","amount":"4 шт"}],"steps":["Шаг 1","Шаг 2","Шаг 3"]}',
  'Правила:',
  '1. Блюдо должно быть домашним, понятным и обязательно с мясом (курица, фарш, говядина, свинина, индейка, баранина, телятина, утка, сосиски, колбаса, ветчина, бекон или печень) — мясо обязательно укажи в ingredients.',
  '2. НЕ используй продукты из списка excluded_products.',
  '3. Учитывай meal (завтрак, обед или ужин) и max_minutes: если max_minutes указан, time_minutes не должен его превышать.',
  '4. Старайся брать большинство продуктов из user_products, но можно добавить 1–3 продукта на докупку.',
  '5. Названия продуктов пиши стандартно, в именительном падеже, по-русски: «курица», «фарш», «картофель», «лук», «помидоры», «сыр», «рис», «паста», «морковь», «чеснок», «сметана», «сливки», «томатная паста», «соевый соус», «масло сливочное», «яйца».',
  '6. category — одно из: «Основное», «Суп», «Салат», «Завтрак», «Закуска». time_minutes — целое 10–120, servings — целое 1–6, kcal — целое число калорий на порцию.',
  '7. steps — от 3 до 6 коротких шагов, каждый — одно простое предложение.',
  '8. Не повторяй блюда из avoid_dish_titles и не делай почти такие же.'
].join('\n');

function loadAI() {
  const base = { provider: 'gemini', key: '', model: AI_PROVIDERS.gemini.model, base: '' };
  try {
    const raw = localStorage.getItem(AI_KEY);
    if (!raw) return base;
    const s = JSON.parse(raw);
    const cfg = Object.assign(base, s);
    if (!AI_PROVIDERS[cfg.provider]) cfg.provider = 'gemini';
    const pdef = AI_PROVIDERS[cfg.provider];
    /* У встроенных сервисов модель берём только из проверенного списка,
       чтобы в запрос не ушло случайно испорченное название. */
    if (pdef.models && pdef.models.length) {
      const known = pdef.models.some(function (m) { return m.id === cfg.model; });
      if (!known) cfg.model = pdef.model;
    }
    return cfg;
  } catch (e) {
    return base;
  }
}

function saveAI() {
  try { localStorage.setItem(AI_KEY, JSON.stringify(aiConfig)); } catch (e) {}
}

function aiReady() {
  return !!(aiConfig.key && aiConfig.model && (aiConfig.provider !== 'custom' || aiConfig.base));
}

function aiProviderShort() {
  const p = AI_PROVIDERS[aiConfig.provider];
  return p ? p.short : 'ИИ';
}

const DAYS = 7;
const WEEKDAYS = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

function dayName(i) {
  return WEEKDAYS[i] || ('День ' + (i + 1));
}

const MEAL_SLOTS = [
  { key: 'breakfast', label: 'Завтрак' },
  { key: 'lunch', label: 'Обед' },
  { key: 'dinner', label: 'Ужин' }
];

/* Порядок показа блюд внутри приёма пищи: основное → салат → суп → остальное */
const COURSE_ORDER = ['Основное', 'Салат', 'Суп', 'Завтрак', 'Выпечка', 'Закуска'];
/* Градация важности подсказок в списке «Добавить ещё»: суп → второе → салат → выпечка → завтрак */
const SUGGEST_ORDER = ['Суп', 'Основное', 'Салат', 'Выпечка', 'Завтрак', 'Закуска'];
const DISH_CATS = [
  { id: 'all', label: 'Все' },
  { id: 'Основное', label: 'Вторые блюда' },
  { id: 'Салат', label: 'Салаты' },
  { id: 'Суп', label: 'Супы' },
  { id: 'Завтрак', label: 'Завтраки' },
  { id: 'Выпечка', label: 'Выпечка' },
  { id: 'Закуска', label: 'Закуски' }
];

function catOrderIndex(cat) {
  const i = COURSE_ORDER.indexOf(cat);
  return i === -1 ? COURSE_ORDER.length : i;
}

function catLabel(cat) {
  for (let i = 0; i < DISH_CATS.length; i++) {
    if (DISH_CATS[i].id === cat) return DISH_CATS[i].label;
  }
  return cat || 'Другое';
}

function catTag(cat) {
  return cat === 'Основное' ? 'второе' : String(cat || '').toLowerCase();
}

function emptyPlan() {
  const p = [];
  for (let i = 0; i < DAYS; i++) p.push({ breakfast: [], lunch: [], dinner: [] });
  return p;
}

function planSlotArray(v) {
  if (Array.isArray(v)) {
    return v.filter(function (x, i, a) { return typeof x === 'string' && x && a.indexOf(x) === i; });
  }
  if (typeof v === 'string' && v) return [v];
  return [];
}

const DEFAULTS = {
  products: [],
  excluded: [],
  plan: [],
  planKey: '',
  planWeeks: {},
  planOpen: null,
  favorites: [],
  dislikes: [],
  checked: {},
  shopExtra: [],
  shopBought: [],
  shopRemoved: [],
  onlyQuick: false,
  tab: 'products',
  aiRecipes: [],
  myRecipes: [],
  myRecipesRemoved: []
};

function freshState() {
  const base = JSON.parse(JSON.stringify(DEFAULTS));
  base.plan = emptyPlan();
  return base;
}

function normalizePlan(p) {
  if (!Array.isArray(p) || p.length !== DAYS) return emptyPlan();
  return p.map(function (d) {
    return {
      breakfast: planSlotArray(d && d.breakfast),
      lunch: planSlotArray(d && d.lunch),
      dinner: planSlotArray(d && d.dinner)
    };
  });
}

/* ---------- история меню по неделям ---------- */

const WEEK_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function pad2(n) { return (n < 10 ? '0' : '') + n; }

/* Ключ недели — дата понедельника: '2026-12-14' */
function weekKeyOfDate(d) {
  const dt = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (dt.getDay() + 6) % 7;
  dt.setDate(dt.getDate() - diff);
  return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
}

function currentWeekKey() { return weekKeyOfDate(new Date()); }

function weekKeyToDate(key) {
  const m = String(key || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}

function weekLabel(key) {
  const mon = weekKeyToDate(key);
  if (!mon) return '';
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  const now = new Date();
  let s;
  if (mon.getMonth() === sun.getMonth()) {
    s = mon.getDate() + '–' + sun.getDate() + ' ' + WEEK_MONTHS[sun.getMonth()];
  } else {
    s = mon.getDate() + ' ' + WEEK_MONTHS[mon.getMonth()] + ' – ' + sun.getDate() + ' ' + WEEK_MONTHS[sun.getMonth()];
  }
  if (sun.getFullYear() !== now.getFullYear()) s += ' ' + sun.getFullYear();
  return s;
}

function planDishCount(plan) {
  if (!Array.isArray(plan)) return 0;
  let n = 0;
  plan.forEach(function (d) {
    if (!d) return;
    n += planSlotArray(d.breakfast).length + planSlotArray(d.lunch).length + planSlotArray(d.dinner).length;
  });
  return n;
}

/* Оставляем недели не старше полугода (6 календарных месяцев от текущей недели) */
function prunePlanWeeks(weeks, curKey) {
  const out = {};
  const cur = weekKeyToDate(curKey || currentWeekKey());
  if (!cur) return out;
  const cutoff = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate());
  cutoff.setMonth(cutoff.getMonth() - 6);
  if (!weeks || typeof weeks !== 'object') return out;
  Object.keys(weeks).forEach(function (k) {
    const d = weekKeyToDate(k);
    if (!d) return;
    if (d < cutoff) return;
    if (k >= (curKey || currentWeekKey())) return;
    const pl = normalizePlan(weeks[k]);
    if (planDishCount(pl)) out[k] = pl;
  });
  return out;
}

/* Если наступила новая неделя — сохраняем прошлую в историю и начинаем чистую */
function ensurePlanWeek(st) {
  st = st || (typeof state !== 'undefined' ? state : null);
  if (!st) return false;
  const cur = currentWeekKey();
  if (!st.planKey) st.planKey = cur;
  let changed = false;
  if (st.planKey !== cur) {
    if (st.planKey < cur && planDishCount(st.plan)) {
      st.planWeeks = Object.assign({}, st.planWeeks || {});
      st.planWeeks[st.planKey] = normalizePlan(st.plan);
    }
    st.plan = emptyPlan();
    st.planKey = cur;
    changed = true;
  }
  const pruned = prunePlanWeeks(st.planWeeks, cur);
  if (JSON.stringify(pruned) !== JSON.stringify(st.planWeeks || {})) {
    st.planWeeks = pruned;
    changed = true;
  }
  return changed;
}

function okAIRecord(r) {
  return !!(r && typeof r.id === 'string' && typeof r.title === 'string' &&
    Array.isArray(r.ing) && r.ing.length && Array.isArray(r.steps) && r.steps.length);
}

/* ---------- мои рецепты (созданные пользователем) ---------- */

function myRecipeEmoji(cat) {
  const map = {
    'Суп': '🍲', 'Основное': '🍽️', 'Салат': '🥗', 'Завтрак': '🍳',
    'Выпечка': '🥧', 'Закуска': '🥪', 'Десерт': '🍰', 'Напиток': '🥤', 'Напитки': '🥤'
  };
  return map[cat] || '📖';
}

/* Фото своего рецепта: сжатый JPEG в виде data URL — так оно сохраняется
   на устройстве и уезжает в облако/семью вместе с рецептом. */
const RECIPE_PHOTO_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const RECIPE_PHOTO_MAX_LEN = 420000;

function cleanRecipePhoto(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || s.length > RECIPE_PHOTO_MAX_LEN) return '';
  return RECIPE_PHOTO_RE.test(s) ? s : '';
}

function recipePhotoOf(r) {
  if (!r || !r.photo) return '';
  return cleanRecipePhoto(r.photo);
}

function cleanMyRecipes(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  const seen = {};
  v.forEach(function (x) {
    if (!x || typeof x.id !== 'string' || !x.id.trim()) return;
    if (typeof x.title !== 'string' || !x.title.trim()) return;
    if (typeof x.cat !== 'string' || !x.cat.trim()) return;
    if (!Array.isArray(x.ing)) return;
    const id = x.id.trim().slice(0, 70);
    if (seen[id]) return;
    const ing = [];
    x.ing.forEach(function (i) {
      if (!i || typeof i.n !== 'string' || !i.n.trim()) return;
      ing.push({
        n: i.n.trim().slice(0, 60),
        q: typeof i.q === 'string' ? i.q.trim().slice(0, 40) : ''
      });
    });
    if (!ing.length) return;
    const steps = Array.isArray(x.steps) ? x.steps.filter(function (s) {
      return typeof s === 'string' && s.trim();
    }).map(function (s) { return s.trim().slice(0, 600); }) : [];
    const cat = x.cat.trim().slice(0, 30);
    const time = Number(x.time) > 0 ? Math.min(600, Math.round(Number(x.time))) : 0;
    const created = Number(x.createdAt) || 0;
    seen[id] = 1;
    out.push({
      id: id,
      title: x.title.trim().slice(0, 80),
      emoji: (typeof x.emoji === 'string' && x.emoji.trim()) ? x.emoji.trim().slice(0, 8) : myRecipeEmoji(cat),
      photo: cleanRecipePhoto(x.photo),
      cat: cat,
      time: time,
      servings: 0,
      kcal: 0,
      meals: ['завтрак', 'обед', 'ужин'],
      ing: ing,
      steps: steps,
      mine: true,
      createdAt: created,
      updatedAt: Number(x.updatedAt) || created
    });
  });
  return out.slice(0, 200);
}

/* Надгробия удалённых рецептов: чтобы удаление доехало до других устройств/участников семьи */
function cleanRecipeTombstones(v) {
  if (!Array.isArray(v)) return [];
  const map = {};
  v.forEach(function (t) {
    if (!t || typeof t.id !== 'string' || !t.id.trim()) return;
    const id = t.id.trim().slice(0, 70);
    const at = Number(t.at) || 0;
    if (!map[id] || map[id] < at) map[id] = at;
  });
  return Object.keys(map).map(function (id) { return { id: id, at: map[id] }; })
    .sort(function (a, b) { return b.at - a.at; })
    .slice(0, 300);
}

/* Объединение рецептов (локальных и облачных): по id, свежая версия побеждает,
   удалённые (по надгробиям) не возвращаются. Так два человека могут добавлять
   рецепты одновременно, и никто ничего не затрёт. */
function mergeMyRecipes(localList, remoteList, localRemoved, remoteRemoved) {
  const removed = {};
  function addTombs(arr) {
    (arr || []).forEach(function (t) {
      if (!t || typeof t.id !== 'string') return;
      const at = Number(t.at) || 0;
      if (!removed[t.id] || removed[t.id] < at) removed[t.id] = at;
    });
  }
  addTombs(localRemoved);
  addTombs(remoteRemoved);

  const map = {};
  function addList(arr) {
    (arr || []).forEach(function (r) {
      if (!r || typeof r.id !== 'string') return;
      const prev = map[r.id];
      const u = Number(r.updatedAt) || Number(r.createdAt) || 0;
      const pu = prev ? (Number(prev.updatedAt) || Number(prev.createdAt) || 0) : -1;
      if (!prev || u > pu) map[r.id] = r;
    });
  }
  addList(localList);
  addList(remoteList);

  const list = [];
  Object.keys(map).forEach(function (id) {
    const r = map[id];
    const u = Number(r.updatedAt) || Number(r.createdAt) || 0;
    if (removed[id] != null && removed[id] >= u) return;
    list.push(r);
  });
  list.sort(function (a, b) {
    return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0) || (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
  });
  const tombs = Object.keys(removed).map(function (id) { return { id: id, at: removed[id] }; })
    .sort(function (a, b) { return b.at - a.at; })
    .slice(0, 300);
  return { list: list.slice(0, 200), removed: tombs };
}

function mergeMyRecipesInto(target, remoteList, remoteRemoved) {
  if (!target) return;
  const m = mergeMyRecipes(
    target.myRecipes || [],
    cleanMyRecipes(remoteList),
    target.myRecipesRemoved || [],
    cleanRecipeTombstones(remoteRemoved)
  );
  target.myRecipes = m.list;
  target.myRecipesRemoved = m.removed;
}

/* Мета-строка блюда: время/порции/калории показываем только если они есть */
function recipeMeta(r) {
  const parts = [];
  if (r.time) parts.push(r.time + ' мин');
  if (r.servings) parts.push(r.servings + ' ' + plural(r.servings, 'порция', 'порции', 'порций'));
  if (r.kcal) parts.push(r.kcal + ' ккал');
  if (!parts.length) parts.push(catLabel(r.cat));
  return parts.join(' · ');
}

/* Купленные продукты, которые остаются в списке покупок зачёркнутыми до ручного удаления */
function cleanShopBought(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  const seen = {};
  v.forEach(function (x) {
    if (!x || typeof x.name !== 'string' || !x.name.trim()) return;
    const name = x.name.trim().slice(0, 80);
    const c = canon(name);
    if (seen[c]) return;
    seen[c] = 1;
    out.push({
      name: name,
      cat: typeof x.cat === 'string' && x.cat ? x.cat : catOf(name),
      qty: typeof x.qty === 'string' ? x.qty : '',
      manual: !!x.manual,
      manualOnly: !!x.manualOnly,
      addedToProducts: !!x.addedToProducts
    });
  });
  return out;
}

function cleanShopRemoved(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  const seen = {};
  v.forEach(function (x) {
    if (typeof x !== 'string' || !x.trim()) return;
    const c = canon(x);
    if (seen[c]) return;
    seen[c] = 1;
    out.push(c);
  });
  return out;
}

function sanitizeState(s) {
  if (!s || typeof s !== 'object') s = {};
  const out = Object.assign(freshState(), s);
  out.plan = normalizePlan(s.plan);
  out.planKey = (typeof s.planKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.planKey)) ? s.planKey : currentWeekKey();
  out.planWeeks = prunePlanWeeks(s.planWeeks, currentWeekKey());
  out.planOpen = Array.isArray(s.planOpen)
    ? s.planOpen.filter(function (n, i, a) { return typeof n === 'number' && Math.floor(n) === n && n >= 0 && n < DAYS && a.indexOf(n) === i; }).sort(function (a, b) { return a - b; })
    : null;
  ensurePlanWeek(out);
  ['products', 'excluded', 'favorites', 'dislikes'].forEach(function (k) {
    if (!Array.isArray(out[k])) out[k] = [];
  });
  out.shopExtra = Array.isArray(out.shopExtra)
    ? out.shopExtra.filter(function (x) { return typeof x === 'string' && x.trim(); })
    : [];
  out.shopBought = cleanShopBought(out.shopBought);
  out.shopRemoved = cleanShopRemoved(out.shopRemoved);
  if (!out.checked || typeof out.checked !== 'object' || Array.isArray(out.checked)) out.checked = {};
  /* Старые отметки «куплено» переносим в продукты (в наличие) */
  const legacyBought = Object.keys(out.checked).filter(function (k) { return !!out.checked[k]; });
  if (legacyBought.length) {
    legacyBought.forEach(function (k) {
      if (!out.products.some(function (p) { return canon(p) === k; })) {
        const manualName = out.shopExtra.filter(function (x) { return canon(x) === k; })[0];
        out.products.push(manualName || k);
      }
    });
    out.shopExtra = out.shopExtra.filter(function (x) { return !out.checked[canon(x)]; });
    out.checked = {};
  }
  if (!Array.isArray(out.aiRecipes)) out.aiRecipes = [];
  out.aiRecipes = out.aiRecipes.filter(okAIRecord);
  out.myRecipes = cleanMyRecipes(out.myRecipes);
  out.myRecipesRemoved = cleanRecipeTombstones(out.myRecipesRemoved);
  out.onlyQuick = !!out.onlyQuick;
  return out;
}

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return freshState();
    return sanitizeState(JSON.parse(raw));
  } catch (e) {
    return freshState();
  }
}

/* ---------- разделы «Моё» / «Семья»: облако Supabase ---------- */
const SB_URL = 'https://zidezvcqjtjiteakrpns.supabase.co';
const SB_KEY = 'sb_publishable_pzORDXbEa5aSXaJjgIMXcg_0Vhgte16';
const SPACE_KEY = 'recipeApp.space.v1';
const FAM_KEY = 'recipeApp.family.v1';
const SB_AUTH_KEY = 'recipeApp.family.auth.v1';
/* Что общее у семьи (остальное — личное: избранное, вкладка, ключ ИИ) */
const SYNC_KEYS = ['products', 'excluded', 'plan', 'planKey', 'planWeeks', 'dislikes', 'checked', 'aiRecipes', 'myRecipes', 'myRecipesRemoved', 'shopExtra', 'shopBought', 'shopRemoved'];
/* Личный аккаунт (email + пароль) и что синхронизируется между устройствами */
const USER_AUTH_KEY = 'recipeApp.user.auth.v1';
const USER_SYNC_KEY = 'recipeApp.user.sync.v1';
const PERSONAL_SYNC_KEYS = ['products', 'excluded', 'plan', 'planKey', 'planWeeks', 'dislikes', 'checked', 'aiRecipes', 'myRecipes', 'myRecipesRemoved', 'favorites', 'shopExtra', 'shopBought', 'shopRemoved'];

const firstRun = (function () {
  try { return !localStorage.getItem(LS_KEY); } catch (e) { return false; }
})();

let myState = loadState();
let fam = loadFamily();
let spacePref = loadSpacePref();
let space = (spacePref === 'family' && fam && fam.info) ? 'family' : 'my';
let state = (space === 'family') ? fam.state : myState;
let aiConfig = loadAI();
let activeTab = state.tab || 'products';
let lastTab = null;
let openId = null;
let openTarget = null;
let picker = null;
let planViewWeek = 'current';
let historyOpen = [];
let badRenderedSig = '';
let modalSeq = 0;
let myRecipeSearch = '';
let aiAbort = null;
let pendingAIGenerate = false;
let accountMode = 'login';
let accountError = '';
let accountNotice = '';
let accountBusy = false;
let accountDraft = { email: '', pass: '', code: '' };
let accountAutoconfirm = null; /* null — ещё не знаем; true — почту подтверждать не нужно */

/* Узнаём у Supabase, требуется ли подтверждение email (Authentication → Confirm email) */
async function loadAuthSettings() {
  try {
    const res = await fetch(SB_URL + '/auth/v1/settings', { headers: { apikey: SB_KEY } });
    if (!res.ok) return;
    const d = await res.json();
    if (d && typeof d.mailer_autoconfirm === 'boolean') {
      const changed = accountAutoconfirm !== d.mailer_autoconfirm;
      accountAutoconfirm = d.mailer_autoconfirm;
      const ae = document.activeElement;
      const typing = ae && (ae.id === 'accEmail' || ae.id === 'accPass' || ae.id === 'accCode');
      if (changed && !typing && !isUserLoggedIn() && accountMode !== 'code' && !accountBusy && document.querySelector('#accountSheet')) {
        refreshOpenAccountSheet();
      }
    }
  } catch (e) {}
}

/* ---------- тема оформления: светлая (бежевая) / тёмная (коричневая) ---------- */
const THEME_KEY = 'recipeApp.theme.v1';

function loadTheme() {
  try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'; } catch (e) { return 'light'; }
}

let theme = loadTheme();

function applyTheme() {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#17100b' : '#f1e5d4');
}

function toggleTheme() {
  theme = theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
  applyTheme();
  renderSpaceBar();
}

/* синхронизация семьи */
let session = loadSession();

/* личный аккаунт: сессия и облачная синхронизация */
let userSession = loadUserSession();
let userCloud = loadUserCloud();
let userAuthPromise = null;
let userSyncBusy = false;
let userSyncTimer = null;
let userSyncInterval = null;
let userSyncError = '';

let authPromise = null;
let syncBusy = false;
let syncSoonTimer = null;
let syncInterval = null;
let syncError = '';
let familyBusy = false;
let familyError = '';
let famClaimError = '';
let sheetSig = '';
let pendingInvite = readInviteFromURL();
let famDraft = { name: '', member: '', code: pendingInvite || '', member2: '' };

function save() {
  try {
    ensurePlanWeek(state);
    if (space === 'family' && fam) {
      fam.state = state;
      markFamilyDirty();
      persistFamily();
      scheduleSync(280);
      renderSpaceBar();
    } else {
      myState = state;
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      if (isUserLoggedIn()) {
        markUserDirty();
        persistUserCloud();
        scheduleUserSync(600);
      }
    }
  } catch (e) {
    if (isQuotaErr(e)) notifyStorageFull();
  }
}

/* ---------- утилиты ---------- */

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function plural(n, one, few, many) {
  const n10 = n % 10, n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few;
  return many;
}

function mealLabel(key) {
  return key === 'breakfast' ? 'Завтрак' : (key === 'lunch' ? 'Обед' : 'Ужин');
}

function mealNameOf(key) {
  return key === 'breakfast' ? 'завтрак' : (key === 'lunch' ? 'обед' : 'ужин');
}

/* ---------- продукты ---------- */

function hasProduct(name) {
  const c = canon(name);
  return state.products.some(function (p) { return canon(p) === c; });
}

function isExcluded(name) {
  const c = canon(name);
  return state.excluded.some(function (p) { return canon(p) === c; });
}

function byId(id) {
  return RECIPES.find(function (r) { return r.id === id; }) ||
    state.myRecipes.find(function (r) { return r.id === id; }) ||
    state.aiRecipes.find(function (r) { return r.id === id; }) || null;
}

/* ---------- оценка рецепта ---------- */

function info(r) {
  const core = r.ing.filter(function (i) { return !i.opt && !isStaple(i.n); });
  const have = core.filter(function (i) { return hasProduct(i.n); });
  const missing = core.filter(function (i) { return !hasProduct(i.n); });
  return {
    core: core,
    have: have,
    missing: missing,
    cookable: missing.length === 0,
    ratio: core.length ? have.length / core.length : 1
  };
}

function kindOf(r) {
  const names = r.ing.map(function (i) { return canon(i.n); });
  if (names.some(function (n) { return MEAT_PRODUCTS.indexOf(n) !== -1; })) return 'мясо';
  if (names.some(function (n) { return FISH_PRODUCTS.indexOf(n) !== -1; })) return 'рыба';
  return 'веге';
}

/* Используется ИИ-помощником: сгенерированное блюдо должно быть с мясом */
function isMeat(r) {
  return kindOf(r) === 'мясо';
}

/* ---------- халяль и кухни мира ---------- */

/* Свинина, алкоголь, продукты из спорного мяса и фарш без уточнения вида мяса */
const NON_HALAL = ['свинина', 'бекон', 'ветчина', 'колбаса', 'сосиски', 'фарш', 'сало', 'грудинка', 'корейка', 'вино красное', 'вино белое', 'пиво', 'ром', 'водка', 'ликёр', 'коньяк', 'желатин', 'кровь'].map(canon);

function isHalal(r) {
  return !(r.ing || []).some(function (i) { return NON_HALAL.indexOf(canon(i.n)) !== -1; });
}

/* Порядок известных кухонь в подборках. Любая новая кухня (например, «осетинская кухня»)
   попадёт в сортировку сама — название чипса строится автоматически: «Осетинские». */
const CUISINE_ORDER = [
  'итальянская кухня', 'татарская кухня', 'грузинская кухня', 'французская кухня', 'баварская кухня',
  'русская кухня', 'осетинская кухня', 'венгерская кухня', 'белорусская кухня', 'еврейская кухня',
  'узбекская кухня', 'азербайджанская кухня', 'казахская кухня', 'турецкая кухня', 'кавказская кухня',
  'индийская кухня', 'марокканская кухня', 'ближневосточная кухня',
  'греческая кухня', 'тайская кухня', 'американская кухня', 'гавайская кухня'
];
const CUISINE_LABELS = {
  'ближневосточная кухня': 'Ближневосточные'
};

function cuisineChipLabel(c) {
  if (CUISINE_LABELS[c]) return CUISINE_LABELS[c];
  const base = String(c || '').replace(/\s*кухня\s*$/i, '').trim().toLowerCase();
  if (!base) return 'Другие кухни';
  let label = /ая$/.test(base) ? base.slice(0, -2) + 'ие' : base;
  if (!/ие$|ые$/.test(label)) label += ' кухня';
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function pool() {
  return RECIPES.concat(state.myRecipes || []).filter(function (r) {
    if (state.dislikes.indexOf(r.id) !== -1) return false;
    return !r.ing.some(function (i) { return isExcluded(i.n); });
  });
}

/* Категории, которые пользователь придумал сам (не из стандартного списка) */
const MY_STD_CATS = ['Основное', 'Суп', 'Салат', 'Завтрак', 'Выпечка', 'Закуска'];
function customRecipeCats() {
  const seen = {};
  const out = [];
  (state.myRecipes || []).forEach(function (r) {
    const c = r.cat;
    if (!c || MY_STD_CATS.indexOf(c) !== -1 || seen[c]) return;
    seen[c] = 1;
    out.push(c);
  });
  return out.sort(function (a, b) { return a.localeCompare(b, 'ru'); });
}

/* Уникальные ингредиенты из моих рецептов (для быстрого добавления в «Продукты») */
function myRecipeIngredients() {
  const seen = {};
  const out = [];
  (state.myRecipes || []).forEach(function (r) {
    (r.ing || []).forEach(function (i) {
      const c = canon(i.n);
      if (!c || seen[c] || isStaple(i.n)) return;
      seen[c] = 1;
      out.push(i.n);
    });
  });
  return out;
}

function readyDishCount() {
  return pool().filter(function (r) { return info(r).cookable; }).length;
}

/* ---------- план: слоты, оценка, покупки ---------- */

function slotIds(day, meal) {
  const d = state.plan[day];
  if (!d) return [];
  return planSlotArray(d[meal]);
}

function setSlotIds(day, meal, ids) {
  if (!state.plan[day]) state.plan[day] = { breakfast: [], lunch: [], dinner: [] };
  state.plan[day][meal] = planSlotArray(ids);
}

function sortIdsByCourse(ids) {
  return ids.slice().sort(function (a, b) {
    const ra = byId(a), rb = byId(b);
    return catOrderIndex(ra ? ra.cat : 'Основное') - catOrderIndex(rb ? rb.cat : 'Основное');
  });
}

function slotOf(id) {
  for (let d = 0; d < DAYS; d++) {
    for (let m = 0; m < MEAL_SLOTS.length; m++) {
      if (slotIds(d, MEAL_SLOTS[m].key).indexOf(id) !== -1) return { day: d, meal: MEAL_SLOTS[m].key };
    }
  }
  return null;
}

function filledIds() {
  const ids = [];
  state.plan.forEach(function (d, day) {
    MEAL_SLOTS.forEach(function (m) {
      slotIds(day, m.key).forEach(function (id) { ids.push(id); });
    });
  });
  return ids;
}

/* Количество приёмов пищи, в которых уже выбрано хотя бы одно блюдо */
function filledCount() {
  let n = 0;
  state.plan.forEach(function (d, day) {
    MEAL_SLOTS.forEach(function (m) { if (slotIds(day, m.key).length) n++; });
  });
  return n;
}

/* На сколько полных дней (завтрак + обед + ужин) хватит блюд из продуктов */
function potentialDays() {
  const ready = pool().filter(function (r) { return info(r).cookable; });
  const breakfasts = ready.filter(function (r) { return mealsOf(r).indexOf('завтрак') !== -1; }).length;
  const lunches = ready.filter(function (r) { return mealsOf(r).indexOf('обед') !== -1; }).length;
  const dinners = ready.filter(function (r) { return mealsOf(r).indexOf('ужин') !== -1; }).length;
  return Math.max(0, Math.min(DAYS, breakfasts, lunches, dinners, Math.floor(ready.length / 3)));
}

/* Блюда для списка выбора в конкретный приём пищи */
function pickerDishes(mealKey) {
  const mealName = mealNameOf(mealKey);
  let list = pool().filter(function (r) { return mealsOf(r).indexOf(mealName) !== -1; });
  if (state.onlyQuick) list = list.filter(function (r) { return r.time > 0 && r.time <= 30; });

  const scored = list.map(function (r) { return Object.assign({ r: r }, info(r)); });

  const ready = scored.filter(function (x) { return x.cookable; })
    .sort(function (a, b) {
      return (slotOf(a.r.id) ? 1 : 0) - (slotOf(b.r.id) ? 1 : 0) || a.r.time - b.r.time;
    });

  const limit = ready.length ? 2 : 3;
  const almost = scored
    .filter(function (x) { return !x.cookable && x.have.length > 0 && x.missing.length <= limit; })
    .sort(function (a, b) { return a.missing.length - b.missing.length || a.r.time - b.r.time; });

  return { ready: ready, almost: almost, all: scored };
}

function cleanPlanSlot(ids) {
  return (ids || []).filter(function (id) {
    const r = byId(id);
    /* пока дополнительные пачки рецептов не догрузились, незнакомый id не удаляем */
    if (!r) return packsPending();
    if (state.dislikes.indexOf(r.id) !== -1) return false;
    return !r.ing.some(function (i) { return isExcluded(i.n); });
  });
}

function cleanPlan() {
  state.plan.forEach(function (d, day) {
    MEAL_SLOTS.forEach(function (m) {
      setSlotIds(day, m.key, cleanPlanSlot(slotIds(day, m.key)));
    });
  });
  /* то же для прошлых недель: удалённые из базы рецепты не должны висеть в истории */
  Object.keys(state.planWeeks || {}).forEach(function (k) {
    const w = normalizePlan(state.planWeeks[k]);
    let n = 0;
    w.forEach(function (d) {
      MEAL_SLOTS.forEach(function (m) {
        d[m.key] = cleanPlanSlot(d[m.key]);
        n += d[m.key].length;
      });
    });
    if (n) state.planWeeks[k] = w;
    else delete state.planWeeks[k];
  });
}

function shopItemsFor(ids) {
  const map = {};
  (ids || []).forEach(function (id) {
    const r = byId(id);
    if (!r) return;
    info(r).missing.forEach(function (i) {
      const key = canon(i.n);
      if (!map[key]) map[key] = { name: i.n, cat: catOf(i.n), qtys: [] };
      if (i.q && map[key].qtys.indexOf(i.q) === -1) map[key].qtys.push(i.q);
    });
  });
  return Object.keys(map)
    .map(function (k) { return { name: map[k].name, cat: map[k].cat, qty: map[k].qtys.join(' · ') }; })
    .sort(function (a, b) { return CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat); });
}

function shopItems() {
  return shopItemsFor(filledIds());
}

/* Продукт убрали из списка покупок крестиком (даже если он ещё нужен для меню) */
function isShopRemoved(name) {
  const c = canon(name);
  return (state.shopRemoved || []).some(function (x) { return canon(x) === c; });
}

/* Полный список покупок: недостающее из меню + добавленное вручную + купленное (зачёркнутое) */
function allShopItems() {
  const planList = shopItems();
  const planKeys = {};
  planList.forEach(function (it) { planKeys[canon(it.name)] = 1; });
  /* Скрытые продуктами считаем только те, что всё ещё нужны текущему меню:
     если блюдо убрали из плана, продукт снова появится в списке при следующей готовке */
  const hidden = {};
  (state.shopRemoved || []).forEach(function (x) {
    const c = canon(x);
    if (planKeys[c]) hidden[c] = 1;
  });
  const hiddenKeys = Object.keys(hidden);
  if (!packsPending() && hiddenKeys.length !== (state.shopRemoved || []).length) state.shopRemoved = hiddenKeys;

  const map = {};
  planList.forEach(function (it) {
    const c = canon(it.name);
    if (hidden[c]) return;
    map[c] = { name: it.name, cat: it.cat, qty: it.qty, manual: false, manualOnly: false, bought: false, addedToProducts: false };
  });
  (state.shopExtra || []).forEach(function (raw) {
    const name = String(raw || '').trim();
    if (!name) return;
    const c = canon(name);
    if (map[c]) {
      map[c].manual = true;
    } else {
      map[c] = { name: name, cat: catOf(name), qty: '', manual: true, manualOnly: true, bought: false, addedToProducts: false };
    }
  });
  /* Купленное: показываем зачёркнутым, пока пользователь сам не удалит из списка */
  const reactivated = {};
  (state.shopBought || []).forEach(function (b) {
    if (!b || typeof b.name !== 'string') return;
    const name = b.name.trim();
    if (!name) return;
    const c = canon(name);
    if (hidden[c]) return;
    if (map[c]) { reactivated[c] = 1; return; } /* продукт снова нужен — строка активна */
    map[c] = {
      name: name,
      cat: b.cat || catOf(name),
      qty: b.qty || '',
      manual: !!b.manual,
      manualOnly: !!b.manualOnly,
      bought: true,
      addedToProducts: !!b.addedToProducts
    };
  });
  if (Object.keys(reactivated).length) {
    state.shopBought = (state.shopBought || []).filter(function (b) { return !reactivated[canon(b.name)]; });
  }
  return Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) {
      const ca = CAT_ORDER.indexOf(a.cat), cb = CAT_ORDER.indexOf(b.cat);
      if (ca !== cb) return ca - cb;
      return (a.manualOnly ? 1 : 0) - (b.manualOnly ? 1 : 0);
    });
}

/* Отметить купленным: продукт попадает в «Продукты» → «В наличии», а в списке покупок остаётся зачёркнутым */
function markShopBought(name, info) {
  const n = String(name || '').trim();
  if (!n) return false;
  const c = canon(n);
  if (!Array.isArray(state.shopBought)) state.shopBought = [];
  if (!Array.isArray(state.shopExtra)) state.shopExtra = [];
  if (!Array.isArray(state.shopRemoved)) state.shopRemoved = [];
  const existing = allShopItems().filter(function (x) { return canon(x.name) === c; })[0];
  const src = info || existing || {};
  const wasInProducts = state.products.some(function (p) { return canon(p) === c; });
  let changed = false;
  if (state.excluded.some(function (x) { return canon(x) === c; })) {
    state.excluded = state.excluded.filter(function (x) { return canon(x) !== c; });
    changed = true;
  }
  if (!wasInProducts) {
    state.products.push(n);
    changed = true;
  }
  const manualOnly = !!(src.manualOnly || (existing && existing.manualOnly));
  const wasManual = !!(src.manualOnly || src.manual || (existing && (existing.manualOnly || existing.manual)));
  const beforeExtra = state.shopExtra.length;
  state.shopExtra = state.shopExtra.filter(function (x) { return canon(x) !== c; });
  if (state.shopExtra.length !== beforeExtra) changed = true;
  const beforeRemoved = state.shopRemoved.length;
  state.shopRemoved = state.shopRemoved.filter(function (x) { return canon(x) !== c; });
  if (state.shopRemoved.length !== beforeRemoved) changed = true;
  const beforeBought = state.shopBought.length;
  state.shopBought = state.shopBought.filter(function (x) { return canon(x.name) !== c; });
  if (state.shopBought.length !== beforeBought) changed = true;
  if (existing || info) {
    state.shopBought.push({
      name: src.name || n,
      cat: src.cat || catOf(n),
      qty: typeof src.qty === 'string' ? src.qty : '',
      manual: wasManual,
      manualOnly: manualOnly,
      addedToProducts: !wasInProducts
    });
    changed = true;
  }
  if (state.checked && state.checked[c]) { delete state.checked[c]; changed = true; }
  return changed;
}

function addShopExtra(name) {
  const n = String(name || '').trim().slice(0, 60);
  if (!n) return;
  if (!Array.isArray(state.shopExtra)) state.shopExtra = [];
  const c = canon(n);
  if (state.shopExtra.some(function (x) { return canon(x) === c; })) {
    toast('Уже в списке покупок');
    return;
  }
  state.shopExtra.push(n);
  state.shopBought = (state.shopBought || []).filter(function (x) { return canon(x.name) !== c; });
  state.shopRemoved = (state.shopRemoved || []).filter(function (x) { return canon(x) !== c; });
  if (state.checked) delete state.checked[c];
  save();
  render();
  toast('Добавлено в список покупок');
}

/* Убрать строку из списка покупок: продукт не становится купленным и не попадает в «Продукты».
   Если он ещё нужен для меню — запоминаем, что его убрали, чтобы он не возвращался в список. */
function removeShopItem(name) {
  const n = String(name || '').trim();
  if (!n) return;
  const c = canon(n);
  state.shopExtra = (state.shopExtra || []).filter(function (x) { return canon(x) !== c; });
  state.shopBought = (state.shopBought || []).filter(function (x) { return canon(x.name) !== c; });
  if (state.checked) delete state.checked[c];
  const neededByPlan = shopItems().some(function (it) { return canon(it.name) === c; });
  if (neededByPlan) {
    if (!Array.isArray(state.shopRemoved)) state.shopRemoved = [];
    if (!state.shopRemoved.some(function (x) { return canon(x) === c; })) state.shopRemoved.push(c);
  } else {
    state.shopRemoved = (state.shopRemoved || []).filter(function (x) { return canon(x) !== c; });
  }
  save();
  render();
  toast('Удалено из списка покупок');
}

/* ---------- ИИ-помощник: «✨ Придумай ещё» ---------- */

function aiHttpError(status) {
  if (status === 400) return 'Сервис ИИ отклонил запрос. Проверьте название модели в настройках ИИ.';
  if (status === 401 || status === 403) return 'Неверный API-ключ. Проверьте ключ в настройках ИИ.';
  if (status === 404) return 'Модель не найдена. Измените название модели в настройках ИИ.';
  if (status === 429) return 'Лимит запросов исчерпан. Попробуйте позже или смените модель.';
  if (status >= 500) return 'Сервис ИИ временно недоступен. Попробуйте ещё раз.';
  return 'Ошибка ИИ (код ' + status + '). Попробуйте ещё раз.';
}

function buildAIPrompt(mealKey, lastProblem) {
  const mealName = mealNameOf(mealKey);
  const avoid = [];
  filledIds().forEach(function (id) { const r = byId(id); if (r) avoid.push(r.title); });
  state.aiRecipes.forEach(function (r) { avoid.push(r.title); });
  (state.myRecipes || []).forEach(function (r) { avoid.push(r.title); });
  state.dislikes.forEach(function (id) { const r = byId(id); if (r) avoid.push(r.title); });
  const payload = {
    task: 'Придумай одно новое домашнее блюдо с мясом на ' + mealName + ' и верни его строго в формате JSON из системной инструкции.',
    meal: mealName,
    user_products: state.products.slice(),
    excluded_products: state.excluded.slice(),
    max_minutes: state.onlyQuick ? 30 : null,
    must_have_meat: true,
    allowed_meat: AI_MEAT,
    avoid_dish_titles: avoid.filter(function (t, i, a) { return a.indexOf(t) === i; })
  };
  if (lastProblem) {
    payload.retry_reason = 'Предыдущий ответ не подошёл: ' + lastProblem + '. Придумай другое блюдо и исправь это.';
  }
  return JSON.stringify(payload);
}

async function callAI(system, user) {
  if (!aiReady()) {
    const e = new Error('no-key');
    e.userMessage = 'Сначала укажите API-ключ в настройках ИИ.';
    throw e;
  }
  const c = aiConfig;
  const ctrl = new AbortController();
  aiAbort = ctrl;
  let timedOut = false;
  const timer = setTimeout(function () {
    timedOut = true;
    try { ctrl.abort(); } catch (e) {}
  }, 45000);

  try {
    let url, opts, text;
    if (c.provider === 'gemini') {
      url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(c.model) + ':generateContent';
      opts = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.key },
        signal: ctrl.signal,
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.95, responseMimeType: 'application/json' }
        })
      };
    } else {
      let base;
      if (c.provider === 'groq') base = 'https://api.groq.com/openai/v1';
      else if (c.provider === 'openrouter') base = 'https://openrouter.ai/api/v1';
      else base = String(c.base || '').replace(/\/+$/, '');
      url = /\/chat\/completions$/i.test(base) ? base : base + '/chat/completions';
      opts = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.key },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: c.model,
          temperature: 0.95,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
        })
      };
    }

    const res = await fetch(url, opts);
    if (!res.ok) {
      let info = null;
      try { info = await res.json(); } catch (e) {}
      const msg = info && info.error && info.error.message ? String(info.error.message) : '';
      const err = new Error('http ' + res.status);
      if (/location is not supported/i.test(msg)) {
        err.userMessage = 'Google не принимает запросы из вашего региона. Включите VPN на этом устройстве и попробуйте ещё раз.';
      } else if (/api key not valid|api_key_invalid|invalid api key/i.test(msg) || res.status === 401 || res.status === 403) {
        err.userMessage = 'Неверный API-ключ. Проверьте ключ в настройках ИИ.';
      } else if (res.status === 429) {
        err.userMessage = 'Лимит запросов исчерпан. Попробуйте позже или смените модель/сервис.';
      } else if (res.status === 404 || /model.*not found|not supported for generatecontent/i.test(msg)) {
        err.userMessage = 'Модель не найдена или недоступна для этого ключа. Проверьте название модели в настройках ИИ.';
      } else if (res.status >= 500) {
        err.userMessage = aiHttpError(res.status);
      } else if (msg) {
        err.userMessage = 'ИИ отклонил запрос: ' + msg.slice(0, 160);
      } else {
        err.userMessage = aiHttpError(res.status);
      }
      throw err;
    }
    const data = await res.json();
    if (c.provider === 'gemini') {
      const parts = data && data.candidates && data.candidates[0] &&
        data.candidates[0].content && data.candidates[0].content.parts;
      text = Array.isArray(parts)
        ? parts.map(function (p) { return (p && p.text) || ''; }).join('')
        : '';
    } else {
      const msg = data && data.choices && data.choices[0] && data.choices[0].message;
      const content = msg && msg.content;
      text = Array.isArray(content)
        ? content.map(function (p) { return typeof p === 'string' ? p : (p && p.text) || ''; }).join('')
        : String(content || '');
    }
    return text;
  } catch (e) {
    if (e && e.name === 'AbortError') {
      const err = new Error(timedOut ? 'timeout' : 'aborted');
      if (timedOut) err.userMessage = 'ИИ думает слишком долго. Попробуйте ещё раз.';
      throw err;
    }
    if (e && !e.userMessage) {
      e.userMessage = 'Не удалось связаться с ИИ. Проверьте интернет и настройки ИИ.';
    }
    throw e;
  } finally {
    clearTimeout(timer);
    if (aiAbort === ctrl) aiAbort = null;
  }
}

function parseAIDish(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  let obj = null;
  try { obj = JSON.parse(s); } catch (e) {}
  if (!obj) {
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a !== -1 && b > a) {
      try { obj = JSON.parse(s.slice(a, b + 1)); } catch (e2) {}
    }
  }
  if (!obj) return null;
  return normalizeAIDish(obj);
}

function normalizeAIDish(obj) {
  if (!obj || typeof obj !== 'object') return null;

  const title = String(obj.title || obj.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!title) return null;

  const rawIng = Array.isArray(obj.ingredients) ? obj.ingredients
    : (Array.isArray(obj.ing) ? obj.ing : []);
  const ing = [];
  rawIng.slice(0, 15).forEach(function (i) {
    if (!i) return;
    let n, q;
    if (typeof i === 'string') { n = i; q = ''; }
    else { n = i.name || i.n || i.product || ''; q = i.amount || i.q || i.quantity || ''; }
    n = String(n).trim().slice(0, 50);
    if (!n) return;
    if (ing.some(function (x) { return canon(x.n) === canon(n); })) return;
    ing.push({ n: n, q: String(q || '').trim().slice(0, 30) });
  });
  if (!ing.length) return null;

  const rawSteps = Array.isArray(obj.steps) ? obj.steps
    : (Array.isArray(obj.instructions) ? obj.instructions : []);
  const steps = rawSteps.map(function (s) {
    if (typeof s === 'string') return s.trim().slice(0, 220);
    if (s && typeof s === 'object') return String(s.text || s.description || '').trim().slice(0, 220);
    return '';
  }).filter(Boolean).slice(0, 10);
  if (steps.length < 2) return null;

  let emoji = typeof obj.emoji === 'string' ? (Array.from(obj.emoji.trim())[0] || '🍽') : '🍽';
  if (/[a-z0-9]/i.test(emoji)) emoji = '🍽';

  const catRaw = String(obj.category || obj.cat || 'Основное').trim().toLowerCase();
  let cat = 'Основное';
  if (catRaw.indexOf('суп') !== -1) cat = 'Суп';
  else if (catRaw.indexOf('салат') !== -1) cat = 'Салат';
  else if (catRaw.indexOf('завтрак') !== -1) cat = 'Завтрак';
  else if (catRaw.indexOf('закус') !== -1) cat = 'Закуска';

  const num = function (v, def, min, max) {
    const n = Math.round(Number(v));
    return isFinite(n) && n >= min && n <= max ? n : def;
  };

  return {
    id: 'ai-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36),
    title: title,
    emoji: emoji,
    cat: cat,
    time: num(obj.time_minutes !== undefined ? obj.time_minutes
      : (obj.time !== undefined ? obj.time : obj.minutes), 35, 5, 240),
    servings: num(obj.servings || obj.portions, 2, 1, 8),
    kcal: num(obj.kcal || obj.calories, 450, 50, 2000),
    ing: ing,
    steps: steps,
    ai: true
  };
}

/* Проверяем ответ ИИ на наши правила; возвращаем текст проблемы или '' */
function checkAIDish(r) {
  if (!r) return 'ответ не в формате JSON';
  if (kindOf(r) !== 'мясо') return 'в блюде нет мяса';
  if (r.ing.some(function (i) { return isExcluded(i.n); })) return 'использован исключённый продукт';
  if (state.onlyQuick && r.time > 30) return 'блюдо готовится дольше 30 минут';
  const t = norm(r.title);
  const ids = filledIds().concat(state.aiRecipes.map(function (x) { return x.id; }), state.myRecipes.map(function (x) { return x.id; }));
  const clash = ids.some(function (id) {
    const x = byId(id);
    return x && norm(x.title) === t;
  });
  if (clash) return 'такое блюдо уже есть';
  return '';
}

async function runAI() {
  if (!picker || picker.aiLoading) return;
  if (!aiReady()) { openAISettings(true); return; }
  const p = picker;
  p.aiLoading = true;
  p.aiError = '';
  renderPicker();

  let problem = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await callAI(AI_SYSTEM, buildAIPrompt(p.meal, problem));
      if (picker !== p) return;
      const dish = parseAIDish(text);
      problem = checkAIDish(dish);
      if (problem) continue;

      state.aiRecipes.unshift(dish);
      if (state.aiRecipes.length > 30) state.aiRecipes.length = 30;
      save();
      if (!p.ai) p.ai = [];
      p.ai.unshift(dish.id);
      p.aiLoading = false;
      p.aiError = '';
      renderPicker();
      const body = document.querySelector('#picker .picker-body');
      if (body) body.scrollTop = body.scrollHeight;
      toast('ИИ придумал блюдо');
      return;
    } catch (e) {
      if (picker !== p) return;
      p.aiLoading = false;
      p.aiError = (e && e.userMessage) || 'Не получилось придумать блюдо. Попробуйте ещё раз.';
      renderPicker();
      return;
    }
  }

  p.aiLoading = false;
  p.aiError = 'Не получилось: ' + (problem || 'ИИ не предложил подходящее блюдо') + '. Попробуйте ещё раз.';
  renderPicker();
}

function prunePickerAI() {
  if (!picker || !picker.ai) return;
  picker.ai = picker.ai.filter(function (id) {
    const r = byId(id);
    if (!r) return false;
    if (state.dislikes.indexOf(id) !== -1) return false;
    if (r.ing.some(function (i) { return isExcluded(i.n); })) return false;
    if (state.onlyQuick && r.time > 30) return false;
    return true;
  });
}

function aiBoxHtml() {
  if (!picker) return '';
  const p = picker;
  const loading = !!p.aiLoading;
  const err = p.aiError;
  const ready = aiReady();
  const mealWord = mealNameOf(p.meal);

  let html = '<div class="ai-box">' +
    '<div class="ai-box-head"><span class="ai-spark">✨</span><div><b>Не хватает вариантов?</b>' +
    '<small>ИИ придумает новое домашнее блюдо с мясом' + (state.onlyQuick ? ' до 30 минут' : '') + ' на ' + mealWord + '.</small></div></div>';

  if (p.ai && p.ai.length) {
    html += '<div class="section-head ai-list-head"><span>Придумано ИИ</span><span class="count">' + p.ai.length + '</span></div>';
    p.ai.forEach(function (id) {
      const r = byId(id);
      if (!r) return;
      const inf = info(r);
      html += pickCard(r, {
        badge: 'ИИ · ' + (inf.missing.length ? 'докупить ' + inf.missing.length : 'всё есть'),
        warn: inf.missing.length > 0,
        sub: inf.missing.length
          ? 'не хватает: ' + inf.missing.map(function (m) { return m.n; }).join(', ')
          : 'из ваших продуктов'
      });
    });
  }

  if (err) html += '<div class="ai-error">' + esc(err) + '</div>';

  html += '<button class="btn btn-primary btn-block" data-action="aiGenerate"' + (loading ? ' disabled' : '') + '>' +
    (loading ? '<span class="spinner"></span>Придумываю блюдо…' : '✨ Придумай ещё') + '</button>' +
    '<button class="ai-settings-link" data-action="aiSettings">' +
    (ready
      ? 'Настройки ИИ · ' + esc(aiProviderShort()) + ' · ключ сохранён'
      : 'Настроить ИИ · нужен бесплатный API-ключ') +
    '</button></div>';

  return html;
}

/* Поле модели: у встроенных сервисов — только выпадающий список проверенных моделей;
   ручной ввод остаётся лишь для «своего API», где название модели заранее неизвестно. */
function aiModelFieldHtml(prov, current) {
  const def = AI_PROVIDERS[prov] || AI_PROVIDERS.gemini;
  if (!def.models || !def.models.length) {
    return '<label class="field-label" for="aiModel">Модель</label>' +
      '<input id="aiModel" class="field" type="text" autocomplete="off" spellcheck="false" placeholder="Название модели из документации сервиса" value="' + esc(current || '') + '" />';
  }
  const ids = def.models.map(function (m) { return m.id; });
  const model = ids.indexOf(current) !== -1 ? current : def.model;
  const opts = def.models.map(function (m) {
    return '<option value="' + esc(m.id) + '"' + (m.id === model ? ' selected' : '') + '>' + esc(m.label) + '</option>';
  }).join('');
  return '<label class="field-label" for="aiModel">Модель</label>' +
    '<select id="aiModel" class="field">' + opts + '</select>';
}

function openAISettings(autoStart) {
  pendingAIGenerate = !!autoStart;
  const prov = AI_PROVIDERS[aiConfig.provider] ? aiConfig.provider : 'gemini';
  const def = AI_PROVIDERS[prov];
  const model = aiConfig.model || def.model || '';
  const opts = AI_PROVIDER_ORDER.map(function (k) {
    return '<option value="' + k + '"' + (k === prov ? ' selected' : '') + '>' + esc(AI_PROVIDERS[k].label) + '</option>';
  }).join('');

  const html = '<div class="backdrop" data-action="closeAI"></div><div class="sheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">✨</div>' +
    '<div class="sheet-title"><h2>Настройки ИИ</h2>' +
    '<div class="dish-meta">ключ хранится только на этом устройстве</div></div>' +
    '<button class="x" data-action="closeAI" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body">' +
    '<p class="ai-lead">Кнопка «✨ Придумай ещё» попросит ИИ придумать новое мясное блюдо под ваш приём пищи. Ключ хранится в этом браузере и отправляется только выбранному сервису.</p>' +
    '<label class="field-label" for="aiProvider">Сервис</label>' +
    '<select id="aiProvider" class="field">' + opts + '</select>' +
    '<label class="field-label" for="aiKey">API-ключ</label>' +
    '<input id="aiKey" class="field" type="password" autocomplete="off" spellcheck="false" placeholder="Вставьте ключ" value="' + esc(aiConfig.key || '') + '" />' +
    '<div id="aiModelField">' + aiModelFieldHtml(prov, model) + '</div>' +
    '<div id="aiCustomWrap"' + (prov === 'custom' ? '' : ' hidden') + '>' +
    '<label class="field-label" for="aiBase">Адрес API (chat/completions)</label>' +
    '<input id="aiBase" class="field" type="url" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1/chat/completions" value="' + esc(aiConfig.base || '') + '" />' +
    '</div>' +
    '<p class="ai-hint" id="aiHint">' + def.hint + '</p>' +
    '</div>' +
    '<div class="sheet-foot">' +
    (aiConfig.key ? '<button class="btn" data-action="aiClear">Удалить ключ</button>' : '') +
    '<button class="btn btn-primary grow" data-action="aiSave">Сохранить</button>' +
    '</div></div>';

  showModal(html);
}

function saveAISettings() {
  const prov = $('#aiProvider') ? $('#aiProvider').value : 'gemini';
  const def = AI_PROVIDERS[prov] || AI_PROVIDERS.gemini;
  const key = ($('#aiKey') ? $('#aiKey').value : '').trim();
  let model = (($('#aiModel') ? $('#aiModel').value : '') || '').trim();
  const base = (($('#aiBase') ? $('#aiBase').value : '') || '').trim().replace(/\/+$/, '');
  if (def.models && def.models.length) {
    const known = def.models.some(function (m) { return m.id === model; });
    model = known ? model : (def.model || '');
  } else {
    model = model || def.model || '';
  }

  if (!key) { toast('Вставьте API-ключ'); return; }
  if (!model) { toast('Укажите название модели'); return; }
  if (prov === 'custom' && !/^https?:\/\//i.test(base)) { toast('Укажите адрес API (https://…)'); return; }

  aiConfig = { provider: prov, key: key, model: model, base: prov === 'custom' ? base : '' };
  saveAI();
  const run = pendingAIGenerate;
  pendingAIGenerate = false;
  closeModal();
  if (picker) renderPicker();
  toast('Настройки ИИ сохранены');
  if (run) runAI();
}

function clearAIKey() {
  aiConfig = { provider: aiConfig.provider, key: '', model: aiConfig.model, base: aiConfig.base || '' };
  saveAI();
  pendingAIGenerate = false;
  closeModal();
  if (picker) renderPicker();
  toast('Ключ удалён с устройства');
}

/* ---------- СЕМЬЯ: общий раздел и синхронизация через Supabase ---------- */

function loadSpacePref() {
  try { return localStorage.getItem(SPACE_KEY) === 'family' ? 'family' : 'my'; } catch (e) { return 'my'; }
}

function saveSpacePref() {
  try { localStorage.setItem(SPACE_KEY, space === 'family' ? 'family' : 'my'); } catch (e) {}
}

/* ---------- компактные подписи для синхронизации ----------
   Слепки нужны только чтобы понять «изменилось ли». Раньше туда клали полный
   JSON раздела, и фото рецептов (сотни КБ каждое) дублировались в localStorage.
   Теперь храним короткий хеш: длина + две контрольные суммы. */
function stateSig(v) {
  let s;
  try { s = JSON.stringify(v); } catch (e) { return ''; }
  if (typeof s !== 'string') return '';
  let h1 = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 16777619);
    h2 = (Math.imul(h2, 33) + c) | 0;
  }
  return '~' + s.length.toString(36) + ':' + (h1 >>> 0).toString(36) + ':' + (h2 >>> 0).toString(36);
}

/* Подпись из старого слепка (полный JSON) без потери смысла */
function snapSigOf(stored) {
  if (typeof stored !== 'string' || !stored) return '';
  if (stored.charAt(0) === '~') return stored;
  try { return stateSig(JSON.parse(stored)); } catch (e) { return ''; }
}

function normalSnapMap(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  Object.keys(v).forEach(function (k) { out[k] = snapSigOf(v[k]); });
  return out;
}

function isQuotaErr(e) {
  if (!e) return false;
  const name = String(e.name || '');
  const msg = String(e.message || '');
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 || e.code === 1014 || /quota/i.test(name + ' ' + msg);
}

let storageFullToastAt = 0;

function notifyStorageFull() {
  const now = Date.now();
  if (now - storageFullToastAt < 4000) return;
  storageFullToastAt = now;
  if (typeof toast === 'function') toast('Память устройства заполнена: не удалось сохранить. Уберите фото у части рецептов.');
}

function loadFamily() {
  try {
    const raw = localStorage.getItem(FAM_KEY);
    if (!raw) return null;
    const f = JSON.parse(raw);
    if (!f || !f.info || !f.info.id || !f.info.code) return null;
    f.info.name = String(f.info.name || 'Семья');
    f.info.code = String(f.info.code);
    f.state = sanitizeState(f.state);
    f.base = (f.base && typeof f.base === 'object') ? f.base : {};
    f.snap = normalSnapMap(f.snap);
    f.dirty = Array.isArray(f.dirty)
      ? f.dirty.filter(function (k) { return SYNC_KEYS.indexOf(k) !== -1; })
      : [];
    f.members = Array.isArray(f.members) ? f.members : [];
    f.account = !!f.account; /* true — семья привязана к личному аккаунту, false — к анонимной сессии устройства */
    f.me = typeof f.me === 'string' ? f.me : '';
    f.owner = typeof f.owner === 'string' ? f.owner : '';
    return f;
  } catch (e) {
    return null;
  }
}

function persistFamily() {
  try {
    if (!fam || !fam.info) return true;
    if (space === 'family') fam.state = state;
    localStorage.setItem(FAM_KEY, JSON.stringify(fam));
    return true;
  } catch (e) {
    if (isQuotaErr(e)) notifyStorageFull();
    return false;
  }
}

/* id пользователя, под которым сейчас идёт работа с семьёй: аккаунт или анонимная сессия */
function famActorId() {
  if (isUserLoggedIn() && (!fam || fam.account)) return userSession.user_id || '';
  return (session && session.user_id) || '';
}

function markFamilyDirty() {
  if (!fam) return;
  if (!Array.isArray(fam.dirty)) fam.dirty = [];
  SYNC_KEYS.forEach(function (k) {
    const sig = stateSig(state[k]);
    const i = fam.dirty.indexOf(k);
    const changed = fam.snap[k] !== sig;
    if (changed && i === -1) fam.dirty.push(k);
    else if (!changed && i !== -1) fam.dirty.splice(i, 1);
  });
}

function loadSession() {
  try { return JSON.parse(localStorage.getItem(SB_AUTH_KEY) || 'null'); } catch (e) { return null; }
}

function saveSession(s) {
  try {
    if (s) localStorage.setItem(SB_AUTH_KEY, JSON.stringify(s));
    else localStorage.removeItem(SB_AUTH_KEY);
  } catch (e) {}
}

/* Анонимный вход в Supabase (без почты и пароля) + обновление токена */
async function sbAuth(force) {
  const stored = loadSession();
  if (stored && stored.access_token && (!session || stored.access_token !== session.access_token)) {
    session = stored;
  }
  if (!force && session && session.access_token && session.expires_at - 60000 > Date.now()) return session;
  if (authPromise) return authPromise;

  authPromise = (async function () {
    const mkErr = function (code, msg) {
      const e = new Error(code);
      e.userMessage = msg;
      e.cloud = true;
      return e;
    };
    const hadSession = !!(session && session.access_token);

    if (session && session.refresh_token) {
      let netFail = false;
      let res = null;
      try {
        res = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: session.refresh_token })
        });
      } catch (e) { netFail = true; }
      if (netFail) {
        /* нет сети — не создаём нового анонимного пользователя, иначе потеряется членство в семье */
        throw mkErr('network', 'Нет связи с облаком. Проверьте интернет и попробуйте ещё раз.');
      }
      if (res && res.ok) {
        const d = await res.json();
        if (d && d.access_token) {
          session = {
            access_token: d.access_token,
            refresh_token: d.refresh_token || session.refresh_token,
            expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
            user_id: (d.user && d.user.id) || session.user_id || ''
          };
          saveSession(session);
          return session;
        }
      }
      /* возможно, токен уже обновила другая вкладка — возьмём свежую сессию из хранилища */
      const st2 = loadSession();
      if (st2 && st2.access_token && st2.expires_at - 60000 > Date.now()) {
        session = st2;
        return session;
      }
    }
    if (hadSession && !(session && session.refresh_token)) {
      throw mkErr('session', 'Сессия семьи устарела. Перезайдите в приложение.');
    }

    let res;
    try {
      res = await fetch(SB_URL + '/auth/v1/signup', {
        method: 'POST',
        headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: {}, gotrue_meta_security: {} })
      });
    } catch (e) {
      throw mkErr('network', 'Нет связи с облаком. Проверьте интернет и попробуйте ещё раз.');
    }
    let d = null;
    try { d = await res.json(); } catch (e) {}
    if (!res.ok) {
      const code = String((d && (d.error_code || d.code || d.msg || d.error || d.message)) || '');
      if (/anonymous.*disabled|provider.*disabled|signup.*disabled/i.test(code) || res.status === 422) {
        throw mkErr('anon_off', 'В Supabase выключен анонимный вход. Включите его: Authentication → Sign In / Providers → Anonymous Sign-Ins → Enable → Save.');
      }
      throw mkErr('auth', 'Облако отклонило вход (код ' + res.status + '). Попробуйте ещё раз.');
    }
    if (!d || !d.access_token) throw mkErr('auth', 'Облако не вернуло доступ. Попробуйте ещё раз.');
    session = {
      access_token: d.access_token,
      refresh_token: d.refresh_token || '',
      expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
      user_id: (d.user && d.user.id) || ''
    };
    saveSession(session);
    return session;
  })();

  try { return await authPromise; } finally { authPromise = null; }
}

async function sbRequest(path, opts, isRetry) {
  const s = await sbAuth(!!isRetry);
  let res;
  try {
    res = await fetch(SB_URL + path, Object.assign({}, opts || {}, {
      headers: Object.assign(
        { apikey: SB_KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
        (opts && opts.headers) || {}
      )
    }));
  } catch (e) {
    const err = new Error('network');
    err.userMessage = 'Нет связи с облаком. Проверьте интернет — изменения сохранены на устройстве.';
    err.cloud = true;
    throw err;
  }
  if (res.status === 401 && !isRetry) {
    await sbAuth(true);
    return sbRequest(path, opts, true);
  }
  return res;
}

/* Запросы семейного раздела: под личным аккаунтом (если семья привязана к нему),
   иначе под анонимной сессией устройства */
async function famAuth(force) {
  if (isUserLoggedIn() && (!fam || fam.account)) return userAuth(force);
  return sbAuth(force);
}

async function famRequest(path, opts, isRetry) {
  const s = await famAuth(!!isRetry);
  let res;
  try {
    res = await fetch(SB_URL + path, Object.assign({}, opts || {}, {
      headers: Object.assign(
        { apikey: SB_KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
        (opts && opts.headers) || {}
      )
    }));
  } catch (e) {
    const err = new Error('network');
    err.userMessage = 'Нет связи с облаком. Проверьте интернет — изменения сохранены на устройстве.';
    err.cloud = true;
    throw err;
  }
  if (res.status === 401 && !isRetry) {
    await famAuth(true);
    return famRequest(path, opts, true);
  }
  return res;
}

async function sbErrFrom(res, fallback) {
  let d = null;
  try { d = await res.json(); } catch (e) {}
  const raw = String((d && (d.message || d.error_description || d.hint || d.msg || d.error)) || '');
  const e = new Error(raw || ('http_' + res.status));
  if (/code_not_found/.test(raw)) e.userMessage = 'Код не найден. Проверьте код приглашения.';
  else if (/not_authenticated/.test(raw)) e.userMessage = 'Сессия устарела. Попробуйте ещё раз.';
  else if (/does not exist|Could not find the (table|function)|schema cache/i.test(raw)) {
    e.userMessage = 'В базе ещё не созданы таблицы семьи. Нужно один раз выполнить SQL-скрипт из инструкции.';
  } else if (res.status === 401 || res.status === 403 || /row-level security|permission denied/i.test(raw)) {
    e.userMessage = 'Нет доступа к семейным данным. Проверьте правила доступа (SQL-скрипт).';
  } else {
    e.userMessage = fallback || ('Облако ответило ошибкой (' + res.status + '). Попробуйте ещё раз.');
  }
  e.cloud = true;
  return e;
}

function applyRemoteKey(k, v, st) {
  st = st || state;
  if (k === 'plan') st.plan = normalizePlan(v);
  else if (k === 'planKey') { if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) st.planKey = v; }
  else if (k === 'planWeeks') {
    st.planWeeks = prunePlanWeeks(Object.assign({}, st.planWeeks || {}, prunePlanWeeks(v, currentWeekKey())), currentWeekKey());
  }
  else if (k === 'aiRecipes') st.aiRecipes = Array.isArray(v) ? v.filter(okAIRecord) : [];
  else if (k === 'myRecipes') mergeMyRecipesInto(st, v, []);
  else if (k === 'myRecipesRemoved') mergeMyRecipesInto(st, [], v);
  else if (k === 'products' || k === 'excluded' || k === 'dislikes' || k === 'shopExtra') st[k] = Array.isArray(v) ? v.slice() : [];
  else if (k === 'shopBought') st.shopBought = cleanShopBought(v);
  else if (k === 'shopRemoved') st.shopRemoved = cleanShopRemoved(v);
  else if (k === 'checked') st.checked = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
}

function scheduleSync(delay) {
  if (space !== 'family' || !fam || !fam.info) return;
  if (syncSoonTimer) clearTimeout(syncSoonTimer);
  syncSoonTimer = setTimeout(function () {
    syncSoonTimer = null;
    syncFamily();
  }, delay === undefined ? 300 : delay);
}

function startFamilySync() {
  if (syncInterval) clearInterval(syncInterval);
  syncInterval = setInterval(function () {
    if (space === 'family' && fam && fam.info && !document.hidden && !syncBusy) syncFamily();
  }, 3000);
}

async function syncFamily(opt) {
  opt = opt || {};
  if (space !== 'family' || !fam || !fam.info || syncBusy) return;
  const myFam = fam;
  const fid = fam.info.id;
  syncBusy = true;
  if (opt.manual) syncError = '';
  renderSpaceBar();
  let changed = false;

  try {
    /* 1. Отправляем свои изменения (только изменившиеся разделы) */
    if (myFam.dirty.length) {
      const keys = myFam.dirty.slice();
      /* Мои рецепты: перед отправкой подтягиваем облачные и объединяем по id,
         чтобы одновременное добавление рецептов разными участниками ничего не затирало */
      if (keys.indexOf('myRecipes') !== -1 || keys.indexOf('myRecipesRemoved') !== -1) {
        try {
          const rL = await famRequest('/rest/v1/family_state?family_id=eq.' + encodeURIComponent(fid) + '&key=eq.myRecipes&select=key,value,updated_at');
          const rT = await famRequest('/rest/v1/family_state?family_id=eq.' + encodeURIComponent(fid) + '&key=eq.myRecipesRemoved&select=key,value,updated_at');
          const lRows = rL.ok ? await rL.json() : [];
          const tRows = rT.ok ? await rT.json() : [];
          const remoteList = (Array.isArray(lRows) && lRows[0]) ? lRows[0].value : [];
          const remoteRem = (Array.isArray(tRows) && tRows[0]) ? tRows[0].value : [];
          mergeMyRecipesInto(state, remoteList, remoteRem);
        } catch (e) { /* если не вышло — отправим как есть */ }
        if (keys.indexOf('myRecipes') === -1) keys.push('myRecipes');
        if (keys.indexOf('myRecipesRemoved') === -1) keys.push('myRecipesRemoved');
      }
      const nowIso = new Date().toISOString();
      const sigs = {};
      const rows = keys.map(function (k) {
        sigs[k] = JSON.stringify(state[k]);
        return {
          family_id: fid, key: k, value: state[k], updated_at: nowIso,
          updated_by: famActorId() || null
        };
      });
      const res = await famRequest('/rest/v1/family_state?on_conflict=family_id,key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(rows)
      });
      if (!res.ok) throw await sbErrFrom(res, 'Не удалось сохранить изменения в облако.');
      const saved = await res.json();
      if (space !== 'family' || fam !== myFam) return;
      const serverTs = {};
      (Array.isArray(saved) ? saved : []).forEach(function (row) { serverTs[row.key] = row.updated_at; });
      keys.forEach(function (k) {
        if (serverTs[k]) myFam.base[k] = serverTs[k];
        if (JSON.stringify(state[k]) === sigs[k]) {
          myFam.snap[k] = stateSig(state[k]);
          const i = myFam.dirty.indexOf(k);
          if (i !== -1) myFam.dirty.splice(i, 1);
        }
      });
      persistFamily();
    }
    if (space !== 'family' || fam !== myFam) return;

    /* 2. Забираем изменения других участников */
    const res2 = await famRequest('/rest/v1/family_state?family_id=eq.' + encodeURIComponent(fid) + '&select=key,value,updated_at');
    if (!res2.ok) throw await sbErrFrom(res2, 'Не удалось получить семейные данные.');
    const rows2 = await res2.json();
    if (space !== 'family' || fam !== myFam) return;
    const remoteMap = {};
    (Array.isArray(rows2) ? rows2 : []).forEach(function (row) { remoteMap[row.key] = row.value; });
    (Array.isArray(rows2) ? rows2 : []).forEach(function (row) {
      if (SYNC_KEYS.indexOf(row.key) === -1) return;
      if (myFam.dirty.indexOf(row.key) !== -1) return;
      if (myFam.base[row.key] === row.updated_at) return;
      applyRemoteKey(row.key, row.value);
      myFam.base[row.key] = row.updated_at;
      myFam.snap[row.key] = stateSig(state[row.key]);
      changed = true;
    });
    /* Мои рецепты объединяются: если локально есть то, чего нет в облаке
       (например, рецепт добавили одновременно с другим участником) — отправим объединённый набор */
    const mListSig = JSON.stringify(state.myRecipes || []);
    const rListSig = JSON.stringify(cleanMyRecipes(remoteMap.myRecipes || []));
    if (mListSig !== rListSig && myFam.dirty.indexOf('myRecipes') === -1) myFam.dirty.push('myRecipes');
    const mRemSig = JSON.stringify(state.myRecipesRemoved || []);
    const rRemSig = JSON.stringify(cleanRecipeTombstones(remoteMap.myRecipesRemoved || []));
    if (mRemSig !== rRemSig && myFam.dirty.indexOf('myRecipesRemoved') === -1) myFam.dirty.push('myRecipesRemoved');
    persistFamily();

    /* 3. Список участников */
    const res3 = await famRequest('/rest/v1/family_members?family_id=eq.' + encodeURIComponent(fid) + '&select=user_id,name,joined_at&order=joined_at.asc');
    if (res3.ok) {
      const list = await res3.json();
      if (space === 'family' && fam === myFam && Array.isArray(list)) {
        const meId = famActorId();
        const stillMember = list.some(function (m) { return m && m.user_id === meId; });
        if (!stillMember) {
          /* нас больше нет в семье — владелец удалил (или членство потеряно) */
          droppedFromFamily();
          return;
        }
        const before = JSON.stringify(myFam.members || []);
        if (before !== JSON.stringify(list)) {
          myFam.members = list;
          const mineRow = list.filter(function (m) { return m && m.user_id === meId; })[0];
          if (mineRow && mineRow.name) myFam.me = mineRow.name;
          persistFamily();
          refreshOpenFamilySheet();
        }
      }
    }

    /* 4. Владелец семьи (кто может удалять участников) */
    const resOwner = await famRequest('/rest/v1/families?id=eq.' + encodeURIComponent(fid) + '&select=created_by');
    if (resOwner.ok) {
      const ownerRows = await resOwner.json();
      const ownerId = (Array.isArray(ownerRows) && ownerRows[0] && ownerRows[0].created_by) || '';
      if (space === 'family' && fam === myFam && ownerId && myFam.owner !== ownerId) {
        myFam.owner = ownerId;
        persistFamily();
        refreshOpenFamilySheet();
      }
    }
    syncError = '';
  } catch (e) {
    if (space === 'family' && fam === myFam) {
      syncError = (e && e.userMessage) || 'Нет связи с облаком. Изменения отправятся позже.';
    }
  } finally {
    syncBusy = false;
    if (space === 'family' && fam === myFam) {
      renderSpaceBar();
      refreshOpenFamilySheet();
      if (changed) {
        if (picker) prunePickerAI();
        render();
        if (picker) renderPicker();
      }
      if (myFam.dirty.length && !syncError) scheduleSync(700);
    }
  }
}

function closeOverlaysForSwitch() {
  if (aiAbort) { const a = aiAbort; aiAbort = null; try { a.abort(); } catch (e) {} }
  if (picker) {
    picker = null;
    const el = $('#picker');
    if (el) { el.classList.remove('open'); el.hidden = true; el.innerHTML = ''; }
  }
  const m = $('#modal');
  if (m) {
    modalSeq++;
    m.classList.remove('open');
    m.hidden = true;
    m.innerHTML = '';
    openId = null;
    openTarget = null;
    pendingAIGenerate = false;
  }
}

function switchSpace(target) {
  target = target === 'family' ? 'family' : 'my';
  /* Повторное нажатие на активную вкладку «Семья» открывает меню семьи */
  if (target === 'family' && space === 'family' && fam && fam.info) {
    openFamilySheet();
    return;
  }
  if (target === space) return;
  closeOverlaysForSwitch();
  familyError = '';
  if (target === 'my') {
    space = 'my';
    state = myState;
    activeTab = state.tab || 'products';
  } else if (fam && fam.info) {
    space = 'family';
    state = fam.state;
    activeTab = state.tab || 'plan';
  } else {
    space = 'family';
    state = myState;
    activeTab = 'plan';
  }
  saveSpacePref();
  lastTab = null;
  render();
  if (space === 'family' && fam && fam.info) {
    startFamilySync();
    syncFamily({ manual: true });
  } else if (space === 'my' && isUserLoggedIn()) {
    startUserSync();
    syncUser({ manual: true });
  }
}

/* ---------- личный аккаунт: регистрация, вход и синхронизация «Моего» ---------- */

function loadUserSession() {
  try {
    const s = JSON.parse(localStorage.getItem(USER_AUTH_KEY) || 'null');
    if (!s || !s.access_token || !s.user_id || !s.email) return null;
    return s;
  } catch (e) { return null; }
}

function saveUserSession(s) {
  try {
    if (s) localStorage.setItem(USER_AUTH_KEY, JSON.stringify(s));
    else localStorage.removeItem(USER_AUTH_KEY);
  } catch (e) {}
}

function isUserLoggedIn() {
  return !!(userSession && userSession.access_token && userSession.user_id && userSession.email);
}

function loadUserCloud() {
  try {
    const o = JSON.parse(localStorage.getItem(USER_SYNC_KEY) || 'null');
    if (!o || typeof o !== 'object') return { base: {}, snap: {}, dirty: [] };
    o.base = (o.base && typeof o.base === 'object') ? o.base : {};
    o.snap = normalSnapMap(o.snap);
    o.dirty = Array.isArray(o.dirty) ? o.dirty.filter(function (k) { return PERSONAL_SYNC_KEYS.indexOf(k) !== -1; }) : [];
    return o;
  } catch (e) {
    return { base: {}, snap: {}, dirty: [] };
  }
}

function persistUserCloud() {
  try { localStorage.setItem(USER_SYNC_KEY, JSON.stringify(userCloud)); } catch (e) {}
}

function markUserDirty() {
  if (!userCloud) return;
  PERSONAL_SYNC_KEYS.forEach(function (k) {
    const sig = stateSig(myState[k]);
    const i = userCloud.dirty.indexOf(k);
    const changed = userCloud.snap[k] !== sig;
    if (changed && i === -1) userCloud.dirty.push(k);
    else if (!changed && i !== -1) userCloud.dirty.splice(i, 1);
  });
}

function applyPersonalKey(k, v) {
  if (k === 'plan') myState.plan = normalizePlan(v);
  else if (k === 'planKey') { if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) myState.planKey = v; }
  else if (k === 'planWeeks') {
    myState.planWeeks = prunePlanWeeks(Object.assign({}, myState.planWeeks || {}, prunePlanWeeks(v, currentWeekKey())), currentWeekKey());
  }
  else if (k === 'aiRecipes') myState.aiRecipes = Array.isArray(v) ? v.filter(okAIRecord) : [];
  else if (k === 'myRecipes') mergeMyRecipesInto(myState, v, []);
  else if (k === 'myRecipesRemoved') mergeMyRecipesInto(myState, [], v);
  else if (k === 'products' || k === 'excluded' || k === 'dislikes' || k === 'favorites' || k === 'shopExtra') {
    myState[k] = Array.isArray(v) ? v.slice() : [];
  } else if (k === 'shopBought') {
    myState.shopBought = cleanShopBought(v);
  } else if (k === 'shopRemoved') {
    myState.shopRemoved = cleanShopRemoved(v);
  } else if (k === 'checked') {
    myState.checked = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  }
}

function scheduleUserSync(delay) {
  if (!isUserLoggedIn()) return;
  if (userSyncTimer) clearTimeout(userSyncTimer);
  userSyncTimer = setTimeout(function () {
    userSyncTimer = null;
    syncUser();
  }, delay === undefined ? 600 : delay);
}

function startUserSync() {
  if (!isUserLoggedIn()) return;
  if (userSyncInterval) clearInterval(userSyncInterval);
  userSyncInterval = setInterval(function () {
    if (isUserLoggedIn() && space === 'my' && !document.hidden && !userSyncBusy) syncUser();
  }, 8000);
}

function stopUserSync() {
  if (userSyncInterval) { clearInterval(userSyncInterval); userSyncInterval = null; }
  if (userSyncTimer) { clearTimeout(userSyncTimer); userSyncTimer = null; }
}

function userAuthErr(status, d, mode) {
  const raw = String((d && [d.error_code, d.msg, d.message, d.error_description, d.error].filter(Boolean).join(' ')) || '');
  const low = raw.toLowerCase();
  let msg;
  if (/invalid login credentials|invalid_grant|invalid credentials/.test(low)) msg = 'Неверный email или пароль.';
  else if (/already registered|already exists|user_already_exists/.test(low)) msg = 'Аккаунт с таким email уже существует. Нажмите «Войти».';
  else if (/password.*(short|length|weak)|weak_password/.test(low)) msg = 'Пароль слишком короткий — минимум 6 символов.';
  else if (/email.*(invalid|format)|validation_failed|unable to validate email/.test(low)) msg = 'Проверьте правильность email.';
  else if (/email.*not.*confirmed|email_not_confirmed/.test(low)) msg = 'Email ещё не подтверждён. Введите код из письма или перейдите по ссылке из него.';
  else if (/email.*rate.*limit|over_email_send_rate_limit|email rate limit/.test(low)) msg = 'Превышен лимит отправки писем. Подождите немного и попробуйте снова.';
  else if (/rate limit|too many|over_.*rate/.test(low) || status === 429) msg = 'Слишком много попыток. Попробуйте чуть позже.';
  else if (/sending.*email|confirmation email|unexpected_failure/.test(low)) msg = 'Не удалось отправить письмо с кодом — проверьте настройки почты (SMTP) в Supabase.';
  else if (status === 422) msg = 'Проверьте email и пароль (минимум 6 символов).';
  else msg = 'Сервис входа ответил ошибкой (' + status + '). Попробуйте ещё раз.';
  const e = new Error(raw || ('auth_' + status));
  e.userMessage = msg;
  return e;
}

async function userAuth(force) {
  if (!userSession) {
    const e = new Error('no_login');
    e.userMessage = 'Войдите в аккаунт.';
    throw e;
  }
  if (!force && userSession.expires_at - 60000 > Date.now()) return userSession;
  if (userAuthPromise) return userAuthPromise;
  const s0 = userSession;

  const failExpired = function () {
    userSession = null;
    saveUserSession(null);
    stopUserSync();
    renderSpaceBar();
    refreshOpenAccountSheet();
    const e = new Error('session_expired');
    e.userMessage = 'Сессия входа истекла. Войдите в аккаунт снова.';
    return e;
  };

  userAuthPromise = (async function () {
    if (s0.refresh_token) {
      let res;
      try {
        res = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: s0.refresh_token })
        });
      } catch (e) {
        const err = new Error('network');
        err.userMessage = 'Нет связи с облаком. Проверьте интернет.';
        throw err;
      }
      if (res.ok) {
        const d = await res.json();
        if (d && d.access_token) {
          userSession = {
            access_token: d.access_token,
            refresh_token: d.refresh_token || s0.refresh_token,
            expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
            user_id: (d.user && d.user.id) || s0.user_id,
            email: (d.user && d.user.email) || s0.email
          };
          saveUserSession(userSession);
          return userSession;
        }
      } else if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw failExpired();
      }
    }
    throw failExpired();
  })();

  try { return await userAuthPromise; } finally { userAuthPromise = null; }
}

async function userRequest(path, opts, isRetry) {
  const s = await userAuth(!!isRetry);
  let res;
  try {
    res = await fetch(SB_URL + path, Object.assign({}, opts || {}, {
      headers: Object.assign(
        { apikey: SB_KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
        (opts && opts.headers) || {}
      )
    }));
  } catch (e) {
    const err = new Error('network');
    err.userMessage = 'Нет связи с облаком. Проверьте интернет — изменения сохранены на устройстве.';
    err.cloud = true;
    throw err;
  }
  if (res.status === 401 && !isRetry) {
    await userAuth(true);
    return userRequest(path, opts, true);
  }
  return res;
}

async function userErrFrom(res, fallback) {
  let d = null;
  try { d = await res.json(); } catch (e) {}
  const raw = String((d && (d.message || d.error_description || d.hint || d.msg || d.error)) || '');
  const e = new Error(raw || ('http_' + res.status));
  if (/could not find the table|does not exist|schema cache/i.test(raw)) {
    e.userMessage = 'В базе ещё нет таблицы для аккаунта. Выполните SQL-скрипт supabase-user-sync.sql в Supabase.';
  } else if (/row-level security|permission denied|JWT|not_authenticated/i.test(raw) || res.status === 401 || res.status === 403) {
    e.userMessage = 'Нет доступа к данным аккаунта. Проверьте SQL-скрипт и войдите снова.';
  } else {
    e.userMessage = fallback || ('Облако ответило ошибкой (' + res.status + ').');
  }
  e.cloud = true;
  return e;
}

async function syncUser(opt) {
  opt = opt || {};
  if (!isUserLoggedIn() || userSyncBusy) return;
  const mySess = userSession;
  userSyncBusy = true;
  if (opt.manual) userSyncError = '';
  refreshOpenAccountSheet();

  try {
    /* 1. Отправляем изменённые разделы в аккаунт */
    if (userCloud.dirty.length) {
      const keys = userCloud.dirty.slice();
      /* Мои рецепты объединяем с облачными перед отправкой (как и в семье) */
      if (keys.indexOf('myRecipes') !== -1 || keys.indexOf('myRecipesRemoved') !== -1) {
        try {
          const rL = await userRequest('/rest/v1/user_state?user_id=eq.' + encodeURIComponent(mySess.user_id) + '&key=eq.myRecipes&select=key,value,updated_at');
          const rT = await userRequest('/rest/v1/user_state?user_id=eq.' + encodeURIComponent(mySess.user_id) + '&key=eq.myRecipesRemoved&select=key,value,updated_at');
          const lRows = rL.ok ? await rL.json() : [];
          const tRows = rT.ok ? await rT.json() : [];
          const remoteList = (Array.isArray(lRows) && lRows[0]) ? lRows[0].value : [];
          const remoteRem = (Array.isArray(tRows) && tRows[0]) ? tRows[0].value : [];
          mergeMyRecipesInto(myState, remoteList, remoteRem);
        } catch (e) { /* если не вышло — отправим как есть */ }
        if (keys.indexOf('myRecipes') === -1) keys.push('myRecipes');
        if (keys.indexOf('myRecipesRemoved') === -1) keys.push('myRecipesRemoved');
      }
      const nowIso = new Date().toISOString();
      const sigs = {};
      const rows = keys.map(function (k) {
        sigs[k] = JSON.stringify(myState[k]);
        return { user_id: mySess.user_id, key: k, value: myState[k], updated_at: nowIso };
      });
      const res = await userRequest('/rest/v1/user_state?on_conflict=user_id,key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(rows)
      });
      if (!res.ok) throw await userErrFrom(res, 'Не удалось сохранить данные в аккаунт.');
      const saved = await res.json();
      if (!isUserLoggedIn() || userSession !== mySess) return;
      const serverTs = {};
      (Array.isArray(saved) ? saved : []).forEach(function (row) { serverTs[row.key] = row.updated_at; });
      keys.forEach(function (k) {
        if (serverTs[k]) userCloud.base[k] = serverTs[k];
        if (JSON.stringify(myState[k]) === sigs[k]) {
          userCloud.snap[k] = stateSig(myState[k]);
          const i = userCloud.dirty.indexOf(k);
          if (i !== -1) userCloud.dirty.splice(i, 1);
        }
      });
      persistUserCloud();
    }

    /* 2. Забираем изменения, сделанные с других устройств */
    const res2 = await userRequest('/rest/v1/user_state?user_id=eq.' + encodeURIComponent(mySess.user_id) + '&select=key,value,updated_at');
    if (!res2.ok) throw await userErrFrom(res2, 'Не удалось загрузить данные аккаунта.');
    const rows2 = await res2.json();
    if (!isUserLoggedIn() || userSession !== mySess) return;
    let changed = false;
    const remoteUMap = {};
    (Array.isArray(rows2) ? rows2 : []).forEach(function (row) { remoteUMap[row.key] = row.value; });
    (Array.isArray(rows2) ? rows2 : []).forEach(function (row) {
      if (PERSONAL_SYNC_KEYS.indexOf(row.key) === -1) return;
      if (userCloud.dirty.indexOf(row.key) !== -1) return;
      if (userCloud.base[row.key] === row.updated_at) return;
      applyPersonalKey(row.key, row.value);
      userCloud.base[row.key] = row.updated_at;
      userCloud.snap[row.key] = stateSig(myState[row.key]);
      changed = true;
    });
    /* Мои рецепты: если после объединения локальный набор разошёлся с облачным — отправим его */
    const umListSig = JSON.stringify(myState.myRecipes || []);
    const urListSig = JSON.stringify(cleanMyRecipes(remoteUMap.myRecipes || []));
    if (umListSig !== urListSig && userCloud.dirty.indexOf('myRecipes') === -1) userCloud.dirty.push('myRecipes');
    const umRemSig = JSON.stringify(myState.myRecipesRemoved || []);
    const urRemSig = JSON.stringify(cleanRecipeTombstones(remoteUMap.myRecipesRemoved || []));
    if (umRemSig !== urRemSig && userCloud.dirty.indexOf('myRecipesRemoved') === -1) userCloud.dirty.push('myRecipesRemoved');
    if (changed || userCloud.dirty.length) {
      persistUserCloud();
      if (changed) {
        try { localStorage.setItem(LS_KEY, JSON.stringify(myState)); } catch (e) {}
        if (space === 'my') {
          if (picker) prunePickerAI();
          render();
          if (picker) renderPicker();
        }
      }
    }
    userSyncError = '';
  } catch (e) {
    if (isUserLoggedIn() && userSession === mySess) {
      userSyncError = (e && e.userMessage) || 'Нет связи с облаком. Изменения отправятся позже.';
    }
  } finally {
    userSyncBusy = false;
    refreshOpenAccountSheet();
    if (isUserLoggedIn() && userCloud.dirty.length && !userSyncError) scheduleUserSync(1000);
  }
}

function setUserSessionFromAuth(d, email) {
  userSession = {
    access_token: d.access_token,
    refresh_token: d.refresh_token || '',
    expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
    user_id: (d.user && d.user.id) || '',
    email: (d.user && d.user.email) || email
  };
  saveUserSession(userSession);
}

async function afterUserAuth() {
  userCloud = { base: {}, snap: {}, dirty: [] };
  userSyncError = '';
  let remote = [];
  try {
    const res = await userRequest('/rest/v1/user_state?user_id=eq.' + encodeURIComponent(userSession.user_id) + '&select=key,value,updated_at');
    if (!res.ok) throw await userErrFrom(res, 'Не удалось загрузить данные аккаунта.');
    remote = await res.json();
    if (!Array.isArray(remote)) remote = [];
  } catch (e) {
    userSyncError = (e && e.userMessage) || 'Не удалось загрузить данные аккаунта.';
    persistUserCloud();
    await reconcileFamilyWithAccount();
    startUserSync();
    return;
  }

  const remoteKeys = {};
  remote.forEach(function (row) {
    if (row && PERSONAL_SYNC_KEYS.indexOf(row.key) !== -1) remoteKeys[row.key] = row;
  });

  if (!Object.keys(remoteKeys).length) {
    /* Аккаунт новый: сохраняем в облако то, что уже собрано на этом устройстве */
    PERSONAL_SYNC_KEYS.forEach(function (k) { userCloud.dirty.push(k); });
    persistUserCloud();
    await syncUser({ manual: true });
  } else {
    /* Аккаунт уже с данными: загружаем их на это устройство */
    PERSONAL_SYNC_KEYS.forEach(function (k) {
      const row = remoteKeys[k];
      if (row) {
        applyPersonalKey(k, row.value);
        userCloud.base[k] = row.updated_at;
        userCloud.snap[k] = stateSig(myState[k]);
        if (k === 'myRecipes' || k === 'myRecipesRemoved') {
          const remoteClean = k === 'myRecipes' ? cleanMyRecipes(row.value) : cleanRecipeTombstones(row.value);
          if (JSON.stringify(myState[k]) !== JSON.stringify(remoteClean) && userCloud.dirty.indexOf(k) === -1) {
            userCloud.dirty.push(k);
          }
        }
      } else {
        userCloud.dirty.push(k);
      }
    });
    persistUserCloud();
    try { localStorage.setItem(LS_KEY, JSON.stringify(myState)); } catch (e) {}
    if (space === 'my') {
      if (picker) prunePickerAI();
      render();
      if (picker) renderPicker();
    }
    if (userCloud.dirty.length) await syncUser({ manual: true });
  }
  await reconcileFamilyWithAccount();
  startUserSync();
}

/* После входа в личный аккаунт:
   1) если на устройстве была семья, к которой мы присоединились анонимно — переносим членство на аккаунт;
   2) если семьи на устройстве нет, ищем семью, привязанную к аккаунту (например, на новом устройстве).
   Так семья переживает выход/вход в аккаунт и появляется на других устройствах. */
async function reconcileFamilyWithAccount() {
  if (!isUserLoggedIn() || !userSession || !userSession.user_id) return;
  try {
    if (fam && fam.info) {
      if (fam.account) return;
      const oldStored = loadSession();
      const oldSid = (oldStored && oldStored.user_id) || (session && session.user_id) || null;
      const res = await userRequest('/rest/v1/rpc/claim_family', {
        method: 'POST',
        body: JSON.stringify({
          p_code: fam.info.code,
          p_old_user: oldSid,
          p_member_name: fam.me || 'Участник'
        })
      });
      if (!res.ok) {
        let msg = '';
        try {
          const d = await res.json();
          msg = String((d && (d.message || d.msg || d.hint || d.error)) || '');
        } catch (e) {}
        let userMsg = 'Не удалось привязать семью к аккаунту.';
        if (/could not find the function|claim_family|schema cache/i.test(msg) || res.status === 404) {
          userMsg = 'Чтобы семья привязалась к аккаунту, выполните SQL-скрипт supabase-family-account.sql в Supabase (SQL Editor → Run).';
        } else if (/network/i.test(msg)) {
          userMsg = 'Нет связи с облаком — семья привяжется к аккаунту, когда появится интернет.';
        }
        const err = new Error(msg || ('http_' + res.status));
        err.userMessage = userMsg;
        throw err;
      }
      const info = await res.json();
      if (info && info.id) {
        fam.info = { id: info.id, name: info.name || fam.info.name, code: info.code || fam.info.code };
        fam.me = info.member_name || fam.me || 'Участник';
      }
      fam.account = true;
      famClaimError = '';
      persistFamily();
      if (space === 'family') {
        startFamilySync();
        syncFamily({ manual: true });
      } else {
        renderSpaceBar();
      }
      return;
    }

    /* Семьи на устройстве нет — ищем на сервере по личному аккаунту */
    const r1 = await userRequest('/rest/v1/family_members?user_id=eq.' + encodeURIComponent(userSession.user_id) + '&select=family_id,name&limit=1');
    if (!r1.ok) return;
    const myRows = await r1.json();
    if (!Array.isArray(myRows) || !myRows.length) return;
    const fid = myRows[0].family_id;
    const myName = myRows[0].name || '';
    if (!fid) return;

    const r2 = await userRequest('/rest/v1/families?id=eq.' + encodeURIComponent(fid) + '&select=id,name,code,created_by');
    if (!r2.ok) return;
    const famRows = await r2.json();
    if (!Array.isArray(famRows) || !famRows.length || !famRows[0].code) return;
    const fInfo = { id: famRows[0].id, name: famRows[0].name || 'Семья', code: famRows[0].code };
    const fOwner = famRows[0].created_by || '';

    const fstate = freshState();
    fstate.tab = 'plan';
    const base = {};
    const snap = {};
    const r3 = await userRequest('/rest/v1/family_state?family_id=eq.' + encodeURIComponent(fid) + '&select=key,value,updated_at');
    if (r3.ok) {
      const stRows = await r3.json();
      (Array.isArray(stRows) ? stRows : []).forEach(function (row) {
        if (SYNC_KEYS.indexOf(row.key) === -1) return;
        applyRemoteKey(row.key, row.value, fstate);
        base[row.key] = row.updated_at;
        snap[row.key] = stateSig(fstate[row.key]);
      });
    }
    const members = [];
    const r4 = await userRequest('/rest/v1/family_members?family_id=eq.' + encodeURIComponent(fid) + '&select=user_id,name,joined_at&order=joined_at.asc');
    if (r4.ok) {
      const mRows = await r4.json();
      if (Array.isArray(mRows)) mRows.forEach(function (m) { members.push(m); });
    }

    fam = {
      info: fInfo,
      state: fstate,
      base: base,
      snap: snap,
      dirty: [],
      members: members,
      me: myName,
      account: true,
      owner: fOwner
    };
    famClaimError = '';
    if (space === 'family') {
      state = fam.state;
      activeTab = state.tab || 'plan';
      lastTab = null;
    }
    persistFamily();
    saveSpacePref();
    startFamilySync();
    if (space === 'family') syncFamily({ manual: true });
    render();
    if (space === 'my') renderSpaceBar();
    toast('Вы снова в семье «' + fInfo.name + '»');
  } catch (e) {
    if (fam && !fam.account) {
      famClaimError = (e && e.userMessage) || 'Не удалось привязать семью к аккаунту.';
      refreshOpenFamilySheet();
    }
  }
}

async function accountRegister(email, password) {
  let res, data;
  const redirect = location.origin + location.pathname;
  try {
    res = await fetch(SB_URL + '/auth/v1/signup?redirect_to=' + encodeURIComponent(redirect), {
      method: 'POST',
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password, data: {}, gotrue_meta_security: {} })
    });
  } catch (e) {
    const err = new Error('network');
    err.userMessage = 'Нет связи с облаком. Проверьте интернет и попробуйте ещё раз.';
    throw err;
  }
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) throw userAuthErr(res.status, data, 'register');
  const authData = (data && data.access_token) ? data : (data && data.session && data.session.access_token ? data.session : null);
  if (!authData) {
    /* Supabase может вернуть объект пользователя как есть или обёрнутым в { user } */
    const u = data && (data.user || (data.id ? data : null));
    if (u && Array.isArray(u.identities) && u.identities.length === 0) {
      const e = new Error('already');
      e.userMessage = 'Аккаунт с таким email уже существует. Нажмите «Войти» — или подтвердите почту кодом из письма.';
      throw e;
    }
    if (u) {
      /* Подтверждение почты включено: аккаунт создан, но сессии ещё нет */
      return 'confirm';
    }
    const e = new Error('signup');
    e.userMessage = 'Не удалось создать аккаунт. Попробуйте ещё раз.';
    throw e;
  }
  setUserSessionFromAuth(authData, email);
  await afterUserAuth();
  return 'ok';
}

/* Подтверждение почты 6-значным кодом из письма (Supabase: type = signup) */
async function accountVerifyCode(email, token) {
  let res, data;
  try {
    res = await fetch(SB_URL + '/auth/v1/verify', {
      method: 'POST',
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'signup', email: email, token: token })
    });
  } catch (e) {
    const err = new Error('network');
    err.userMessage = 'Нет связи с облаком. Проверьте интернет и попробуйте ещё раз.';
    throw err;
  }
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    const raw = String((data && [data.error_code, data.msg, data.message, data.error_description, data.error].filter(Boolean).join(' ')) || '');
    const low = raw.toLowerCase();
    let msg;
    if (/expired|invalid|otp/.test(low) || res.status === 403 || res.status === 401) msg = 'Неверный или устаревший код. Проверьте код из письма или запросите новый.';
    else if (/rate limit|too many/.test(low) || res.status === 429) msg = 'Слишком много попыток. Подождите минуту и попробуйте снова.';
    else msg = 'Не удалось подтвердить код (' + res.status + '). Попробуйте ещё раз.';
    const e = new Error(raw || ('verify_' + res.status));
    e.userMessage = msg;
    throw e;
  }
  if (!data || !data.access_token) {
    const e = new Error('verify');
    e.userMessage = 'Не удалось подтвердить почту. Попробуйте войти с паролем.';
    throw e;
  }
  setUserSessionFromAuth(data, email);
  await afterUserAuth();
}

async function accountResendCode(email) {
  const redirect = location.origin + location.pathname;
  let res, data = null;
  try {
    res = await fetch(SB_URL + '/auth/v1/resend?redirect_to=' + encodeURIComponent(redirect), {
      method: 'POST',
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'signup', email: email })
    });
  } catch (e) {
    const err = new Error('network');
    err.userMessage = 'Нет связи с облаком. Проверьте интернет и попробуйте ещё раз.';
    throw err;
  }
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    const raw = String((data && [data.error_code, data.msg, data.message, data.error_description, data.error].filter(Boolean).join(' ')) || '');
    const low = raw.toLowerCase();
    let msg;
    if (/rate limit|too many|security purposes/.test(low) || res.status === 429) {
      const sec = raw.match(/(\d+)\s*seconds?/);
      msg = 'Новое письмо пока отправить нельзя' + (sec ? ' — попробуйте через ' + sec[1] + ' сек.' : '. Подождите немного и попробуйте снова.');
    } else msg = 'Не удалось отправить код (' + res.status + '). Попробуйте ещё раз.';
    const e = new Error(raw || ('resend_' + res.status));
    e.userMessage = msg;
    throw e;
  }
}

async function accountLogin(email, password) {
  let res, data;
  try {
    res = await fetch(SB_URL + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password })
    });
  } catch (e) {
    const err = new Error('network');
    err.userMessage = 'Нет связи с облаком. Проверьте интернет и попробуйте ещё раз.';
    throw err;
  }
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) throw userAuthErr(res.status, data, 'login');
  if (!data || !data.access_token) {
    const e = new Error('login');
    e.userMessage = 'Не удалось войти. Проверьте email и пароль.';
    throw e;
  }
  setUserSessionFromAuth(data, email);
  await afterUserAuth();
}

/* Аккаунт: кнопка в шапке, шторка входа/регистрации/профиля */
function accountBtnHtml() {
  const logged = isUserLoggedIn();
  if (logged) {
    const email = userSession.email || '';
    const ch = (email.trim().charAt(0) || '?').toUpperCase();
    const label = 'Аккаунт: ' + email;
    return '<button class="account-btn logged" data-action="account" aria-label="' + esc(label) + '" title="' + esc(label) + '">' + esc(ch) + '</button>';
  }
  return '<button class="account-btn" data-action="account" aria-label="Войти или зарегистрироваться" title="Войти или зарегистрироваться">' +
    uiIcon('user', 'account-ico') + '</button>';
}

function accountSheetHtml() {
  if (isUserLoggedIn()) {
    const email = userSession.email || '';
    const busy = userSyncBusy || (userCloud.dirty && userCloud.dirty.length);
    const status = userSyncError
      ? '<div class="ai-error">' + esc(userSyncError) + '</div>'
      : '<div class="fam-sync-line"><span class="sync-dot ' + (busy ? 'busy' : 'ok') + '"></span>' +
        (busy ? 'Сохраняем в облако…' : 'Всё сохранено в аккаунте') + '</div>';
    return '<div class="backdrop" data-action="close"></div><div class="sheet" id="accountSheet">' +
      '<div class="sheet-grab"></div>' +
      '<div class="sheet-head"><div class="sheet-emoji">👤</div>' +
      '<div class="sheet-title"><h2>Аккаунт</h2><div class="dish-meta">' + esc(email) + '</div></div>' +
      '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
      '<div class="sheet-body">' +
      '<p class="ai-lead">В аккаунте сохраняются продукты, меню на неделю, покупки, исключения, избранное, «Не нравится» и блюда ИИ. При входе на другом устройстве они загрузятся автоматически. Ключ ИИ и семейный раздел настраиваются отдельно.</p>' +
      status +
      '<p class="fam-tiny">После выхода личные данные на этом устройстве будут очищены — в аккаунте они останутся.</p>' +
      '</div>' +
      '<div class="sheet-foot">' +
      '<button class="btn btn-danger grow" data-action="accountLogoutAsk">Выйти</button>' +
      '<button class="btn grow" data-action="close">Закрыть</button>' +
      '</div></div>';
  }
  const isCode = accountMode === 'code';
  const isReg = accountMode === 'register';
  const note = accountNotice ? '<div class="account-notice">' + esc(accountNotice) + '</div>' : '';
  const err = accountError ? '<div class="ai-error">' + esc(accountError) + '</div>' : '';
  const head = '<div class="backdrop" data-action="close"></div><div class="sheet" id="accountSheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">' + (isCode ? '📨' : '👤') + '</div>' +
    '<div class="sheet-title"><h2>' + (isCode ? 'Подтверждение почты' : (isReg ? 'Регистрация' : 'Вход в аккаунт')) + '</h2>' +
    '<div class="dish-meta">' + (isCode ? 'код из письма' : 'чтобы данные были на всех устройствах') + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>';

  if (isCode) {
    return head +
      '<div class="sheet-body">' +
      '<p class="ai-lead">Введите email, на который регистрировались, и 6-значный код из письма. Если письма нет — нажмите «Ещё раз», придёт новое.</p>' +
      note + err +
      '<label class="field-label" for="accEmail">Email</label>' +
      '<input id="accEmail" class="field" type="email" autocomplete="email" spellcheck="false" placeholder="you@example.com" value="' + esc(accountDraft.email) + '" />' +
      '<label class="field-label" for="accCode">Код из письма</label>' +
      '<input id="accCode" class="field account-code" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" placeholder="000000" value="' + esc(accountDraft.code) + '" />' +
      '<p class="ai-hint">Письма нет? Проверьте папку «Спам» или нажмите «Ещё раз». Уже подтвердили почту? <button type="button" class="account-link" data-action="accountTab" data-mode="login">Войти с паролем</button>.</p>' +
      '</div>' +
      '<div class="sheet-foot">' +
      '<button class="btn grow" data-action="accountResend"' + (accountBusy ? ' disabled' : '') + '>Ещё раз</button>' +
      '<button class="btn btn-primary grow" data-action="accountSubmit"' + (accountBusy ? ' disabled' : '') + '>' +
      (accountBusy ? '<span class="spinner"></span>Проверяем…' : 'Подтвердить код') +
      '</button></div></div>';
  }

  return head +
    '<div class="sheet-body">' +
    '<p class="ai-lead">Приложением можно пользоваться и без регистрации — тогда всё хранится только на этом устройстве. А с аккаунтом продукты, меню, покупки и избранное сохранятся в облаке и будут доступны на телефоне и компьютере.</p>' +
    '<div class="account-tabs">' +
    '<button class="account-tab' + (!isReg ? ' active' : '') + '" data-action="accountTab" data-mode="login">Войти</button>' +
    '<button class="account-tab' + (isReg ? ' active' : '') + '" data-action="accountTab" data-mode="register">Регистрация</button>' +
    '</div>' +
    note + err +
    '<label class="field-label" for="accEmail">Email</label>' +
    '<input id="accEmail" class="field" type="email" autocomplete="email" spellcheck="false" placeholder="you@example.com" value="' + esc(accountDraft.email) + '" />' +
    '<label class="field-label" for="accPass">Пароль</label>' +
    '<input id="accPass" class="field" type="password" autocomplete="' + (isReg ? 'new-password' : 'current-password') + '" placeholder="Минимум 6 символов" value="' + esc(accountDraft.pass) + '" />' +
    (isReg
      ? '<p class="ai-hint">' + (accountAutoconfirm === true
          ? 'Пароль — минимум 6 символов. Email нужен только как логин для входа: подтверждать его не нужно, письмо присылать не будем — можно указать даже несуществующий адрес.'
          : 'Пароль — минимум 6 символов. После регистрации на почту придёт письмо с 6-значным кодом — введите его в приложении.') + '</p>'
      : (accountAutoconfirm === true ? '' : '<p class="ai-hint">Не подтвердили почту после регистрации? <button type="button" class="account-link" data-action="accountTab" data-mode="code">Ввести код из письма</button></p>')) +
    '</div>' +
    '<div class="sheet-foot"><button class="btn btn-primary btn-block" data-action="accountSubmit"' + (accountBusy ? ' disabled' : '') + '>' +
    (accountBusy ? '<span class="spinner"></span>' + (isReg ? 'Создаём аккаунт…' : 'Входим…') : (isReg ? 'Зарегистрироваться' : 'Войти')) +
    '</button></div></div>';
}

function openAccountSheet(mode) {
  accountMode = mode || (isUserLoggedIn() ? 'profile' : 'login');
  accountError = '';
  accountNotice = '';
  accountBusy = false;
  accountDraft.code = '';
  showModal(accountSheetHtml());
  loadAuthSettings();
}

function refreshOpenAccountSheet() {
  if (!document.querySelector('#accountSheet')) return;
  showModal(accountSheetHtml());
}

function openAccountLogoutConfirm() {
  const email = userSession && userSession.email ? userSession.email : '';
  const html = '<div class="backdrop" data-action="close"></div><div class="sheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">🚪</div>' +
    '<div class="sheet-title"><h2>Выйти из аккаунта?</h2><div class="dish-meta">' + esc(email) + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body"><p class="ai-lead">Личные продукты, меню, покупки и избранное на этом устройстве будут очищены. В аккаунте они сохранятся — сможете войти снова с любого устройства.</p></div>' +
    '<div class="sheet-foot">' +
    '<button class="btn grow" data-action="close">Остаться</button>' +
    '<button class="btn btn-danger grow" data-action="accountLogout">Выйти</button>' +
    '</div></div>';
  showModal(html);
}

async function accountSubmit() {
  if (accountBusy) return;
  const email = ($('#accEmail') ? $('#accEmail').value : '').trim().toLowerCase();
  const pass = $('#accPass') ? $('#accPass').value : '';
  const code = $('#accCode') ? $('#accCode').value.replace(/\D/g, '') : '';
  accountDraft.email = email;
  if ($('#accPass')) accountDraft.pass = pass;
  accountDraft.code = code;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    accountError = 'Введите корректный email.';
    refreshOpenAccountSheet();
    return;
  }
  if (accountMode === 'code') {
    if (!/^\d{6}$/.test(code)) {
      accountError = 'Введите 6-значный код из письма.';
      refreshOpenAccountSheet();
      return;
    }
    accountBusy = true;
    accountError = '';
    accountNotice = '';
    refreshOpenAccountSheet();
    try {
      await accountVerifyCode(email, code);
      accountBusy = false;
      accountDraft = { email: '', pass: '', code: '' };
      closeModal();
      renderSpaceBar();
      if (space === 'my') render();
      if (userSyncError) {
        openAccountSheet('profile');
        toast('Почта подтверждена · синхронизация не настроена');
      } else {
        toast('Почта подтверждена · данные сохранены в аккаунте');
      }
    } catch (e) {
      accountBusy = false;
      accountError = (e && e.userMessage) || 'Не удалось подтвердить код. Попробуйте ещё раз.';
      refreshOpenAccountSheet();
    }
    return;
  }
  if (pass.length < 6) {
    accountError = 'Пароль должен быть не короче 6 символов.';
    refreshOpenAccountSheet();
    return;
  }
  const isReg = accountMode === 'register';
  accountBusy = true;
  accountError = '';
  accountNotice = '';
  refreshOpenAccountSheet();
  try {
    let res = 'ok';
    if (isReg) res = await accountRegister(email, pass);
    else await accountLogin(email, pass);
    accountBusy = false;
    if (res === 'confirm') {
      accountMode = 'code';
      accountNotice = 'Аккаунт создан! Мы отправили на ' + email + ' письмо с 6-значным кодом подтверждения.';
      accountDraft = { email: email, pass: '', code: '' };
      refreshOpenAccountSheet();
      const ci = $('#accCode');
      if (ci) ci.focus();
      toast('Код отправлен на почту');
      return;
    }
    accountDraft = { email: '', pass: '', code: '' };
    closeModal();
    renderSpaceBar();
    if (space === 'my') render();
    if (userSyncError) {
      openAccountSheet('profile');
      toast(isReg ? 'Аккаунт создан · синхронизация не настроена' : 'Вы вошли · синхронизация не настроена');
    } else {
      toast(isReg ? 'Аккаунт создан · данные сохранены' : 'Вы вошли · данные загружены');
    }
  } catch (e) {
    accountBusy = false;
    accountError = (e && e.userMessage) || 'Не удалось выполнить вход. Попробуйте ещё раз.';
    refreshOpenAccountSheet();
  }
}

async function accountResendSubmit() {
  if (accountBusy) return;
  const email = ($('#accEmail') ? $('#accEmail').value : '').trim().toLowerCase();
  accountDraft.email = email;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    accountError = 'Введите корректный email.';
    refreshOpenAccountSheet();
    return;
  }
  accountBusy = true;
  accountError = '';
  accountNotice = '';
  refreshOpenAccountSheet();
  try {
    await accountResendCode(email);
    accountBusy = false;
    accountDraft.code = '';
    accountNotice = 'Код отправлен ещё раз на ' + email + '. Проверьте почту и папку «Спам».';
    refreshOpenAccountSheet();
    toast('Код отправлен ещё раз');
  } catch (e) {
    accountBusy = false;
    accountError = (e && e.userMessage) || 'Не удалось отправить код. Попробуйте ещё раз.';
    refreshOpenAccountSheet();
  }
}

/* После перехода по ссылке из письма Supabase возвращает токены в #hash — входим автоматически */
async function consumeAuthRedirect() {
  try {
    const raw = String(location.hash || '').replace(/^#/, '');
    if (!raw || raw.indexOf('access_token=') === -1) return false;
    const params = new URLSearchParams(raw);
    const at = params.get('access_token');
    const rt = params.get('refresh_token');
    if (!at || !rt) return false;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    let u = null;
    try {
      const res = await fetch(SB_URL + '/auth/v1/user', { headers: { apikey: SB_KEY, Authorization: 'Bearer ' + at } });
      if (res.ok) u = await res.json();
    } catch (e) {}
    if (!u || !u.id) return false;
    userSession = {
      access_token: at,
      refresh_token: rt,
      expires_at: Date.now() + (Number(params.get('expires_in')) || 3600) * 1000,
      user_id: u.id,
      email: u.email || ''
    };
    saveUserSession(userSession);
    await afterUserAuth();
    renderSpaceBar();
    if (space === 'my') render();
    toast('Почта подтверждена · вы вошли в аккаунт');
    return true;
  } catch (e) { return false; }
}

function accountLogout() {
  const s = userSession;
  if (s && s.access_token) {
    try {
      fetch(SB_URL + '/auth/v1/logout', {
        method: 'POST',
        headers: { apikey: SB_KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' }
      });
    } catch (e) {}
  }
  stopUserSync();
  userSession = null;
  saveUserSession(null);
  userCloud = { base: {}, snap: {}, dirty: [] };
  try { localStorage.removeItem(USER_SYNC_KEY); } catch (e) {}
  userSyncError = '';
  userSyncBusy = false;

  /* Семья, привязанная к аккаунту, убирается с устройства до следующего входа
     (на сервере она остаётся и вернётся при входе в аккаунт, в т.ч. на другом устройстве).
     Семья, к которой присоединились анонимно, остаётся как была. */
  let leftAccountFamily = false;
  if (fam && fam.info && fam.account) {
    if (syncSoonTimer) { clearTimeout(syncSoonTimer); syncSoonTimer = null; }
    if (syncInterval) { clearInterval(syncInterval); syncInterval = null; }
    fam = null;
    famClaimError = '';
    try { localStorage.removeItem(FAM_KEY); } catch (e) {}
    syncError = '';
    syncBusy = false;
    leftAccountFamily = true;
  }

  myState = freshState();
  myState.tab = 'products';
  try { localStorage.setItem(LS_KEY, JSON.stringify(myState)); } catch (e) {}
  if (leftAccountFamily || !(space === 'family' && fam && fam.info)) {
    if (space === 'family') { space = 'my'; saveSpacePref(); }
    state = myState;
    activeTab = 'products';
  }
  closeModal();
  lastTab = null;
  render();
  toast('Вы вышли из аккаунта · личные данные на устройстве очищены');
}

/* ---------- создание / вход / выход из семьи ---------- */

async function famCreateFlow() {
  if (familyBusy) return;
  const nameEl = $('#famName');
  const memberEl = $('#famMember');
  const name = ((nameEl ? nameEl.value : '') || '').trim().slice(0, 40) || 'Семья';
  const member = ((memberEl ? memberEl.value : '') || '').trim().slice(0, 30) || 'Участник';
  famDraft.name = name === 'Семья' ? '' : name;
  famDraft.member = member === 'Участник' ? '' : member;
  familyBusy = true;
  familyError = '';
  render();

  try {
    const res = await famRequest('/rest/v1/rpc/create_family', {
      method: 'POST',
      body: JSON.stringify({ p_name: name, p_member_name: member })
    });
    if (!res.ok) throw await sbErrFrom(res, 'Не удалось создать семью.');
    const info = await res.json();
    if (!info || !info.id || !info.code) {
      const e = new Error('bad'); e.userMessage = 'Облако вернуло неполный ответ. Попробуйте ещё раз.'; throw e;
    }
    const fstate = freshState();
    SYNC_KEYS.forEach(function (k) { fstate[k] = JSON.parse(JSON.stringify(myState[k])); });
    fstate.favorites = Array.isArray(myState.favorites) ? myState.favorites.slice() : [];
    fstate.tab = 'plan';
    fstate.onlyQuick = !!myState.onlyQuick;

    fam = {
      info: { id: info.id, name: info.name || name, code: info.code },
      state: fstate, base: {}, snap: {}, dirty: SYNC_KEYS.slice(),
      members: famActorId() ? [{ user_id: famActorId(), name: member }] : [],
      me: member, account: isUserLoggedIn(), owner: famActorId()
    };
    space = 'family';
    state = fam.state;
    activeTab = 'plan';
    familyBusy = false;
    famClaimError = '';
    pendingInvite = '';
    famDraft = { name: '', member: '', code: '', member2: '' };
    saveSpacePref();
    persistFamily();
    lastTab = null;
    render();
    startFamilySync();
    syncFamily({ manual: true });
    toast('Семья создана — поделитесь кодом');
    openFamilySheet();
  } catch (e) {
    familyBusy = false;
    familyError = (e && e.userMessage) || 'Не удалось создать семью. Попробуйте ещё раз.';
    render();
  }
}

async function famJoinFlow() {
  if (familyBusy) return;
  const codeEl = $('#famCode');
  const memberEl = $('#famMember2');
  const code = ((codeEl ? codeEl.value : '') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const member = ((memberEl ? memberEl.value : '') || '').trim().slice(0, 30) || 'Участник';
  famDraft.code = code;
  famDraft.member2 = member === 'Участник' ? '' : member;
  if (code.length < 4) {
    familyError = 'Введите код приглашения из 6 символов.';
    render();
    return;
  }
  familyBusy = true;
  familyError = '';
  render();

  try {
    const res = await famRequest('/rest/v1/rpc/join_family', {
      method: 'POST',
      body: JSON.stringify({ p_code: code, p_member_name: member })
    });
    if (!res.ok) throw await sbErrFrom(res, 'Не удалось присоединиться к семье.');
    const info = await res.json();
    if (!info || !info.id) {
      const e = new Error('bad'); e.userMessage = 'Код не найден. Проверьте код приглашения.'; throw e;
    }
    const fstate = freshState();
    fstate.tab = 'plan';

    fam = {
      info: { id: info.id, name: info.name || 'Семья', code: info.code || code },
      state: fstate, base: {}, snap: {}, dirty: [],
      members: famActorId() ? [{ user_id: famActorId(), name: member }] : [],
      me: member, account: isUserLoggedIn(), owner: ''
    };
    space = 'family';
    state = fam.state;
    activeTab = 'plan';
    familyBusy = false;
    famClaimError = '';
    pendingInvite = '';
    famDraft = { name: '', member: '', code: '', member2: '' };
    saveSpacePref();
    persistFamily();
    lastTab = null;
    render();
    startFamilySync();
    syncFamily({ manual: true });
    if (!syncError) toast('Вы присоединились к семье');
    openFamilySheet();
  } catch (e) {
    familyBusy = false;
    familyError = (e && e.userMessage) || 'Не удалось присоединиться. Попробуйте ещё раз.';
    render();
  }
}

async function leaveFamilyFlow() {
  if (familyBusy) return;
  familyBusy = true;
  try {
    const res = await famRequest('/rest/v1/rpc/leave_family', { method: 'POST', body: '{}' });
    if (!res.ok) throw await sbErrFrom(res, 'Не удалось выйти из семьи. Попробуйте ещё раз.');
  } catch (e) {
    familyBusy = false;
    toast((e && e.userMessage) || 'Не удалось выйти из семьи');
    return;
  }
  familyBusy = false;
  fam = null;
  famClaimError = '';
  try { localStorage.removeItem(FAM_KEY); } catch (e) {}
  if (syncSoonTimer) { clearTimeout(syncSoonTimer); syncSoonTimer = null; }
  if (syncInterval) { clearInterval(syncInterval); syncInterval = null; }
  syncError = '';
  syncBusy = false;
  closeOverlaysForSwitch();
  space = 'my';
  state = myState;
  activeTab = state.tab || 'products';
  saveSpacePref();
  lastTab = null;
  render();
  toast('Вы вышли из семьи · личные данные на месте');
}

/* ---------- экран «Семья» без семьи (создать / присоединиться) ---------- */

function viewFamilyOnboard() {
  const dis = familyBusy ? ' disabled' : '';
  if (pendingInvite && !famDraft.code) famDraft.code = pendingInvite;

  let html = '<section class="hero small"><h1>Семейное меню</h1>' +
    '<p>Общий раздел для семьи: продукты, меню на неделю, покупки и «Не нравится» видны и редактируются на всех телефонах участников.</p></section>';

  if (familyError) html += '<div class="ai-error" id="famError">' + esc(familyError) + '</div>';
  if (isUserLoggedIn() && userSession && userSession.email) {
    html += '<p class="ai-hint">Вы вошли в аккаунт ' + esc(userSession.email) + ' — созданная или найденная семья привяжется к нему и появится при входе на других устройствах.</p>';
  }

  if (pendingInvite) {
    html += '<div class="fam-invite"><span class="fam-invite-ico">💌</span><div>' +
      '<b>Вас приглашают в семью</b>' +
      '<small>Код уже подставлен ниже — впишите, как вас подписать, и нажмите «Присоединиться».</small></div></div>';
  } else {
    html += '<div class="fam-invite plain"><span class="fam-invite-ico">👨‍👩‍👧</span><div>' +
      '<b>Как это работает</b>' +
      '<small>Один создаёт семью и делится кодом или ссылкой. Остальные вводят код. Изменения появляются у всех через пару секунд.</small></div></div>';
  }

  html += '<div class="fam-card">' +
    '<div class="fam-card-title">Создать семью</div>' +
    '<label class="field-label" for="famName">Название семьи</label>' +
    '<input id="famName" class="field" type="text" maxlength="30" autocomplete="off" placeholder="Например, Наша семья" value="' + esc(famDraft.name || '') + '" />' +
    '<label class="field-label" for="famMember">Как вас подписать</label>' +
    '<input id="famMember" class="field" type="text" maxlength="24" autocomplete="off" placeholder="Например, папа" value="' + esc(famDraft.member || '') + '" />' +
    '<button class="btn btn-primary btn-block fam-go" data-action="famCreate"' + dis + '>' +
      (familyBusy ? '<span class="spinner"></span>Создаём…' : 'Создать семью') + '</button>' +
    '<p class="fam-card-note">В семейный раздел попадут ваши текущие продукты, меню и покупки из «Моё».</p>' +
    '</div>';

  html += '<div class="fam-card">' +
    '<div class="fam-card-title">Присоединиться по коду</div>' +
    '<label class="field-label" for="famCode">Код приглашения</label>' +
    '<input id="famCode" class="field code-field" type="text" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="K7M2QX" value="' + esc(famDraft.code || '') + '" />' +
    '<label class="field-label" for="famMember2">Как вас подписать</label>' +
    '<input id="famMember2" class="field" type="text" maxlength="24" autocomplete="off" placeholder="Например, мама" value="' + esc(famDraft.member2 || '') + '" />' +
    '<button class="btn btn-block fam-go" data-action="famJoin"' + dis + '>' +
      (familyBusy ? '<span class="spinner"></span>Присоединяемся…' : 'Присоединиться') + '</button>' +
    '</div>';

  html += '<p class="fam-tiny">Бесплатно, без почты и паролей. Личный раздел «Моё» остаётся на этом телефоне, даже если вы в семье.</p>';
  return html;
}

function renderFamilyOnboarding() {
  const screen = $('#screen');
  screen.innerHTML = viewFamilyOnboard();
  $('#tabbar').innerHTML = '';
  const hb = $('#headerBadge');
  if (hb) hb.textContent = '';
  if (lastTab !== '__family_onboard__') { screen.scrollTop = 0; lastTab = '__family_onboard__'; }
}

/* ---------- шапка: аккаунт + семья слева, переключатель по центру, тема справа ---------- */

function renderTopbarAccount() {
  const el = $('#topbarAccount');
  if (!el) return;
  const logged = isUserLoggedIn();
  const email = logged ? (userSession.email || '') : '';
  const ch = (email.trim().charAt(0) || '?').toUpperCase();
  const accLabel = logged ? ('Аккаунт: ' + email) : 'Войти или зарегистрироваться';
  const accBtn = '<button class="account-btn' + (logged ? ' logged' : '') + '" data-action="account" aria-label="' + esc(accLabel) + '" title="' + esc(accLabel) + '">' +
    (logged ? esc(ch) : uiIcon('user', 'account-ico')) + '</button>';
  const meta = logged ? '' : '<div class="account-meta"><button class="account-name muted" data-action="account" title="' + esc(accLabel) + '">Войти в аккаунт</button></div>';
  el.innerHTML = accBtn + meta;
}

function renderTopbarTools() {
  const el = $('#topbarTools');
  if (!el) return;
  const themeLabel = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
  el.innerHTML = '<button class="theme-btn" data-action="theme" aria-label="' + themeLabel + '" title="' + themeLabel + '">' +
    uiIcon(theme === 'dark' ? 'sun' : 'moon', 'theme-ico') + '</button>';
}

/* ---------- панель «Моё | Семья» ---------- */

function renderSpaceBar() {
  const el = $('#spacebar');
  const famHint = (space === 'family' && fam && fam.info) ? ' title="Открыть меню семьи"' : '';
  if (el) {
    el.innerHTML = '<div class="space-toggle">' +
      '<button class="space-btn' + (space === 'my' ? ' active' : '') + '" data-action="space" data-space="my">' + uiIcon('user', 'space-ico') + '<span>Моё</span></button>' +
      '<button class="space-btn' + (space === 'family' ? ' active' : '') + '" data-action="space" data-space="family"' + famHint + '>' + uiIcon('users', 'space-ico') + '<span>Семья</span></button>' +
      '</div>';
  }
  renderTopbarAccount();
  renderTopbarTools();
  document.body.classList.toggle('family-mode', !!(space === 'family' && fam && fam.info));
}

/* ---------- панель семьи: код, участники, выход ---------- */

function familyInviteUrl() {
  const code = fam && fam.info ? fam.info.code : '';
  return location.origin + location.pathname + '?family=' + encodeURIComponent(code);
}

function readInviteFromURL() {
  try {
    const m = location.search.match(/[?&]family=([A-Za-z0-9]{4,12})/);
    return m ? m[1].toUpperCase() : '';
  } catch (e) { return ''; }
}

function cleanInviteURL() {
  try {
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.hash);
  } catch (e) {}
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) { return false; }
}

async function shareFamily() {
  if (!fam || !fam.info) return;
  const url = familyInviteUrl();
  const text = 'Присоединяйся к нашему семейному меню в приложении «Что приготовить». Код: ' + fam.info.code + '\n' + url;
  if (navigator.share) {
    try { await navigator.share({ title: 'Семейное меню «' + fam.info.name + '»', text: text, url: url }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const ok = await copyText(text);
  toast(ok ? 'Ссылка-приглашение скопирована' : 'Скопируйте код вручную');
}

async function copyFamilyCode() {
  if (!fam || !fam.info) return;
  const ok = await copyText(fam.info.code);
  toast(ok ? 'Код скопирован' : 'Не удалось скопировать');
}

function openFamilySheet() {
  if (!fam || !fam.info) return;
  const info = fam.info;
  const me = famActorId();
  const members = (fam.members || []).slice();
  const iAmOwner = !!(fam.owner && fam.owner === me);

  let membersHtml;
  if (members.length) {
    membersHtml = members.map(function (m) {
      const nm = String((m && m.name) || 'Участник');
      const isMe = !!(m && m.user_id && m.user_id === me);
      const isOwner = !!(m && m.user_id && fam.owner && m.user_id === fam.owner);
      const initial = Array.from(nm.trim())[0] || '🙂';
      const tags = (isMe ? ' <em>· это вы</em>' : '') + (isOwner ? ' <em>· владелец</em>' : '');
      const canDel = iAmOwner && !isMe && m && m.user_id;
      return '<div class="fam-member"><span class="fam-avatar">' + esc(initial.toUpperCase()) + '</span>' +
        '<span class="fam-member-name">' + esc(nm) + tags + '</span>' +
        (canDel
          ? '<button type="button" class="fam-member-del" data-action="famRemoveMemberAsk" data-id="' + esc(m.user_id) + '" data-name="' + esc(nm) + '" aria-label="Удалить участника ' + esc(nm) + '" title="Удалить из семьи">' + uiIcon('trash') + '</button>'
          : '') +
        '</div>';
    }).join('');
  } else {
    membersHtml = '<div class="fam-member"><span class="fam-avatar">🙂</span><span class="fam-member-name">Вы</span></div>';
  }

  const status = syncError
    ? '<div class="ai-error">' + esc(syncError) + '</div>'
    : '<div class="fam-sync-line"><span class="sync-dot ' + ((syncBusy || (fam.dirty && fam.dirty.length)) ? 'busy' : 'ok') + '"></span>' +
      ((syncBusy || (fam.dirty && fam.dirty.length)) ? 'Синхронизируем с облаком…' : 'Всё сохранено в облаке') + '</div>';

  const html = '<div class="backdrop" data-action="close"></div><div class="sheet" id="familySheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">👨‍👩‍👧</div>' +
    '<div class="sheet-title"><h2>' + esc(info.name) + '</h2>' +
    '<div class="dish-meta">семейное меню · ' + (members.length ? 'участников: ' + members.length : 'пока только вы') + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body">' +
      '<div class="fam-code-card">' +
        '<div class="fam-code-label">Код приглашения</div>' +
        '<div class="fam-code">' + esc(info.code) + '</div>' +
        '<div class="fam-code-actions">' +
          '<button class="btn btn-primary btn-sm grow" data-action="famShare">📤 Поделиться ссылкой</button>' +
          '<button class="btn btn-sm" data-action="famCopyCode">Скопировать код</button>' +
        '</div>' +
      '</div>' +
      '<p class="ai-lead">Отправьте ссылку или код близким: пусть откроют приложение, введут код — и присоединятся. Меню, продукты и покупки у всех участников будут общими.</p>' +
      '<h4>Участники</h4><div class="fam-members">' + membersHtml + '</div>' +
      '<button type="button" class="btn btn-sm btn-block fam-rename-btn" data-action="famRenameAsk">' + uiIcon('edit', 'btn-ico') + ' Изменить моё имя</button>' +
      '<div class="fam-rules"><b>Общее:</b> продукты, меню на неделю, покупки и «Не нравится».<br><b>Личное:</b> избранное, ключ ИИ и сам раздел «Моё» на этом телефоне.</div>' +
      (famClaimError ? '<div class="ai-error">' + esc(famClaimError) + '</div>' : '') +
      status +
      (fam.account
        ? '<p class="fam-tiny">Семья привязана к вашему аккаунту' + (userSession && userSession.email ? ' (' + esc(userSession.email) + ')' : '') + ' — при входе в аккаунт на другом устройстве она появится автоматически.</p>'
        : '<p class="fam-tiny">Вход анонимный — без почты и пароля. Если очистить данные браузера, устройство выйдет из семьи; присоединиться можно снова по коду. Войдите в аккаунт, чтобы привязать семью к нему.</p>') +
    '</div>' +
    '<div class="sheet-foot">' +
      '<button class="btn grow" data-action="close">Закрыть</button>' +
      '<button class="btn btn-danger grow" data-action="famLeaveAsk">Выйти из семьи</button>' +
    '</div></div>';
  sheetSig = familySheetSig();
  showModal(html);
}

function currentFamMemberName() {
  if (!fam) return '';
  if (fam.me) return fam.me;
  const meId = famActorId();
  const mine = (fam.members || []).filter(function (m) { return m && m.user_id === meId; })[0];
  return (mine && mine.name) || '';
}

function openFamRename() {
  if (!fam || !fam.info) return;
  const html = '<div class="backdrop" data-action="close"></div>' +
    '<form class="sheet" id="famRenameSheet" autocomplete="off" novalidate>' +
      '<div class="sheet-grab"></div>' +
      '<div class="sheet-head"><div class="sheet-emoji">✏️</div>' +
      '<div class="sheet-title"><h2>Изменить имя</h2><div class="dish-meta">' + esc(fam.info.name) + '</div></div>' +
      '<button type="button" class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
      '<div class="sheet-body">' +
        '<div class="ai-error" id="famRenameError" hidden></div>' +
        '<label class="field-label" for="famRenameInput">Как вас подписать в семье</label>' +
        '<input class="field" id="famRenameInput" type="text" maxlength="24" autocomplete="off" placeholder="Например, папа" value="' + esc(currentFamMemberName()) + '" />' +
        '<p class="ai-hint">Новое имя увидят все участники семьи.</p>' +
      '</div>' +
      '<div class="sheet-foot">' +
        '<button type="button" class="btn grow" data-action="close">Отмена</button>' +
        '<button type="submit" class="btn btn-primary grow">Сохранить имя</button>' +
      '</div>' +
    '</form>';
  showModal(html);
}

async function saveFamRename() {
  if (!fam || !fam.info || familyBusy) return;
  const input = $('#famRenameInput');
  const errEl = $('#famRenameError');
  function showErr(msg) {
    if (!errEl) return;
    errEl.hidden = !msg;
    errEl.textContent = msg || '';
    if (msg) { try { errEl.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
  const name = (input ? input.value : '').trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!name) {
    showErr('Введите имя.');
    if (input) input.focus();
    return;
  }
  if (name === (currentFamMemberName() || '')) { closeModal(); return; }

  const submitBtn = document.querySelector('#famRenameSheet button[type="submit"]');
  familyBusy = true;
  showErr('');
  if (submitBtn) { submitBtn.disabled = true; submitBtn.innerHTML = '<span class="spinner"></span>Сохраняем…'; }
  try {
    const res = await famRequest('/rest/v1/rpc/join_family', {
      method: 'POST',
      body: JSON.stringify({ p_code: fam.info.code, p_member_name: name })
    });
    if (!res.ok) throw await sbErrFrom(res, 'Не удалось изменить имя. Попробуйте ещё раз.');
    const info = await res.json();
    if (info && info.id && fam.info && info.id !== fam.info.id) {
      /* на всякий случай: если сервер вернул другую семью — не применяем */
      throw new Error('family_mismatch');
    }
    fam.me = name;
    const meId = famActorId();
    fam.members = (fam.members || []).map(function (m) {
      return (m && m.user_id === meId) ? Object.assign({}, m, { name: name }) : m;
    });
    persistFamily();
    familyBusy = false;
    openFamilySheet();
    syncFamily({ manual: true });
    toast('Имя в семье изменено');
  } catch (e) {
    familyBusy = false;
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Сохранить имя'; }
    showErr((e && e.userMessage) || 'Не удалось изменить имя. Проверьте связь и попробуйте ещё раз.');
  }
}

/* Участника удалил владелец: очищаем семью на этом устройстве и возвращаем «Моё» */
function droppedFromFamily() {
  const wasFamily = space === 'family';
  if (syncSoonTimer) { clearTimeout(syncSoonTimer); syncSoonTimer = null; }
  if (syncInterval) { clearInterval(syncInterval); syncInterval = null; }
  fam = null;
  famClaimError = '';
  try { localStorage.removeItem(FAM_KEY); } catch (e) {}
  syncError = '';
  syncBusy = false;
  familyBusy = false;
  if (wasFamily) {
    space = 'my';
    state = myState;
    activeTab = state.tab || 'products';
    saveSpacePref();
  }
  closeOverlaysForSwitch();
  lastTab = null;
  render();
  toast('Вас удалили из семьи');
}

function openFamRemoveConfirm(userId, name) {
  if (!fam || !fam.info || !userId) return;
  const nm = String(name || 'Участник');
  const html = '<div class="backdrop" data-action="close"></div><div class="sheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">👋</div>' +
    '<div class="sheet-title"><h2>Удалить из семьи?</h2><div class="dish-meta">' + esc(nm) + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body">' +
      '<div class="ai-error" id="famRemoveError" hidden></div>' +
      '<p class="ai-lead">Участник «' + esc(nm) + '» потеряет доступ к общим продуктам, меню и покупкам семьи. Его личные данные в разделе «Моё» останутся на месте. При необходимости он сможет снова присоединиться по коду приглашения.</p>' +
    '</div>' +
    '<div class="sheet-foot">' +
      '<button class="btn grow" data-action="close">Оставить</button>' +
      '<button class="btn btn-danger grow" data-action="famRemoveMember" data-id="' + esc(userId) + '">Удалить</button>' +
    '</div></div>';
  showModal(html);
}

async function famRemoveMember(userId) {
  if (!fam || !fam.info || !userId || familyBusy) return;
  if (!fam.owner || fam.owner !== famActorId()) {
    const errEl = $('#famRemoveError');
    if (errEl) { errEl.hidden = false; errEl.textContent = 'Удалять участников может только владелец семьи.'; }
    return;
  }
  if (userId === famActorId()) return;
  const errEl = $('#famRemoveError');
  const showErr = function (msg) {
    if (!errEl) return;
    errEl.hidden = !msg;
    errEl.textContent = msg || '';
  };
  const btn = document.querySelector('#modal [data-action="famRemoveMember"]');
  familyBusy = true;
  showErr('');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Удаляем…'; }
  try {
    const res = await famRequest('/rest/v1/rpc/remove_family_member', {
      method: 'POST',
      body: JSON.stringify({ p_user_id: userId })
    });
    if (!res.ok) {
      let raw = '';
      try {
        const d = await res.json();
        raw = String((d && (d.message || d.msg || d.hint || d.error)) || '');
      } catch (e) {}
      let msg = 'Не удалось удалить участника. Попробуйте ещё раз.';
      if (/could not find the function|remove_family_member|schema cache/i.test(raw) || res.status === 404) {
        msg = 'Чтобы удалять участников, выполните SQL-скрипт supabase-family-owner.sql в Supabase (SQL Editor → Run).';
      } else if (/not_owner/i.test(raw)) {
        msg = 'Удалять участников может только владелец семьи.';
      } else if (/member_not_found/i.test(raw)) {
        msg = 'Этот участник уже не в семье.';
      } else if (res.status === 401 || res.status === 403 || /row-level security|permission denied|not_authenticated/i.test(raw)) {
        msg = 'Нет доступа. Проверьте, что выполнен SQL-скрипт supabase-family-owner.sql, и попробуйте снова.';
      }
      const err = new Error(raw || ('http_' + res.status));
      err.userMessage = msg;
      throw err;
    }
  } catch (e) {
    familyBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Удалить'; }
    showErr((e && e.userMessage) || 'Не удалось удалить участника. Проверьте связь и попробуйте ещё раз.');
    return;
  }
  familyBusy = false;
  fam.members = (fam.members || []).filter(function (m) { return !(m && m.user_id === userId); });
  persistFamily();
  openFamilySheet();
  syncFamily({ manual: true });
  toast('Участник удалён из семьи');
}

function familySheetSig() {
  return JSON.stringify({
    e: syncError,
    b: syncBusy,
    d: !!(fam && fam.dirty && fam.dirty.length),
    m: (fam && fam.members) || [],
    i: (fam && fam.info) || null,
    a: !!(fam && fam.account),
    c: famClaimError,
    o: (fam && fam.owner) || ''
  });
}

function refreshOpenFamilySheet() {
  if ($('#familySheet') && sheetSig !== familySheetSig()) openFamilySheet();
}

function openLeaveConfirm() {
  const html = '<div class="backdrop" data-action="close"></div><div class="sheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">🚪</div>' +
    '<div class="sheet-title"><h2>Выйти из семьи?</h2>' +
    '<div class="dish-meta">' + esc(fam && fam.info ? fam.info.name : '') + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body"><p class="ai-lead">Общие меню, продукты и покупки останутся у остальных участников. На этом телефоне снова откроется ваш личный раздел «Моё» — его данные не изменятся.</p></div>' +
    '<div class="sheet-foot">' +
      '<button class="btn grow" data-action="close">Остаться</button>' +
      '<button class="btn btn-danger grow" data-action="famLeave">Выйти</button>' +
    '</div></div>';
  showModal(html);
}

/* ---------- изменения ---------- */

function addProduct(name) {
  const n = String(name || '').trim();
  if (!n) return;
  const c = canon(n);
  if (state.excluded.some(function (x) { return canon(x) === c; })) {
    toast('Этот продукт в исключениях');
    return;
  }
  if (state.products.some(function (x) { return canon(x) === c; })) return;
  state.products.push(n);
  save();
  render();
}

function removeProduct(name) {
  const c = canon(name);
  state.products = state.products.filter(function (p) { return canon(p) !== c; });
  save();
  render();
}

/* Отметить продукт из списка «докупить на день» купленным: сразу в наличие и зачёркнутым в «Покупках» */
function buyProduct(name) {
  const changed = markShopBought(name);
  if (!changed) return;
  save();
  render();
  toast('Куплено · добавлено в «Продукты»');
}

function addExcluded(name) {
  const n = String(name || '').trim();
  if (!n) return;
  const c = canon(n);
  if (state.excluded.some(function (x) { return canon(x) === c; })) return;
  state.excluded.push(n);
  state.products = state.products.filter(function (p) { return canon(p) !== c; });
  cleanPlan();
  save();
  render();
  if (picker) renderPicker();
  toast('Продукт исключён из подбора');
}

function removeExcluded(name) {
  const c = canon(name);
  state.excluded = state.excluded.filter(function (p) { return canon(p) !== c; });
  save();
  render();
  if (picker) renderPicker();
}

function toggleFav(id) {
  const i = state.favorites.indexOf(id);
  if (i === -1) {
    state.favorites.unshift(id);
    toast('Добавлено в избранное');
  } else {
    state.favorites.splice(i, 1);
    toast('Убрано из избранного');
  }
  save();
  render();
  if (openId === id) openDish(id, openTarget);
}

function markBad(id) {
  if (state.dislikes.indexOf(id) === -1) state.dislikes.push(id);
  state.favorites = state.favorites.filter(function (x) { return x !== id; });
  cleanPlan();
  save();
  closeModal();
  render();
  if (picker) renderPicker();
  toast('Больше не предложим это блюдо');
}

function restore(id) {
  state.dislikes = state.dislikes.filter(function (x) { return x !== id; });
  save();
  closeModal();
  render();
  if (picker) renderPicker();
  toast('Блюдо вернулось в рецепты');
}

function toggleBad(id) {
  if (!byId(id)) return;
  if (state.dislikes.indexOf(id) !== -1) restore(id);
  else markBad(id);
}

function assignSlot(day, meal, id) {
  if (!id || !byId(id)) return;
  const ids = slotIds(day, meal);
  const already = ids.indexOf(id) !== -1;
  if (!already) {
    ids.push(id);
    setSlotIds(day, meal, ids);
  }
  activeTab = 'plan';
  state.tab = 'plan';
  save();
  closeModal();
  if (picker) closePicker();
  render();
  if (already) {
    toast('Это блюдо уже в этом приёме пищи');
    return;
  }
  const inf = info(byId(id));
  toast('Добавлено в меню' + (inf.missing.length ? ' · докупить: ' + inf.missing.length : ''));
}

function removeFromSlot(day, meal, id) {
  setSlotIds(day, meal, slotIds(day, meal).filter(function (x) { return x !== id; }));
  save();
  closeModal();
  render();
  if (picker) renderPicker();
  toast('Убрано из меню');
}

function removeFromPlan(id) {
  state.plan.forEach(function (d, day) {
    MEAL_SLOTS.forEach(function (m) {
      const ids = slotIds(day, m.key);
      if (ids.indexOf(id) !== -1) {
        setSlotIds(day, m.key, ids.filter(function (x) { return x !== id; }));
      }
    });
  });
  save();
  closeModal();
  render();
  if (picker) renderPicker();
  toast('Убрано из меню');
}

/* Клик по строке в «Покупках»: купленное зачёркивается и попадает в «Продукты» -> «В наличии»;
   повторный клик по зачёркнутому возвращает продукт в список активным */
function toggleShopItem(key) {
  const c = canon(key);
  const item = allShopItems().filter(function (x) { return canon(x.name) === c; })[0];
  if (!item) return;
  if (!item.bought) {
    if (!markShopBought(item.name, item)) return;
    save();
    render();
    toast('Куплено · добавлено в «Продукты»');
    return;
  }
  state.shopBought = (state.shopBought || []).filter(function (x) { return canon(x.name) !== c; });
  state.shopRemoved = (state.shopRemoved || []).filter(function (x) { return canon(x) !== c; });
  if (item.manualOnly) {
    if (!Array.isArray(state.shopExtra)) state.shopExtra = [];
    if (!state.shopExtra.some(function (x) { return canon(x) === c; })) state.shopExtra.push(item.name);
  }
  if (item.addedToProducts) {
    state.products = state.products.filter(function (p) { return canon(p) !== c; });
  }
  save();
  render();
  toast('Возвращено в список покупок');
}

function setTab(tab) {
  activeTab = tab;
  state.tab = tab;
  save();
  render();
}

/* ---------- экраны ---------- */

/* Линейные иконки интерфейса (в стиле скриншота: тонкий штрих, скругления) */
const UI_ICONS = {
  products: '<path d="M4.5 9.5h15l-1.3 9.2a2.2 2.2 0 0 1-2.2 1.9H8a2.2 2.2 0 0 1-2.2-1.9L4.5 9.5Z"/><path d="M8.6 9.5 10 4.6h4l1.4 4.9"/><path d="M9.8 13.4v3.2M14.2 13.4v3.2"/>',
  plan: '<rect x="3.2" y="5.2" width="17.6" height="15.6" rx="4"/><path d="M8 3.2v4M16 3.2v4M3.2 10h17.6"/><path d="M8 14.2h3.2M8 17.2h6.4"/>',
  shop: '<path d="M3.2 4.2h2.1l2.2 10.1a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6l1.5-7.3H6"/><circle cx="9.6" cy="19.6" r="1.4"/><circle cx="17.4" cy="19.6" r="1.4"/>',
  fav: '<path d="M12 20.1S4.2 15.6 4.2 9.9A4.5 4.5 0 0 1 12 6.7a4.5 4.5 0 0 1 7.8 3.2c0 5.7-7.8 10.2-7.8 10.2Z"/>',
  favFill: '<path d="M12 20.1S4.2 15.6 4.2 9.9A4.5 4.5 0 0 1 12 6.7a4.5 4.5 0 0 1 7.8 3.2c0 5.7-7.8 10.2-7.8 10.2Z" fill="currentColor"/>',
  bad: '<path d="M7.5 13.5V4.8h8.2a1.8 1.8 0 0 1 1.8 1.5l.9 4.2a1.8 1.8 0 0 1-1.8 2.2h-3.2l.6 3.1a2.1 2.1 0 0 1-4.1 1l-1.4-3.3H7.5Z"/><path d="M7.5 4.8H4.8v8.7h2.7"/>',
  book: '<path d="M4 5.5c2.7-.9 5.4-.9 8 0 2.6-.9 5.3-.9 8 0v12.7c-2.7-.9-5.4-.9-8 0-2.6-.9-5.3-.9-8 0V5.5Z"/><path d="M12 5.5v12.7"/>',
  edit: '<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="M13.5 6.5l3 3"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9 7V4.8h6V7"/><path d="M6.5 7l.8 12.1a1.8 1.8 0 0 0 1.8 1.7h5.8a1.8 1.8 0 0 0 1.8-1.7L17.5 7"/><path d="M10 11v5.5M14 11v5.5"/>',
  user: '<circle cx="12" cy="8.2" r="3.4"/><path d="M5.4 20c.5-3.4 3-5.4 6.6-5.4s6.1 2 6.6 5.4"/>',
  users: '<circle cx="9.2" cy="8.4" r="3.1"/><path d="M3.2 19.4c.5-3.1 2.7-4.9 6-4.9s5.5 1.8 6 4.9"/><path d="M15.2 5.8a3 3 0 0 1 0 5.6M17.4 14.7c1.9.4 3.1 1.9 3.4 4.2"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.8v2.1M12 19.1v2.1M5.5 5.5l1.5 1.5M17 17l1.5 1.5M2.8 12h2.1M19.1 12h2.1M5.5 18.5 7 17M17 7l1.5-1.5"/>',
  moon: '<path d="M20 14.5A8.2 8.2 0 0 1 9.5 4 8.2 8.2 0 1 0 20 14.5Z"/>',
  camera: '<path d="M4 8.5h3l1.4-2.2h7.2L17 8.5h3a1.6 1.6 0 0 1 1.6 1.6v8.2A1.6 1.6 0 0 1 20 20H4a1.6 1.6 0 0 1-1.6-1.7v-8.2A1.6 1.6 0 0 1 4 8.5Z"/><circle cx="12" cy="14" r="3.5"/>',
  image: '<rect x="3.2" y="4.5" width="17.6" height="15" rx="2.6"/><circle cx="8.6" cy="9.6" r="1.6"/><path d="m4 17.4 4.8-4.6a1.4 1.4 0 0 1 2 0l5.1 4.9"/><path d="m13.9 14.8 1.8-1.7a1.4 1.4 0 0 1 2 0L20 15.3"/>',
  check: '<path d="m5 12.6 4.4 4.4L19 6.8"/>',
  zoom: '<circle cx="10.8" cy="10.8" r="6.2"/><path d="m15.4 15.4 4.6 4.6M10.8 8v5.6M8 10.8h5.6"/>'
};

function uiIcon(name, cls) {
  return '<svg class="' + (cls || 'ui-ico') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (UI_ICONS[name] || '') + '</svg>';
}

function plusIcon(cls) {
  return '<svg class="' + (cls || 'plus-ico') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5.4v13.2M5.4 12h13.2"/></svg>';
}

const TABS = [
  { id: 'products', icon: 'products', label: 'Продукты' },
  { id: 'plan', icon: 'plan', label: 'Меню' },
  { id: 'shop', icon: 'shop', label: 'Покупки' },
  { id: 'fav', icon: 'fav', label: 'Избранное' },
  { id: 'mine', icon: 'book', label: 'Мои рецепты' }
];

function emptyState(emoji, title, text, tab, label) {
  return '<div class="empty">' +
    '<div class="empty-emoji">' + emoji + '</div>' +
    '<div class="empty-title">' + title + '</div>' +
    '<div class="empty-text">' + text + '</div>' +
    (tab ? '<button class="btn btn-block" data-action="tab" data-tab="' + tab + '">' + label + '</button>' : '') +
  '</div>';
}

/* Плитка блюда: если у своего рецепта есть фото — показываем его вместо эмодзи */
function dishEmojiHtml(r, cls) {
  const c = cls || 'dish-emoji';
  const ph = recipePhotoOf(r);
  if (ph) return '<div class="' + c + ' has-photo"><img src="' + ph + '" alt=""></div>';
  return '<div class="' + c + '">' + r.emoji + '</div>';
}

function dishCard(r, opts) {
  opts = opts || {};
  const tags = [];
  if (r.time > 0 && r.time <= 30) tags.push('быстро');
  tags.push(catTag(r.cat));
  if (r.cuisine) tags.push(r.cuisine);
  else if (r.asian) tags.push('азия');
  if (kindOf(r) === 'рыба') tags.push('рыба');
  else if (kindOf(r) === 'веге') tags.push('без мяса');
  const badge = opts.badge ? '<span class="dish-badge">' + esc(opts.badge) + '</span>' : '';
  const t = opts.target
    ? ' data-day="' + opts.target.day + '" data-meal="' + opts.target.meal + '"'
    : '';

  return '<button class="dish" data-action="openDish" data-id="' + r.id + '"' + t + '>' +
    dishEmojiHtml(r) +
    '<div class="dish-body">' +
      '<div class="dish-row"><h3>' + esc(r.title) + '</h3>' + badge + '</div>' +
      '<div class="dish-meta">' + esc(recipeMeta(r)) + '</div>' +
      '<div class="dish-tags">' + tags.map(function (t) { return '<span class="tag">' + t + '</span>'; }).join('') + '</div>' +
    '</div>' +
    '<div class="chev">›</div>' +
  '</button>';
}

function pickCard(r, opts) {
  opts = opts || {};
  const badge = opts.badge ? '<span class="dish-badge">' + esc(opts.badge) + '</span>' : '';
  const sub = opts.sub
    ? '<div class="dish-sub' + (opts.warn ? ' warn' : '') + '">' + esc(opts.sub) + '</div>'
    : '';
  return '<button class="dish" data-action="' + (opts.action || 'pickDish') + '" data-id="' + r.id + '">' +
    dishEmojiHtml(r) +
    '<div class="dish-body">' +
      '<div class="dish-row"><h3>' + esc(r.title) + '</h3>' + badge + '</div>' +
      '<div class="dish-meta">' + esc(recipeMeta(r)) + '</div>' +
      sub +
    '</div>' +
    '<div class="chev">›</div>' +
  '</button>';
}

function slotButton(day, meal) {
  const p = pickerDishes(meal.key);
  let sub;
  if (p.ready.length) {
    sub = p.ready.length + ' ' + plural(p.ready.length, 'вариант', 'варианта', 'вариантов') + ' из ваших продуктов';
  } else if (p.almost.length) {
    sub = 'есть варианты с докупкой';
  } else {
    sub = 'пока нечего предложить';
  }
  return '<button class="slot" data-action="pick" data-day="' + day + '" data-meal="' + meal.key + '">' +
    '<span class="slot-plus" aria-hidden="true">' + plusIcon('slot-plus-ico') + '</span>' +
    '<span class="slot-text"><b>Выбрать блюдо</b><small>' + sub + '</small></span>' +
    '<span class="chev">›</span>' +
  '</button>';
}

function viewProducts() {
  const total = state.products.length;
  const myIng = myRecipeIngredients().filter(function (n) { return !hasProduct(n) && !isExcluded(n); });

  const groups = {};
  state.products.forEach(function (p) {
    const c = catOf(p);
    (groups[c] = groups[c] || []).push(p);
  });

  let html = '';
  html += '<section class="hero"><h1>Что у вас есть?</h1>' +
    '<p>Добавьте продукты из холодильника и шкафа — а потом выберете блюда в меню: завтрак, обед и ужин каждый день.</p></section>';

  html += '<form class="add-row" id="addForm" autocomplete="off">' +
    '<input id="prodInput" data-ac="products" placeholder="Например, курица" aria-autocomplete="list" aria-expanded="false" />' +
    '<button class="add-btn" type="submit" aria-label="Добавить">' + plusIcon('add-plus-ico') + '</button></form>';

  if (myIng.length) {
    html += '<div class="section"><div class="section-head"><span>Из моих рецептов</span><span class="count">' + myIng.length + '</span></div><div class="chips">' +
      myIng.slice(0, 30).map(function (n) {
        return '<button class="chip add" data-action="addProduct" data-name="' + esc(n) + '">+ ' + esc(n) + '</button>';
      }).join('') + '</div></div>';
  }

  if (total) {
    html += '<div class="section"><div class="section-head"><span>В наличии</span><span class="count">' + total + '</span></div>';
    CAT_ORDER.forEach(function (c) {
      const list = groups[c];
      if (!list) return;
      html += '<div class="cat-label">' + c + '</div><div class="chips">' +
        list.map(function (p) {
          return '<span class="chip on">' + esc(p) +
            '<button class="chip-x" data-action="removeProduct" data-name="' + esc(p) + '" aria-label="Убрать">×</button></span>';
        }).join('') + '</div>';
    });
    html += '</div>';
  } else {
    html += '<div class="hint-card"><span>💡</span><p>Начните с 5–7 продуктов: например, курица, фарш, картофель, лук, помидоры и рис.</p></div>';
  }

  html += '<div class="section"><div class="section-head"><span>Исключить продукты</span></div>' +
    '<p class="section-note">Аллергия или просто не любите — блюда с этими продуктами не предложим.</p>' +
    '<form class="add-row small" id="excForm" autocomplete="off">' +
    '<input id="excInput" data-ac="products" placeholder="Что исключить?" aria-autocomplete="list" aria-expanded="false" />' +
    '<button class="add-btn" type="submit" aria-label="Исключить">' + plusIcon('add-plus-ico') + '</button></form>';
  if (state.excluded.length) {
    html += '<div class="chips">' + state.excluded.map(function (p) {
      return '<span class="chip bad">' + esc(p) +
        '<button class="chip-x" data-action="removeExcluded" data-name="' + esc(p) + '" aria-label="Вернуть">×</button></span>';
    }).join('') + '</div>';
  }
  html += '</div>';

  const badRecipes = (state.dislikes || []).map(function (id) { return byId(id); }).filter(Boolean);
  badRenderedSig = badRecipes.map(function (r) { return r.id; }).join(',');
  html += '<div class="section bad-section"><div class="section-head"><span>Рецепты, которые вам не понравились</span>' +
    (badRecipes.length ? '<span class="count">' + badRecipes.length + '</span>' : '') + '</div>';
  if (badRecipes.length) {
    html += '<div class="pick-grid">' +
      badRecipes.map(function (r) { return pickCard(r, { action: 'openBadDish' }); }).join('') +
      '</div>';
  } else {
    html += '<p class="section-note">Пока пусто — блюда, отмеченные «Не нравится», появятся здесь, и их можно будет вернуть.</p>';
  }
  html += '</div>';

  return html;
}

/* Сегодняшний день недели: 0 — понедельник, 6 — воскресенье */
function todayDayIndex() {
  return (new Date().getDay() + 6) % 7;
}

/* Какие дни недели развёрнуты: пока пользователь не настраивал — только сегодняшний */
function planOpenDays() {
  if (Array.isArray(state.planOpen)) {
    return state.planOpen.filter(function (n) { return typeof n === 'number' && n >= 0 && n < DAYS; });
  }
  return [todayDayIndex()];
}

function planWeekTabsHtml(selected) {
  const cur = state.planKey || currentWeekKey();
  const past = Object.keys(state.planWeeks || {})
    .filter(function (k) { return k < cur && planDishCount(state.planWeeks[k]) > 0; })
    .sort();
  const items = past.map(function (k) { return { key: k, label: weekLabel(k) }; });
  items.push({ key: 'current', label: weekLabel(cur), current: true });
  return '<div class="week-tabs" role="tablist" aria-label="Недели меню">' + items.map(function (w) {
    const on = selected === w.key;
    return '<button class="chip week-chip' + (on ? ' on' : '') + (w.current ? ' week-current' : '') + '" data-action="planWeek" data-week="' + esc(w.key) + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + (w.current ? ' aria-current="date"' : '') + '>' +
      esc(w.label) + '</button>';
  }).join('') + '</div>';
}

const DAY_CHEV = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function dayHeadHtml(day, i, count, open, action) {
  return '<button class="day-head" type="button" data-action="' + action + '" data-day="' + i + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
    '<span class="day-label">' + esc(dayName(i)) + '</span>' +
    '<span class="day-sum">' + (count ? count + ' ' + plural(count, 'блюдо', 'блюда', 'блюд') : 'пусто') + '</span>' +
    '<span class="day-chev" aria-hidden="true">' + DAY_CHEV + '</span>' +
    '</button>';
}

function viewPlanHistory(key) {
  const plan = normalizePlan(state.planWeeks[key]);
  const filled = planDishCount(plan);
  const totalSlots = DAYS * MEAL_SLOTS.length;
  let html = '<div class="banner week-history-banner">' +
    '<div class="banner-top"><div><div class="banner-kicker">История меню</div>' +
    '<div class="banner-title">' + esc(weekLabel(key)) + '</div>' +
    '<div class="banner-sub">Выбрано ' + filled + ' из ' + totalSlots + ' приёмов пищи</div></div>' +
    '<div class="ring"><b>' + filled + '</b><span>/ ' + totalSlots + '</span></div></div>' +
    '<div class="bar"><i style="width:' + Math.min(100, filled / totalSlots * 100) + '%"></i></div>' +
    '<div class="banner-note">Так выглядело ваше меню на этой неделе. Прошлые недели доступны только для просмотра — нажмите на блюдо, чтобы открыть рецепт.</div></div>';
  html += '<div class="days days-history">';
  plan.forEach(function (day, i) {
    const open = historyOpen.indexOf(i) !== -1;
    let body = '';
    let dishCnt = 0;
    MEAL_SLOTS.forEach(function (m) {
      const ids = sortIdsByCourse(planSlotArray(day && day[m.key]));
      ids.forEach(function (id) { if (byId(id)) dishCnt++; });
      body += '<div class="meal-label">' + m.label + (ids.length > 1 ? '<span class="meal-count">' + ids.length + '</span>' : '') + '</div>';
      if (!ids.length) {
        body += '<div class="meal-empty">не выбрано</div>';
        return;
      }
      let cards = '';
      ids.forEach(function (id) {
        const r = byId(id);
        if (!r) return;
        cards += dishCard(r, {});
      });
      body += cards ? '<div class="meal-dishes">' + cards + '</div>' : '<div class="meal-empty">не выбрано</div>';
    });
    html += '<div class="day' + (open ? ' open' : '') + '">' +
      dayHeadHtml(day, i, dishCnt, open, 'toggleHistoryDay') +
      '<div class="day-body">' + body + '</div>' +
      '</div>';
  });
  html += '</div>';
  return html;
}

function viewPlan() {
  const cur = state.planKey || currentWeekKey();
  let selected = planViewWeek || 'current';
  if (selected !== 'current' && (!state.planWeeks[selected] || !planDishCount(state.planWeeks[selected]))) { selected = 'current'; historyOpen = []; }
  planViewWeek = selected;
  const tabsHtml = planWeekTabsHtml(selected);
  if (selected !== 'current') return tabsHtml + viewPlanHistory(selected);

  if (!state.products.length) {
    return tabsHtml + emptyState('🧺', 'Пока пусто', 'Добавьте продукты, и мы покажем, какие блюда можно приготовить.', 'products', 'Добавить продукты');
  }

  const filled = filledCount();
  const totalSlots = DAYS * MEAL_SLOTS.length;
  const possible = potentialDays();

  let note;
  if (filled === totalSlots) note = 'Полная неделя собрана — приятной готовки!';
  else if (!possible) note = 'Добавьте продукты или мясо — и появятся блюда для выбора.';
  else if (possible < DAYS) note = 'Продуктов хватает на ' + possible + ' ' + plural(possible, 'день', 'дня', 'дней') + '. Остальные блюда можно выбрать с докупкой — они попадут в «Покупки».';
  else note = 'Нажмите на «Завтрак», «Обед» или «Ужин» и выберите блюдо — в один приём можно добавить несколько, например суп, основное и салат.';

  let html = tabsHtml + '<div class="banner">' +
    '<div class="banner-top"><div><div class="banner-kicker">Меню на неделю</div>' +
    '<div class="banner-title">' + (possible ? 'Хватит на ' + possible + ' ' + plural(possible, 'день', 'дня', 'дней') : 'Пока не из чего собрать') + '</div>' +
    '<div class="banner-sub">Выбрано ' + filled + ' из ' + totalSlots + ' приёмов пищи</div></div>' +
    '<div class="ring"><b>' + possible + '</b><span>/ 7</span></div></div>' +
    '<div class="bar"><i style="width:' + Math.min(100, filled / totalSlots * 100) + '%"></i></div>' +
    '<div class="banner-note">' + note + '</div></div>';

  const openDays = planOpenDays();
  html += '<div class="days">';
  state.plan.forEach(function (day, i) {
    const open = openDays.indexOf(i) !== -1;
    const dayIds = [];
    let body = '';
    MEAL_SLOTS.forEach(function (m) {
      const ids = sortIdsByCourse(slotIds(i, m.key));
      ids.forEach(function (id) { dayIds.push(id); });
      body += '<div class="meal-label">' + m.label +
        (ids.length > 1 ? '<span class="meal-count">' + ids.length + '</span>' : '') + '</div>';
      if (ids.length) {
        let cards = '';
        ids.forEach(function (id) {
          const r = byId(id);
          if (!r) return;
          const inf = info(r);
          const badge = inf.missing.length ? 'докупить ' + inf.missing.length : '';
          cards += dishCard(r, { badge: badge, target: { day: i, meal: m.key } });
        });
        if (cards) {
          body += '<div class="meal-dishes">' + cards +
            '<button class="add-more" data-action="pick" data-day="' + i + '" data-meal="' + m.key + '">' +
            plusIcon('add-more-ico') + 'Добавить ещё</button></div>';
        } else {
          body += slotButton(i, m);
        }
      } else {
        body += slotButton(i, m);
      }
    });

    const dayShop = shopItemsFor(dayIds).filter(function (it) { return !isShopRemoved(it.name); });
    if (dayShop.length) {
      body += '<div class="day-shop">' +
        '<div class="day-shop-head">' + uiIcon('shop', 'day-shop-ico') +
        '<span>Докупить на этот день</span></div>' +
        '<div class="day-shop-list">' +
        dayShop.map(function (it) {
          return '<button class="day-shop-item" type="button" data-action="buyProduct" data-name="' + esc(it.name) + '" ' +
            'aria-label="Купить и добавить в наличие: ' + esc(it.name) + '" title="Купить и добавить в наличие">' +
            '<span class="day-shop-check" aria-hidden="true">' + plusIcon('day-shop-plus') + '</span>' +
            '<b>' + esc(it.name) + '</b>' +
            (it.qty ? '<em>' + esc(it.qty) + '</em>' : '') + '</button>';
        }).join('') +
        '</div></div>';
    }

    const dishCnt = dayIds.filter(function (id) { return !!byId(id); }).length;
    html += '<div class="day' + (open ? ' open' : '') + '">' +
      dayHeadHtml(day, i, dishCnt, open, 'toggleDay') +
      '<div class="day-body">' + body + '</div>' +
      '</div>';
  });
  html += '</div>';

  return html;
}

function shopRowHtml(i) {
  const key = canon(i.name);
  return '<div class="shop-line">' +
    '<button class="shop-item' + (i.bought ? ' done' : '') + '" data-action="shopToggle" data-key="' + esc(key) + '" title="' +
    (i.bought ? 'Вернуть в список покупок' : 'Куплено — добавить в наличие') + '">' +
    '<span class="checkbox">' + (i.bought ? '✓' : '') + '</span>' +
    '<span class="shop-name">' + esc(i.name) + '</span>' +
    '<span class="shop-qty">' + esc(i.qty || (i.manualOnly ? 'вручную' : '')) + '</span>' +
    '</button>' +
    '<button class="shop-del" data-action="removeShopItem" data-name="' + esc(i.name) + '" aria-label="Убрать из списка покупок" title="Убрать из списка покупок">' +
      '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg></button>' +
    '</div>';
}

function viewShop() {
  const items = allShopItems();
  const active = items.filter(function (i) { return !i.bought; });
  const bought = items.filter(function (i) { return i.bought; });

  let html = '<section class="hero small"><h1>Список покупок</h1><p>' +
    (items.length
      ? (active.length
          ? 'Осталось купить: ' + active.length + ' · отметьте купленное — оно появится в «Продуктах»'
          : 'Всё куплено · удалите ненужное из списка кнопкой ×')
      : 'Продукты из меню и ваши покупки — в одном списке') +
    '</p></section>';

  html += '<form class="add-row small shop-add" id="shopForm" autocomplete="off">' +
    '<input id="shopInput" maxlength="60" data-ac="products" placeholder="Что купить? Например, хлеб" aria-autocomplete="list" aria-expanded="false" />' +
    '<button class="add-btn" type="submit" aria-label="Добавить в список покупок">' + plusIcon('add-plus-ico') + '</button></form>';

  if (!items.length) {
    html += '<div class="shop-empty">' +
      '<div class="empty-emoji">🛒</div>' +
      '<div class="empty-title">Список покупок пуст</div>' +
      '<div class="empty-text">Добавьте что-нибудь вручную в поле выше — или выберите блюда в меню, и недостающие продукты появятся здесь автоматически.</div>' +
      '<button class="btn btn-block" data-action="tab" data-tab="plan">К меню</button>' +
      '</div>';
    return html;
  }

  const groups = {};
  active.forEach(function (i) { (groups[i.cat] = groups[i.cat] || []).push(i); });

  CAT_ORDER.forEach(function (c) {
    if (!groups[c]) return;
    html += '<div class="section"><div class="cat-label">' + c + '</div>';
    groups[c].forEach(function (i) { html += shopRowHtml(i); });
    html += '</div>';
  });

  if (bought.length) {
    html += '<div class="section shop-bought"><div class="cat-label">Куплено</div>';
    bought.forEach(function (i) { html += shopRowHtml(i); });
    html += '</div>';
  }

  return html;
}

function viewFav() {
  if (!state.favorites.length) {
    return emptyState('❤️', 'Избранное пусто', 'Нажмите на сердечко в карточке блюда — и оно появится здесь.', 'plan', 'К меню');
  }
  return '<section class="hero small"><h1>Избранное</h1>' +
    '<p>Блюда, которые вы отметили — легко найти и приготовить снова.</p></section>' +
    '<div class="list">' + state.favorites.map(function (id) {
      const r = byId(id);
      return r ? dishCard(r, {}) : '';
    }).join('') + '</div>';
}

/* ---------- «Мои рецепты» ---------- */

function recipeCrossIcon() {
  return '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
}

function myRecipeMatches(r, q) {
  if (!q) return true;
  const nq = norm(q);
  if (norm(r.title).indexOf(nq) !== -1) return true;
  if (norm(r.cat).indexOf(nq) !== -1 || norm(catTag(r.cat)).indexOf(nq) !== -1 || norm(catLabel(r.cat)).indexOf(nq) !== -1) return true;
  return (r.ing || []).some(function (i) { return norm(i.n).indexOf(nq) !== -1; });
}

function myRecipesListHtml() {
  const all = state.myRecipes || [];
  const q = myRecipeSearch.trim();
  const list = all.filter(function (r) { return myRecipeMatches(r, q); });
  if (!list.length) {
    return '<div class="empty small"><div class="empty-emoji">🔍</div>' +
      '<div class="empty-title">Ничего не найдено</div>' +
      '<div class="empty-text">Попробуйте изменить запрос — поиск идёт по названию, категории и ингредиентам.</div></div>';
  }
  return '<div class="list">' + list.map(function (r) { return dishCard(r, {}); }).join('') + '</div>';
}

function recipeScopeIn() {
  return space === 'family' ? '«Наших рецептах»' : '«Моих рецептах»';
}

function viewMyRecipes() {
  const inFamily = space === 'family';
  const all = state.myRecipes || [];
  let html = '<section class="hero small"><h1>' + (inFamily ? 'Наши рецепты' : 'Мои рецепты') + '</h1>' +
    '<p>' + (inFamily
      ? 'Общие рецепты вашей семьи: их видят все участники, они учитываются при подборе блюд (в том числе на завтрак), а недостающие ингредиенты попадают в покупки.'
      : 'Ваши собственные рецепты: они сохраняются в приложении, учитываются при подборе блюд (в том числе на завтрак), а недостающие ингредиенты попадают в покупки.') +
    '</p></section>';

  html += '<button class="btn btn-primary btn-block recipe-add-btn" data-action="openRecipeForm">' + plusIcon('add-plus-ico') + ' Добавить рецепт</button>';

  if (!all.length) {
    html += '<div class="empty small"><div class="empty-emoji">📖</div>' +
      '<div class="empty-title">' + (inFamily ? 'Пока нет общих рецептов' : 'Пока нет своих рецептов') + '</div>' +
      '<div class="empty-text">' + (inFamily
        ? 'Нажмите «Добавить рецепт»: он появится у всех участников семьи. Рецепт участвует в подборе блюд, а его ингредиенты можно добавить в «Продукты».'
        : 'Нажмите «Добавить рецепт»: укажите название, категорию, ингредиенты и способ приготовления. Рецепт появится в подборе блюд, а его ингредиенты можно будет добавить в «Продукты».') +
      '</div></div>';
    return html;
  }

  const shown = all.filter(function (r) { return myRecipeMatches(r, myRecipeSearch); }).length;
  html += '<div class="recipe-search"><input id="mySearch" class="field" type="search" autocomplete="off" spellcheck="false" placeholder="Поиск по названию или ингредиенту" value="' + esc(myRecipeSearch) + '" aria-label="' + (inFamily ? 'Поиск по нашим рецептам' : 'Поиск по моим рецептам') + '" /></div>';
  html += '<div class="section-head"><span>' + (inFamily ? 'Рецепты семьи' : 'Сохранённые рецепты') + '</span><span class="count" id="myCount">' + shown + '</span></div>';
  html += '<div id="myRecipesList" class="recipe-list">' + myRecipesListHtml() + '</div>';
  return html;
}

function renderMyRecipesList() {
  const box = $('#myRecipesList');
  if (!box) return;
  box.innerHTML = myRecipesListHtml();
  const cnt = $('#myCount');
  if (cnt) {
    const q = myRecipeSearch.trim();
    cnt.textContent = String((state.myRecipes || []).filter(function (r) { return myRecipeMatches(r, q); }).length);
  }
}

function ingRowHtml(n, q) {
  return '<div class="ing-row">' +
    '<input class="field ing-n" type="text" maxlength="60" autocomplete="off" data-ac="products" aria-autocomplete="list" aria-expanded="false" placeholder="Ингредиент" value="' + esc(n || '') + '" />' +
    '<input class="field ing-q" type="text" maxlength="30" autocomplete="off" placeholder="Кол-во" value="' + esc(q || '') + '" />' +
    '<button type="button" class="ing-del" data-action="removeIngRow" aria-label="Убрать ингредиент" title="Убрать">' + recipeCrossIcon() + '</button>' +
    '</div>';
}

/* ---------- фото блюда для своих рецептов ----------
   «Добавить фото» → окно выбора (камера / галерея) → предпросмотр:
   ✓ — добавить фото в рецепт, «Заменить» — переснять/выбрать другое, × — закрыть. */

const RECIPE_PHOTO_TARGET_LEN = 130000;

function photoCloseSvg() {
  return '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
}

function recipePhotoFieldHtml(photo) {
  const ph = cleanRecipePhoto(photo);
  if (ph) {
    return '<div class="photo-edit">' +
      '<div class="photo-edit-preview"><img src="' + ph + '" alt="Фото блюда"></div>' +
      '<div class="photo-edit-actions">' +
        '<button type="button" class="btn btn-sm grow" data-action="pickRecipePhoto">' + uiIcon('camera', 'btn-ico') + ' Заменить фото</button>' +
        '<button type="button" class="btn btn-sm" data-action="clearRecipePhoto">' + recipeCrossIcon() + ' Убрать</button>' +
      '</div></div>';
  }
  return '<button type="button" class="photo-add" data-action="pickRecipePhoto">' +
    '<span class="photo-add-ico">' + uiIcon('camera') + '</span>' +
    '<span class="photo-add-text"><b>Добавить фото</b><small>Сфотографируйте готовое блюдо или выберите из галереи</small></span>' +
    '<span class="chev">›</span>' +
  '</button>';
}

function renderRecipePhotoField() {
  const box = $('#recPhotoField');
  const inp = $('#recPhoto');
  if (box) box.innerHTML = recipePhotoFieldHtml(inp ? inp.value : '');
}

function clearRecipePhoto() {
  const inp = $('#recPhoto');
  if (!inp || !inp.value) return;
  inp.value = '';
  renderRecipePhotoField();
  toast('Фото убрано');
}

/* Сжатие снимка в JPEG (data URL), чтобы фото не раздувало память и облако */
function readRecipePhotoFile(file) {
  return new Promise(function (resolve, reject) {
    if (!file || (file.type && !/^image\//i.test(file.type))) { reject(new Error('type')); return; }
    const reader = new FileReader();
    reader.onerror = function () { reject(new Error('read')); };
    reader.onload = function () {
      const img = new Image();
      img.onerror = function () { reject(new Error('decode')); };
      img.onload = function () {
        try {
          const sw = img.naturalWidth || img.width;
          const sh = img.naturalHeight || img.height;
          if (!sw || !sh) { reject(new Error('size')); return; }
          let maxSide = 1200;
          let q = 0.76;
          let out = '';
          for (let attempt = 0; attempt < 9; attempt++) {
            const k = Math.min(1, maxSide / Math.max(sw, sh));
            const w = Math.max(1, Math.round(sw * k));
            const h = Math.max(1, Math.round(sh * k));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) { reject(new Error('canvas')); return; }
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            out = canvas.toDataURL('image/jpeg', q);
            if (out.length <= RECIPE_PHOTO_TARGET_LEN) break;
            if (attempt < 3) q = Math.max(0.56, q - 0.07);
            else { maxSide = Math.max(420, Math.round(maxSide * 0.82)); q = 0.62; }
          }
          if (!/^data:image\/jpeg;base64,/.test(out)) { reject(new Error('encode')); return; }
          if (out.length > RECIPE_PHOTO_MAX_LEN) { reject(new Error('big')); return; }
          resolve(out);
        } catch (e) { reject(e); }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/* Слой фото поверх шторки рецепта: выбор источника, предпросмотр или просмотр крупно */
let photoFlow = null;
let photoLayerSeq = 0;

function showPhotoLayer(html, viewer) {
  const layer = $('#photoLayer');
  if (!layer) return;
  const seq = ++photoLayerSeq;
  layer.innerHTML = html;
  layer.classList.toggle('viewer', !!viewer);
  layer.hidden = false;
  requestAnimationFrame(function () {
    if (seq === photoLayerSeq && layer.innerHTML) layer.classList.add('open');
  });
}

function closePhotoLayer() {
  photoFlow = null;
  const layer = $('#photoLayer');
  if (!layer) return;
  const seq = ++photoLayerSeq;
  layer.classList.remove('open');
  setTimeout(function () {
    if (seq !== photoLayerSeq) return;
    layer.hidden = true;
    layer.innerHTML = '';
    layer.classList.remove('viewer');
  }, 220);
}

function photoChooserHtml() {
  const loading = photoFlow && photoFlow.loading;
  const body = loading
    ? '<div class="photo-loading"><span class="spinner"></span>Обрабатываем фото…</div>'
    : '<button type="button" class="photo-choice" data-action="photoSource" data-source="camera">' +
        '<span class="photo-choice-ico">' + uiIcon('camera') + '</span>' +
        '<span class="photo-choice-text"><b>Камера</b><small>Сфотографировать блюдо прямо сейчас</small></span>' +
        '<span class="chev">›</span></button>' +
      '<button type="button" class="photo-choice" data-action="photoSource" data-source="gallery">' +
        '<span class="photo-choice-ico">' + uiIcon('image') + '</span>' +
        '<span class="photo-choice-text"><b>Галерея</b><small>Выбрать готовое фото из телефона</small></span>' +
        '<span class="chev">›</span></button>';
  return '<div class="backdrop" data-action="photoCancel"></div>' +
    '<div class="sheet photo-sheet">' +
      '<div class="sheet-grab"></div>' +
      '<div class="sheet-head"><div class="sheet-emoji">📷</div>' +
      '<div class="sheet-title"><h2>Добавить фото</h2><div class="dish-meta">Фото увидят все, кому доступен рецепт</div></div>' +
      '<button type="button" class="x" data-action="photoCancel" aria-label="Закрыть">' + photoCloseSvg() + '</button></div>' +
      '<div class="sheet-body">' + body + '</div>' +
    '</div>';
}

function photoPreviewHtml() {
  const ph = cleanRecipePhoto(photoFlow && photoFlow.pending);
  if (!ph) return photoChooserHtml();
  return '<div class="backdrop" data-action="photoCancel"></div>' +
    '<div class="sheet photo-sheet photo-preview-sheet">' +
      '<div class="sheet-grab"></div>' +
      '<div class="sheet-head"><div class="sheet-emoji">🖼️</div>' +
      '<div class="sheet-title"><h2>Фото блюда</h2><div class="dish-meta">Так фото будет видно в рецепте</div></div>' +
      '<button type="button" class="x" data-action="photoCancel" aria-label="Закрыть">' + photoCloseSvg() + '</button></div>' +
      '<div class="sheet-body"><div class="photo-preview"><img src="' + ph + '" alt="Предпросмотр фото блюда"></div></div>' +
      '<div class="sheet-foot photo-preview-foot">' +
        '<button type="button" class="btn photo-x-btn" data-action="photoCancel" aria-label="Закрыть без фото" title="Закрыть без фото">' + photoCloseSvg() + '</button>' +
        '<button type="button" class="btn grow" data-action="photoRetake">' + uiIcon('camera', 'btn-ico') + ' Заменить</button>' +
        '<button type="button" class="btn btn-primary grow" data-action="photoApply" aria-label="Добавить фото">' + uiIcon('check', 'btn-ico') + ' Добавить</button>' +
      '</div>' +
    '</div>';
}

function renderPhotoLayer() {
  if (!photoFlow) return;
  if (photoFlow.mode === 'preview') showPhotoLayer(photoPreviewHtml(), false);
  else if (photoFlow.mode === 'chooser') showPhotoLayer(photoChooserHtml(), false);
}

function openRecipePhotoChooser() {
  photoFlow = { mode: 'chooser', source: '', pending: '', loading: false, token: 0 };
  renderPhotoLayer();
}

function photoChooserPickSource(source) {
  if (!photoFlow) return;
  const src = source === 'gallery' ? 'gallery' : 'camera';
  photoFlow.source = src;
  photoFlow.loading = false;
  const inp = src === 'camera' ? $('#photoInputCamera') : $('#photoInputGallery');
  if (!inp) return;
  inp.value = '';
  inp.click();
}

async function onRecipePhotoInputChange(inp) {
  if (!photoFlow || !inp) return;
  const file = inp.files && inp.files[0];
  if (!file) return;
  const flow = photoFlow;
  const token = ++flow.token;
  flow.loading = true;
  renderPhotoLayer();
  try {
    const dataUrl = await readRecipePhotoFile(file);
    if (photoFlow !== flow || flow.token !== token) return;
    flow.loading = false;
    flow.pending = dataUrl;
    flow.mode = 'preview';
    renderPhotoLayer();
  } catch (err) {
    if (photoFlow !== flow || flow.token !== token) return;
    flow.loading = false;
    renderPhotoLayer();
    toast('Не удалось открыть фото. Попробуйте выбрать другое.');
  }
}

function retakeRecipePhoto() {
  if (!photoFlow || photoFlow.mode !== 'preview') return;
  photoChooserPickSource(photoFlow.source === 'gallery' ? 'gallery' : 'camera');
}

function applyRecipePhoto() {
  if (!photoFlow || photoFlow.mode !== 'preview') return;
  const ph = cleanRecipePhoto(photoFlow.pending);
  if (!ph) return;
  const inp = $('#recPhoto');
  if (!inp) { closePhotoLayer(); return; }
  const had = !!cleanRecipePhoto(inp.value);
  inp.value = ph;
  renderRecipePhotoField();
  closePhotoLayer();
  toast(had ? 'Фото обновлено' : 'Фото добавлено');
}

function viewRecipePhoto(id) {
  const r = byId(id);
  const ph = recipePhotoOf(r);
  if (!ph) return;
  photoFlow = { mode: 'viewer', source: '', pending: '', loading: false, token: 0 };
  showPhotoLayer('<div class="backdrop" data-action="photoCancel"></div>' +
    '<div class="photo-viewer-box">' +
      '<button type="button" class="x photo-viewer-x" data-action="photoCancel" aria-label="Закрыть фото">' + photoCloseSvg() + '</button>' +
      '<img src="' + ph + '" alt="Фото блюда: ' + esc(r.title) + '">' +
    '</div>', true);
}

function openRecipeForm(editId) {
  const editing = editId ? (state.myRecipes || []).filter(function (r) { return r.id === editId; })[0] : null;
  const existingPhoto = editing ? recipePhotoOf(editing) : '';
  const curCat = editing ? editing.cat : '';
  const catChips = [
    { id: 'Основное', label: 'Второе' },
    { id: 'Суп', label: 'Суп' },
    { id: 'Салат', label: 'Салат' },
    { id: 'Завтрак', label: 'Завтрак' },
    { id: 'Выпечка', label: 'Выпечка' },
    { id: 'Закуска', label: 'Закуска' }
  ];
  customRecipeCats().forEach(function (c) { catChips.push({ id: c, label: c }); });
  if (curCat && !catChips.some(function (c) { return c.id === curCat; })) {
    catChips.push({ id: curCat, label: curCat });
  }
  const chipsHtml = catChips.map(function (c) {
    return '<button type="button" class="chip cat-chip rec-cat-chip' + (curCat === c.id ? ' on' : '') + '" data-action="recCat" data-cat="' + esc(c.id) + '">' + esc(c.label) + '</button>';
  }).join('') + '<button type="button" class="chip cat-chip rec-cat-chip" data-action="recCat" data-cat="__custom">+ Своя категория</button>';

  const ingRowsHtml = editing && editing.ing && editing.ing.length
    ? editing.ing.map(function (i) { return ingRowHtml(i.n, i.q); }).join('')
    : ingRowHtml() + ingRowHtml() + ingRowHtml();

  const html = '<div class="backdrop" data-action="close"></div>' +
    '<form class="sheet recipe-form" id="recipeFormSheet" autocomplete="off" novalidate>' +
      '<div class="sheet-grab"></div>' +
      '<div class="sheet-head"><div class="sheet-emoji">' + (editing ? '✏️' : '📝') + '</div>' +
      '<div class="sheet-title"><h2>' + (editing ? 'Изменить рецепт' : 'Новый рецепт') + '</h2>' +
      '<div class="dish-meta">' + (editing ? 'изменения сохранятся в ' + recipeScopeIn() : 'появится в ' + recipeScopeIn() + ' и в подборе блюд') + '</div></div>' +
      '<button type="button" class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
      '<div class="sheet-body recipe-form-body">' +
        '<div class="ai-error" id="recError" hidden></div>' +
        '<input type="hidden" id="recEditId" value="' + esc(editing ? editing.id : '') + '" />' +
        '<label class="field-label" for="recTitle">Название рецепта</label>' +
        '<input class="field" id="recTitle" type="text" maxlength="80" autocomplete="off" placeholder="Например, Бабушкин борщ" value="' + esc(editing ? editing.title : '') + '" />' +

        '<label class="field-label">Фото блюда <span class="opt-label">— по желанию</span></label>' +
        '<input type="hidden" id="recPhoto" value="' + esc(existingPhoto) + '" />' +
        '<div id="recPhotoField" class="photo-field">' + recipePhotoFieldHtml(existingPhoto) + '</div>' +

        '<label class="field-label">Категория</label>' +
        '<input type="hidden" id="recCatValue" value="' + esc(curCat) + '" />' +
        '<div class="chips rec-cat-chips" id="recCatChips">' + chipsHtml + '</div>' +
        '<input class="field rec-cat-custom" id="recCatCustom" type="text" maxlength="30" autocomplete="off" placeholder="Название своей категории" hidden />' +

        '<label class="field-label" for="recTime">Время приготовления, мин <span class="opt-label">— по желанию</span></label>' +
        '<input class="field" id="recTime" type="number" inputmode="numeric" min="1" max="600" step="1" autocomplete="off" placeholder="Например, 30" value="' + esc(editing && editing.time ? String(editing.time) : '') + '" />' +

        '<label class="field-label">Ингредиенты</label>' +
        '<div id="recIngRows">' + ingRowsHtml + '</div>' +
        '<button type="button" class="btn btn-sm recipe-add-ing" data-action="addIngRow">' + plusIcon('add-plus-ico') + ' Добавить ингредиент</button>' +
        '<p class="ai-hint">Пишите продукты так, как они называются у вас на кухне («картофель», «курица», «сыр»): тогда они появятся в «Продуктах», а рецепт будет предлагаться, когда всё есть.</p>' +

        '<label class="field-label" for="recSteps">Способ приготовления</label>' +
        '<textarea class="field" id="recSteps" rows="5" maxlength="4000" placeholder="Опишите шаги — каждый с новой строки">' + esc(editing ? editing.steps.join('\n') : '') + '</textarea>' +
      '</div>' +
      '<div class="sheet-foot">' +
        '<button type="button" class="btn grow" data-action="close">Отмена</button>' +
        '<button type="submit" class="btn btn-primary grow">' + (editing ? 'Сохранить изменения' : 'Сохранить рецепт') + '</button>' +
      '</div>' +
    '</form>';
  showModal(html);
}

function selectRecipeCat(el) {
  const val = el && el.dataset ? (el.dataset.cat || '') : '';
  const hidden = $('#recCatValue');
  if (hidden) hidden.value = val;
  document.querySelectorAll('#recCatChips .rec-cat-chip').forEach(function (c) {
    c.classList.toggle('on', c === el);
  });
  const custom = $('#recCatCustom');
  if (custom) {
    if (val === '__custom') {
      custom.hidden = false;
      custom.focus();
    } else {
      custom.hidden = true;
      custom.value = '';
    }
  }
}

function addIngRow() {
  const box = $('#recIngRows');
  if (!box) return;
  if (box.querySelectorAll('.ing-row').length >= 30) {
    toast('Максимум 30 ингредиентов');
    return;
  }
  box.insertAdjacentHTML('beforeend', ingRowHtml());
  const rows = box.querySelectorAll('.ing-row');
  const inp = rows.length ? rows[rows.length - 1].querySelector('.ing-n') : null;
  if (inp) inp.focus();
}

function removeIngRow(el) {
  const row = el && el.closest ? el.closest('.ing-row') : null;
  if (!row) return;
  const box = $('#recIngRows');
  if (box && box.querySelectorAll('.ing-row').length <= 1) {
    row.querySelectorAll('input').forEach(function (i) { i.value = ''; });
    return;
  }
  row.remove();
}

function setRecipeError(msg) {
  const box = $('#recError');
  if (!box) return;
  if (!msg) { box.hidden = true; box.textContent = ''; return; }
  box.hidden = false;
  box.textContent = msg;
  try { box.scrollIntoView({ block: 'nearest' }); } catch (e) {}
}

function saveMyRecipeForm() {
  const editId = $('#recEditId') ? $('#recEditId').value.trim() : '';
  const titleEl = $('#recTitle');
  const title = titleEl ? titleEl.value.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
  const rawCat = ($('#recCatValue') ? $('#recCatValue').value : '').trim();
  const customEl = $('#recCatCustom');
  const cat = (rawCat === '__custom' ? (customEl ? customEl.value.trim().replace(/\s+/g, ' ').slice(0, 30) : '') : rawCat).trim();
  const timeEl = $('#recTime');
  const timeRaw = timeEl ? timeEl.value.trim() : '';
  const timeNum = timeRaw ? Number(timeRaw.replace(',', '.')) : 0;

  if (!title) {
    setRecipeError('Введите название рецепта.');
    if (titleEl) titleEl.focus();
    return;
  }
  if (!cat) {
    setRecipeError(rawCat === '__custom' ? 'Введите название своей категории.' : 'Выберите категорию рецепта.');
    if (rawCat === '__custom' && customEl) customEl.focus();
    return;
  }
  if (timeRaw && (!isFinite(timeNum) || timeNum < 1 || timeNum > 600)) {
    setRecipeError('Время приготовления — число минут от 1 до 600 (или оставьте поле пустым).');
    if (timeEl) timeEl.focus();
    return;
  }

  const ing = [];
  const seen = {};
  document.querySelectorAll('#recIngRows .ing-row').forEach(function (row) {
    const nEl = row.querySelector('.ing-n');
    const qEl = row.querySelector('.ing-q');
    const n = nEl ? nEl.value.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
    const q = qEl ? qEl.value.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
    if (!n) return;
    const c = canon(n);
    if (seen[c]) return;
    seen[c] = 1;
    ing.push({ n: n, q: q });
  });
  if (!ing.length) {
    setRecipeError('Добавьте хотя бы один ингредиент.');
    const first = document.querySelector('#recIngRows .ing-n');
    if (first) first.focus();
    return;
  }

  const stepsEl = $('#recSteps');
  const steps = (stepsEl ? stepsEl.value : '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 60);
  if (!steps.length) {
    setRecipeError('Опишите способ приготовления — хотя бы один шаг.');
    if (stepsEl) stepsEl.focus();
    return;
  }

  if ((state.myRecipes || []).some(function (r) { return r.id !== editId && norm(r.title) === norm(title); })) {
    setRecipeError('Рецепт с таким названием уже есть в ' + recipeScopeIn() + '.');
    if (titleEl) titleEl.focus();
    return;
  }

  const photoEl = $('#recPhoto');
  const photo = cleanRecipePhoto(photoEl ? photoEl.value : '');

  if (editId) {
    const idx = (state.myRecipes || []).findIndex(function (r) { return r.id === editId; });
    if (idx === -1) {
      closeModal();
      toast('Рецепт не найден');
      render();
      return;
    }
    const prev = state.myRecipes[idx];
    state.myRecipes[idx] = Object.assign({}, prev, {
      title: title,
      emoji: (prev.cat === cat && prev.emoji) ? prev.emoji : myRecipeEmoji(cat),
      photo: photo,
      cat: cat,
      time: timeRaw ? Math.round(timeNum) : 0,
      meals: ['завтрак', 'обед', 'ужин'],
      ing: ing,
      steps: steps,
      mine: true,
      updatedAt: Date.now()
    });
    closeModal();
    save();
    render();
    toast('Рецепт обновлён');
    return;
  }

  const recipe = {
    id: 'my-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    title: title,
    emoji: myRecipeEmoji(cat),
    photo: photo,
    cat: cat,
    time: timeRaw ? Math.round(timeNum) : 0,
    servings: 0,
    kcal: 0,
    meals: ['завтрак', 'обед', 'ужин'],
    ing: ing,
    steps: steps,
    mine: true,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  if (!Array.isArray(state.myRecipes)) state.myRecipes = [];
  state.myRecipes.unshift(recipe);
  if (state.myRecipes.length > 200) state.myRecipes.length = 200;
  closeModal();
  activeTab = 'mine';
  state.tab = 'mine';
  save();
  render();
  toast('Рецепт сохранён');
}

function openRemoveRecipeConfirm(id) {
  const r = byId(id);
  if (!r || !r.mine) return;
  const html = '<div class="backdrop" data-action="close"></div><div class="sheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">🗑️</div>' +
    '<div class="sheet-title"><h2>Удалить рецепт?</h2><div class="dish-meta">' + esc(r.title) + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body"><p class="ai-lead">Рецепт исчезнет из раздела ' + (space === 'family' ? '«Наши рецепты» (у всех участников семьи)' : '«Мои рецепты»') + ' и из подбора блюд. Если он стоит в меню, блюдо уберётся из меню.</p></div>' +
    '<div class="sheet-foot">' +
      '<button class="btn grow" data-action="close">Оставить</button>' +
      '<button class="btn btn-danger grow" data-action="removeMyRecipe" data-id="' + esc(id) + '">Удалить</button>' +
    '</div></div>';
  showModal(html);
}

function removeMyRecipe(id) {
  const before = (state.myRecipes || []).length;
  state.myRecipes = (state.myRecipes || []).filter(function (r) { return r.id !== id; });
  if (state.myRecipes.length === before) { closeModal(); return; }
  /* надгробие, чтобы удаление применилось и у других участников/устройств */
  state.myRecipesRemoved = cleanRecipeTombstones((state.myRecipesRemoved || []).concat([{ id: id, at: Date.now() }]));
  cleanPlan();
  closeModal();
  save();
  render();
  toast('Рецепт удалён');
}

/* ---------- модальное окно ---------- */

function showModal(html) {
  if (photoFlow) closePhotoLayer();
  const m = $('#modal');
  const seq = ++modalSeq;
  m.innerHTML = html;
  m.hidden = false;
  requestAnimationFrame(function () {
    if (seq === modalSeq && !m.hidden) m.classList.add('open');
  });
}

function closeModal() {
  if (photoFlow) closePhotoLayer();
  modalSeq++;
  const m = $('#modal');
  m.classList.remove('open');
  openId = null;
  openTarget = null;
  pendingAIGenerate = false;
  setTimeout(function () {
    if (!m.classList.contains('open')) { m.hidden = true; m.innerHTML = ''; }
  }, 220);
}

/* Свайп вниз по «ручке» или шапке шторки закрывает её (фон при этом не листается) */
(function initSheetSwipe() {
  const modal = $('#modal');
  let drag = null;

  function onStart(e) {
    if (e.touches.length !== 1) return;
    const target = e.target;
    if (!target || !target.closest) return;
    const grab = target.closest('.sheet-grab');
    const head = target.closest('.sheet-head');
    if (!grab && !head) return;
    if (head && target.closest('button, a, input, select, textarea')) return;
    const sheet = target.closest('.sheet');
    if (!sheet) return;
    const t = e.touches[0];
    drag = { x: t.clientX, y: t.clientY, lastY: t.clientY, lastT: Date.now(), vy: 0, dy: 0, dragging: false, sheet: sheet };
  }

  function onMove(e) {
    if (!drag || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - drag.x;
    const dy = t.clientY - drag.y;
    if (!drag.dragging) {
      if (dy > 6 && dy > Math.abs(dx) * 1.2) {
        drag.dragging = true;
        drag.sheet.classList.add('dragging');
        drag.sheet.style.transition = 'none';
      } else if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        drag = null; /* горизонтальный жест — не мешаем */
        return;
      } else {
        return;
      }
    }
    if (e.cancelable) e.preventDefault();
    const now = Date.now();
    const dt = now - drag.lastT;
    if (dt > 0) drag.vy = (t.clientY - drag.lastY) / dt;
    drag.lastY = t.clientY;
    drag.lastT = now;
    drag.dy = Math.max(0, dy);
    const h = drag.sheet.offsetHeight || 520;
    drag.sheet.style.transform = 'translateY(' + drag.dy + 'px)';
    drag.sheet.style.opacity = String(Math.max(0.35, 1 - drag.dy / (h * 1.4)));
  }

  function onEnd() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.dragging) return;
    const sheet = d.sheet;
    const h = sheet.offsetHeight || 520;
    sheet.classList.remove('dragging');
    const fast = d.vy > 0.6 && d.dy > 24;
    const far = d.dy > Math.min(140, h * 0.28);
    if (fast || far) {
      sheet.style.transition = 'transform .2s cubic-bezier(.4, 0, 1, 1), opacity .2s';
      sheet.style.transform = 'translateY(' + (h + 60) + 'px)';
      sheet.style.opacity = '0';
      closeModal();
    } else {
      sheet.style.transform = '';
      sheet.style.opacity = '';
      sheet.style.transition = '';
    }
  }

  modal.addEventListener('touchstart', onStart, { passive: true });
  modal.addEventListener('touchmove', onMove, { passive: false });
  modal.addEventListener('touchend', onEnd);
  modal.addEventListener('touchcancel', onEnd);
})();

function openDish(id, target, fromBad) {
  const r = byId(id);
  if (!r) return;
  openId = id;
  openTarget = target || null;

  const inf = info(r);
  const fav = state.favorites.indexOf(id) !== -1;
  const bad = state.dislikes.indexOf(id) !== -1;
  const slot = slotOf(id);
  const targetIds = openTarget ? slotIds(openTarget.day, openTarget.meal) : [];
  const inTarget = openTarget ? targetIds.indexOf(id) !== -1 : false;

  const ingHtml = r.ing.map(function (i) {
    const have = i.opt || isStaple(i.n) || hasProduct(i.n);
    return '<li class="' + (have ? 'have' : 'miss') + '">' +
      '<span class="mark">' + (have ? '✓' : '🛒') + '</span>' +
      '<span class="ing-name">' + esc(i.n) + (i.opt ? ' <em>по желанию</em>' : '') + '</span>' +
      '<span class="ing-q">' + esc(i.q || '') + '</span></li>';
  }).join('');

  const stepsHtml = r.steps.map(function (s, i) {
    return '<li><span class="num">' + (i + 1) + '</span><p>' + esc(s) + '</p></li>';
  }).join('');

  let foot;
  if (fromBad && bad) {
    /* Рецепт открыт из «Рецепты, которые вам не понравились»: только возврат, без лайка и добавления */
    foot = '<button class="btn btn-primary grow" data-action="restore" data-id="' + id + '">Вернуть в рецепты</button>';
  } else {
    foot = '<button class="btn icon-btn' + (fav ? ' active' : '') + '" data-action="fav" data-id="' + id + '" aria-label="В избранное">' + uiIcon(fav ? 'favFill' : 'fav', 'btn-ico') + '</button>' +
      '<button class="btn' + (bad ? ' active' : '') + '" data-action="bad" data-id="' + id + '">' + uiIcon('bad', 'btn-ico') + (bad ? ' Вернуть в подбор' : ' Не нравится') + '</button>';

    if (openTarget) {
      if (inTarget) {
        foot += '<button class="btn grow" data-action="removeSlot" data-day="' + openTarget.day + '" data-meal="' + openTarget.meal + '" data-id="' + id + '">Убрать из меню</button>';
      } else {
        foot += '<button class="btn btn-primary grow" data-action="addToSlot" data-day="' + openTarget.day + '" data-meal="' + openTarget.meal + '">Добавить</button>';
      }
    } else if (slot) {
      foot += '<button class="btn grow" data-action="removeFromPlan" data-id="' + id + '">Убрать из меню</button>';
    } else {
      foot += '<button class="btn btn-primary grow" data-action="chooseSlot" data-id="' + id + '">В меню</button>';
    }
  }

  const targetNames = targetIds.map(function (x) {
    const rr = byId(x);
    return rr ? rr.title : '';
  }).filter(Boolean);
  const kind = kindOf(r);
  const kindTag = kind === 'мясо' ? 'с мясом' : (kind === 'рыба' ? 'с рыбой' : 'без мяса');
  const targetNote = openTarget
    ? '<div class="target-note">' + (inTarget
        ? 'Это блюдо уже в меню: ' + esc(dayName(openTarget.day)) + ' · ' + mealLabel(openTarget.meal)
        : 'Добавляем: ' + esc(dayName(openTarget.day)) + ' · ' + mealLabel(openTarget.meal) +
          (targetNames.length ? ' · в приёме уже: ' + esc(targetNames.join(', ')) : '')) + '</div>'
    : '';

  const photo = recipePhotoOf(r);
  const html = '<div class="backdrop" data-action="close"></div><div class="sheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">' + r.emoji + '</div>' +
    '<div class="sheet-title"><h2>' + esc(r.title) + '</h2>' +
    '<div class="dish-meta">' + esc(recipeMeta(r)) + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body">' +
    (photo
      ? '<button type="button" class="dish-photo" data-action="viewPhoto" data-id="' + esc(id) + '" aria-label="Открыть фото блюда крупнее">' +
          '<img src="' + photo + '" alt="Фото блюда: ' + esc(r.title) + '">' +
          '<span class="dish-photo-hint">' + uiIcon('zoom') + ' увеличить</span>' +
        '</button>'
      : '') +
    '<div class="pills"><span class="tag">' + esc(catTag(r.cat)) + '</span>' +
    (r.cuisine ? '<span class="tag">' + esc(r.cuisine) + '</span>' : (r.asian ? '<span class="tag">азия</span>' : '')) +
    (isHalal(r) ? '<span class="tag">халяль</span>' : '') +
    (r.time <= 30 ? '<span class="tag">быстро</span>' : '') +
    '<span class="tag' + (kind === 'веге' ? ' ok' : '') + '">' + kindTag + '</span>' +
    (inf.missing.length
      ? '<span class="tag warn">докупить ' + inf.missing.length + '</span>'
      : '<span class="tag ok">всё есть</span>') + '</div>' +
    targetNote +
    '<h4>Ингредиенты</h4><ul class="ing-list">' + ingHtml + '</ul>' +
    '<h4>Как готовить</h4><ol class="step-list">' + stepsHtml + '</ol>' +
    (r.src ? '<p class="dish-source">Рецепт пересказан по материалам <a href="' + esc(r.src) + '" target="_blank" rel="noopener">gastronom.ru</a></p>' : '') +
    (r.mine
      ? '<div class="recipe-actions">' +
          '<button type="button" class="btn btn-sm grow" data-action="editRecipe" data-id="' + esc(id) + '">' + uiIcon('edit', 'btn-ico') + ' Изменить</button>' +
          '<button type="button" class="btn btn-sm btn-danger grow" data-action="removeMyRecipeAsk" data-id="' + esc(id) + '">' + uiIcon('trash', 'btn-ico') + ' Удалить</button>' +
        '</div>'
      : '') +
    '</div>' +
    '<div class="sheet-foot">' + foot + '</div>' +
  '</div>';

  showModal(html);
}

function openSlotChooser(id) {
  const r = byId(id);
  if (!r) return;
  openId = null;
  openTarget = null;

  let html = '<div class="backdrop" data-action="close"></div><div class="sheet">' +
    '<div class="sheet-grab"></div>' +
    '<div class="sheet-head"><div class="sheet-emoji">' + r.emoji + '</div>' +
    '<div class="sheet-title"><h2>Куда добавить?</h2><div class="dish-meta">' + esc(r.title) + '</div></div>' +
    '<button class="x" data-action="close" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sheet-body"><div class="slot-list">';

  for (let d = 0; d < DAYS; d++) {
    MEAL_SLOTS.forEach(function (m) {
      const curIds = slotIds(d, m.key);
      const curNames = curIds.map(function (x) {
        const rr = byId(x);
        return rr ? rr.title : '';
      }).filter(Boolean);
      const already = curIds.indexOf(id) !== -1;
      const summary = already ? 'уже в меню' : (curNames.length ? 'в меню: ' + curNames.join(', ') : 'свободно');
      html += '<button class="slot-row' + (already ? ' already' : '') + '" data-action="assignSlot" data-day="' + d + '" data-meal="' + m.key + '" data-id="' + id + '">' +
        '<span class="slot-day">' + esc(dayName(d)) + '</span>' +
        '<span class="slot-meal">' + m.label + '</span>' +
        '<span class="slot-cur">' + esc(summary) + '</span>' +
        '</button>';
    });
  }

  html += '</div></div></div>';
  showModal(html);
}

/* ---------- экран выбора блюда для слота ---------- */

function openPicker(day, meal) {
  if (aiAbort) { const a = aiAbort; aiAbort = null; try { a.abort(); } catch (e) {} }
  picker = { day: day, meal: meal, cat: 'all', filter: 'all', query: '', ai: [], aiLoading: false, aiError: '' };
  renderPicker();
  const el = $('#picker');
  el.hidden = false;
  requestAnimationFrame(function () {
    if (picker) el.classList.add('open');
  });
}

function closePicker() {
  picker = null;
  if (aiAbort) { const a = aiAbort; aiAbort = null; try { a.abort(); } catch (e) {} }
  const el = $('#picker');
  el.classList.remove('open');
  setTimeout(function () {
    if (!el.classList.contains('open')) { el.hidden = true; el.innerHTML = ''; }
  }, 300);
}

/* Порядок категорий для подсказок: сначала то, чего ещё нет в приёме пищи
   (суп → второе → салат → выпечка → завтрак), уже выбранные категории — в конце */
function suggestionCatOrder(day, meal) {
  const present = {};
  slotIds(day, meal).forEach(function (id) {
    const r = byId(id);
    if (r) present[r.cat || 'Основное'] = true;
  });
  const missing = [];
  const have = [];
  SUGGEST_ORDER.forEach(function (c) {
    (present[c] ? have : missing).push(c);
  });
  return missing.concat(have);
}

function pickerGroups(list, catOrder) {
  const map = {};
  list.forEach(function (x) {
    const c = x.r.cat || 'Основное';
    (map[c] = map[c] || []).push(x);
  });
  const order = (catOrder || []).slice();
  Object.keys(map).forEach(function (c) { if (order.indexOf(c) === -1) order.push(c); });
  return order.filter(function (c) { return map[c] && map[c].length; }).map(function (c) {
    return { cat: c, label: catLabel(c), items: map[c] };
  });
}

function pickerSearchBoxHtml() {
  const q = picker.query || '';
  return '<div class="pick-search">' +
    '<svg class="pick-search-ico" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12.8 12.8L17 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
    '<input id="pickSearch" type="text" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Поиск по всем блюдам" aria-label="Поиск по всем блюдам" value="' + esc(q) + '" />' +
    '<button type="button" id="pickSearchClear" class="pick-search-clear" data-action="pickSearchClear" aria-label="Очистить поиск"' + (q ? '' : ' hidden') + '>×</button>' +
    '</div>';
}

/* Поиск по ВСЕМ блюдам (любой приём пищи, независимо от того, хватает ли продуктов) */
function pickerSearchHtml(query) {
  const q = String(query || '').trim();
  const nq = norm(q);
  const tokens = nq.split(' ').filter(Boolean);
  const scored = [];
  pool().forEach(function (r) {
    const titleN = norm(r.title || '');
    const ingN = norm((r.ing || []).map(function (i) { return i.n; }).join(' '));
    const extraN = norm(r.cat || '') + ' ' + norm(r.cuisine || '');
    const hay = titleN + ' ' + ingN + ' ' + extraN;
    if (!tokens.every(function (t) { return hay.indexOf(t) !== -1; })) return;
    let score = 0;
    if (titleN.indexOf(nq) === 0) score += 5;
    else if (titleN.indexOf(nq) !== -1) score += 4;
    if (ingN.indexOf(nq) !== -1) score += 2;
    if (extraN.indexOf(nq) !== -1) score += 1;
    scored.push(Object.assign({ r: r, _score: score }, info(r)));
  });
  scored.sort(function (a, b) {
    return b._score - a._score || (b.cookable ? 1 : 0) - (a.cookable ? 1 : 0) || a.r.time - b.r.time;
  });
  let h = '<div class="pick-search-note">Поиск идёт по всем рецептам, независимо от ваших продуктов и приёма пищи.</div>' +
    '<div class="section-head"><span>Найдено блюд</span><span class="count">' + scored.length + '</span></div>';
  if (!scored.length) {
    return h + '<div class="pick-empty">По запросу «' + esc(q) + '» ничего не нашлось. Попробуйте другое название или ингредиент.</div>';
  }
  h += '<div class="pick-grid">' + scored.map(function (x) {
    let opts;
    if (x.cookable) {
      const s = slotOf(x.r.id);
      opts = { sub: s ? 'сейчас в меню: ' + dayName(s.day) + ' · ' + mealLabel(s.meal) : 'всё есть' };
    } else {
      opts = { badge: 'докупить ' + x.missing.length, warn: true, sub: 'не хватает: ' + x.missing.map(function (m) { return m.n; }).join(', ') };
    }
    return pickCard(x.r, opts);
  }).join('') + '</div>';
  return h;
}

function pickerBodyHtml() {
  prunePickerAI();
  const query = String(picker.query || '').trim();
  if (query) return pickerSearchHtml(query);
  const meal = picker.meal;
  const curIds = slotIds(picker.day, meal);
  const p = pickerDishes(meal);

  const notInSlot = function (x) { return curIds.indexOf(x.r.id) === -1; };
  const readyAll = p.ready.filter(notInSlot);
  const almostAll = p.almost.filter(notInSlot);
  const all = readyAll.concat(almostAll);

  const counts = {};
  all.forEach(function (x) {
    const c = x.r.cat || 'Основное';
    counts[c] = (counts[c] || 0) + 1;
  });
  const catOrder = suggestionCatOrder(picker.day, meal);
  const orderedCats = catOrder.concat(Object.keys(counts).filter(function (c) { return catOrder.indexOf(c) === -1; }));

  let activeCat = picker.cat || 'all';
  if (activeCat !== 'all' && !counts[activeCat]) activeCat = 'all';
  picker.cat = activeCat;

  /* Подборки: свои/наши рецепты, кухни мира и «Халяль».
     Фильтры работают вместе с категорией блюда (например, Супы + Халяль). */
  const mineLabel = space === 'family' ? 'Из наших рецептов' : 'Из моих рецептов';
  const filterMap = {};
  const mineCount = all.filter(function (x) { return x.r.mine; }).length;
  if (mineCount) filterMap.mine = { id: 'mine', label: mineLabel, count: mineCount, test: function (x) { return !!x.r.mine; } };
  const cuisineCounts = {};
  let asianCount = 0;
  let halalCount = 0;
  all.forEach(function (x) {
    if (x.r.cuisine) cuisineCounts[x.r.cuisine] = (cuisineCounts[x.r.cuisine] || 0) + 1;
    if (x.r.asian) asianCount++;
    if (isHalal(x.r)) halalCount++;
  });
  const unknownCuisines = Object.keys(cuisineCounts)
    .filter(function (c) { return CUISINE_ORDER.indexOf(c) === -1; })
    .sort();
  CUISINE_ORDER.concat(unknownCuisines).forEach(function (c) {
    if (!cuisineCounts[c]) return;
    filterMap[c] = { id: c, label: cuisineChipLabel(c), count: cuisineCounts[c], test: function (x) { return x.r.cuisine === c; } };
  });
  if (halalCount) filterMap.halal = { id: 'halal', label: 'Халяль', count: halalCount, test: function (x) { return isHalal(x.r); } };
  if (asianCount) filterMap.asian = { id: 'asian', label: 'Азиатские', count: asianCount, test: function (x) { return !!x.r.asian; } };
  const filterOrder = [
    'mine', 'итальянская кухня', 'татарская кухня', 'halal', 'грузинская кухня', 'французская кухня', 'баварская кухня',
    'русская кухня', 'осетинская кухня', 'венгерская кухня', 'белорусская кухня', 'еврейская кухня',
    'узбекская кухня', 'азербайджанская кухня', 'казахская кухня', 'турецкая кухня', 'кавказская кухня', 'индийская кухня',
    'марокканская кухня', 'ближневосточная кухня',
    'греческая кухня', 'тайская кухня', 'американская кухня', 'гавайская кухня', 'asian'
  ];
  Object.keys(filterMap).forEach(function (id) { if (filterOrder.indexOf(id) === -1) filterOrder.push(id); });
  const filters = filterOrder.filter(function (id) { return !!filterMap[id]; }).map(function (id) { return filterMap[id]; });

  let activeFilter = picker.filter || 'all';
  if (activeFilter !== 'all' && filters.every(function (f) { return f.id !== activeFilter; })) activeFilter = 'all';
  picker.filter = activeFilter;
  const filterDef = filters.filter(function (f) { return f.id === activeFilter; })[0] || null;

  const inCat = function (x) { return activeCat === 'all' || (x.r.cat || 'Основное') === activeCat; };
  const inFilter = function (x) { return !filterDef || filterDef.test(x); };
  const ready = readyAll.filter(inCat).filter(inFilter);
  const almost = almostAll.filter(inCat).filter(inFilter);

  let catsHtml = '<button class="chip cat-chip' + (activeCat === 'all' ? ' on' : '') + '" data-action="pickCat" data-cat="all" aria-pressed="' + (activeCat === 'all' ? 'true' : 'false') + '">Все<span class="cat-n">' + all.length + '</span></button>';
  orderedCats.forEach(function (c) {
    if (!counts[c]) return;
    catsHtml += '<button class="chip cat-chip' + (activeCat === c ? ' on' : '') + '" data-action="pickCat" data-cat="' + esc(c) + '" aria-pressed="' + (activeCat === c ? 'true' : 'false') + '">' +
      esc(catLabel(c)) + '<span class="cat-n">' + counts[c] + '</span></button>';
  });

  let filtersHtml = '';
  if (filters.length) {
    filtersHtml = '<div class="filter-tabs" role="group" aria-label="Подборки блюд">' +
      filters.map(function (f) {
        const on = activeFilter === f.id;
        return '<button class="chip filter-chip' + (on ? ' on' : '') + '" data-action="pickFilter" data-filter="' + esc(f.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
          esc(f.label) + '<span class="cat-n">' + f.count + '</span></button>';
      }).join('') + '</div>';
  }
  const halalNote = activeFilter === 'halal'
    ? '<div class="filter-note">Халяль: без свинины, алкоголя и продуктов из спорного мяса. Мясо и птицу берите халяльные.</div>'
    : '';
  const loadingNote = packsPending() ? '<div class="pack-loading">Загружаем ещё рецепты…</div>' : '';

  function gridHtml(list, makeOpts) {
    let h = '';
    pickerGroups(list, orderedCats).forEach(function (g) {
      h += '<div class="pick-group"><span>' + esc(g.label) + '</span><span class="pick-group-n">' + g.items.length + '</span></div>' +
        '<div class="pick-grid">' +
        g.items.map(function (x) { return pickCard(x.r, makeOpts(x)); }).join('') +
        '</div>';
    });
    return h;
  }

  function readyOpts(x) {
    const s = slotOf(x.r.id);
    return { sub: s ? 'сейчас в меню: ' + dayName(s.day) + ' · ' + mealLabel(s.meal) : '' };
  }

  function almostOpts(x) {
    return {
      badge: 'докупить ' + x.missing.length,
      warn: true,
      sub: 'не хватает: ' + x.missing.map(function (m) { return m.n; }).join(', ')
    };
  }

  let html = '<div class="plan-tools">' +
    '<button class="chip toggle' + (state.onlyQuick ? ' on' : '') + '" data-action="quick">⚡ до 30 мин</button>' +
    '<span class="picker-note">можно несколько блюд</span></div>' +
    '<div class="cat-tabs" role="tablist" aria-label="Категории блюд">' + catsHtml + '</div>' +
    filtersHtml + halalNote + loadingNote;

  const anyFilter = activeCat !== 'all' || activeFilter !== 'all';
  let readyEmpty;
  if (!anyFilter) {
    readyEmpty = 'Из ваших продуктов сейчас нет готовых блюд на ' + mealLabel(meal).toLowerCase() + (curIds.length ? ' — других вариантов не осталось.' : '. Посмотрите варианты с докупкой ниже.');
  } else if (activeFilter === 'all') {
    readyEmpty = 'В категории «' + catLabel(activeCat) + '» сейчас нет готовых блюд. Выберите другую категорию или посмотрите варианты с докупкой ниже.';
  } else if (activeCat === 'all' && activeFilter === 'mine') {
    readyEmpty = (space === 'family' ? 'В наших рецептах' : 'В ваших рецептах') + ' сейчас нет готовых блюд на ' + mealLabel(meal).toLowerCase() + '. Посмотрите варианты с докупкой ниже.';
  } else if (activeCat === 'all') {
    readyEmpty = 'В подборке «' + filterDef.label + '» сейчас нет готовых блюд на ' + mealLabel(meal).toLowerCase() + '. Посмотрите варианты с докупкой ниже.';
  } else {
    readyEmpty = 'Среди «' + catLabel(activeCat) + '» в подборке «' + filterDef.label + '» сейчас нет готовых блюд. Измените фильтр или посмотрите варианты с докупкой ниже.';
  }

  html += '<div class="section-head"><span>Можно приготовить сейчас</span><span class="count">' + ready.length + '</span></div>';
  if (ready.length) {
    html += gridHtml(ready, readyOpts);
  } else {
    html += '<div class="pick-empty">' + esc(readyEmpty) + '</div>';
  }

  html += '<div class="section-head pick-second"><span>Докупить — и приготовить</span><span class="count">' + almost.length + '</span></div>';
  if (almost.length) {
    html += gridHtml(almost, almostOpts);
  } else {
    html += '<div class="pick-empty">' + (!anyFilter
      ? 'Нет блюд, для которых не хватало бы 1–2 продуктов.'
      : 'В выбранном фильтре нет блюд с докупкой 1–2 продуктов.') +
      '</div>';
  }

  html += aiBoxHtml();
  return html;
}

function updatePickerResults() {
  if (!picker) return;
  const el = $('#picker');
  const body = el.querySelector('.picker-body');
  if (!body) return;
  body.innerHTML = pickerBodyHtml();
  body.scrollTop = 0;
  const clearBtn = $('#pickSearchClear');
  if (clearBtn) clearBtn.hidden = !String(picker.query || '').trim();
}

function renderPicker() {
  if (!picker) return;
  prunePickerAI();
  const el = $('#picker');
  const prevBody = el.querySelector('.picker-body');
  const prevScroll = prevBody ? prevBody.scrollTop : null;
  /* запоминаем, докуда долистаны строки категорий и подборок, чтобы после
     перерисовки они не прыгали обратно к первому пункту */
  const prevCatTabs = el.querySelector('.cat-tabs');
  const prevCatScroll = prevCatTabs ? prevCatTabs.scrollLeft : 0;
  const prevFilterTabs = el.querySelector('.filter-tabs');
  const prevFilterScroll = prevFilterTabs ? prevFilterTabs.scrollLeft : 0;
  const active = document.activeElement;
  const searchFocused = !!(active && active.id === 'pickSearch');
  const selStart = searchFocused ? active.selectionStart : null;
  const selEnd = searchFocused ? active.selectionEnd : null;
  const meal = picker.meal;
  const curIds = slotIds(picker.day, meal);
  const bodyHtml = pickerBodyHtml();
  el.innerHTML = '<div class="picker-head">' +
    '<button class="back" data-action="closePicker" aria-label="Назад">‹</button>' +
    '<div class="picker-titles"><div class="picker-kicker">' + esc(dayName(picker.day)) + ' · ' + mealLabel(meal) + '</div>' +
    '<div class="picker-title">' + (curIds.length ? 'Добавить ещё блюдо' : 'Выберите блюдо') + '</div></div></div>' +
    pickerSearchBoxHtml() +
    '<div class="picker-body">' + bodyHtml + '</div>';
  const newBody = el.querySelector('.picker-body');
  if (newBody) {
    if (prevScroll !== null && !searchFocused) newBody.scrollTop = prevScroll;
    else newBody.scrollTop = 0;
  }
  const newCatTabs = el.querySelector('.cat-tabs');
  if (newCatTabs && prevCatScroll) newCatTabs.scrollLeft = prevCatScroll;
  const newFilterTabs = el.querySelector('.filter-tabs');
  if (newFilterTabs && prevFilterScroll) newFilterTabs.scrollLeft = prevFilterScroll;
  const clearBtn = $('#pickSearchClear');
  if (clearBtn) clearBtn.hidden = !String(picker.query || '').trim();
  if (searchFocused) {
    const inp = $('#pickSearch');
    if (inp) {
      inp.focus();
      try { inp.setSelectionRange(selStart, selEnd); } catch (e) {}
    }
  }
}

/* Колесо мыши над строками категорий и подборок листает их по горизонтали */
document.addEventListener('wheel', function (e) {
  const row = e.target && e.target.closest ? e.target.closest('.cat-tabs, .filter-tabs') : null;
  if (!row) return;
  if (row.scrollWidth <= row.clientWidth + 1) return;
  const dx = e.deltaX || 0;
  const dy = e.deltaY || 0;
  let delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
  if (!delta) return;
  if (e.deltaMode === 1) delta *= 32;
  else if (e.deltaMode === 2) delta *= row.clientWidth;
  const before = row.scrollLeft;
  row.scrollLeft = before + delta;
  if (row.scrollLeft !== before) e.preventDefault();
}, { passive: false });

/* ---------- рендер ---------- */

function tabLabel(t) {
  if (t.id === 'mine') return space === 'family' ? 'Наши рецепты' : 'Мои рецепты';
  return t.label;
}

function renderTabs() {
  $('#tabbar').innerHTML = TABS.map(function (t) {
    return '<button class="tab' + (activeTab === t.id ? ' active' : '') + '" data-action="tab" data-tab="' + t.id + '">' +
      '<span class="ico">' + uiIcon(t.icon, 'tab-ico') + '</span><span class="tab-label">' + tabLabel(t) + '</span></button>';
  }).join('');
}

function renderHeader() {
  const badge = $('#headerBadge');
  if (!badge) return;
  if (space === 'family' && !(fam && fam.info)) {
    badge.textContent = '';
    return;
  }
  const ready = state.products.length ? readyDishCount() : 0;
  badge.textContent = ready ? ready + ' ' + plural(ready, 'блюдо', 'блюда', 'блюд') : '';
}

function render() {
  if (acState) acClose();
  renderSpaceBar();
  const appEl = document.querySelector('.app');
  if (appEl) appEl.classList.toggle('no-topbar', activeTab === 'plan');
  if (space === 'family' && !(fam && fam.info)) {
    if (appEl) appEl.classList.remove('no-topbar');
    renderFamilyOnboarding();
    return;
  }
  if (activeTab !== 'plan') { planViewWeek = 'current'; historyOpen = []; }
  if (ensurePlanWeek(state)) {
    planViewWeek = 'current';
    historyOpen = [];
    save();
  }
  const screen = $('#screen');
  if (TABS.every(function (t) { return t.id !== activeTab; })) {
    activeTab = space === 'family' ? 'plan' : 'products';
  }
  if (appEl) appEl.classList.toggle('no-topbar', activeTab === 'plan');
  let html = '';

  if (activeTab === 'products') html = viewProducts();
  else if (activeTab === 'plan') html = viewPlan();
  else if (activeTab === 'shop') html = viewShop();
  else if (activeTab === 'fav') html = viewFav();
  else if (activeTab === 'mine') html = viewMyRecipes();
  else html = viewProducts();

  screen.innerHTML = html;
  if (lastTab !== activeTab) { screen.scrollTop = 0; lastTab = activeTab; }
  if (activeTab === 'plan') {
    const onWeek = screen.querySelector('.week-chip.on');
    if (onWeek && onWeek.parentNode) {
      onWeek.parentNode.scrollLeft = Math.max(0, onWeek.offsetLeft - 16);
    }
  }
  renderTabs();
  renderHeader();
}

/* ---------- события ---------- */

document.addEventListener('click', function (e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;

  if (a === 'tab') {
    setTab(el.dataset.tab);
  } else if (a === 'planWeek') {
    const w = el.dataset.week || 'current';
    planViewWeek = (w === 'current' || (state.planWeeks && state.planWeeks[w])) ? w : 'current';
    historyOpen = [];
    render();
    const sc = $('#screen');
    if (sc) sc.scrollTop = 0;
  } else if (a === 'toggleHistoryDay') {
    const di = Number(el.dataset.day);
    if (Number.isInteger(di) && di >= 0 && di < DAYS) {
      const pos = historyOpen.indexOf(di);
      if (pos === -1) historyOpen.push(di); else historyOpen.splice(pos, 1);
      historyOpen.sort(function (x, y) { return x - y; });
      const sc = $('#screen');
      const top = sc ? sc.scrollTop : 0;
      render();
      if (sc) sc.scrollTop = top;
    }
  } else if (a === 'toggleDay') {
    const di = Number(el.dataset.day);
    if (Number.isInteger(di) && di >= 0 && di < DAYS) {
      const open = planOpenDays().slice();
      const pos = open.indexOf(di);
      if (pos === -1) open.push(di); else open.splice(pos, 1);
      open.sort(function (x, y) { return x - y; });
      state.planOpen = open;
      save();
      const sc = $('#screen');
      const top = sc ? sc.scrollTop : 0;
      render();
      if (sc) sc.scrollTop = top;
    }
  } else if (a === 'openMenu') {
    setTab('plan');
  } else if (a === 'addProduct') {
    addProduct(el.dataset.name);
  } else if (a === 'buyProduct') {
    buyProduct(el.dataset.name);
  } else if (a === 'removeProduct') {
    removeProduct(el.dataset.name);
  } else if (a === 'addExcluded') {
    addExcluded(el.dataset.name);
  } else if (a === 'removeExcluded') {
    removeExcluded(el.dataset.name);
  } else if (a === 'pick') {
    openPicker(Number(el.dataset.day), el.dataset.meal);
  } else if (a === 'closePicker') {
    closePicker();
  } else if (a === 'pickDish') {
    openDish(el.dataset.id, picker ? { day: picker.day, meal: picker.meal } : null);
  } else if (a === 'openBadDish') {
    openDish(el.dataset.id, null, true);
  } else if (a === 'openDish') {
    const target = el.dataset.day !== undefined && el.dataset.meal
      ? { day: Number(el.dataset.day), meal: el.dataset.meal }
      : null;
    openDish(el.dataset.id, target);
  } else if (a === 'close') {
    closeModal();
  } else if (a === 'fav') {
    toggleFav(el.dataset.id);
  } else if (a === 'bad') {
    toggleBad(el.dataset.id);
  } else if (a === 'restore') {
    restore(el.dataset.id);
  } else if (a === 'openRecipeForm') {
    openRecipeForm();
  } else if (a === 'editRecipe') {
    openRecipeForm(el.dataset.id);
  } else if (a === 'pickRecipePhoto') {
    openRecipePhotoChooser();
  } else if (a === 'clearRecipePhoto') {
    clearRecipePhoto();
  } else if (a === 'photoSource') {
    photoChooserPickSource(el.dataset.source);
  } else if (a === 'photoApply') {
    applyRecipePhoto();
  } else if (a === 'photoRetake') {
    retakeRecipePhoto();
  } else if (a === 'photoCancel') {
    closePhotoLayer();
  } else if (a === 'viewPhoto') {
    viewRecipePhoto(el.dataset.id);
  } else if (a === 'recCat') {
    selectRecipeCat(el);
  } else if (a === 'addIngRow') {
    addIngRow();
  } else if (a === 'removeIngRow') {
    removeIngRow(el);
  } else if (a === 'removeMyRecipeAsk') {
    openRemoveRecipeConfirm(el.dataset.id);
  } else if (a === 'removeMyRecipe') {
    removeMyRecipe(el.dataset.id);
  } else if (a === 'addToSlot') {
    assignSlot(Number(el.dataset.day), el.dataset.meal, openId);
  } else if (a === 'removeSlot') {
    removeFromSlot(Number(el.dataset.day), el.dataset.meal, el.dataset.id);
  } else if (a === 'removeFromPlan') {
    removeFromPlan(el.dataset.id);
  } else if (a === 'chooseSlot') {
    openSlotChooser(el.dataset.id);
  } else if (a === 'assignSlot') {
    assignSlot(Number(el.dataset.day), el.dataset.meal, el.dataset.id);
  } else if (a === 'quick') {
    state.onlyQuick = !state.onlyQuick;
    save();
    render();
    if (picker) renderPicker();
  } else if (a === 'pickCat') {
    if (picker) {
      const c = el.dataset.cat || 'all';
      /* нажали на активную категорию ещё раз — возвращаемся ко всем блюдам */
      picker.cat = (c === 'all' || picker.cat === c) ? 'all' : c;
      renderPicker();
      const pb = document.querySelector('#picker .picker-body');
      if (pb) pb.scrollTop = 0;
    }
  } else if (a === 'pickFilter') {
    if (picker) {
      const f = el.dataset.filter || 'all';
      /* нажали на активную подборку ещё раз — отменяем выбор */
      picker.filter = (f === 'all' || picker.filter === f) ? 'all' : f;
      renderPicker();
      const pb = document.querySelector('#picker .picker-body');
      if (pb) pb.scrollTop = 0;
    }
  } else if (a === 'pickSearchClear') {
    if (picker) {
      picker.query = '';
      const inp = $('#pickSearch');
      if (inp) { inp.value = ''; inp.focus(); }
      updatePickerResults();
    }
  } else if (a === 'shopToggle') {
    toggleShopItem(el.dataset.key);
  } else if (a === 'removeShopItem') {
    removeShopItem(el.dataset.name);
  } else if (a === 'aiGenerate') {
    runAI();
  } else if (a === 'aiSettings') {
    openAISettings(false);
  } else if (a === 'aiSave') {
    saveAISettings();
  } else if (a === 'aiClear') {
    clearAIKey();
  } else if (a === 'closeAI') {
    closeModal();
  } else if (a === 'theme') {
    toggleTheme();
  } else if (a === 'account') {
    openAccountSheet();
  } else if (a === 'accountTab') {
    accountMode = el.dataset.mode === 'register' ? 'register' : (el.dataset.mode === 'code' ? 'code' : 'login');
    accountError = '';
    accountNotice = '';
    showModal(accountSheetHtml());
  } else if (a === 'accountSubmit') {
    accountSubmit();
  } else if (a === 'accountResend') {
    accountResendSubmit();
  } else if (a === 'accountLogoutAsk') {
    openAccountLogoutConfirm();
  } else if (a === 'accountLogout') {
    accountLogout();
  } else if (a === 'space') {
    switchSpace(el.dataset.space);
  } else if (a === 'famCreate') {
    famCreateFlow();
  } else if (a === 'famJoin') {
    famJoinFlow();
  } else if (a === 'familyInfo') {
    openFamilySheet();
  } else if (a === 'famRenameAsk') {
    openFamRename();
  } else if (a === 'famRemoveMemberAsk') {
    openFamRemoveConfirm(el.dataset.id, el.dataset.name);
  } else if (a === 'famRemoveMember') {
    famRemoveMember(el.dataset.id);
  } else if (a === 'famShare') {
    shareFamily();
  } else if (a === 'famCopyCode') {
    copyFamilyCode();
  } else if (a === 'famLeaveAsk') {
    openLeaveConfirm();
  } else if (a === 'famLeave') {
    leaveFamilyFlow();
  }
});

document.addEventListener('input', function (e) {
  const t = e.target;
  if (!t || !t.id) return;
  if (t.id === 'famCode') {
    const v = t.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (t.value !== v) t.value = v;
    famDraft.code = v;
  } else if (t.id === 'famName') {
    famDraft.name = t.value;
  } else if (t.id === 'famMember') {
    famDraft.member = t.value;
  } else if (t.id === 'famMember2') {
    famDraft.member2 = t.value;
  } else if (t.id === 'accEmail') {
    accountDraft.email = t.value;
  } else if (t.id === 'accPass') {
    accountDraft.pass = t.value;
  } else if (t.id === 'accCode') {
    const v = t.value.replace(/\D/g, '').slice(0, 6);
    if (t.value !== v) t.value = v;
    accountDraft.code = v;
  } else if (t.id === 'mySearch') {
    myRecipeSearch = t.value;
    renderMyRecipesList();
  }
});

window.addEventListener('online', function () {
  if (space === 'family' && fam && fam.info) {
    syncError = '';
    syncFamily({ manual: true });
  }
  if (isUserLoggedIn()) syncUser({ manual: true });
});

document.addEventListener('visibilitychange', function () {
  if (!document.hidden) {
    if (space === 'family' && fam && fam.info && !syncBusy) syncFamily();
    if (isUserLoggedIn() && space === 'my') syncUser();
  }
});

document.addEventListener('change', function (e) {
  if (e.target && (e.target.id === 'photoInputCamera' || e.target.id === 'photoInputGallery')) {
    onRecipePhotoInputChange(e.target);
    return;
  }
  if (!e.target || e.target.id !== 'aiProvider') return;
  const prov = e.target.value;
  const def = AI_PROVIDERS[prov] || AI_PROVIDERS.gemini;
  const field = $('#aiModelField');
  if (field) field.innerHTML = aiModelFieldHtml(prov, def.model);
  const wrap = $('#aiCustomWrap');
  if (wrap) wrap.hidden = prov !== 'custom';
  const hint = $('#aiHint');
  if (hint) hint.innerHTML = def.hint;
});

document.addEventListener('submit', function (e) {
  e.preventDefault();
  if (e.target.id === 'addForm') {
    const input = $('#prodInput');
    addProduct(input.value);
  } else if (e.target.id === 'excForm') {
    const input = $('#excInput');
    addExcluded(input.value);
  } else if (e.target.id === 'shopForm') {
    const input = $('#shopInput');
    addShopExtra(input.value);
  } else if (e.target.id === 'recipeFormSheet') {
    saveMyRecipeForm();
  } else if (e.target.id === 'famRenameSheet') {
    saveFamRename();
  }
});

document.addEventListener('keydown', function (e) {
  if (e.target && e.target.id === 'pickSearch') {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      e.target.blur();
      return;
    }
  }
  if (acKeydown(e)) return;
  if (e.key === 'Escape') {
    if (photoFlow) closePhotoLayer();
    else if (openId || !$('#modal').hidden) closeModal();
    else if (picker) closePicker();
  }
});

/* ---------- подсказки при вводе продуктов ----------
   Свой список вместо <datalist>: он одинаково работает в Chrome, Safari и на iPhone,
   открывается под полем и показывает подходящие продукты по мере ввода. */

let acState = null;

function acProductPool() {
  const seen = {};
  const out = [];
  Object.keys(ING_CAT).concat(myRecipeIngredients()).forEach(function (n) {
    const c = canon(n);
    if (!c || seen[c] || isStaple(n)) return;
    seen[c] = 1;
    out.push(n);
  });
  return out;
}

function acMatches(pool, query) {
  const q = norm(query);
  if (!q) return [];
  const starts = [];
  const contains = [];
  pool.forEach(function (n) {
    const nn = norm(n);
    if (nn.indexOf(q) === 0) starts.push(n);
    else if (nn.indexOf(q) !== -1) contains.push(n);
  });
  return starts.concat(contains).slice(0, 7);
}

function acPop() {
  let pop = document.getElementById('acPop');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'acPop';
    pop.className = 'ac-pop';
    pop.setAttribute('role', 'listbox');
    pop.hidden = true;
    document.body.appendChild(pop);
  }
  return pop;
}

/* Ставит список под полем (или над ним, если снизу нет места).
   Каждый кадр, пока список открыт, пересчитывает позицию: на iPhone при появлении
   клавиатуры экран/контейнер ещё доезжает несколько кадров, и без слежения
   список оставался на старой высоте и наезжал на поле. */
function acIsTouch() {
  try {
    return !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
  } catch (e) { return false; }
}

function acPosition() {
  if (!acState || acState.inline) return;
  const input = acState.input;
  const pop = acPop();
  if (!input || !input.isConnected) { acClose(); return; }
  const r = input.getBoundingClientRect();
  const vv = window.visualViewport;
  const vTop = vv ? vv.offsetTop : 0;
  const vBottom = vv ? (vv.offsetTop + vv.height) : window.innerHeight;
  const vLeft = vv ? vv.offsetLeft : 0;
  const vRight = vv ? (vv.offsetLeft + vv.width) : window.innerWidth;
  const edge = 8;
  const gap = 6;
  if (r.bottom < vTop + 2 || r.top > vBottom - 2) {
    /* Пока клавиатура доезжает, поле может на миг оказаться вне видимой области —
       прячем список, но закрываем только если поле реально ушло из вида. */
    const now = Date.now();
    if (!acState.outSince) acState.outSince = now;
    if (now - acState.outSince > 350) { acClose(); return; }
    if (pop.style.visibility !== 'hidden') pop.style.visibility = 'hidden';
    return;
  }
  if (acState.outSince) {
    acState.outSince = 0;
    acState.lastPos = '';
    pop.style.visibility = '';
  }
  const width = Math.min(Math.max(Math.round(r.width), 190), 460);
  const left = Math.round(Math.max(vLeft + edge, Math.min(r.left, vRight - width - edge)));
  const natural = pop.scrollHeight;
  const below = vBottom - r.bottom - gap - edge;
  const above = r.top - vTop - gap - edge;
  let maxH;
  let top;
  if (below >= Math.min(natural, 150) || below >= above) {
    maxH = Math.min(300, below);
    top = r.bottom + gap;
  } else {
    maxH = Math.min(300, above);
    top = r.top - gap - Math.min(natural, maxH);
  }
  const height = Math.round(Math.max(60, maxH));
  const topPx = Math.round(Math.max(vTop + edge, top));
  const key = [width, left, height, topPx].join('|');
  if (acState.lastPos === key) return;
  acState.lastPos = key;
  pop.style.width = width + 'px';
  pop.style.left = left + 'px';
  pop.style.maxHeight = height + 'px';
  pop.style.top = topPx + 'px';
}

let acRaf = 0;
function acTrack() {
  acRaf = 0;
  if (!acState) return;
  acPosition();
  if (acState) acRaf = requestAnimationFrame(acTrack);
}

function acStartTrack() {
  if (!acRaf) acRaf = requestAnimationFrame(acTrack);
}

function acOpen(input) {
  const q = String(input.value || '').trim();
  if (!q) { acClose(); return; }
  const matches = acMatches(acProductPool(), q);
  if (!matches.length) { acClose(); return; }
  const pop = acPop();
  /* На телефонах и планшетах (сенсорный ввод) список показываем прямо под полем,
     в потоке страницы: тогда клавиатура, прокрутка и «доезжающий» экран iPhone
     никак не могут наложить его на поле ввода. На ПК — поверх страницы. */
  const inline = acIsTouch();
  acState = { input: input, items: matches, index: -1, inline: inline };
  pop.innerHTML = matches.map(function (n, i) {
    return '<button type="button" class="ac-item" role="option" data-ac-index="' + i + '">' +
      '<span class="ac-name">' + esc(n) + '</span>' +
      '<span class="ac-cat">' + esc(catOf(n)) + '</span>' +
      '</button>';
  }).join('');
  if (inline) {
    const anchor = input.closest('form') || input.closest('.ing-row') || input;
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(pop, anchor.nextSibling);
    } else {
      document.body.appendChild(pop);
    }
    pop.classList.add('ac-pop-inline');
    pop.style.top = '';
    pop.style.left = '';
    pop.style.width = '';
    pop.style.maxHeight = '';
  } else {
    if (pop.parentNode !== document.body) document.body.appendChild(pop);
    pop.classList.remove('ac-pop-inline');
  }
  pop.hidden = false;
  pop.style.visibility = '';
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'acPop');
  if (inline) {
    if (acRaf) { cancelAnimationFrame(acRaf); acRaf = 0; }
  } else {
    acPosition();
    acStartTrack();
  }
}

function acClose() {
  const pop = document.getElementById('acPop');
  if (pop) { pop.hidden = true; pop.innerHTML = ''; pop.style.visibility = ''; }
  if (acState && acState.input) {
    acState.input.setAttribute('aria-expanded', 'false');
    acState.input.removeAttribute('aria-controls');
  }
  acState = null;
  if (acRaf) { cancelAnimationFrame(acRaf); acRaf = 0; }
}

function acHighlight() {
  if (!acState) return;
  const pop = acPop();
  const items = pop.querySelectorAll('.ac-item');
  items.forEach(function (el, i) {
    const on = i === acState.index;
    el.classList.toggle('active', on);
    el.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const active = items[acState.index];
  if (active) {
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < pop.scrollTop) pop.scrollTop = top;
    else if (bottom > pop.scrollTop + pop.clientHeight) pop.scrollTop = bottom - pop.clientHeight;
  }
}

function acFocusInput(sel) {
  const el = $(sel);
  if (!el) return;
  try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
}

function acChoose(i) {
  if (!acState) return;
  const input = acState.input;
  const name = acState.items[i];
  if (!name) return;
  acClose();
  input.value = name;
  if (input.id === 'prodInput') {
    addProduct(name);
    acFocusInput('#prodInput');
  } else if (input.id === 'excInput') {
    addExcluded(name);
    acFocusInput('#excInput');
  } else if (input.id === 'shopInput') {
    addShopExtra(name);
    acFocusInput('#shopInput');
  } else {
    const row = input.closest('.ing-row');
    const qty = row ? row.querySelector('.ing-q') : null;
    if (qty) qty.focus();
  }
}

function acKeydown(e) {
  if (!acState || e.target !== acState.input) return false;
  const count = acState.items.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    acState.index = e.key === 'ArrowDown'
      ? (acState.index + 1) % count
      : (acState.index - 1 + count) % count;
    acHighlight();
    return true;
  }
  if (e.key === 'Enter' && acState.index >= 0) {
    e.preventDefault();
    acChoose(acState.index);
    return true;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    acClose();
    return true;
  }
  return false;
}

document.addEventListener('focusin', function (e) {
  const input = e.target;
  if (!input || !input.matches || !input.matches('[data-ac]')) return;
  if (String(input.value || '').trim()) acOpen(input);
});

document.addEventListener('input', function (e) {
  const input = e.target;
  if (input && input.id === 'pickSearch') {
    if (!picker) return;
    picker.query = input.value || '';
    updatePickerResults();
    return;
  }
  if (!input || !input.matches || !input.matches('[data-ac]')) return;
  acOpen(input);
});

document.addEventListener('focusout', function (e) {
  if (!acState || e.target !== acState.input) return;
  const wait = acTouch ? 400 : 140;
  setTimeout(function () {
    if (!acState || acState.input !== e.target) return;
    if (acTouch) return;
    const active = document.activeElement;
    if (active === acState.input || acPop().contains(active)) return;
    acClose();
  }, wait);
});

/* Нажатие пальцем: выбор делаем не в момент касания, а при отпускании без сдвига —
   так список можно прокрутить пальцем, не выбрав случайный продукт. */
let acTouch = null;

document.addEventListener('pointerdown', function (e) {
  if (!acState) return;
  const t = e.target;
  if (t === acState.input) return;
  const pop = acPop();
  if (pop.contains(t)) {
    const item = t.closest ? t.closest('.ac-item') : null;
    if (item) {
      const idx = Number(item.getAttribute('data-ac-index'));
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        acTouch = { id: e.pointerId, x: e.clientX, y: e.clientY, idx: idx, item: item };
        return;
      }
      e.preventDefault();
      acChoose(idx);
    }
    return;
  }
  acClose();
}, true);

document.addEventListener('pointermove', function (e) {
  if (!acTouch || e.pointerId !== acTouch.id) return;
  if (Math.abs(e.clientX - acTouch.x) > 10 || Math.abs(e.clientY - acTouch.y) > 10) acTouch = null;
}, true);

document.addEventListener('pointercancel', function () { acTouch = null; }, true);

document.addEventListener('pointerup', function (e) {
  if (!acTouch || e.pointerId !== acTouch.id) { acTouch = null; return; }
  const t = acTouch;
  acTouch = null;
  if (!acState) return;
  if (Math.abs(e.clientX - t.x) > 10 || Math.abs(e.clientY - t.y) > 10) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const item = el && el.closest ? el.closest('.ac-item') : null;
  if (item && item === t.item) acChoose(t.idx);
}, true);

/* Запасной путь для браузеров без Pointer Events */
document.addEventListener('click', function (e) {
  if (!acState) return;
  const item = e.target && e.target.closest ? e.target.closest('.ac-item') : null;
  if (!item) return;
  e.preventDefault();
  acChoose(Number(item.getAttribute('data-ac-index')));
}, true);

window.addEventListener('scroll', function () { if (acState) acPosition(); }, true);
window.addEventListener('resize', function () { if (acState) acPosition(); });
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', function () { if (acState) acPosition(); });
  window.visualViewport.addEventListener('scroll', function () { if (acState) acPosition(); });
}

/* ---------- мобильные жесты ----------
   Не даём странице «вилять» влево-вправо при свайпе за край (кроме горизонтальных
   прокручиваемых лент вроде категорий) и запрещаем pinch-zoom двумя пальцами. */
(function initTouchGuards() {
  let start = null;

  function canScrollX(el) {
    let node = el;
    while (node && node !== document.body && node !== document.documentElement) {
      if (node.nodeType === 1) {
        const sw = node.scrollWidth;
        const cw = node.clientWidth;
        if (sw > cw + 2) {
          const ox = getComputedStyle(node).overflowX;
          if (ox === 'auto' || ox === 'scroll') return true;
        }
      }
      node = node.parentElement;
    }
    return false;
  }

  document.addEventListener('touchstart', function (e) {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, allowX: canScrollX(e.target) };
    } else {
      start = null;
    }
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (e.touches.length > 1) {
      /* приблизить/отдалить контент на мобильных нельзя */
      if (e.cancelable) e.preventDefault();
      return;
    }
    if (!start || !e.cancelable) return;
    if (start.allowX) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
      e.preventDefault();
    }
  }, { passive: false });

  /* iOS Safari: отдельные события жестов (pinch) */
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (name) {
    document.addEventListener(name, function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });
  });
})();

/* ---------- дополнительные рецепты: грузим пачками после запуска ----------
   Базовые рецепты лежат в data.js, остальные — в recipes/pack-XX.js.
   Телефон сначала показывает приложение, а пачки догружаются в фоне. */
/* версия пачек — меняйте вместе с ?v= в index.html, чтобы телефон не взял старые пачки из кэша */
const RECIPE_PACKS_VERSION = '26';
const RECIPE_PACKS = [
  /* топ-100 с Gastronom.ru — в первую очередь */
  'recipes/pack-13.js',
  'recipes/pack-01.js',
  'recipes/pack-02.js',
  'recipes/pack-03.js',
  'recipes/pack-04.js',
  'recipes/pack-05.js',
  'recipes/pack-06.js',
  'recipes/pack-07.js',
  'recipes/pack-08.js',
  'recipes/pack-09.js',
  'recipes/pack-10.js',
  'recipes/pack-11.js',
  'recipes/pack-12.js'
];
let recipePacksLeft = RECIPE_PACKS.length;
let recipePacksLoading = false;
let packsRefreshTimer = 0;

function packsPending() {
  return recipePacksLoading || recipePacksLeft > 0;
}

function refreshAfterPacks() {
  if (packsRefreshTimer) return;
  packsRefreshTimer = setTimeout(function () {
    packsRefreshTimer = 0;
    if (picker) { renderPicker(); return; }
    if (openId || !$('#modal').hidden) return;
    if (activeTab === 'products' && state.dislikes.length) {
      const sig = state.dislikes.map(function (id) { return byId(id); }).filter(Boolean).map(function (r) { return r.id; }).join(',');
      if (sig !== badRenderedSig) { render(); return; }
    }
    if (activeTab === 'plan' || activeTab === 'fav' || activeTab === 'shop') render();
  }, 160);
}

function onRecipesPackLoaded() {
  refreshAfterPacks();
}

function loadRecipePacks() {
  if (recipePacksLoading || !RECIPE_PACKS.length) return;
  recipePacksLoading = true;
  let i = 0;
  (function next() {
    if (i >= RECIPE_PACKS.length) {
      recipePacksLoading = false;
      recipePacksLeft = 0;
      /* все пачки загружены: убираем из меню и истории блюда, которых больше нет в базе */
      cleanPlan();
      save();
      refreshAfterPacks();
      return;
    }
    recipePacksLeft = RECIPE_PACKS.length - i;
    const s = document.createElement('script');
    s.src = RECIPE_PACKS[i++] + '?v=' + RECIPE_PACKS_VERSION;
    s.async = true;
    s.onload = function () { refreshAfterPacks(); setTimeout(next, 20); };
    s.onerror = function () { setTimeout(next, 20); };
    document.head.appendChild(s);
  })();
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1900);
}

/* ---------- старт ---------- */

if (firstRun) {
  myState.tab = 'products';
  try { localStorage.setItem(LS_KEY, JSON.stringify(myState)); } catch (e) {}
  if (space === 'my') { state = myState; activeTab = 'products'; }
}

/* Переход по ссылке-приглашению: ?family=K7M2QX */
if (pendingInvite) {
  if (space !== 'family') {
    space = 'family';
    state = myState;
    activeTab = 'plan';
  }
  cleanInviteURL();
}

if (TABS.every(function (t) { return t.id !== activeTab; })) activeTab = 'products';

applyTheme();

if (space === 'family' && fam && fam.info) {
  startFamilySync();
  syncFamily({ manual: true });
}
render();
loadAuthSettings();
setTimeout(loadRecipePacks, 350);
if (location.hash && location.hash.indexOf('access_token=') !== -1) {
  consumeAuthRedirect();
} else if (isUserLoggedIn()) {
  startUserSync();
  syncUser({ manual: true });
  if (fam && fam.info && !fam.account) reconcileFamilyWithAccount();
}
