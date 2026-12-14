import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseEpsmText } from './epsm_parser.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '127.0.0.1';
const AUTH_USER = process.env.AUTH_USER || 'admin';
const AUTH_PASS = process.env.AUTH_PASS || '';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const EXTRACT_BIN = path.join(__dirname, 'scripts', 'extract_pdf');
const DB_PATH = path.join(DATA_DIR, 'db.json');

function checkAuth(req, res) {
  if (!AUTH_PASS) return true;
  const header = req.headers.authorization || '';
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf-8');
    const sep = decoded.indexOf(':');
    const user = sep >= 0 ? decoded.slice(0, sep) : '';
    const pass = sep >= 0 ? decoded.slice(sep + 1) : '';
    if (user === AUTH_USER && pass === AUTH_PASS) return true;
  }
  res.writeHead(401, {
    'WWW-Authenticate': 'Basic realm="SDM Warranty Hub (ALFA MACHINERY)"',
    'Content-Type': 'text/plain; charset=utf-8'
  });
  res.end('Требуется авторизация');
  return false;
}

async function extractTextCrossPlatform(fullPath, ext) {
  // 1. macOS native PDFKit + Vision OCR
  if (process.platform === 'darwin' && fs.existsSync(EXTRACT_BIN)) {
    const { stdout } = await execFileAsync(EXTRACT_BIN, [fullPath], { maxBuffer: 10 * 1024 * 1024 });
    return stdout;
  }
  // 2. Linux / Docker: pdftotext (poppler-utils) + tesseract fallback
  if (ext === '.pdf') {
    try {
      const { stdout } = await execFileAsync('pdftotext', ['-layout', fullPath, '-'], { maxBuffer: 10 * 1024 * 1024 });
      if (stdout.trim().length >= 50) return stdout;
    } catch { /* fallback to OCR */ }
    // Convert PDF pages to PNG and OCR with tesseract
    const tmpPrefix = `${fullPath}-page`;
    await execFileAsync('pdftoppm', ['-png', '-r', '200', '-f', '1', '-l', '3', fullPath, tmpPrefix]);
    const dir = path.dirname(fullPath);
    const base = path.basename(tmpPrefix);
    const pages = fs.readdirSync(dir).filter(f => f.startsWith(base) && f.endsWith('.png')).sort();
    let ocr = '';
    for (const pg of pages) {
      const pPath = path.join(dir, pg);
      try {
        const { stdout } = await execFileAsync('tesseract', [pPath, 'stdout', '-l', 'rus+eng'], { maxBuffer: 10 * 1024 * 1024 });
        ocr += stdout + '\n';
      } finally {
        fs.rmSync(pPath, { force: true });
      }
    }
    return ocr;
  }
  // Image OCR on Linux
  const { stdout } = await execFileAsync('tesseract', [fullPath, 'stdout', '-l', 'rus+eng'], { maxBuffer: 10 * 1024 * 1024 });
  return stdout;
}

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function todayISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function nowISO(offsetHours = 0) {
  const d = new Date(Date.now() + offsetHours * 3600 * 1000);
  return d.toISOString();
}

