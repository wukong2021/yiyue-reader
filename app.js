/* 梅笺 · 给丽梅的私人书房
 * 基于 lx102911/yiyue-reader 的 fork，改造成只通过 GitHub API 读取私有仓库的纯前端阅读器。
 * Token 只保存在本机 localStorage，仅随请求发往 api.github.com，不写入仓库或页面。
 */
(() => {
  'use strict';

  const API = 'https://api.github.com';
  const LS_AUTH = 'yncloud.auth.v1';
  const LS_PROGRESS = 'yncloud.progress.v2.';
  const LS_SETTINGS = 'yncloud.settings.v1';
  const LS_TTS_POS = 'yncloud.tts.pos.v1';
  const LS_FEEDBACK = 'yncloud.feedback.v1';
  const LS_ANNOTATIONS = 'yncloud.annotations.v1';
  const LS_ANNOTATION_NOTICE = 'yncloud.annotation.notice.v1';
  const LS_TOC_ORDER = 'yncloud.toc.order.v1';
  const LS_ACTIVITY = 'yncloud.activity.v1.';
  const AUTH_COOKIE = 'yncloud_auth';
  const AUTH_DB = 'meijian-reader-auth-v1';
  const AUTH_STORE = 'auth';
  const AUTH_KEY = 'reader';
  const DEFAULTS = { owner: 'wukong2021', repo: 'my-novel' };
  const BOOK_EXT = ['.txt', '.epub', '.md', '.markdown'];
  const THEMES = ['plum', 'day', 'sepia', 'night'];
  const THEME_NAMES = { plum: '淡梅', day: '日间', sepia: '护眼', night: '夜间' };
  const ANNOTATION_LABELS = [
    { id: 'hard', name: '读着费劲', desc: '句子绕、断句不顺、指代不清', dsh: '做句子级顺畅化，不随便改事实和设定' },
    { id: 'weird', name: '说法奇怪', desc: '出戏、AI 味、用词或视角不自然', dsh: '改说法、改语感，不擅自增删剧情' },
    { id: 'contradict', name: '前后矛盾', desc: '和设定、上文或时间线对不上', dsh: '先核对上下文；不能确认就写“建议核查”，不直接改写' },
    { id: 'repeat', name: '重复啰嗦', desc: '信息重复、灌水、节奏拖', dsh: '合并删减，保留必要信息和强调' },
    { id: 'weak', name: '力度不够', desc: '冲突、情绪或台词没打出来', dsh: '加强节拍、动作和细节，不改变事件结果' }
  ];
  const ANNOTATION_LABEL_MAP = {};
  ANNOTATION_LABELS.forEach((label) => { ANNOTATION_LABEL_MAP[label.id] = label; });
  const ADOPTION_STATUS = { adopted: '已采纳', partial: '部分采纳', rejected: '未采纳', pending: '待处理' };
  const ADOPTION_STATUS_ORDER = ['adopted', 'partial', 'rejected', 'pending'];
  const LS_AUTHOR_SEEN = 'yncloud.author.seen.v1';
  const FEEDBACK_OWNER = 'wukong2021';
  const FEEDBACK_REPO = 'my-novel-feedback';
  const READERS_FILE = 'readers.json';

  /* ---------- 高音质听书配置（只需要改这里） ---------- */
  const TTS_CONFIG = {
    // 部署好自己的 Cloudflare Worker 后，把地址填在这里，例如：
    // workerUrl: 'https://meijian-edge-tts.你的子域.workers.dev'
    // 留空时自动跳过 Edge TTS，直接使用浏览器系统语音。
    workerUrl: '',
    // 音色优先级：晓晓 > 云希 > 云扬
    voices: ['zh-CN-XiaoxiaoNeural', 'zh-CN-YunxiNeural', 'zh-CN-YunyangNeural'],
    // 单次请求超时（毫秒）
    timeoutMs: 10000,
    // 同一音色失败后的重试次数（不含首次请求）与间隔
    retryCount: 1,
    retryDelayMs: 1500,
    retryJitterMs: 500,
    // 提前预取后面几句
    prefetchAhead: 2,
    // 每段最多多少字（Worker 也按 2000 校验）
    maxChars: 2000
  };
  // 静音 WAV，用来在用户手势里解锁移动端 Audio 播放
  const TTS_SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=';

  const $ = (id) => document.getElementById(id);
  const els = {};
  [
    'authView', 'authForm', 'tokenInput', 'tokenEye', 'feedbackTokenInput', 'feedbackTokenEye',
    'authBrandNote', 'authTitle', 'shelfBrandNote',
    'authError', 'authSubmit', 'app', 'scrim', 'shelf', 'refreshBtn', 'continueBtn', 'continueSub',
    'bootLoader', 'filterInput', 'bookCount', 'books', 'shelfEmpty', 'shelfLoading',
    'menuBtn', 'crumbBook', 'crumbChapter', 'searchBtn', 'themeBtn', 'fontBtn',
    'stage', 'welcome', 'welcomeTitle', 'welcomeText', 'pickBookBtn', 'reader',
    'metaChars', 'metaTime', 'chapterTitle', 'prose', 'prevBtn',
    'tocBtn', 'nextBtn', 'statusDot', 'statusText', 'progressText', 'progressBar',
    'overlay', 'dialog', 'toast', 'mobileTocBtn',
    'ttsBar', 'ttsToggleBtn', 'ttsFallbackHint', 'annotationSheet', 'annotationSheetPanel',
    'chapterComments', 'chapterCommentBtn', 'chapterCommentPreview', 'contributionBtn', 'chapterJoinBtn',
    'authorCopyActions', 'copyTitleBtn', 'copyBodyBtn'
  ].forEach((id) => { els[id] = $(id); });

  const state = {
    auth: readJson(LS_AUTH, null),
    settings: Object.assign({ fontSize: 20, lineHeight: 1.9, theme: 'plum', voiceURI: '', voiceKey: '', ttsRate: 1 }, readJson(LS_SETTINGS, {})),
    books: [],
    book: null,
    expandedBook: null,
    units: [],
    unitIndex: 0,
    subIndex: 0,
    unitChapters: [],
    ttsSentences: [],
    annotationStore: normalizeAnnotationStore(readJson(LS_ANNOTATIONS, null)),
    tocOrder: readJson(LS_TOC_ORDER, {}),
    searchSeq: 0,
    filter: '',
    requestId: 0,
    loadingBooks: false,
    lastStageScrollTop: 0
  };

  /* ---------- 基础工具 ---------- */
  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* 忽略隐私模式写入失败 */ }
  }
  function isValidAuth(auth) {
    return !!(auth && auth.token && auth.owner && auth.repo && auth.feedbackToken && auth.readerId);
  }
  function writeAuthCookie(auth) {
    try {
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${AUTH_COOKIE}=${encodeURIComponent(JSON.stringify(auth))}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
    } catch (_) {}
  }
  function readAuthCookie() {
    try {
      const parts = document.cookie ? document.cookie.split('; ') : [];
      for (const part of parts) {
        if (!part.startsWith(AUTH_COOKIE + '=')) continue;
        const raw = part.slice(AUTH_COOKIE.length + 1);
        const auth = JSON.parse(decodeURIComponent(raw));
        if (isValidAuth(auth)) return auth;
      }
    } catch (_) {}
    return null;
  }
  function clearAuthCookie() {
    try {
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${AUTH_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
    } catch (_) {}
  }
  function openAuthDb() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(AUTH_DB, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(AUTH_STORE)) db.createObjectStore(AUTH_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }
  async function readAuthFromIdb() {
    const db = await openAuthDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(AUTH_STORE, 'readonly');
        const req = tx.objectStore(AUTH_STORE).get(AUTH_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }
  async function writeAuthToIdb(auth) {
    const db = await openAuthDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(AUTH_STORE, 'readwrite');
        tx.objectStore(AUTH_STORE).put(auth, AUTH_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }
  async function clearAuthFromIdb() {
    const db = await openAuthDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(AUTH_STORE, 'readwrite');
        tx.objectStore(AUTH_STORE).delete(AUTH_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }
  async function saveAuth(auth) {
    writeJson(LS_AUTH, auth);
    writeAuthCookie(auth);
    await writeAuthToIdb(auth);
  }
  async function loadAuth() {
    const local = readJson(LS_AUTH, null);
    if (isValidAuth(local)) return local;
    const cookie = readAuthCookie();
    if (isValidAuth(cookie)) return cookie;
    const idb = await readAuthFromIdb();
    return isValidAuth(idb) ? idb : null;
  }
  function clearAuthStorage() {
    try { localStorage.removeItem(LS_AUTH); } catch (_) {}
    try { localStorage.removeItem(LS_FEEDBACK); } catch (_) {}
    clearAuthCookie();
    clearAuthFromIdb();
  }
  function encodePath(path) {
    return path.split('/').map(encodeURIComponent).join('/');
  }
  function safeDecode(value) {
    try { return decodeURIComponent(value); } catch (_) { return value; }
  }
  function dirname(path) {
    const i = path.lastIndexOf('/');
    return i < 0 ? '' : path.slice(0, i);
  }
  function resolvePath(base, href) {
    if (!href) return '';
    let h = href.split('#')[0].split('?')[0];
    h = safeDecode(h);
    const parts = (base ? base.split('/') : []).concat(h.split('/'));
    const out = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') { out.pop(); continue; }
      out.push(part);
    }
    return out.join('/');
  }

  class ApiError extends Error {
    constructor(status, message) { super(message); this.name = 'ApiError'; this.status = status; }
  }

  function friendlyError(status, detail) {
    let msg;
    if (status === 401) msg = 'Token 无效或已过期，请重新输入';
    else if (status === 403) msg = '没有访问权限，或已触发 GitHub 访问频率限制';
    else if (status === 404) msg = '仓库或文件不存在，或 Token 没有该仓库的 Contents 读取权限';
    else if (status === 409) msg = '仓库为空或存在冲突';
    else if (status === 422) msg = '请求参数不被 GitHub 接受';
    else if (status >= 500) msg = 'GitHub 服务暂时不可用，请稍后重试';
    else msg = 'GitHub 请求失败';
    return detail ? `${msg}（${detail}）` : msg;
  }

  async function ghFetch(path, options = {}) {
    if (!state.auth || !state.auth.token) throw new ApiError(401, '未配置 Token');
    let res;
    try {
      res = await fetch(API + path, {
        method: 'GET',
        headers: {
          'Accept': options.accept || 'application/vnd.github+json',
          'Authorization': 'Bearer ' + state.auth.token,
          'X-GitHub-Api-Version': '2022-11-28'
        },
        cache: 'no-store'
      });
    } catch (_) {
      throw new ApiError(0, '网络连接失败，请检查网络后重试');
    }
    if (!res.ok) {
      let detail = '';
      try {
        const data = await res.json();
        detail = data && data.message ? String(data.message) : '';
      } catch (_) { /* 无 JSON 响应体 */ }
      throw new ApiError(res.status, friendlyError(res.status, detail));
    }
    return res;
  }
  async function ghJson(path) {
    const res = await ghFetch(path);
    return res.json();
  }
  async function fetchRaw(path) {
    const url = `/repos/${encodeURIComponent(state.auth.owner)}/${encodeURIComponent(state.auth.repo)}/contents/${encodePath(path)}?ref=${encodeURIComponent(state.auth.branch)}`;
    const res = await ghFetch(url, { accept: 'application/vnd.github.raw+json' });
    return res.arrayBuffer();
  }

  /* ---------- 设置与主题 ---------- */
  function applySettings() {
    const theme = THEMES.includes(state.settings.theme) ? state.settings.theme : 'plum';
    document.body.dataset.theme = theme;
    const size = Math.min(32, Math.max(16, Number(state.settings.fontSize) || 20));
    const leading = Math.min(2.4, Math.max(1.5, Number(state.settings.lineHeight) || 1.9));
    document.documentElement.style.setProperty('--prose-size', size + 'px');
    document.documentElement.style.setProperty('--prose-leading', String(leading));
  }
  function saveSettings() {
    state.settings.fontSize = Math.min(32, Math.max(16, Number(state.settings.fontSize) || 20));
    state.settings.lineHeight = Math.min(2.4, Math.max(1.5, Number(state.settings.lineHeight) || 1.9));
    writeJson(LS_SETTINGS, state.settings);
    applySettings();
  }
  function cycleTheme() {
    const i = THEMES.indexOf(state.settings.theme);
    state.settings.theme = THEMES[(i + 1) % THEMES.length];
    saveSettings();
    toast('主题：' + THEME_NAMES[state.settings.theme]);
  }

  /* ---------- 状态栏 ---------- */
  let toastTimer = 0;
  function toast(text) {
    els.toast.textContent = text;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2800);
  }
  function setStatus(text, kind) {
    els.statusText.textContent = text;
    els.statusDot.className = kind || '';
  }

  function showBootLoader() {
    if (!els.bootLoader) return;
    els.bootLoader.hidden = false;
    els.bootLoader.classList.remove('is-hidden');
  }
  function hideBootLoader() {
    if (!els.bootLoader) return;
    els.bootLoader.classList.add('is-hidden');
    els.bootLoader.hidden = true;
  }

  /* ---------- 登录 ---------- */
  function showAuth(message) {
    applyBranding(null);
    els.authView.hidden = false;
    els.authView.classList.remove('is-hidden');
    els.app.hidden = true;
    els.app.classList.add('is-hidden');
    closeDialog();
    els.tokenInput.value = '';
    els.feedbackTokenInput.value = '';
    els.tokenInput.type = 'password';
    els.feedbackTokenInput.type = 'password';
    els.tokenEye.textContent = '显示';
    els.feedbackTokenEye.textContent = '显示';
    els.authError.textContent = message || '';
    els.authError.classList.toggle('is-hidden', !message);
    els.authSubmit.disabled = false;
    els.authSubmit.textContent = '进入书房';
    setTimeout(() => { try { els.tokenInput.focus(); } catch (_) {} }, 50);
    hideBootLoader();
  }
  function authError(message) {
    els.authError.textContent = message;
    els.authError.classList.remove('is-hidden');
  }
  function showApp() {
    els.authView.hidden = true;
    els.authView.classList.add('is-hidden');
    els.app.hidden = false;
    els.app.classList.remove('is-hidden');
    updateContributionButton();
  }
  function applyBranding(record) {
    const personal = !!(record && record.personal && record.remark);
    const note = personal ? `给${record.remark}的私人书房` : '私人书房';
    const heading = personal ? `欢迎来到${record.remark}的书房` : '欢迎来到私人书房';
    document.title = '梅笺 · ' + note;
    if (els.authBrandNote) els.authBrandNote.textContent = note;
    if (els.shelfBrandNote) els.shelfBrandNote.textContent = note;
    if (els.authTitle) els.authTitle.textContent = heading;
  }
  function logout(message) {
    const prev = state.auth || {};
    removeAuth();
    showAuth(message, prev);
  }
  function removeAuth() {
    ttsStop();
    clearAuthStorage();
    state.auth = null;
    state.books = [];
    state.book = null;
    state.expandedBook = null;
    state.units = [];
    state.unitIndex = 0;
    state.subIndex = 0;
    state.unitChapters = [];
    state.searchSeq++;
    state.requestId++;
    progressPending = false;
    progressSyncing = false;
    progressNeedsFlush = false;
    if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
    if (progressScrollTimer) { clearTimeout(progressScrollTimer); progressScrollTimer = null; }
    if (els.continueBtn) els.continueBtn.classList.add('is-hidden');
    els.books.replaceChildren();
    els.bookCount.textContent = '0';
    els.reader.classList.add('is-hidden');
    els.ttsBar.classList.add('is-hidden');
    els.mobileTocBtn.classList.add('is-hidden');
    els.welcome.classList.remove('is-hidden');
    showShelfEmpty(false, false);
  }

  async function connect(auth) {
    const repoPath = `/repos/${encodeURIComponent(auth.owner)}/${encodeURIComponent(auth.repo)}`;
    const repo = await ghJsonWithAuth(auth, repoPath);
    auth.branch = repo.default_branch || 'main';
    state.auth = auth;
    setFeedbackToken(auth.feedbackToken || '');
    await saveAuth(auth);
    showApp();
    applySettings();
    setStatus('正在连接书库…', 'busy');
    await loadBooks({ fromLogin: true });
  }

  async function ghJsonWithAuth(auth, path) {
    let res;
    try {
      res = await fetch(API + path, {
        headers: {
          'Accept': 'application/vnd.github+json',
          'Authorization': 'Bearer ' + auth.token,
          'X-GitHub-Api-Version': '2022-11-28'
        },
        cache: 'no-store'
      });
    } catch (_) {
      throw new ApiError(0, '网络连接失败，请检查网络后重试');
    }
    if (!res.ok) {
      let detail = '';
      try { const data = await res.json(); detail = data && data.message ? String(data.message) : ''; } catch (_) {}
      throw new ApiError(res.status, friendlyError(res.status, detail));
    }
    return res.json();
  }

  async function validateFeedbackToken(token) {
    if (!token) throw new ApiError(400, '缺少反馈凭证');
    let res;
    try {
      res = await fetch('https://api.github.com/repos/wukong2021/my-novel-feedback', {
        headers: {
          'Accept': 'application/vnd.github+json',
          'Authorization': 'Bearer ' + token,
          'X-GitHub-Api-Version': '2022-11-28'
        },
        cache: 'no-store'
      });
    } catch (_) {
      throw new ApiError(0, '网络连接失败，请检查网络后重试');
    }
    if (!res.ok) throw new ApiError(res.status, '反馈凭证无效或没有权限');
    return res.json();
  }

  async function sha256Hex(text) {
    if (!(window.crypto && window.crypto.subtle && window.crypto.subtle.digest)) {
      throw new ApiError(0, '当前浏览器不支持凭证校验，请更换系统浏览器再试');
    }
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function base64ToUtf8(value) {
    const binary = atob(String(value || '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function normalizeRegistry(raw) {
    const readers = raw && typeof raw.readers === 'object' && raw.readers ? raw.readers : {};
    return { version: 1, readers, allReadersAccess: normalizeAccessBooks(raw && raw.allReadersAccess) };
  }

  function normalizeAccessRule(rawRule) {
    if (!rawRule) return null;
    if (rawRule === '*') return { all: true, excluded: [], chapters: [] };
    if (Array.isArray(rawRule)) {
      const arrayChapters = Array.from(new Set(rawRule.map((item) => String(item || '').trim()).filter(Boolean)));
      return arrayChapters.length ? { all: false, excluded: [], chapters: arrayChapters } : null;
    }
    const all = rawRule.all === true;
    const excluded = Array.isArray(rawRule.excluded)
      ? Array.from(new Set(rawRule.excluded.map(String).filter(Boolean)))
      : [];
    const chapters = Array.isArray(rawRule.chapters)
      ? Array.from(new Set(rawRule.chapters.map(String).filter(Boolean)))
      : [];
    if (all) return { all: true, excluded, chapters: [] };
    return chapters.length ? { all: false, excluded: [], chapters } : null;
  }

  function normalizeAccessBooks(raw) {
    const source = raw && raw.books && typeof raw.books === 'object' && !Array.isArray(raw.books) ? raw.books : {};
    const books = {};
    Object.keys(source).forEach((title) => {
      const rule = normalizeAccessRule(source[title]);
      if (title && rule) books[title] = rule;
    });
    return { books };
  }

  function normalizeReaderAccess(rawAccess) {
    const base = normalizeAccessBooks(rawAccess);
    const denyBooks = rawAccess && Array.isArray(rawAccess.denyBooks)
      ? Array.from(new Set(rawAccess.denyBooks.map(String).filter(Boolean)))
      : [];
    const denyChapters = {};
    const dc = rawAccess && rawAccess.denyChapters && typeof rawAccess.denyChapters === 'object' && !Array.isArray(rawAccess.denyChapters)
      ? rawAccess.denyChapters
      : {};
    Object.keys(dc).forEach((title) => {
      if (!title || !Array.isArray(dc[title])) return;
      const list = Array.from(new Set(dc[title].map(String).filter(Boolean)));
      if (list.length) denyChapters[title] = list;
    });
    return { books: base.books, denyBooks, denyChapters };
  }

  function accessRuleShowsChapter(rule, rel) {
    if (!rule) return false;
    if (rule.all) return !(rule.excluded || []).includes(rel);
    return Array.isArray(rule.chapters) && rule.chapters.includes(rel);
  }

  function canSeeBook(book) {
    if (!book) return false;
    if (isAuthor()) return true;
    const access = state.auth && state.auth.access;
    if (!access) return false;
    if ((access.denyBooks || []).includes(book.title)) return false;
    const own = access.books && access.books[book.title];
    const group = state.auth && state.auth.groupAccess && state.auth.groupAccess.books && state.auth.groupAccess.books[book.title];
    return !!(own || group);
  }

  function canSeeChapter(book, rel) {
    if (!book || !rel) return false;
    if (isAuthor()) return true;
    const access = state.auth && state.auth.access;
    if (!access) return false;
    if ((access.denyBooks || []).includes(book.title)) return false;
    if (access.denyChapters && (access.denyChapters[book.title] || []).includes(rel)) return false;
    const own = access.books && access.books[book.title];
    const group = state.auth && state.auth.groupAccess && state.auth.groupAccess.books && state.auth.groupAccess.books[book.title];
    return accessRuleShowsChapter(own, rel) || accessRuleShowsChapter(group, rel);
  }

  async function fetchReadersRegistry(feedbackToken) {
    let res;
    try {
      res = await fetch(`${API}/repos/${FEEDBACK_OWNER}/${FEEDBACK_REPO}/contents/${READERS_FILE}?ref=main`, {
        headers: {
          'Accept': 'application/vnd.github+json',
          'Authorization': 'Bearer ' + feedbackToken,
          'X-GitHub-Api-Version': '2022-11-28'
        },
        cache: 'no-store'
      });
    } catch (_) {
      throw new ApiError(0, '网络连接失败，请检查网络后重试');
    }
    if (res.status === 404) return { version: 1, readers: {}, allReadersAccess: { books: {} } };
    if (!res.ok) throw new ApiError(res.status, '无法读取读者配对信息');
    const data = await res.json();
    try {
      return normalizeRegistry(JSON.parse(base64ToUtf8(data.content)));
    } catch (_) {
      throw new ApiError(500, '读者配对信息损坏，请联系送书人');
    }
  }

  async function verifyPairing(readToken, feedbackToken) {
    const [readTokenHash, feedbackTokenHash] = await Promise.all([sha256Hex(readToken), sha256Hex(feedbackToken)]);
    const readerId = readTokenHash.slice(0, 12);
    const registry = await fetchReadersRegistry(feedbackToken);
    const record = registry.readers[readerId];
    if (!record) {
      return { ok: false, readerId, message: '这两枚凭证不是同一套，请使用发给你的那一对凭证。' };
    }
    if (record.disabled) {
      return { ok: false, readerId, message: '这组凭证已停用，请联系送书人。' };
    }
    if (record.readTokenHash !== readTokenHash || record.feedbackTokenHash !== feedbackTokenHash) {
      return { ok: false, readerId, message: '这两枚凭证不是同一套，请使用发给你的那一对凭证。' };
    }
    return { ok: true, readerId, record, groupAccess: registry.allReadersAccess };
  }

  /* ---------- 书库 ---------- */
  function showShelfEmpty(empty, loading) {
    els.shelfEmpty.classList.toggle('is-hidden', !empty);
    els.shelfLoading.classList.toggle('is-hidden', !loading);
  }

  async function loadBooks(options = {}) {
    if (!state.auth) return;
    state.loadingBooks = true;
    showShelfEmpty(false, true);
    setStatus('正在读取书库…', 'busy');
    try {
      const base = `/repos/${encodeURIComponent(state.auth.owner)}/${encodeURIComponent(state.auth.repo)}`;
      let tree;
      try {
        tree = await ghJson(`${base}/git/trees/${encodeURIComponent(state.auth.branch)}?recursive=1`);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
          tree = { tree: [] }; // 空仓库还没有提交树
        } else {
          throw err;
        }
      }
      const entries = Array.isArray(tree.tree) ? tree.tree : [];
      const groups = new Map();
      for (const item of entries) {
        if (!item || item.type !== 'blob') continue;
        const parsed = parseBookPath(item.path);
        if (!parsed) continue;
        if (!groups.has(parsed.book)) groups.set(parsed.book, { title: parsed.book, files: [] });
        const baseName = parsed.rel.split('/').pop();
        const extMatch = baseName.match(/\.[^.]+$/);
        groups.get(parsed.book).files.push({
          path: item.path,
          rel: parsed.rel,
          sha: item.sha || '',
          size: Number(item.size) || 0,
          ext: extMatch ? extMatch[0].toLowerCase() : '',
          name: baseName,
          title: baseName.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim() || baseName
        });
      }
      state.books = Array.from(groups.values()).map((book) => {
        book.files = Array.from(new Map(book.files.map((file) => [file.rel, file])).values())
          .filter((file) => canSeeChapter(book, file.rel));
        book.files.sort((a, b) => a.rel.localeCompare(b.rel, 'zh-CN', { numeric: true }));
        book.outline = book.files.find((file) => /作品大纲/i.test(file.name.replace(/\.[^.]+$/, ''))) || null;
        return book;
      }).filter((book) => book.files.length > 0)
        .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
      if (tree.truncated) toast('仓库文件较多，仅列出了 GitHub 返回的首批文件');
      els.bookCount.textContent = String(state.books.length);
      renderBooks();
      loadChapterIndexes(state.books).then((changed) => {
        if (changed) renderBooks();
      }).catch(() => {});
      showShelfEmpty(state.books.length === 0, false);
      if (state.books.length === 0) {
        if (isAuthor()) {
          els.shelfEmpty.textContent = '还没有找到可阅读的小说。';
          setStatus('书库为空，请先发布小说');
        } else {
          els.shelfEmpty.textContent = '暂无可阅读的章节，请联系作者开通阅读范围。';
          setStatus('暂无阅读权限，请联系作者');
        }
      } else {
        els.shelfEmpty.textContent = '还没有找到可阅读的小说。';
        setStatus(`书库已就绪 · ${state.books.length} 本书`, '');
      }
      if (state.book && !state.books.some((b) => b.title === state.book.title)) {
        state.book = null;
        state.units = [];
        state.unitChapters = [];
        state.unitIndex = 0;
        state.subIndex = 0;
        state.expandedBook = null;
        els.reader.classList.add('is-hidden');
        els.welcome.classList.remove('is-hidden');
      }
      if (state.expandedBook && !state.books.some((b) => b.title === state.expandedBook)) {
        state.expandedBook = null;
      }
      await loadCloudProgress();
      if (options.fromLogin) await resumeLastReading({ auto: true });
    } catch (err) {
      handleError(err);
    } finally {
      state.loadingBooks = false;
      showShelfEmpty(state.books.length === 0 && !state.loadingBooks, false);
    }
  }

  async function loadChapterIndexes(books) {
    if (!state.auth) return false;
    const targets = (books || []).filter((book) => book.files.some((file) => isMarkdownExt(file.ext)));
    if (!targets.length) return false;
    let changed = false;
    await Promise.all(targets.map(async (book) => {
      try {
        const path = 'books/' + book.title + '/chapters.json';
        const data = await ghJson(`/repos/${encodeURIComponent(state.auth.owner)}/${encodeURIComponent(state.auth.repo)}/contents/${encodePath(path)}?ref=${encodeURIComponent(state.auth.branch || 'main')}`);
        if (!data || !data.content) return;
        const index = normalizeChapterIndex(JSON.parse(base64ToUtf8(data.content)));
        if (index) {
          book.chapterIndex = index;
          changed = true;
        }
      } catch (_) {
        // 没有章节索引时退回文件名显示，不影响阅读
      }
    }));
    return changed;
  }

  function isBookFile(path) {
    if (!path) return false;
    const lower = path.toLowerCase();
    if (!BOOK_EXT.some((ext) => lower.endsWith(ext))) return false;
    return !path.split('/').some((part) => part.startsWith('.'));
  }

  function parseBookPath(path) {
    if (!path || !path.startsWith('books/')) return null;
    const parts = path.split('/');
    if (parts.length < 3) return null;
    const book = parts[1];
    if (!book || book.startsWith('.')) return null;
    const rel = parts.slice(2).join('/');
    if (!isBookFile(rel)) return null;
    return { book, rel };
  }

  function isMarkdownExt(ext) {
    return ext === '.md' || ext === '.markdown';
  }

  function parseMarkdownMeta(text) {
    const source = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = source.split('\n');
    if (!lines.length || lines[0].trim() !== '---') return { meta: null, body: source };
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') { end = i; break; }
    }
    if (end < 0) return { meta: null, body: source };
    const meta = {};
    for (let i = 1; i < end; i++) {
      const match = lines[i].match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/);
      if (!match) continue;
      let value = match[2].trim();
      if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))) {
        value = value.slice(1, -1);
      }
      meta[match[1]] = value;
    }
    return { meta, body: lines.slice(end + 1).join('\n') };
  }

  function formatMarkdownTitle(meta, fallback = '') {
    const data = meta || {};
    let volume = String(data.volume || '').trim();
    const volumeMatch = volume.match(/^v(\d+)$/i);
    if (volumeMatch) volume = '第' + volumeMatch[1].padStart(2, '0') + '卷';
    else if (volume && !/^第/.test(volume)) volume = '第' + volume + '卷';
    const numRaw = String(data.num == null ? '' : data.num).trim();
    const chapterPart = numRaw
      ? (/^\d+$/.test(numRaw) ? '第' + numRaw.padStart(2, '0') + '章' : numRaw)
      : '';
    const title = String(data.title || '').trim();
    const prefix = [volume, chapterPart].filter(Boolean).join(' ');
    if (prefix && title) return prefix + ' ' + title;
    if (prefix) return prefix;
    return title || fallback;
  }

  function parseMarkdownChapters(text, fallbackTitle = '') {
    const parsed = parseMarkdownMeta(text);
    const body = String(parsed.body || '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
    if (!body) return [];
    const rawTitle = parsed.meta && parsed.meta.title ? String(parsed.meta.title).trim() : '';
    return [{ title: formatMarkdownTitle(parsed.meta, fallbackTitle), rawTitle, text: body }];
  }

  function normalizeChapterIndex(raw) {
    if (!raw || typeof raw !== 'object' || !raw.chapters || typeof raw.chapters !== 'object') return null;
    const chapters = {};
    for (const key of Object.keys(raw.chapters)) {
      const value = raw.chapters[key];
      if (value && typeof value === 'object') chapters[key] = value;
    }
    return chapters;
  }

  function chapterIndexTitle(book, file) {
    if (!book || !book.chapterIndex || !isMarkdownExt(file.ext)) return '';
    const meta = book.chapterIndex[file.rel] || book.chapterIndex[file.name];
    return meta ? formatMarkdownTitle(meta, '') : '';
  }

  function getBookOrder(title) {
    return state.tocOrder && state.tocOrder[title] === 'desc' ? 'desc' : 'asc';
  }

  function toggleBookOrder(title) {
    if (!state.tocOrder || typeof state.tocOrder !== 'object') state.tocOrder = {};
    state.tocOrder[title] = getBookOrder(title) === 'desc' ? 'asc' : 'desc';
    writeJson(LS_TOC_ORDER, state.tocOrder);
    renderBooks();
  }

  function bookUnits(book) {
    const visibleFiles = book.files.filter((file) => canSeeChapter(book, file.rel));
    const visibleOutline = book.outline && canSeeChapter(book, book.outline.rel) ? book.outline : null;
    const ordered = visibleOutline
      ? [visibleOutline].concat(visibleFiles.filter((file) => file !== visibleOutline))
      : visibleFiles;
    return ordered.map((file) => {
      const isOutline = file === book.outline;
      return {
        file,
        kind: isOutline ? 'outline' : (file.ext === '.epub' ? 'epub' : 'text'),
        displayTitle: isOutline ? '作品大纲' : (chapterIndexTitle(book, file) || file.title),
        chapters: null,
        loading: null
      };
    });
  }

  function renderBooks() {
    renderContinueButton();
    const query = state.filter.trim().toLowerCase();
    const list = state.books.filter((b) => {
      if (!query) return true;
      return b.title.toLowerCase().includes(query) || b.files.some((file) => file.name.toLowerCase().includes(query));
    });
    els.books.replaceChildren();
    if (state.books.length === 0) {
      showShelfEmpty(true, false);
      return;
    }
    if (list.length === 0) {
      const li = document.createElement('li');
      const p = document.createElement('p');
      p.className = 'shelf-empty';
      p.textContent = '没有匹配的书名。';
      li.appendChild(p);
      els.books.appendChild(li);
      return;
    }
    for (const book of list) {
      const expanded = state.expandedBook === book.title;
      const order = getBookOrder(book.title);
      const li = document.createElement('li');
      const shell = document.createElement('div');
      shell.className = 'book-shell';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'book-btn' + (state.book && state.book.title === book.title ? ' active' : '');
      btn.title = `books/${book.title}`;
      btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      const row = document.createElement('span');
      row.className = 'book-row';
      const name = document.createElement('span');
      name.className = 'book-name';
      name.textContent = book.title;
      const badge = document.createElement('span');
      badge.className = 'book-ext';
      badge.textContent = `${book.files.length} 个文件`;
      name.appendChild(badge);
      const chevron = document.createElement('span');
      chevron.className = 'book-chevron';
      chevron.textContent = expanded ? '⌄' : '›';
      row.append(name, chevron);
      const path = document.createElement('span');
      path.className = 'book-path';
      path.textContent = book.outline ? '点书名展开目录 · 含作品大纲' : '点书名展开目录';
      btn.append(row, path);
      btn.addEventListener('click', () => {
        state.expandedBook = expanded ? null : book.title;
        renderBooks();
      });
      const orderBtn = document.createElement('button');
      orderBtn.type = 'button';
      orderBtn.className = 'book-order-btn';
      orderBtn.dataset.order = order;
      orderBtn.textContent = order === 'desc' ? '逆序' : '正序';
      orderBtn.title = order === 'desc' ? '当前按逆序显示章节，点击切换为正序' : '当前按正序显示章节，点击切换为逆序';
      orderBtn.setAttribute('aria-label', `《${book.title}》章节排序：${order === 'desc' ? '逆序' : '正序'}，点击切换`);
      orderBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleBookOrder(book.title);
      });
      shell.append(btn, orderBtn);
      li.appendChild(shell);
      if (expanded) {
        const toc = document.createElement('ul');
        toc.className = 'book-toc';
        const entries = bookUnits(book).map((unit, index) => ({ unit, index }));
        const outlineEntry = entries.find((entry) => entry.unit.kind === 'outline');
        const rest = entries.filter((entry) => entry !== outlineEntry);
        if (order === 'desc') rest.reverse();
        const displayEntries = outlineEntry ? [outlineEntry].concat(rest) : rest;
        displayEntries.forEach(({ unit, index: ui }) => {
          const subLi = document.createElement('li');
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'book-toc-item' +
            (state.book && state.book.title === book.title && state.unitIndex === ui ? ' active' : '');
          item.textContent = unit.displayTitle;
          item.title = unit.file.path;
          item.addEventListener('click', (event) => {
            event.stopPropagation();
            openBookUnit(book.title, ui);
          });
          subLi.appendChild(item);
          toc.appendChild(subLi);
        });
        li.appendChild(toc);
      }
      els.books.appendChild(li);
    }
  }

  /* ---------- 打开与解析 ---------- */
  async function openBookUnit(title, unitIndex, options = {}) {
    const book = state.books.find((b) => b.title === title);
    if (!book || !canSeeBook(book)) return;
    if (!Number.isInteger(unitIndex) || unitIndex < 0 || unitIndex >= bookUnits(book).length) return;
    closeAnnotationSheet();
    ttsStop();
    if (state.book && state.units.length) {
      await checkForChapterUpdate({ throttleMs: 3000, allowSheetOpen: false });
    }
    if (state.book !== book || !state.units.length) {
      state.book = book;
      state.units = bookUnits(book);
    }
    if (!state.units.length) return;
    const requestId = ++state.requestId;
    const idx = Math.max(0, Math.min(state.units.length - 1, Number(unitIndex) || 0));
    const unit = state.units[idx];
    state.expandedBook = title;
    els.crumbBook.textContent = book.title;
    setStatus(`正在加载《${book.title}》 ${idx + 1}/${state.units.length}…`, 'busy');
    try {
      const chapters = await loadUnit(unit);
      if (requestId !== state.requestId) return;
      if (!chapters.length) throw new Error('没有解析到可阅读的内容');
      state.unitIndex = idx;
      state.unitChapters = chapters;
      const target = options.toLast ? chapters.length - 1 : (Number(options.subIndex) || 0);
      state.subIndex = Math.max(0, Math.min(chapters.length - 1, target));
      await checkForChapterUpdate({ force: true, throttleMs: 0, allowSheetOpen: false });
      if (requestId !== state.requestId) return;
      showReader();
      renderCurrent(false);
      if (options.resume) restoreReadingPosition(options.resume);
      saveProgress();
      recordChapterRead(book, unit, state.subIndex, (state.unitChapters[state.subIndex] && state.unitChapters[state.subIndex].title) || unit.displayTitle);
      loadAnnotationsForUnit(book, unit);
      flushAnnotations();
      if (isAuthor()) {
        ensureAuthorStates(false).then(() => { if (state.book === book) applyAuthorStateClasses(); });
      }
      renderBooks();
      closeShelf();
      setStatus('加载完成', '');
      if (options.autoPlay) ttsStartFrom(0);
    } catch (err) {
      if (requestId === state.requestId) {
        handleError(err);
        if (options.showError !== false && err && err.message) toast(err.message);
      }
    }
  }

  function showFloatingControls() {
    if (els.app) els.app.classList.remove('controls-hidden');
  }

  function hideFloatingControls() {
    if (els.app) els.app.classList.add('controls-hidden');
  }

  function showReader() {
    els.welcome.classList.add('is-hidden');
    els.reader.classList.remove('is-hidden');
    els.ttsBar.classList.toggle('is-hidden', !ttsCanPlay());
    els.mobileTocBtn.classList.remove('is-hidden');
    showFloatingControls();
    updateTtsUI();
  }

  /* ---------- 章节缓存与按需加载 ---------- */
  const CACHE_DB = 'meijian-reader-cache-v1';
  const CACHE_STORE = 'units';
  let cacheDbPromise = null;
  let prefetchTimer = 0;

  function openCacheDb() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    if (!cacheDbPromise) {
      cacheDbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(CACHE_DB, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(CACHE_STORE)) db.createObjectStore(CACHE_STORE);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    }
    return cacheDbPromise;
  }

  function cacheKey(unit) {
    const auth = state.auth || {};
    return [auth.owner, auth.repo, auth.branch, unit.file.path, unit.file.sha, unit.kind, 'chapters-v2'].join('|');
  }

  async function cacheGet(key) {
    const db = await openCacheDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(CACHE_STORE, 'readonly');
        const req = tx.objectStore(CACHE_STORE).get(key);
        req.onsuccess = () => resolve(req.result && Array.isArray(req.result.chapters) ? req.result.chapters : null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function cacheSet(key, chapters) {
    const db = await openCacheDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(CACHE_STORE, 'readwrite');
        tx.objectStore(CACHE_STORE).put({ chapters, savedAt: Date.now() }, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  async function clearReadingCache() {
    for (const unit of state.units) {
      unit.chapters = null;
      unit.loading = null;
    }
    const db = await openCacheDb();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(CACHE_STORE, 'readwrite');
        tx.objectStore(CACHE_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  async function loadUnit(unit) {
    if (unit.chapters && unit.chapters.length) return unit.chapters;
    if (unit.loading) return unit.loading;
    unit.loading = (async () => {
      const key = cacheKey(unit);
      const cached = await cacheGet(key);
      if (cached && cached.length) {
        unit.chapters = cached;
        return cached;
      }
      const buffer = await fetchRaw(unit.file.path);
      let chapters;
      if (unit.kind === 'outline') {
        let text = '';
        if (unit.file.ext === '.epub') {
          text = parseEpub(buffer).map((part) => part.text).join('\n\n');
        } else if (isMarkdownExt(unit.file.ext)) {
          const parsed = parseMarkdownChapters(decodeText(buffer), '作品大纲');
          text = parsed.length ? parsed[0].text : '';
        } else {
          text = decodeText(buffer).replace(/\r\n?/g, '\n').trim();
        }
        chapters = text ? [{ title: '作品大纲', text, outline: true }] : [];
      } else if (unit.kind === 'epub') {
        chapters = parseEpub(buffer);
      } else if (isMarkdownExt(unit.file.ext)) {
        chapters = parseMarkdownChapters(decodeText(buffer), unit.file.title);
      } else {
        chapters = parseTxt(decodeText(buffer), unit.file.title);
      }
      if (!chapters.length) throw new Error('没有解析到可阅读的内容');
      unit.chapters = chapters;
      await cacheSet(key, chapters);
      return chapters;
    })();
    try {
      return await unit.loading;
    } finally {
      unit.loading = null;
    }
  }

  function prefetchAdjacent() {
    clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(() => {
      if (!state.book || !state.units.length) return;
      const indices = [];
      if (state.unitIndex > 0) indices.push(state.unitIndex - 1);
      if (state.unitIndex + 1 < state.units.length) indices.push(state.unitIndex + 1);
      for (const index of indices) {
        const unit = state.units[index];
        if (unit && !unit.chapters && !unit.loading) loadUnit(unit).catch(() => {});
      }
    }, 250);
  }

  function decodeText(buffer) {
    const bytes = new Uint8Array(buffer);
    for (const encoding of ['utf-8', 'gb18030', 'big5', 'shift_jis']) {
      try {
        const decoder = new TextDecoder(encoding, { fatal: true });
        return decoder.decode(bytes).replace(/^\uFEFF/, '');
      } catch (_) { /* 尝试下一种编码 */ }
    }
    return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  }

  function headingOf(line) {
    const s = line.trim();
    if (!s || s.length > 90) return null;
    let m = s.match(/^#{1,4}\s+(.+)$/);
    if (m) return m[1].trim();
    m = s.match(/^(第[零〇一二三四五六七八九十百千万两0-9]{1,12}(?:章|回|节|卷|部|篇|集))[\s:：、.．\-—_]*.{0,60}$/);
    if (m) return s;
    m = s.match(/^(?:序章|序言|楔子|引子|前言|后记|尾声|番外|终章|大结局)(?:[\s:：、.．\-—_]*.{0,50})?$/);
    if (m) return s;
    m = s.match(/^(Chapter\s+[0-9IVXLC]+(?:[\s:：.\-—_]*.{0,60})?)$/i);
    if (m) return s;
    return null;
  }

  function parseTxt(text, fallbackTitle = '') {
    text = text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
    const lines = text.split('\n');
    const chapters = [];
    const preface = [];
    let current = null;
    const flush = () => {
      if (!current) return;
      const body = current.lines.join('\n').trim();
      if (body) chapters.push({ title: current.title, text: body });
      current = null;
    };
    for (const line of lines) {
      const heading = headingOf(line);
      if (heading) {
        flush();
        current = { title: heading, lines: [] };
      } else if (current) {
        current.lines.push(line);
      } else {
        preface.push(line);
      }
    }
    flush();
    if (chapters.length) {
      const pre = preface.join('\n').trim();
      if (pre) chapters.unshift({ title: '开始', text: pre });
      return chapters;
    }
    const clean = text.trim();
    if (!clean) return [];
    return splitLongText(clean, fallbackTitle);
  }

  function splitLongText(text, fallbackTitle = '') {
    const target = 4500;
    const paragraphs = text.split(/\n{2,}/);
    const chunks = [];
    let current = '';
    for (const para of paragraphs) {
      const piece = para.trim();
      if (!piece) continue;
      if (current && current.length + piece.length + 2 > target) {
        chunks.push(current);
        current = '';
      }
      current += (current ? '\n\n' : '') + piece;
    }
    if (current) chunks.push(current);
    return chunks
      .map((chunk, i) => {
        let title = `第 ${i + 1} 节`;
        if (fallbackTitle) title = chunks.length === 1 ? fallbackTitle : `${fallbackTitle} · 第 ${i + 1} 节`;
        return { title, text: chunk };
      })
      .filter((ch) => ch.text.trim());
  }

  /* ---------- EPUB ---------- */
  function parseEpub(buffer) {
    if (typeof fflate === 'undefined' || !fflate.unzipSync) {
      throw new Error('EPUB 解析组件加载失败，请刷新页面重试');
    }
    let files;
    try {
      files = fflate.unzipSync(new Uint8Array(buffer));
    } catch (_) {
      throw new Error('EPUB 文件损坏，或不是有效的 EPUB 压缩包');
    }
    const keys = Object.keys(files);
    const exact = new Map();
    keys.forEach((k) => exact.set(normalizeZipPath(k), k));
    const lowerMap = new Map();
    keys.forEach((k) => lowerMap.set(normalizeZipPath(k).toLowerCase(), k));
    function find(name) {
      const normalized = normalizeZipPath(safeDecode(name));
      if (exact.has(normalized)) return files[exact.get(normalized)];
      const hit = lowerMap.get(normalized.toLowerCase());
      return hit ? files[hit] : null;
    }
    const readText = (name) => {
      const bytes = find(name);
      if (!bytes) return null;
      return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    };

    const containerXml = readText('META-INF/container.xml');
    if (!containerXml) throw new Error('EPUB 缺少 container.xml');
    const container = parseXml(containerXml);
    const rootfile = byTag(container, 'rootfile')[0];
    if (!rootfile) throw new Error('EPUB 缺少 rootfile 描述');
    const opfPath = safeDecode(rootfile.getAttribute('full-path') || '');
    const opfXml = readText(opfPath);
    if (!opfXml) throw new Error('EPUB 缺少 OPF 文件');
    const opf = parseXml(opfXml);

    const manifest = {};
    for (const item of byTag(opf, 'item')) {
      const id = item.getAttribute('id');
      if (!id) continue;
      manifest[id] = {
        href: resolvePath(dirname(opfPath), item.getAttribute('href') || ''),
        type: item.getAttribute('media-type') || ''
      };
    }
    let refs = byTag(opf, 'itemref')
      .map((ref) => ref.getAttribute('idref'))
      .filter((id) => id && manifest[id]);
    if (!refs.length) {
      refs = Object.keys(manifest).filter((id) => /html|xhtml|xml/i.test(manifest[id].type));
    }
    const chapters = [];
    for (const id of refs) {
      const item = manifest[id];
      if (!item || !item.href) continue;
      if (!/\.(x?html?|xml)$/i.test(item.href)) continue;
      const html = readText(item.href);
      if (!html) continue;
      const doc = parseHtml(html);
      const body = doc.body || doc.querySelector('body') || doc.documentElement;
      if (!body) continue;
      let text = htmlToText(body);
      if (text.replace(/\s+/g, '').length < 20) continue;
      let title = '';
      const h = body.querySelector('h1,h2,h3,h4');
      if (h) title = (h.textContent || '').replace(/\s+/g, ' ').trim();
      if (!title) {
        const t = doc.querySelector('title');
        if (t) title = (t.textContent || '').replace(/\s+/g, ' ').trim();
      }
      title = title.slice(0, 90) || `第 ${chapters.length + 1} 章`;
      if (text.startsWith(title)) {
        const rest = text.slice(title.length).replace(/^\s+/, '');
        if (rest) text = rest;
      }
      chapters.push({ title, text });
    }
    if (!chapters.length) throw new Error('EPUB 中没有可读取的正文');
    return chapters;
  }

  function normalizeZipPath(path) {
    return String(path || '').replace(/\\/g, '/').replace(/^\.?\//, '');
  }
  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('EPUB 结构解析失败');
    return doc;
  }
  function parseHtml(text) {
    let doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length || !doc.querySelector('body')) {
      doc = new DOMParser().parseFromString(text, 'text/html');
    }
    return doc;
  }
  function byTag(doc, name) {
    const ns = doc.getElementsByTagNameNS ? doc.getElementsByTagNameNS('*', name) : [];
    if (ns && ns.length) return Array.from(ns);
    return Array.from(doc.getElementsByTagName(name));
  }
  const BLOCK_TAGS = new Set([
    'p', 'div', 'section', 'article', 'header', 'footer', 'aside', 'blockquote',
    'li', 'ul', 'ol', 'tr', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'figcaption'
  ]);
  function htmlToText(node) {
    let out = '';
    (function walk(n) {
      if (n.nodeType === 3) {
        out += String(n.nodeValue || '').replace(/\u00a0/g, ' ');
        return;
      }
      if (n.nodeType !== 1) return;
      const tag = n.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'nav' || tag === 'rt' || tag === 'rp' || tag === 'noscript') return;
      if (tag === 'br') { out += '\n'; return; }
      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock) out += '\n';
      for (const child of n.childNodes) walk(child);
      if (isBlock) out += '\n';
    })(node);
    return out
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /* ---------- 圈注与反馈 ---------- */
  let suppressSentenceClickUntil = 0;
  let annotationSyncing = false;
  let annotationNeedsFlush = false;
  let annotationRetryTimer = null;
  let annotationAutoTimer = null;
  let annotationCommentOpen = false;
  let annotationFailing = false;
  let activitySyncing = false;
  let activityNeedsFlush = false;
  let activityPending = false;
  let activityTimer = 0;
  let progressSyncing = false;
  let progressNeedsFlush = false;
  let progressPending = false;
  let progressTimer = null;
  let progressScrollTimer = null;

  function getFeedbackToken() {
    if (state.auth && state.auth.feedbackToken) return state.auth.feedbackToken;
    try { return localStorage.getItem(LS_FEEDBACK) || ''; } catch (_) { return ''; }
  }

  function setFeedbackToken(token) {
    try { localStorage.setItem(LS_FEEDBACK, token); } catch (_) {}
  }

  function normalizeAnnotationStore(raw) {
    if (raw && raw.version === 2 && raw.files && typeof raw.files === 'object') {
      return { version: 2, files: raw.files };
    }
    // 旧版（没有读者维度）的本地圈注缓存按约定直接丢弃
    return { version: 2, files: {} };
  }

  function getAnnotationStore() {
    state.annotationStore = normalizeAnnotationStore(state.annotationStore);
    return state.annotationStore;
  }

  function saveAnnotationStore() {
    writeJson(LS_ANNOTATIONS, getAnnotationStore());
    if (!annotationSyncing) scheduleAnnotationAutoFlush();
  }

  function annotationChapterSha() {
    const unit = state.units[state.unitIndex];
    return (unit && unit.file && unit.file.sha) ? unit.file.sha : '';
  }

  function annotationFileKey() {
    const unit = state.units[state.unitIndex];
    if (!state.book || !unit || !state.auth || !state.auth.readerId) return '';
    return [state.auth.readerId, state.book.title, unit.file.path, unit.file.sha || 'nogit'].join('|');
  }

  function getAnnotationEntry(create = false) {
    const key = annotationFileKey();
    if (!key) return null;
    const store = getAnnotationStore();
    let entry = store.files[key];
    if (!entry && create) {
      const unit = state.units[state.unitIndex];
      entry = {
        readerId: state.auth.readerId,
        book: state.book.title,
        chapterFile: unit.file.name,
        chapterPath: unit.file.path,
        chapterSha: unit.file.sha || '',
        annotations: [],
        updatedAt: new Date().toISOString(),
        dirty: true
      };
      store.files[key] = entry;
    }
    return entry || null;
  }

  const ANNOTATION_LABEL_ORDER = {};
  ANNOTATION_LABELS.forEach((label, index) => { ANNOTATION_LABEL_ORDER[label.id] = index; });

  function annotationLabelsOf(item) {
    if (!item) return [];
    let ids = [];
    if (Array.isArray(item.labels)) ids = item.labels.slice();
    else if (item.labelId) ids = [item.labelId];
    return ids.filter((id) => ANNOTATION_LABEL_MAP[id])
      .sort((a, b) => (ANNOTATION_LABEL_ORDER[a] - ANNOTATION_LABEL_ORDER[b]));
  }

  function annotationCommentOf(item) {
    return String((item && item.comment) || '').trim();
  }

  function hasAnnotationContent(item) {
    return annotationLabelsOf(item).length > 0 || !!annotationCommentOf(item);
  }

  function normalizeCloudAnnotation(raw) {
    const item = Object.assign({}, raw);
    item.labels = annotationLabelsOf(raw);
    item.comment = annotationCommentOf(raw);
    item.synced = true;
    delete item.labelId;
    delete item.label;
    return item;
  }

  function annotationKeyOf(item) {
    return String(Number(item.subIndex) || 0) + '|' + String(Number(item.sentenceIndex) || 0);
  }

  function applyAnnotationClasses() {
    if (!els.prose) return;
    els.prose.querySelectorAll('.annotation-tag').forEach((node) => node.remove());
    const labelClasses = ANNOTATION_LABELS.map((label) => 'label-' + label.id);
    els.prose.querySelectorAll('.tts-sentence').forEach((span) => {
      span.classList.remove('annotated', ...labelClasses);
    });
    const entry = getAnnotationEntry(false);
    if (entry && Array.isArray(entry.annotations)) {
      for (const item of entry.annotations) {
        if (item.subIndex !== state.subIndex) continue;
        if (!hasAnnotationContent(item)) continue;
        const span = els.prose.querySelector(`.tts-sentence[data-tts-index="${Number(item.sentenceIndex)}"]`);
        if (!span) continue;
        const labels = annotationLabelsOf(item);
        const comment = annotationCommentOf(item);
        span.classList.add('annotated');
        labels.forEach((id) => span.classList.add('label-' + id));
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = 'annotation-tag' + (labels.length ? ' label-' + labels[0] : '');
        tag.textContent = labels.length ? labels.map((id) => ANNOTATION_LABEL_MAP[id].name).join(' · ') : '评语';
        if (comment) tag.textContent += labels.length ? ' · ✎' : ' ✎';
        tag.title = comment ? '评语：' + comment : '点击修改或取消反馈';
        tag.addEventListener('click', (event) => {
          event.stopPropagation();
          openSheetWithVersionCheck(span, Number(item.sentenceIndex));
        });
        span.insertAdjacentElement('afterend', tag);
      }
    }
    if (isAuthor()) applyAuthorStateClasses();
  }

  function findAnnotation(entry, sentenceIndex) {
    if (!entry || !Array.isArray(entry.annotations)) return null;
    return entry.annotations.find((item) =>
      item.subIndex === state.subIndex && Number(item.sentenceIndex) === Number(sentenceIndex)) || null;
  }

  function removeAnnotation(sentenceIndex) {
    const entry = getAnnotationEntry(false);
    if (!entry || !Array.isArray(entry.annotations)) return;
    const index = entry.annotations.findIndex((item) =>
      item.subIndex === state.subIndex && Number(item.sentenceIndex) === Number(sentenceIndex));
    if (index < 0) return;
    entry.annotations.splice(index, 1);
    entry.updatedAt = new Date().toISOString();
    entry.deleted = entry.deleted || {};
    entry.deleted[String(state.subIndex) + '|' + String(Number(sentenceIndex))] = entry.updatedAt;
    entry.dirty = true;
    saveAnnotationStore();
    applyAnnotationClasses();
    closeAnnotationSheet();
    toast('已取消圈注');
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (_) {} }
  }

  function ensureAnnotationItem(entry, span, sentenceIndex) {
    let item = findAnnotation(entry, sentenceIndex);
    if (item) return item;
    const now = new Date().toISOString();
    const chapter = state.unitChapters[state.subIndex];
    if (entry.deleted) delete entry.deleted[String(state.subIndex) + '|' + String(Number(sentenceIndex))];
    item = {
      subIndex: state.subIndex,
      sentenceIndex: Number(sentenceIndex),
      text: span ? (span.textContent || '') : '',
      labels: [],
      comment: '',
      chapterTitle: chapter ? chapter.title : '',
      chapterSha: annotationChapterSha(),
      markedAt: now,
      updatedAt: now,
      synced: false
    };
    entry.annotations.push(item);
    return item;
  }

  function markAnnotationDirty(entry, item, now) {
    item.updatedAt = now;
    item.synced = false;
    entry.updatedAt = now;
    entry.dirty = true;
    saveAnnotationStore();
    applyAnnotationClasses();
  }

  function clearOwnProblemLabels(span, sentenceIndex) {
    const entry = getAnnotationEntry(false);
    if (!entry || !Array.isArray(entry.annotations)) return;
    const item = findAnnotation(entry, sentenceIndex);
    if (!item || !annotationLabelsOf(item).length) return;
    const now = new Date().toISOString();
    item.labels = [];
    item.chapterTitle = (state.unitChapters[state.subIndex] && state.unitChapters[state.subIndex].title) || item.chapterTitle || '';
    item.chapterSha = annotationChapterSha();
    if (!hasAnnotationContent(item)) {
      entry.deleted = entry.deleted || {};
      entry.deleted[String(item.subIndex) + '|' + String(Number(item.sentenceIndex))] = now;
      const index = entry.annotations.indexOf(item);
      if (index >= 0) entry.annotations.splice(index, 1);
    }
    markAnnotationDirty(entry, item, now);
  }

  function toggleAnnotationLabel(span, sentenceIndex, labelId) {
    if (!state.book || !state.units.length) return;
    const label = ANNOTATION_LABEL_MAP[labelId];
    if (!label) return;
    const entry = getAnnotationEntry(true);
    if (!entry) return;
    if (!entry.chapterSha) entry.chapterSha = annotationChapterSha();
    if (!Array.isArray(entry.annotations)) entry.annotations = [];
    const now = new Date().toISOString();
    let item = findAnnotation(entry, sentenceIndex);
    const existing = item;
    if (!item) item = ensureAnnotationItem(entry, span, sentenceIndex);
    const labels = annotationLabelsOf(item);
    const has = labels[0] === labelId;
    item.labels = has ? [] : [labelId];
    item.chapterTitle = (state.unitChapters[state.subIndex] && state.unitChapters[state.subIndex].title) || item.chapterTitle;
    item.chapterSha = annotationChapterSha();
    if (!hasAnnotationContent(item)) {
      const index = entry.annotations.indexOf(item);
      if (index >= 0) entry.annotations.splice(index, 1);
    }
    markAnnotationDirty(entry, item, now);
    openAnnotationSheet(span, sentenceIndex);
    let firstNotice = false;
    try {
      firstNotice = !localStorage.getItem(LS_ANNOTATION_NOTICE);
      if (firstNotice) localStorage.setItem(LS_ANNOTATION_NOTICE, '1');
    } catch (_) {}
    if (has) toast('已取消：' + label.name);
    else if (!existing && firstNotice) toast('已圈注：' + label.name + '，换章时会同步给送书人');
    else toast('已圈注：' + label.name);
    if (navigator.vibrate) { try { navigator.vibrate(15); } catch (_) {} }
  }

  function setSentenceComment(span, sentenceIndex, text) {
    if (!state.book || !state.units.length) return;
    const value = String(text || '').trim();
    const entry = getAnnotationEntry(true);
    if (!entry) return;
    if (!entry.chapterSha) entry.chapterSha = annotationChapterSha();
    if (!Array.isArray(entry.annotations)) entry.annotations = [];
    const now = new Date().toISOString();
    let item = findAnnotation(entry, sentenceIndex);
    if (!item && value) item = ensureAnnotationItem(entry, span, sentenceIndex);
    if (item) {
      item.comment = value;
      item.chapterTitle = (state.unitChapters[state.subIndex] && state.unitChapters[state.subIndex].title) || item.chapterTitle;
      item.chapterSha = annotationChapterSha();
      if (!hasAnnotationContent(item)) {
        const index = entry.annotations.indexOf(item);
        if (index >= 0) entry.annotations.splice(index, 1);
      }
      markAnnotationDirty(entry, item, now);
    }
    closeAnnotationSheet();
    toast(value ? '句级评语已保存' : '已清除句级评语');
  }

  function chapterCommentOf(entry) {
    const cc = entry && entry.chapterComment;
    const text = String((cc && cc.text) || '').trim();
    return text ? Object.assign({}, cc, { text }) : null;
  }

  function saveChapterComment(text) {
    if (!state.book || !state.units.length) return;
    const value = String(text || '').trim();
    const entry = getAnnotationEntry(true);
    if (!entry) return;
    const now = new Date().toISOString();
    if (value) {
      delete entry.chapterCommentDeletedAt;
      entry.chapterComment = {
        text: value,
        chapterTitle: (state.unitChapters[state.subIndex] && state.unitChapters[state.subIndex].title) || '',
        chapterSha: annotationChapterSha(),
        updatedAt: now,
        synced: false
      };
    } else {
      delete entry.chapterComment;
      entry.chapterCommentDeletedAt = now;
    }
    entry.updatedAt = now;
    entry.dirty = true;
    saveAnnotationStore();
    closeAnnotationSheet();
    renderChapterCommentUI();
    toast(value ? '本章评语已保存' : '已清除本章评语');
  }

  function renderChapterCommentUI() {
    if (!els.chapterCommentBtn) return;
    const entry = getAnnotationEntry(false);
    const cc = chapterCommentOf(entry);
    els.chapterCommentBtn.textContent = cc ? '修改本章评语' : '写本章评语';
    if (els.chapterCommentPreview) els.chapterCommentPreview.textContent = cc ? '本章评语：' + cc.text : '';
  }

  function closeAnnotationSheet() {
    els.annotationSheet.classList.add('is-hidden');
    document.body.classList.remove('sheet-open');
    annotationCommentOpen = false;
    els.annotationSheetPanel.replaceChildren();
  }

  function openAnnotationSheet(span, sentenceIndex) {
    if (!state.book || !state.units.length) return;
    if (els.annotationSheet.classList.contains('is-hidden')) annotationCommentOpen = false;
    const entry = getAnnotationEntry(false);
    const existing = findAnnotation(entry, sentenceIndex);
    const currentLabels = annotationLabelsOf(existing);
    const currentComment = annotationCommentOf(existing);
    const author = isAuthor();
    let settledNow = false;
    let authorUnitPath = '';
    let authorVersion = '';
    if (author) {
      const unit = state.units[state.unitIndex];
      authorUnitPath = unit && unit.file ? unit.file.path : '';
      authorVersion = unit && unit.file ? String(unit.file.sha || '').toLowerCase() : '';
      settledNow = isAuthorSettledFor(state.book.title, authorUnitPath, authorVersion, state.subIndex, sentenceIndex);
    }
    const isSettledNow = () => author && isAuthorSettledFor(state.book.title, authorUnitPath, authorVersion, state.subIndex, sentenceIndex);
    const panel = els.annotationSheetPanel;
    panel.replaceChildren();
    const header = document.createElement('div');
    header.className = 'annotation-sheet-head';
    const heading = document.createElement('div');
    heading.className = 'annotation-sheet-heading';
    const kicker = document.createElement('div');
    kicker.className = 'annotation-sheet-kicker';
    kicker.textContent = '句子反馈';
    const title = document.createElement('h2');
    title.textContent = existing ? '修改这句话的反馈' : '这句话哪里不对？';
    heading.append(kicker, title);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'annotation-sheet-close';
    closeBtn.setAttribute('aria-label', '关闭反馈面板');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closeAnnotationSheet);
    header.append(heading, closeBtn);

    const sentenceText = String((span && span.textContent) || '').trim();
    const sentencePreview = sentenceText ? document.createElement('blockquote') : null;
    if (sentencePreview) {
      sentencePreview.className = 'annotation-sheet-sentence';
      sentencePreview.textContent = sentenceText;
    }

    const list = document.createElement('div');
    list.className = 'annotation-label-list' + (author ? ' has-author-settled' : '');
    const defaultHint = author ? '选一个问题，或标记「改法已定」；也可以都不选。' : '选一个最贴切的问题，也可以不选。';
    const selectedLabel = currentLabels[0] ? ANNOTATION_LABEL_MAP[currentLabels[0]] : null;
    const settledLabel = { id: 'settled', name: '改法已定', desc: '作者专用，不计入读者贡献' };
    const hint = document.createElement('p');
    hint.className = 'annotation-label-hint';
    hint.setAttribute('aria-live', 'polite');
    const setHint = (label) => {
      if (label) hint.textContent = label.name + '：' + label.desc + '。';
      else if (settledNow) hint.textContent = settledLabel.name + '：' + settledLabel.desc + '。';
      else if (selectedLabel) hint.textContent = selectedLabel.name + '：' + selectedLabel.desc + '。';
      else hint.textContent = defaultHint;
    };
    setHint(null);
    ANNOTATION_LABELS.forEach((label) => {
      const selected = currentLabels[0] === label.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'annotation-label-btn label-' + label.id + (selected ? ' selected' : '');
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      const name = document.createElement('span');
      name.textContent = label.name;
      button.appendChild(name);
      button.addEventListener('click', async () => {
        if (author && isSettledNow()) {
          const itemNow = findAnnotation(getAnnotationEntry(false), sentenceIndex);
          if (annotationLabelsOf(itemNow)[0] === label.id) {
            toggleAnnotationLabel(span, sentenceIndex, label.id);
            return;
          }
          const ok = await toggleAuthorSettled(span, sentenceIndex, { forceOff: true, silent: true, skipOpen: true });
          if (!ok) { toast('改法已定没有取消，请稍后重试'); return; }
        }
        toggleAnnotationLabel(span, sentenceIndex, label.id);
      });
      button.addEventListener('mouseenter', () => setHint(label));
      button.addEventListener('mouseleave', () => setHint(null));
      button.addEventListener('focus', () => setHint(label));
      button.addEventListener('blur', () => setHint(null));
      list.appendChild(button);
    });
    list.addEventListener('mouseleave', () => setHint(null));
    if (author) {
      const settledBtn = document.createElement('button');
      settledBtn.type = 'button';
      settledBtn.className = 'annotation-label-btn label-settled annotation-label-btn-author' + (settledNow ? ' selected' : '');
      settledBtn.setAttribute('aria-pressed', settledNow ? 'true' : 'false');
      settledBtn.title = '作者专用，不计入读者贡献';
      const settledName = document.createElement('span');
      settledName.textContent = '改法已定';
      settledBtn.appendChild(settledName);
      settledBtn.addEventListener('click', async () => {
        if (isSettledNow()) {
          await toggleAuthorSettled(span, sentenceIndex);
          return;
        }
        const ok = await toggleAuthorSettled(span, sentenceIndex, { forceOn: true, silent: true, skipOpen: true });
        if (!ok) { toast('改法已定没有保存，请稍后重试'); return; }
        clearOwnProblemLabels(span, sentenceIndex);
        openAnnotationSheet(span, sentenceIndex);
        toast('已标记改法已定');
      });
      settledBtn.addEventListener('mouseenter', () => setHint(settledLabel));
      settledBtn.addEventListener('mouseleave', () => setHint(null));
      settledBtn.addEventListener('focus', () => setHint(settledLabel));
      settledBtn.addEventListener('blur', () => setHint(null));
      list.appendChild(settledBtn);
    }
    const commentFold = document.createElement('details');
    commentFold.className = 'annotation-comment-fold';
    commentFold.open = annotationCommentOpen;
    const commentSummary = document.createElement('summary');
    commentSummary.textContent = currentComment ? '句级评语（已填写，点击展开）' : '写句级评语（选填）';
    commentFold.appendChild(commentSummary);
    commentFold.addEventListener('toggle', () => { annotationCommentOpen = commentFold.open; });
    const commentBody = document.createElement('div');
    commentBody.className = 'annotation-comment-fold-body';
    const commentInput = document.createElement('textarea');
    commentInput.className = 'annotation-comment-input';
    commentInput.rows = 3;
    commentInput.setAttribute('aria-label', '句级评语（可选）');
    commentInput.placeholder = '具体说说哪里不对，例如：和上一章的时间对不上';
    commentInput.value = currentComment;
    const actions = document.createElement('div');
    actions.className = 'annotation-sheet-actions';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn primary';
    saveBtn.textContent = '保存评语';
    saveBtn.addEventListener('click', () => setSentenceComment(span, sentenceIndex, commentInput.value));
    actions.appendChild(saveBtn);
    commentBody.append(commentInput, actions);
    commentFold.appendChild(commentBody);
    let removeBtn = null;
    if (existing) {
      removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'annotation-remove-btn';
      removeBtn.textContent = '取消这句话的反馈';
      removeBtn.addEventListener('click', () => removeAnnotation(sentenceIndex));
    }
    panel.append(header);
    if (sentencePreview) panel.appendChild(sentencePreview);
    panel.append(list, hint, commentFold);
    if (removeBtn) panel.appendChild(removeBtn);
    els.annotationSheet.classList.remove('is-hidden');
    document.body.classList.add('sheet-open');
  }

  function openChapterCommentSheet() {
    if (!state.book || !state.units.length) return;
    const entry = getAnnotationEntry(false);
    const current = chapterCommentOf(entry);
    const panel = els.annotationSheetPanel;
    panel.replaceChildren();
    const title = document.createElement('h2');
    title.textContent = '写本章评语';
    const sub = document.createElement('p');
    sub.className = 'annotation-sheet-sub';
    sub.textContent = '写给整章：节奏、氛围、结构、人物表现、结尾钩子等。';
    const input = document.createElement('textarea');
    input.className = 'annotation-comment-input annotation-comment-chapter';
    input.rows = 5;
    input.placeholder = '这一章整体读起来怎么样？';
    input.value = current ? current.text : '';
    const actions = document.createElement('div');
    actions.className = 'annotation-sheet-actions';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn primary';
    saveBtn.textContent = '保存本章评语';
    saveBtn.addEventListener('click', () => saveChapterComment(input.value));
    actions.appendChild(saveBtn);
    if (current) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn ghost';
      clearBtn.textContent = '清除本章评语';
      clearBtn.addEventListener('click', () => saveChapterComment(''));
      actions.appendChild(clearBtn);
    }
    const tip = document.createElement('p');
    tip.className = 'annotation-sheet-tip';
    tip.textContent = '点空白处关闭';
    panel.append(title, sub, input, actions, tip);
    els.annotationSheet.classList.remove('is-hidden');
    document.body.classList.add('sheet-open');
  }

  async function openChapterCommentWithVersionCheck() {
    const updated = await checkForChapterUpdate({ force: true, throttleMs: 5000, allowSheetOpen: false });
    if (updated) return;
    openChapterCommentSheet();
  }

  function attachLongPress(span) {
    let timer = null;
    let startX = 0;
    let startY = 0;
    let longPressed = false;
    let lastPointerType = 'mouse';
    const cancel = () => {
      if (timer) { clearTimeout(timer); timer = null; }
    };
    span.addEventListener('pointerdown', (event) => {
      lastPointerType = event.pointerType || 'mouse';
      if (lastPointerType === 'mouse' && event.button !== 0) return;
      startX = event.clientX;
      startY = event.clientY;
      longPressed = false;
      cancel();
      timer = setTimeout(() => {
        timer = null;
        longPressed = true;
        suppressSentenceClickUntil = Date.now() + 500;
        openSheetWithVersionCheck(span, Number(span.dataset.ttsIndex));
      }, 550);
    });
    span.addEventListener('pointermove', (event) => {
      if (!timer) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (dx * dx + dy * dy > 100) cancel();
    });
    const finish = () => {
      cancel();
      if (longPressed) {
        suppressSentenceClickUntil = Date.now() + 400;
        longPressed = false;
      }
    };
    span.addEventListener('pointerup', finish);
    span.addEventListener('pointercancel', () => { cancel(); longPressed = false; });
    span.addEventListener('pointerleave', () => { cancel(); longPressed = false; });
    span.addEventListener('contextmenu', (event) => {
      if (lastPointerType !== 'mouse') return;
      event.preventDefault();
      cancel();
      longPressed = false;
      suppressSentenceClickUntil = Date.now() + 400;
      openSheetWithVersionCheck(span, Number(span.dataset.ttsIndex));
    });
  }

  function safePathSegment(value) {
    return String(value || 'untitled')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/^\.+/, '')
      .replace(/[. ]+$/g, '')
      .trim() || 'untitled';
  }

  function feedbackPathForEntry(entry) {
    const base = String(entry.chapterFile || 'chapter').replace(/\.[^.]+$/, '');
    let hash = 2166136261;
    const source = String(entry.chapterPath || base);
    for (let i = 0; i < source.length; i++) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const suffix = (hash >>> 0).toString(36);
    const readerId = entry.readerId || (state.auth && state.auth.readerId) || '';
    if (!readerId) return '';
    const chapterKey = `${safePathSegment(base)}-${suffix}`;
    const chapterSha = String(entry.chapterSha || '').trim();
    if (chapterSha) {
      return `annotations/${safePathSegment(readerId)}/${safePathSegment(entry.book)}/${chapterKey}/${safePathSegment(chapterSha)}.json`;
    }
    return `annotations/${safePathSegment(readerId)}/${safePathSegment(entry.book)}/${chapterKey}.json`;
  }

  function pruneStaleAnnotationEntries(book, unit) {
    if (!book || !unit || !unit.file || !state.auth || !state.auth.readerId) return;
    const store = getAnnotationStore();
    const readerId = state.auth.readerId;
    const currentSha = unit.file.sha || '';
    const prefix = [readerId, book.title, unit.file.path].join('|') + '|';
    let changed = false;
    Object.keys(store.files).forEach((key) => {
      if (!key.startsWith(prefix)) return; // 旧格式 key 留给旧同步逻辑处理
      const version = key.slice(prefix.length);
      if (version === currentSha || version === 'nogit') return;
      const stale = store.files[key];
      if (stale && stale.dirty) return; // 未同步的旧圈注保留，等 flushAnnotations 上传到旧版本
      delete store.files[key];
      changed = true;
    });
    if (changed) saveAnnotationStore();
  }

  function toBase64Utf8(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  async function feedbackApi(path, options = {}) {
    const token = getFeedbackToken();
    if (!token) throw new Error('missing feedback token');
    const headers = {
      'Authorization': 'Bearer ' + token,
      'Accept': options.accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (options.body) headers['Content-Type'] = 'application/json';
    return fetch('https://api.github.com/repos/wukong2021/my-novel-feedback' + path, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      keepalive: Boolean(options.keepalive)
    });
  }

  /* ---------- 读者登录与阅读记录（仅普通读者，写反馈仓库 activity/<readerId>.json） ---------- */
  function activityStorageKey(readerId) {
    return LS_ACTIVITY + readerId;
  }

  function normalizeActivityRecord(raw, readerId) {
    const id = String(readerId || (raw && raw.readerId) || '');
    const out = {
      version: 1,
      readerId: id,
      lastLoginAt: '',
      lastReadAt: '',
      lastChapterKey: '',
      lastBook: '',
      lastChapterTitle: '',
      chapters: {},
      updatedAt: ''
    };
    if (!raw || typeof raw !== 'object') return out;
    out.lastLoginAt = String(raw.lastLoginAt || '');
    out.lastReadAt = String(raw.lastReadAt || '');
    out.lastChapterKey = String(raw.lastChapterKey || '');
    out.lastBook = String(raw.lastBook || '');
    out.lastChapterTitle = String(raw.lastChapterTitle || '');
    out.updatedAt = String(raw.updatedAt || '');
    const chapters = raw.chapters && typeof raw.chapters === 'object' && !Array.isArray(raw.chapters) ? raw.chapters : {};
    Object.keys(chapters).forEach((key) => {
      const item = chapters[key];
      if (!item || typeof item !== 'object') return;
      out.chapters[key] = {
        book: String(item.book || ''),
        chapterPath: String(item.chapterPath || ''),
        chapterFile: String(item.chapterFile || ''),
        subIndex: Math.max(0, Number(item.subIndex) || 0),
        chapterTitle: String(item.chapterTitle || ''),
        firstOpenedAt: String(item.firstOpenedAt || item.lastOpenedAt || ''),
        lastOpenedAt: String(item.lastOpenedAt || item.firstOpenedAt || '')
      };
    });
    return out;
  }

  function readLocalActivity(readerId) {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(activityStorageKey(readerId)) || 'null'); } catch (_) { raw = null; }
    return normalizeActivityRecord(raw, readerId);
  }

  function saveLocalActivity(readerId, record) {
    try { localStorage.setItem(activityStorageKey(readerId), JSON.stringify(record)); } catch (_) {}
  }

  function maxIsoTime(a, b) {
    const sa = String(a || '');
    const sb = String(b || '');
    return sb > sa ? sb : sa;
  }

  function activityChapterKey(chapterPath, subIndex) {
    return String(chapterPath || '') + '|' + String(Number(subIndex) || 0);
  }

  function mergeActivityRecords(a, b) {
    const readerId = (b && b.readerId) || (a && a.readerId) || '';
    const ra = normalizeActivityRecord(a, readerId);
    const rb = normalizeActivityRecord(b, readerId);
    const merged = normalizeActivityRecord(ra, readerId);
    merged.readerId = readerId;
    merged.lastLoginAt = maxIsoTime(ra.lastLoginAt, rb.lastLoginAt);
    const useBLast = !!rb.lastReadAt && String(rb.lastReadAt) >= String(ra.lastReadAt || '');
    merged.lastReadAt = useBLast ? rb.lastReadAt : ra.lastReadAt;
    merged.lastChapterKey = useBLast ? rb.lastChapterKey : ra.lastChapterKey;
    merged.lastBook = useBLast ? rb.lastBook : ra.lastBook;
    merged.lastChapterTitle = useBLast ? rb.lastChapterTitle : ra.lastChapterTitle;
    const keys = {};
    Object.keys(ra.chapters).forEach((key) => { keys[key] = true; });
    Object.keys(rb.chapters).forEach((key) => { keys[key] = true; });
    Object.keys(keys).forEach((key) => {
      const ca = ra.chapters[key];
      const cb = rb.chapters[key];
      if (!ca) { merged.chapters[key] = cb; return; }
      if (!cb) { merged.chapters[key] = ca; return; }
      const firstTimes = [ca.firstOpenedAt, cb.firstOpenedAt].filter(Boolean).sort();
      const newer = String(ca.lastOpenedAt || '') >= String(cb.lastOpenedAt || '') ? ca : cb;
      merged.chapters[key] = Object.assign({}, newer, {
        firstOpenedAt: firstTimes.length ? firstTimes[0] : '',
        lastOpenedAt: maxIsoTime(ca.lastOpenedAt, cb.lastOpenedAt)
      });
    });
    merged.updatedAt = maxIsoTime(ra.updatedAt, rb.updatedAt);
    return merged;
  }

  function recordReaderLogin() {
    if (!state.auth || !state.auth.readerId || isAuthor()) return;
    const readerId = state.auth.readerId;
    const local = readLocalActivity(readerId);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const prevMs = Date.parse(local.lastLoginAt || '') || 0;
    const sameDay = prevMs > 0 && new Date(prevMs).toDateString() === new Date(nowMs).toDateString();
    if (prevMs > 0 && sameDay && nowMs - prevMs < 30 * 60 * 1000) return;
    local.lastLoginAt = now;
    local.updatedAt = now;
    saveLocalActivity(readerId, local);
    activityPending = true;
    scheduleActivityFlush();
  }

  function recordChapterRead(book, unit, subIndex, chapterTitle) {
    if (!state.auth || !state.auth.readerId || isAuthor()) return;
    if (!book || !unit || !unit.file) return;
    const readerId = state.auth.readerId;
    const local = readLocalActivity(readerId);
    const chapterPath = String(unit.file.path || '');
    const index = Math.max(0, Number(subIndex) || 0);
    const key = activityChapterKey(chapterPath, index);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const prevMs = Date.parse(local.lastReadAt || '') || 0;
    if (local.lastChapterKey === key && prevMs > 0 && nowMs - prevMs < 10 * 60 * 1000) return;
    const title = String(chapterTitle || unit.displayTitle || unit.file.title || unit.file.name || '');
    const prior = local.chapters[key] || {};
    local.chapters[key] = {
      book: String(book.title || ''),
      chapterPath,
      chapterFile: String(unit.file.name || ''),
      subIndex: index,
      chapterTitle: title,
      firstOpenedAt: prior.firstOpenedAt || now,
      lastOpenedAt: now
    };
    local.lastReadAt = now;
    local.lastChapterKey = key;
    local.lastBook = String(book.title || '');
    local.lastChapterTitle = title;
    local.updatedAt = now;
    saveLocalActivity(readerId, local);
    activityPending = true;
    scheduleActivityFlush();
  }

  function scheduleActivityFlush(delay = 1500) {
    if (activityTimer) return;
    activityTimer = setTimeout(() => {
      activityTimer = 0;
      flushActivity().catch(() => {});
    }, delay);
  }

  async function flushActivity(options = {}) {
    if (!state.auth || !state.auth.readerId || isAuthor()) return;
    if (!activityPending) return;
    if (activitySyncing) {
      activityNeedsFlush = true;
      return;
    }
    activitySyncing = true;
    activityNeedsFlush = false;
    const readerId = state.auth.readerId;
    const encodedId = encodeURIComponent(readerId);
    try {
      let uploaded = false;
      for (let attempt = 0; attempt < 3 && !uploaded; attempt++) {
        const before = readLocalActivity(readerId);
        const beforeJson = JSON.stringify(before);
        const getRes = await feedbackApi('/contents/activity/' + encodedId + '.json?ref=main', { keepalive: options.keepalive });
        let sha = null;
        let remote = null;
        if (getRes.status === 200) {
          const data = await getRes.json();
          sha = data.sha || null;
          try { remote = JSON.parse(base64ToUtf8(data.content)); } catch (_) { remote = null; }
        } else if (getRes.status !== 404) {
          throw new Error('activity read failed ' + getRes.status);
        }
        const current = readLocalActivity(readerId);
        const merged = mergeActivityRecords(remote, current);
        merged.readerId = readerId;
        merged.version = 1;
        merged.updatedAt = new Date().toISOString();
        const body = {
          message: 'activity: update reader ' + readerId,
          content: toBase64Utf8(JSON.stringify(merged, null, 2)),
          branch: 'main'
        };
        if (sha) body.sha = sha;
        const putRes = await feedbackApi('/contents/activity/' + encodedId + '.json', {
          method: 'PUT',
          body,
          keepalive: options.keepalive
        });
        if (putRes.status === 409 || putRes.status === 422) continue;
        if (!putRes.ok) throw new Error('activity write failed ' + putRes.status);
        const after = readLocalActivity(readerId);
        if (JSON.stringify(after) === beforeJson) {
          saveLocalActivity(readerId, mergeActivityRecords(merged, after));
          activityPending = false;
        } else {
          activityPending = true;
          activityNeedsFlush = true;
        }
        uploaded = true;
      }
      if (!uploaded) throw new Error('activity conflict');
    } catch (_) {
      activityPending = true;
      if (!activityTimer) {
        activityTimer = setTimeout(() => {
          activityTimer = 0;
          flushActivity().catch(() => {});
        }, 30000);
      }
    } finally {
      activitySyncing = false;
      if (activityNeedsFlush && activityPending) {
        activityNeedsFlush = false;
        scheduleActivityFlush(300);
      }
    }
  }

  function hasDirtyAnnotations() {
    if (!state.auth || !state.auth.readerId) return false;
    const store = getAnnotationStore();
    return Object.values(store.files || {}).some((entry) =>
      entry && entry.dirty && entry.readerId === state.auth.readerId);
  }

  function scheduleAnnotationAutoFlush(delay = 2000) {
    if (!hasDirtyAnnotations()) return;
    if (annotationAutoTimer) clearTimeout(annotationAutoTimer);
    annotationAutoTimer = setTimeout(() => {
      annotationAutoTimer = null;
      flushAnnotations();
    }, delay);
  }

  async function flushAnnotations(options = {}) {
    if (!getFeedbackToken()) return;
    if (!state.auth || !state.auth.readerId) return;
    if (annotationSyncing) {
      annotationNeedsFlush = true;
      return;
    }
    annotationSyncing = true;
    annotationNeedsFlush = false;
    const store = getAnnotationStore();
    const entries = Object.values(store.files).filter((entry) =>
      entry && entry.dirty && entry.readerId === state.auth.readerId);
    let failed = 0;
    for (const entry of entries) {
      let success = false;
      for (let attempt = 0; attempt < 3 && !success; attempt++) {
        try {
          const snapshot = JSON.stringify({
            annotations: entry.annotations || [],
            chapterComment: entry.chapterComment || null,
            deleted: entry.deleted || null,
            chapterCommentDeletedAt: entry.chapterCommentDeletedAt || null
          });
          const path = feedbackPathForEntry(entry);
          if (!path) break;
          const encoded = path.split('/').map(encodeURIComponent).join('/');
          const getRes = await feedbackApi('/contents/' + encoded + '?ref=main', { keepalive: options.keepalive });
          let sha = null;
          let remoteAnnotations = [];
          let remoteChapterComment = null;
          if (getRes.status === 200) {
            const data = await getRes.json();
            sha = data.sha;
            let remotePayload = null;
            try { remotePayload = JSON.parse(base64ToUtf8(data.content)); } catch (_) { remotePayload = null; }
            if (remotePayload) {
              remoteAnnotations = (Array.isArray(remotePayload.annotations) ? remotePayload.annotations : [])
                .map(normalizeCloudAnnotation).filter(hasAnnotationContent);
              remoteChapterComment = chapterCommentOf({ chapterComment: remotePayload.chapterComment });
              if (remoteChapterComment) remoteChapterComment.synced = true;
            }
          } else if (getRes.status !== 404) {
            throw new Error('feedback read failed ' + getRes.status);
          }
          const localAnnotations = (Array.isArray(entry.annotations) ? entry.annotations : []).filter(hasAnnotationContent);
          const localMap = new Map();
          localAnnotations.forEach((item) => { localMap.set(annotationKeyOf(item), item); });
          const remoteMap = new Map();
          remoteAnnotations.forEach((item) => { remoteMap.set(annotationKeyOf(item), item); });
          const mergedMap = new Map();
          remoteMap.forEach((remoteItem, key) => {
            if (localMap.has(key)) return;
            const deletedAt = entry.deleted && entry.deleted[key];
            const remoteTime = Date.parse(remoteItem.updatedAt || remoteItem.markedAt || '') || 0;
            if (deletedAt && Date.parse(deletedAt) >= remoteTime) return;
            mergedMap.set(key, remoteItem);
          });
          localMap.forEach((localItem, key) => {
            const remoteItem = remoteMap.get(key);
            const deletedAt = entry.deleted && entry.deleted[key];
            if (!remoteItem) { mergedMap.set(key, localItem); return; }
            const localTime = Date.parse(localItem.updatedAt || localItem.markedAt || '') || 0;
            const remoteTime = Date.parse(remoteItem.updatedAt || remoteItem.markedAt || '') || 0;
            if (deletedAt && Date.parse(deletedAt) >= remoteTime) {
              mergedMap.delete(key);
              return;
            }
            if (localTime > remoteTime || (localTime === remoteTime && localItem.synced === false)) {
              mergedMap.set(key, localItem);
            } else {
              mergedMap.set(key, remoteItem);
            }
          });
          const mergedAnnotations = Array.from(mergedMap.values()).sort((a, b) =>
            (Number(a.subIndex) - Number(b.subIndex)) || (Number(a.sentenceIndex) - Number(b.sentenceIndex)));
          const localCC = chapterCommentOf(entry);
          let mergedCC = null;
          if (localCC && remoteChapterComment) {
            const localTime = Date.parse(localCC.updatedAt || '') || 0;
            const remoteTime = Date.parse(remoteChapterComment.updatedAt || '') || 0;
            mergedCC = (localTime > remoteTime || (localTime === remoteTime && localCC.synced === false))
              ? localCC : remoteChapterComment;
          } else if (localCC) {
            mergedCC = localCC;
          } else if (remoteChapterComment) {
            const remoteTime = Date.parse(remoteChapterComment.updatedAt || '') || 0;
            const deletedAt = entry.chapterCommentDeletedAt ? Date.parse(entry.chapterCommentDeletedAt) : 0;
            if (!deletedAt || deletedAt < remoteTime) mergedCC = remoteChapterComment;
          }
          const annotations = mergedAnnotations.map((item) => ({
            subIndex: item.subIndex,
            sentenceIndex: item.sentenceIndex,
            text: item.text,
            labels: annotationLabelsOf(item),
            comment: annotationCommentOf(item),
            chapterTitle: item.chapterTitle || '',
            chapterSha: item.chapterSha || entry.chapterSha || '',
            markedAt: item.markedAt,
            updatedAt: item.updatedAt || item.markedAt
          }));
          const chapterComment = chapterCommentOf({ chapterComment: mergedCC });
          if (annotations.length === 0 && !chapterComment) {
            if (sha) {
              const delRes = await feedbackApi('/contents/' + encoded, {
                method: 'DELETE',
                body: { message: 'annotation: clear ' + entry.book + ' / ' + entry.chapterFile, sha, branch: 'main' },
                keepalive: options.keepalive
              });
              if (!delRes.ok) throw new Error('feedback delete failed ' + delRes.status);
            }
          } else {
            const titleValues = annotations.map((item) => String(item.chapterTitle || '').trim());
            if (chapterComment && chapterComment.chapterTitle) titleValues.push(String(chapterComment.chapterTitle).trim());
            const chapterTitles = Array.from(new Set(titleValues.filter(Boolean)));
            const payload = {
              version: 4,
              readerId: entry.readerId,
              book: entry.book,
              chapterFile: entry.chapterFile,
              chapterTitle: chapterTitles.length === 1 ? chapterTitles[0] : '',
              chapterPath: entry.chapterPath,
              chapterSha: entry.chapterSha || '',
              annotations: annotations,
              chapterComment: chapterComment || null,
              updatedAt: new Date().toISOString()
            };
            const body = {
              message: 'annotation: ' + entry.book + ' / ' + entry.chapterFile,
              content: toBase64Utf8(JSON.stringify(payload, null, 2)),
              branch: 'main'
            };
            if (sha) body.sha = sha;
            const putRes = await feedbackApi('/contents/' + encoded, { method: 'PUT', body, keepalive: options.keepalive });
            if (!putRes.ok) throw new Error('feedback write failed ' + putRes.status);
          }
          const currentSnapshot = JSON.stringify({
            annotations: entry.annotations || [],
            chapterComment: entry.chapterComment || null,
            deleted: entry.deleted || null,
            chapterCommentDeletedAt: entry.chapterCommentDeletedAt || null
          });
          if (currentSnapshot !== snapshot) {
            // 上传期间本地又改过：保留这些新修改，稍后重新合并上传。
            annotationNeedsFlush = true;
          } else {
            entry.annotations = mergedAnnotations.map((item) => Object.assign({}, item, { synced: true }));
            if (mergedCC) entry.chapterComment = Object.assign({}, mergedCC, { synced: true });
            else delete entry.chapterComment;
            entry.updatedAt = new Date().toISOString();
            entry.dirty = false;
            entry.lastSyncedAt = new Date().toISOString();
            if (entry.deleted) delete entry.deleted;
            delete entry.chapterCommentDeletedAt;
            saveAnnotationStore();
          }
          success = true;
        } catch (_) {
          if (attempt === 2) failed++;
        }
      }
    }
    annotationSyncing = false;
    if (failed) {
      if (!annotationFailing) {
        annotationFailing = true;
        try { toast('部分圈注尚未同步，稍后会自动重试'); } catch (_) {}
      }
      if (!annotationRetryTimer) {
        annotationRetryTimer = setTimeout(() => {
          annotationRetryTimer = null;
          flushAnnotations();
        }, 20000);
      }
    } else if (!annotationNeedsFlush) {
      annotationFailing = false;
    }
    if (!hasDirtyAnnotations() && annotationAutoTimer) {
      clearTimeout(annotationAutoTimer);
      annotationAutoTimer = null;
    }
    if (annotationNeedsFlush) {
      annotationNeedsFlush = false;
      flushAnnotations(options);
    } else if (hasDirtyAnnotations() && !annotationAutoTimer && !annotationRetryTimer) {
      scheduleAnnotationAutoFlush();
    }
  }

  function mergeAnnotationLists(a, b) {
    const map = {};
    const add = (item) => {
      if (!item) return;
      const key = String(item.subIndex) + '|' + String(item.sentenceIndex);
      const current = map[key];
      if (!current) { map[key] = item; return; }
      const ta = Date.parse(current.updatedAt || current.markedAt || '') || 0;
      const tb = Date.parse(item.updatedAt || item.markedAt || '') || 0;
      if (tb >= ta) map[key] = item;
    };
    (a || []).forEach(add);
    (b || []).forEach(add);
    return Object.keys(map).map((key) => map[key]).sort((x, y) =>
      (Number(x.subIndex) - Number(y.subIndex)) || (Number(x.sentenceIndex) - Number(y.sentenceIndex)));
  }

  const annotationHydrating = new Set();

  function mergeChapterComment(a, b) {
    const ca = chapterCommentOf({ chapterComment: a });
    const cb = chapterCommentOf({ chapterComment: b });
    if (!ca) return cb;
    if (!cb) return ca;
    const ta = Date.parse(ca.updatedAt || '') || 0;
    const tb = Date.parse(cb.updatedAt || '') || 0;
    return tb >= ta ? cb : ca;
  }

  async function loadAnnotationsForUnit(book, unit) {
    if (!getFeedbackToken() || !state.auth || !state.auth.readerId) return;
    if (!book || !unit || !unit.file) return;
    const chapterSha = unit.file.sha || '';
    const key = [state.auth.readerId, book.title, unit.file.path, chapterSha || 'nogit'].join('|');
    if (annotationHydrating.has(key)) return;
    annotationHydrating.add(key);
    try {
      const probe = {
        readerId: state.auth.readerId,
        book: book.title,
        chapterFile: unit.file.name,
        chapterPath: unit.file.path,
        chapterSha
      };
      const path = feedbackPathForEntry(probe);
      if (!path) return;
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      const res = await feedbackApi('/contents/' + encoded + '?ref=main');
      if (res.status === 404) return;
      if (!res.ok) return;
      const data = await res.json();
      let payload = null;
      try { payload = JSON.parse(base64ToUtf8(data.content)); } catch (_) { payload = null; }
      if (!payload || !Array.isArray(payload.annotations)) return;
      const payloadAnnotations = payload.annotations.map(normalizeCloudAnnotation).filter(hasAnnotationContent);
      const payloadChapterComment = chapterCommentOf({ chapterComment: payload.chapterComment });
      if (payloadChapterComment) payloadChapterComment.synced = true;
      const store = getAnnotationStore();
      const current = store.files[key];
      if (current && current.dirty) {
        const filteredPayload = payloadAnnotations.filter((item) => {
          const deletedAt = current.deleted && current.deleted[annotationKeyOf(item)];
          if (!deletedAt) return true;
          const remoteTime = Date.parse(item.updatedAt || item.markedAt || '') || 0;
          return Date.parse(deletedAt) < remoteTime;
        });
        const merged = mergeAnnotationLists(filteredPayload, current.annotations);
        const remoteMap = {};
        filteredPayload.forEach((item) => {
          remoteMap[annotationKeyOf(item)] = item;
        });
        merged.forEach((item) => {
          if (item.synced !== undefined) return;
          const remote = remoteMap[String(item.subIndex) + '|' + String(item.sentenceIndex)];
          if (!remote) { item.synced = false; return; }
          const ta = Date.parse(item.updatedAt || item.markedAt || '') || 0;
          const tb = Date.parse(remote.updatedAt || remote.markedAt || '') || 0;
          item.synced = ta > tb ? false : true;
        });
        current.annotations = merged;
        current.chapterSha = chapterSha || current.chapterSha || '';
        let mergedComment = mergeChapterComment(current.chapterComment, payloadChapterComment);
        if (!current.chapterComment && current.chapterCommentDeletedAt && mergedComment) {
          const deletedTime = Date.parse(current.chapterCommentDeletedAt) || 0;
          const remoteTime = Date.parse(mergedComment.updatedAt || '') || 0;
          if (deletedTime >= remoteTime) mergedComment = null;
        }
        current.chapterComment = mergedComment;
        current.dirty = true;
        current.updatedAt = new Date().toISOString();
      } else {
        store.files[key] = {
          readerId: state.auth.readerId,
          book: book.title,
          chapterFile: unit.file.name,
          chapterPath: unit.file.path,
          chapterSha: chapterSha || payload.chapterSha || '',
          annotations: payloadAnnotations,
          chapterComment: payloadChapterComment || null,
          updatedAt: payload.updatedAt || new Date().toISOString(),
          dirty: false,
          lastSyncedAt: new Date().toISOString()
        };
      }
      saveAnnotationStore();
      if (state.book === book) applyAnnotationClasses();
    } catch (_) {
      // 云端暂时读不到时保留本地状态，不阻塞阅读
    } finally {
      annotationHydrating.delete(key);
    }
  }

  /* ---------- 章节版本更新：未同步圈注保守迁移 ---------- */
  const chapterUpdateState = { lastAt: 0, busy: null };

  function normalizedSentenceText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function buildSentenceCatalog(chapters) {
    const catalog = new Map();
    (chapters || []).forEach((chapter, subIndex) => {
      let sentenceIndex = 0;
      String(chapter.text || '').split(/\n+/).forEach((part) => {
        const line = part.trim();
        if (!line) return;
        for (const sentence of splitSentences(line)) {
          const key = normalizedSentenceText(sentence);
          if (!key) continue;
          const list = catalog.get(key) || [];
          list.push({ subIndex, sentenceIndex, text: sentence, chapterTitle: chapter.title || '' });
          catalog.set(key, list);
          sentenceIndex++;
        }
      });
    });
    return catalog;
  }

  function migrateUnsyncedAnnotationsToNewVersion(book, oldUnit, oldSha, newUnit, newChapters) {
    const result = { migrated: 0, retained: 0, commentMigrated: false, commentRetained: false };
    if (!state.auth || !state.auth.readerId) return result;
    const readerId = state.auth.readerId;
    const store = getAnnotationStore();
    const oldKey = [readerId, book.title, oldUnit.file.path, oldSha || 'nogit'].join('|');
    const newSha = String(newUnit.file.sha || '');
    const newKey = [readerId, book.title, newUnit.file.path, newSha || 'nogit'].join('|');
    const oldEntry = store.files[oldKey];
    if (!oldEntry) return result;
    const catalog = buildSentenceCatalog(newChapters);
    const migrated = [];
    const remaining = [];
    (oldEntry.annotations || []).forEach((item) => {
      if (item.synced === false) {
        const candidates = catalog.get(normalizedSentenceText(item.text)) || [];
        if (candidates.length === 1) {
          const target = candidates[0];
          migrated.push(Object.assign({}, item, {
            subIndex: target.subIndex,
            sentenceIndex: target.sentenceIndex,
            text: target.text,
            chapterTitle: target.chapterTitle,
            chapterSha: newSha,
            synced: false
          }));
          return;
        }
        result.retained++;
      }
      remaining.push(item);
    });
    let migratedComment = null;
    if (oldEntry.chapterComment && oldEntry.chapterComment.synced === false) {
      const oldTitle = String(oldEntry.chapterComment.chapterTitle || '').trim();
      const titleMatches = (newChapters || []).filter((chapter) => String(chapter.title || '').trim() === oldTitle);
      const candidates = titleMatches.length ? titleMatches : ((newChapters || []).length === 1 ? newChapters : []);
      if (candidates.length === 1) {
        migratedComment = Object.assign({}, oldEntry.chapterComment, {
          chapterTitle: candidates[0].title || oldTitle,
          chapterSha: newSha,
          updatedAt: oldEntry.chapterComment.updatedAt || new Date().toISOString(),
          synced: false
        });
        result.commentMigrated = true;
      } else {
        result.commentRetained = true;
      }
    }
    if (!migrated.length && !migratedComment) return result;
    const now = new Date().toISOString();
    let newEntry = store.files[newKey];
    if (!newEntry) {
      newEntry = {
        readerId,
        book: book.title,
        chapterFile: newUnit.file.name,
        chapterPath: newUnit.file.path,
        chapterSha: newSha,
        annotations: [],
        chapterComment: null,
        updatedAt: now,
        dirty: true
      };
      store.files[newKey] = newEntry;
    }
    if (!Array.isArray(newEntry.annotations)) newEntry.annotations = [];
    migrated.forEach((item) => {
      const key = annotationKeyOf(item);
      if (newEntry.deleted) delete newEntry.deleted[key];
      const existing = newEntry.annotations.find((old) => annotationKeyOf(old) === key);
      if (existing) {
        const existingLabels = annotationLabelsOf(existing);
        const itemLabels = annotationLabelsOf(item);
        const existingTime = Date.parse(existing.updatedAt || existing.markedAt || '') || 0;
        const itemTime = Date.parse(item.updatedAt || item.markedAt || '') || 0;
        let mergedLabel = existingLabels[0] || '';
        if (itemLabels.length && (itemTime >= existingTime || !mergedLabel)) mergedLabel = itemLabels[0];
        existing.labels = mergedLabel ? [mergedLabel] : [];
        if (itemTime >= existingTime) existing.comment = annotationCommentOf(item);
        if (item.markedAt && (!existing.markedAt || String(item.markedAt) < String(existing.markedAt))) existing.markedAt = item.markedAt;
        existing.updatedAt = item.updatedAt || existing.updatedAt;
        existing.text = item.text;
        existing.chapterTitle = item.chapterTitle;
        existing.chapterSha = newSha;
        existing.synced = false;
      } else {
        newEntry.annotations.push(item);
      }
    });
    if (migratedComment) {
      const mergedComment = mergeChapterComment(newEntry.chapterComment, migratedComment) || migratedComment;
      newEntry.chapterComment = Object.assign({}, mergedComment, {
        chapterTitle: migratedComment.chapterTitle,
        chapterSha: newSha,
        synced: false
      });
      delete newEntry.chapterCommentDeletedAt;
    }
    newEntry.updatedAt = now;
    newEntry.dirty = true;
    oldEntry.annotations = remaining;
    if (migratedComment) delete oldEntry.chapterComment;
    oldEntry.updatedAt = now;
    const oldHasContent = remaining.length > 0 || !!oldEntry.chapterComment;
    if (!oldHasContent) delete store.files[oldKey];
    else oldEntry.dirty = true;
    saveAnnotationStore();
    result.migrated = migrated.length;
    return result;
  }

  async function migrateAuthorStatesForNewVersion(bookTitle, oldUnit, oldSha, newUnit, newChapters, catalog) {
    if (!isAuthor()) return { migrated: 0, retained: 0, error: false };
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const file = await fetchAuthorStatesFile();
        const items = file.items || {};
        const newSha = String(newUnit.file.sha || '');
        const nextItems = Object.assign({}, items);
        let migrated = 0;
        let retained = 0;
        Object.keys(items).forEach((key) => {
          const item = items[key];
          if (!item || !item.settled) return;
          if (item.book !== bookTitle || item.chapterPath !== oldUnit.file.path) return;
          if (String(item.chapterSha || '').toLowerCase() !== String(oldSha || '').toLowerCase()) return;
          const candidates = catalog.get(normalizedSentenceText(item.text)) || [];
          if (candidates.length !== 1) { retained++; return; }
          const target = candidates[0];
          const nextKey = authorStateKey(bookTitle, oldUnit.file.path, newSha, target.subIndex, target.sentenceIndex);
          if (!nextItems[nextKey]) {
            nextItems[nextKey] = Object.assign({}, item, {
              chapterSha: newSha,
              subIndex: target.subIndex,
              sentenceIndex: target.sentenceIndex,
              text: target.text,
              chapterTitle: target.chapterTitle || item.chapterTitle || ''
            });
          }
          delete nextItems[key];
          migrated++;
        });
        if (!migrated) {
          authorStateCache.data = { items: items };
          authorStateCache.sha = file.sha || null;
          authorStateCache.at = Date.now();
          return { migrated: 0, retained, error: false };
        }
        const res = await feedbackApi('/contents/author-states.json', {
          method: 'PUT',
          body: {
            message: 'author-state: migrate to new chapter version',
            content: toBase64Utf8(JSON.stringify({ version: 1, items: nextItems }, null, 2)),
            branch: 'main',
            ...(file.sha ? { sha: file.sha } : {})
          }
        });
        if (res.status === 409) continue;
        if (!res.ok) throw new Error('author state migrate failed ' + res.status);
        const putData = await res.json();
        authorStateCache.data = { items: nextItems };
        authorStateCache.sha = putData && putData.content ? putData.content.sha : null;
        authorStateCache.at = Date.now();
        return { migrated, retained, error: false };
      } catch (err) {
        lastError = err;
      }
    }
    return { migrated: 0, retained: 0, error: true, message: lastError ? String(lastError.message || lastError) : '' };
  }

  async function checkForChapterUpdate(options = {}) {
    if (!state.auth || !state.book || !state.units.length) return false;
    if (!options.allowSheetOpen && els.annotationSheet && !els.annotationSheet.classList.contains('is-hidden')) return false;
    const throttleMs = options.throttleMs === undefined ? 15000 : options.throttleMs;
    if (!options.force && throttleMs > 0 && Date.now() - chapterUpdateState.lastAt < throttleMs) return false;
    if (chapterUpdateState.busy) return chapterUpdateState.busy;
    const unit = state.units[state.unitIndex];
    if (!unit || !unit.file) return false;
    const oldSha = String(unit.file.sha || '');
    const oldBook = state.book;
    const oldSubIndex = state.subIndex;
    const oldChapterTitle = state.unitChapters[oldSubIndex] ? state.unitChapters[oldSubIndex].title : '';
    const requestId = state.requestId;
    chapterUpdateState.lastAt = Date.now();
    chapterUpdateState.busy = (async () => {
      try {
        const base = `/repos/${encodeURIComponent(state.auth.owner)}/${encodeURIComponent(state.auth.repo)}`;
        const tree = await ghJson(`${base}/git/trees/${encodeURIComponent(state.auth.branch || 'main')}?recursive=1`);
        const entries = Array.isArray(tree.tree) ? tree.tree : [];
        const treeItem = entries.find((entry) => entry.type === 'blob' && entry.path === unit.file.path);
        if (!treeItem) return false;
        const newSha = String(treeItem.sha || '');
        if (!newSha || newSha === oldSha) return false;
        if (requestId !== state.requestId) return false;
        const newFile = Object.assign({}, unit.file, { sha: newSha, size: Number(treeItem.size) || unit.file.size || 0 });
        const newUnit = Object.assign({}, unit, { file: newFile, chapters: null, loading: null });
        const newChapters = await loadUnit(newUnit);
        if (!newChapters || !newChapters.length) return false;
        if (requestId !== state.requestId) return false;
        if (ttsState.playing) ttsStop();
        const migration = migrateUnsyncedAnnotationsToNewVersion(oldBook, unit, oldSha, newUnit, newChapters);
        let authorMigration = { migrated: 0, retained: 0, error: false };
        if (isAuthor()) {
          const catalog = buildSentenceCatalog(newChapters);
          authorMigration = await migrateAuthorStatesForNewVersion(oldBook.title, unit, oldSha, newUnit, newChapters, catalog);
        }
        await flushAnnotations();
        unit.file.sha = newSha;
        unit.file.size = newFile.size;
        const fileEntry = (oldBook.files || []).find((item) => item.path === unit.file.path);
        if (fileEntry) {
          fileEntry.sha = newSha;
          fileEntry.size = newFile.size;
        }
        unit.chapters = newChapters;
        unit.loading = null;
        state.unitChapters = newChapters;
        let nextSubIndex = oldSubIndex;
        if (oldChapterTitle) {
          const matchIndex = newChapters.findIndex((chapter) => String(chapter.title || '') === oldChapterTitle);
          if (matchIndex >= 0) nextSubIndex = matchIndex;
        }
        state.subIndex = Math.max(0, Math.min(newChapters.length - 1, nextSubIndex));
        renderCurrent(false);
        loadAnnotationsForUnit(oldBook, unit);
        if (isAuthor()) ensureAuthorStates(true).then(() => { if (state.book === oldBook) applyAuthorStateClasses(); });
        const notes = [];
        if (migration.migrated) notes.push('已迁移 ' + migration.migrated + ' 条未同步圈注到新版本');
        if (migration.retained) notes.push(migration.retained + ' 条圈注因原文变化保留在旧版本历史');
        if (migration.commentMigrated) notes.push('已迁移本章评语');
        if (migration.commentRetained) notes.push('本章评语因章节变化保留在旧版本历史');
        if (authorMigration.migrated) notes.push('已迁移 ' + authorMigration.migrated + ' 条改法已定');
        if (authorMigration.retained) notes.push(authorMigration.retained + ' 条改法已定保留在旧版本历史');
        if (authorMigration.error) notes.push('部分改法已定未能迁移，暂留在旧版本历史');
        toast('章节已更新' + (notes.length ? '：' + notes.join('；') : '，已加载新版本'));
        return true;
      } catch (_) {
        return false;
      } finally {
        chapterUpdateState.busy = null;
      }
    })();
    return chapterUpdateState.busy;
  }

  async function openSheetWithVersionCheck(span, sentenceIndex) {
    const updated = await checkForChapterUpdate({ force: true, throttleMs: 5000, allowSheetOpen: false });
    if (updated) return;
    if (!span || !span.isConnected) return;
    openAnnotationSheet(span, sentenceIndex);
  }

  /* ---------- 贡献与共读 ---------- */
  const contributionCache = { all: null, allAt: 0, mine: null, mineAt: 0 };

  function isAuthor() {
    return !!(state.auth && state.auth.role === 'author');
  }

  /* ---------- 作者状态：改法已定（仅作者读取/写入） ---------- */
  const authorStateCache = { data: null, sha: null, at: 0, loading: null };

  function authorStateKey(book, chapterPath, version, subIndex, sentenceIndex) {
    return [book, chapterPath, version || '', Number(subIndex) || 0, Number(sentenceIndex) || 0].join('|');
  }

  async function fetchAuthorStatesFile() {
    const res = await feedbackApi('/contents/author-states.json?ref=main');
    if (res.status === 404) return { items: {}, sha: null };
    if (!res.ok) throw new Error('author states read failed ' + res.status);
    const data = await res.json();
    let parsed = null;
    try { parsed = JSON.parse(base64ToUtf8(data.content)); } catch (_) { parsed = null; }
    const items = parsed && parsed.items && typeof parsed.items === 'object' ? parsed.items : {};
    return { items: items, sha: data.sha || null };
  }

  function currentAuthorStates() {
    if (!isAuthor() || !authorStateCache.data || !state.book) return [];
    const unit = state.units[state.unitIndex];
    if (!unit || !unit.file) return [];
    const version = String(unit.file.sha || '').toLowerCase();
    const book = state.book.title;
    const path = unit.file.path;
    const items = authorStateCache.data.items || {};
    return Object.keys(items).map((key) => items[key]).filter((item) =>
      item && item.settled && item.book === book && item.chapterPath === path &&
      String(item.chapterSha || '').toLowerCase() === version &&
      Number(item.subIndex) === state.subIndex);
  }

  function isAuthorSettledFor(book, chapterPath, version, subIndex, sentenceIndex) {
    if (!isAuthor() || !authorStateCache.data) return false;
    const key = authorStateKey(book, chapterPath, String(version || '').toLowerCase(), subIndex, sentenceIndex);
    const item = (authorStateCache.data.items || {})[key];
    return !!(item && item.settled);
  }

  function applyAuthorStateClasses() {
    if (!els.prose) return;
    els.prose.querySelectorAll('.author-settled-tag').forEach((node) => node.remove());
    els.prose.querySelectorAll('.tts-sentence').forEach((span) => span.classList.remove('author-settled'));
    if (!isAuthor()) return;
    currentAuthorStates().forEach((item) => {
      const span = els.prose.querySelector(`.tts-sentence[data-tts-index="${Number(item.sentenceIndex)}"]`);
      if (!span) return;
      span.classList.add('author-settled');
      const tag = document.createElement('button');
      tag.type = 'button';
      tag.className = 'author-settled-tag';
      tag.textContent = '改法已定';
      tag.title = '作者专属状态，点击修改' + (item.status && ADOPTION_STATUS[item.status] ? '（' + ADOPTION_STATUS[item.status] + '）' : '');
      tag.addEventListener('click', (event) => {
        event.stopPropagation();
        openSheetWithVersionCheck(span, Number(item.sentenceIndex));
      });
      let anchor = span;
      let next = anchor.nextElementSibling;
      while (next && next.classList.contains('annotation-tag')) { anchor = next; next = anchor.nextElementSibling; }
      anchor.insertAdjacentElement('afterend', tag);
    });
  }

  function ensureAuthorStates(force) {
    if (!isAuthor()) return Promise.resolve(null);
    if (!force && authorStateCache.data && Date.now() - authorStateCache.at < 30000) {
      return Promise.resolve(authorStateCache);
    }
    if (!force && authorStateCache.loading) return authorStateCache.loading;
    const task = fetchAuthorStatesFile().then((file) => {
      authorStateCache.data = { items: file.items || {} };
      authorStateCache.sha = file.sha || null;
      authorStateCache.at = Date.now();
      applyAuthorStateClasses();
      return authorStateCache;
    }).catch(() => null).finally(() => {
      if (authorStateCache.loading === task) authorStateCache.loading = null;
    });
    authorStateCache.loading = task;
    return task;
  }

  async function toggleAuthorSettled(span, sentenceIndex, options = {}) {
    if (!isAuthor() || !state.book || !state.units.length) return false;
    const updated = await checkForChapterUpdate({ force: true, throttleMs: 0, allowSheetOpen: true });
    if (updated) { closeAnnotationSheet(); return false; }
    const book = state.book;
    const unit = state.units[state.unitIndex];
    const chapter = state.unitChapters[state.subIndex];
    if (!unit || !unit.file) return false;
    const version = String(unit.file.sha || '').toLowerCase();
    const index = Number(sentenceIndex);
    const key = authorStateKey(book.title, unit.file.path, version, state.subIndex, index);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const file = await fetchAuthorStatesFile();
        const items = file.items || {};
        const on = !!(items[key] && items[key].settled);
        if (options.forceOff && !on) return true;
        if (options.forceOn && on) return true;
        const willSettle = options.forceOff ? false : (options.forceOn ? true : !on);
        if (willSettle) items[key] = {
          settled: true,
          status: 'pending',
          updatedAt: new Date().toISOString(),
          book: book.title,
          chapterPath: unit.file.path,
          chapterSha: version,
          subIndex: state.subIndex,
          sentenceIndex: index,
          text: span ? (span.textContent || '') : '',
          chapterTitle: chapter ? chapter.title : ''
        };
        else delete items[key];
        const res = await feedbackApi('/contents/author-states.json', {
          method: 'PUT',
          body: {
            message: 'author-state: ' + (willSettle ? 'settled' : 'clear') + ' ' + book.title + ' / ' + (unit.file.name || '') + ' / ' + index,
            content: toBase64Utf8(JSON.stringify({ version: 1, items: items }, null, 2)),
            branch: 'main',
            ...(file.sha ? { sha: file.sha } : {})
          }
        });
        if (res.status === 409) continue;
        if (!res.ok) throw new Error('author state write failed ' + res.status);
        const putData = await res.json();
        authorStateCache.data = { items: items };
        authorStateCache.sha = putData && putData.content ? putData.content.sha : null;
        authorStateCache.at = Date.now();
        applyAuthorStateClasses();
        if (!options.skipOpen) openAnnotationSheet(span, index);
        if (!options.silent) toast(willSettle ? '已标记改法已定' : '已取消改法已定');
        return true;
      } catch (_) {
        // 冲突或网络失败时再试
      }
    }
    if (!options.silent) toast('改法已定没有保存，请稍后重试');
    return false;
  }

  function feedbackJsonFile(path) {
    return feedbackApi('/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=main')
      .then((res) => {
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (!data || !data.content) return null;
        try { return JSON.parse(base64ToUtf8(data.content)); } catch (_) { return null; }
      })
      .catch(() => null);
  }

  function contributionPathInfo(path) {
    const parts = String(path || '').split('/');
    const readerId = parts[1] || '';
    let version = '';
    if (parts.length >= 5) version = parts[4].replace(/\.json$/i, '');
    if (!/^[0-9a-f]{40}$/i.test(version)) version = '';
    return { readerId, version: version.toLowerCase() };
  }

  async function loadContributionData(scope, force) {
    const isMine = scope === 'mine';
    if (!force && isMine && contributionCache.mine && Date.now() - contributionCache.mineAt < 30000) return contributionCache.mine;
    if (!force && !isMine && contributionCache.all && Date.now() - contributionCache.allAt < 30000) return contributionCache.all;
    const files = [];
    try {
      const treeRes = await feedbackApi('/git/trees/main?recursive=1');
      if (!treeRes.ok) throw new Error('tree failed');
      const tree = await treeRes.json();
      let blobs = (tree.tree || []).filter((item) =>
        item.type === 'blob' && /^annotations\/[^/]+\/.+\.json$/.test(item.path));
      if (isMine) {
        const prefix = 'annotations/' + state.auth.readerId + '/';
        blobs = blobs.filter((item) => item.path.indexOf(prefix) === 0);
      }
      let next = 0;
      const worker = async () => {
        while (next < blobs.length) {
          const blob = blobs[next++];
          try {
            const res = await feedbackApi('/contents/' + blob.path.split('/').map(encodeURIComponent).join('/') + '?ref=main');
            if (!res.ok) continue;
            const data = await res.json();
            let parsed = null;
            try { parsed = JSON.parse(base64ToUtf8(data.content)); } catch (_) { parsed = null; }
            if (!parsed) continue;
            const info = contributionPathInfo(blob.path);
            const version = info.version || String(parsed.chapterSha || '').toLowerCase();
            files.push({
              path: blob.path,
              readerId: info.readerId || parsed.readerId || '',
              book: parsed.book || '',
              chapterFile: parsed.chapterFile || '',
              chapterTitle: parsed.chapterTitle || '',
              chapterPath: parsed.chapterPath || '',
              chapterSha: version,
              version: /^[0-9a-f]{40}$/.test(version) ? version : '',
              annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
              chapterComment: parsed.chapterComment || null,
              updatedAt: parsed.updatedAt || ''
            });
          } catch (_) {}
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    } catch (_) {}
    const [versions, readers, adoptions] = await Promise.all([
      feedbackJsonFile('versions.json'),
      feedbackJsonFile('readers.json'),
      feedbackJsonFile('adoptions.json')
    ]);
    const data = {
      files,
      versions: versions || { version: 1, files: {} },
      readers: readers || { version: 1, readers: {} },
      adoptions: adoptions || { version: 1, records: [] },
      at: Date.now()
    };
    if (isMine) { contributionCache.mine = data; contributionCache.mineAt = data.at; }
    else { contributionCache.all = data; contributionCache.allAt = data.at; }
    return data;
  }

  function contributionKeyOf(readerId, book, chapterPath, chapterSha, subIndex, sentenceIndex, scope) {
    return [readerId, book, chapterPath, chapterSha || '', Number(subIndex) || 0, Number(sentenceIndex) || 0, scope || 'sentence'].join('|');
  }

  function adoptionKeyOf(rec) {
    return contributionKeyOf(rec.readerId, rec.book, rec.chapterPath, rec.chapterSha, rec.subIndex, rec.sentenceIndex, rec.scope);
  }

  function buildContributions(data) {
    const versions = (data.versions && data.versions.files) || {};
    const adoptionMap = {};
    ((data.adoptions && data.adoptions.records) || []).forEach((rec) => {
      if (rec) adoptionMap[adoptionKeyOf(rec)] = rec;
    });
    const list = [];
    (data.files || []).forEach((file) => {
      const version = String(file.version || '').toLowerCase();
      const manifest = versions[file.chapterPath] || null;
      const currentVersion = manifest && manifest.sha ? String(manifest.sha).toLowerCase() : '';
      const chapterUpdated = !!(currentVersion && version && currentVersion !== version);
      const isCurrent = !currentVersion || !version || currentVersion === version;
      const base = {
        readerId: file.readerId,
        book: file.book,
        chapterPath: file.chapterPath,
        chapterFile: file.chapterFile,
        chapterTitle: file.chapterTitle,
        version: version,
        isCurrent: isCurrent,
        chapterUpdated: chapterUpdated
      };
      (file.annotations || []).forEach((item) => {
        const labels = annotationLabelsOf(item);
        const comment = annotationCommentOf(item);
        if (!labels.length && !comment) return;
        const subIndex = Number(item.subIndex) || 0;
        const sentenceIndex = Number(item.sentenceIndex) || 0;
        const key = contributionKeyOf(file.readerId, file.book, file.chapterPath, version, subIndex, sentenceIndex, 'sentence');
        const adoption = adoptionMap[key] || null;
        list.push(Object.assign({}, base, {
          key, scope: 'sentence', subIndex, sentenceIndex,
          text: item.text || '',
          labels: labels,
          comment: comment,
          updatedAt: item.updatedAt || item.markedAt || file.updatedAt || '',
          adoption: adoption,
          status: adoption && ADOPTION_STATUS[adoption.status] ? adoption.status : 'pending'
        }));
      });
      const chapterComment = chapterCommentOf({ chapterComment: file.chapterComment });
      if (chapterComment) {
        const key = contributionKeyOf(file.readerId, file.book, file.chapterPath, version, 0, -1, 'chapter');
        const adoption = adoptionMap[key] || null;
        list.push(Object.assign({}, base, {
          key, scope: 'chapter', subIndex: 0, sentenceIndex: -1,
          text: chapterComment.text,
          labels: [],
          comment: chapterComment.text,
          updatedAt: chapterComment.updatedAt || file.updatedAt || '',
          adoption: adoption,
          status: adoption && ADOPTION_STATUS[adoption.status] ? adoption.status : 'pending'
        }));
      }
    });
    return list;
  }

  function summarizeContributions(list) {
    const summary = {
      total: list.length, sentence: 0, chapter: 0,
      status: { adopted: 0, partial: 0, rejected: 0, pending: 0 },
      coveredChapters: 0, updatedChapters: 0,
      labels: {}, books: {}
    };
    const chapters = new Set();
    const updated = new Set();
    list.forEach((item) => {
      if (item.scope === 'chapter') summary.chapter++;
      else {
        summary.sentence++;
        (item.labels || []).forEach((id) => { summary.labels[id] = (summary.labels[id] || 0) + 1; });
      }
      const status = ADOPTION_STATUS[item.status] ? item.status : 'pending';
      summary.status[status]++;
      const chapterKey = item.book + '\u0001' + item.chapterPath;
      chapters.add(chapterKey);
      if (item.chapterUpdated) updated.add(chapterKey);
      if (!summary.books[item.book]) {
        summary.books[item.book] = {
          book: item.book, total: 0, status: { adopted: 0, partial: 0, rejected: 0, pending: 0 },
          chapters: new Set(), updated: new Set(), latest: ''
        };
      }
      const book = summary.books[item.book];
      book.total++;
      book.status[status]++;
      book.chapters.add(item.chapterPath);
      if (item.chapterUpdated) book.updated.add(item.chapterPath);
      if (String(item.updatedAt || '') > book.latest) book.latest = String(item.updatedAt || '');
    });
    summary.coveredChapters = chapters.size;
    summary.updatedChapters = updated.size;
    return summary;
  }

  function buildAuthorSettledSummaryItems(data, focus) {
    if (!isAuthor() || !authorStateCache.data) return [];
    const versions = (data.versions && data.versions.files) || {};
    const result = [];
    Object.keys(authorStateCache.data.items || {}).forEach((key) => {
      const item = authorStateCache.data.items[key];
      if (!item || !item.settled) return;
      if (focus) {
        if (item.book !== focus.book.title || item.chapterPath !== focus.unit.file.path) return;
        if (String(item.chapterSha || '').toLowerCase() !== String(focus.unit.file.sha || '').toLowerCase()) return;
      }
      const version = String(item.chapterSha || '').toLowerCase();
      const manifest = versions[item.chapterPath] || null;
      const currentVersion = manifest && manifest.sha ? String(manifest.sha).toLowerCase() : '';
      result.push({
        scope: 'sentence', book: item.book, chapterPath: item.chapterPath,
        chapterTitle: item.chapterTitle || '', version,
        readerId: state.auth && state.auth.readerId ? state.auth.readerId : '',
        subIndex: Number(item.subIndex) || 0, sentenceIndex: Number(item.sentenceIndex) || 0,
        text: item.text || '', labels: [], comment: '',
        isCurrent: !currentVersion || !version || currentVersion === version,
        chapterUpdated: !!(currentVersion && version && currentVersion !== version),
        updatedAt: item.statusUpdatedAt || item.updatedAt || '',
        status: item.status && ADOPTION_STATUS[item.status] ? item.status : 'pending',
        authorState: true,
        settled: true
      });
    });
    return result;
  }

  function readerDisplayName(data, readerId) {
    const record = data.readers && data.readers.readers ? data.readers.readers[readerId] : null;
    return (record && record.remark) ? record.remark : (readerId ? '读者 ' + String(readerId).slice(0, 6) : '读者');
  }

  function updateContributionButton() {
    if (!els.contributionBtn) return;
    const author = isAuthor();
    els.contributionBtn.textContent = author ? '共读' : '我的贡献';
    els.contributionBtn.title = author ? '查看共读贡献' : '查看我的贡献';
    if (!author) { els.contributionBtn.classList.remove('has-new'); return; }
    const data = contributionCache.all;
    if (!data) return;
    const list = buildContributions(data);
    let latest = 0;
    list.forEach((item) => {
      const t = Date.parse(item.updatedAt || '') || 0;
      const a = item.adoption ? (Date.parse(item.adoption.updatedAt || '') || 0) : 0;
      if (t > latest) latest = t;
      if (a > latest) latest = a;
    });
    let seen = 0;
    try { seen = Number(localStorage.getItem(LS_AUTHOR_SEEN) || 0) || 0; } catch (_) {}
    els.contributionBtn.classList.toggle('has-new', latest > seen);
  }

  function ensureAuthorData(force) {
    if (!isAuthor() || !getFeedbackToken()) return Promise.resolve(null);
    return loadContributionData('all', force).then((data) => { updateContributionButton(); return data; }).catch(() => null);
  }

  function chapterJoinKey(book, unit) {
    return 'yncloud.author.seen.chapter.' + [state.auth.readerId, book.title, unit.file.path, unit.file.sha || ''].join('|');
  }

  function renderChapterJoin(book, unit, chapter) {
    if (!els.chapterJoinBtn) return;
    if (!isAuthor()) { els.chapterJoinBtn.classList.add('is-hidden'); return; }
    const data = contributionCache.all;
    if (!data) return;
    const version = (unit.file.sha || '').toLowerCase();
    const list = buildContributions(data).filter((item) =>
      item.book === book.title && item.chapterPath === unit.file.path &&
      (!version || !item.version || item.version === version));
    if (!list.length) { els.chapterJoinBtn.classList.add('is-hidden'); return; }
    const readers = Array.from(new Set(list.map((item) => item.readerId)));
    els.chapterJoinBtn.textContent = '共读：' + readers.length + ' 位读者 · ' + list.length + ' 条';
    els.chapterJoinBtn.classList.remove('is-hidden');
    let latest = 0;
    list.forEach((item) => { const t = Date.parse(item.updatedAt || '') || 0; if (t > latest) latest = t; });
    let seen = 0;
    try { seen = Number(localStorage.getItem(chapterJoinKey(book, unit)) || 0) || 0; } catch (_) {}
    els.chapterJoinBtn.classList.toggle('has-new', latest > seen);
  }

  function refreshContributionEntry() {
    refreshAuthorCopyUI();
    updateContributionButton();
    if (!isAuthor() || !els.chapterJoinBtn) {
      if (els.chapterJoinBtn) els.chapterJoinBtn.classList.add('is-hidden');
      return;
    }
    const book = state.book;
    const unit = state.units[state.unitIndex];
    const chapter = state.unitChapters[state.subIndex];
    if (!book || !unit || !chapter) return;
    const cached = contributionCache.all;
    if (cached && Date.now() - contributionCache.allAt < 30000) {
      renderChapterJoin(book, unit, chapter);
    } else {
      ensureAuthorData(false).then(() => {
        if (state.book === book) renderChapterJoin(book, unit, chapter);
      });
    }
  }

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function statusBadge(status) {
    const key = ADOPTION_STATUS[status] ? status : 'pending';
    return makeEl('span', 'contrib-status status-' + key, ADOPTION_STATUS[key]);
  }

  function labelBadges(labels) {
    const wrap = makeEl('span', 'contrib-labels');
    (labels || []).forEach((id) => {
      const label = ANNOTATION_LABEL_MAP[id];
      if (label) wrap.appendChild(makeEl('span', 'contrib-label label-' + id, label.name));
    });
    return wrap;
  }

  function appendContributionSummary(body, summary) {
    const grid = makeEl('div', 'contrib-summary');
    const addStat = (name, value) => {
      const cell = makeEl('div', 'contrib-stat');
      cell.append(makeEl('strong', '', String(value)), makeEl('span', '', name));
      grid.appendChild(cell);
    };
    addStat('总意见', summary.total);
    addStat('句级', summary.sentence);
    addStat('章级', summary.chapter);
    addStat('覆盖章节', summary.coveredChapters);
    addStat('所在章节已更新', summary.updatedChapters);
    body.appendChild(grid);
    const statusRow = makeEl('div', 'contrib-status-row');
    ADOPTION_STATUS_ORDER.forEach((key) => {
      const pill = makeEl('span', 'contrib-status status-' + key, ADOPTION_STATUS[key] + ' ' + summary.status[key]);
      statusRow.appendChild(pill);
    });
    body.appendChild(statusRow);
  }

  function appendMilestones(body, summary) {
    const milestones = [
      { text: '留下第一条意见', done: summary.total >= 1 },
      { text: '覆盖 3 章', done: summary.coveredChapters >= 3 },
      { text: '覆盖 5 章', done: summary.coveredChapters >= 5 },
      { text: '首次被采纳', done: summary.status.adopted + summary.status.partial >= 1 },
      { text: '圈注的章节已更新', done: summary.updatedChapters >= 1 }
    ];
    const wrap = makeEl('div', 'contrib-milestones');
    milestones.forEach((m) => {
      wrap.appendChild(makeEl('span', 'contrib-milestone' + (m.done ? ' done' : ''), (m.done ? '✓ ' : '○ ') + m.text));
    });
    body.appendChild(wrap);
  }

  function appendContributionList(body, list, data, options) {
    options = options || {};
    const sorted = list.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    const limit = options.limit || 40;
    sorted.slice(0, limit).forEach((item) => {
      const card = makeEl('div', 'contrib-item');
      const head = makeEl('div', 'contrib-item-head');
      head.appendChild(makeEl('span', 'contrib-item-who', readerDisplayName(data, item.readerId)));
      head.appendChild(statusBadge(item.status));
      if (item.settled) head.appendChild(makeEl('span', 'settled-chip', '改法已定'));
      if (item.scope === 'chapter') head.appendChild(makeEl('span', 'contrib-scope', '本章评语'));
      card.appendChild(head);
      if (item.labels && item.labels.length) card.appendChild(labelBadges(item.labels));
      card.appendChild(makeEl('div', 'contrib-item-text', item.text));
      if (item.comment && item.scope !== 'chapter') card.appendChild(makeEl('div', 'contrib-item-comment', '评语：' + item.comment));
      const meta = [
        item.scope === 'chapter' ? '章级评语' : '句级意见',
        item.chapterTitle || item.chapterFile || '',
        item.chapterUpdated ? '所在章节已更新' : (item.isCurrent ? '当前版本' : '历史版本'),
        item.updatedAt ? formatContributionTime(item.updatedAt) : ''
      ].filter(Boolean);
      card.appendChild(makeEl('div', 'contrib-item-meta', meta.join(' · ')));
      body.appendChild(card);
    });
    if (sorted.length > limit) body.appendChild(makeEl('div', 'contrib-more', '还有 ' + (sorted.length - limit) + ' 条，未在此展开。'));
  }

  function formatContributionTime(value) {
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function appendBookGroups(body, list, data) {
    const groups = {};
    list.forEach((item) => {
      if (!groups[item.book]) groups[item.book] = [];
      groups[item.book].push(item);
    });
    Object.keys(groups).sort((a, b) => a.localeCompare(b, 'zh-CN')).forEach((book) => {
      const items = groups[book];
      const summary = summarizeContributions(items);
      const block = makeEl('div', 'contrib-book');
      block.appendChild(makeEl('h4', '', '《' + book + '》'));
      block.appendChild(makeEl('div', 'contrib-book-meta',
        summary.total + ' 条意见 · 已采纳 ' + summary.status.adopted + ' · 部分采纳 ' + summary.status.partial +
        ' · 未采纳 ' + summary.status.rejected + ' · 待处理 ' + summary.status.pending +
        ' · 覆盖 ' + summary.coveredChapters + ' 章 · 已更新 ' + summary.updatedChapters + ' 章'));
      const chapterSet = Array.from(new Set(items.map((item) => item.chapterTitle || item.chapterFile || '未命名章节')));
      if (chapterSet.length) block.appendChild(makeEl('div', 'contrib-book-meta', '章节：' + chapterSet.slice(0, 8).join('、') + (chapterSet.length > 8 ? ' 等' : '')));
      body.appendChild(block);
    });
  }

  function renderContributionDialog(body, list, data, author, focus) {
    body.replaceChildren();
    const settledSummaryItems = author ? buildAuthorSettledSummaryItems(data, focus) : [];
    const combinedList = author ? list.concat(settledSummaryItems) : list;
    const summary = summarizeContributions(combinedList);
    const scopeNote = focus
      ? (author ? '本章当前版本的读者意见与改法已定' : '本章当前版本的读者意见')
      : (author ? '全部读者、全部书、全部版本的贡献与改法已定' : '只显示你自己的贡献');
    body.appendChild(makeEl('p', 'contrib-note', scopeNote));
    appendContributionSummary(body, summary);
    if (!author) appendMilestones(body, summary);
    if (!author) appendBookGroups(body, list, data);
    if (focus) {
      body.appendChild(makeEl('div', 'contrib-section-title', '本章意见（' + combinedList.length + ' 条）'));
      appendContributionList(body, combinedList, data, { limit: 80 });
      return;
    }
    if (!combinedList.length) {
      body.appendChild(makeEl('p', 'contrib-note', author ? '还没有读者贡献。' : '你还没有留下意见。'));
      return;
    }
    if (author) {
      if (list.length) {
        body.appendChild(makeEl('div', 'contrib-section-title', '读者贡献概览'));
        const byReader = {};
        list.forEach((item) => {
          if (!byReader[item.readerId]) byReader[item.readerId] = [];
          byReader[item.readerId].push(item);
        });
        const readerIds = Object.keys(byReader).sort((a, b) =>
          String(readerDisplayName(data, a)).localeCompare(String(readerDisplayName(data, b)), 'zh-CN'));
        readerIds.forEach((readerId) => {
          const items = byReader[readerId];
          const s = summarizeContributions(items);
          const card = makeEl('div', 'contrib-reader');
          card.appendChild(makeEl('div', 'contrib-reader-name', readerDisplayName(data, readerId)));
          card.appendChild(makeEl('div', 'contrib-reader-stat',
            s.total + ' 条意见（句级 ' + s.sentence + ' · 章级 ' + s.chapter + '）· 已采纳 ' + s.status.adopted +
            ' · 部分采纳 ' + s.status.partial + ' · 未采纳 ' + s.status.rejected + ' · 待处理 ' + s.status.pending +
            ' · 覆盖 ' + s.coveredChapters + ' 章 · 已更新 ' + s.updatedChapters + ' 章'));
          const bookNames = Array.from(new Set(items.map((item) => item.book)));
          card.appendChild(makeEl('div', 'contrib-reader-books', '参与：《' + bookNames.join('》《') + '》'));
          body.appendChild(card);
        });
      }
      body.appendChild(makeEl('div', 'contrib-section-title', '最近贡献'));
      appendContributionList(body, combinedList, data, { limit: 30 });
    } else {
      appendContributionList(body, list, data, { limit: 60 });
    }
  }

  function openContributionDialog(focus) {
    const author = isAuthor();
    if (author) {
      try { localStorage.setItem(LS_AUTHOR_SEEN, String(Date.now())); } catch (_) {}
      updateContributionButton();
    }
    openDialog(author ? (focus ? '本章共读' : '共读') : '我的贡献', (body) => {
      body.appendChild(makeEl('p', 'contrib-note', '正在读取贡献…'));
      Promise.all([
        loadContributionData(author ? 'all' : 'mine', true),
        author ? ensureAuthorStates(true) : Promise.resolve(null)
      ]).then(([data]) => {
        if (!data) { body.replaceChildren(makeEl('p', 'contrib-note', '暂时读不到贡献数据。')); return; }
        let list = buildContributions(data);
        if (author && focus) {
          const version = (focus.unit.file.sha || '').toLowerCase();
          list = list.filter((item) =>
            item.book === focus.book.title && item.chapterPath === focus.unit.file.path &&
            (!version || !item.version || item.version === version));
        }
        if (author) {
          list = list.map((item) => Object.assign({}, item, {
            settled: item.scope === 'sentence' && isAuthorSettledFor(item.book, item.chapterPath, item.version, item.subIndex, item.sentenceIndex)
          }));
        }
        renderContributionDialog(body, list, data, author, author ? focus : null);
      });
    });
  }

  function openChapterContribution() {
    if (!isAuthor()) return;
    const book = state.book;
    const unit = state.units[state.unitIndex];
    if (!book || !unit) return;
    try { localStorage.setItem(chapterJoinKey(book, unit), String(Date.now())); } catch (_) {}
    if (els.chapterJoinBtn) els.chapterJoinBtn.classList.remove('has-new');
    openContributionDialog({ book, unit });
  }

  /* ---------- 语音朗读（Edge TTS 高音质优先，系统语音兜底） ---------- */
  const ttsState = {
    systemSupported: typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined',
    playing: false,
    currentIndex: 0,
    unitIndex: 0,
    plan: [],
    utterance: null,
    voices: [],
    mode: 'system',
    sessionId: 0,
    edgeAbort: null,
    edgeCache: new Map(),
    audio: null,
    objectUrl: '',
    audioUnlocked: false,
    playbackSeq: 0,
    playbackResolve: null
  };

  function ttsWorkerUrl() {
    return String((TTS_CONFIG && TTS_CONFIG.workerUrl) || '').trim().replace(/\/+$/, '');
  }

  function ttsEdgeEnabled() {
    return !!ttsWorkerUrl();
  }

  function ttsCanPlay() {
    return ttsState.systemSupported || ttsEdgeEnabled();
  }

  function ttsAbortError() {
    const err = new Error('语音朗读已取消');
    err.name = 'AbortError';
    return err;
  }

  function ttsSessionValid(sessionId) {
    return ttsState.playing && ttsState.sessionId === sessionId;
  }

  function getChineseVoices() {
    if (!ttsState.systemSupported) return [];
    let voices = [];
    try {
      voices = window.speechSynthesis.getVoices() || [];
    } catch (_) {
      return [];
    }
    const langRank = (lang) => {
      const value = String(lang || '').toLowerCase();
      if (value === 'zh-cn' || value.startsWith('zh-cn-')) return 0;
      if (value === 'zh-tw' || value.startsWith('zh-tw-')) return 1;
      return 2;
    };
    return voices
      .filter((voice) => /^zh(?:[-_]|$)/i.test(voice.lang || ''))
      .sort((a, b) => {
        const rank = langRank(a.lang) - langRank(b.lang);
        if (rank) return rank;
        if (Boolean(a.default) !== Boolean(b.default)) return a.default ? -1 : 1;
        return String(a.lang || '').localeCompare(String(b.lang || ''));
      });
  }

  function voiceKey(voice) {
    return [voice.name || '', voice.lang || '', voice.voiceURI || ''].join('|');
  }

  function populateVoiceSelect(select) {
    if (!select) return;
    const voices = getChineseVoices();
    select.replaceChildren();
    if (!voices.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = ttsState.systemSupported ? '正在检测中文语音…' : '当前浏览器不支持语音朗读';
      select.appendChild(option);
      select.disabled = true;
      return;
    }
    select.disabled = false;
    let chosenVoice = voices.find((voice) => voiceKey(voice) === state.settings.voiceKey);
    if (!chosenVoice && state.settings.voiceURI) {
      chosenVoice = voices.find((voice) => voice.voiceURI === state.settings.voiceURI);
    }
    if (!chosenVoice) chosenVoice = voices.find((voice) => voice.default) || voices[0];
    state.settings.voiceKey = voiceKey(chosenVoice);
    state.settings.voiceURI = chosenVoice.voiceURI || '';
    for (const voice of voices) {
      const option = document.createElement('option');
      option.value = voiceKey(voice);
      option.textContent = `${voice.name}（${voice.lang}）${voice.default ? ' · 默认' : ''}`;
      select.appendChild(option);
    }
    select.value = state.settings.voiceKey;
  }

  function refreshTtsVoiceSelect() {
    const select = document.getElementById('ttsVoiceSelect');
    if (select) populateVoiceSelect(select);
  }

  function splitSentences(text) {
    const sentences = [];
    const enders = new Set(['。', '！', '？', '!', '?', '…']);
    const closers = new Set(['”', '’', '"', '」', '』', '）', ')', '】', '》']);
    let buffer = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      buffer += ch;
      if (enders.has(ch)) {
        while (i + 1 < text.length && (enders.has(text[i + 1]) || closers.has(text[i + 1]))) {
          buffer += text[++i];
        }
        const sentence = buffer.trim();
        if (sentence) sentences.push(sentence);
        buffer = '';
      } else if (ch === '\n') {
        const sentence = buffer.trim();
        if (sentence) sentences.push(sentence);
        buffer = '';
      }
    }
    const tail = buffer.trim();
    if (tail) sentences.push(tail);
    return sentences;
  }

  function clearTtsHighlight() {
    if (!els.prose) return;
    els.prose.querySelectorAll('.tts-sentence.active').forEach((node) => node.classList.remove('active'));
  }

  function highlightSentence(index) {
    clearTtsHighlight();
    const target = els.prose.querySelector(`.tts-sentence[data-tts-index="${index}"]`);
    if (!target) return;
    target.classList.add('active');
    if (target.scrollIntoView) {
      try {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch (_) {
        target.scrollIntoView();
      }
    }
  }

  function ttsPositionKey() {
    if (!state.book) return '';
    const unit = state.units[state.unitIndex];
    return [state.book.title, unit ? unit.file.path : '', state.subIndex].join('|');
  }

  function loadTtsPosition() {
    const key = ttsPositionKey();
    if (!key) return 0;
    const map = readJson(LS_TTS_POS, {});
    const value = map && Number.isFinite(Number(map[key])) ? Number(map[key]) : 0;
    return Math.max(0, value);
  }

  function saveTtsPosition(index = ttsState.currentIndex) {
    const key = ttsPositionKey();
    if (!key) return;
    const max = Math.max(0, (state.ttsSentences || []).length - 1);
    const value = Math.max(0, Math.min(max, Number(index) || 0));
    const map = readJson(LS_TTS_POS, {});
    const next = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    next[key] = value;
    writeJson(LS_TTS_POS, next);
  }

  function setTtsFallbackHint(visible) {
    if (!els.ttsFallbackHint) return;
    els.ttsFallbackHint.classList.toggle('is-hidden', !visible);
  }

  function updateTtsUI() {
    if (!els.ttsToggleBtn) return;
    els.ttsToggleBtn.textContent = ttsState.playing ? '■ 停止' : '▶ 听书';
    els.ttsToggleBtn.classList.toggle('is-stop', ttsState.playing);
  }

  function ttsSplitChunks(text, maxChars) {
    const value = String(text || '').trim();
    if (!value) return [];
    if (value.length <= maxChars) return [value];
    const delimiters = ['。', '！', '？', '；', '，', '、', '. ', '! ', '? ', '; ', ', ', ' '];
    const chunks = [];
    let rest = value;
    while (rest.length > maxChars) {
      let cut = -1;
      for (const delimiter of delimiters) {
        const index = rest.lastIndexOf(delimiter, maxChars - 1);
        if (index > 0) {
          cut = index + delimiter.length;
          break;
        }
      }
      if (cut <= 0) cut = maxChars;
      // 避免把一个代理对从中间切开
      if (cut < rest.length && /[\uD800-\uDBFF]/.test(rest[cut - 1]) && /[\uDC00-\uDFFF]/.test(rest[cut])) cut--;
      const part = rest.slice(0, cut).trim();
      if (part) chunks.push(part);
      rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
    return chunks;
  }

  function ttsBuildPlan(sentences) {
    const plan = [];
    (sentences || []).forEach((sentence, sentenceIndex) => {
      for (const text of ttsSplitChunks(sentence, TTS_CONFIG.maxChars)) {
        plan.push({ sentenceIndex, text });
      }
    });
    return plan;
  }

  function ttsAudioEl() {
    if (!ttsState.audio) {
      const audio = new Audio();
      audio.preload = 'auto';
      ttsState.audio = audio;
    }
    return ttsState.audio;
  }

  function ttsRevokeObjectUrl() {
    if (!ttsState.objectUrl) return;
    try { URL.revokeObjectURL(ttsState.objectUrl); } catch (_) {}
    ttsState.objectUrl = '';
  }

  function ttsStopAudio() {
    ttsState.playbackSeq++;
    const audio = ttsState.audio;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try { audio.pause(); } catch (_) {}
      audio.muted = false;
      try { audio.removeAttribute('src'); audio.load(); } catch (_) {}
    }
    ttsRevokeObjectUrl();
    const resolve = ttsState.playbackResolve;
    ttsState.playbackResolve = null;
    if (resolve) { try { resolve(false); } catch (_) {} }
  }

  function ttsUnlockAudio() {
    if (ttsState.audioUnlocked) return;
    try {
      const audio = ttsAudioEl();
      const seq = ttsState.playbackSeq;
      audio.muted = true;
      audio.src = TTS_SILENT_WAV;
      const played = audio.play();
      ttsState.audioUnlocked = true;
      const cleanup = () => {
        if (ttsState.playbackSeq !== seq) return;
        try { audio.pause(); } catch (_) {}
        audio.muted = false;
        try { audio.removeAttribute('src'); audio.load(); } catch (_) {}
      };
      if (played && typeof played.then === 'function') {
        played.then(cleanup).catch(() => {
          audio.muted = false;
          if (ttsState.playbackSeq === seq) {
            try { audio.removeAttribute('src'); } catch (_) {}
          }
        });
      } else {
        cleanup();
      }
    } catch (_) {}
  }

  function ttsUnlockSystemSpeech() {
    if (!ttsState.systemSupported) return;
    try {
      // 在用户手势里用一段静音激活系统语音引擎，便于之后异步降级时继续朗读
      const utterance = new SpeechSynthesisUtterance(' ');
      utterance.volume = 0;
      utterance.rate = 2;
      window.speechSynthesis.speak(utterance);
    } catch (_) {}
  }

  function ttsSleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) { reject(ttsAbortError()); return; }
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(ttsAbortError());
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function ttsFetchEdge(text, voice, speed, sessionSignal) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { controller.abort(); } catch (_) {}
    }, TTS_CONFIG.timeoutMs);
    const onAbort = () => { try { controller.abort(); } catch (_) {} };
    if (sessionSignal) {
      if (sessionSignal.aborted) {
        clearTimeout(timer);
        throw ttsAbortError();
      }
      sessionSignal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const res = await fetch(ttsWorkerUrl() + '/v1/audio/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: text, voice, speed }),
        signal: controller.signal
      });
      if (!res.ok) {
        let detail = '';
        try { detail = String(await res.text() || '').slice(0, 160); } catch (_) {}
        throw new Error('Worker 返回 HTTP ' + res.status + (detail ? '：' + detail : ''));
      }
      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('audio/')) throw new Error('Worker 返回的不是音频');
      const blob = await res.blob();
      if (!blob || !blob.size) throw new Error('Worker 返回了空音频');
      return blob;
    } catch (err) {
      if (sessionSignal && sessionSignal.aborted) throw ttsAbortError();
      if (timedOut) throw new Error('请求超时');
      throw err;
    } finally {
      clearTimeout(timer);
      if (sessionSignal) sessionSignal.removeEventListener('abort', onAbort);
    }
  }

  function ttsRequestEdgeUnit(unitIndex, sessionId) {
    if (ttsState.edgeCache.has(unitIndex)) return ttsState.edgeCache.get(unitIndex);
    const unit = ttsState.plan[unitIndex];
    const signal = ttsState.edgeAbort ? ttsState.edgeAbort.signal : null;
    const speed = Number(state.settings.ttsRate) || 1;
    const promise = (async () => {
      let lastError = null;
      for (const voice of (TTS_CONFIG.voices || [])) {
        for (let attempt = 0; attempt <= TTS_CONFIG.retryCount; attempt++) {
          if (!ttsSessionValid(sessionId) || ttsState.mode !== 'edge') throw ttsAbortError();
          try {
            return await ttsFetchEdge(unit.text, voice, speed, signal);
          } catch (err) {
            if (err && err.name === 'AbortError') throw err;
            lastError = err;
            if (attempt < TTS_CONFIG.retryCount) {
              await ttsSleep(TTS_CONFIG.retryDelayMs + Math.random() * TTS_CONFIG.retryJitterMs, signal);
            }
          }
        }
      }
      const err = new Error('Edge TTS 所有音色均失败' + (lastError && lastError.message ? '：' + lastError.message : ''));
      err.name = 'EdgeAllFailedError';
      throw err;
    })();
    ttsState.edgeCache.set(unitIndex, promise);
    return promise;
  }

  function ttsMarkUnit(unit) {
    if (!unit) return;
    const sentenceIndex = unit.sentenceIndex;
    if (ttsState.currentIndex !== sentenceIndex) {
      ttsState.currentIndex = sentenceIndex;
      saveTtsPosition(sentenceIndex);
    }
    highlightSentence(sentenceIndex);
  }

  function ttsPlayBlob(blob, sessionId) {
    return new Promise((resolve, reject) => {
      if (!ttsSessionValid(sessionId)) { resolve(false); return; }
      const audio = ttsAudioEl();
      ttsRevokeObjectUrl();
      const url = URL.createObjectURL(blob);
      ttsState.objectUrl = url;
      const seq = ++ttsState.playbackSeq;
      let settled = false;
      let finishResolve = null;
      const finish = (result, error) => {
        if (settled) return;
        settled = true;
        if (ttsState.playbackResolve === finishResolve) ttsState.playbackResolve = null;
        audio.onended = null;
        audio.onerror = null;
        if (ttsState.playbackSeq === seq) ttsRevokeObjectUrl();
        if (error) reject(error);
        else resolve(result);
      };
      finishResolve = (result) => finish(result);
      ttsState.playbackResolve = finishResolve;
      audio.muted = false;
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false, new Error('音频播放失败'));
      audio.src = url;
      let played;
      try {
        played = audio.play();
      } catch (err) {
        finish(false, err);
        return;
      }
      if (played && typeof played.then === 'function') {
        played.catch((err) => {
          if (seq !== ttsState.playbackSeq) return;
          if (err && err.name === 'AbortError') finish(false);
          else finish(false, err || new Error('音频播放失败'));
        });
      }
    });
  }

  function ttsDegradeToSystem() {
    if (!ttsState.playing) return false;
    if (ttsState.mode !== 'system') {
      ttsState.mode = 'system';
      ttsState.edgeCache = new Map();
      try { if (ttsState.edgeAbort) ttsState.edgeAbort.abort(); } catch (_) {}
    }
    if (!ttsState.systemSupported) {
      ttsState.playing = false;
      ttsStopAudio();
      setTtsFallbackHint(false);
      updateTtsUI();
      toast('高音质语音暂不可用，当前浏览器也不支持系统朗读');
      return false;
    }
    setTtsFallbackHint(true);
    return true;
  }

  function ttsPrefetchAhead(sessionId) {
    (async () => {
      for (let step = 1; step <= TTS_CONFIG.prefetchAhead; step++) {
        if (!ttsSessionValid(sessionId) || ttsState.mode !== 'edge') return;
        const idx = ttsState.unitIndex + step;
        if (idx >= ttsState.plan.length) return;
        try {
          await ttsRequestEdgeUnit(idx, sessionId);
        } catch (err) {
          if (!ttsSessionValid(sessionId) || ttsState.mode !== 'edge') return;
          if (err && err.name === 'AbortError') return;
          ttsDegradeToSystem();
          return;
        }
      }
    })();
  }

  async function ttsRunEdgeSession(sessionId) {
    while (ttsSessionValid(sessionId) && ttsState.mode === 'edge') {
      const unit = ttsState.plan[ttsState.unitIndex];
      if (!unit) { ttsFinishChapter(); return; }
      ttsMarkUnit(unit);
      let blob = null;
      try {
        blob = await ttsRequestEdgeUnit(ttsState.unitIndex, sessionId);
      } catch (err) {
        if (!ttsSessionValid(sessionId)) return;
        if (err && err.name === 'AbortError') {
          if (ttsState.mode === 'system') ttsSystemSpeakCurrent(sessionId);
          return;
        }
      }
      if (!ttsSessionValid(sessionId)) return;
      if (!blob) {
        if (ttsDegradeToSystem()) ttsSystemSpeakCurrent(sessionId);
        return;
      }
      if (ttsState.mode !== 'edge') {
        ttsSystemSpeakCurrent(sessionId);
        return;
      }
      ttsPrefetchAhead(sessionId);
      let ok = false;
      try {
        ok = await ttsPlayBlob(blob, sessionId);
      } catch (err) {
        if (!ttsSessionValid(sessionId)) return;
        if (err && err.name === 'NotAllowedError') {
          ttsState.playing = false;
          ttsState.sessionId++;
          try { if (ttsState.edgeAbort) ttsState.edgeAbort.abort(); } catch (_) {}
          ttsState.edgeCache = new Map();
          setTtsFallbackHint(false);
          updateTtsUI();
          toast('浏览器拦截了播放，请再点一次“听书”');
          return;
        }
        if (ttsDegradeToSystem()) ttsSystemSpeakCurrent(sessionId);
        return;
      }
      if (!ttsSessionValid(sessionId) || !ok) return;
      if (ttsState.mode === 'system') {
        ttsState.unitIndex++;
        if (!ttsState.plan[ttsState.unitIndex]) ttsFinishChapter();
        else ttsSystemSpeakCurrent(sessionId);
        return;
      }
      ttsState.unitIndex++;
    }
  }

  function ttsSystemSpeakCurrent(sessionId) {
    if (!ttsSessionValid(sessionId) || ttsState.mode !== 'system') return;
    const unit = ttsState.plan[ttsState.unitIndex];
    if (!unit) { ttsFinishChapter(); return; }
    ttsMarkUnit(unit);
    if (!ttsState.systemSupported) {
      ttsState.playing = false;
      updateTtsUI();
      toast('当前浏览器不支持系统语音朗读');
      return;
    }
    const voices = ttsState.voices && ttsState.voices.length ? ttsState.voices : getChineseVoices();
    if (!voices.length) {
      ttsState.playing = false;
      updateTtsUI();
      toast('当前浏览器没有可用的中文语音');
      return;
    }
    const utterance = new SpeechSynthesisUtterance(unit.text);
    const voice = voices.find((item) => voiceKey(item) === state.settings.voiceKey) ||
      voices.find((item) => item.voiceURI === state.settings.voiceURI) ||
      voices.find((item) => item.default) || voices[0];
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = 'zh-CN';
    }
    utterance.rate = Number(state.settings.ttsRate) || 1;
    utterance.pitch = 1;
    utterance.onstart = () => {
      if (!ttsSessionValid(sessionId) || ttsState.utterance !== utterance) return;
      ttsMarkUnit(unit);
    };
    utterance.onend = () => {
      if (!ttsSessionValid(sessionId) || ttsState.utterance !== utterance) return;
      ttsState.utterance = null;
      ttsState.unitIndex++;
      if (!ttsState.plan[ttsState.unitIndex]) ttsFinishChapter();
      else ttsSystemSpeakCurrent(sessionId);
    };
    utterance.onerror = (event) => {
      if (ttsState.utterance !== utterance) return;
      if (event && (event.error === 'interrupted' || event.error === 'canceled')) return;
      ttsState.utterance = null;
      ttsState.playing = false;
      updateTtsUI();
      toast('系统语音朗读中断');
    };
    ttsState.utterance = utterance;
    try {
      window.speechSynthesis.speak(utterance);
    } catch (_) {
      ttsState.utterance = null;
      ttsState.playing = false;
      updateTtsUI();
      toast('系统语音朗读启动失败');
    }
  }

  function ttsCancelSpeech() {
    ttsState.playing = false;
    ttsState.sessionId++;
    if (ttsState.edgeAbort) {
      try { ttsState.edgeAbort.abort(); } catch (_) {}
      ttsState.edgeAbort = null;
    }
    ttsState.edgeCache = new Map();
    ttsState.utterance = null;
    if (ttsState.systemSupported) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    ttsStopAudio();
    ttsState.plan = [];
    setTtsFallbackHint(false);
    updateTtsUI();
  }

  function ttsStop() {
    saveTtsPosition(ttsState.currentIndex);
    ttsCancelSpeech();
    clearTtsHighlight();
  }

  function ttsStartFrom(index = 0) {
    if (!ttsCanPlay()) { toast('当前浏览器不支持语音朗读'); return; }
    if (!state.book || !state.ttsSentences.length) { toast('请先打开一个章节'); return; }
    const sentences = state.ttsSentences || [];
    const startSentence = Math.max(0, Math.min(sentences.length - 1, Number(index) || 0));
    const plan = ttsBuildPlan(sentences);
    if (!plan.length) { toast('这一章没有可朗读的内容'); return; }
    let startUnit = plan.findIndex((unit) => unit.sentenceIndex >= startSentence);
    if (startUnit < 0) startUnit = plan.length - 1;
    ttsCancelSpeech();
    const mode = ttsEdgeEnabled() ? 'edge' : 'system';
    if (mode === 'system') {
      const voices = getChineseVoices();
      if (!voices.length) { toast('当前浏览器没有可用的中文语音'); updateTtsUI(); return; }
      ttsState.voices = voices;
    }
    ttsState.plan = plan;
    ttsState.unitIndex = startUnit;
    ttsState.currentIndex = plan[startUnit].sentenceIndex;
    ttsState.mode = mode;
    ttsState.playing = true;
    ttsState.sessionId++;
    ttsState.edgeAbort = new AbortController();
    ttsState.edgeCache = new Map();
    setTtsFallbackHint(false);
    saveTtsPosition(ttsState.currentIndex);
    showFloatingControls();
    updateTtsUI();
    const sessionId = ttsState.sessionId;
    if (mode === 'edge') {
      // 必须在用户手势的同步调用栈里解锁，之后异步取回的音频才不会被移动端拦截
      ttsUnlockAudio();
      ttsUnlockSystemSpeech();
      ttsRunEdgeSession(sessionId);
    } else {
      ttsSystemSpeakCurrent(sessionId);
    }
  }

  function ttsFinishChapter() {
    if (!state.book) { ttsCancelSpeech(); return; }
    ttsState.currentIndex = Math.max(0, state.ttsSentences.length - 1);
    ttsStop();
    toast('本章已播完，未自动进入下一章');
  }

  function ttsPlay() {
    if (!ttsCanPlay()) { toast('当前浏览器不支持语音朗读'); return; }
    if (!state.book || !state.ttsSentences.length) { toast('请先打开一个章节'); return; }
    if (ttsState.playing) return;
    ttsStartFrom(ttsState.currentIndex);
  }

  function ttsToggle() {
    if (ttsState.playing) {
      ttsStop();
      return;
    }
    ttsPlay();
  }

  /* ---------- 作者：一键复制标题 / 正文 ---------- */
  const copyFlashTimers = {};

  function refreshAuthorCopyUI() {
    if (!els.authorCopyActions) return;
    const chapter = state.unitChapters[state.subIndex];
    const show = isAuthor() && !!state.book && !!chapter;
    els.authorCopyActions.classList.toggle('is-hidden', !show);
  }

  async function copyPlainText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    try {
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      return document.execCommand('copy');
    } catch (_) {
      return false;
    } finally {
      ta.remove();
    }
  }

  function flashCopyButton(btn) {
    if (!btn) return;
    const baseLabel = btn.id === 'copyTitleBtn' ? '复制标题' : '复制正文';
    btn.textContent = '已复制 ✓';
    clearTimeout(copyFlashTimers[btn.id]);
    copyFlashTimers[btn.id] = setTimeout(() => { btn.textContent = baseLabel; }, 1500);
  }

  async function copyAuthorField(kind) {
    if (!isAuthor()) return;
    const chapter = state.unitChapters[state.subIndex];
    if (!chapter) return;
    let text;
    let label;
    if (kind === 'title') {
      text = String(chapter.rawTitle || '').trim() || String(chapter.title || '');
      label = '标题';
    } else {
      text = String(chapter.text || '');
      label = '正文';
    }
    if (!text) {
      toast('没有可复制的' + label);
      return;
    }
    const ok = await copyPlainText(text);
    toast(ok ? ('已复制' + label) : '复制失败，请重试');
    if (ok) flashCopyButton(kind === 'title' ? els.copyTitleBtn : els.copyBodyBtn);
  }

  /* ---------- 阅读 ---------- */
  function renderCurrent(save = true) {
    if (!state.book || !state.unitChapters.length) return;
    closeAnnotationSheet();
    ttsCancelSpeech();
    state.subIndex = Math.max(0, Math.min(state.unitChapters.length - 1, state.subIndex));
    pruneStaleAnnotationEntries(state.book, state.units[state.unitIndex]);
    const chapter = state.unitChapters[state.subIndex];
    els.chapterTitle.textContent = chapter.title;
    const fragment = document.createDocumentFragment();
    const sentenceList = [];
    for (const part of chapter.text.split(/\n+/)) {
      const line = part.trim();
      if (!line) continue;
      const p = document.createElement('p');
      for (const sentence of splitSentences(line)) {
        const span = document.createElement('span');
        span.className = 'tts-sentence';
        span.textContent = sentence;
        span.dataset.ttsIndex = String(sentenceList.length);
        span.addEventListener('click', () => {
          if (Date.now() < suppressSentenceClickUntil) return;
          ttsStartFrom(Number(span.dataset.ttsIndex));
        });
        attachLongPress(span);
        p.appendChild(span);
        sentenceList.push(sentence);
      }
      if (p.childNodes.length) fragment.appendChild(p);
    }
    state.ttsSentences = sentenceList;
    ttsState.currentIndex = Math.max(0, Math.min(sentenceList.length - 1, loadTtsPosition()));
    els.prose.replaceChildren(fragment);
    applyAnnotationClasses();
    renderChapterCommentUI();
    refreshContributionEntry();
    els.crumbChapter.textContent = chapter.title;
    const unitCount = state.units.length;
    const atStart = state.unitIndex === 0 && state.subIndex === 0;
    const atEnd = state.unitIndex === unitCount - 1 && state.subIndex === state.unitChapters.length - 1;
    els.prevBtn.disabled = atStart;
    els.nextBtn.disabled = atEnd;
    els.tocBtn.textContent = `目录 · ${state.unitIndex + 1} / ${unitCount}`;
    els.stage.scrollTop = 0;
    state.lastStageScrollTop = 0;
    showFloatingControls();
    const percent = Math.round(((state.unitIndex + (state.subIndex + 1) / state.unitChapters.length) / unitCount) * 100);
    els.progressText.textContent = percent + '%';
    els.progressBar.style.width = percent + '%';
    els.metaChars.textContent = `${chapter.text.length.toLocaleString()} 字`;
    els.metaTime.textContent = `约 ${Math.max(1, Math.ceil(chapter.text.length / 400))} 分钟`;
    if (save) saveProgress();
    updateTtsUI();
    prefetchAdjacent();
  }
  function progressStorageKey(readerId) {
    return LS_PROGRESS + readerId;
  }

  function emptyProgress(readerId) {
    return { version: 1, readerId: readerId || '', lastBook: '', books: {}, updatedAt: '' };
  }

  function normalizeProgressRecord(raw, readerId) {
    var id = String(readerId || (raw && raw.readerId) || '');
    var out = emptyProgress(id);
    if (!raw || typeof raw !== 'object') return out;
    var books = raw.books && typeof raw.books === 'object' && !Array.isArray(raw.books) ? raw.books : {};
    Object.keys(books).forEach(function (key) {
      var item = books[key];
      if (!item || typeof item !== 'object') return;
      var title = String(item.book || key || '');
      if (!title) return;
      out.books[title] = {
        book: title,
        chapterPath: String(item.chapterPath || ''),
        chapterFile: String(item.chapterFile || ''),
        chapterTitle: String(item.chapterTitle || ''),
        chapterSha: String(item.chapterSha || '').toLowerCase(),
        subIndex: Math.max(0, Number(item.subIndex) || 0),
        sentenceIndex: Math.max(0, Number(item.sentenceIndex) || 0),
        ratio: Math.max(0, Math.min(1, Number(item.ratio) || 0)),
        updatedAt: String(item.updatedAt || '')
      };
    });
    out.lastBook = String(raw.lastBook && out.books[raw.lastBook] ? raw.lastBook : '');
    if (!out.lastBook) {
      var latestBook = '';
      var latestAt = '';
      Object.keys(out.books).forEach(function (key) {
        var at = out.books[key].updatedAt || '';
        if (!latestBook || at > latestAt) { latestBook = key; latestAt = at; }
      });
      out.lastBook = latestBook;
    }
    out.updatedAt = String(raw.updatedAt || '');
    return out;
  }

  function readLocalProgress() {
    var readerId = state.auth && state.auth.readerId ? state.auth.readerId : '';
    if (!readerId) return emptyProgress('');
    return normalizeProgressRecord(readJson(progressStorageKey(readerId), null), readerId);
  }

  function writeLocalProgress(progress) {
    var readerId = state.auth && state.auth.readerId ? state.auth.readerId : '';
    if (!readerId) return;
    progress.readerId = readerId;
    writeJson(progressStorageKey(readerId), progress);
  }

  function mergeProgressRecords(a, b) {
    var readerId = (b && b.readerId) || (a && a.readerId) || '';
    var ra = normalizeProgressRecord(a, readerId);
    var rb = normalizeProgressRecord(b, readerId);
    var out = emptyProgress(readerId);
    var keys = {};
    Object.keys(ra.books).forEach(function (key) { keys[key] = true; });
    Object.keys(rb.books).forEach(function (key) { keys[key] = true; });
    var latestBook = '';
    var latestAt = '';
    Object.keys(keys).sort().forEach(function (key) {
      var ca = ra.books[key];
      var cb = rb.books[key];
      var pick = null;
      if (!ca) pick = cb;
      else if (!cb) pick = ca;
      else if (String(ca.updatedAt || '') >= String(cb.updatedAt || '')) pick = ca;
      else pick = cb;
      out.books[key] = pick;
      var at = pick && pick.updatedAt ? pick.updatedAt : '';
      if (!latestBook || at > latestAt) { latestBook = key; latestAt = at; }
    });
    out.lastBook = latestBook;
    out.updatedAt = latestAt;
    return out;
  }

  function captureReadingPosition() {
    if (!state.book || !state.units.length || !state.unitChapters.length) return null;
    var unit = state.units[state.unitIndex];
    if (!unit || !unit.file) return null;
    var spans = els.prose.querySelectorAll('.tts-sentence');
    var stageRect = els.stage.getBoundingClientRect();
    var index = 0;
    var found = false;
    for (var i = 0; i < spans.length; i++) {
      var rect = spans[i].getBoundingClientRect();
      if (rect.bottom > stageRect.top + 4) {
        index = Number(spans[i].dataset.ttsIndex) || 0;
        found = true;
        break;
      }
    }
    if (!found && spans.length) index = Number(spans[spans.length - 1].dataset.ttsIndex) || 0;
    var maxScroll = Math.max(0, els.stage.scrollHeight - els.stage.clientHeight);
    var ratio = maxScroll > 0 ? Math.max(0, Math.min(1, els.stage.scrollTop / maxScroll)) : 0;
    var chapter = state.unitChapters[state.subIndex] || {};
    return {
      book: state.book.title,
      chapterPath: String(unit.file.path || ''),
      chapterFile: String(unit.file.name || ''),
      chapterTitle: String(chapter.title || unit.displayTitle || ''),
      chapterSha: String(unit.file.sha || '').toLowerCase(),
      subIndex: Math.max(0, Number(state.subIndex) || 0),
      sentenceIndex: index,
      ratio: Math.round(ratio * 10000) / 10000,
      updatedAt: new Date().toISOString()
    };
  }

  function saveProgress() {
    if (!state.auth || !state.auth.readerId) return;
    var position = captureReadingPosition();
    if (!position) return;
    var progress = readLocalProgress();
    var existing = progress.books[position.book];
    if (existing && String(existing.updatedAt || '') > String(position.updatedAt || '')) return;
    progress.books[position.book] = position;
    progress.lastBook = position.book;
    progress.updatedAt = position.updatedAt;
    writeLocalProgress(progress);
    progressPending = true;
    scheduleProgressSync();
    renderContinueButton();
  }

  function restoreReadingPosition(record) {
    if (!record || !state.book || !state.unitChapters.length) return;
    var unit = state.units[state.unitIndex];
    var currentSha = String((unit && unit.file && unit.file.sha) || '').toLowerCase();
    var sameVersion = String(record.chapterSha || '').toLowerCase() === currentSha;
    var spans = els.prose.querySelectorAll('.tts-sentence');
    var target = null;
    if (sameVersion) {
      var idx = Number(record.sentenceIndex);
      if (Number.isFinite(idx) && idx >= 0 && idx < spans.length) target = spans[idx];
    }
    var stageRect = els.stage.getBoundingClientRect();
    if (target) {
      var rect = target.getBoundingClientRect();
      els.stage.scrollTop = Math.max(0, els.stage.scrollTop + rect.top - stageRect.top - 6);
    } else {
      var ratio = Math.max(0, Math.min(1, Number(record.ratio) || 0));
      var maxScroll = Math.max(0, els.stage.scrollHeight - els.stage.clientHeight);
      els.stage.scrollTop = ratio * maxScroll;
    }
    state.lastStageScrollTop = els.stage.scrollTop;
  }

  function renderContinueButton() {
    var btn = els.continueBtn;
    var sub = els.continueSub;
    if (!btn || !sub) return;
    var progress = readLocalProgress();
    var record = progress.lastBook ? progress.books[progress.lastBook] : null;
    var book = record ? state.books.find(function (b) { return b.title === record.book; }) : null;
    if (!record || !book) {
      btn.classList.add('is-hidden');
      return;
    }
    var units = bookUnits(book);
    var exists = units.some(function (unit) { return unit && unit.file && unit.file.path === record.chapterPath; });
    if (!exists) {
      btn.classList.add('is-hidden');
      return;
    }
    sub.textContent = '《' + record.book + '》 · ' + (record.chapterTitle || record.chapterFile || '上次读到的章节');
    btn.classList.remove('is-hidden');
  }

  async function resumeLastReading(options = {}) {
    var progress = readLocalProgress();
    var record = progress.lastBook ? progress.books[progress.lastBook] : null;
    if (!record) {
      renderContinueButton();
      return false;
    }
    var book = state.books.find(function (b) { return b.title === record.book; });
    if (!book) {
      if (!options.auto) toast('上次阅读的书暂时找不到');
      renderContinueButton();
      return false;
    }
    var units = bookUnits(book);
    var index = -1;
    for (var i = 0; i < units.length; i++) {
      if (units[i].file && units[i].file.path === record.chapterPath) { index = i; break; }
    }
    if (index < 0) {
      for (var j = 0; j < units.length; j++) {
        if (units[j].file && units[j].file.name === record.chapterFile) { index = j; break; }
      }
    }
    if (index < 0) {
      if (!options.auto) toast('上次阅读的章节已更新，请从目录里重新选择');
      renderContinueButton();
      return false;
    }
    await openBookUnit(book.title, index, { subIndex: record.subIndex, resume: record });
    return true;
  }

  function scheduleProgressSync(delay = 2500) {
    if (!progressPending) return;
    if (progressTimer) clearTimeout(progressTimer);
    progressTimer = setTimeout(function () {
      progressTimer = null;
      syncProgress();
    }, delay);
  }

  async function syncProgress(options = {}) {
    if (!state.auth || !state.auth.readerId || !progressPending) return;
    if (progressSyncing) {
      progressNeedsFlush = true;
      return;
    }
    progressSyncing = true;
    progressNeedsFlush = false;
    var readerId = state.auth.readerId;
    var encodedId = encodeURIComponent(readerId);
    try {
      var uploaded = false;
      for (var attempt = 0; attempt < 3 && !uploaded; attempt++) {
        var before = readLocalProgress();
        var beforeJson = JSON.stringify(before);
        var getRes = await feedbackApi('/contents/progress/' + encodedId + '.json?ref=main', { keepalive: options.keepalive });
        var sha = null;
        var remote = null;
        if (getRes.status === 200) {
          var data = await getRes.json();
          sha = data.sha || null;
          try { remote = JSON.parse(base64ToUtf8(data.content)); } catch (_) { remote = null; }
        } else if (getRes.status !== 404) {
          throw new Error('progress read failed ' + getRes.status);
        }
        var current = readLocalProgress();
        var merged = mergeProgressRecords(remote, current);
        merged.readerId = readerId;
        merged.version = 1;
        var body = {
          message: 'progress: update reader ' + readerId,
          content: toBase64Utf8(JSON.stringify(merged, null, 2)),
          branch: 'main'
        };
        if (sha) body.sha = sha;
        var putRes = await feedbackApi('/contents/progress/' + encodedId + '.json', { method: 'PUT', body: body, keepalive: options.keepalive });
        if (putRes.status === 409 || putRes.status === 422) continue;
        if (!putRes.ok) throw new Error('progress write failed ' + putRes.status);
        var after = readLocalProgress();
        if (JSON.stringify(after) === beforeJson) {
          writeLocalProgress(mergeProgressRecords(merged, after));
          progressPending = false;
        } else {
          progressPending = true;
          progressNeedsFlush = true;
        }
        uploaded = true;
      }
      if (!uploaded) throw new Error('progress conflict');
    } catch (_) {
      progressPending = true;
      if (!progressTimer) {
        progressTimer = setTimeout(function () { progressTimer = null; syncProgress(); }, 30000);
      }
    } finally {
      progressSyncing = false;
      if (progressNeedsFlush && progressPending) {
        progressNeedsFlush = false;
        scheduleProgressSync(500);
      }
    }
  }

  async function loadCloudProgress() {
    if (!state.auth || !state.auth.readerId) return;
    var readerId = state.auth.readerId;
    var encodedId = encodeURIComponent(readerId);
    try {
      var res = await feedbackApi('/contents/progress/' + encodedId + '.json?ref=main');
      var remote = null;
      if (res.status === 200) {
        var data = await res.json();
        try { remote = JSON.parse(base64ToUtf8(data.content)); } catch (_) { remote = null; }
      } else if (res.status !== 404) {
        return;
      }
      var local = readLocalProgress();
      var remoteNorm = normalizeProgressRecord(remote, readerId);
      var merged = mergeProgressRecords(remoteNorm, local);
      writeLocalProgress(merged);
      if (JSON.stringify(normalizeProgressRecord(merged, readerId)) !== JSON.stringify(remoteNorm)) {
        progressPending = true;
        scheduleProgressSync(500);
      }
      renderContinueButton();
    } catch (_) {}
  }
  async function goChapter(delta) {
    if (!state.book || !state.units.length || !state.unitChapters.length) return;
    closeAnnotationSheet();
    ttsStop();
    await checkForChapterUpdate({ throttleMs: 3000, allowSheetOpen: false });
    flushAnnotations();
    if (delta > 0) {
      if (state.subIndex < state.unitChapters.length - 1) {
        state.subIndex++;
        renderCurrent();
        recordChapterRead(state.book, state.units[state.unitIndex], state.subIndex, (state.unitChapters[state.subIndex] || {}).title);
        return;
      }
      if (state.unitIndex < state.units.length - 1) {
        openBookUnit(state.book.title, state.unitIndex + 1, { subIndex: 0 });
      }
      return;
    }
    if (state.subIndex > 0) {
      state.subIndex--;
      renderCurrent();
      recordChapterRead(state.book, state.units[state.unitIndex], state.subIndex, (state.unitChapters[state.subIndex] || {}).title);
      return;
    }
    if (state.unitIndex > 0) {
      openBookUnit(state.book.title, state.unitIndex - 1, { toLast: true });
    }
  }
  function openToc() {
    if (!state.book || !state.units.length) { toast('请先选择一本书'); return; }
    openDialog('目录', (body) => {
      const list = document.createElement('ul');
      list.className = 'toc-list';
      state.units.forEach((unit, i) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toc-item' + (i === state.unitIndex ? ' active' : '');
        const num = document.createElement('span');
        num.className = 'toc-num';
        num.textContent = String(i + 1).padStart(2, '0');
        const title = document.createElement('span');
        title.textContent = unit.kind === 'outline' ? '作品大纲' : unit.file.title;
        btn.append(num, title);
        btn.addEventListener('click', () => {
          openBookUnit(state.book.title, i);
          closeDialog();
        });
        li.appendChild(btn);
        list.appendChild(li);
      });
      body.appendChild(list);
      const active = list.querySelector('.toc-item.active');
      if (active && active.scrollIntoView) active.scrollIntoView({ block: 'center' });
    });
  }
  function openSearch() {
    if (!state.book || !state.units.length) { toast('请先选择一本书'); return; }
    openDialog('搜索全文', (body) => {
      const form = document.createElement('form');
      form.className = 'search-form';
      const input = document.createElement('input');
      input.className = 'input';
      input.type = 'search';
      input.placeholder = '输入关键词，搜索整本书';
      input.autocomplete = 'off';
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'btn primary';
      submit.textContent = '搜索';
      form.append(input, submit);
      const results = document.createElement('div');
      body.append(form, results);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        runSearch(input.value, results);
      });
      setTimeout(() => { try { input.focus(); } catch (_) {} }, 50);
    });
  }
  async function runSearch(query, container) {
    const q = String(query || '').trim();
    container.replaceChildren();
    if (!q) { container.textContent = '请输入关键词。'; return; }
    const needle = q.toLowerCase();
    let found = 0;
    const limit = 80;
    const seq = ++state.searchSeq;
    const status = document.createElement('p');
    status.className = 'search-empty';
    status.textContent = '正在搜索整本书…';
    container.appendChild(status);
    for (let ui = 0; ui < state.units.length && found < limit; ui++) {
      if (seq !== state.searchSeq) return;
      let chapters;
      try {
        chapters = await loadUnit(state.units[ui]);
      } catch (_) {
        continue;
      }
      if (seq !== state.searchSeq) return;
      for (let ci = 0; ci < chapters.length && found < limit; ci++) {
        const text = chapters[ci].text;
        const lower = text.toLowerCase();
        let from = 0;
        let perChapter = 0;
        while (perChapter < 3 && found < limit) {
          const idx = lower.indexOf(needle, from);
          if (idx < 0) break;
          const start = Math.max(0, idx - 30);
          const end = Math.min(text.length, idx + q.length + 40);
          const raw = text.slice(start, end).replace(/\s+/g, ' ');
          const offset = Math.max(0, raw.toLowerCase().indexOf(needle));
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'search-result';
          const title = document.createElement('span');
          title.className = 'r-title';
          title.textContent = chapters[ci].title;
          const snippet = document.createElement('span');
          snippet.className = 'r-snippet';
          snippet.append(document.createTextNode(raw.slice(0, offset)));
          const mark = document.createElement('mark');
          mark.textContent = raw.slice(offset, offset + q.length);
          snippet.append(mark, document.createTextNode(raw.slice(offset + q.length)));
          btn.append(title, snippet);
          btn.addEventListener('click', () => {
            openBookUnit(state.book.title, ui, { subIndex: ci });
            closeDialog();
          });
          container.appendChild(btn);
          found++;
          perChapter++;
          from = idx + Math.max(1, q.length);
        }
      }
    }
    if (seq !== state.searchSeq) return;
    if (!found) {
      status.textContent = `没有找到“${q}”。`;
    } else {
      status.textContent = `找到 ${found} 处${found >= limit ? '（仅显示前 ' + limit + ' 处）' : ''}，点击结果可跳转。`;
    }
  }

  /* ---------- 弹层 ---------- */
  function openDialog(title, build) {
    els.dialog.replaceChildren();
    const head = document.createElement('div');
    head.className = 'dialog-head';
    const h2 = document.createElement('h2');
    h2.textContent = title;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'dialog-close';
    close.setAttribute('aria-label', '关闭');
    close.textContent = '×';
    close.addEventListener('click', closeDialog);
    head.append(h2, close);
    const body = document.createElement('div');
    body.className = 'dialog-body';
    build(body);
    els.dialog.append(head, body);
    els.overlay.classList.remove('is-hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeDialog() {
    els.overlay.classList.add('is-hidden');
    els.dialog.replaceChildren();
    document.body.style.overflow = '';
  }
  function tokenHint(token) {
    if (!token) return '未保存';
    if (token.length <= 14) return '已保存';
    return token.slice(0, 7) + '…' + token.slice(-4);
  }
  function openSettings() {
    openDialog('阅读设置', (body) => {
      const themeGroup = document.createElement('div');
      themeGroup.className = 'setting-group';
      const themeTitle = document.createElement('p');
      themeTitle.className = 'setting-title';
      themeTitle.textContent = '主题';
      const seg = document.createElement('div');
      seg.className = 'seg themes';
      THEMES.forEach((theme) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn' + (state.settings.theme === theme ? ' active' : '');
        btn.textContent = THEME_NAMES[theme];
        btn.addEventListener('click', () => {
          state.settings.theme = theme;
          saveSettings();
          openSettings();
        });
        seg.appendChild(btn);
      });
      themeGroup.append(themeTitle, seg);

      const sizeGroup = document.createElement('div');
      sizeGroup.className = 'setting-group';
      const sizeTitle = document.createElement('p');
      sizeTitle.className = 'setting-title';
      sizeTitle.textContent = '字号';
      const row = document.createElement('div');
      row.className = 'row';
      const sizeLabel = document.createElement('span');
      sizeLabel.className = 'grow';
      sizeLabel.textContent = `正文字号：${state.settings.fontSize}px`;
      const stepper = document.createElement('div');
      stepper.className = 'stepper';
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.textContent = 'A−';
      minus.setAttribute('aria-label', '减小字号');
      const value = document.createElement('span');
      value.textContent = state.settings.fontSize + 'px';
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = 'A+';
      plus.setAttribute('aria-label', '增大字号');
      minus.addEventListener('click', () => {
        state.settings.fontSize = Math.max(16, Number(state.settings.fontSize) - 1);
        saveSettings();
        openSettings();
      });
      plus.addEventListener('click', () => {
        state.settings.fontSize = Math.min(32, Number(state.settings.fontSize) + 1);
        saveSettings();
        openSettings();
      });
      stepper.append(minus, value, plus);
      row.append(sizeLabel, stepper);
      sizeGroup.append(sizeTitle, row);

      const lineGroup = document.createElement('div');
      lineGroup.className = 'setting-group';
      const lineTitle = document.createElement('p');
      lineTitle.className = 'setting-title';
      lineTitle.textContent = '行距';
      const lineSeg = document.createElement('div');
      lineSeg.className = 'seg';
      [[1.7, '紧凑'], [1.9, '标准'], [2.15, '宽松']].forEach(([lineHeight, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn' + (Math.abs(Number(state.settings.lineHeight) - lineHeight) < 0.01 ? ' active' : '');
        btn.textContent = label;
        btn.addEventListener('click', () => {
          state.settings.lineHeight = lineHeight;
          saveSettings();
          openSettings();
        });
        lineSeg.appendChild(btn);
      });
      lineGroup.append(lineTitle, lineSeg);

      const ttsGroup = document.createElement('div');
      ttsGroup.className = 'setting-group';
      const ttsTitle = document.createElement('p');
      ttsTitle.className = 'setting-title';
      ttsTitle.textContent = '语音朗读';
      const voiceLabel = document.createElement('label');
      voiceLabel.className = 'field';
      const voiceSpan = document.createElement('span');
      voiceSpan.textContent = '系统声音';
      const voiceSelect = document.createElement('select');
      voiceSelect.className = 'input';
      voiceSelect.id = 'ttsVoiceSelect';
      populateVoiceSelect(voiceSelect);
      voiceSelect.addEventListener('change', () => {
        state.settings.voiceKey = voiceSelect.value;
        const selectedVoice = getChineseVoices().find((voice) => voiceKey(voice) === voiceSelect.value);
        if (selectedVoice) state.settings.voiceURI = selectedVoice.voiceURI || '';
        saveSettings();
        if (ttsState.playing) ttsStop();
      });
      voiceLabel.append(voiceSpan, voiceSelect);
      const rateLabel = document.createElement('label');
      rateLabel.className = 'field';
      const rateSpan = document.createElement('span');
      rateSpan.textContent = '语速';
      const rateSelect = document.createElement('select');
      rateSelect.className = 'input';
      for (const rate of [0.8, 1, 1.25, 1.5, 2]) {
        const option = document.createElement('option');
        option.value = String(rate);
        option.textContent = rate + 'x';
        if (Math.abs(Number(state.settings.ttsRate) - rate) < 0.01) option.selected = true;
        rateSelect.appendChild(option);
      }
      rateSelect.addEventListener('change', () => {
        state.settings.ttsRate = Number(rateSelect.value) || 1;
        saveSettings();
        if (ttsState.playing) ttsStop();
      });
      rateLabel.append(rateSpan, rateSelect);
      const ttsNote = document.createElement('p');
      ttsNote.className = 'token-info';
      ttsNote.textContent = ttsEdgeEnabled()
        ? '优先使用高音质在线语音（晓晓 → 云希 → 云扬），不可用时自动改用系统中文语音。'
        : '使用设备自带的中文语音，逐句朗读并高亮当前句。';
      ttsGroup.append(ttsTitle, voiceLabel, rateLabel, ttsNote);

      const annotationGroup = document.createElement('div');
      annotationGroup.className = 'setting-group';
      const annotationTitle = document.createElement('p');
      annotationTitle.className = 'setting-title';
      annotationTitle.textContent = '圈注';
      const annotationNote = document.createElement('p');
      annotationNote.className = 'token-info';
      annotationNote.textContent = '长按句子（电脑上也可右键）选择问题标签，单选或不选；点已选标签可取消。换章时会同步给送书人。';
      const annotationStatus = document.createElement('p');
      annotationStatus.className = 'token-info';
      annotationStatus.textContent = getFeedbackToken() ? '圈注同步：已就绪' : '圈注同步：尚未配置';
      annotationGroup.append(annotationTitle, annotationNote, annotationStatus);

      const authGroup = document.createElement('div');
      authGroup.className = 'setting-group';
      const authTitle = document.createElement('p');
      authTitle.className = 'setting-title';
      authTitle.textContent = '当前书库';
      const info = document.createElement('p');
      info.className = 'token-info';
      info.append('仓库：');
      const repoCode = document.createElement('code');
      repoCode.textContent = state.auth ? `${state.auth.owner}/${state.auth.repo}` : '未连接';
      info.append(repoCode, document.createElement('br'), '只读 Token：');
      const tokenCode = document.createElement('code');
      tokenCode.textContent = state.auth ? tokenHint(state.auth.token) : '未保存';
      info.append(tokenCode, document.createElement('br'), 'Token 仅保存在当前浏览器，不会写入仓库。');
      const logoutBtn = document.createElement('button');
      logoutBtn.type = 'button';
      logoutBtn.className = 'btn danger';
      logoutBtn.textContent = '更换 Token / 书库';
      logoutBtn.addEventListener('click', () => {
        closeDialog();
        logout('');
      });
      const clearCacheBtn = document.createElement('button');
      clearCacheBtn.type = 'button';
      clearCacheBtn.className = 'btn';
      clearCacheBtn.textContent = '清除阅读缓存';
      clearCacheBtn.addEventListener('click', async () => {
        await clearReadingCache();
        toast('阅读缓存已清除');
        openSettings();
      });
      const actionRow = document.createElement('div');
      actionRow.className = 'row';
      actionRow.style.marginTop = '12px';
      actionRow.style.gap = '8px';
      actionRow.append(clearCacheBtn, logoutBtn);
      authGroup.append(authTitle, info, actionRow);

      body.append(themeGroup, sizeGroup, lineGroup, ttsGroup, annotationGroup, authGroup);
    });
  }

  /* ---------- 侧栏 ---------- */
  function openShelf() {
    if (state.book) state.expandedBook = state.book.title;
    renderBooks();
    els.app.classList.add('shelf-open');
    els.scrim.classList.remove('is-hidden');
  }
  function closeShelf() {
    els.app.classList.remove('shelf-open');
    els.scrim.classList.add('is-hidden');
  }

  /* ---------- 错误处理 ---------- */
  function handleError(err) {
    const message = err && err.message ? err.message : '操作失败';
    setStatus(message, 'error');
    if (err instanceof ApiError && err.status === 401 && state.auth && !els.app.classList.contains('is-hidden')) {
      toast('阅读凭证已过期，请重新输入');
      logout('阅读凭证无效或已过期，请联系送书人。');
    }
  }

  function authFriendlyMessage(err) {
    if (err instanceof ApiError) {
      if (err.status === 401 || err.status === 403 || err.status === 404) return '阅读凭证无效或已过期，请联系送书人。';
      if (err.status === 0) return '暂时连不上书库，请检查网络后再试。';
    }
    return '暂时打不开书房，请稍后再试。';
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    els.authForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const token = els.tokenInput.value.trim();
      const feedbackToken = els.feedbackTokenInput.value.trim();
      const owner = DEFAULTS.owner;
      const repo = DEFAULTS.repo;
      if (!token) { authError('请输入阅读凭证'); return; }
      if (!feedbackToken) { authError('请输入反馈凭证'); return; }
      els.authSubmit.disabled = true;
      els.authSubmit.textContent = '正在打开…';
      els.authError.classList.add('is-hidden');
      showBootLoader();
      try {
        try {
          await validateFeedbackToken(feedbackToken);
        } catch (err) {
          els.authSubmit.disabled = false;
          els.authSubmit.textContent = '进入书房';
          authError(err instanceof ApiError && err.status === 0
            ? '暂时连不上书库，请检查网络后再试。'
            : '反馈凭证无效或已过期，请联系送书人。');
          return;
        }
        let pairing;
        try {
          pairing = await verifyPairing(token, feedbackToken);
        } catch (err) {
          els.authSubmit.disabled = false;
          els.authSubmit.textContent = '进入书房';
          authError(err instanceof ApiError && err.status === 0
            ? '暂时连不上书库，请检查网络后再试。'
            : '暂时无法校验凭证，请稍后再试。');
          return;
        }
        if (!pairing.ok) {
          els.authSubmit.disabled = false;
          els.authSubmit.textContent = '进入书房';
          authError(pairing.message);
          return;
        }
        const record = pairing.record || {};
        try {
          await connect({
            token, owner, repo, branch: '', feedbackToken,
            readerId: pairing.readerId,
            remark: record.remark || '',
            personal: Boolean(record.personal),
            role: record.role || 'reader',
            access: normalizeReaderAccess(record.access),
            groupAccess: normalizeAccessBooks(pairing.groupAccess)
          });
          applyBranding(record);
          recordReaderLogin();
        } catch (err) {
          removeAuth();
          showAuth(authFriendlyMessage(err));
        }
      } finally {
        hideBootLoader();
      }
    });
    els.tokenEye.addEventListener('click', () => {
      const show = els.tokenInput.type === 'password';
      els.tokenInput.type = show ? 'text' : 'password';
      els.tokenEye.textContent = show ? '隐藏' : '显示';
    });
    els.feedbackTokenEye.addEventListener('click', () => {
      const show = els.feedbackTokenInput.type === 'password';
      els.feedbackTokenInput.type = show ? 'text' : 'password';
      els.feedbackTokenEye.textContent = show ? '隐藏' : '显示';
    });
    els.refreshBtn.addEventListener('click', () => loadBooks());
    if (els.continueBtn) els.continueBtn.addEventListener('click', resumeLastReading);
    els.fontBtn.addEventListener('click', openSettings);
    els.themeBtn.addEventListener('click', cycleTheme);
    els.searchBtn.addEventListener('click', openSearch);
    els.prevBtn.addEventListener('click', () => goChapter(-1));
    els.nextBtn.addEventListener('click', () => goChapter(1));
    els.tocBtn.addEventListener('click', openToc);
    els.menuBtn.addEventListener('click', () => {
      if (els.app.classList.contains('shelf-open')) closeShelf(); else openShelf();
    });
    els.mobileTocBtn.addEventListener('click', openShelf);
    els.ttsToggleBtn.addEventListener('click', ttsToggle);
    if (els.contributionBtn) els.contributionBtn.addEventListener('click', () => openContributionDialog(null));
    if (els.chapterCommentBtn) els.chapterCommentBtn.addEventListener('click', openChapterCommentWithVersionCheck);
    if (els.chapterJoinBtn) els.chapterJoinBtn.addEventListener('click', openChapterContribution);
    if (els.copyTitleBtn) els.copyTitleBtn.addEventListener('click', () => copyAuthorField('title'));
    if (els.copyBodyBtn) els.copyBodyBtn.addEventListener('click', () => copyAuthorField('body'));
    if (ttsState.systemSupported) {
      if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', refreshTtsVoiceSelect);
      } else {
        window.speechSynthesis.onvoiceschanged = refreshTtsVoiceSelect;
      }
    }
    window.addEventListener('beforeunload', () => {
      if (state.book && state.ttsSentences.length) saveTtsPosition(ttsState.currentIndex);
      syncProgress({ keepalive: true });
      flushAnnotations({ keepalive: true });
      flushActivity({ keepalive: true });
    });
    window.addEventListener('pagehide', () => {
      syncProgress({ keepalive: true });
      flushAnnotations({ keepalive: true });
      flushActivity({ keepalive: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && state.book && state.ttsSentences.length) {
        saveTtsPosition(ttsState.currentIndex);
        saveProgress();
        syncProgress({ keepalive: true });
        flushAnnotations({ keepalive: true });
        flushActivity({ keepalive: true });
      }
      if (document.visibilityState === 'visible') {
        setTimeout(() => { checkForChapterUpdate({ throttleMs: 15000 }); }, 250);
        if (hasDirtyAnnotations()) scheduleAnnotationAutoFlush(500);
        loadCloudProgress();
      }
    });
    window.addEventListener('focus', () => {
      setTimeout(() => { checkForChapterUpdate({ throttleMs: 15000 }); }, 250);
    });
    window.addEventListener('online', () => { flushAnnotations(); flushActivity(); syncProgress(); });
    els.stage.addEventListener('scroll', () => {
      const top = els.stage.scrollTop;
      const previous = state.lastStageScrollTop;
      state.lastStageScrollTop = top;
      if (progressScrollTimer) clearTimeout(progressScrollTimer);
      progressScrollTimer = setTimeout(() => { progressScrollTimer = null; saveProgress(); }, 450);
      if (ttsState.playing) {
        showFloatingControls();
        return;
      }
      if (top - previous > 6) hideFloatingControls();
      else if (previous - top > 6) showFloatingControls();
    }, { passive: true });
    els.stage.addEventListener('click', () => {
      if (els.app.classList.contains('controls-hidden')) showFloatingControls();
    });
    ['copy', 'cut', 'contextmenu', 'selectstart', 'dragstart'].forEach((eventName) => {
      els.reader.addEventListener(eventName, (event) => event.preventDefault());
    });
    document.addEventListener('selectionchange', () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;
      const anchor = selection.anchorNode;
      if (anchor && els.reader.contains(anchor)) selection.removeAllRanges();
    });
    els.scrim.addEventListener('click', closeShelf);
    els.pickBookBtn.addEventListener('click', () => {
      if (window.innerWidth <= 900) openShelf();
      els.filterInput.focus();
    });
    els.filterInput.addEventListener('input', () => {
      state.filter = els.filterInput.value;
      renderBooks();
    });
    els.overlay.addEventListener('click', (event) => {
      if (event.target === els.overlay) closeDialog();
    });
    els.annotationSheet.addEventListener('click', (event) => {
      if (event.target === els.annotationSheet) closeAnnotationSheet();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (!els.annotationSheet.classList.contains('is-hidden')) closeAnnotationSheet();
        else if (!els.overlay.classList.contains('is-hidden')) closeDialog();
        else closeShelf();
        return;
      }
      if (!els.overlay.classList.contains('is-hidden')) return;
      const tag = (event.target && event.target.tagName ? event.target.tagName : '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (els.reader.classList.contains('is-hidden')) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); goChapter(-1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); goChapter(1); }
    });
  }

  async function bootstrap() {
    showBootLoader();
    try {
      const rawAnnotations = localStorage.getItem(LS_ANNOTATIONS);
      let parsedAnnotations = null;
      try { parsedAnnotations = rawAnnotations ? JSON.parse(rawAnnotations) : null; } catch (_) {}
      if (!parsedAnnotations || parsedAnnotations.version !== 2) {
        writeJson(LS_ANNOTATIONS, { version: 2, files: {} });
      }
    } catch (_) {}
    try {
      applySettings();
      bindEvents();
      const auth = await loadAuth();
    if (isValidAuth(auth)) {
      let pairing = null;
      let pairingVerified = true;
      try {
        pairing = await verifyPairing(auth.token, auth.feedbackToken);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearAuthStorage();
          state.auth = null;
          showAuth('凭证无效或已过期，请联系送书人。');
          return;
        }
        // 网络暂时不可用时沿用已保存的登录，避免离线阅读被锁住
        pairingVerified = false;
        pairing = {
          ok: true,
          readerId: auth.readerId,
          record: {
            remark: auth.remark || '',
            personal: Boolean(auth.personal),
            role: auth.role || 'reader',
            access: auth.access
          },
          groupAccess: auth.groupAccess
        };
      }
      if (!pairing.ok) {
        clearAuthStorage();
        state.auth = null;
        showAuth(pairing.message);
        return;
      }
      if (pairing.readerId !== auth.readerId) {
        clearAuthStorage();
        state.auth = null;
        showAuth('这两枚凭证不是同一套，请使用发给你的那一对凭证。');
        return;
      }
      const record = pairing.record || {};
      auth.remark = record.remark || '';
      auth.personal = Boolean(record.personal);
      auth.role = record.role || 'reader';
      auth.access = normalizeReaderAccess(record.access);
      auth.groupAccess = normalizeAccessBooks(pairing.groupAccess);
      applyBranding(record);
      state.auth = auth;
      state.auth.branch = auth.branch || 'main';
      setFeedbackToken(auth.feedbackToken);
      saveAuth(state.auth).catch(() => {});
      showApp();
      setStatus('正在连接书库…', 'busy');
      await loadBooks({ fromLogin: true });
      if (pairingVerified) recordReaderLogin();
    } else {
      state.auth = null;
      showAuth('');
    }
    } catch (_) {
      state.auth = null;
      showAuth('暂时打不开书房，请检查网络后刷新重试。');
    } finally {
      hideBootLoader();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
