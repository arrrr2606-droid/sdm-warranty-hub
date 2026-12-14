import { TARIFFS, LIMITS, PHOTO_SLOTS, AVE_CHECKLIST_ITEMS } from './norms.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function fmtDate(iso) {
  if (!iso) return '«___» __________ 20___ г.';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('ru-RU');
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function calculateClaimTotals(claim) {
  const tariff = TARIFFS[claim.workType || (claim.isYmz ? 'ymz' : 'warranty')] || TARIFFS.warranty;
  const worksHours = (claim.works || []).reduce((s, w) => s + Number(w.hours || 0), 0);
  const diagHours = claim.includeDiagHour ? LIMITS.diagHour : 0;
  const totalHours = +(worksHours + diagHours).toFixed(2);
  const laborSum = +(totalHours * tariff.hourRate).toFixed(2);

  const partsSum = (claim.parts || []).reduce((s, p) => s + Number(p.qty || 0) * Number(p.price || 0), 0);

  const tr = claim.travel || {};
  const kmRate = tr.vehicleType === 'crane' ? tariff.kmCrane : tariff.kmVan;
  const distanceKm = Number(tr.distanceKm || 0);
  const tripsCount = Math.max(1, Number(tr.tripsCount || 1));
  const travelSum = +(distanceKm * kmRate * tripsCount).toFixed(2);

  const perDiemRate = Math.min(Number(tr.perDiemRate || 0), LIMITS.perDiemMax);
  const perDiemSum = Number(tr.perDiemPeople || 0) * Number(tr.perDiemDays || 0) * perDiemRate;
  const hotelRate = Math.min(Number(tr.hotelRate || 0), LIMITS.hotelMax);
  const hotelSum = Number(tr.hotelPeople || 0) * Number(tr.hotelDays || 0) * hotelRate;
  const deliverySum = Number(tr.deliveryCost || 0);
  const otherSum = perDiemSum + hotelSum + deliverySum;

  const warnings = [];
  if (Number(tr.perDiemRate || 0) > LIMITS.perDiemMax) warnings.push(`Суточные выше лимита СДМ (${LIMITS.perDiemMax} ₽/сут) — в расчет взято ${LIMITS.perDiemMax} ₽.`);
  if (Number(tr.hotelRate || 0) > LIMITS.hotelMax) warnings.push(`Гостиница выше лимита СДМ (${LIMITS.hotelMax} ₽/сут) — в расчет взято ${LIMITS.hotelMax} ₽.`);
  if (tripsCount > 1) warnings.push('Указано более 1 выезда: по Приложению №3 повторные выезды компенсируются только по письменному согласованию с СДМ!');

  return {
    tariff,
    kmRate,
    worksHours,
    diagHours,
    totalHours,
    laborSum,
    partsSum,
    travelSum,
    perDiemSum,
    hotelSum,
    deliverySum,
    otherSum,
    grandTotal: +(laborSum + partsSum + travelSum + otherSum).toFixed(2),
    warnings
  };
}

