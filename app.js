(() => {
  'use strict';

  // ===== Константы =====
  const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const DEEPSEEK_BASE = 'https://api.deepseek.com';
  const MISTRAL_BASE = 'https://api.mistral.ai/v1';
  // Бесплатный Gemini через прокси на Google Apps Script: ключ лежит в скрипте на стороне Google,
  // поэтому в приложении его нет, а запросы работают из России без VPN.
  // Content-Type: text/plain — простой CORS-запрос без preflight (GAS не отвечает на OPTIONS).
  const AI_PROXY_URL = 'https://script.google.com/macros/s/AKfycbywoviK3UeFMAKXcKs2pEISGVOvquknryrDKge4ZsDj9zwWb54A-T-KmnaZGdhap6Hq/exec';
  const AI_PROXY_TAG = 'nastavnik-2026';
  const LS_SET = 'tutor.settings.v1';
  const LS_HIST = 'tutor.history.v1';
  const LS_STATS = 'tutor.stats.v1';
  const LS_LOG = 'tutor.log.v1';
  const SETTINGS_REV = 4;
  const FREE_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.1-flash-lite',
    'gemini-helium',
    'gemini-3-flash-preview',
    'gemini-3.6-flash',
    'gemini-4-helium',
    'gemini-4-hydrogen',
    'gemini-3.8-flash'
  ];

  // Провайдеры. DeepSeek не принимает картинки — для него текст с экрана
  // распознаётся на устройстве (Tesseract, рус+англ) и в DeepSeek уходит уже текст.
  const PROVIDERS = {
    free: {
      id: 'free', short: 'Gemini', vision: true, ocr: false, free: true,
      label: 'Gemini бесплатно (без ключа) — видит экран напрямую',
      keyTitle: 'Ключ не нужен',
      keyPlaceholder: '',
      keyHint: 'Бесплатно и без ключа: запрос идёт через встроенный прокси на Google Apps Script, ключ хранится на стороне Google. Работает из России без VPN.',
      models: FREE_MODELS
    },
    deepseek: {
      id: 'deepseek', short: 'DeepSeek', vision: false, ocr: true, free: true,
      label: 'DeepSeek (бесплатно, без ключа; при сбое — Gemini) — текст с экрана распознаётся на устройстве',
      keyTitle: 'Ключ не нужен',
      keyPlaceholder: '',
      keyHint: 'Бесплатно и без ключа: запрос идёт через встроенный прокси, ключ DeepSeek хранится на стороне прокси. DeepSeek не принимает картинки: текст с экрана распознаётся на этом устройстве (русский + английский). Если DeepSeek недоступен (нет баланса, лимит), прокси сам отвечает через Gemini — ответ придёт всё равно.',
      models: ['deepseek-flash', 'deepseek-v4-pro']
    },
    mistral: {
      id: 'mistral', short: 'Mistral', vision: true, ocr: false,
      label: 'Mistral Pixtral (свой ключ) — видит экран напрямую',
      keyTitle: 'API-ключ Mistral',
      keyPlaceholder: 'Ключ Mistral',
      keyHint: 'Ключ: console.mistral.ai/api-keys (есть бесплатный тариф Experiment). Модель видит картинку экрана напрямую, без OCR.',
      models: ['mistral-small-latest', 'pixtral-12b-2409', 'pixtral-large-latest', 'mistral-medium-latest', 'mistral-large-latest']
    },
    gemini: {
      id: 'gemini', short: 'Gemini', vision: true, ocr: false,
      label: 'Gemini напрямую (свой ключ, нужен VPN) — видит экран напрямую',
      keyTitle: 'API-ключ Gemini',
      keyPlaceholder: 'AIza...',
      keyHint: 'Ключ из Google AI Studio: aistudio.google.com/apikey. Прямой Gemini API из России заблокирован («User location is not supported») — нужен VPN. Без VPN выбери «Gemini бесплатно (без ключа)».',
      models: []
    }
  };
  const PROVIDER_ORDER = ['free', 'deepseek', 'mistral', 'gemini'];

  const DEFAULT_SETTINGS = {
    provider: 'free',
    apiKey: '',
    keys: { free: '', gemini: '', deepseek: '', mistral: '' },
    model: 'gemini-3.5-flash-lite',
    models: { free: 'gemini-3.5-flash-lite', gemini: 'gemini-3.8-flash', deepseek: 'deepseek-flash', mistral: 'mistral-small-latest' },
    camera: 'auto',
    sensitivity: 'normal',
    zoom: '1',
    showPreview: true,
    doubleCheck: true,
    settingsRev: SETTINGS_REV
  };
  const ZOOM_VALUES = ['0.5', '1', '1.5', '2', '3'];

  // Грубая сетка 16x12 клеток (каждая ~80 px исходного кадра): мелкое дрожание камеры
  // на 1–6 px такая сетка не замечает, а смену вопроса на экране — видит.
  // trig — доля изменившихся клеток, pix — порог разницы яркости, stable — сколько подряд таких кадров ждать
  const SENS = {
    strict:    { trig: 0.035, pix: 9, stable: 2 },
    normal:    { trig: 0.030, pix: 6, stable: 2 },
    sensitive: { trig: 0.020, pix: 5, stable: 2 }
  };

  // Сначала самые надёжные бесплатные flash-lite (они отвечают из России через прокси),
  // затем остальные. Служит и для порядка в списке моделей, и для failover.
  const MODEL_PREF = [
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-helium',
    'gemini-3.1-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3-flash-preview',
    'gemini-4-hydrogen',
    'gemini-4-helium',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash'
  ];
  const MODEL_EXCLUDE = /(image|tts|audio|embedding|live|robotics|computer-use|deep-research|nano-banana|omni|transcribe|veo|imagen|lyria|genie|decision)/i;

  const AW = 16, AH = 12;        // анализ кадра: грубая сетка
  const MW = 160, MH = 120;      // промежуточное усреднение (подавляет шум и дрожание)
  const TICK_MS = 350;
  const APP_VERSION = '2.12';
  const REQ_TIMEOUT_MS = 120000;  // сколько ждём ответ ИИ, прежде чем повторить (2 минуты: сложные задачи модели решают долго)
  const OCR_TIMEOUT_MS = 20000;  // сколько ждём распознавание текста на устройстве
  const OCR_LANGS = 'rus+eng';
  const CHANGE_HOLD_MS = 7000;   // пауза для авто-запросов по смене экрана после NO_NEW
  const POLL_PARAM = parseInt((new URLSearchParams(location.search)).get('poll') || '', 10);
  const POLL_MS = POLL_PARAM >= 1500 ? Math.min(POLL_PARAM, 600000) : 20000;
  // ?check=0 отключает проверку вторым проходом (быстрый режим и автотесты)
  const CHECK_PARAM = (new URLSearchParams(location.search)).get('check');
  function doubleCheckEnabled() { return settings.doubleCheck !== false && CHECK_PARAM !== '0'; }

  const SYSTEM_PROMPT = `Ты — сильный ИИ-репетитор и решатель учебных тестов. Ты видишь экран монитора через камеру iPad: текст вопроса, варианты ответа, формулы, таблицу, код или ошибку. Твоя цель — максимальная точность.

Правила:
1. Прочитай условие целиком и все варианты. Реши задачу, затем проверь себя.
2. В тесте с вариантами оцени каждый вариант по отдельности и отбрось неверные. Учти «неверно», «кроме», «всё кроме», «наименьшее/наибольшее», несколько верных ответов — перечисли ВСЕ подходящие буквы.
3. В вычислениях проверь единицы, знаки, порядок действий и результат повторно. В гуманитарных вопросах опирайся на точные факты.
4. Если на экране ровно то же, что в прошлом ответе (нового вопроса нет), заставка или пустой экран — верни ровно NO_NEW.
5. Если текст размыт, обрезан или нечитаем — верни ровно UNCLEAR, не угадывай.
6. На экране может быть длинный текст, несколько вопросов или таблица. Реши тот вопрос, который сейчас виден и ещё не решён (обычно он ниже по тексту, если пользователь прокрутил страницу). Если виден и старый, уже решённый вопрос, и новый — реши НОВЫЙ. Не повторяй прошлые ответы.
7. Если задание про таблицу («есть исходная таблица, заполни ещё одну»): сопоставь строки и столбцы, вычисли нужные значения и выведи итог построчно простым текстом: каждая строка с новой строки, ячейки через « | ». Не используй Markdown-разделители --- и не рисуй рамки.

Формат ответа:
- По-русски, по делу, без воды.
- Первой строкой — итог: «Ответ: …» (буква и текст варианта, число, слово, код). Затем с новой строки краткий разбор или проверка (2–5 строк).
- Таблицу выводи строками «ячейка | ячейка | ячейка»; код — в тройных обратных кавычках. Не пиши «на экране видно».`;

  const TEXT_SYSTEM_PROMPT = `Ты — сильный ИИ-репетитор и решатель учебных тестов. Текст с экрана монитора распознан OCR на устройстве; возможны ошибки распознавания (А/В/С, цифры, × как х, слипшиеся слова) — восстанавливай смысл по контексту. Твоя цель — максимальная точность.

Правила:
1. Прочитай условие целиком и все варианты. Реши задачу, затем проверь себя.
2. В тесте с вариантами оцени каждый вариант и отбрось неверные. Учти «неверно», «кроме», «всё кроме», «наименьшее/наибольшее», несколько верных ответов — перечисли ВСЕ подходящие буквы.
3. В вычислениях проверь единицы, знаки, порядок действий и результат повторно. В гуманитарных вопросах опирайся на точные факты.
4. Если в тексте нет нового вопроса (то же, что в прошлом ответе, или просто интерфейс/меню) — верни ровно NO_NEW.
5. Если осмысленного текста нет — верни ровно UNCLEAR.
6. Текст может быть длинным, содержать несколько вопросов или таблицу. Реши тот вопрос, который сейчас виден и ещё не решён (обычно новый — ниже по тексту после прокрутки). Если виден и старый, уже решённый вопрос, и новый — реши НОВЫЙ. Не повторяй прошлые ответы.
7. Если задание про таблицу («есть исходная таблица, заполни ещё одну»): сопоставь строки и столбцы, вычисли нужные значения и выведи итог построчно простым текстом: каждая строка с новой строки, ячейки через « | ». Не используй Markdown-разделители --- и не рисуй рамки.

Формат ответа:
- По-русски, по делу, без воды.
- Первой строкой — итог: «Ответ: …» (буква и текст варианта, число, слово, код). Затем с новой строки краткий разбор или проверка (2–5 строк).
- Таблицу выводи строками «ячейка | ячейка | ячейка»; код — в тройных обратных кавычках.`;

  const CHECK_SYSTEM_PROMPT = `Ты — строгий проверяющий ответов на учебные тесты. Тебе дают вопрос и черновик ответа. Реши вопрос заново самостоятельно, затем сверь с черновиком.
Проверь особенно: «неверно / кроме / всё кроме», «наименьшее / наибольшее», все ли верные варианты выбраны, единицы измерения, знаки и арифметику, отрицания, полноту ответа.
Если черновик верен — верни его без изменений. Если есть ошибка или ответ неполон — верни исправленный готовый ответ. Не упоминай «черновик» и «проверку». Формат тот же: первой строкой «Ответ: …», затем краткий разбор или проверка (2–5 строк). Если вопрос нечитаем — верни ровно UNCLEAR.`;
  const CHECK_OCR_NOTE = ' Текст распознан OCR: исправляй мелкие ошибки распознавания по смыслу.';

  // ===== DOM =====
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  // ===== Состояние =====
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch { return fallback; }
  }
  function saveSettings() {
    settings.settingsRev = SETTINGS_REV;
    try { localStorage.setItem(LS_SET, JSON.stringify(settings)); } catch {}
  }
  function saveHistory() { try { localStorage.setItem(LS_HIST, JSON.stringify(history)); } catch {} }
  function saveStats() { try { localStorage.setItem(LS_STATS, JSON.stringify(stats)); } catch {} }

  const savedRaw = loadJSON(LS_SET, null);
  const hadSaved = !!(savedRaw && typeof savedRaw === 'object');
  const prevRev = hadSaved && typeof savedRaw.settingsRev === 'number' ? savedRaw.settingsRev : 0;
  let settings = Object.assign({}, DEFAULT_SETTINGS, hadSaved ? savedRaw : {});
  if (!hadSaved || !savedRaw.keys || !savedRaw.provider) {
    // Миграция со старой версии (v2.2 и раньше): там был один ключ Gemini.
    // Сохраняем его в keys.gemini, а активным ставим бесплатный Gemini.
    const oldKey = hadSaved && typeof savedRaw.apiKey === 'string' ? savedRaw.apiKey : '';
    const oldModel = hadSaved && typeof savedRaw.model === 'string' ? savedRaw.model : '';
    settings.keys = { free: '', gemini: oldKey, deepseek: '', mistral: '' };
    settings.models = { free: DEFAULT_SETTINGS.models.free, gemini: oldModel || DEFAULT_SETTINGS.models.gemini, deepseek: 'deepseek-flash', mistral: 'mistral-small-latest' };
    settings.provider = 'free';
  }
  settings.keys = Object.assign({ free: '', gemini: '', deepseek: '', mistral: '' }, settings.keys || {});
  settings.models = Object.assign({ free: DEFAULT_SETTINGS.models.free, gemini: '', deepseek: 'deepseek-flash', mistral: 'mistral-small-latest' }, settings.models || {});
  // v2.12: DeepSeek бесплатно через прокси (с резервом на Gemini). Старую модель deepseek-chat убираем.
  if (!PROVIDERS.deepseek.models.includes(settings.models.deepseek)) settings.models.deepseek = 'deepseek-flash';
  if (!PROVIDERS[settings.provider]) settings.provider = 'free';
  for (const pid of Object.keys(PROVIDERS)) {
    if (typeof settings.keys[pid] !== 'string') settings.keys[pid] = '';
    if (typeof settings.models[pid] !== 'string') settings.models[pid] = '';
  }
  if (!settings.models.free) settings.models.free = DEFAULT_SETTINGS.models.free;
  // v2.11: бесплатный Gemini через прокси на Google Apps Script (без ключа и VPN).
  // Один раз переводим старые установки (DeepSeek с кончившимся балансом, прямой Gemini и т.п.)
  // на бесплатный сервис; ключи и модели пользователя сохраняются.
  if (prevRev < 3) {
    settings.provider = 'free';
    if (!FREE_MODELS.includes(settings.models.free)) settings.models.free = DEFAULT_SETTINGS.models.free;
  }
  settings.settingsRev = SETTINGS_REV;
  if (!settings.models[settings.provider] && typeof settings.model === 'string' && settings.model) {
    settings.models[settings.provider] = settings.model;
  }
  settings.apiKey = settings.keys[settings.provider] || '';
  settings.model = settings.models[settings.provider] || (PROVIDERS[settings.provider].models[0] || '');
  if (typeof settings.apiKey !== 'string') settings.apiKey = '';
  if (typeof settings.model !== 'string') settings.model = '';
  if (!SENS[settings.sensitivity]) settings.sensitivity = 'normal';
  if (!ZOOM_VALUES.includes(String(settings.zoom))) settings.zoom = '1';
  saveSettings();

  let history = loadJSON(LS_HIST, []);
  if (!Array.isArray(history)) history = [];
  history = history.filter((a) => a && typeof a.text === 'string' && a.text.length > 0);
  let stats = loadJSON(LS_STATS, { count: 0 });
  if (!stats || typeof stats.count !== 'number') stats = { count: 0 };
  let logs = loadJSON(LS_LOG, []);
  if (!Array.isArray(logs)) logs = [];

  function fmtTime(ts) {
    const d = new Date(ts);
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  }
  function renderLog() {
    const box = $('#logBox');
    if (!box) return;
    box.textContent = logs.map((l) => `${fmtTime(l.t)}  ${l.msg}`).join('\n') || '—';
    box.scrollTop = box.scrollHeight;
  }
  function logEvent(msg) {
    try {
      logs.push({ t: Date.now(), msg: String(msg).slice(0, 300) });
      if (logs.length > 80) logs = logs.slice(-80);
      localStorage.setItem(LS_LOG, JSON.stringify(logs));
    } catch {}
    renderLog();
  }
  function setDiag(text) {
    const el = $('#diagLine');
    if (el && el.textContent !== text) el.textContent = text || '';
  }

  let modelsCache = [];
  let modelsByProvider = {};
  let sheetOpen = false;
  let wakeLock = null;
  let statusState = { kind: 'watching', text: 'Смотрю на экран' };
  let keySaveTimer = null;

  const rt = {
    running: false,
    stream: null,
    videoReady: false,
    inFlight: false,
    baseline: null,
    prevSig: null,
    prevMotion: 0,
    stableCount: 0,
    startTicks: 0,
    sentNoise: 0,
    nextAskAt: 0,
    pollAt: 0,
    pollEvery: POLL_MS,
    lastAskAt: 0,
    changeHoldUntil: 0,
    forcedAt: 0,
    forcedReason: '',
    waitLabel: '',
    askStartedAt: 0,
    lastElapsedAt: 0,
    stageText: '',
    lastOcrNorm: '',
    activeModel: '',
    modelSwitches: 0,
    abort: null,
    cooldownUntil: 0,
    unclearRetries: 0,
    noNewRetries: 0,
    retryCount: 0,
    tickTimer: null,
    token: 0,
    authError: ''
  };

  // ===== Кадры =====
  const midCanvas = document.createElement('canvas');
  midCanvas.width = MW; midCanvas.height = MH;
  const midCtx = midCanvas.getContext('2d', { willReadFrequently: true });
  const analCanvas = document.createElement('canvas');
  analCanvas.width = AW; analCanvas.height = AH;
  const analCtx = analCanvas.getContext('2d', { willReadFrequently: true });
  analCtx.imageSmoothingEnabled = true;
  analCtx.imageSmoothingQuality = 'high';
  const shotCanvas = document.createElement('canvas');

  // ===== Масштаб кадра (цифровой зум) =====
  // 1× — весь кадр; 1.5×–3× — центральная часть кадра крупнее; 0.5× — весь кадр
  // уменьшен вдвое с чёрными полями, чтобы на телефоне было видно всё с запасом.
  function zoomFactor() {
    const raw = String(settings.zoom);
    const z = parseFloat(raw);
    return ZOOM_VALUES.includes(raw) && isFinite(z) ? z : 1;
  }
  function zoomLabel() {
    const z = zoomFactor();
    return z === 1 ? 'выкл' : z + '×';
  }
  function computeCrop() {
    const z = zoomFactor();
    if (z <= 1) return { x: 0, y: 0, w: 1, h: 1 };
    const w = 1 / z, h = 1 / z;
    return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  }
  function videoCropRect() {
    const v = $('#video');
    const vw = v.videoWidth, vh = v.videoHeight;
    const c = computeCrop();
    let sx = Math.round(c.x * vw), sy = Math.round(c.y * vh);
    let sw = Math.max(2, Math.round(c.w * vw)), sh = Math.max(2, Math.round(c.h * vh));
    if (sx + sw > vw) sx = Math.max(0, vw - sw);
    if (sy + sh > vh) sy = Math.max(0, vh - sh);
    if (sx + sw > vw) sw = vw - sx;
    if (sy + sh > vh) sh = vh - sy;
    return { sx, sy, sw: Math.max(2, sw), sh: Math.max(2, sh) };
  }

  function grabSig() {
    const v = $('#video');
    const r = videoCropRect();
    // Два шага усреднения: вырезанная область -> 160x120 -> 16x12. Так кадр
    // сглаживается честно, и сдвиг камеры на пару пикселей не выглядит «новым вопросом».
    midCtx.imageSmoothingEnabled = true;
    midCtx.imageSmoothingQuality = 'high';
    midCtx.drawImage(v, r.sx, r.sy, r.sw, r.sh, 0, 0, MW, MH);
    analCtx.drawImage(midCanvas, 0, 0, AW, AH);
    const d = analCtx.getImageData(0, 0, AW, AH).data;
    const sig = new Float32Array(AW * AH);
    let mean = 0;
    for (let i = 0, j = 0; i < sig.length; i++, j += 4) {
      const g = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
      sig[i] = g;
      mean += g;
    }
    mean /= sig.length;
    for (let i = 0; i < sig.length; i++) sig[i] -= mean;
    return sig;
  }

  function diffFrac(a, b, pix) {
    const p = pix || (SENS[settings.sensitivity] || SENS.normal).pix;
    const n = a.length;
    let changed = 0;
    for (let i = 0; i < n; i++) {
      if (Math.abs(a[i] - b[i]) > p) changed++;
    }
    return changed / n;
  }

  function captureFrame(plain) {
    const v = $('#video');
    const r = videoCropRect();
    const zf = zoomFactor();
    const maxSide = 1600;
    // Масштабируем область кадра до 1600 px по длинной стороне (для 3× помогает
    // ИИ разобрать мелкий текст). При 0.5× весь кадр уменьшается вдвое и кладётся
    // по центру на чёрное поле — на телефоне видно весь экран целиком.
    // plain=true (для OCR при 0.5×) — без полей, весь кадр в полном разрешении.
    const scale = Math.min(3, maxSide / Math.max(r.sw, r.sh));
    const w = Math.max(2, Math.round(r.sw * scale)), h = Math.max(2, Math.round(r.sh * scale));
    shotCanvas.width = w; shotCanvas.height = h;
    const ctx = shotCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (zf < 1 && !plain) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      const dw = Math.max(2, Math.round(w * zf)), dh = Math.max(2, Math.round(h * zf));
      const dx = Math.round((w - dw) / 2), dy = Math.round((h - dh) / 2);
      ctx.drawImage(v, r.sx, r.sy, r.sw, r.sh, dx, dy, dw, dh);
    } else {
      ctx.drawImage(v, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
    }
    const dataUrl = shotCanvas.toDataURL('image/jpeg', 0.9);
    return { b64: dataUrl.slice(dataUrl.indexOf(',') + 1), w, h };
  }

  // ===== Модели и API =====
  function makeApiError(status, data, raw, headers) {
    const err = (data && data.error) || {};
    const msg = err.message || String(raw || '').slice(0, 300) || ('HTTP ' + status);
    const e = new Error(msg);
    e.status = status;
    e.apiStatus = err.status || '';
    e.details = err.details || [];
    e.retryAfter = headers && headers.get ? headers.get('retry-after') : null;
    // Google блокирует Gemini API по стране: 400 FAILED_PRECONDITION «User location is not supported».
    // Это не ошибка ключа — ключ как раз принят.
    e.geoBlocked = /location is not supported|user location/i.test(msg);
    return e;
  }
  function isGeoBlocked(e) {
    return !!(e && (e.geoBlocked || /location is not supported|user location/i.test(String(e.message || ''))));
  }
  const GEO_BLOCK_TEXT = 'Ключ Gemini верный, но Google блокирует прямой Gemini API в этом регионе (из России не работает без VPN). Выбери в настройках «Gemini бесплатно (без ключа)» — он работает через прокси без VPN.';

  function parseRetryWait(e) {
    if (e && e.retryAfter) {
      const n = parseFloat(e.retryAfter);
      if (isFinite(n) && n > 0) return n;
    }
    if (e && Array.isArray(e.details)) {
      for (const d of e.details) {
        if (d && typeof d.retryDelay === 'string') {
          const n = parseFloat(d.retryDelay);
          if (isFinite(n) && n > 0) return n;
        }
      }
    }
    return 15;
  }

  function proxyError(code) {
    const map = {
      forbidden: [403, 'Прокси Gemini отклонил запрос (forbidden)'],
      bad_op: [400, 'Прокси Gemini: неизвестная операция'],
      bad_model: [404, 'Модель не найдена']
    };
    const m = map[code] || [502, 'Прокси Gemini: ' + (code || 'bad_response')];
    return makeApiError(m[0], { error: { message: m[1] } }, m[1]);
  }

  // Запрос через бесплатный прокси на Google Apps Script: ключ Gemini лежит в скрипте
  // на стороне Google, поэтому в приложении его нет, а запросы работают из России без VPN.
  // Content-Type: text/plain — простой CORS-запрос без preflight (GAS не отвечает на OPTIONS).
  // Ответ прокси: {status, body} (body — строка JSON от Gemini API) либо {error}.
  async function callProxy(payload, opts) {
    const o = opts || {};
    const ctrl = o.signal ? null : new AbortController();
    const timer = ctrl && o.timeoutMs ? setTimeout(() => ctrl.abort(), o.timeoutMs) : null;
    try {
      let r;
      try {
        r = await fetch(AI_PROXY_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({ app: AI_PROXY_TAG }, payload)),
          signal: o.signal || (ctrl && ctrl.signal)
        });
      } catch (err) {
        if (err && err.name === 'AbortError') throw missingError('timeout');
        throw missingError('network');
      }
      const raw = await r.text();
      let outer = null;
      try { outer = JSON.parse(raw); } catch {}
      if (!r.ok) throw makeApiError(r.status, outer, raw, r.headers);
      if (!outer || typeof outer !== 'object') throw proxyError('bad_response');
      if (outer.error) throw proxyError(outer.error);
      const status = typeof outer.status === 'number' ? outer.status : 200;
      let data = null;
      if (outer.body) { try { data = JSON.parse(outer.body); } catch {} }
      if (status < 200 || status >= 300) throw makeApiError(status, data, outer.body || '', null);
      if (data && outer.proxyFallback) data.proxyFallback = outer.proxyFallback;
      return data || {};
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Список моделей Gemini: для бесплатного сервиса — через прокси, для прямого — с ключом.
  async function fetchGeminiModels(key, prov) {
    const isFree = prov === 'free';
    const k = (key || '').trim();
    if (!isFree && !k) throw missingError('missing_key');
    const data = isFree
      ? await callProxy({ op: 'models' }, { timeoutMs: 15000 })
      : await fetchChecked(`${API_BASE}/models?pageSize=1000&key=${encodeURIComponent(k)}`, {}, 15000);
    const list = ((data && data.models) || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((id) => /^gemini/i.test(id) && !MODEL_EXCLUDE.test(id) && !/-exp$/i.test(id));
    const uniq = Array.from(new Set(list));
    const score = (id) => { const i = MODEL_PREF.indexOf(id); return i === -1 ? 999 : i; };
    uniq.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
    return uniq;
  }

  // Список подходящих моделей любого сервиса (без платного «пинга»).
  async function listModels(prov, key) {
    const k = (key || '').trim();
    if (prov === 'free') return fetchGeminiModels('', 'free');
    if (!k) throw missingError('missing_key');
    if (prov === 'gemini') return fetchGeminiModels(k, 'gemini');
    if (prov === 'deepseek') {
      const data = await fetchChecked(DEEPSEEK_BASE + '/models', { headers: { Authorization: 'Bearer ' + k } }, 15000);
      const ids = ((data && data.data) || []).map((m) => String((m && m.id) || '')).filter((id) => /^deepseek/i.test(id));
      const pref = PROVIDERS.deepseek.models;
      // Известные быстрые модели — в приоритетном порядке; если у DeepSeek появились новые, показываем их тоже
      const out = pref.filter((id) => !ids.length || ids.includes(id));
      if (out.length) return out;
      const uniq = Array.from(new Set(ids.filter((id) => !/(reasoner|r1)/i.test(id))));
      return uniq.length ? uniq : pref.slice();
    }
    if (prov === 'mistral') {
      const data = await fetchChecked(MISTRAL_BASE + '/models', { headers: { Authorization: 'Bearer ' + k } }, 15000);
      const all = (data && data.data) || [];
      const vision = all.filter((m) => m && m.capabilities && m.capabilities.vision === true).map((m) => String(m.id || ''));
      let ids;
      if (vision.length) ids = vision;
      else ids = all.map((m) => String((m && m.id) || '')).filter((id) => id && /(pixtral|mistral-small|mistral-medium|mistral-large|magistral|ministral)/i.test(id) && !/(embed|moderation|ocr|audio|transcribe|tts|guard)/i.test(id));
      const pref = PROVIDERS.mistral.models;
      const uniq = Array.from(new Set(ids.filter(Boolean)));
      const score = (id) => { const i = pref.indexOf(id); return i === -1 ? 999 : i; };
      uniq.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
      return uniq.length ? uniq : pref.slice();
    }
    throw new Error('Неизвестный сервис ИИ');
  }

  function providerId() { return PROVIDERS[settings.provider] ? settings.provider : 'free'; }
  function providerCfg() { return PROVIDERS[providerId()]; }
  function providerShort() { return providerCfg().short; }
  function availModels(prov) {
    const id = prov || providerId();
    const cached = modelsByProvider[id];
    return (Array.isArray(cached) && cached.length) ? cached : ((PROVIDERS[id] && PROVIDERS[id].models) || []);
  }
  function syncModelsCache() { modelsCache = availModels(providerId()); }
  function missingError(code) { const e = new Error(code); e.code = code; return e; }

  async function fetchChecked(url, opts, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 15000);
    try {
      let r;
      try { r = await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal })); }
      catch (err) {
        if (err && err.name === 'AbortError') throw missingError('timeout');
        throw missingError('network');
      }
      const raw = await r.text();
      let data = null; try { data = JSON.parse(raw); } catch {}
      if (!r.ok) throw makeApiError(r.status, data, raw, r.headers);
      return data;
    } finally { clearTimeout(timer); }
  }

  async function verifyProviderKey(prov, key) {
    if (prov === 'free') {
      const models = await fetchGeminiModels('', 'free');
      if (!models.length) throw new Error('Нет подходящих моделей Gemini');
      return models;
    }
    const k = (key || '').trim();
    // Без своего ключа DeepSeek работает через прокси (резерв — Gemini), проверять нечего.
    if (prov === 'deepseek' && !k) return ['deepseek-flash', 'deepseek-v4-pro'];
    if (!k) throw missingError('missing_key');
    if (prov === 'gemini') {
      const models = await fetchGeminiModels(k, 'gemini');
      if (!models.length) throw new Error('Нет подходящих моделей Gemini');
      return models;
    }
    if (prov === 'deepseek') {
      const models = await listModels('deepseek', k);
      // Дешёвый запрос проверяет и ключ, и баланс (402 — нет средств)
      await fetchChecked(DEEPSEEK_BASE + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + k, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: models[0] || 'deepseek-chat', messages: [{ role: 'user', content: 'ping' }], max_tokens: 8, stream: false })
      }, 20000);
      return models;
    }
    if (prov === 'mistral') {
      const models = await listModels('mistral', k);
      return models;
    }
    throw new Error('Неизвестный сервис ИИ');
  }

  function curModel() { return rt.activeModel || settings.model || (availModels()[0] || ''); }

  // Следующая модель из списка (для обхода 503/429 на конкретной модели).
  function altModel() {
    const list = availModels();
    if (list.length < 2) return '';
    const cur = curModel();
    const i = list.indexOf(cur);
    for (let step = 1; step < list.length; step++) {
      const idx = i < 0 ? step - 1 : (i + step) % list.length;
      const m = list[idx];
      if (m && m !== cur) return m;
    }
    return '';
  }
  function canSwitchModel() {
    const list = availModels();
    return rt.modelSwitches < Math.max(0, Math.min(6, list.length - 1));
  }

  async function callGemini(imageB64, userText, opts) {
    const o = opts || {};
    const prov = providerId();
    const key = (settings.apiKey || '').trim();
    const model = curModel();
    if (prov !== 'free' && !key) throw missingError('missing_key');
    if (!model) throw missingError('missing_model');

    const ctrl = new AbortController();
    rt.abort = ctrl;
    const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
    const payload = {
      systemInstruction: { parts: [{ text: o.system || SYSTEM_PROMPT }] },
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'image/jpeg', data: imageB64 } },
          { text: userText }
        ]
      }],
      generationConfig: {
        temperature: typeof o.temperature === 'number' ? o.temperature : 0.1,
        maxOutputTokens: o.maxTokens || 2048
      }
    };
    try {
      if (prov === 'free') {
        // Бесплатный Gemini: ключ хранится в прокси, в приложении его нет.
        return await callProxy({ op: 'gemini', model, body: payload }, { signal: ctrl.signal });
      }
      let r;
      try {
        r = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: ctrl.signal
        });
      } catch (err) {
        if (err && err.name === 'AbortError') throw missingError('timeout');
        throw missingError('network');
      }
      const raw = await r.text();
      let data = null; try { data = JSON.parse(raw); } catch {}
      if (!r.ok) throw makeApiError(r.status, data, raw, r.headers);
      return data;
    } finally {
      clearTimeout(timer);
      if (rt.abort === ctrl) rt.abort = null;
    }
  }

  // OpenAI-совместимый POST /chat/completions (DeepSeek, Mistral).
  async function postOpenAI(baseUrl, key, payload) {
    const ctrl = new AbortController();
    rt.abort = ctrl;
    const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
    try {
      let r;
      try {
        r = await fetch(baseUrl + '/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: JSON.stringify(payload),
          signal: ctrl.signal
        });
      } catch (err) {
        if (err && err.name === 'AbortError') throw missingError('timeout');
        throw missingError('network');
      }
      const raw = await r.text();
      let data = null; try { data = JSON.parse(raw); } catch {}
      if (!r.ok) throw makeApiError(r.status, data, raw, r.headers);
      return data;
    } finally {
      clearTimeout(timer);
      if (rt.abort === ctrl) rt.abort = null;
    }
  }

  function extractText(data) {
    const c = data && data.candidates && data.candidates[0];
    if (!c) return '';
    const parts = (c.content && c.content.parts) || [];
    return parts
      .filter((p) => p && !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
  }

  function extractOpenAIText(data) {
    const ch = data && data.choices && data.choices[0];
    if (!ch) return '';
    const c = ch.message && ch.message.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p && (p.text || p.content)) || '')).join('');
    return '';
  }
  function extractOpenAIFinish(data) {
    const ch = data && data.choices && data.choices[0];
    return (ch && ch.finish_reason) || '';
  }

  // Запрос к vision-провайдеру (Gemini или Mistral Pixtral) с картинкой экрана.
  async function runVisionProvider(frame, prompt, opts) {
    const o = opts || {};
    const prov = providerId();
    const key = (settings.apiKey || '').trim();
    const model = curModel();
    if (prov !== 'free' && !key) throw missingError('missing_key');
    if (!model) throw missingError('missing_model');
    if (prov === 'gemini' || prov === 'free') {
      const data = await callGemini(frame.b64, prompt, o);
      const pf = data && data.promptFeedback && data.promptFeedback.blockReason;
      const cand = data && data.candidates && data.candidates[0];
      return { text: extractText(data), finish: (cand && cand.finishReason) || '', block: pf || '' };
    }
    if (prov === 'mistral') {
      const data = await postOpenAI(MISTRAL_BASE, key, {
        model,
        messages: [
          { role: 'system', content: o.system || SYSTEM_PROMPT },
          { role: 'user', content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: 'data:image/jpeg;base64,' + frame.b64 }
          ] }
        ],
        temperature: typeof o.temperature === 'number' ? o.temperature : 0.1,
        max_tokens: o.maxTokens || 1200, stream: false
      });
      return { text: extractOpenAIText(data), finish: extractOpenAIFinish(data), block: '' };
    }
    throw new Error('Неизвестный сервис ИИ');
  }

  async function callDeepSeekText(userText, opts) {
    const o = opts || {};
    const key = (settings.apiKey || '').trim();
    const model = curModel() || 'deepseek-flash';
    if (!model) throw missingError('missing_model');
    const payload = {
      model,
      messages: [
        { role: 'system', content: o.system || TEXT_SYSTEM_PROMPT },
        { role: 'user', content: userText }
      ],
      temperature: typeof o.temperature === 'number' ? o.temperature : 0.1,
      max_tokens: o.maxTokens || 1800, stream: false
    };
    let data;
    if (providerId() === 'deepseek' && !key) {
      // Бесплатный DeepSeek: ключ хранится в прокси. Если DeepSeek недоступен (402/429/5xx),
      // прокси сам отвечает через Gemini и помечает ответ полем proxyFallback.
      data = await callProxy({ op: 'deepseek', model, body: payload }, { signal: o.signal, timeoutMs: REQ_TIMEOUT_MS });
      if (data && data.proxyFallback) {
        rt.proxyFallback = true;
        logEvent(`DeepSeek недоступен → ответ дал резерв Gemini`);
      }
    } else {
      if (!key) throw missingError('missing_key');
      data = await postOpenAI(DEEPSEEK_BASE, key, payload);
    }
    return { text: extractOpenAIText(data), finish: extractOpenAIFinish(data) };
  }

  // Контекст прошлых ответов: чтобы новый вопрос после прокрутки решался отдельно,
  // а старый (видимый ещё раз) не решался повторно.
  function prevAnswersContext(n) {
    const prev = history.slice(-(n || 2));
    if (!prev.length) return '';
    return prev.map((h, i) => `№${h.n || (history.length - prev.length + i + 1)}: ` + String(h.text || '').replace(/\s+/g, ' ').slice(0, 600)).join('\n');
  }

  function buildUserPrompt() {
    let p = 'Новый кадр с камеры iPad. Действуй по правилам.';
    const pc = prevAnswersContext(2);
    if (pc) {
      p += '\n\nТвои прошлые ответы (для контекста; не повторяй их; если на экране новый вопрос ниже — реши именно его):\n' + pc;
    }
    return p;
  }

  function buildCheckPrompt(draft) {
    return 'Проверь ответ на вопрос с этого кадра. Реши его заново и сверь с черновиком.\n' +
      'Особое внимание: «неверно», «кроме», «всё кроме», «наименьшее/наибольшее», несколько верных вариантов, единицы измерения, знаки, отрицания, пропущенные части вопроса.\n' +
      'ЧЕРНОВИК ОТВЕТА:\n"""\n' + String(draft || '').slice(0, 3000) + '\n"""\n' +
      'Если черновик верен — верни его без изменений. Если есть ошибка или ответ неполный — верни исправленный готовый ответ в том же формате (первой строкой «Ответ: …», затем краткий разбор). Не упоминай черновик и проверку. Если кадр нечитаем — верни ровно UNCLEAR.';
  }

  const OCR_TEXT_LIMIT = 9000;
  function buildTextPrompt(ocrText) {
    let p = 'Текст, распознанный с экрана монитора:\n"""\n' + String(ocrText || '').slice(0, OCR_TEXT_LIMIT) + '\n"""\n\nРеши задачу с экрана и дай готовый ответ. Если на экране несколько вопросов или таблица — реши тот вопрос, который сейчас виден и ещё не решён (новый, обычно ниже), и не повторяй уже данные ответы.';
    const pc = prevAnswersContext(2);
    if (pc) {
      p += '\n\nТвои прошлые ответы (для контекста; не повторяй их; если на экране виден старый вопрос и новый — реши новый):\n' + pc;
    }
    return p;
  }

  function buildTextCheckPrompt(ocrText, draft) {
    return 'Текст, распознанный с экрана монитора (OCR, возможны мелкие ошибки распознавания):\n"""\n' + String(ocrText || '').slice(0, OCR_TEXT_LIMIT) + '\n"""\n\n' +
      'ЧЕРНОВИК ОТВЕТА:\n"""\n' + String(draft || '').slice(0, 3000) + '\n"""\n\n' +
      'Проверь ответ: реши задачу заново и найди ошибку, если она есть. Особое внимание: «неверно», «кроме», «всё кроме», «наименьшее/наибольшее», несколько верных вариантов, единицы измерения, знаки, отрицания, пропущенные пункты. Если черновик верен — верни его без изменений. Если есть ошибка или ответ неполный — верни исправленный готовый ответ в том же формате (первой строкой «Ответ: …», затем краткий разбор). Не упоминай черновик и проверку. Если текста нет — верни ровно UNCLEAR.';
  }

  const OCR_ERROR_TEXT = {
    ocr_missing: 'Модуль распознавания текста (OCR) не загрузился. Проверь интернет и обнови страницу.',
    ocr_load: 'Не удалось запустить распознавание текста на устройстве. Обнови страницу или выбери другой сервис в настройках.',
    ocr_timeout: 'Распознавание текста зависло. Попробуй ещё раз; если повторяется — включи приближение 2×–3× или выбери другой сервис.',
    ocr_init_timeout: 'Распознавание текста долго запускается (первый раз грузит модуль). Проверь интернет; следующий раз будет быстрее.',
    ocr_image: 'Не удалось обработать кадр для распознавания текста. Попробуй ещё раз.',
    ocr_image_timeout: 'Не удалось обработать кадр для распознавания текста. Попробуй ещё раз.'
  };

  function friendlyError(e, provArg) {
    const id = PROVIDERS[provArg] ? provArg : providerId();
    const short = PROVIDERS[id].short;
    if (!e) return 'Неизвестная ошибка';
    if (e.code && OCR_ERROR_TEXT[e.code]) return OCR_ERROR_TEXT[e.code];
    if (e.code === 'network') {
      if (id === 'gemini') return 'Нет связи с Gemini. Проверь интернет; если интернет есть — Google блокирует Gemini API из России, включи VPN или выбери «Gemini бесплатно (без ключа)».';
      return 'Нет связи с ' + short + '. Проверь интернет и попробуй снова.';
    }
    if (e.code === 'timeout') return short + ' не ответил вовремя. Проверь интернет и попробуй ещё раз.';
    if (e.code === 'missing_key') return 'Вставь API-ключ ' + short + '.';
    if (e.code === 'missing_model') return 'Не выбрана модель — обнови список моделей.';
    if (isGeoBlocked(e)) return GEO_BLOCK_TEXT;
    if (e.status === 402) return 'На DeepSeek закончились средства (баланс API). Пополни баланс на platform.deepseek.com или выбери другой сервис.';
    if (e.status === 401 || e.status === 403) {
      if (id === 'gemini') return 'Ключ не принят. Проверь, что ключ скопирован целиком и включён Gemini API.';
      return 'Ключ ' + short + ' не принят. Проверь, что ключ скопирован целиком.';
    }
    if (e.status === 400 && /api key/i.test(e.message || '')) return 'Ключ не подошёл. Скопируй его из AI Studio ещё раз.';
    if (e.status === 400) return short + ' отклонил запрос: ' + String(e.message || '').slice(0, 150);
    if (e.status === 404) return 'Модель не найдена. Обнови список моделей и выбери другую.';
    if (e.status === 429) return 'Слишком много запросов — подожди минуту и повтори.';
    if (e.status >= 500) return 'Сервис ' + short + ' временно недоступен. Попробуй ещё раз.';
    return e.message || String(e);
  }

  // ===== OCR на устройстве (для DeepSeek, который не принимает картинки) =====
  let ocrWorker = null;
  let ocrWorkerPromise = null;
  let ocrWorkCanvas = null;

  function ocrBaseUrl() { return new URL('./vendor/tesseract/', location.href).href; }

  async function getOcrWorker() {
    if (ocrWorker) return ocrWorker;
    if (ocrWorkerPromise) return ocrWorkerPromise;
    if (typeof Tesseract === 'undefined') throw missingError('ocr_missing');
    const base = ocrBaseUrl();
    ocrWorkerPromise = Tesseract.createWorker(OCR_LANGS, 1, {
      workerPath: base + 'worker.min.js',
      corePath: base,
      langPath: base + 'lang',
      gzip: false,
      workerBlobURL: false,
      logger: () => {}
    }).then(async (w) => {
      await w.setParameters({ tessedit_pageseg_mode: '3', preserve_interword_spaces: '1' });
      ocrWorker = w;
      return w;
    }).catch((e) => {
      ocrWorkerPromise = null;
      throw e;
    });
    return ocrWorkerPromise;
  }

  async function dropOcrWorker() {
    const w = ocrWorker;
    ocrWorker = null;
    ocrWorkerPromise = null;
    if (w) { try { await w.terminate(); } catch {} }
  }

  function withTimeout(promise, ms, code) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => { const e = new Error(code); e.code = code; reject(e); }, ms);
      })
    ]).finally(() => clearTimeout(timer));
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(missingError('ocr_image'));
      img.src = src;
    });
  }

  // Готовим кадр для OCR: серый, Otsu-порог, инверсия для тёмного фона,
  // чтобы Tesseract уверенно читал светлый текст на тёмном экране.
  async function frameToOcrCanvas(b64) {
    const img = await loadImage('data:image/jpeg;base64,' + b64);
    const nw = img.naturalWidth || img.width || 2;
    const nh = img.naturalHeight || img.height || 2;
    const sc = Math.min(1, 1600 / Math.max(nw, nh));
    const W = Math.max(2, Math.round(nw * sc));
    const H = Math.max(2, Math.round(nh * sc));
    if (!ocrWorkCanvas) ocrWorkCanvas = document.createElement('canvas');
    ocrWorkCanvas.width = W;
    ocrWorkCanvas.height = H;
    const ctx = ocrWorkCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const imgData = ctx.getImageData(0, 0, W, H);
    const d = imgData.data;
    const hist = new Array(256).fill(0);
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      d[i] = d[i + 1] = d[i + 2] = g;
      hist[g]++;
      sum += g;
    }
    const total = W * H;
    const mean = sum / total;
    let sumB = 0, wB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    const inv = mean < 128;
    for (let i = 0; i < d.length; i += 4) {
      const v = inv ? 255 - d[i] : d[i];
      const b = v > thr ? 255 : 0;
      d[i] = d[i + 1] = d[i + 2] = b;
      d[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return ocrWorkCanvas;
  }

  function cleanOcrText(t) {
    return String(t || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  }
  function normOcrText(t) {
    return cleanOcrText(t).toLowerCase().replace(/[^a-zа-яё0-9]+/gi, ' ').trim();
  }

  // Один проход OCR с заданным режимом разметки страницы Tesseract.
  async function ocrPass(worker, canvas, psm) {
    await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' });
    const res = await withTimeout(worker.recognize(canvas), OCR_TIMEOUT_MS, 'ocr_timeout');
    const data = (res && res.data) || {};
    const text = cleanOcrText(data.text);
    return { text, confidence: Number(data.confidence) || 0, len: normOcrText(text).length };
  }

  async function recognizeScreenText(b64) {
    const t0 = performance.now();
    try {
      const worker = await withTimeout(getOcrWorker(), OCR_TIMEOUT_MS + 10000, 'ocr_init_timeout');
      const canvas = await withTimeout(frameToOcrCanvas(b64), 5000, 'ocr_image_timeout');
      // PSM 3 (авторазметка) хорошо читает тесты с вариантами, а PSM 6 (единый блок)
      // точнее на простых строках. Если основной проход вышел слабым — пробуем второй
      // и берём результат с большим количеством осмысленного текста.
      const first = await ocrPass(worker, canvas, '3');
      let best = first;
      if (first.len < 80 || first.confidence < 55) {
        const second = await ocrPass(worker, canvas, '6');
        const score1 = first.len * (0.5 + first.confidence / 100);
        const score2 = second.len * (0.5 + second.confidence / 100);
        if (score2 > score1) best = second;
      }
      return { text: best.text, confidence: best.confidence, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      if (e && /ocr_timeout/.test(e.code || '')) await dropOcrWorker();
      if (e && !e.code) {
        const err = new Error(String((e && e.message) || e));
        err.code = 'ocr_load';
        throw err;
      }
      throw e;
    }
  }

  // ===== UI =====
  function showView(name) {
    for (const id of ['#viewSetup', '#viewStart', '#viewObserve']) {
      const el = $(id);
      if (el) el.hidden = id !== '#view' + name.charAt(0).toUpperCase() + name.slice(1);
    }
    if (name === 'observe') requestAnimationFrame(() => { try { updateCropOverlay(); } catch {} });
  }

  // ===== Полный экран =====
  function isStandalone() {
    return !!(window.navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches));
  }
  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function updateFullscreenButton() {
    const on = isFullscreen();
    const btn = $('#btnFullscreen');
    if (btn) {
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-label', on ? 'Выйти из полноэкранного режима' : 'На весь экран');
      btn.title = on ? 'Выйти из полноэкранного режима' : 'На весь экран';
    }
    const st = $('#btnFullscreenStart');
    if (st) st.textContent = on ? 'Выйти из полного экрана' : 'На весь экран';
  }
  let toastTimer = null;
  function showToast(text, ms) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms || 5000);
  }
  async function requestFullscreen() {
    if (isFullscreen()) return true;
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) return false;
    try {
      const p = req.call(el, { navigationUI: 'hide' });
      if (p && p.then) await p;
      return true;
    } catch { return false; }
  }
  async function exitFullscreen() {
    try {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch {}
  }
  async function toggleFullscreen(showHint) {
    if (isFullscreen()) { await exitFullscreen(); return; }
    const ok = await requestFullscreen();
    if (!ok && showHint) {
      showToast('Safari на iPhone не умеет прятать вкладки по кнопке. Нажми «Поделиться» → «На экран „Домой“» — приложение откроется без вкладок и адресной строки, на весь экран.', 8000);
    }
  }

  function setSetupStatus(text, isError) {
    const el = $('#setupStatus');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('error-text', false);
    el.style.color = isError ? '#ff9d9d' : '';
  }

  function showStartError(msg) {
    const el = $('#startError');
    el.textContent = msg;
    el.hidden = false;
  }
  function hideStartError() { const el = $('#startError'); el.hidden = true; el.textContent = ''; }

  function setSheetMsg(text, isError) {
    const el = $('#sheetMsg');
    if (!el) return;
    el.textContent = text || '';
    el.style.color = isError ? '#ff9d9d' : '';
  }

  function setStatus(kind, text) {
    statusState = { kind, text };
    const dot = $('#statusDot'), st = $('#statusText');
    if (!dot || !st) return;
    dot.className = 'dot ' + kind;
    st.textContent = text;
  }

  function showErrBar(text) {
    $('#errText').textContent = text;
    $('#errBar').hidden = false;
  }
  function hideErrBar() { $('#errBar').hidden = true; }

  function appendInline(parent, text) {
    const re = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      if (tok.startsWith('**')) {
        const b = document.createElement('strong');
        b.textContent = tok.slice(2, -2);
        parent.appendChild(b);
      } else {
        const c = document.createElement('code');
        c.textContent = tok.slice(1, -1);
        parent.appendChild(c);
      }
      last = m.index + tok.length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function renderAnswerBody(container, text) {
    container.innerHTML = '';
    const chunks = String(text).split('```');
    chunks.forEach((chunk, i) => {
      if (i % 2 === 1) {
        const code = chunk.replace(/^[^\n]*\n/, '').replace(/\n+$/, '');
        const pre = document.createElement('pre');
        pre.className = 'code';
        pre.textContent = code;
        container.appendChild(pre);
      } else {
        const trimmed = chunk.replace(/^\n+|\n+$/g, '');
        if (!trimmed) return;
        const div = document.createElement('div');
        div.className = 'prose';
        trimmed.split('\n').forEach((line, li) => {
          if (li) div.appendChild(document.createElement('br'));
          appendInline(div, line);
        });
        container.appendChild(div);
      }
    });
  }

  // Вытаскивает итоговую строку «Ответ: …» наверх, даже если модель написала её в конце.
  // Возвращает { top, rest }: top — итоговая строка, rest — всё остальное (разбор/проверка).
  function extractTopAnswer(text) {
    const s = String(text || '').trim();
    if (!s) return { top: '', rest: '' };
    const lines = s.split('\n');
    // Строки внутри блока кода не трогаем: «Ответ: …» там — часть кода
    let fence = false;
    const inCode = lines.map((l) => {
      const inside = fence;
      if (((l.match(/```/g) || []).length % 2) === 1) fence = !fence;
      return inside;
    });
    let idx = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (inCode[i]) continue;
      const plain = lines[i].trim().replace(/^\*\*|\*\*$/g, '').trim();
      const m = plain.match(/^Ответ\s*[:—–-]\s*(.+)$/i);
      if (m && /[0-9A-Za-zА-Яа-яЁё]/.test(m[1])) { idx = i; break; }
    }
    if (idx === -1) return { top: '', rest: s };
    const rest = lines.filter((_, i) => i !== idx).join('\n').trim();
    return { top: lines[idx].trim(), rest };
  }

  function renderAnswer(box, text, at, num, via) {
    box.innerHTML = '';
    const meta = document.createElement('div');
    meta.className = 'answer-meta';
    const t = new Date(at || Date.now());
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    meta.textContent = `Ответ №${num || stats.count || history.length} · ${hh}:${mm}` + (via === 'gemini-fallback' ? ' · резерв Gemini' : '');
    box.appendChild(meta);

    const { top, rest } = extractTopAnswer(text);
    if (top) {
      const topEl = document.createElement('div');
      topEl.className = 'answer-top' + (top.length <= 80 ? ' size-xl' : ' size-lg');
      renderAnswerBody(topEl, top);
      box.appendChild(topEl);
    }
    if (rest || !top) {
      const body = document.createElement('div');
      body.className = 'answer-text';
      const len = rest.length;
      body.classList.add(top
        ? (len <= 220 ? 'size-md' : 'size-sm')
        : (len <= 80 ? 'size-xl' : len <= 220 ? 'size-lg' : len <= 600 ? 'size-md' : 'size-sm'));
      renderAnswerBody(body, rest);
      box.appendChild(body);
    }
  }

  function updatePreviewMirror() {
    const mirror = settings.camera === 'user';
    const el = $('#previewBig');
    if (el) el.classList.toggle('mirror', mirror);
  }

  // Показывает все последние ответы стопкой: свежий — сверху (виден сразу), прошлые — ниже.
  // Так после прокрутки экрана новый вопрос не затирает предыдущий ответ.
  const MAX_SHOWN_ANSWERS = 12;
  function renderCurrent() {
    const box = $('#answerBox'), empty = $('#answerEmpty');
    if (!box || !empty) return;
    const has = history.length > 0;
    if (!has) {
      box.hidden = true;
      box.innerHTML = '';
      empty.hidden = false;
    } else {
      empty.hidden = true;
      box.hidden = false;
      const numbered = history.map((item, i) => ({ item, n: item.n || (i + 1) }));
      const shown = numbered.slice(-MAX_SHOWN_ANSWERS).reverse();
      box.innerHTML = '';
      const stack = document.createElement('div');
      stack.className = 'answer-stack';
      shown.forEach((entry, idx) => {
        const card = document.createElement('section');
        card.className = 'answer-card' + (idx === 0 ? ' is-new' : ' is-prev');
        card.dataset.num = String(entry.n);
        renderAnswer(card, entry.item.text, entry.item.at, entry.n, entry.item.via);
        if (idx > 0) card.setAttribute('aria-label', `Предыдущий ответ №${entry.n}`);
        stack.appendChild(card);
      });
      if (numbered.length > MAX_SHOWN_ANSWERS) {
        const more = document.createElement('div');
        more.className = 'answer-more';
        more.textContent = `Показаны последние ${MAX_SHOWN_ANSWERS} из ${numbered.length}`;
        stack.appendChild(more);
      }
      box.appendChild(stack);
      const wrap = $('#answerWrap');
      if (wrap) wrap.scrollTop = 0;
    }
    // Камера — полноценная панель справа (или сверху на телефоне), её можно скрыть в настройках
    const panel = $('#camPanel');
    if (panel) panel.hidden = !settings.showPreview;
    const ob = $('#observeBody');
    if (ob) ob.classList.toggle('no-cam', !settings.showPreview);
    const qc = $('#qCount');
    if (qc) qc.textContent = stats.count ? `Вопросов: ${stats.count}` : '';
    updatePreviewMirror();
    updateCropOverlay();
    updateCameraBar();
    // Safari не запускает видео, которое было скрыто при назначении потока
    const pv = $('#previewBig');
    if (pv && settings.showPreview && pv.paused && pv.srcObject) { try { pv.play().catch(() => {}); } catch {} }
  }

  // ===== Настройки: форма =====
  function fillModelSelect(sel, models, selected) {
    if (!sel) return;
    const list = Array.isArray(models) ? [...models] : [];
    if (selected && !list.includes(selected)) list.unshift(selected);
    sel.innerHTML = '';
    for (const id of list) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = id;
      sel.appendChild(o);
    }
    if (selected) sel.value = selected;
  }

  function fillProviderSelect(sel) {
    if (!sel) return;
    sel.innerHTML = '';
    for (const pid of PROVIDER_ORDER) {
      const o = document.createElement('option');
      o.value = pid;
      o.textContent = PROVIDERS[pid].label;
      sel.appendChild(o);
    }
    sel.value = providerId();
  }

  function updateProviderUI(scope) {
    const cfg = providerCfg();
    const free = !!cfg.free;
    if (scope === 'setup') {
      const sel = $('#selProviderSetup'); if (sel) sel.value = providerId();
      const lbl = $('#keyLabelSetup'); if (lbl) lbl.textContent = cfg.keyTitle;
      const inp = $('#inpKey'); if (inp) inp.placeholder = cfg.keyPlaceholder;
      if (inp) {
        inp.disabled = free;
        const field = inp.closest('.field'); if (field) field.hidden = free;
      }
      const hint = $('#keyHintSetup'); if (hint) hint.textContent = cfg.keyHint + ' Ключ хранится только на этом iPad.';
    } else {
      const sel = $('#setProvider'); if (sel) sel.value = providerId();
      const lbl = $('#setKeyLabel'); if (lbl) lbl.textContent = cfg.keyTitle;
      const inp = $('#setKey'); if (inp) inp.placeholder = cfg.keyPlaceholder;
      if (inp) {
        inp.disabled = free;
        const field = inp.closest('.field'); if (field) field.hidden = free;
      }
      const hint = $('#setKeyHint'); if (hint) hint.textContent = cfg.keyHint;
    }
  }

  function showSetupModels() {
    const list = availModels();
    const cur = settings.model || list[0] || '';
    const shown = list.slice();
    if (cur && !shown.includes(cur)) shown.unshift(cur);
    fillModelSelect($('#selModel'), shown, cur);
    const field = $('#modelField');
    if (field) field.hidden = !shown.length;
  }

  function setKeyForProvider(prov, raw) {
    const val = String(raw || '').trim();
    settings.keys[prov] = val;
    if (settings.provider === prov) settings.apiKey = val;
    saveSettings();
  }

  function setModelForProvider(prov, model) {
    const m = String(model || '');
    settings.models[prov] = m;
    if (settings.provider === prov) settings.model = m;
    saveSettings();
  }

  function applyProviderSwitch(pid) {
    if (!PROVIDERS[pid]) return false;
    settings.provider = pid;
    if (!settings.models[pid]) {
      const first = (PROVIDERS[pid].models[0] || '');
      if (first) settings.models[pid] = first;
    }
    settings.apiKey = settings.keys[pid] || '';
    settings.model = settings.models[pid] || (PROVIDERS[pid].models[0] || '');
    saveSettings();
    syncModelsCache();
    updateProviderUI('setup');
    updateProviderUI('settings');
    return true;
  }

  function syncSensButtons() {
    $$('#segSens button').forEach((b) => b.classList.toggle('active', b.dataset.v === settings.sensitivity));
  }

  function syncZoomButtons() {
    const z = String(settings.zoom || '1');
    $$('#segZoomSet button').forEach((b) => b.classList.toggle('active', b.dataset.v === z));
    const v = $('#zoomValue');
    if (v) v.textContent = zoomFactor() + '×';
    const i = ZOOM_VALUES.indexOf(z);
    const out = $('#btnZoomOut'), inc = $('#btnZoomIn');
    if (out) out.disabled = i <= 0;
    if (inc) inc.disabled = i >= ZOOM_VALUES.length - 1;
  }

  function updateCameraBar() {
    const name = settings.camera === 'user' ? 'Передняя' : (settings.camera.startsWith('device:') ? 'Камера' : 'Задняя');
    const n1 = $('#camName'); if (n1) n1.textContent = name;
    const n2 = $('#camPanelName'); if (n2) n2.textContent = name;
    const zn = $('#camZoomNote'); if (zn) zn.textContent = zoomFactor() + '×';
    syncZoomButtons();
  }

  // Кнопки «−» и «+» прямо на экране наблюдения: шаг по ZOOM_VALUES
  // (0.5× → 1× → 1.5× → 2× → 3×).
  function stepZoom(dir) {
    const cur = String(settings.zoom || '1');
    let i = ZOOM_VALUES.indexOf(cur);
    if (i < 0) i = 1;
    const next = ZOOM_VALUES[Math.max(0, Math.min(ZOOM_VALUES.length - 1, i + dir))];
    if (next === cur) return;
    settings.zoom = next;
    saveSettings();
    applyZoomChange();
    if (rt.running) {
      const zf = zoomFactor();
      if (zf < 1) {
        setStatus('settling', `Масштаб ${zf}× — пересматриваю экран…`);
        setDiag(`масштаб ${zf}×: весь кадр уменьшен с запасом по краям — проверяю экран`);
      } else {
        setStatus('settling', `Приближение ${zf}× — пересматриваю экран…`);
        setDiag(`приближение ${zf}×: в кадр для ИИ идёт центральная часть, наведи монитор в синюю рамку`);
      }
    }
  }

  async function flipCamera() {
    if (!rt.running) return;
    const next = settings.camera === 'user' ? 'auto' : 'user';
    settings.camera = next;
    saveSettings();
    updateCameraBar();
    updatePreviewMirror();
    const btn = $('#btnFlipCamera');
    if (btn) btn.disabled = true;
    const token = cancelInFlight();
    setStatus('thinking', 'Переключаю камеру…');
    setDiag(next === 'user' ? 'включаю переднюю камеру…' : 'включаю заднюю камеру…');
    try {
      await startCamera();
      if (token !== rt.token || !rt.running) return;
      resetDetection();
      rt.forcedAt = performance.now() + 300;
      rt.forcedReason = 'retry';
      rt.authError = '';
      hideErrBar();
      setStatus('watching', 'Смотрю на экран');
      setDiag(next === 'user' ? 'камера: передняя' : 'камера: задняя');
      logEvent(`камера: ${next === 'user' ? 'передняя' : 'задняя'}`);
    } catch (e) {
      if (token !== rt.token || !rt.running) return;
      setStatus('error', 'Камера не переключилась');
      showErrBar(cameraErrorText(e));
      logEvent(`<- камера не переключилась: ${(e && e.message) || e}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // Синяя рамка на превью показывает, какую часть кадра видит ИИ при приближении.
  function updateCropOverlay() {
    const v = $('#video');
    const c = computeCrop();
    const zf = zoomFactor();
    const zoomed = zf > 1;
    const zoomedOut = zf < 1;
    const frame = document.querySelector('.preview-frame');
    if (frame) {
      frame.classList.toggle('zoomed', zoomed);
      frame.classList.toggle('zoom-out', zoomedOut);
    }
    const pairs = [['#previewBig', '#cropBoxBig']];
    for (const [vidSel, boxSel] of pairs) {
      const vid = $(vidSel), box = $(boxSel);
      if (!box) continue;
      if (!zoomed || !vid || vid.hidden || !v || !v.videoWidth || vid.clientWidth < 2) { box.hidden = true; continue; }
      const cw = vid.clientWidth, ch = vid.clientHeight;
      const vw = v.videoWidth, vh = v.videoHeight;
      const s = Math.max(cw / vw, ch / vh); // как object-fit: cover в превью
      const dw = vw * s, dh = vh * s;
      const ox = (cw - dw) / 2, oy = (ch - dh) / 2;
      let left = Math.max(0, ox + c.x * dw), right = Math.min(cw, ox + (c.x + c.w) * dw);
      const top = Math.max(0, oy + c.y * dh), bottom = Math.min(ch, oy + (c.y + c.h) * dh);
      if (settings.camera === 'user') { const nl = cw - right, nr = cw - left; left = nl; right = nr; }
      if (right - left < 4 || bottom - top < 4) { box.hidden = true; continue; }
      box.hidden = false;
      box.style.left = left + 'px';
      box.style.top = top + 'px';
      box.style.width = (right - left) + 'px';
      box.style.height = (bottom - top) + 'px';
    }
  }

  function refreshCameraSelect() {
    const sel = $('#setCamera');
    if (!sel) return;
    const cur = settings.camera;
    sel.innerHTML = '';
    const add = (value, label) => {
      const o = document.createElement('option');
      o.value = value; o.textContent = label; sel.appendChild(o);
    };
    add('auto', 'Задняя камера (основная)');
    add('user', 'Передняя камера');
    if (cur && cur.startsWith('device:') && !Array.from(sel.options).some((o) => o.value === cur)) {
      add(cur, 'Выбранная камера');
    }
    sel.value = Array.from(sel.options).some((o) => o.value === cur) ? cur : 'auto';
    if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then((devs) => {
        const existing = new Set(Array.from(sel.options).map((o) => o.value));
        const seen = new Set();
        devs.filter((d) => d.kind === 'videoinput').forEach((d) => {
          if (!d.deviceId || d.deviceId === 'default') return;
          const val = 'device:' + d.deviceId;
          if (existing.has(val) || seen.has(val)) return;
          seen.add(val);
          const label = d.label || 'Камера';
          add(val, label);
        });
        sel.value = Array.from(sel.options).some((o) => o.value === cur) ? cur : 'auto';
      }).catch(() => {});
    }
  }

  function populateSettingsForm() {
    updateProviderUI('settings');
    $('#setKey').value = settings.apiKey || '';
    const list = availModels().slice();
    const cur = settings.model || list[0] || '';
    if (cur && !list.includes(cur)) list.unshift(cur);
    fillModelSelect($('#setModel'), list, cur);
    syncSensButtons();
    syncZoomButtons();
    $('#setPreview').checked = !!settings.showPreview;
    const dbl = $('#chkDoubleCheck');
    if (dbl) dbl.checked = settings.doubleCheck !== false;
    refreshCameraSelect();
    if (rt.running && rt.activeModel && rt.activeModel !== settings.model) {
      setSheetMsg('Сейчас используется резервная модель: ' + rt.activeModel);
    } else {
      setSheetMsg('');
    }
  }

  function openSettings() {
    populateSettingsForm();
    sheetOpen = true;
    const sheet = $('#settingsSheet'), bd = $('#sheetBackdrop');
    sheet.hidden = false; bd.hidden = false;
    requestAnimationFrame(() => {
      sheet.classList.add('open');
      bd.classList.add('open');
    });
  }

  function closeSettings() {
    if (!sheetOpen) return;
    sheetOpen = false;
    const sheet = $('#settingsSheet'), bd = $('#sheetBackdrop');
    sheet.classList.remove('open');
    bd.classList.remove('open');
    setTimeout(() => {
      if (!sheetOpen) { sheet.hidden = true; bd.hidden = true; }
    }, 240);
  }

  // ===== Камера =====
  function stopStreamOnly() {
    if (rt.stream) {
      try { rt.stream.getTracks().forEach((t) => t.stop()); } catch {}
    }
    rt.stream = null;
    rt.videoReady = false;
    for (const id of ['#video', '#previewBig']) {
      const el = $(id);
      if (el) { try { el.srcObject = null; } catch {} }
    }
  }

  async function startCamera() {
    stopStreamOnly();
    const vc = { width: { ideal: 1920 }, height: { ideal: 1440 }, frameRate: { ideal: 30 } };
    if (settings.camera.startsWith('device:')) vc.deviceId = { exact: settings.camera.slice(7) };
    else if (settings.camera === 'user') vc.facingMode = { ideal: 'user' };
    else vc.facingMode = { ideal: 'environment' };

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: vc, audio: false });
    } catch (e) {
      if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError' || e.name === 'TypeError')) {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } else {
        throw e;
      }
    }
    rt.stream = stream;

    for (const id of ['#video', '#previewBig']) {
      const el = $(id);
      el.muted = true;
      el.playsInline = true;
      el.srcObject = stream;
      try { await el.play(); } catch {}
    }

    const v = $('#video');
    await new Promise((resolve) => {
      if (v.readyState >= 2 && v.videoWidth > 0) return resolve();
      let done = false;
      const ok = () => { if (!done) { done = true; resolve(); } };
      v.addEventListener('loadeddata', ok, { once: true });
      v.addEventListener('canplay', ok, { once: true });
      setTimeout(ok, 5000);
    });
    if (!v.videoWidth) await new Promise((r) => setTimeout(r, 700));
    if (!rt.stream) throw new Error('camera_stopped');
    if (!v.videoWidth) throw new Error('camera_no_frames');
    rt.videoReady = true;
    refreshCameraSelect();
    updatePreviewMirror();
    updateCropOverlay();
  }

  function cameraErrorText(e) {
    const m = (e && e.message) || '';
    if (m === 'insecure') return 'Камера работает только по HTTPS-адресу. Открой приложение по ссылке https://…';
    if (m === 'no_camera_api') return 'Safari не даёт доступ к камере. Открой приложение в Safari (не внутри Telegram или другого приложения).';
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return 'Доступ к камере запрещён. Нажми «Начать следить» ещё раз и выбери «Разрешить». Если не помогает: Настройки → Safari → Камера → разрешить.';
    if (e && e.name === 'NotFoundError') return 'Камера не найдена на этом устройстве.';
    if (e && e.name === 'NotReadableError') return 'Камера занята другим приложением. Закрой его и нажми «Начать следить» снова.';
    if (m === 'camera_no_frames') return 'Камера не отдаёт картинку. Закрой приложение и открой заново.';
    if (m === 'no_models') return `Не удалось получить список моделей ${providerShort()}. Проверь ключ и интернет.`;
    if (m === 'no_key') return `Нужен API-ключ ${providerShort()} — открой настройки и вставь ключ.`;
    if (m === 'no_camera_fallback') return 'Не удалось запустить камеру.';
    return 'Не удалось запустить камеру: ' + (m || 'неизвестная ошибка');
  }

  // ===== Wake Lock =====
  async function requestWakeLock() {
    try {
      if (navigator.wakeLock && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch {}
  }
  function releaseWakeLock() {
    try { if (wakeLock) wakeLock.release(); } catch {}
    wakeLock = null;
  }
  function onVisibility() {
    if (document.visibilityState === 'visible' && rt.running) {
      requestWakeLock();
      const v = $('#video');
      if (v && v.paused) { try { v.play().catch(() => {}); } catch {} }
    }
  }

  // ===== Логика наблюдения =====
  function resetDetection() {
    rt.baseline = null;
    rt.prevSig = null;
    rt.prevMotion = 0;
    rt.stableCount = 0;
    rt.startTicks = 0;
    rt.sentNoise = 0;
    rt.nextAskAt = 0;
    rt.pollAt = 0;
    rt.pollEvery = POLL_MS;
    rt.lastAskAt = 0;
    rt.changeHoldUntil = 0;
    rt.forcedAt = 0;
    rt.forcedReason = '';
    rt.unclearRetries = 0;
    rt.noNewRetries = 0;
  }

  function scheduleForced(sec, reason, label) {
    rt.forcedAt = performance.now() + sec * 1000;
    rt.forcedReason = reason || '';
    rt.waitLabel = label || '';
  }

  function cancelInFlight() {
    rt.token++;
    rt.inFlight = false;
    rt.authError = '';
    try { if (rt.abort) rt.abort.abort(); } catch {}
    return rt.token;
  }

  function tick() {
    if (!rt.running || !rt.videoReady) return;
    const v = $('#video');
    if (!v || !v.videoWidth) return;
    if (v.paused) { try { v.play().catch(() => {}); } catch {} }
    const now = performance.now();

    // Пока ждём ответ, показываем секунды — видно, что приложение живо, а не зависло
    if (rt.inFlight) {
      const waited = now - rt.askStartedAt;
      if (waited >= 1000 && now - rt.lastElapsedAt >= 1000) {
        rt.lastElapsedAt = now;
        const sec = Math.floor(waited / 1000);
        const stage = rt.stageText || 'Думаю над задачей…';
        setStatus('thinking', `${stage} ${sec} с`);
        setDiag(`${stage} (${curModel()}) — идёт ${sec} с…`);
      }
      return;
    }
    if (sheetOpen) return;

    if (now < rt.cooldownUntil) {
      const left = Math.max(1, Math.ceil((rt.cooldownUntil - now) / 1000));
      setStatus('error', `Лимит ${providerShort()} — повторю через ${left} с`);
      setDiag(`ждём после лимита ${providerShort()}: ${left} с`);
      return;
    }
    if (rt.forcedAt) {
      if (now >= rt.forcedAt) {
        const reason = rt.forcedReason || 'forced';
        rt.forcedAt = 0;
        rt.forcedReason = '';
        rt.waitLabel = '';
        triggerAsk(reason);
        return;
      }
      const left = Math.max(1, Math.ceil((rt.forcedAt - now) / 1000));
      if (rt.waitLabel) setStatus('error', `${rt.waitLabel} — повтор через ${left} с`);
      setDiag(`${rt.waitLabel || 'пауза'}: повтор через ${left} с`);
      return;
    }
    if (rt.authError) { setDiag('ошибка: ' + rt.authError); return; }

    let sig;
    try { sig = grabSig(); } catch (e) { setDiag('кадр не читается: ' + (e && e.message || e)); return; }

    const sens = SENS[settings.sensitivity] || SENS.normal;
    const motion = rt.prevSig ? diffFrac(sig, rt.prevSig) : 0;
    rt.prevSig = sig;
    rt.prevMotion = motion;
    const zf = zoomFactor();
    const zInfo = zf > 1 ? ` · приближение ${zf}×` : (zf < 1 ? ` · масштаб ${zf}×` : '');

    // Первый кадр не ждём неподвижности: спрашиваем сразу, после двух тиков
    if (!rt.baseline) {
      rt.startTicks++;
      setDiag(`кадр ${AW}×${AH} · готовлюсь (${rt.startTicks}/2) · модель ${curModel()}${zInfo}`);
      if (rt.startTicks >= 2) triggerAsk('initial');
      return;
    }
    if (now < rt.nextAskAt) return;

    const d = diffFrac(sig, rt.baseline);
    const steady = motion <= sens.trig * 3;
    const changed = d > sens.trig;
    if (changed && steady) rt.stableCount++;
    else rt.stableCount = 0;

    const pct = (x) => (x * 100).toFixed(1) + '%';
    const pollLeft = Math.max(0, Math.ceil((rt.pollAt - now) / 1000));
    setDiag(`экран: разница ${pct(d)} (порог ${pct(sens.trig)}) · движение ${pct(motion)}${zInfo} · ровно ${rt.stableCount}/${sens.stable} · проверка через ${pollLeft} с`);

    if (changed && steady && now >= rt.changeHoldUntil) {
      if (rt.stableCount >= sens.stable) {
        rt.stableCount = 0;
        triggerAsk('change');
        return;
      }
      setStatus('settling', 'Экран изменился — читаю…');
      return;
    }

    // Страховка: если разница кадров не сработала, раз в POLL_MS всё равно спрашиваем экран
    if (now >= rt.pollAt) {
      triggerAsk('poll');
      return;
    }

    if (changed && !steady) {
      if (now >= rt.changeHoldUntil) setStatus('settling', 'Держи камеру ровнее…');
    } else if (statusState.kind === 'settling') {
      setStatus('watching', 'Смотрю на экран');
    }
  }

  function triggerAsk(reason) {
    if (!rt.running || rt.inFlight || !rt.videoReady) return;
    const now = performance.now();
    if (now < rt.cooldownUntil) return;
    if (rt.authError && reason !== 'manual') return;

    let sig, frame;
    try {
      sig = grabSig();
      frame = captureFrame();
      // Для DeepSeek при 0.5× OCR читает весь кадр в полном разрешении, а не уменьшенную копию
      if (providerCfg().ocr && zoomFactor() < 1) frame.ocrB64 = captureFrame(true).b64;
    } catch (e) {
      logEvent('сбой захвата кадра: ' + (e && e.message || e));
      return;
    }

    const fresh = reason !== 'noNew' && reason !== 'unclear' && reason !== 'retry';
    if (fresh || reason === 'manual') {
      rt.noNewRetries = 0;
      rt.unclearRetries = 0;
    }
    if (reason === 'manual') {
      rt.authError = '';
      hideErrBar();
    }

    rt.baseline = sig;
    rt.prevSig = sig;
    rt.stableCount = 0;
    rt.forcedAt = 0;
    rt.forcedReason = '';
    rt.waitLabel = '';
    rt.sentNoise = rt.prevMotion || 0;
    rt.nextAskAt = now + ((reason === 'change' || reason === 'poll') ? 1200 : 800);
    rt.lastAskAt = now;
    rt.pollAt = now + rt.pollEvery;
    const pcfg = providerCfg();
    const zfLog = zoomFactor();
    const zoomLog = zfLog > 1 ? ', приближение ' + zfLog + '×' : (zfLog < 1 ? ', масштаб ' + zfLog + '×' : '');
    logEvent(`-> запрос в ${pcfg.short}${pcfg.ocr ? ' (OCR текста на устройстве)' : ''} (${reason}, модель ${curModel()}, кадр ${frame.w}×${frame.h}${zoomLog})`);
    askAndShow(frame, sig, reason, rt.token);
  }

  function isNoNew(text) { return /^[\s*_`>#\-]*NO[_\s-]?NEW\b/i.test(text); }
  function isUnclear(text) { return /^[\s*_`>#\-]*UNCLEAR\b/i.test(text); }

  async function askAndShow(frame, sentSig, reason, token) {
    rt.inFlight = true;
    rt.askStartedAt = performance.now();
    rt.lastElapsedAt = 0;
    const prov = providerCfg();
    const where = prov.short;
    rt.stageText = prov.ocr ? 'Распознаю текст с экрана…' : 'Думаю над задачей…';
    setStatus('thinking', rt.stageText);
    setDiag(prov.ocr
      ? `распознаю текст с экрана на устройстве (${curModel()} ждёт текст)…`
      : `отправлено в ${where} (${curModel()}) — жду ответ…`);
    try {
      let out = null;
      let ocrNorm = '';
      let ocrText = '';
      if (prov.ocr) {
        // DeepSeek не принимает картинки: сначала OCR на устройстве, потом текст в DeepSeek.
        let ocr;
        try {
          ocr = await recognizeScreenText(frame.ocrB64 || frame.b64);
        } catch (e) {
          if (token !== rt.token || !rt.running) return;
          throw e;
        }
        if (token !== rt.token || !rt.running) return;
        ocrText = ocr.text;
        ocrNorm = normOcrText(ocrText);
        const flat = ocrText.replace(/\s+/g, ' ').slice(0, 140);
        logEvent(`OCR на устройстве: ${ocr.ms} мс, ${ocrText.length} симв., уверенность ${Math.round(ocr.confidence)}%: ${flat || '(пусто)'}`);

        // Слишком мало текста — не гоняем DeepSeek впустую
        if (ocrNorm.length < 12) {
          logEvent('<- OCR: мало текста, кадр не читается');
          if (rt.unclearRetries < 3) {
            rt.unclearRetries++;
            scheduleForced(1.2, 'unclear');
            setStatus('settling', 'Текст на экране не распознан — пробую ещё раз…');
            setDiag(`распознано мало текста (${ocrText.length} симв.) — повтор через 1 с`);
          } else {
            rt.unclearRetries = 0;
            setStatus('error', 'Текст на экране не читается');
            showErrBar('Почти не распознал текст с экрана (OCR). Наведи камеру ровнее и ближе, включи приближение 2× или 3× в настройках, затем нажми «Переснять текущий экран».');
          }
          return;
        }

        // Уже отвечали на этот же текст (последние 3 ответа) — не тратим запрос.
        // Если пользователь вернулся к прошлому вопросу, он уже есть в стопке ответов.
        const ocrSeen = history.slice(-3).some((h) => h && h.ocrNorm && h.ocrNorm === ocrNorm);
        if (reason !== 'manual' && (ocrNorm === rt.lastOcrNorm || ocrSeen)) {
          rt.unclearRetries = 0;
          logEvent(`<- OCR: текст тот же, что в прошлом ответе (${reason}) — нового вопроса нет`);
          rt.changeHoldUntil = performance.now() + CHANGE_HOLD_MS;
          if (reason === 'poll') {
            rt.pollEvery = Math.min(POLL_MS * 3, Math.round(rt.pollEvery * 1.5));
            rt.pollAt = performance.now() + rt.pollEvery;
            logEvent(`   страховка: следующий автопрос через ${Math.round(rt.pollEvery / 1000)} с`);
          }
          setStatus('watching', 'Смотрю на экран');
          setDiag('экран тот же — нового вопроса нет');
          return;
        }

        rt.stageText = 'Думаю над задачей…';
        setStatus('thinking', rt.stageText);
        setDiag(`текст распознан (${ocr.ms} мс) → отправлен в DeepSeek (${curModel()}) — жду ответ…`);
        out = await callDeepSeekText(buildTextPrompt(ocrText));
      } else {
        out = await runVisionProvider(frame, buildUserPrompt());
      }
      if (token !== rt.token || !rt.running) return;

      rt.retryCount = 0;
      rt.modelSwitches = 0;
      rt.waitLabel = '';
      rt.stageText = '';
      rt.authError = '';
      hideErrBar();

      const text = String((out && out.text) || '').trim();
      if (!text) {
        const block = (out && out.block) || '';
        const finish = (out && out.finish) || '';
        logEvent(`<- пустой ответ ${where}${block ? ' (блок: ' + block + ')' : ''}${finish ? ' (finish: ' + finish + ')' : ''}`);
        if (block) {
          setStatus('error', where + ' заблокировал ответ');
          showErrBar(where + ' отказался обрабатывать ' + (prov.ocr ? 'текст' : 'кадр') + ' (' + block + '). Попробуй навести камеру на текст задания.');
        } else if (rt.unclearRetries < 3) {
          rt.unclearRetries++;
          scheduleForced(1.2, 'unclear');
          setStatus('settling', 'Пустой ответ — пробую ещё раз…');
        } else {
          rt.unclearRetries = 0;
          setStatus('error', where + ' вернул пустой ответ');
          showErrBar(where + ' вернул пустой ответ' + (finish ? ' (' + finish + ')' : '') + '. Нажми «Переснять текущий экран» в настройках.');
        }
        return;
      }

      if (isNoNew(text)) {
        rt.unclearRetries = 0;
        const isPoll = reason === 'poll';
        const maxNoNew = isPoll ? 0 : (history.length ? 1 : 2);
        logEvent(`<- ${where}: NO_NEW (${reason}), повтор ${rt.noNewRetries + 1}/${maxNoNew}`);
        rt.changeHoldUntil = performance.now() + CHANGE_HOLD_MS;
        if (isPoll) {
          // Экран не менялся: страховочную проверку делаем реже (20 → 30 → 45 → 60 с)
          rt.pollEvery = Math.min(POLL_MS * 3, Math.round(rt.pollEvery * 1.5));
          rt.pollAt = performance.now() + rt.pollEvery;
          logEvent(`   страховка: следующий автопрос через ${Math.round(rt.pollEvery / 1000)} с`);
        }
        if (rt.noNewRetries < maxNoNew) {
          rt.noNewRetries++;
          scheduleForced(1.4, 'noNew');
          setStatus('settling', 'Проверяю экран ещё раз…');
        } else {
          rt.noNewRetries = 0;
          setStatus('watching', 'Смотрю на экран');
          setDiag('экран тот же — нового вопроса нет');
        }
        return;
      }

      if (isUnclear(text)) {
        logEvent(`<- ${where}: UNCLEAR (${reason}), попытка ${rt.unclearRetries + 1}`);
        if (rt.unclearRetries < (prov.ocr ? 2 : 4)) {
          rt.unclearRetries++;
          scheduleForced(1.2, 'unclear');
          setStatus('settling', 'Кадр нечёткий — держи камеру ровнее…');
        } else {
          rt.unclearRetries = 0;
          setStatus('error', 'Текст на экране не читается');
          showErrBar('Не могу прочитать текст: кадр размыт или слишком далеко. Наведи камеру ближе и ровнее' + (prov.ocr ? ' (или включи приближение 2×–3×)' : '') + ', затем нажми «Переснять текущий экран» в настройках.');
        }
        return;
      }

      rt.unclearRetries = 0;
      rt.noNewRetries = 0;
      if (ocrNorm) rt.lastOcrNorm = ocrNorm;

      // Второй проход: тот же сервис проверяет черновик по кадру/тексту заново и
      // исправляет ошибку, если она есть. Если проверка не удалась — показываем первый ответ.
      let finalText = text;
      let checkNote = '';
      if (doubleCheckEnabled()) {
        rt.stageText = 'Проверяю ответ…';
        setStatus('thinking', rt.stageText);
        setDiag(`${where} ответил — проверяю вторым проходом (${curModel()})…`);
        logEvent(`-> проверка ответа (${where}, ${curModel()}, ${reason})`);
        let checkOut = null;
        try {
          checkOut = prov.ocr
            ? await callDeepSeekText(buildTextCheckPrompt(ocrText, text), { system: CHECK_SYSTEM_PROMPT + CHECK_OCR_NOTE })
            : await runVisionProvider(frame, buildCheckPrompt(text), { system: CHECK_SYSTEM_PROMPT });
        } catch (e) {
          if (token !== rt.token || !rt.running) return;
          logEvent(`<- проверка не удалась (${(e && e.message) || e}) — показываю первый ответ`);
        }
        if (token !== rt.token || !rt.running) return;
        if (checkOut) {
          const ct = String(checkOut.text || '').trim();
          if (ct && !isNoNew(ct) && !isUnclear(ct)) {
            if (ct !== text) {
              finalText = ct;
              checkNote = ', проверен и исправлен';
              logEvent(`<- проверка: ответ исправлен (${ct.length} симв., было ${text.length})`);
            } else {
              checkNote = ', проверка подтвердила';
              logEvent('<- проверка: ответ подтверждён');
            }
          } else {
            logEvent('<- проверка: пусто или UNCLEAR — оставляю первый ответ');
          }
          if (checkOut.block) logEvent(`<- проверка заблокирована: ${checkOut.block} — оставляю первый ответ`);
        }
        rt.stageText = '';
      }

      // Устаревший ответ отбрасываем, если экран заметно ушёл от кадра, по которому спрашивали
      let cur = null;
      try { cur = grabSig(); } catch {}
      const sens = SENS[settings.sensitivity] || SENS.normal;
      const staleLimit = Math.max(sens.trig * 1.25, (rt.sentNoise || 0) * 1.5);
      const drift = cur ? diffFrac(cur, sentSig) : 0;
      if (cur && reason !== 'manual' && drift > staleLimit) {
        logEvent(`<- ответ устарел: экран ушёл на ${(drift * 100).toFixed(1)}% (порог ${(staleLimit * 100).toFixed(1)}%)`);
        setStatus('settling', 'Экран изменился — читаю новый…');
        rt.stableCount = 0;
        rt.nextAskAt = 0;
        return;
      }
      if (cur && drift < sens.trig * 0.6) {
        // Экран почти не сдвинулся — якорим базу на текущий кадр, чтобы не переспрашивать
        rt.baseline = cur;
        rt.prevSig = cur;
      }
      rt.stableCount = 0;

      logEvent(`<- ответ получен (${finalText.length} симв., ${where}${checkNote})`);
      hideErrBar();
      showAnswer(finalText, { ocrNorm });
    } catch (e) {
      if (token !== rt.token || !rt.running) return;
      handleAskError(e);
    } finally {
      if (token === rt.token) { rt.inFlight = false; rt.stageText = ''; }
    }
  }

  function handleAskError(e) {
    const status = e && e.status;
    const code = e && e.code;
    const msg = (e && e.message) || String(e);
    const short = providerShort();
    const from = curModel();
    const keyIssue = (s) => /api key|api_key|unauthorized|invalid.*key|authentication/i.test(s || '');

    const backoff = () => {
      rt.retryCount = Math.min(5, (rt.retryCount || 0) + 1);
      return Math.min(15, Math.pow(2, rt.retryCount - 1));
    };
    const switchModel = (delay, label) => {
      if (!canSwitchModel()) return false;
      const alt = altModel();
      if (!alt) return false;
      rt.activeModel = alt;
      rt.modelSwitches++;
      rt.retryCount = 0;
      rt.cooldownUntil = 0;
      rt.pollEvery = POLL_MS;
      scheduleForced(delay, 'retry', label);
      setStatus('error', `${label} — пробую модель ${alt}`);
      setDiag(`${short}: ${label} (${from}) → пробую ${alt}`);
      logEvent(`<- ${label} на ${from}, переключаюсь на ${alt}`);
      return true;
    };

    // OCR на устройстве (для DeepSeek)
    if (code && /^ocr_/.test(code)) {
      if (code === 'ocr_missing') {
        rt.authError = 'Модуль распознавания текста (OCR) не загрузился. Проверь интернет и обнови страницу.';
        setStatus('error', 'OCR не загрузился');
        showErrBar(rt.authError);
        logEvent('<- OCR модуль недоступен');
        return;
      }
      const label = code === 'ocr_load'
        ? 'OCR не запустился'
        : (code === 'ocr_image' || code === 'ocr_image_timeout')
          ? 'Кадр не обработан для OCR'
          : 'Распознавание текста зависло';
      const delay = backoff();
      scheduleForced(delay, 'retry', label);
      setStatus('error', `${label} — повтор через ${delay} с`);
      setDiag(`${label} — ждём ${delay} с`);
      logEvent(`<- ${code} (${msg.slice(0, 120)}); повтор через ${delay} с`);
      if (rt.retryCount >= 2) {
        showErrBar(code === 'ocr_timeout' || code === 'ocr_init_timeout'
          ? 'Распознавание текста с экрана (OCR) зависает. Наведи камеру ближе и ровнее, включи приближение 2×–3×; можно выбрать «Gemini бесплатно» или Mistral в настройках.'
          : 'Распознавание текста с экрана (OCR) не срабатывает: ' + msg.slice(0, 100) + '. Обнови страницу или выбери другой сервис в настройках.');
      }
      return;
    }

    // 429 — лимит на модели. Сначала пробуем другую модель этого же сервиса, потом пауза.
    if (status === 429) {
      if (switchModel(0.8, `Лимит ${short}`)) return;
      const wait = Math.min(120, Math.max(5, parseRetryWait(e)));
      rt.cooldownUntil = performance.now() + wait * 1000;
      rt.retryCount = 0;
      scheduleForced(wait, 'retry', `Лимит ${short}`);
      rt.pollEvery = POLL_MS;
      rt.pollAt = rt.cooldownUntil + POLL_MS;
      setStatus('error', `Лимит ${short} — повторю через ${Math.ceil(wait)} с`);
      logEvent(`<- 429 лимит ${short} (${from}), пауза ${Math.ceil(wait)} с`);
      setDiag(`лимит ${short} — ждём ${Math.ceil(wait)} с; можно сменить сервис в настройках`);
      return;
    }

    // 402 — закончились средства на DeepSeek
    if (status === 402) {
      rt.authError = 'На DeepSeek закончились средства (баланс API). Пополни баланс на platform.deepseek.com или выбери Mistral/Gemini в настройках.';
      setStatus('error', 'Баланс DeepSeek');
      showErrBar(rt.authError);
      logEvent(`<- 402 DeepSeek: ${msg.slice(0, 160)}`);
      setDiag('ошибка: баланс DeepSeek');
      return;
    }

    // Google блокирует Gemini API по стране — ключ тут ни при чём, повторять бессмысленно
    if (isGeoBlocked(e)) {
      rt.authError = GEO_BLOCK_TEXT;
      setStatus('error', 'Gemini: регион');
      showErrBar(rt.authError);
      logEvent(`<- 400 Gemini: регион не поддерживается`);
      setDiag('ошибка: Gemini заблокирован в регионе');
      return;
    }

    if (status === 401 || status === 403 || status === 400) {
      const isKey = status === 401 || status === 403 || (status === 400 && keyIssue(msg));
      if (isKey) {
        rt.authError = providerId() === 'gemini'
          ? 'Ключ Gemini не принят. Проверь, что ключ скопирован целиком и включён Gemini API, или выбери DeepSeek/Mistral в настройках.'
          : `Ключ ${short} не принят. Проверь ключ в настройках.`;
        setStatus('error', 'Ошибка ключа');
        showErrBar(rt.authError);
      } else {
        rt.authError = `${short} отклонил запрос: ` + msg.slice(0, 140);
        setStatus('error', 'Ошибка запроса');
        showErrBar(rt.authError);
      }
      logEvent(`<- ошибка ${status} (${short}): ${msg.slice(0, 160)}`);
      setDiag('ошибка: ' + rt.authError);
      return;
    }

    if (status === 404) {
      if (switchModel(0.8, `Модель ${from} не найдена`)) return;
      rt.authError = 'Модель не найдена. Выбери другую модель в настройках.';
      setStatus('error', 'Модель недоступна');
      showErrBar(rt.authError);
      logEvent(`<- 404 модель не найдена (${short}: ${from})`);
      return;
    }

    if (code === 'missing_key' || code === 'missing_model') {
      rt.authError = code === 'missing_key'
        ? `Нужен API-ключ ${short} — открой настройки.`
        : 'Не выбрана модель — открой настройки.';
      setStatus('error', 'Нужны настройки');
      showErrBar(rt.authError);
      logEvent('<- нет ключа или модели');
      return;
    }

    // 5xx (модель перегружена / сервис недоступен): сначала пробуем другую модель
    if (status && status >= 500) {
      if (switchModel(0.6, `Сбой ${short} (${status})`)) return;
      const delay = backoff();
      const label = `Сбой ${short} (${status})`;
      scheduleForced(delay, 'retry', label);
      setStatus('error', `${label} — повтор через ${delay} с`);
      logEvent(`<- ${status} ${short} (${from}): ${msg.slice(0, 140)}; повтор через ${delay} с`);
      if (rt.retryCount >= 2) {
        showErrBar(`${short} временно недоступен (код ${status}) на модели ${from}. Повторяю автоматически; если долго — проверь интернет или выбери другой сервис в настройках.`);
      }
      setDiag(`сбой ${short} (${status}) — ждём ${delay} с`);
      return;
    }

    // Сеть, таймаут и прочие сбои — повторяем с короткой нарастающей паузой (1, 2, 4, 8, 15 с)
    const delay = backoff();
    const label = code === 'network'
      ? `Нет связи с ${short}`
      : code === 'timeout'
        ? `${short} не ответил за ${Math.round(REQ_TIMEOUT_MS / 1000)} с`
        : `Сбой ${short} (${status || '?'})`;
    scheduleForced(delay, 'retry', label);
    setStatus('error', `${label} — повтор через ${delay} с`);
    logEvent(`<- ошибка ${short}: ${code || ''} ${status || ''} ${msg.slice(0, 140)}; повтор через ${delay} с`);
    if (rt.retryCount >= 2) {
      if (providerId() === 'gemini' && code === 'network') {
        showErrBar('Нет связи с Gemini. Если интернет работает — Google блокирует прямой Gemini API из России: включи VPN или выбери «Gemini бесплатно (без ключа)» в настройках.');
      } else {
        showErrBar(`${label}. Повторяю автоматически; если не проходит — проверь интернет или выбери другой сервис в настройках.`);
      }
    }
    setDiag(`ошибка: ${label} — ждём ${delay} с`);
  }

  function showAnswer(text, meta) {
    rt.pollEvery = POLL_MS;
    if (rt.lastAskAt) rt.pollAt = Math.max(rt.pollAt, rt.lastAskAt + POLL_MS);
    const entry = { text, at: Date.now(), n: (stats.count || 0) + 1 };
    if (meta && meta.ocrNorm) entry.ocrNorm = meta.ocrNorm;
    if (rt.proxyFallback) { entry.via = 'gemini-fallback'; rt.proxyFallback = false; }
    history.push(entry);
    if (history.length > 20) history = history.slice(-20);
    saveHistory();
    stats.count = entry.n;
    saveStats();
    hideErrBar();
    renderCurrent();
    setStatus('ok', 'Ответ готов');
    setDiag(`ответ показан ✓ (${curModel()})`);
    const token = rt.token;
    setTimeout(() => {
      if (token === rt.token && statusState.kind === 'ok') setStatus('watching', 'Смотрю на экран');
    }, 2500);
  }

  function clearAuthErrorAndRetry(delaySec) {
    if (!rt.running) return;
    rt.authError = '';
    rt.cooldownUntil = 0;
    rt.changeHoldUntil = 0;
    rt.waitLabel = '';
    hideErrBar();
    scheduleForced(delaySec || 0.4, 'retry');
  }

  // Применение приближения: меняется область кадра для анализа и отправки,
  // поэтому сбрасываем сравнение и сразу спрашиваем экран заново.
  function applyZoomChange() {
    syncZoomButtons();
    updateCropOverlay();
    logEvent(`приближение: ${zoomLabel()}`);
    if (!rt.running) return;
    if (rt.inFlight) cancelInFlight();
    rt.baseline = null;
    rt.prevSig = null;
    rt.prevMotion = 0;
    rt.stableCount = 0;
    rt.startTicks = 0;
    rt.forcedAt = 0;
    rt.forcedReason = '';
    rt.waitLabel = '';
    rt.changeHoldUntil = 0;
    rt.nextAskAt = 0;
    rt.pollEvery = POLL_MS;
    rt.lastOcrNorm = '';
  }

  // ===== Запуск / остановка =====
  function stopTicker() {
    if (rt.tickTimer) { clearInterval(rt.tickTimer); rt.tickTimer = null; }
  }

  function stopAll() {
    rt.running = false;
    cancelInFlight();
    rt.retryCount = 0;
    rt.activeModel = '';
    rt.modelSwitches = 0;
    rt.waitLabel = '';
    rt.stageText = '';
    rt.lastOcrNorm = '';
    rt.cooldownUntil = 0;
    rt.forcedAt = 0;
    rt.forcedReason = '';
    resetDetection();
    stopTicker();
    stopStreamOnly();
    releaseWakeLock();
  }

  async function ensureModel() {
    if (settings.model) return;
    const prov = providerId();
    const models = await listModels(prov, settings.apiKey);
    if (!models.length) throw new Error('no_models');
    modelsByProvider[prov] = models.slice();
    syncModelsCache();
    setModelForProvider(prov, models[0]);
  }

  async function startObserving() {
    if (!window.isSecureContext) throw new Error('insecure');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no_camera_api');
    if (!PROVIDERS[providerId()].free && !(settings.apiKey || '').trim()) throw new Error('no_key');

    await ensureModel();
    const provId = providerId();
    // OCR для DeepSeek прогреваем сразу, пока поднимается камера (потом он уже в памяти)
    if (PROVIDERS[provId].ocr) { try { getOcrWorker().catch(() => {}); } catch {} }
    // список моделей нужен для резервного переключения при 503/429
    listModels(provId, settings.apiKey).then((m) => {
      if (m && m.length) {
        modelsByProvider[provId] = m.slice();
        if (providerId() === provId) syncModelsCache();
      }
    }).catch(() => {});

    rt.running = false;
    rt.token++;
    stopTicker();
    await startCamera();

    rt.running = true;
    rt.inFlight = false;
    rt.authError = '';
    rt.cooldownUntil = 0;
    rt.retryCount = 0;
    rt.activeModel = settings.model;
    rt.modelSwitches = 0;
    rt.waitLabel = '';
    rt.stageText = '';
    rt.lastOcrNorm = '';
    rt.abort = null;
    resetDetection();
    hideErrBar();
    showView('observe');
    renderCurrent();
    requestWakeLock();
    setStatus('watching', 'Смотрю на экран');
    const vv = $('#video');
    logEvent(`наблюдение запущено: v${APP_VERSION}, сервис ${PROVIDERS[provId].short}, модель ${curModel()}, кадр ${vv.videoWidth}×${vv.videoHeight}, приближение ${zoomLabel()}, чувств. ${settings.sensitivity}`);
    rt.tickTimer = setInterval(tick, TICK_MS);
  }

  async function startFromGesture() {
    hideStartError();
    // На iPad полный экран запрашиваем прямо в обработчике нажатия: Safari разрешает это только по жесту.
    // На iPhone Safari не умеет прятать вкладки по кнопке — подсказываем «На экран „Домой“».
    requestFullscreen().then((ok) => {
      if (!ok) showToast('Safari на iPhone не прячет вкладки по кнопке. Нажми «Поделиться» (квадрат со стрелкой) → «На экран „Домой“» — приложение откроется на весь экран без вкладок и адресной строки.', 10000);
    }).catch(() => {});
    showView('observe');
    renderCurrent();
    setStatus('thinking', 'Запускаю камеру…');
    requestWakeLock();
    try {
      await startObserving();
    } catch (e) {
      stopAll();
      showView('start');
      showStartError(cameraErrorText(e));
      renderStart();
    }
  }

  function renderStart() {
    // на стартовом экране можно показать последний ответ? Нет — оставляем чистый старт.
  }

  function stopAndReturn() {
    stopAll();
    hideErrBar();
    closeSettings();
    renderCurrent();
    showView('start');
  }

  // ===== Настройка ключа =====
  async function checkKeyFromSetup() {
    const prov = providerId();
    const cfg = PROVIDERS[prov];
    const key = cfg.free ? '' : $('#inpKey').value.trim();
    if (!cfg.free && !key) { setSetupStatus('Вставь API-ключ ' + cfg.short, true); return; }
    const btn = $('#btnCheckKey');
    btn.disabled = true;
    setSetupStatus(cfg.free ? 'Проверяю бесплатный ' + cfg.short + '…' : (prov === 'deepseek' ? 'Проверяю ключ и баланс DeepSeek…' : 'Проверяю ключ ' + cfg.short + '…'));
    try {
      const models = await verifyProviderKey(prov, key);
      if (providerId() !== prov) return;
      modelsByProvider[prov] = models.slice();
      syncModelsCache();
      if (!cfg.free) setKeyForProvider(prov, key);
      if (!settings.model || !models.includes(settings.model)) setModelForProvider(prov, models[0]);
      fillModelSelect($('#selModel'), models, settings.model);
      $('#modelField').hidden = false;
      setSetupStatus(cfg.free ? `Бесплатный ${cfg.short} работает. Доступно моделей: ${models.length}` : `Ключ работает. Доступно моделей: ${models.length}`, false);
    } catch (e) {
      if (providerId() === prov) setSetupStatus(friendlyError(e, prov), true);
    } finally {
      btn.disabled = false;
    }
  }

  async function startFromSetup() {
    const prov = providerId();
    const cfg = PROVIDERS[prov];
    const key = cfg.free ? '' : $('#inpKey').value.trim();
    if (!cfg.free && !key) { setSetupStatus('Вставь API-ключ ' + cfg.short, true); return; }
    if (!cfg.free) setKeyForProvider(prov, key);
    settings.showPreview = $('#chkSetupPreview').checked;
    saveSettings();
    const btn = $('#btnStartFromSetup');
    btn.disabled = true;
    try {
      if (settings.model) {
        saveSettings();
      } else {
        setSetupStatus('Проверяю ключ…');
        try {
          const models = await verifyProviderKey(prov, key);
          if (providerId() !== prov) return;
          if (!models.length) throw new Error('Нет подходящих моделей ' + cfg.short);
          modelsByProvider[prov] = models.slice();
          syncModelsCache();
          setModelForProvider(prov, models[0]);
          fillModelSelect($('#selModel'), models, settings.model);
          $('#modelField').hidden = false;
        } catch (e) {
          if (providerId() === prov) setSetupStatus(friendlyError(e, prov), true);
          return;
        }
      }
      await startFromGesture();
    } finally {
      btn.disabled = false;
    }
  }

  function switchProviderFromSetup(pid) {
    if (!PROVIDERS[pid] || pid === providerId()) return;
    applyProviderSwitch(pid);
    const inp = $('#inpKey');
    if (inp) inp.value = settings.keys[pid] || '';
    showSetupModels();
    setSetupStatus('');
  }

  // ===== Настройки: обработчики =====
  function resetAfterSettingsChange() {
    rt.activeModel = '';
    rt.retryCount = 0;
    rt.modelSwitches = 0;
    rt.stageText = '';
    rt.lastOcrNorm = '';
    if (rt.inFlight) cancelInFlight();
    clearAuthErrorAndRetry(0.5);
    rt.stableCount = 0;
    rt.noNewRetries = 0;
    rt.unclearRetries = 0;
    rt.nextAskAt = 0;
  }

  async function refreshModelsIntoSettings() {
    const prov = providerId();
    const cfg = PROVIDERS[prov];
    const btn = $('#btnRefreshModels');
    const key = cfg.free ? '' : ($('#setKey').value || settings.apiKey || '').trim();
    if (!cfg.free && !key) { setSheetMsg('Сначала вставь ключ ' + cfg.short, true); return; }
    if (btn) btn.disabled = true;
    setSheetMsg(cfg.free ? 'Проверяю бесплатный ' + cfg.short + ' и загружаю модели…' : 'Проверяю ключ и загружаю модели…');
    try {
      const models = await verifyProviderKey(prov, key);
      if (providerId() !== prov) return;
      modelsByProvider[prov] = models.slice();
      syncModelsCache();
      if (!cfg.free) setKeyForProvider(prov, key);
      if (!settings.model || !models.includes(settings.model)) setModelForProvider(prov, models[0]);
      fillModelSelect($('#setModel'), models, settings.model);
      setSheetMsg(cfg.free ? `Готово: бесплатный ${cfg.short} работает, доступно моделей ${models.length}` : `Готово: ключ работает, доступно моделей ${models.length}`);
      if (rt.running) resetAfterSettingsChange();
    } catch (e) {
      if (providerId() === prov) setSheetMsg(friendlyError(e, prov), true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function switchProviderFromSettings(pid) {
    if (!PROVIDERS[pid] || pid === providerId()) return;
    const oldProv = providerId();
    setKeyForProvider(oldProv, $('#setKey').value);
    const oldModel = $('#setModel').value;
    if (oldModel) setModelForProvider(oldProv, oldModel);
    applyProviderSwitch(pid);
    populateSettingsForm();
    logEvent(`сервис ИИ: ${PROVIDERS[pid].short} (${settings.model || 'модель не выбрана'})`);
    const needKey = !PROVIDERS[pid].free && !settings.keys[pid];
    setSheetMsg(`Сервис: ${PROVIDERS[pid].short}. ` + (rt.running
      ? 'Переспрашиваю экран…'
      : (needKey ? 'Вставь ключ и нажми «Обновить список моделей».' : '')));
    if (rt.running) resetAfterSettingsChange();
  }

  async function restartCameraFromSettings() {
    if (!rt.running) return;
    const token = cancelInFlight();
    setSheetMsg('Переключаю камеру…');
    try {
      await startCamera();
      if (token !== rt.token) return;
      resetDetection();
      rt.forcedAt = performance.now() + 500;
      rt.forcedReason = 'retry';
      rt.waitLabel = '';
      setSheetMsg('Камера переключена');
    } catch (e) {
      if (token !== rt.token) return;
      setSheetMsg(cameraErrorText(e), true);
    }
  }

  function askNowFromSettings() {
    closeSettings();
    if (!rt.running) return;
    setTimeout(() => {
      if (!rt.running || rt.inFlight) return;
      if (performance.now() < rt.cooldownUntil) {
        setStatus('error', `Лимит ${providerShort()} — подожди немного`);
        return;
      }
      rt.authError = '';
      hideErrBar();
      triggerAsk('manual');
    }, 260);
  }

  // ===== Привязка событий =====
  function bindUI() {
    // setup
    $('#btnCheckKey').addEventListener('click', checkKeyFromSetup);
    $('#btnStartFromSetup').addEventListener('click', startFromSetup);
    $('#inpKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') checkKeyFromSetup(); });
    $('#inpKey').addEventListener('input', (e) => { setKeyForProvider(providerId(), e.target.value); });
    $('#selProviderSetup').addEventListener('change', (e) => { switchProviderFromSetup(e.target.value); });
    $('#selModel').addEventListener('change', (e) => {
      setModelForProvider(providerId(), e.target.value);
    });
    $('#chkSetupPreview').addEventListener('change', (e) => {
      settings.showPreview = e.target.checked;
      saveSettings();
    });

    // start
    $('#btnStart').addEventListener('click', startFromGesture);
    $('#btnSettingsStart').addEventListener('click', openSettings);
    $('#btnFullscreenStart').addEventListener('click', () => toggleFullscreen(true));
    document.addEventListener('fullscreenchange', updateFullscreenButton);
    document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

    // observe
    $('#btnSettings').addEventListener('click', openSettings);
    $('#errSettings').addEventListener('click', openSettings);
    $('#btnFullscreen').addEventListener('click', () => toggleFullscreen(true));
    $('#btnZoomIn').addEventListener('click', () => stepZoom(1));
    $('#btnZoomOut').addEventListener('click', () => stepZoom(-1));
    $('#btnFlipCamera').addEventListener('click', flipCamera);

    // settings sheet
    $('#btnCloseSettings').addEventListener('click', closeSettings);
    $('#sheetBackdrop').addEventListener('click', closeSettings);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetOpen) closeSettings(); });

    $('#setProvider').addEventListener('change', (e) => { switchProviderFromSettings(e.target.value); });

    $('#setKey').addEventListener('input', (e) => {
      clearTimeout(keySaveTimer);
      const val = e.target.value.trim();
      const pid = providerId();
      keySaveTimer = setTimeout(() => {
        if (val === (settings.keys[pid] || '')) return;
        setKeyForProvider(pid, val);
        if (rt.running && val && providerId() === pid) {
          setSheetMsg('Ключ сохранён');
          resetAfterSettingsChange();
        }
      }, 350);
    });

    $('#setModel').addEventListener('change', (e) => {
      setModelForProvider(providerId(), e.target.value);
      setSheetMsg('Модель сохранена: ' + settings.model);
      resetAfterSettingsChange();
    });

    $('#btnRefreshModels').addEventListener('click', refreshModelsIntoSettings);

    $('#setCamera').addEventListener('change', (e) => {
      settings.camera = e.target.value;
      saveSettings();
      updateCameraBar();
      updatePreviewMirror();
      restartCameraFromSettings();
    });

    $$('#segSens button').forEach((btn) => {
      btn.addEventListener('click', () => {
        settings.sensitivity = btn.dataset.v;
        saveSettings();
        syncSensButtons();
        rt.stableCount = 0;
        rt.nextAskAt = 0;
        setSheetMsg('Чувствительность: ' + btn.textContent + '. Разница кадров видна в строке под подсказкой.');
      });
    });

    $$('#segZoomSet button').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (String(settings.zoom) === btn.dataset.v) return;
        settings.zoom = btn.dataset.v;
        saveSettings();
        applyZoomChange();
        setSheetMsg('Масштаб: ' + (zoomFactor() > 1
          ? zoomFactor() + '× — синяя рамка на превью показывает, что видит ИИ; наведи в неё монитор'
          : (zoomFactor() < 1 ? zoomFactor() + '× — весь кадр уменьшен с запасом по краям' : '1× — весь кадр')));
      });
    });

    window.addEventListener('resize', () => {
      requestAnimationFrame(() => { try { updateCropOverlay(); } catch {} });
    });

    $('#setPreview').addEventListener('change', (e) => {
      settings.showPreview = e.target.checked;
      saveSettings();
      renderCurrent();
    });

    const dbl = $('#chkDoubleCheck');
    if (dbl) dbl.addEventListener('change', (e) => {
      settings.doubleCheck = e.target.checked;
      saveSettings();
      setSheetMsg(e.target.checked
        ? 'Проверка вторым проходом включена: ответ точнее, но ждать в два раза дольше'
        : 'Проверка вторым проходом выключена: один запрос, быстрее');
    });

    $('#btnAskNow').addEventListener('click', askNowFromSettings);
    $('#btnStop').addEventListener('click', stopAndReturn);

    // prevent double-tap zoom on iPad
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    const okProto = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!okProto) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        try { reg.update(); } catch {}
      }).catch(() => {});
      let hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) location.reload();
        else hadController = true;
      });
    });
  }

  function init() {
    bindUI();
    document.body.classList.toggle('is-standalone', isStandalone());
    updateFullscreenButton();
    fillProviderSelect($('#selProviderSetup'));
    fillProviderSelect($('#setProvider'));
    updateProviderUI('setup');
    updateProviderUI('settings');
    const inpKey = $('#inpKey');
    if (inpKey) inpKey.value = settings.keys[providerId()] || '';
    showSetupModels();
    renderLog();
    logEvent(`приложение v${APP_VERSION} открыто`);
    $('#chkSetupPreview').checked = !!settings.showPreview;
    updatePreviewMirror();
    renderCurrent();
    syncZoomButtons();
    if (settings.apiKey || PROVIDERS[providerId()].free) {
      showView('start');
      // подтянуть список моделей в фоне, если его ещё нет
      const pid = providerId();
      listModels(pid, settings.apiKey).then((models) => {
        if (!models || !models.length) return;
        modelsByProvider[pid] = models.slice();
        if (providerId() === pid && !models.includes(settings.model)) {
          setModelForProvider(pid, models[0]);
        }
      }).catch(() => {});
    } else {
      showView('setup');
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', releaseWakeLock);
    registerSW();

    // отладочный доступ для автотестов
    window.__tutor = {
      get rt() { return rt; },
      get settings() { return settings; },
      get history() { return history; },
      get stats() { return stats; },
      get status() { return statusState; },
      get logs() { return logs; },
      get pollMs() { return POLL_MS; },
      get reqTimeoutMs() { return REQ_TIMEOUT_MS; },
      get model() { return curModel(); },
      get crop() { return computeCrop(); },
      get zoom() { return zoomLabel(); },
      get reqTimeoutMs() { return REQ_TIMEOUT_MS; },
      get doubleCheck() { return doubleCheckEnabled(); },
      SENS
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
