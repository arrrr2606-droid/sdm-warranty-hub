// Универсальный слой хранения: работает и с локальным Node.js сервером, и напрямую с приватным GitHub-репозиторием (для GitHub Pages)
import { parseEpsmText } from './epsm_parser.js';

const CFG_KEY = 'sdm_gh_storage_cfg_v1';
const DEFAULT_OWNER = 'arrrr2606-droid';
const DEFAULT_DATA_REPO = 'sdm-warranty-data';

export const IS_CLOUD_MODE = !['127.0.0.1', 'localhost'].includes(window.location.hostname);

export function getCloudConfig() {
  // Автоподхват ключа из ссылки-приглашения (#key=...) с мгновенной очисткой адресной строки
  if (IS_CLOUD_MODE && window.location.hash && window.location.hash.includes('key=')) {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const key = params.get('key');
    const owner = params.get('owner') || DEFAULT_OWNER;
    const repo = params.get('repo') || DEFAULT_DATA_REPO;
    if (key) {
      setCloudConfig({ owner, repo, token: key });
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { owner: DEFAULT_OWNER, repo: DEFAULT_DATA_REPO, token: '' };
}

export function buildInviteLink() {
  const cfg = getCloudConfig();
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#key=${encodeURIComponent(cfg.token)}`;
}

export function setCloudConfig(cfg) {
  localStorage.setItem(CFG_KEY, JSON.stringify({
    owner: (cfg.owner || DEFAULT_OWNER).trim(),
    repo: (cfg.repo || DEFAULT_DATA_REPO).trim(),
    token: (cfg.token || '').trim()
  }));
}

export function clearCloudToken() {
  const cfg = getCloudConfig();
  cfg.token = '';
  setCloudConfig(cfg);
}

// UTF-8 safe base64 encode/decode for GitHub Contents API
function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64Utf8(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

let cachedSha = null;
let cachedDb = null;

async function ghFetch(apiPath, options = {}) {
  const cfg = getCloudConfig();
  if (!cfg.token) throw new Error('AUTH_REQUIRED');
  const url = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}${apiPath}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {})
    }
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('Неверный ключ доступа GitHub или недостаточно прав (нужно право Contents: Read & Write для репозитория данных).');
  }
  return res;
}

function createEmptyDb() {
  return {
    settings: {
      dealerName: 'ООО «АЛЬФА МАШИНЕРИ»',
      dealerShort: 'АЛЬФА МАШИНЕРИ',
      director: '',
      inn: '',
      kpp: '',
      legalAddress: '',
      postAddress: '',
      phone: '',
      email: '',
      dealerContractNo: '25-26/ДД от 07.09.2026 г.',
      serviceContractNo: '',
      serviceCenterClass: 'Класс B',
      centers: [
        { id: 'ufa', name: 'ДЦ г. Уфа', address: 'г. Уфа', region: 'Республика Башкортостан' },
        { id: 'kazan', name: 'ДЦ г. Казань', address: 'г. Казань', region: 'Республика Татарстан' }
      ],
      serviceHead: '',
      warrantyEngineer: '',
      accountant: '',
      erpUrl: 'https://web1c.umg-sdm.com/erp24/ru/',
      ymzUrl: 'http://www.ymzmotor.ru',
      telegramBotToken: '',
      telegramChatId: ''
    },
    claims: [],
    commissionings: [],
    defectiveParts: [],
    reports: [],
    subsidies: []
  };
}