function wrapDocument(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8" />
<title>${esc(title)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  body { font-family: "Times New Roman", Georgia, serif; font-size: 11pt; color: #111; line-height: 1.3; margin: 0; padding: 16px; }
  .toolbar { position: sticky; top: 0; background: #1e293b; color: #fff; padding: 10px 16px; display: flex; gap: 10px; align-items: center; justify-content: space-between; font-family: system-ui, sans-serif; font-size: 13px; margin: -16px -16px 16px -16px; z-index: 10; }
  .toolbar button { background: #f59e0b; color: #111; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
  .toolbar button.sec { background: #334155; color: #fff; }
  .header-row { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
  .umg-badge { font-family: Arial, sans-serif; font-weight: 900; font-size: 20pt; letter-spacing: 2px; border: 2px solid #111; padding: 2px 10px; background: #f8fafc; }
  .doc-meta { text-align: right; font-size: 9pt; }
  h1 { text-align: center; font-size: 13pt; margin: 8px 0; text-transform: uppercase; }
  h2 { font-size: 11pt; margin: 10px 0 4px; text-decoration: underline; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0 10px; font-size: 9.5pt; }
  th, td { border: 1px solid #222; padding: 4px 6px; vertical-align: top; }
  th { background: #f1f5f9; text-align: left; }
  .no-border td { border: none; padding: 3px 4px; }
  .right { text-align: right; }
  .center { text-align: center; }
  .sig-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 18px; }
  .sig-line { border-bottom: 1px solid #111; height: 22px; margin-bottom: 2px; }
  .small { font-size: 8.5pt; color: #444; }
  .page-break { page-break-before: always; margin-top: 20px; }
  .photo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 8px; }
  .photo-card { border: 1px solid #222; padding: 6px; break-inside: avoid; }
  .photo-card .ph-title { font-weight: bold; font-size: 9.5pt; background: #f1f5f9; padding: 3px 5px; margin: -6px -6px 6px -6px; border-bottom: 1px solid #222; }
  .photo-card img { width: 100%; height: 220px; object-fit: contain; background: #f8fafc; display: block; }
  .photo-empty { height: 220px; display: flex; align-items: center; justify-content: center; color: #94a3b8; font-style: italic; background: #f8fafc; }
  .tag-box { border: 2px dashed #111; padding: 14px; max-width: 480px; margin: 16px auto; background: #fff; }
  @media print {
    .toolbar { display: none !important; }
    body { padding: 0; }
  }
</style>
</head>
<body>
<div class="toolbar">
  <span><strong>${esc(title)}</strong> — готово к печати (PDF) или скачиванию в Word</span>
  <div style="display:flex;gap:8px;">
    <button onclick="window.print()">Печать / Сохранить PDF</button>
    <button class="sec" onclick="downloadWord()">Скачать Word (.doc)</button>
  </div>
</div>
<div id="doc-content">
${bodyHtml}
</div>
<script>
function downloadWord() {
  const html = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>body{font-family:"Times New Roman";font-size:11pt;}table{width:100%;border-collapse:collapse;}th,td{border:1px solid #000;padding:4px;}</style></head><body>' + document.getElementById('doc-content').innerHTML + '</body></html>';
  const blob = new Blob(['\\ufeff', html], { type: 'application/msword' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = ${JSON.stringify(title.replace(/[^a-zA-Zа-яА-Я0-9_-]+/g, '_') + '.doc')};
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>
</body>
</html>`;
}

export function openPrintableWindow(title, bodyHtml) {
  const win = window.open('', '_blank', 'width=960,height=820');
  if (!win) {
    alert('Разрешите всплывающие окна в браузере, чтобы открыть бланк для печати.');
    return;
  }
  win.document.open();
  win.document.write(wrapDocument(title, bodyHtml));
  win.document.close();
}

// 4.1 ЗАЯВКА / РЕКЛАМАЦИЯ
export function generateForm41(claim, settings) {
  const html = `
  <div class="header-row">
    <div class="umg-badge">UMG</div>
    <div class="doc-meta">Приложение № 4.1 к Сервис-Дилерскому договору<br/>№ ${esc(settings.serviceContractNo)}</div>
  </div>
  <h1>ЗАЯВКА / РЕКЛАМАЦИЯ от ${fmtDate(claim.claimReceivedAt)}</h1>
  <table>
    <tr><th style="width:38%">Изготовитель техники</th><td>${esc(claim.plant)}</td></tr>
    <tr><th>Владелец техники</th><td>${esc(claim.clientName)}</td></tr>
    <tr><th>Наименование и модель техники</th><td>${esc(claim.model)}</td></tr>
    <tr><th>Заводской номер техники</th><td><strong>${esc(claim.serialNumber)}</strong></td></tr>
    <tr><th>Модель и № двигателя</th><td>${esc(claim.engineModel)} / № ${esc(claim.engineSerial)}</td></tr>
    <tr><th>Дата выпуска / Дата ввода в эксплуатацию</th><td>${fmtDate(claim.manufactureDate)} / ${fmtDate(claim.commissioningDate)}</td></tr>
    <tr><th>Время наработки техники</th><td><strong>${esc(claim.motohours)} моточасов</strong></td></tr>
    <tr><th>Описание неисправности / Провести ТО</th><td>${esc(claim.defectDescription)}</td></tr>
    <tr><th>Местонахождение техники</th><td>${esc(claim.clientAddress)}</td></tr>
    <tr><th>Машинист / Ответственное лицо / Телефон</th><td>${esc(claim.operatorName)} / ${esc(claim.clientContact)} / ${esc(claim.clientPhone)}</td></tr>
  </table>
  <p style="font-size:9.5pt;">Настоящим подтверждаем, что указанная техника до появления дефекта (неисправности) эксплуатировалась владельцем с полным соблюдением «Руководства по эксплуатации», включая проведение ТО и обеспечение сохранности пломб. Т.к. вышеуказанная техника находится на гарантии, просим выполнить все необходимые мероприятия для восстановления техники.</p>
  <p style="font-size:9.5pt;">Если в процессе диагностики и восстановления техники обнаружатся факты, противоречащие вышеуказанной информации или свидетельствующие о нарушении владельцем «Руководства по эксплуатации», согласны возместить все расходы, связанные с восстановлением техники, а также согласны с возможным снятием техники с гарантийного обслуживания.</p>
  <div class="sig-grid">
    <div>
      <div>Ответственное лицо Потребителя:</div>
      <div class="sig-line"></div>
      <div class="small">М.П. / Подпись / ${esc(claim.clientContact)}</div>
    </div>
    <div>
      <div>Номер рекламации в 1С ERP (заполняет СЦ):</div>
      <div class="sig-line" style="padding-top:4px;font-weight:bold;">${esc(claim.erpNumber || '________________')}</div>
      <div class="small">${esc(settings.dealerName)}</div>
    </div>
  </div>`;
  openPrintableWindow(`Форма_4.1_Рекламация_${claim.serialNumber}`, html);
}

// 4.2 АКТ ВЫПОЛНЕННЫХ РАБОТ (АВР)
export function generateForm42(claim, settings) {
  const center = (settings.centers || []).find(c => c.id === claim.centerId) || settings.centers?.[0] || { name: settings.dealerName, region: '' };
  const worksRows = (claim.works || []).map((w, i) => `
    <tr>
      <td class="center">${i + 1}</td>
      <td>${esc(w.name)} (код ${esc(w.code)}, ${esc(w.hours)} н/ч)</td>
      <td>${i === 0 ? (claim.parts || []).map(p => `${esc(p.name)} (${esc(p.catalogNo)}) — ${esc(p.qty)} шт.`).join('<br/>') : ''}</td>
    </tr>
  `).join('');
  const html = `
  <div class="header-row">
    <div><strong>${esc(center.name)}</strong><br/><span class="small">${esc(center.address || settings.postAddress)}</span></div>
    <div class="doc-meta">Приложение № 4.2 к Сервис-Дилерскому договору<br/>№ ${esc(settings.serviceContractNo)}</div>
  </div>
  <h1>АКТ ВЫПОЛНЕННЫХ РАБОТ № ${esc(claim.avrNumber || '_____')}<br/><span style="font-size:10pt;font-weight:normal;">(гарантийного ремонта)</span></h1>
  <table class="no-border"><tr><td>Место составления: ${esc(claim.clientAddress)}</td><td class="right">Дата: ${fmtDate(claim.repairCompletedAt)}</td></tr></table>
  <table>
    <tr><th style="width:32%">Эксплуатирующая организация</th><td colspan="3">${esc(claim.clientName)}, ${esc(claim.clientAddress)}, тел.: ${esc(claim.clientPhone)}</td></tr>
    <tr><th>1. Модель / Заводской №</th><td>${esc(claim.model)} / <strong>${esc(claim.serialNumber)}</strong></td><th>Дата выпуска</th><td>${fmtDate(claim.manufactureDate)}</td></tr>
    <tr><th>2. Двигатель / № двигателя</th><td>${esc(claim.engineModel)} / ${esc(claim.engineSerial)}</td><th>Наработка (м/ч)</th><td>${esc(claim.motohours)} м/ч</td></tr>
    <tr><th>3. Дата ввода в эксплуатацию</th><td>${fmtDate(claim.commissioningDate)}</td><th>№ 1С ERP</th><td>${esc(claim.erpNumber)}</td></tr>
    <tr><th>Неисправность Продукции</th><td colspan="3">${esc(claim.defectDescription)} (выявлена ${fmtDate(claim.claimReceivedAt)} при: ${esc(claim.defectCircumstances || 'работе')})</td></tr>
    <tr><th>Работы проведены (ФИО)</th><td>${esc(claim.executors)}</td><th>Запчасти и материалы</th><td>${esc(claim.partsSource || 'дилера')}</td></tr>
  </table>
  <table>
    <thead><tr><th style="width:40px">№</th><th>Содержание работ</th><th>Использованные запчасти</th></tr></thead>
    <tbody>${worksRows || '<tr><td colspan="3" class="center">Работы не указаны</td></tr>'}</tbody>
  </table>
  <table>
    <tr><th style="width:28%">Выводы и предложения</th><td>${esc(claim.conclusions || 'Работы выполнены в полном объеме, претензий нет, работоспособность техники подтверждается.')}</td></tr>
  </table>
  <div class="sig-grid">
    <div>
      <div><strong>От эксплуатирующей организации:</strong></div>
      <div class="sig-line"></div>
      <div class="small">М.П. / Подпись / ${esc(claim.clientContact)}</div>
    </div>
    <div>
      <div><strong>От сервисного центра (${esc(settings.dealerShort)}):</strong></div>
      <div class="sig-line"></div>
      <div class="small">М.П. / Подпись / ${esc(settings.serviceHead)}</div>
    </div>
  </div>`;
  openPrintableWindow(`Форма_4.2_АВР_${claim.avrNumber || claim.serialNumber}`, html);
}

// 4.3 КАЛЬКУЛЯЦИЯ К АКТУ АВЭ/АВР
export function generateForm43(claim, settings) {
  const calc = calculateClaimTotals(claim);
  const center = (settings.centers || []).find(c => c.id === claim.centerId) || settings.centers?.[0] || { name: settings.dealerName };
  const partRows = (claim.parts || []).map((p, i) => `
    <tr>
      <td class="center">${i + 1}</td>
      <td>${esc(p.catalogNo)}</td>
      <td>${esc(p.name)}</td>
      <td class="center">${esc(p.qty)}</td>
      <td class="right">${fmtMoney(p.price)}</td>
      <td class="right">${fmtMoney(Number(p.qty || 0) * Number(p.price || 0))}</td>
    </tr>
  `).join('');

  const workRows = [
    ...(claim.includeDiagHour ? [{ code: 'ДИАГ', name: 'Контрольно-диагностические работы и оформление документации (Прил. №5)', hours: 1 }] : []),
    ...(claim.works || [])
  ].map((w, i) => `
    <tr>
      <td class="center">${i + 1}</td>
      <td>${esc(w.name)} ${w.code ? `[${esc(w.code)}]` : ''}</td>
      <td class="center">${esc(w.hours)} н/ч</td>
      <td class="right">${fmtMoney(calc.tariff.hourRate)}</td>
      <td class="right">${fmtMoney(Number(w.hours || 0) * calc.tariff.hourRate)}</td>
    </tr>
  `).join('');

  const tr = claim.travel || {};
  const travelRow = Number(tr.distanceKm || 0) > 0 ? `
    <tr>
      <td class="center">Выезд</td>
      <td>Маршрут: ${esc(tr.route)} (выездов: ${Math.max(1, Number(tr.tripsCount || 1))})</td>
      <td class="center">${esc(Number(tr.distanceKm || 0) * Math.max(1, Number(tr.tripsCount || 1)))} км</td>
      <td class="right">${fmtMoney(calc.kmRate)}</td>
      <td class="right">${fmtMoney(calc.travelSum)}</td>
    </tr>` : '';

  const html = `
  <div class="header-row">
    <div class="umg-badge">UMG</div>
    <div class="doc-meta">Приложение № 4.3 к Сервис-Дилерскому договору<br/>${esc(center.name)} (${esc(settings.serviceCenterClass)})<br/>Договор № ${esc(settings.serviceContractNo)}</div>
  </div>
  <h1>КАЛЬКУЛЯЦИЯ к АВР № ${esc(claim.avrNumber || '_____')} от ${fmtDate(claim.repairCompletedAt)}</h1>
  <p class="center"><strong>Номер рекламации в 1С ERP: ${esc(claim.erpNumber || '____________')}</strong> | Техника: ${esc(claim.model)} (Зав. № ${esc(claim.serialNumber)})</p>
  <h2>Запасные части и материалы</h2>
  <table>
    <thead><tr><th>№</th><th>Каталожный номер</th><th>Наименование детали</th><th>Кол-во</th><th>Цена, руб.</th><th>Сумма, руб.</th></tr></thead>
    <tbody>${partRows || '<tr><td colspan="6" class="center">—</td></tr>'}
      <tr><th colspan="5" class="right">ИТОГО запчасти и материалы:</th><th class="right">${fmtMoney(calc.partsSum)}</th></tr>
    </tbody>
  </table>
  <h2>Трудозатраты и выезд (${esc(calc.tariff.label)})</h2>
  <table>
    <thead><tr><th>№</th><th>Наименование работ / маршрута</th><th>н/ч или км</th><th>Ставка, руб.</th><th>Сумма, руб.</th></tr></thead>
    <tbody>${workRows}${travelRow}
      <tr><th colspan="4" class="right">ИТОГО трудозатраты и выезд:</th><th class="right">${fmtMoney(calc.laborSum + calc.travelSum)}</th></tr>
    </tbody>
  </table>
  <h2>Прочие расходы (командировочные, доставка)</h2>
  <table>
    <thead><tr><th>№</th><th>Описание</th><th>№ и дата документа</th><th>Сумма, руб.</th></tr></thead>
    <tbody>
      <tr><td class="center">1</td><td>Доставка запчастей / возврат дефектных деталей</td><td>${esc(tr.deliveryDoc || '—')}</td><td class="right">${fmtMoney(calc.deliverySum)}</td></tr>
      <tr><td class="center">2</td><td>Суточные: ${esc(tr.perDiemPeople || 0)} чел., ${esc(tr.perDiemDays || 0)} дн. (лимит 1 200 ₽/сут)</td><td>Авансовый отчет</td><td class="right">${fmtMoney(calc.perDiemSum)}</td></tr>
      <tr><td class="center">3</td><td>Проживание в гостинице: ${esc(tr.hotelPeople || 0)} чел., ${esc(tr.hotelDays || 0)} дн. (лимит 4 500 ₽/сут)</td><td>Чек / счет гостиницы</td><td class="right">${fmtMoney(calc.hotelSum)}</td></tr>
      <tr><th colspan="3" class="right">ИТОГО прочие расходы:</th><th class="right">${fmtMoney(calc.otherSum)}</th></tr>
    </tbody>
  </table>
  <table>
    <tr><th style="font-size:11.5pt;">ОБЩАЯ СУММА ВОЗМЕЩЕНИЯ, РУБЛЕЙ:</th><th class="right" style="font-size:12pt;">${fmtMoney(calc.grandTotal)} ₽</th></tr>
  </table>
  <div class="sig-grid">
    <div><strong>Сервис-Дилер (${esc(settings.dealerName)}):</strong><div class="sig-line"></div><div class="small">${esc(settings.warrantyEngineer)} / дата / подпись</div></div>
    <div><strong>Согласовано (ООО «СДМ» / Завод):</strong><div class="sig-line"></div><div class="small">должность / ФИО / дата / подпись</div></div>
  </div>`;
  openPrintableWindow(`Форма_4.3_Калькуляция_${claim.avrNumber || claim.serialNumber}`, html);
}

// 4.8 ЗАЯВКА НА ГАРАНТИЙНЫЕ ЗАПЧАСТИ
export function generateForm48(claim, settings) {
  const rows = (claim.parts || []).map((p, i) => `
    <tr><td class="center">${i + 1}</td><td>${esc(p.name)}</td><td>${esc(p.catalogNo)}</td><td>${esc(p.catalogNo)}</td><td class="center">${esc(p.qty)}</td></tr>
  `).join('');
  const html = `
  <div class="header-row">
    <div><strong>${esc(settings.dealerName)}</strong><br/><span class="small">ИНН ${esc(settings.inn)} / КПП ${esc(settings.kpp)}<br/>${esc(settings.postAddress)}</span></div>
    <div class="doc-meta">Приложение № 4.8 к СДД<br/>В ООО «СДМ»</div>
  </div>
  <h1>ЗАЯВКА НА ПОСТАВКУ ГАРАНТИЙНЫХ ЗАПАСНЫХ ЧАСТЕЙ</h1>
  <table class="no-border"><tr><td>г. Уфа</td><td class="right">${fmtDate(new Date().toISOString())}</td></tr></table>
  <p>В связи с отсутствием на складе номенклатуры запасных частей, прошу Вас отгрузить в наш адрес следующие запасные части:</p>
  <table>
    <thead><tr><th>№</th><th>Наименование</th><th>Обозначение</th><th>Номенклатурный номер</th><th>Кол-во</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5" class="center">Добавьте запчасти в карточку рекламации</td></tr>'}</tbody>
  </table>
  <p>Указанные запасные части необходимы для восстановления работоспособности гарантийного <strong>${esc(claim.model)}</strong>, заводской № <strong>${esc(claim.serialNumber)}</strong>, в соответствии с рекламацией 1С ERP № <strong>${esc(claim.erpNumber || '_____')}</strong> от ${fmtDate(claim.claimReceivedAt)}.</p>
  <p><strong>Адрес отгрузки:</strong> ${esc(settings.postAddress)}<br/>
  <strong>Получатель:</strong> ${esc(settings.dealerName)}, ИНН ${esc(settings.inn)}</p>
  <p>Приложение: Рекламация от ${fmtDate(claim.claimReceivedAt)}.</p>
  <div class="sig-grid">
    <div>Генеральный директор:<div class="sig-line"></div><div class="small">${esc(settings.director)}</div></div>
    <div>Исполнитель Сервис-Дилера:<div class="sig-line"></div><div class="small">${esc(settings.warrantyEngineer)}, тел. ${esc(settings.phone)}</div></div>
  </div>`;
  openPrintableWindow(`Форма_4.8_Заявка_ЗЧ_${claim.serialNumber}`, html);
}

// 4.9 ФОТООТЧЕТ (по 4 фото на страницу!)
export function generateForm49(claim, settings) {
  const photos = claim.photos || {};
  const pages = [];
  for (let i = 0; i < PHOTO_SLOTS.length; i += 4) {
    pages.push(PHOTO_SLOTS.slice(i, i + 4));
  }
  const pagesHtml = pages.map((chunk, idx) => `
    <div class="${idx > 0 ? 'page-break' : ''}">
      <div class="header-row">
        <div><strong>${esc(settings.dealerName)}</strong></div>
        <div class="umg-badge">UMG</div>
      </div>
      ${idx === 0 ? `
      <h1>ФОТООТЧЕТ к АКТУ АВР № ${esc(claim.avrNumber || '_____')} от ${fmtDate(claim.repairCompletedAt)}</h1>
      <table>
        <tr><th>Модель техники</th><td>${esc(claim.model)}</td><th>Заводской №</th><td><strong>${esc(claim.serialNumber)}</strong></td></tr>
        <tr><th>Описание отказа</th><td colspan="3">${esc(claim.defectDescription)}</td></tr>
      </table>` : `<p class="small">Продолжение фотоотчета к АВР № ${esc(claim.avrNumber || '_____')} — ${esc(claim.model)} (Зав. № ${esc(claim.serialNumber)}), стр. ${idx + 1}</p>`}
      <div class="photo-grid">
        ${chunk.map(slot => {
          const url = photos[slot.key];
          return `
          <div class="photo-card">
            <div class="ph-title">${esc(slot.title)}</div>
            ${url ? `<img src="${esc(url)}" alt="${esc(slot.title)}" />` : `<div class="photo-empty">Фото не загружено (${esc(slot.hint)})</div>`}
          </div>`;
        }).join('')}
      </div>
    </div>
  `).join('');
  openPrintableWindow(`Форма_4.9_Фотоотчет_${claim.avrNumber || claim.serialNumber}`, pagesHtml);
}

// 4.5 БИРКА НА ВОЗВРАЩАЕМУЮ ДЕТАЛЬ
export function generateForm45(part, settings) {
  const html = `
  <p class="center small">Приложение № 4.5 к Сервис-Дилерскому договору — распечатать на плотном картоне и защитить от влаги/стирания!</p>
  <div class="tag-box">
    <h1 style="margin-top:0;font-size:12pt;">БИРКА НА РЕКЛАМАЦИОННУЮ ДЕТАЛЬ</h1>
    <table>
      <tr><th style="width:45%">Организация</th><td><strong>${esc(settings.dealerName)}</strong></td></tr>
      <tr><th>Акт выполненных работ №</th><td><strong>${esc(part.avrNumber)}</strong> от ${fmtDate(part.avrDate)}</td></tr>
      <tr><th>Модель продукции</th><td>${esc(part.model)}</td></tr>
      <tr><th>Зав. номер продукции</th><td><strong>${esc(part.serialNumber)}</strong></td></tr>
      <tr><th>Модель / № двигателя</th><td>${esc(part.engineModel)} / ${esc(part.engineSerial)}</td></tr>
      <tr><th>Наработка</th><td>${esc(part.motohours)} м/час</td></tr>
      <tr><th>Наименование детали</th><td><strong>${esc(part.partName)}</strong></td></tr>
      <tr><th>№ детали по каталогу</th><td>${esc(part.catalogNo)}</td></tr>
      <tr><th>Заводской № детали</th><td>${esc(part.partSerial || '—')}</td></tr>
      <tr><th>Характер дефекта</th><td>${esc(part.defectCharacter)}</td></tr>
    </table>
    <div class="small center">Деталь должна быть чистой, комплектной, жидкости слиты, пломбы не нарушены.</div>
  </div>`;
  openPrintableWindow(`Форма_4.5_Бирка_${part.catalogNo || part.id}`, html);
}

// 4.4 АКТ УТИЛИЗАЦИИ ДЕФЕКТНЫХ ДЕТАЛЕЙ
export function generateForm44(partsList, settings) {
  const total = partsList.reduce((s, p) => s + Number(p.qty || 1) * Number(p.price || 0), 0);
  const first = partsList[0] || {};
  const rows = partsList.map((p, i) => `
    <tr>
      <td class="center">${i + 1}</td>
      <td>${esc(p.catalogNo)}</td>
      <td>${esc(p.partName)}</td>
      <td class="center">${esc(p.avrNumber)}</td>
      <td class="center">${fmtDate(p.avrDate)}</td>
      <td class="center">${esc(p.qty || 1)}</td>
      <td class="right">${fmtMoney(p.price)}</td>
      <td class="right">${fmtMoney(Number(p.qty || 1) * Number(p.price || 0))}</td>
    </tr>
  `).join('');
  const html = `
  <div class="header-row">
    <div class="umg-badge">UMG</div>
    <div class="doc-meta">Приложение № 4.4 к Сервис-Дилерскому договору<br/><strong>УТВЕРЖДАЮ:</strong><br/>Генеральный директор ${esc(settings.dealerName)}<br/>_________________ / ${esc(settings.director)} /<br/>«___» ___________ 20___ г. М.П.</div>
  </div>
  <h1>АКТ № ${esc(first.disposalActNo || '_____')} от ${fmtDate(new Date().toISOString())}<br/><span style="font-size:10pt;font-weight:normal;">на списание в металлолом (сдачу в утиль) дефектных деталей, замененных при гарантийном ремонте</span></h1>
  <p>Комиссия в составе: Руководитель сервисной службы <strong>${esc(settings.serviceHead)}</strong>, Инженер по гарантии <strong>${esc(settings.warrantyEngineer)}</strong>, Бухгалтер <strong>${esc(settings.accountant)}</strong> произвела осмотр деталей (срок хранения 180 календарных дней истек, требование о возврате от Заказчика не поступило). В результате осмотра установлено, что данные детали восстановлению не подлежат и списываются в утилизацию:</p>
  <table>
    <thead><tr><th>№</th><th>№ детали</th><th>Наименование детали</th><th>№ АВР</th><th>Дата АВР</th><th>Кол-во</th><th>Цена, руб.</th><th>Сумма, руб.</th></tr></thead>
    <tbody>${rows}
      <tr><th colspan="7" class="right">Итого:</th><th class="right">${fmtMoney(total)}</th></tr>
    </tbody>
  </table>
  <p><strong>Подписи комиссии:</strong></p>
  <table class="no-border">
    <tr><td>Руководитель сервисной службы</td><td>_____________________ / ${esc(settings.serviceHead)} /</td></tr>
    <tr><td>Инженер по гарантии</td><td>_____________________ / ${esc(settings.warrantyEngineer)} /</td></tr>
    <tr><td>Бухгалтер</td><td>_____________________ / ${esc(settings.accountant)} /</td></tr>
  </table>`;
  openPrintableWindow(`Форма_4.4_Акт_утилизации_${first.avrNumber || 'партия'}`, html);
}

// АВЭ — АКТ ВВОДА В ЭКСПЛУАТАЦИЮ (2 листа, новая форма Приложения №5 к ДД / №2 к СДД)
export function generateAVE(ave, settings) {
  const center = (settings.centers || []).find(c => c.id === ave.centerId) || settings.centers?.[0] || { name: settings.dealerName, address: settings.postAddress };
  const leftItems = AVE_CHECKLIST_ITEMS.slice(0, 16);
  const rightItems = AVE_CHECKLIST_ITEMS.slice(16, 32);
  const checklistRows = leftItems.map((l, i) => {
    const r = rightItems[i];
    const lv = ave.checklist?.[String(l.id)] || 'v';
    const rv = ave.checklist?.[String(r.id)] || 'v';
    return `<tr>
      <td><strong>${l.id}.</strong> ${esc(l.text)}</td><td class="center" style="width:28px;font-weight:bold;">${esc(lv)}</td>
      <td><strong>${r.id}.</strong> ${esc(r.text)}</td><td class="center" style="width:28px;font-weight:bold;">${esc(rv)}</td>
    </tr>`;
  }).join('');

  const html = `
  <div class="header-row">
    <div><strong>${esc(center.name)}</strong><br/><span class="small">${esc(center.address || settings.postAddress)}</span></div>
    <div class="umg-badge">UMG</div>
  </div>
  <h1>Акт ввода в эксплуатацию (АВЭ) № ${esc(ave.aveNumber)} (Лист 1)</h1>
  <table>
    <tr><th colspan="2">Дата начала действия гарантии</th><td colspan="2"><strong>${fmtDate(ave.warrantyStartDate)}</strong></td></tr>
    <tr><th>Наименование</th><th>Модель</th><th>Заводской номер</th><th>Модель и номер двигателя</th></tr>
    <tr><td>${esc(ave.name)}</td><td>${esc(ave.model)}</td><td><strong>${esc(ave.serialNumber)}</strong></td><td>${esc(ave.engineModelSerial)}</td></tr>
    <tr><th>Дата изготовления</th><th>Дата продажи дилеру</th><th>Дата передачи клиенту</th><th>Тип поставки</th></tr>
    <tr><td>${fmtDate(ave.manufactureDate)}</td><td>${fmtDate(ave.dealerSaleDate)}</td><td>${fmtDate(ave.clientHandoverDate)}</td><td>${ave.saleType === 'corporate' ? 'Корпоративная (компенсируется СДМ)' : 'Собственная продажа Дилера'}</td></tr>
  </table>
  <p class="small">Выполнены работы согласно Приложения №6 Сервис-Дилерского договора. Обозначения: <strong>v</strong> — соответствует; <strong>x</strong> — отклонение; <strong>⊗</strong> — отремонтировано.</p>
  <table>
    <thead><tr><th>Параметр проверки (п. 1–16)</th><th>Отм.</th><th>Параметр проверки (п. 17–32)</th><th>Отм.</th></tr></thead>
    <tbody>${checklistRows}</tbody>
  </table>
  <p><strong>Ведомость несоответствий, выводы и примечания:</strong> ${esc(ave.remarks || 'Замечаний не выявлено.')}</p>
  <p>Ответственный за проведение работ: ___________________ / ${esc(ave.responsibleName)} / тел. ${esc(ave.responsiblePhone)}</p>

  <div class="page-break">
    <div class="header-row">
      <div><strong>Акт ввода в эксплуатацию (АВЭ) № ${esc(ave.aveNumber)} — Лист 2</strong></div>
      <div class="umg-badge">UMG</div>
    </div>
    <h2>Информация о клиенте</h2>
    <table>
      <tr><th>Модель</th><td>${esc(ave.model)}</td><th>Заводской номер</th><td>${esc(ave.serialNumber)}</td><th>Дата постановки на гарантию</th><td>${fmtDate(ave.warrantyStartDate)}</td></tr>
      <tr><th>Лизинговая компания</th><td colspan="5">${esc(ave.leasingCompany || '—')}</td></tr>
      <tr><th>Эксплуатирующая организация</th><td colspan="3">${esc(ave.clientName)}</td><th>Сайт</th><td>${esc(ave.clientSite || '—')}</td></tr>
      <tr><th>Контактное лицо (ФИО)</th><td colspan="5">${esc(ave.clientContact)}</td></tr>
      <tr><th>Адрес / Индекс</th><td colspan="3">${esc(ave.clientAddress)}</td><th>Индекс</th><td>${esc(ave.clientZip)}</td></tr>
      <tr><th>Город / Область / Страна</th><td colspan="5">${esc(ave.clientCity)}, ${esc(ave.clientRegion)}, ${esc(ave.clientCountry)}</td></tr>
      <tr><th>Email / Телефон</th><td colspan="5">${esc(ave.clientEmail)} / ${esc(ave.clientPhone)}</td></tr>
    </table>
    <h2>Уведомление о поставке</h2>
    <table>
      <thead><tr><th>Представитель Сервис-Дилера</th><th class="center">✓</th><th>Представитель Потребителя</th><th class="center">✓</th></tr></thead>
      <tbody>
        <tr><td>Я ознакомился с содержанием руководства по эксплуатации и объяснил, как найти в нем информацию.</td><td class="center">✓</td><td>Я понял содержание руководства по эксплуатации и то, как найти в нем информацию.</td><td class="center">✓</td></tr>
        <tr><td>Я рассказал о технике безопасности, процедурах ТО и функциональности изделия.</td><td class="center">✓</td><td>Я понял правила техники безопасности, процедуры ТО и функциональные компоненты.</td><td class="center">✓</td></tr>
        <tr><td>Я показал клиенту, как безопасно пользоваться машиной.</td><td class="center">✓</td><td>Я могу безопасно пользоваться машиной.</td><td class="center">✓</td></tr>
        <tr><td>Я разъяснил сроки и условия предоставления гарантийных обязательств.</td><td class="center">✓</td><td>Я понял сроки и условия соглашения о гарантийных обязательствах.</td><td class="center">✓</td></tr>
        <tr><td>Я предложил заключить Договор на сервисное обслуживание.</td><td class="center">✓</td><td>Я согласен заключить Договор на сервисное обслуживание.</td><td class="center">${ave.serviceContractRefused ? '✗' : '✓'}</td></tr>
      </tbody>
    </table>
    <div class="sig-grid">
      <div><strong>Представитель Сервис-Дилера:</strong><div class="sig-line"></div><div class="small">${esc(ave.responsibleName)}, тел. ${esc(ave.responsiblePhone)}</div></div>
      <div><strong>Представитель Потребителя:</strong><div class="sig-line"></div><div class="small">${esc(ave.clientContact)}, тел. ${esc(ave.clientPhone)}</div></div>
    </div>
  </div>`;
  openPrintableWindow(`АВЭ_${ave.aveNumber}_${ave.serialNumber}`, html);
}

// 4.6 ЕЖЕМЕСЯЧНЫЙ ОТЧЕТ СЕРВИС-ДИЛЕРА
export function generateForm46(report, settings) {
  const total = (report.items || []).reduce((s, i) => s + Number(i.amount || 0), 0);
  const rows = (report.items || []).map((it, i) => `
    <tr>
      <td class="center">${i + 1}</td>
      <td>${esc(it.plant || report.plant)}</td>
      <td>${esc(it.model)}</td>
      <td>${esc(it.serialNumber)}</td>
      <td>${esc(it.erpNumber)}</td>
      <td>${esc(it.docNumber)}</td>
      <td class="center">${fmtDate(it.docDate)}</td>
      <td class="right">${fmtMoney(it.amount)}</td>
    </tr>
  `).join('');
  const html = `
  <div class="header-row">
    <div><strong>${esc(settings.dealerName)}</strong></div>
    <div class="doc-meta">Приложение № 4.6 к Сервис-Дилерскому договору</div>
  </div>
  <h1>ОТЧЕТ СЕРВИС-ДИЛЕРА за ${esc(report.periodLabel)}<br/><span style="font-size:10pt;font-weight:normal;">в соответствии с Сервис-Дилерским договором № ${esc(settings.serviceContractNo)}</span></h1>
  <table>
    <thead><tr><th>№</th><th>Завод-изготовитель</th><th>Модель продукции</th><th>Заводской №</th><th>1С ERP №</th><th>№ АВЭ/АВР</th><th>Дата АВЭ/АВР</th><th>Сумма возмещения, руб.</th></tr></thead>
    <tbody>${rows}
      <tr><th colspan="7" class="right">ИТОГО:</th><th class="right">${fmtMoney(total)}</th></tr>
    </tbody>
  </table>
  <div class="sig-grid">
    <div><strong>Со стороны ЗАКАЗЧИКА (${esc(report.plant)}):</strong><div class="sig-line"></div><div class="small">М.П. / Подпись / ФИО</div></div>
    <div><strong>Со стороны Сервис-Дилера (${esc(settings.dealerName)}):</strong><div class="sig-line"></div><div class="small">М.П. / ${esc(settings.director)}</div></div>
  </div>`;
  openPrintableWindow(`Форма_4.6_Отчет_${report.periodMonth}`, html);
}

// 4.7 АКТ ПРИЕМКИ-СДАЧИ РАБОТ ЗА ПЕРИОД
export function generateForm47(report, settings) {
  const total = (report.items || []).reduce((s, i) => s + Number(i.amount || 0), 0);
  const html = `
  <div class="header-row">
    <div><strong>${esc(settings.dealerName)}</strong><br/><span class="small">${esc(settings.postAddress)}</span></div>
    <div class="doc-meta">Приложение № 4.7 к Сервис-Дилерскому договору</div>
  </div>
  <h1>Акт № ${esc(report.actNumber)} от ${fmtDate(report.actDate)}</h1>
  <p><strong>Заказчик:</strong> ${esc(report.plant)}</p>
  <table>
    <thead><tr><th>№</th><th>Наименование работы (услуги)</th><th>Ед. изм.</th><th>Кол-во</th><th>Цена, руб.</th><th>Сумма, руб.</th></tr></thead>
    <tbody>
      <tr>
        <td class="center">1</td>
        <td>Возмещение расходов по Сервис-Дилерскому договору № ${esc(settings.serviceContractNo)} за период ${esc(report.periodLabel)}</td>
        <td class="center">шт</td>
        <td class="center">1,000</td>
        <td class="right">${fmtMoney(total)}</td>
        <td class="right">${fmtMoney(total)}</td>
      </tr>
      <tr><th colspan="5" class="right">Итого:</th><th class="right">${fmtMoney(total)}</th></tr>
    </tbody>
  </table>
  <p>Всего оказано услуг на сумму: <strong>${fmtMoney(total)} руб.</strong></p>
  <p>Вышеперечисленные услуги выполнены полностью и в срок. Заказчик претензий по объему, качеству и срокам оказания услуг не имеет.</p>
  <div class="sig-grid">
    <div><strong>Сервис-Дилер (${esc(settings.dealerName)}):</strong><div class="sig-line"></div><div class="small">М.П. / ${esc(settings.director)}</div></div>
    <div><strong>Заказчик (${esc(report.plant)}):</strong><div class="sig-line"></div><div class="small">М.П. / Подпись / ФИО</div></div>
  </div>`;
  openPrintableWindow(`Форма_4.7_Акт_${report.actNumber}`, html);
}

// УВЕДОМЛЕНИЕ В СДМ ОБ ОТКАЗЕ КЛИЕНТА ОТ ДОГОВОРА НА ТО (п. 2.2.2 СДД)
export function generateToRefusalNotice(ave, settings) {
  const html = `
  <div class="header-row">
    <div><strong>${esc(settings.dealerName)}</strong><br/><span class="small">ИНН ${esc(settings.inn)} / КПП ${esc(settings.kpp)}<br/>${esc(settings.postAddress)}<br/>Тел.: ${esc(settings.phone)} · Email: ${esc(settings.email)}</span></div>
    <div class="doc-meta">В ООО «Строительно-дорожные машины»<br/>Департамент сервисного обслуживания<br/>Service-SDM@umg.ru</div>
  </div>
  <h1>УВЕДОМЛЕНИЕ ОБ ОТКАЗЕ ПОТРЕБИТЕЛЯ ОТ ЗАКЛЮЧЕНИЯ ДОГОВОРА НА СЕРВИСНОЕ ОБСЛУЖИВАНИЕ</h1>
  <p class="right">Дата: ${fmtDate(new Date().toISOString())}</p>
  <p>Во исполнение пункта 2.2.2 Сервис-Дилерского договора № ${esc(settings.serviceContractNo)} уведомляем Вас о том, что при вводе в эксплуатацию техники (Акт ввода в эксплуатацию АВЭ № <strong>${esc(ave.aveNumber)}</strong> от ${fmtDate(ave.clientHandoverDate)}):</p>
  <table>
    <tr><th style="width:35%">Модель / Наименование техники</th><td>${esc(ave.name)} ${esc(ave.model)}</td></tr>
    <tr><th>Заводской номер</th><td><strong>${esc(ave.serialNumber)}</strong></td></tr>
    <tr><th>Завод-изготовитель</th><td>${esc(ave.plant)}</td></tr>
    <tr><th>Эксплуатирующая организация</th><td>${esc(ave.clientName)} (${esc(ave.clientAddress)})</td></tr>
    <tr><th>Контактное лицо / Телефон</th><td>${esc(ave.clientContact)} / ${esc(ave.clientPhone)}</td></tr>
  </table>
  <p>Потребителю было предложено заключить Договор на сервисное обслуживание (проведение регламентного ТО) в соответствии с Руководством по эксплуатации, а также разъяснены условия сохранения гарантии (в том числе запрет на самостоятельное проведение ТО без письменного согласования с Поставщиком/Заводом-изготовителем).</p>
  <p>Потребитель отказался от заключения Договора на сервисное обслуживание, о чем сделана отметка в Листе 2 Акта ввода в эксплуатацию (АВЭ № ${esc(ave.aveNumber)}).</p>
  <div class="sig-grid">
    <div><strong>Генеральный директор ${esc(settings.dealerName)}:</strong><div class="sig-line"></div><div class="small">М.П. / ${esc(settings.director)}</div></div>
    <div><strong>Исполнитель:</strong><div class="sig-line"></div><div class="small">${esc(settings.warrantyEngineer)}, тел. ${esc(settings.phone)}</div></div>
  </div>`;
  openPrintableWindow(`Уведомление_отказ_ТО_${ave.serialNumber}`, html);
}
