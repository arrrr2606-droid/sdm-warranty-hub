// Парсер выписок ЭПСМ (шаблон elpts.ru — PDF / скан-OCR / XML СЭП) для автоматического заполнения карточек UMG / СДМ

function clean(s) {
  return String(s || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function mapPlant(raw) {
  const s = (raw || '').toLowerCase();
  if (s.includes('чсдм') || s.includes('челябинск')) return 'ЗАО «ЧСДМ»';
  if (s.includes('брянский арсенал') || s.includes('арсенал')) return 'ЗАО «Брянский арсенал»';
  if (s.includes('тверской экскаватор') || s.includes('твэкс')) return 'ЗАО «Тверской экскаватор»';
  if (s.includes('эксмаш')) return 'АО «ЭКСМАШ»';
  if (s.includes('бтз') || s.includes('брянский трактор')) return 'ООО «БТЗ»';
  if (s.includes('ивановец') || s.includes('автокран')) return 'АО «Ивановец»';
  return '';
}

const RU_MONTHS = {
  'январ': '01', 'феврал': '02', 'март': '03', 'апрел': '04',
  'ма': '05', 'июн': '06', 'июл': '07', 'август': '08',
  'сентябр': '09', 'октябр': '10', 'ноябр': '11', 'декабр': '12'
};

function parseRuDateToISO(str) {
  if (!str) return '';
  const s = String(str).toLowerCase();
  const m = s.match(/(\d{2})\.(\d{2})\.(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  // "май 2026", "июнь 2026 г."
  const yr = s.match(/\b(20\d{2})\b/);
  if (yr) {
    for (const [stem, num] of Object.entries(RU_MONTHS)) {
      if (s.includes(stem)) return `${yr[1]}-${num}-01`;
    }
    return `${yr[1]}-01-01`;
  }
  return '';
}

function extractByLabels(lines, labelRegexes, skipPatterns = []) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rx of labelRegexes) {
      const m = line.match(rx);
      if (m) {
        const rest = clean(line.slice(m.index + m[0].length).replace(/^[:\-–—.\s]+/, ''));
        if (rest && rest.length > 0 && !/^(отсутствует|нет|—|-)$/i.test(rest) && !skipPatterns.some(p => p.test(rest))) {
          return rest;
        }
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const nxt = clean(lines[j]);
          if (nxt && !skipPatterns.some(p => p.test(nxt))) {
            return nxt;
          }
        }
      }
    }
  }
  return '';
}