async function readCloudDb() {
  const cfg = getCloudConfig();
  if (cfg.token.startsWith('github_pat_') && cfg.token.length < 80) {
    throw new Error(`Токен скопирован не полностью (${cfg.token.length} симв., а должно быть ~93). Нажмите на GitHub кнопку «Regenerate token» и скопируйте его через иконку копирования (два квадратика).`);
  }
  // Проверяем доступ к самому репозиторию до чтения файла
  const repoCheck = await ghFetch('');
  if (repoCheck.status === 404) {
    throw new Error(`Токен не видит приватный репозиторий ${cfg.owner}/${cfg.repo}. Проверьте в настройках токена: 1) выбран именно «${cfg.repo}» (с замочком); 2) добавлено разрешение «Содержимое (Contents): Чтение и запись»; 3) нажата кнопка «Обновить».`);
  }
  const res = await ghFetch(`/contents/db.json?t=${Date.now()}`);
  if (res.status === 404) {
    const empty = createEmptyDb();
    cachedSha = null;
    cachedDb = empty;
    await writeCloudDb(empty, 'Initialize db.json');
    return empty;
  }
  if (!res.ok) throw new Error(`Ошибка чтения GitHub (${res.status}): ${await res.text()}`);
  const json = await res.json();
  cachedSha = json.sha;
  const parsed = JSON.parse(fromBase64Utf8(json.content));
  if (!parsed.subsidies) parsed.subsidies = [];
  cachedDb = parsed;
  return parsed;
}

async function writeCloudDb(db, message = 'Update warranty data') {
  // Re-fetch latest SHA before write to avoid conflicts
  const check = await ghFetch(`/contents/db.json?t=${Date.now()}`);
  if (check.ok) {
    const j = await check.json();
    cachedSha = j.sha;
  }
  const body = {
    message,
    content: toBase64Utf8(JSON.stringify(db, null, 2)),
    ...(cachedSha ? { sha: cachedSha } : {})
  };
  const res = await ghFetch('/contents/db.json', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`Ошибка сохранения в GitHub (${res.status}): ${await res.text()}`);
  const saved = await res.json();
  cachedSha = saved.content?.sha || cachedSha;
  cachedDb = db;
  return db;
}

// Compress image in browser (max 1280px, JPEG 0.78) to keep repo fast & light
function compressImageDataUrl(dataUrl, maxDim = 1280, quality = 0.78) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

// Browser-side PDF text extraction using pdf.js (loaded from CDN in cloud mode)
async function extractPdfTextInBrowser(dataUrl) {
  const b64 = dataUrl.split(',')[1];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  const pdfjs = window.pdfjsLib;
  if (!pdfjs) throw new Error('Библиотека pdf.js не загружена — проверьте интернет.');
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';

  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  let fullText = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let lastY = null;
    let line = '';
    for (const item of content.items) {
      const y = item.transform ? Math.round(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        fullText += line.trim() + '\n';
        line = '';
      }
      line += (item.str || '') + ' ';
      lastY = y;
    }
    if (line.trim()) fullText += line.trim() + '\n';
  }
  return fullText;
}

