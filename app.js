/* ===========================================================
   一页 · 文本阅读器
   纯前端实现：文件只在本机浏览器里解析，不上传任何服务器。
   数据保存在 localStorage（书架、阅读进度、阅读偏好）。
   =========================================================== */
(function () {
  'use strict';

  const STORE_KEY = 'yiyue-reader-v1';
  const $ = (sel) => document.querySelector(sel);

  const DEFAULT_PREFS = { fontSize: 18, lineHeight: 1.9, theme: 'day', width: 'normal' };

  // 有些浏览器在 file:// 下会禁用 localStorage，探测一次并静默降级
  let storageOK = true;
  try {
    localStorage.setItem('__probe__', '1');
    localStorage.removeItem('__probe__');
  } catch (err) {
    storageOK = false;
  }

  let state = { books: [], activeId: null, prefs: Object.assign({}, DEFAULT_PREFS) };
  let query = ''; // 当前搜索词，用于正文高亮

  /* ================= 工具 ================= */

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  const countChars = (text) => text.replace(/\s/g, '').length;

  function formatCount(n) {
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万字';
    return n.toLocaleString() + ' 字';
  }

  /* ================= 本地存储 ================= */

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.books)) {
        state.books = data.books;
        state.activeId = data.activeId || null;
        state.prefs = Object.assign({}, DEFAULT_PREFS, data.prefs || {});
      }
    } catch (err) {
      console.warn('读取本地书架失败', err);
    }
  }

  function saveState() {
    if (!storageOK) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (err) {
      toast('书太多或太长，本次无法保存到书架，但可以继续读');
    }
  }

  /* ================= 文本解析 ================= */

  // 识别章节标题：第X章 / Chapter N / 序章 / 前言 / Markdown 标题
  // 标题后面可以跟副标题，所以匹配的是"前缀"而不是整行
  const HEADING = /^(?:#{1,3}\s+.+|第\s*[〇零一二三四五六七八九十百千万两\d]+\s*[章节回卷篇部集讲].*|chapter\s+[\divxlc]+.*|序章.*|序言.*|前言.*|后记.*|楔子.*|引子.*|尾声.*|附录.{0,20})$/i;

  function splitChapters(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const marks = [];

    lines.forEach((line, i) => {
      const t = line.trim();
      if (t && t.length <= 40 && HEADING.test(t)) marks.push(i);
    });

    if (!marks.length) return [{ title: '正文', lines: lines }];

    // 第一章之前如果还有内容，单独成一章
    if (marks[0] > 0 && lines.slice(0, marks[0]).join('').trim()) marks.unshift(0);

    return marks.map((start, i) => {
      const end = i + 1 < marks.length ? marks[i + 1] : lines.length;
      const raw = lines[start].trim();
      return {
        title: raw.replace(/^#{1,3}\s+/, '') || '正文',
        lines: lines.slice(start, end)
      };
    });
  }

  function chapterOffsets(chapters) {
    let acc = 0;
    return chapters.map((ch) => {
      const start = acc;
      acc += ch.lines.join('\n').length + 1;
      return start;
    });
  }

  function activeBook() {
    return state.books.find((b) => b.id === state.activeId) || null;
  }

  /* ================= 渲染：书架 ================= */

  function renderShelf() {
    const list = $('#books');
    list.innerHTML = '';
    $('#bookCount').textContent = state.books.length;
    $('#shelfEmpty').classList.toggle('is-hidden', state.books.length > 0);

    state.books.forEach((book) => {
      const chapters = splitChapters(book.text);
      const pct = Math.round(((book.chapterIndex + 1) / chapters.length) * 100);

      const row = document.createElement('li');
      row.className = 'book-row';

      const btn = document.createElement('button');
      btn.className = 'book' + (book.id === state.activeId ? ' active' : '');
      btn.type = 'button';

      const cover = document.createElement('span');
      cover.className = 'cover';
      cover.textContent = (book.name || '文').slice(0, 1);

      const textBox = document.createElement('span');
      const name = document.createElement('span');
      name.className = 'book-name';
      name.textContent = book.name;
      const meta = document.createElement('span');
      meta.className = 'book-meta';
      meta.textContent = book.id === state.activeId ? pct + '% 已读' : formatCount(countChars(book.text));
      textBox.appendChild(name);
      textBox.appendChild(meta);

      btn.appendChild(cover);
      btn.appendChild(textBox);
      btn.addEventListener('click', () => openBook(book.id));

      const del = document.createElement('button');
      del.className = 'book-del';
      del.type = 'button';
      del.title = '从书架移除';
      del.textContent = '×';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        removeBook(book.id);
      });

      row.appendChild(btn);
      row.appendChild(del);
      list.appendChild(row);
    });
  }

  /* ================= 渲染：正文 ================= */

  function buildProse(lines, title) {
    // 首行若就是标题，正文里不再重复
    let body = lines.slice();
    if (body.length && body[0].trim() === title) body = body.slice(1);

    const frag = document.createDocumentFragment();
    const blocks = body.join('\n').split(/\n\s*\n/);

    blocks.forEach((block) => {
      const text = block.trim();
      if (!text) return;
      const p = document.createElement('p');
      text.split('\n').forEach((line, i) => {
        if (i) p.appendChild(document.createElement('br'));
        p.appendChild(document.createTextNode(line));
      });
      frag.appendChild(p);
    });

    if (!frag.childNodes.length) {
      const p = document.createElement('p');
      p.textContent = '（这一章没有正文）';
      frag.appendChild(p);
    }
    return frag;
  }

  // 在正文里把搜索词包成 <mark>，只操作文本节点，避免破坏结构
  function highlightIn(root, needle) {
    if (!needle) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    const lower = needle.toLowerCase();
    nodes.forEach((node) => {
      const text = node.nodeValue;
      let hit = text.toLowerCase().indexOf(lower);
      if (hit === -1) return;

      const frag = document.createDocumentFragment();
      let pos = 0;
      while (hit !== -1) {
        if (hit > pos) frag.appendChild(document.createTextNode(text.slice(pos, hit)));
        const mark = document.createElement('mark');
        mark.textContent = text.substr(hit, needle.length);
        frag.appendChild(mark);
        pos = hit + needle.length;
        hit = text.toLowerCase().indexOf(lower, pos);
      }
      if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
  }

  function renderReader() {
    const book = activeBook();
    const reader = $('#reader');
    const empty = $('#empty');

    if (!book) {
      reader.classList.add('is-hidden');
      empty.classList.remove('is-hidden');
      $('#crumbBook').textContent = '未选择';
      $('#crumbChapter').textContent = '—';
      $('#statusText').textContent = '准备好了';
      $('#progressText').textContent = '0%';
      $('#progressBar').style.width = '0%';
      document.title = '一页 · 文本阅读器';
      return;
    }

    const chapters = splitChapters(book.text);
    book.chapterIndex = Math.min(Math.max(0, book.chapterIndex || 0), chapters.length - 1);
    const chapter = chapters[book.chapterIndex];
    const chars = countChars(book.text);

    empty.classList.add('is-hidden');
    reader.classList.remove('is-hidden');

    $('#crumbBook').textContent = book.name;
    $('#crumbChapter').textContent = chapter.title;
    $('#metaSource').textContent = book.source || '本机文件';
    $('#metaChars').textContent = formatCount(chars);
    $('#metaTime').textContent = '约 ' + Math.max(1, Math.ceil(chars / 400)) + ' 分钟';

    $('#chapterTitle').textContent = chapter.title;

    const prose = $('#prose');
    prose.innerHTML = '';
    prose.appendChild(buildProse(chapter.lines, chapter.title));
    highlightIn(prose, query);

    $('#tocBtn').textContent = '目录 · ' + (book.chapterIndex + 1) + ' / ' + chapters.length;
    $('#prevBtn').disabled = book.chapterIndex === 0;
    $('#nextBtn').disabled = book.chapterIndex >= chapters.length - 1;

    const pct = Math.round(((book.chapterIndex + 1) / chapters.length) * 100);
    $('#progressText').textContent = pct + '%';
    $('#progressBar').style.width = pct + '%';
    $('#statusText').textContent = '正在读 · ' + chapter.title;
    document.title = book.name + ' — 一页';
  }

  function applyPrefs() {
    const prefs = state.prefs;
    document.body.dataset.theme = prefs.theme;
    document.documentElement.style.setProperty('--prose-size', prefs.fontSize + 'px');
    document.documentElement.style.setProperty('--prose-height', prefs.lineHeight);
    const widths = { narrow: '34rem', normal: '42rem', wide: '54rem' };
    document.documentElement.style.setProperty('--reader-width', widths[prefs.width] || widths.normal);
  }

  function renderAll() {
    applyPrefs();
    renderShelf();
    renderReader();
  }

  /* ================= 书架操作 ================= */

  function addBook(name, text, source) {
    const book = {
      id: uid(),
      name: (name || '未命名文档').replace(/\.[^.]+$/, '').slice(0, 60),
      text: text,
      source: source || '本机文件',
      chapterIndex: 0,
      added: Date.now()
    };
    state.books.unshift(book);
    state.activeId = book.id;
    saveState();
    renderAll();
    $('#shelf').classList.remove('open');
    return book;
  }

  function openBook(id) {
    state.activeId = id;
    query = '';
    saveState();
    renderAll();
    $('#stage').scrollTop = 0;
    $('#shelf').classList.remove('open');
  }

  function removeBook(id) {
    const book = state.books.find((b) => b.id === id);
    if (!book) return;
    if (!confirm('从书架移除《' + book.name + '》？原文不会被删除。')) return;
    state.books = state.books.filter((b) => b.id !== id);
    if (state.activeId === id) state.activeId = state.books[0] ? state.books[0].id : null;
    saveState();
    renderAll();
    toast('已移除');
  }

  function goChapter(delta) {
    const book = activeBook();
    if (!book) return;
    const chapters = splitChapters(book.text);
    const next = book.chapterIndex + delta;
    if (next < 0 || next >= chapters.length) return;
    book.chapterIndex = next;
    saveState();
    renderReader();
    renderShelf();
    $('#stage').scrollTop = 0;
  }

  /* ================= 读文件 ================= */

  // 先按 UTF-8 严格解码，失败再逐个尝试中文常见编码
  function decodeBuffer(buf) {
    const strict = ['utf-8', 'gb18030', 'big5', 'shift_jis'];
    for (const enc of strict) {
      try {
        const text = new TextDecoder(enc, { fatal: true }).decode(buf);
        return { text: text, encoding: enc.toUpperCase() };
      } catch (err) { /* 换下一个 */ }
    }
    return { text: new TextDecoder('utf-8').decode(buf), encoding: 'UTF-8（容错）' };
  }

  function handleFiles(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    let done = 0;

    list.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = decodeBuffer(reader.result);
        addBook(file.name, result.text, result.encoding + ' · 本机文件');
        done += 1;
        if (done === list.length) toast('已加入书架：' + done + ' 个文件');
      };
      reader.onerror = () => toast('读取失败：' + file.name);
      reader.readAsArrayBuffer(file);
    });
  }

  /* ================= 弹层 ================= */

  function openDialog(opts) {
    const overlay = $('#overlay');
    const box = $('#dialog');
    box.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'dialog-head';
    const h2 = document.createElement('h2');
    h2.textContent = opts.title || '';
    const close = document.createElement('button');
    close.className = 'close';
    close.type = 'button';
    close.textContent = '×';
    close.addEventListener('click', closeDialog);
    head.appendChild(h2);
    head.appendChild(close);

    const body = document.createElement('div');
    body.className = 'dialog-body';
    if (typeof opts.body === 'string') body.innerHTML = opts.body;
    else if (opts.body) body.appendChild(opts.body);

    box.appendChild(head);
    box.appendChild(body);

    if (opts.foot && opts.foot.length) {
      const foot = document.createElement('div');
      foot.className = 'dialog-foot';
      opts.foot.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = item.cls || 'btn';
        btn.textContent = item.label;
        btn.addEventListener('click', () => item.onClick(btn));
        foot.appendChild(btn);
      });
      box.appendChild(foot);
    }

    overlay.classList.remove('is-hidden');
    if (opts.onOpen) opts.onOpen(body);
  }

  function closeDialog() {
    $('#overlay').classList.add('is-hidden');
    $('#dialog').innerHTML = '';
  }

  /* ================= 搜索 ================= */

  function openSearch() {
    const book = activeBook();
    if (!book) { toast('先选一本书'); return; }

    const wrap = document.createElement('div');
    const input = document.createElement('input');
    input.className = 'field';
    input.placeholder = '在当前这本书里搜索…';
    input.value = query;
    const list = document.createElement('ul');
    list.className = 'results';
    wrap.appendChild(input);
    wrap.appendChild(list);

    const chapters = splitChapters(book.text);
    const offsets = chapterOffsets(chapters);

    const run = () => {
      const q = input.value.trim();
      list.innerHTML = '';
      if (!q) return;

      const hits = [];
      chapters.forEach((ch, ci) => {
        const text = ch.lines.join('\n');
        let from = 0;
        while (hits.length < 60) {
          const idx = text.toLowerCase().indexOf(q.toLowerCase(), from);
          if (idx === -1) break;
          hits.push({ chapterIdx: ci, title: ch.title, text: text, idx: idx });
          from = idx + q.length;
        }
      });

      if (!hits.length) {
        const li = document.createElement('li');
        li.textContent = '没有找到「' + q + '」';
        li.style.cssText = 'padding:12px;color:var(--muted);font-size:12.5px';
        list.appendChild(li);
        return;
      }

      hits.forEach((hit) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'result';

        const head = document.createElement('b');
        head.textContent = '第 ' + (hit.chapterIdx + 1) + ' 章 · ' + hit.title;
        btn.appendChild(head);

        const start = Math.max(0, hit.idx - 30);
        const end = Math.min(hit.text.length, hit.idx + q.length + 40);
        const before = (start > 0 ? '…' : '') + hit.text.slice(start, hit.idx);
        const mid = hit.text.substr(hit.idx, q.length);
        const after = hit.text.slice(hit.idx + q.length, end) + (end < hit.text.length ? '…' : '');
        btn.appendChild(document.createTextNode(before.replace(/\n/g, ' ')));
        const mark = document.createElement('mark');
        mark.textContent = mid;
        btn.appendChild(mark);
        btn.appendChild(document.createTextNode(after.replace(/\n/g, ' ')));

        btn.addEventListener('click', () => {
          query = q;
          book.chapterIndex = hit.chapterIdx;
          saveState();
          closeDialog();
          renderReader();
          renderShelf();
          $('#stage').scrollTop = 0;
        });

        li.appendChild(btn);
        list.appendChild(li);
      });
    };

    input.addEventListener('input', run);
    openDialog({
      title: '全文搜索',
      body: wrap,
      foot: [{ label: '清除高亮', cls: 'btn', onClick: () => { query = ''; renderReader(); closeDialog(); } }],
      onOpen: () => { run(); input.focus(); }
    });
  }

  /* ================= 目录 ================= */

  function openToc() {
    const book = activeBook();
    if (!book) { toast('先选一本书'); return; }
    const chapters = splitChapters(book.text);

    const list = document.createElement('ul');
    list.className = 'results';

    chapters.forEach((ch, i) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'result' + (i === book.chapterIndex ? ' current' : '');

      const head = document.createElement('b');
      head.textContent = '第 ' + (i + 1) + ' 章 · ' + countChars(ch.lines.join('')) + ' 字';
      btn.appendChild(head);
      btn.appendChild(document.createTextNode(ch.title));

      btn.addEventListener('click', () => {
        book.chapterIndex = i;
        saveState();
        closeDialog();
        renderReader();
        renderShelf();
        $('#stage').scrollTop = 0;
      });

      li.appendChild(btn);
      list.appendChild(li);
    });

    openDialog({ title: '目录 · 共 ' + chapters.length + ' 章', body: list });
  }

  /* ================= 阅读设置 ================= */

  function openSettings() {
    const prefs = state.prefs;
    const body = document.createElement('div');

    const makeSeg = (label, options, current, onPick) => {
      const row = document.createElement('div');
      row.className = 'setting';
      const name = document.createElement('span');
      name.textContent = label;
      const seg = document.createElement('div');
      seg.className = 'seg';
      options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = opt.label;
        if (opt.value === current) btn.classList.add('on');
        btn.addEventListener('click', () => {
          Array.from(seg.children).forEach((c) => c.classList.remove('on'));
          btn.classList.add('on');
          onPick(opt.value);
          applyPrefs();
        });
        seg.appendChild(btn);
      });
      row.appendChild(name);
      row.appendChild(seg);
      return row;
    };

    body.appendChild(makeSeg('字号', [
      { label: 'A', value: 15 }, { label: 'A', value: 17 },
      { label: 'A', value: 19 }, { label: 'A', value: 22 }
    ], prefs.fontSize, (v) => { prefs.fontSize = v; saveState(); }));

    body.appendChild(makeSeg('行距', [
      { label: '紧', value: 1.6 }, { label: '标准', value: 1.9 }, { label: '松', value: 2.3 }
    ], prefs.lineHeight, (v) => { prefs.lineHeight = v; saveState(); }));

    body.appendChild(makeSeg('主题', [
      { label: '日间', value: 'day' }, { label: '护眼', value: 'sepia' }, { label: '夜间', value: 'night' }
    ], prefs.theme, (v) => { prefs.theme = v; saveState(); }));

    body.appendChild(makeSeg('版心', [
      { label: '窄', value: 'narrow' }, { label: '标准', value: 'normal' }, { label: '宽', value: 'wide' }
    ], prefs.width, (v) => { prefs.width = v; saveState(); }));

    openDialog({ title: '阅读设置', body: body });
  }

  /* ================= 粘贴文本 ================= */

  function openPaste() {
    const wrap = document.createElement('div');
    const nameInput = document.createElement('input');
    nameInput.className = 'field';
    nameInput.placeholder = '标题（可留空）';
    nameInput.style.marginBottom = '10px';
    const area = document.createElement('textarea');
    area.className = 'field';
    area.placeholder = '把想读的文字粘贴到这里…';
    wrap.appendChild(nameInput);
    wrap.appendChild(area);

    openDialog({
      title: '粘贴文本',
      body: wrap,
      foot: [
        { label: '取消', cls: 'btn', onClick: closeDialog },
        {
          label: '加入书架', cls: 'btn primary', onClick: () => {
            const text = area.value.trim();
            if (!text) { toast('还没粘贴内容'); return; }
            addBook(nameInput.value.trim() || '粘贴的文本', text, '粘贴');
            closeDialog();
            toast('已加入书架');
          }
        }
      ],
      onOpen: () => area.focus()
    });
  }

  /* ================= 事件绑定 ================= */

  function bind() {
    $('#importBtn').addEventListener('click', () => $('#fileInput').click());
    $('#emptyImport').addEventListener('click', () => $('#fileInput').click());
    $('#pasteBtn').addEventListener('click', openPaste);
    $('#emptyPaste').addEventListener('click', openPaste);
    $('#searchBtn').addEventListener('click', openSearch);
    $('#settingsBtn').addEventListener('click', openSettings);
    $('#menuBtn').addEventListener('click', () => $('#shelf').classList.toggle('open'));

    $('#themeBtn').addEventListener('click', () => {
      const order = ['day', 'sepia', 'night'];
      const i = order.indexOf(state.prefs.theme);
      state.prefs.theme = order[(i + 1) % order.length];
      saveState();
      applyPrefs();
    });

    $('#prevBtn').addEventListener('click', () => goChapter(-1));
    $('#nextBtn').addEventListener('click', () => goChapter(1));
    $('#tocBtn').addEventListener('click', openToc);

    $('#fileInput').addEventListener('change', (e) => {
      handleFiles(e.target.files);
      e.target.value = '';
    });

    // 拖拽导入
    const stage = $('#stage');
    ['dragenter', 'dragover'].forEach((evt) => {
      stage.addEventListener(evt, (e) => {
        e.preventDefault();
        $('#empty').classList.add('dragging');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      stage.addEventListener(evt, (e) => {
        e.preventDefault();
        $('#empty').classList.remove('dragging');
      });
    });
    stage.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });

    // 弹层点击空白关闭
    $('#overlay').addEventListener('click', (e) => {
      if (e.target === $('#overlay')) closeDialog();
    });

    // 键盘
    document.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
      if (e.key === 'Escape') { closeDialog(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openSearch();
        return;
      }
      if (typing) return;
      if (e.key === 'ArrowLeft') goChapter(-1);
      if (e.key === 'ArrowRight') goChapter(1);
    });
  }

  /* ================= 启动 ================= */

  loadState();
  bind();
  renderAll();

  // 首次使用给一段示例文字，避免打开是空白
  if (!state.books.length) {
    const demo = [
      '第一章　开始',
      '',
      '这是「一页」的示例文档。你可以直接在这里读，也可以点左上角的「导入文件」换成自己的 txt 或 md。',
      '',
      '打开一个文件后，它会记住你读到第几章，下次回来接着读。',
      '',
      '第二章　能做什么',
      '',
      '自动分章：文件名里的「第X章」「Chapter N」会被识别成章节，生成目录。',
      '',
      '搜索正文：按 Ctrl+F 或点右上角放大镜，输入关键词，点结果直接跳到那一段并高亮。',
      '',
      '阅读设置：右上角的 Aa 可以调字号、行距、主题和版心宽度；旁边那个半圆按钮一键切换日间 / 护眼 / 夜间。',
      '',
      '第三章　说明',
      '',
      '所有解析都在你的浏览器里完成，文件不会上传到任何服务器。书架数据保存在本机 localStorage，清空浏览器数据会一起清掉。'
    ].join('\n');
    addBook('开始阅读', demo, '示例');
  } else {
    renderAll();
  }

  // 调试用：在控制台可以 window.__yiyue.openToc() 试各种弹层
  window.__yiyue = { openToc, openSearch, openSettings, openPaste, state, renderAll };
})();