function createInitialDb() {
  return {
    settings: {
      dealerName: 'ООО «Дилер UMG»',
      dealerShort: 'Дилер UMG',
      director: 'Генеральный директор',
      inn: '',
      kpp: '',
      legalAddress: '',
      postAddress: '',
      phone: '',
      email: '',
      dealerContractNo: '',
      serviceContractNo: '',
      serviceContractDate: '',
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
    claims: [
      {
        id: 'clm-001',
        erpNumber: 'ERP-2026-1482',
        status: 'repair_done',
        centerId: 'ufa',
        plant: 'ЗАО «ЧСДМ»',
        model: 'Автогрейдер ДЗ-98В',
        serialNumber: 'ДЗ98-26-0412',
        engineModel: 'ЯМЗ-238НД3',
        engineSerial: 'N0482911',
        isYmz: false,
        manufactureDate: '2026-06-10',
        commissioningDate: '2026-09-25',
        motohours: 420,
        clientName: 'АО «Башкиравтодор»',
        clientAddress: 'Республика Башкортостан, г. Стерлитамак, ул. Промышленная, 14',
        clientContact: 'Сафин Р.И.',
        clientPhone: '+7 917 400-11-22',
        operatorName: 'Галиев М.Т.',
        defectDescription: 'Течь рабочей жидкости по штоку гидроцилиндра подвески отвала, падение давления в гидроконтуре.',
        defectCircumstances: 'при работе',
        claimReceivedAt: nowISO(-96),
        erpRegisteredAt: nowISO(-80),
        sdmApprovedAt: nowISO(-60),
        partsReceivedAt: todayISO(-3),
        repairCompletedAt: todayISO(-2),
        avrUploadedAt: '',
        calcUploadedAt: '',
        calcApprovedAt: '',
        avrNumber: 'АВР-26/014',
        executors: 'Николаев С.П., Закиров А.Р.',
        partsSource: 'дилера',
        conclusions: 'Работы выполнены в полном объеме, претензий нет, работоспособность техники подтверждается.',
        workType: 'warranty',
        includeDiagHour: true,
        works: [
          { code: '23', name: 'Снятие гидроцилиндра подвески', hours: 0.9 },
          { code: '23', name: 'Замена уплотнений гидроцилиндра с частичной его разборкой', hours: 1.5 },
          { code: '23', name: 'Монтаж гидроцилиндра подвески', hours: 1.1 }
        ],
        parts: [
          { catalogNo: 'ДЗ-98.43.01.000-РК', name: 'Ремкомплект уплотнений гидроцилиндра подвески', qty: 1, price: 6800, docNo: 'УПД № 412 от 09.12.2026' },
          { catalogNo: 'МГЕ-46В', name: 'Масло гидравлическое МГЕ-46В (долив), л', qty: 20, price: 310, docNo: 'УПД № 412 от 09.12.2026' }
        ],
        travel: {
          vehicleType: 'van',
          route: 'г. Уфа – г. Стерлитамак – г. Уфа (по Яндекс Картам)',
          distanceKm: 260,
          tripsCount: 1,
          perDiemPeople: 2,
          perDiemDays: 1,
          perDiemRate: 1200,
          hotelPeople: 0,
          hotelDays: 0,
          hotelRate: 0,
          deliveryCost: 0,
          deliveryDoc: ''
        },
        photos: {}
      },
      {
        id: 'clm-002',
        erpNumber: '',
        status: 'new',
        centerId: 'kazan',
        plant: 'ЗАО «Тверской экскаватор»',
        model: 'Экскаватор-погрузчик TLB 825',
        serialNumber: 'TLB825-26-0198',
        engineModel: 'ЯМЗ-534',
        engineSerial: 'R0192844',
        isYmz: true,
        manufactureDate: '2026-07-05',
        commissioningDate: '2026-10-12',
        motohours: 285,
        clientName: 'ООО «ТатСпецСтрой»',
        clientAddress: 'Республика Татарстан, г. Набережные Челны, пр. КАМАЗа, 22',
        clientContact: 'Мухаметшин И.Ф.',
        clientPhone: '+7 987 222-33-44',
        operatorName: 'Валиев Р.Р.',
        defectDescription: 'Потеря мощности ДВС, ошибка давления топлива на панели приборов, подозрение на отказ ТНВД.',
        defectCircumstances: 'при работе',
        claimReceivedAt: nowISO(-30),
        erpRegisteredAt: '',
        sdmApprovedAt: '',
        partsReceivedAt: '',
        repairCompletedAt: '',
        avrUploadedAt: '',
        calcUploadedAt: '',
        calcApprovedAt: '',
        avrNumber: 'АВР-26/015',
        executors: 'Смирнов В.А.',
        partsSource: 'дилера',
        conclusions: '',
        workType: 'ymz',
        includeDiagHour: true,
        works: [
          { code: 'ТЭ0048', name: 'Замена ТНВД (демонтаж-монтаж)', hours: 2.0 }
        ],
        parts: [
          { catalogNo: '5340.1111005', name: 'ТНВД ЯМЗ-534 (для гарантийного фонда/ремонта)', qty: 1, price: 48500, docNo: 'Счет ЯМЗ № 881' }
        ],
        travel: {
          vehicleType: 'van',
          route: 'г. Казань – г. Набережные Челны – г. Казань',
          distanceKm: 480,
          tripsCount: 1,
          perDiemPeople: 1,
          perDiemDays: 2,
          perDiemRate: 1200,
          hotelPeople: 1,
          hotelDays: 1,
          hotelRate: 4200,
          deliveryCost: 1800,
          deliveryDoc: 'СДЭК № 14509281'
        },
        checks: {
          hasYandexScreenshot: false,
          hasPartsInvoices: false,
          hasThirdPartyApproval: false,
          hasMultiTripApproval: false,
          hasSurYmzRegistered: false,
          hasYmzFundPhrase: false
        },
        photos: {}
      }
    ],
    subsidies: [
      {
        id: 'sub-001',
        clientName: 'ООО «БашДорСтрой» (Лизинг)',
        model: 'Автогрейдер ДЗ-98В',
        okpd2: '28.92.24.110',
        serialNumber: 'ДЗ98-26-0455',
        contractNo: 'ДКП-26/088 от 10.12.2026',
        handoverDate: todayISO(-1),
        paymentDate: todayISO(-2),
        scansSentAt: '',
        scansApprovedAt: '',
        paperSentAt: '',
        priceWithoutDiscount: 18500000,
        subsidyAmount: 2220000,
        checks: {
          app2Included: true,
          exactPriceNameAndOkpd: true,
          extrasSeparated: true,
          serialInUpdAndAct: false,
          paymentPurposeChecked: true
        }
      }
    ],
    commissionings: [
      {
        id: 'ave-001',
        aveNumber: 'АВЭ-26/009',
        centerId: 'ufa',
        saleType: 'corporate',
        plant: 'ЗАО «Брянский арсенал»',
        name: 'Автогрейдер',
        model: 'АГ-140',
        serialNumber: 'АГ140-26-0077',
        engineModelSerial: 'ЯМЗ-536 / P0091234',
        manufactureDate: '2026-07-15',
        dealerSaleDate: '2026-08-20',
        clientHandoverDate: todayISO(-3),
        warrantyStartDate: todayISO(-3),
        erpUploadedAt: '',
        serviceContractSigned: false,
        serviceContractDate: '',
        serviceContractRefused: false,
        omnicommRequested: false,
        leasingCompany: 'АО «Сбербанк Лизинг»',
        clientName: 'ООО «УралДорСтрой»',
        clientSite: 'uraldor.ru',
        clientContact: 'Кузнецов О.П.',
        clientAddress: 'г. Уфа, ул. Трамвайная, 5',
        clientZip: '450027',
        clientCity: 'Уфа',
        clientRegion: 'Республика Башкортостан',
        clientCountry: 'РФ',
        clientEmail: 'snab@uraldor.ru',
        clientPhone: '+7 917 311-55-66',
        responsibleName: 'Петров Д.В.',
        responsiblePhone: '+7 917 756-26-06',
        checklist: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [String(i + 1), 'v'])),
        remarks: 'Замечаний нет. Оператор проинструктирован.',
        travelKm: 40,
        vehicleType: 'van'
      }
    ],
    defectiveParts: [
      {
        id: 'prt-001',
        claimId: 'clm-001',
        avrNumber: 'АВР-26/014',
        avrDate: todayISO(-2),
        plant: 'ЗАО «ЧСДМ»',
        model: 'Автогрейдер ДЗ-98В',
        serialNumber: 'ДЗ98-26-0412',
        engineModel: 'ЯМЗ-238НД3',
        engineSerial: 'N0482911',
        motohours: 420,
        partName: 'Комплект уплотнений гидроцилиндра подвески (дефектный)',
        catalogNo: 'ДЗ-98.43.01.000-РК',
        partSerial: '-',
        defectCharacter: 'Разрыв манжеты штока, потеря герметичности',
        qty: 1,
        price: 6800,
        calcApprovedDate: todayISO(-1),
        status: 'stored',
        sdmRequestedAt: '',
        shippedAt: '',
        m15Number: '',
        disposedAt: '',
        disposalActNo: ''
      }
    ],
    reports: [
      {
        id: 'rep-001',
        periodMonth: '2026-11',
        periodLabel: 'Ноябрь 2026',
        plant: 'ЗАО «ЧСДМ»',
        actNumber: 'АКТ-26/11-01',
        actDate: '2026-11-30',
        originalsSentAt: '2026-12-08',
        originalsReceivedAt: '2026-12-10',
        paidAt: '',
        items: [
          {
            plant: 'ЗАО «ЧСДМ»',
            model: 'Автогрейдер ДЗ-98В',
            serialNumber: 'ДЗ98-26-0301',
            erpNumber: 'ERP-2026-1204',
            docNumber: 'АВР-26/011',
            docDate: '2026-11-18',
            amount: 42850
          },
          {
            plant: 'ЗАО «ЧСДМ»',
            model: 'Погрузчик WL-30',
            serialNumber: 'WL30-26-0092',
            erpNumber: 'ERP-2026-1249',
            docNumber: 'АВЭ-26/006',
            docDate: '2026-11-24',
            amount: 39600
          }
        ]
      }
    ]
  };
}