// Upload binary/base64 file to private GitHub repo (uploads/...)
async function uploadFileToGithub(base64Raw, filename) {
  const safe = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const path = `uploads/${safe}`;
  const res = await ghFetch(`/contents/${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `Upload ${safe}`,
      content: base64Raw
    })
  });
  if (!res.ok) throw new Error(`Не удалось загрузить файл в GitHub (${res.status})`);
  return `gh://${path}`;
}

// Resolve gh:// private assets into blob/data URLs for <img> and download links
const assetCache = new Map();
export async function resolveAssetUrl(url) {
  if (!url || !url.startsWith('gh://')) return url;
  if (assetCache.has(url)) return assetCache.get(url);
  const path = url.slice(5);
  const res = await ghFetch(`/contents/${path}`);
  if (!res.ok) return '';
  const j = await res.json();
  const ext = path.split('.').pop().toLowerCase();
  const mime = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'xml' ? 'application/xml' : 'image/jpeg';
  const dataUrl = `data:${mime};base64,${(j.content || '').replace(/\s/g, '')}`;
  assetCache.set(url, dataUrl);
  return dataUrl;
}

function genId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

// Unified API matching server.mjs endpoints
export async function apiRequest(url, method = 'GET', body = null) {
  if (!IS_CLOUD_MODE) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  // CLOUD MODE (GitHub API)
  if (url === '/api/state' && method === 'GET') {
    return readCloudDb();
  }

  if (url === '/api/settings' && method === 'PUT') {
    const db = cachedDb ? structuredClone(cachedDb) : await readCloudDb();
    db.settings = { ...db.settings, ...body };
    await writeCloudDb(db, 'Update dealer settings');
    return db.settings;
  }

  if (url === '/api/clear-all' && method === 'POST') {
    const db = cachedDb ? structuredClone(cachedDb) : await readCloudDb();
    db.claims = [];
    db.commissionings = [];
    db.defectiveParts = [];
    db.reports = [];
    db.subsidies = [];
    await writeCloudDb(db, 'Clear all records');
    return { ok: true };
  }

  if (url === '/api/upload' && method === 'POST') {
    const compressed = await compressImageDataUrl(body.dataUrl);
    const b64 = compressed.split(',')[1];
    const ghUrl = await uploadFileToGithub(b64, (body.filename || 'photo.jpg').replace(/\.[^.]+$/, '.jpg'));
    // Also cache immediately for instant preview
    assetCache.set(ghUrl, compressed);
    return { url: compressed, storageRef: ghUrl, originalName: body.filename || 'photo.jpg' };
  }

  if (url === '/api/parse-epsm' && method === 'POST') {
    const { dataUrl, filename } = body;
    const isXml = /\.xml$/i.test(filename || '') || /^data:[^;]*xml/i.test(dataUrl || '');
    const isPdf = /\.pdf$/i.test(filename || '') || /^data:application\/pdf/i.test(dataUrl || '');
    let text = '';
    if (isXml) {
      text = fromBase64Utf8(dataUrl.split(',')[1]);
    } else if (isPdf) {
      text = await extractPdfTextInBrowser(dataUrl);
    } else {
      throw new Error('В облачном режиме на GitHub Pages поддерживаются текстовые PDF-выписки elpts.ru и XML. Для фото-сканов используйте локальный запуск.');
    }
    const parsed = parseEpsmText(text, isXml);
    let fileUrl = '';
    try {
      fileUrl = await uploadFileToGithub(dataUrl.split(',')[1], filename || 'epsm.pdf');
    } catch { /* non-fatal if file is huge */ }
    return { ...parsed, fileUrl, filename: filename || 'epsm.pdf' };
  }

  // Collections CRUD
  const collections = {
    '/api/claims': 'claims',
    '/api/commissionings': 'commissionings',
    '/api/parts': 'defectiveParts',
    '/api/reports': 'reports',
    '/api/subsidies': 'subsidies'
  };

  for (const [base, key] of Object.entries(collections)) {
    if (url === base && method === 'POST') {
      const db = cachedDb ? structuredClone(cachedDb) : await readCloudDb();
      const item = { id: genId(key.slice(0, 3)), ...body };
      db[key].unshift(item);
      await writeCloudDb(db, `Add ${key} ${item.id}`);
      return item;
    }
    if (url.startsWith(base + '/')) {
      const id = decodeURIComponent(url.slice(base.length + 1));
      const db = cachedDb ? structuredClone(cachedDb) : await readCloudDb();
      const idx = db[key].findIndex(x => x.id === id);
      if (idx === -1) throw new Error('Not found');
      if (method === 'PUT') {
        db[key][idx] = { ...db[key][idx], ...body, id };
        await writeCloudDb(db, `Update ${key} ${id}`);
        return db[key][idx];
      }
      if (method === 'DELETE') {
        db[key].splice(idx, 1);
        await writeCloudDb(db, `Delete ${key} ${id}`);
        return { ok: true };
      }
    }
  }

  throw new Error(`Unsupported route: ${method} ${url}`);
}

export function download1cCsv(db) {
  const rows = [
    ['Тип', '№ ERP', '№ Документа', 'Дата', 'Завод', 'Модель', 'Зав. №', 'Клиент', 'Статус', 'Сумма возмещения (руб)']
  ];
  for (const r of db.reports || []) {
    for (const it of r.items || []) {
      rows.push([
        'Отчет 4.6',
        it.erpNumber || '',
        it.docNumber || '',
        it.docDate || '',
        it.plant || r.plant || '',
        it.model || '',
        it.serialNumber || '',
        r.periodLabel || '',
        r.paidAt ? 'Оплачено' : 'Ожидает оплаты',
        String(it.amount || 0)
      ]);
    }
  }
  const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sdm-warranty-1c-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
