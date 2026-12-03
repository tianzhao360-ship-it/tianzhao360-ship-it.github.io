/* 静读 · 本地书库 IndexedDB 存储 + 纯离线 TXT / EPUB 解析器（零外部依赖） */
(function (global) {
  'use strict';

  const DB_NAME = 'jingdu_books_v1';
  const STORE = 'books';
  const COVER_THEMES = [
    'linear-gradient(158deg, #3c5449 0%, #24352d 100%)', // 墨松
    'linear-gradient(158deg, #354b63 0%, #1f2e3f 100%)', // 靛蓝
    'linear-gradient(158deg, #6b4e3d 0%, #442f23 100%)', // 栗褐
    'linear-gradient(158deg, #4f465c 0%, #2f2938 100%)', // 黛紫
    'linear-gradient(158deg, #525952 0%, #313631 100%)'  // 石青
  ];

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'bookId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function listLocalBooks() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result || []).map((b) => ({
          bookId: b.bookId,
          title: b.title,
          author: b.author || '本地导入',
          format: b.format,
          coverBg: b.coverBg,
          addedAt: b.addedAt,
          totalArticles: b.articles.length,
          totalChars: b.totalChars
        }));
        list.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function getLocalBook(bookId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(bookId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveLocalBook(book) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(book);
      tx.oncomplete = () => resolve(book);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteLocalBook(bookId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function decodeTextBuffer(buf) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch (_) {
      try {
        return new TextDecoder('gb18030').decode(buf);
      } catch (__) {
        return new TextDecoder('utf-8').decode(buf);
      }
    }
  }

  function buildBookRecord(title, author, format, rawChapters) {
    const bookId = 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    const articles = [];
    let totalChars = 0;

    rawChapters.forEach((ch, idx) => {
      const paras = (ch.paras || []).map((p) => (typeof p === 'string' ? p.trim() : p)).filter(Boolean);
      if (!paras.length) return;
      const chars = paras.reduce((s, p) => s + (typeof p === 'string' ? p.length : (p.c || '').length), 0);
      totalChars += chars;
      articles.push({
        id: 'c-' + String(articles.length + 1).padStart(4, '0'),
        vol: 1,
        title: (ch.title || `第 ${idx + 1} 章`).trim(),
        date: '',
        year: null,
        sub: '',
        intro: '',
        paras,
        notes: {},
        src: '',
        chars,
        mins: Math.max(1, Math.round(chars / 420))
      });
    });

    if (!articles.length) {
      throw new Error('未能从文件中提取到有效正文内容');
    }

    const coverBg = COVER_THEMES[Math.floor(Math.random() * COVER_THEMES.length)];
    return {
      bookId,
      title: title.trim() || '未命名书籍',
      author: (author || '本地导入').trim(),
      format,
      coverBg,
      addedAt: Date.now(),
      totalArticles: articles.length,
      totalChars,
      articles
    };
  }

  /* ---------- TXT 智能分章 ---------- */
  function parseTxtBook(buffer, filename) {
    const text = decodeTextBuffer(buffer).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const chapRe = /^(?:第[零一二三四五六七八九十百千万两\d]{1,8}[章节卷回部集篇幕](?:[\s：:·、.—-].{0,42})?|Chapter\s+\d+.*|序[言章]?|前言|引子|楔子|尾声|后记|番外.{0,24})$/i;

    const chapters = [];
    let curTitle = '正文';
    let curParas = [];

    for (const raw of lines) {
      const s = raw.replace(/\u3000/g, ' ').trim();
      if (!s) continue;
      if (s.length <= 46 && chapRe.test(s)) {
        if (curParas.length) {
          chapters.push({ title: curTitle, paras: curParas });
          curParas = [];
        }
        curTitle = s;
      } else {
        curParas.push(s);
      }
    }
    if (curParas.length) {
      chapters.push({ title: curTitle, paras: curParas });
    }

    // 若整本没有章节标题，则按约 4000 字自动切片，保证阅读流畅
    let finalChapters = chapters;
    if (chapters.length === 1 && chapters[0].paras.length > 40) {
      finalChapters = [];
      let buf = [];
      let len = 0;
      let sec = 1;
      for (const p of chapters[0].paras) {
        buf.push(p);
        len += p.length;
        if (len >= 4000) {
          finalChapters.push({ title: `第 ${sec++} 节`, paras: buf });
          buf = [];
          len = 0;
        }
      }
      if (buf.length) {
        finalChapters.push({ title: `第 ${sec} 节`, paras: buf });
      }
    }

    const baseTitle = filename.replace(/\.txt$/i, '');
    return buildBookRecord(baseTitle, 'TXT 本地导入', 'TXT', finalChapters);
  }

  /* ---------- 零依赖原生 ZIP / EPUB 解析 ---------- */
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器版本不支持原生解压，请先转成 TXT 导入');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }

  function parseZipIndex(buf) {
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    // 从末尾向前查找 EOCD 签名 0x06054b50
    let eocd = -1;
    const minPos = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('EPUB 文件结构无效（未找到 ZIP 目录）');

    const totalEntries = view.getUint16(eocd + 10, true);
    let ptr = view.getUint32(eocd + 16, true);
    const entries = new Map();
    const td = new TextDecoder('utf-8');

    for (let i = 0; i < totalEntries; i++) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localOffset = view.getUint32(ptr + 42, true);
      const name = td.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      entries.set(name, { method, compSize, localOffset });
      ptr += 46 + nameLen + extraLen + commentLen;
    }

    async function readEntry(path) {
      const clean = path.replace(/^\/+/, '');
      const ent = entries.get(clean) || entries.get(decodeURIComponent(clean));
      if (!ent) return null;
      const lo = ent.localOffset;
      const lNameLen = view.getUint16(lo + 26, true);
      const lExtraLen = view.getUint16(lo + 28, true);
      const dataStart = lo + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + ent.compSize);
      if (ent.method === 0) return slice;
      if (ent.method === 8) return await inflateRaw(slice);
      throw new Error('不支持的 EPUB 压缩方式: ' + ent.method);
    }

    return { entries, readEntry };
  }

  function resolveRelPath(baseDir, href) {
    const cleanHref = href.split('#')[0];
    const parts = (baseDir ? baseDir + '/' + cleanHref : cleanHref).split('/');
    const stack = [];
    for (const p of parts) {
      if (!p || p === '.') continue;
      if (p === '..') stack.pop();
      else stack.push(p);
    }
    return stack.join('/');
  }

  async function parseEpubBook(buffer, filename) {
    const zip = parseZipIndex(buffer);
    const parser = new DOMParser();
    const td = new TextDecoder('utf-8');

    const contBytes = await zip.readEntry('META-INF/container.xml');
    if (!contBytes) throw new Error('EPUB 缺少 container.xml');
    const contDoc = parser.parseFromString(td.decode(contBytes), 'application/xml');
    const rootfile = contDoc.querySelector('rootfile');
    const opfPath = rootfile && rootfile.getAttribute('full-path');
    if (!opfPath) throw new Error('EPUB 缺少 OPF 目录清单');

    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
    const opfBytes = await zip.readEntry(opfPath);
    if (!opfBytes) throw new Error('无法读取 OPF 文件');
    const opfDoc = parser.parseFromString(td.decode(opfBytes), 'application/xml');

    const metaTitle = opfDoc.querySelector('title')?.textContent?.trim() || filename.replace(/\.epub$/i, '');
    const metaAuthor = opfDoc.querySelector('creator')?.textContent?.trim() || 'EPUB 电子书';

    const manifest = new Map();
    let ncxHref = '';
    let navHref = '';
    opfDoc.querySelectorAll('manifest > item').forEach((it) => {
      const id = it.getAttribute('id');
      const href = it.getAttribute('href');
      const media = it.getAttribute('media-type') || '';
      const props = it.getAttribute('properties') || '';
      if (id && href) manifest.set(id, { href, media });
      if (media.includes('dtbncx') || href?.endsWith('.ncx')) ncxHref = href;
      if (props.split(/\s+/).includes('nav')) navHref = href;
    });

    // 读取目录映射（路径 -> 章节名）
    const tocTitles = new Map();
    if (navHref) {
      const nb = await zip.readEntry(resolveRelPath(opfDir, navHref));
      if (nb) {
        const navDir = resolveRelPath(opfDir, navHref);
        const navBase = navDir.includes('/') ? navDir.slice(0, navDir.lastIndexOf('/')) : '';
        const navDoc = parser.parseFromString(td.decode(nb), 'text/html');
        navDoc.querySelectorAll('nav a[href]').forEach((a) => {
          const full = resolveRelPath(navBase, a.getAttribute('href'));
          const txt = a.textContent.trim();
          if (full && txt && !tocTitles.has(full)) tocTitles.set(full, txt);
        });
      }
    }
    if (!tocTitles.size && ncxHref) {
      const ncxFull = resolveRelPath(opfDir, ncxHref);
      const ncxBase = ncxFull.includes('/') ? ncxFull.slice(0, ncxFull.lastIndexOf('/')) : '';
      const nb = await zip.readEntry(ncxFull);
      if (nb) {
        const ncxDoc = parser.parseFromString(td.decode(nb), 'application/xml');
        ncxDoc.querySelectorAll('navPoint').forEach((np) => {
          const label = np.querySelector('navLabel > text')?.textContent?.trim();
          const src = np.querySelector('content')?.getAttribute('src');
          if (label && src) {
            const full = resolveRelPath(ncxBase, src);
            if (!tocTitles.has(full)) tocTitles.set(full, label);
          }
        });
      }
    }

    const chapters = [];
    const spineItems = Array.from(opfDoc.querySelectorAll('spine > itemref'));
    for (const ref of spineItems) {
      const idref = ref.getAttribute('idref');
      const item = manifest.get(idref);
      if (!item) continue;
      const fullPath = resolveRelPath(opfDir, item.href);
      const chBytes = await zip.readEntry(fullPath);
      if (!chBytes) continue;

      const doc = parser.parseFromString(td.decode(chBytes), 'text/html');
      doc.querySelectorAll('script, style, svg, nav').forEach((el) => el.remove());

      const heading = doc.querySelector('h1, h2, h3')?.textContent?.trim() || '';
      const chTitle = tocTitles.get(fullPath) || heading || `第 ${chapters.length + 1} 节`;

      const paras = [];
      const blocks = doc.querySelectorAll('p, h1, h2, h3, h4, li, blockquote');
      if (blocks.length) {
        blocks.forEach((el) => {
          const t = el.textContent.replace(/\s+/g, ' ').trim();
          if (!t) return;
          if (/^H[1-4]$/.test(el.tagName)) {
            if (t !== chTitle) paras.push({ t: 'h', c: t });
          } else {
            paras.push(t);
          }
        });
      } else {
        const fallback = (doc.body?.textContent || '').split('\n').map((s) => s.trim()).filter(Boolean);
        paras.push(...fallback);
      }

      if (paras.length) {
        chapters.push({ title: chTitle, paras });
      }
    }

    return buildBookRecord(metaTitle, metaAuthor, 'EPUB', chapters);
  }

  async function importBookFile(file) {
    const name = file.name || '未命名书籍';
    const buf = await file.arrayBuffer();
    const book = /\.epub$/i.test(name)
      ? await parseEpubBook(buf, name)
      : parseTxtBook(buf, name);
    await saveLocalBook(book);
    return book;
  }

  global.JingduDB = {
    listLocalBooks,
    getLocalBook,
    deleteLocalBook,
    importBookFile
  };
})(window);