function parseXmlEpsm(xml) {
  const tag = (names) => {
    for (const n of names) {
      const rx = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${n}[^>]*>([^<]+)</(?:[a-zA-Z0-9_-]+:)?${n}>`, 'i');
      const m = xml.match(rx);
      if (m && clean(m[1])) return clean(m[1]);
    }
    return '';
  };

  const epsmNumber = tag(['VehicleEPassportId', 'UniqueNumber', 'EPassportNumber', 'PassportNumber']);
  const name = tag(['MachineName', 'VehicleTypeName', 'VehicleName']);
  const brand = tag(['VehicleMakeName', 'MarkName', 'Brand']);
  const commercial = tag(['VehicleCommercialName', 'CommercialName', 'ModelName', 'Model']);
  const serialNumber = tag(['VehicleIdDetails', 'VehicleIdentificationNumber', 'SerialNumber', 'FactoryNumber', 'VIN', 'PIN']);
  const manufacturer = tag(['ManufacturerName', 'BusinessEntityName', 'OrganizationName']);
  const engineModel = tag(['EngineModelName', 'EngineMakeName', 'EngineType']).split(',')[0].trim();
  const engineSerial = tag(['EngineNumber', 'EngineSerialNumber', 'EngineId']);
  const manufactureDate = parseRuDateToISO(tag(['ManufactureDate', 'VehicleManufactureYear', 'ManufactureYear', 'IssueDate']));
  let owner = tag(['OwnerName', 'FullName']);
  if (/ооо\s*[«"]?сдм[»"]?/i.test(owner)) owner = '';

  const model = [brand, commercial].filter(Boolean).join(' ').trim() || name;
  const plant = mapPlant(manufacturer) || mapPlant(xml);
  const isYmz = /ямз|ymz|автодизель/i.test(engineModel + ' ' + xml);

  return {
    sourceType: 'xml',
    epsmNumber,
    name: name || 'Техника UMG',
    model,
    serialNumber,
    plant,
    manufacturerRaw: manufacturer,
    engineModel,
    engineSerial,
    engineModelSerial: [engineModel, engineSerial].filter(Boolean).join(' / '),
    isYmz,
    manufactureDate,
    owner
  };
}

export function parseEpsmText(rawText, isXml = false) {
  if (isXml || /<\?xml|<[a-zA-Z0-9_-]+:VehicleEPassport/i.test(rawText.slice(0, 500))) {
    return parseXmlEpsm(rawText);
  }

  const text = String(rawText || '');
  const lines = text.split('\n').map(clean).filter(Boolean);

  // 1. Номер ЭПСМ (15 цифр: 1643..., 2643..., 3643...)
  let epsmNumber = '';
  const epsmMatch = text.match(/\b([1-9]643\d{11})\b/);
  if (epsmMatch) {
    epsmNumber = epsmMatch[1];
  } else {
    epsmNumber = extractByLabels(lines, [
      /уникальный\s+номер\s+электронного\s+паспорта/i,
      /номер\s+электронного\s+паспорта/i,
      /номер\s+эпсм/i
    ]);
  }

  // 2. Наименование машины (в elpts.ru переносится на 2 строки: "Наименование, определяемое назначением / самоходной машины (другого вида техники)")
  const name = extractByLabels(
    lines,
    [
      /самоходной\s+машины\s*\(другого\s+вида\s+техники\)/i,
      /наименование\s*,?\s*определяемое\s+назначением/i,
      /наименование\s+машины\s*,?\s*определяемое\s+ее\s+назначением/i,
      /наименование\s+машины/i,
      /тип\s+машины/i
    ],
    [/^самоходной\s+машины/i, /^другого\s+вида/i]
  );

  // 3. Марка и коммерческое наименование / модификация
  const brand = extractByLabels(lines, [
    /^марка(?=\s|:|$)/i,
    /марка\s+машины/i
  ]);
  const commercial = extractByLabels(lines, [
    /коммерческое\s+наименование/i,
    /^модификация(?=\s|:|$)/i,
    /марка\s*,?\s*модель/i,
    /^модель(?=\s|:|$)/i
  ]);

  // 4. Заводской / идентификационный номер (в elpts.ru: "Идентификационный номер UMG-TBRA-2604013")
  let serialNumber = extractByLabels(lines, [
    /идентификационный\s+номер\s+машины/i,
    /^идентификационный\s+номер(?=\s|:|$)/i,
    /заводской\s+номер\s+машины/i,
    /заводской\s*№\s*машины/i,
    /\b(?:vin|pin)\b/i
  ]);
  if (serialNumber) {
    const token = serialNumber.match(/[A-ZА-Я0-9\-/]{5,30}/i);
    if (token) serialNumber = token[0];
  }

  // 5. Изготовитель -> Завод UMG
  const manufacturerRaw = extractByLabels(lines, [
    /организация[\s\-]+изготовитель/i,
    /наименование\s+изготовителя/i,
    /^изготовитель(?=\s|:|$)/i
  ]);
  const plant = mapPlant(manufacturerRaw) || mapPlant(text);

  // 6. Двигатель: модель и заводской номер
  let engineModel = extractByLabels(lines, [
    /двигатель\s+внутреннего\s+сгорания\s*\(марка\s*,?\s*тип\)/i,
    /марка\s*,?\s*модель\s+двигателя/i,
    /модель\s+двигателя/i,
    /тип\s+двигателя/i
  ]);
  // В elpts.ru после модели идет ", воспламенение от сжатия..." — берем часть до запятой
  if (engineModel && engineModel.includes(',')) {
    engineModel = clean(engineModel.split(',')[0]);
  }

  let engineSerial = extractByLabels(lines, [
    /номер\s+двигателя\s*\(двигателей\)/i,
    /заводской\s+номер\s+двигателя/i,
    /номер\s+двигателя/i,
    /№\s*двигателя/i
  ]);
  if (engineSerial) {
    const token = engineSerial.match(/[A-ZА-Я0-9\-]{4,24}/i);
    if (token) engineSerial = token[0];
  }

  if (engineModel && !engineSerial) {
    const m = engineModel.match(/(.+?)(?:№|#|\/)\s*([A-ZА-Я0-9\-]{4,20})/i);
    if (m) {
      engineModel = clean(m[1]);
      engineSerial = clean(m[2]);
    }
  }
  if (!engineModel) {
    const ymzInline = text.match(/\b(ЯМЗ[\-\s]?\d{3,4}[А-ЯA-Z0-9\-]*)\b/i);
    if (ymzInline) engineModel = ymzInline[1];
  }

  // 7. Дата / месяц и год изготовления
  const rawDate = extractByLabels(lines, [
    /месяц\s+и\s+год\s+изготовления/i,
    /дата\s+изготовления/i,
    /год\s+изготовления/i,
    /год\s+выпуска/i,
    /дата\s+выпуска/i,
    /дата\s+оформления\s+электронного\s+паспорта/i
  ]);
  const manufactureDate = parseRuDateToISO(rawDate);

  // 8. Собственник (если это ООО «СДМ» — не подставляем как конечного клиента)
  let owner = extractByLabels(lines, [
    /наименование\s+собственника/i,
    /собственник\s+машины/i,
    /^собственник(?=\s|:|$)/i
  ]);
  if (/ооо\s*[«"]?сдм[»"]?|строительно[\s\-]+дорожные\s+машины/i.test(owner)) {
    owner = '';
  }

  // Собираем модель (например: "Автогрейдер АГ-180" или "UMG АГ-180")
  let model = '';
  if (name && commercial) {
    model = commercial.toLowerCase().includes(name.toLowerCase().split(' ')[0]) ? commercial : `${name} ${commercial}`;
  } else if (brand && commercial) {
    model = `${brand} ${commercial}`;
  } else {
    model = commercial || brand || name;
  }

  const isYmz = /ямз|ymz|автодизель/i.test(`${engineModel} ${text}`);

  return {
    sourceType: 'pdf_or_image',
    epsmNumber,
    name: name || 'Техника UMG',
    model: clean(model),
    serialNumber: clean(serialNumber),
    plant,
    manufacturerRaw,
    engineModel: clean(engineModel),
    engineSerial: clean(engineSerial),
    engineModelSerial: [clean(engineModel), clean(engineSerial)].filter(Boolean).join(' / '),
    isYmz,
    manufactureDate,
    owner: clean(owner),
    rawPreview: text.slice(0, 1200)
  };
}