function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = createInitialDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
  if (!db.subsidies) {
    db.subsidies = createInitialDb().subsidies;
    writeDb(db);
  }
  if (!db.settings.erpUrl) {
    db.settings.erpUrl = 'https://web1c.umg-sdm.com/erp24/ru/';
    db.settings.ymzUrl = 'http://www.ymzmotor.ru';
    writeDb(db);
  }
  return db;
}

function writeDb(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 25 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};

function serveStatic(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    if (!checkAuth(req, res)) return;
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;

    // API endpoints
    if (pathname === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, readDb());
    }

    if (pathname === '/api/settings' && req.method === 'PUT') {
      const body = await parseBody(req);
      const db = readDb();
      db.settings = { ...db.settings, ...body };
      writeDb(db);
      return sendJson(res, 200, db.settings);
    }

    // Clear all demo/test records while preserving dealer settings
    if (pathname === '/api/clear-all' && req.method === 'POST') {
      const db = readDb();
      db.claims = [];
      db.commissionings = [];
      db.defectiveParts = [];
      db.reports = [];
      db.subsidies = [];
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    // Generic CRUD helper for collections
    const collections = {
      '/api/claims': 'claims',
      '/api/commissionings': 'commissionings',
      '/api/parts': 'defectiveParts',
      '/api/reports': 'reports',
      '/api/subsidies': 'subsidies'
    };

    for (const [base, key] of Object.entries(collections)) {
      if (pathname === base && req.method === 'POST') {
        const body = await parseBody(req);
        const db = readDb();
        const item = { id: `${key.slice(0, 3)}-${crypto.randomBytes(4).toString('hex')}`, ...body };
        db[key].unshift(item);
        writeDb(db);
        return sendJson(res, 201, item);
      }
      if (pathname.startsWith(base + '/')) {
        const id = decodeURIComponent(pathname.slice(base.length + 1));
        const db = readDb();
        const idx = db[key].findIndex(x => x.id === id);
        if (req.method === 'PUT') {
          if (idx === -1) return sendJson(res, 404, { error: 'Not found' });
          const body = await parseBody(req);
          db[key][idx] = { ...db[key][idx], ...body, id };
          writeDb(db);
          return sendJson(res, 200, db[key][idx]);
        }
        if (req.method === 'DELETE') {
          if (idx === -1) return sendJson(res, 404, { error: 'Not found' });
          db[key].splice(idx, 1);
          writeDb(db);
          return sendJson(res, 200, { ok: true });
        }
      }
    }

    // Parse EPSM (PDF / XML / scanned image) and return extracted fields
    if (pathname === '/api/parse-epsm' && req.method === 'POST') {
      const { dataUrl, filename } = await parseBody(req);
      const match = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
      if (!match) return sendJson(res, 400, { error: 'Некорректный формат файла ЭПСМ' });
      const mime = match[1].toLowerCase();
      const buf = Buffer.from(match[2], 'base64');
      const origExt = path.extname(filename || '').toLowerCase();
      const ext = origExt || (mime.includes('xml') ? '.xml' : mime.includes('pdf') ? '.pdf' : '.png');
      const safeName = `epsm-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
      const fullPath = path.join(UPLOADS_DIR, safeName);
      fs.writeFileSync(fullPath, buf);

      let extractedText = '';
      const isXml = ext === '.xml' || mime.includes('xml');
      if (isXml || ext === '.txt') {
        extractedText = buf.toString('utf-8');
      } else {
        extractedText = await extractTextCrossPlatform(fullPath, ext);
      }

      const parsed = parseEpsmText(extractedText, isXml);
      return sendJson(res, 200, { ...parsed, fileUrl: `/uploads/${safeName}`, filename: filename || safeName });
    }

    // Photo upload (base64 data URL)
    if (pathname === '/api/upload' && req.method === 'POST') {
      const { dataUrl, filename } = await parseBody(req);
      const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) return sendJson(res, 400, { error: 'Invalid image data' });
      const extMap = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
      const ext = extMap[match[1]] || '.jpg';
      const safeName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
      const fullPath = path.join(UPLOADS_DIR, safeName);
      fs.writeFileSync(fullPath, Buffer.from(match[2], 'base64'));
      return sendJson(res, 201, { url: `/uploads/${safeName}`, originalName: filename || safeName });
    }

    // Export CSV for 1C / Excel
    if (pathname === '/api/export/1c' && req.method === 'GET') {
      const db = readDb();
      const rows = [
        ['Тип', '№ ERP', '№ Документа', 'Дата', 'Завод', 'Модель', 'Зав. №', 'Клиент', 'Статус', 'Сумма возмещения (руб)']
      ];
      for (const r of db.reports) {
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
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="sdm-warranty-1c-${todayISO()}.csv"`
      });
      res.end(csv);
      return;
    }

    // Serve uploaded files
    if (pathname.startsWith('/uploads/')) {
      const safeFile = path.basename(pathname);
      return serveStatic(res, path.join(UPLOADS_DIR, safeFile));
    }

    // Serve static frontend
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const target = path.join(PUBLIC_DIR, path.normalize(relPath));
    if (!target.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    return serveStatic(res, target);
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`SDM Warranty Hub running at http://${HOST}:${PORT} (auth: ${AUTH_PASS ? 'enabled' : 'off'})`);
});
