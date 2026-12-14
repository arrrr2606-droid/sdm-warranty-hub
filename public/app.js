import { TARIFFS, LIMITS, PHOTO_SLOTS, AVE_CHECKLIST_ITEMS, PLANTS, TIME_NORMS } from './norms.js';
import {
  IS_CLOUD_MODE,
  getCloudConfig,
  setCloudConfig,
  clearCloudToken,
  buildInviteLink,
  apiRequest,
  resolveAssetUrl,
  download1cCsv
} from './storage.js';
import {
  calculateClaimTotals,
  generateForm41,
  generateForm42,
  generateForm43,
  generateForm44,
  generateForm45,
  generateForm46,
  generateForm47,
  generateForm48,
  generateForm49,
  generateAVE,
  generateToRefusalNotice
} from './forms.js';

const state = {
  db: null,
  tab: 'dashboard',
  selectedClaimId: null,
  claimSubtab: 'main',
  selectedAveId: null,
  selectedReportId: null
};

// Точные статусы из 1С:ERP СДМ (раздел «Претензии»)
const CLAIM_STATUSES = {
  new: { label: 'Новые (рег. 48ч)', cls: 'danger' },
  registered: { label: 'Зарегистрирована (ждем СДМ)', cls: 'warn' },
  rework: { label: 'Отправлено на доработку', cls: 'danger' },
  approved: { label: 'В работе / Согласована', cls: 'info' },
  repair_done: { label: 'Ремонт выполнен (АВР 5 дн.)', cls: 'warn' },
  calc_sent: { label: 'Калькуляция в работе', cls: 'info' },
  closed: { label: 'Удовлетворенные / Завершенные', cls: 'ok' },
  expired: { label: 'Отклонено по сроку давности', cls: 'neutral' },
  rejected: { label: 'Неудовлетворенные', cls: 'neutral' }
};

// Точные статусы Калькуляции из 1С:ERP СДМ (раздел «Калькуляции»)
const CALC_STATUSES = {
  none: { label: 'Не создана', cls: 'neutral' },
  prepared: { label: 'Подготовлена', cls: 'info' },
  sc_rework: { label: 'На доработке у СЦ', cls: 'danger' },
  plant_approved: { label: 'Согласована заводом', cls: 'info' },
  plant_rework: { label: 'На доработке у завода', cls: 'warn' },
  omg_approved: { label: 'Утверждена ОМГ (в Отчет 4.6)', cls: 'ok' },
  rejected: { label: 'Отклонена', cls: 'danger' }
};

function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('ru-RU', { maximumFractionDigits: 0 }) + ' ₽';
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('ru-RU');
}

function hoursBetween(isoA, now = Date.now()) {
  if (!isoA) return null;
  return (now - new Date(isoA).getTime()) / (3600 * 1000);
}

function daysBetween(isoA, now = Date.now()) {
  if (!isoA) return null;
  return (now - new Date(isoA).getTime()) / (24 * 3600 * 1000);
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2600);
}

async function api(url, method = 'GET', body = null) {
  return apiRequest(url, method, body);
}

function renderCloudLogin(errMsg = '') {
  const cfg = getCloudConfig();
  const root = document.getElementById('app-root');
  root.innerHTML = `
    <div style="max-width:520px;margin:40px auto;">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Подключение к закрытой базе данных (GitHub)</h2>
            <p class="muted" style="margin:4px 0 0;font-size:12.5px;">Введите ключ доступа один раз — он сохранится в этом браузере. Аккаунт GitHub сотрудникам не требуется.</p>
          </div>
        </div>
        ${errMsg ? `<div class="alert-item danger">${esc(errMsg)}</div>` : ''}
        <form id="cloud-login-form" class="form-grid" style="grid-template-columns:1fr;">
          <div class="field"><label>Владелец репозитория</label><input name="owner" value="${esc(cfg.owner)}" required /></div>
          <div class="field"><label>Приватный репозиторий базы данных</label><input name="repo" value="${esc(cfg.repo)}" required /></div>
          <div class="field"><label>Ключ доступа (GitHub Fine-grained Token)</label><input type="password" name="token" value="${esc(cfg.token)}" placeholder="github_pat_..." required /></div>
          <button type="submit" class="btn btn-primary" style="justify-content:center;padding:10px;">Подключиться к базе</button>
        </form>
        <div class="muted" style="margin-top:14px;font-size:12px;">
          Все рекламации, АВЭ, фотоотчеты 4.9 и выписки ЭПСМ сохраняются в ваш приватный репозиторий <strong>${esc(cfg.owner)}/${esc(cfg.repo)}</strong> и синхронизируются между всеми сотрудниками (Уфа, Казань, выездные бригады).
        </div>
      </div>
    </div>
  `;
  const form = document.getElementById('cloud-login-form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    setCloudConfig(data);
    await loadState();
  };
}

async function loadState() {
  const badge = document.getElementById('storage-mode-badge');
  const logoutBtn = document.getElementById('btn-logout-cloud');
  if (IS_CLOUD_MODE) {
    const cfg = getCloudConfig();
    if (badge) badge.textContent = `Облако: ${cfg.repo}`;
    if (logoutBtn) {
      logoutBtn.style.display = 'inline-flex';
      logoutBtn.onclick = () => { clearCloudToken(); renderCloudLogin(); };
    }
    if (!cfg.token) {
      renderCloudLogin();
      return;
    }
  } else {
    if (badge) badge.textContent = 'Режим: локальный Mac';
  }
  try {
    state.db = await api('/api/state');
    render();
  } catch (err) {
    if (IS_CLOUD_MODE) {
      renderCloudLogin(err.message === 'AUTH_REQUIRED' ? '' : err.message);
    } else {
      document.getElementById('app-root').innerHTML = `<div class="card"><div class="alert-item danger">Ошибка загрузки: ${esc(err.message)}</div></div>`;
    }
  }
}

// Compute all active deadline alerts per SDM / UMG contract rules
function computeAlerts() {
  const alerts = [];
  const { claims, commissionings, defectiveParts, reports } = state.db;

  for (const c of claims) {
    if (c.status === 'closed' || c.status === 'rejected') continue;

    // 1. 48 hours to register in 1C ERP
    if (!c.erpRegisteredAt && c.claimReceivedAt) {
      const h = hoursBetween(c.claimReceivedAt);
      const left = Math.round(48 - h);
      alerts.push({
        level: left <= 12 ? 'danger' : 'warn',
        title: `Регистрация в 1С:ERP (48 ч): ${c.model} (${c.serialNumber})`,
        desc: left < 0 ? `ПРОСРОЧЕНО на ${Math.abs(left)} ч! Срочно заведите в 1С:ERP.` : `Осталось ${left} ч до дедлайна 48 часов (п. 2.3 СДД).`,
        actionTab: 'claims',
        actionId: c.id
      });
    }

    // 2. 5 calendar days after repair to upload AVR + photos
    if (c.repairCompletedAt && !c.avrUploadedAt) {
      const d = daysBetween(c.repairCompletedAt);
      const left = Math.ceil(5 - d);
      alerts.push({
        level: left <= 2 ? 'danger' : 'warn',
        title: `Загрузка АВР и фотоотчета 4.9 (5 дн.): ${c.avrNumber || c.serialNumber}`,
        desc: left < 0 ? `ПРОСРОЧЕНО на ${Math.abs(left)} дн.! Риск отказа в гарантии (п. 2.4 СДД).` : `Осталось ${left} дн. загрузить АВР и фотоотчет в 1С:ERP.`,
        actionTab: 'claims',
        actionId: c.id
      });
    }

    // 3. 30 calendar days hard limit
    const baseDate = c.partsReceivedAt || c.claimReceivedAt;
    if (baseDate && !c.calcApprovedAt) {
      const d = daysBetween(baseDate);
      const left = Math.ceil(30 - d);
      if (left <= 10) {
        alerts.push({
          level: left <= 4 ? 'danger' : 'warn',
          title: `Предельный срок 30 дней (п. 2.6.1 СДД): ${c.model} (${c.serialNumber})`,
          desc: left < 0 ? `ПРОСРОЧЕН 30-дневный срок на ${Math.abs(left)} дн.!` : `Осталось ${left} дн. на подачу полного пакета (АВР + Калькуляция).`,
          actionTab: 'claims',
          actionId: c.id
        });
      }
    }
  }

  for (const a of commissionings) {
    // 5 working days (approx 7 cal days) to upload AVE
    if (a.clientHandoverDate && !a.erpUploadedAt) {
      const d = daysBetween(a.clientHandoverDate);
      const left = Math.ceil(5 - d);
      alerts.push({
        level: left <= 1 ? 'danger' : 'warn',
        title: `Загрузка АВЭ в 1С:ERP (5 раб. дн.): ${a.model} (${a.serialNumber})`,
        desc: left < 0 ? `Просрочена постановка на гарантийный учет!` : `Осталось ~${left} дн. внести АВЭ № ${a.aveNumber} в 1С:ERP (п. 2.2.1 СДД).`,
        actionTab: 'ave',
        actionId: a.id
      });
    }
    // 10 working days for service contract
    if (a.clientHandoverDate && !a.serviceContractSigned && !a.serviceContractRefused) {
      const d = daysBetween(a.clientHandoverDate);
      if (d >= 5) {
        alerts.push({
          level: d > 10 ? 'danger' : 'info',
          title: `Договор на ТО с клиентом (10 раб. дн.): ${a.clientName}`,
          desc: `Необходимо подписать договор ТО по ${a.model} (${a.serialNumber}) или уведомить СДМ об отказе (п. 2.2.2 СДД).`,
          actionTab: 'ave',
          actionId: a.id
        });
      }
    }
    // 6-month warehouse warranty burn check
    if (a.dealerSaleDate && a.clientHandoverDate) {
      const stockDays = (new Date(a.clientHandoverDate) - new Date(a.dealerSaleDate)) / (24 * 3600 * 1000);
      if (stockDays > 180) {
        alerts.push({
          level: 'warn',
          title: `Превышен срок стоянки > 6 мес.: ${a.model} (${a.serialNumber})`,
          desc: `Техника стояла ${Math.round(stockDays)} дн. — часть гарантии завода сгорела, учтите риск.`,
          actionTab: 'ave',
          actionId: a.id
        });
      }
    }
  }

  for (const p of defectiveParts) {
    if (p.status === 'requested' && p.sdmRequestedAt && !p.shippedAt) {
      const left = Math.ceil(5 - daysBetween(p.sdmRequestedAt));
      alerts.push({
        level: left <= 2 ? 'danger' : 'warn',
        title: `Отгрузка дефектной детали в СДМ (5 раб. дн.): ${p.partName}`,
        desc: left < 0 ? `Просрочена отгрузка детали по М-15!` : `Осталось ${left} дн. отправить деталь с биркой 4.5 и накладной М-15.`,
        actionTab: 'parts',
        actionId: p.id
      });
    }
    if (p.status === 'stored' && p.calcApprovedDate) {
      const daysStored = daysBetween(p.calcApprovedDate);
      if (daysStored >= 180) {
        alerts.push({
          level: 'info',
          title: `Истекли 180 дней хранения — можно утилизировать: ${p.partName}`,
          desc: `Сформируйте Акт утилизации (форма 4.4) и отправьте в СДМ (п. 2.10 СДД).`,
          actionTab: 'parts',
          actionId: p.id
        });
      }
    }
  }

  for (const r of reports) {
    if (r.originalsReceivedAt && !r.paidAt) {
      const d = daysBetween(r.originalsReceivedAt);
      const left = Math.ceil(60 - d);
      if (left <= 10) {
        alerts.push({
          level: left < 0 ? 'danger' : 'info',
          title: `Контроль оплаты 60 дней: ${r.actNumber} (${r.periodLabel})`,
          desc: left < 0 ? `СДМ просрочил оплату на ${Math.abs(left)} дн.!` : `До плановой оплаты от СДМ осталось ${left} дн.`,
          actionTab: 'reports',
          actionId: r.id
        });
      }
    }
  }

  for (const s of (state.db.subsidies || [])) {
    if (s.handoverDate && !s.scansSentAt) {
      const left = Math.ceil(3 - daysBetween(s.handoverDate));
      alerts.push({
        level: 'danger',
        title: `СУБСИДИЯ МИНПРОМТОРГ (3 раб. дн. — сканы на sales@umg.ru): ${s.model} (${s.serialNumber})`,
        desc: left < 0
          ? `ПРОСРОЧЕНО! Риск штрафа 10% + возврат субсидии ${fmtMoney(s.subsidyAmount)}!`
          : `Осталось ${left} дн. отправить сканы (ДКП, спец., акт, УПД, платежки) на sales@umg.ru!`,
        actionTab: 'subsidies',
        actionId: s.id
      });
    }
    if (s.scansApprovedAt && !s.paperSentAt) {
      const left = Math.ceil(10 - daysBetween(s.scansApprovedAt));
      alerts.push({
        level: left <= 3 ? 'danger' : 'warn',
        title: `СУБСИДИЯ МИНПРОМТОРГ (10 раб. дн. — бумага в Москву): ${s.model}`,
        desc: left < 0 ? `Просрочена отправка заверенных копий в СДМ!` : `Осталось ${left} дн. отправить заверенные копии в СДМ.`,
        actionTab: 'subsidies',
        actionId: s.id
      });
    }
  }

  return alerts;
}

// Жесткий аудит рекламации перед отправкой в 1С:ERP (защита от отказов СДМ)
function auditClaim(c) {
  const checks = [];
  const ch = c.checks || {};
  const tr = c.travel || {};
  const photos = c.photos || {};

  checks.push(c.erpNumber ? { ok: true, msg: `Номер 1С:ERP указан (${c.erpNumber})` } : { err: true, msg: 'Нет номера 1С:ERP (зарегистрируйте за 48 ч!)' });
  checks.push(c.serialNumber && c.serialNumber !== 'Б/Н' ? { ok: true, msg: `Заводской № указан (${c.serialNumber})` } : { err: true, msg: 'Не указан заводской номер техники' });
  checks.push(Number(c.motohours) > 0 ? { ok: true, msg: `Наработка указана (${c.motohours} м/ч)` } : { err: true, msg: 'Не указана наработка (моточасы)' });
  checks.push(c.engineModel && c.engineSerial ? { ok: true, msg: 'Модель и № двигателя заполнены' } : { wrn: true, msg: 'Заполните модель и заводской № двигателя' });
  checks.push(c.defectDescription?.trim().length >= 10 ? { ok: true, msg: 'Описание дефекта заполнено' } : { err: true, msg: 'Слишком короткое или пустое описание дефекта' });

  const requiredPhotoKeys = ['photo1', 'photo2', 'photo3', 'photo5', 'photo6', 'photo10'];
  const missingPhotos = requiredPhotoKeys.filter(k => !photos[k]).length;
  checks.push(missingPhotos === 0
    ? { ok: true, msg: 'Все 6 обязательных кадров фотоотчета 4.9 загружены' }
    : { err: true, msg: `В фотоотчете 4.9 не хватает ${missingPhotos} обязат. фото (шильдик, м/ч, вид, дефект, узел, итог)` });

  if ((c.works || []).length === 0) {
    checks.push({ err: true, msg: 'В калькуляции не добавлено ни одной работы из Приложения №5' });
  } else {
    checks.push({ ok: true, msg: `Работы по Приложению №5 добавлены (${c.works.length} поз.)` });
  }

  if (Number(tr.distanceKm || 0) > 0) {
    checks.push(ch.hasYandexScreenshot
      ? { ok: true, msg: 'Маршрутный лист и скриншот Яндекс.Карт приложены' }
      : { err: true, msg: 'Есть пробег: приложите маршрутный лист + скриншот Яндекс.Карт!' });
  }

  if (Number(tr.tripsCount || 1) > 1) {
    checks.push(ch.hasMultiTripApproval
      ? { ok: true, msg: 'Есть письменное согласование СДМ на повторный выезд' }
      : { err: true, msg: 'Выездов > 1: без письменного согласия СДМ повторный выезд не оплатят!' });
  }

  if ((c.parts || []).length > 0) {
    checks.push(ch.hasPartsInvoices
      ? { ok: true, msg: 'Накладные закупки запчастей приложены' }
      : { err: true, msg: 'Приложите копии накладных закупки запчастей (п. 4.2 СДД)' });

    const inWarehouse = state.db.defectiveParts.some(p => p.claimId === c.id);
    checks.push(inWarehouse
      ? { ok: true, msg: 'Снятые детали поставлены на склад (таймер 180 дн.)' }
      : { wrn: true, msg: 'Не забудьте перенести снятые детали на склад (180 дн. + бирка 4.5)' });
  }

  if (c.isYmz || c.workType === 'ymz') {
    checks.push(c.workType === 'ymz'
      ? { ok: true, msg: 'Тариф ЯМЗ выбран верно (2 300 ₽/н-ч)' }
      : { err: true, msg: 'Для двигателя ЯМЗ выберите тариф ЯМЗ (2 300 ₽/н-ч)!' });
    checks.push(ch.hasSurYmzRegistered
      ? { ok: true, msg: 'Рекламация заведена в СУР ЯМЗ' }
      : { err: true, msg: 'По ЯМЗ обязательно завести рекламацию в системе СУР ЯМЗ!' });
    checks.push(ch.hasYmzFundPhrase
      ? { ok: true, msg: 'В заявке дилеру ЯМЗ указано «для гарантийного фонда/ремонта»' }
      : { wrn: true, msg: 'Убедитесь, что при заказе з/ч ЯМЗ указано «для гарантийного фонда/ремонта»' });
  }

  const errors = checks.filter(x => x.err);
  const warnings = checks.filter(x => x.wrn);
  return { checks, errors, warnings, status: errors.length ? 'fail' : warnings.length ? 'warn' : 'pass' };
}

function auditAve(a) {
  const checks = [];
  checks.push(a.serialNumber ? { ok: true, msg: `Заводской № указан (${a.serialNumber})` } : { err: true, msg: 'Не указан заводской № техники' });
  checks.push(a.engineModelSerial ? { ok: true, msg: 'Модель и № двигателя указаны' } : { err: true, msg: 'Не указаны модель и № двигателя' });
  checks.push(a.clientName && a.clientContact ? { ok: true, msg: 'Данные клиента заполнены' } : { err: true, msg: 'Не заполнены данные клиента / контактного лица' });
  const hasDefectMark = Object.values(a.checklist || {}).includes('x');
  if (hasDefectMark && (!a.remarks || a.remarks.trim().length < 5)) {
    checks.push({ err: true, msg: 'В чек-листе есть отметка «x» (отклонение), но не заполнена Ведомость несоответствий!' });
  } else {
    checks.push({ ok: true, msg: 'Чек-лист 32 пункта проверен корректно' });
  }
  checks.push(a.erpUploadedAt ? { ok: true, msg: `АВЭ загружен в 1С:ERP (${fmtDate(a.erpUploadedAt)})` } : { wrn: true, msg: 'Загрузите АВЭ в 1С:ERP в течение 5 раб. дней (без этого нет гарантии!)' });
  if (a.serviceContractRefused) {
    checks.push({ wrn: true, msg: 'Клиент отказался от ТО — распечатайте и отправьте в СДМ Уведомление об отказе!' });
  }
  const errors = checks.filter(x => x.err);
  const warnings = checks.filter(x => x.wrn);
  return { checks, errors, warnings, status: errors.length ? 'fail' : warnings.length ? 'warn' : 'pass' };
}

function updateBadges(alerts) {
  const dangerCount = alerts.filter(a => a.level === 'danger' || a.level === 'warn').length;
  const bAlerts = document.getElementById('badge-alerts');
  bAlerts.textContent = dangerCount;
  bAlerts.className = `nav-badge ${dangerCount > 0 ? 'danger' : ''}`;
  document.getElementById('badge-claims').textContent = state.db.claims.filter(c => c.status !== 'closed').length;
  document.getElementById('badge-ave').textContent = state.db.commissionings.length;
  document.getElementById('badge-parts').textContent = state.db.defectiveParts.filter(p => p.status !== 'disposed').length;
  document.getElementById('badge-reports').textContent = state.db.reports.filter(r => !r.paidAt).length;
  const subPending = (state.db.subsidies || []).filter(s => !s.paperSentAt).length;
  const bSub = document.getElementById('badge-subsidies');
  if (bSub) {
    bSub.textContent = subPending;
    bSub.className = `nav-badge ${subPending > 0 ? 'danger' : ''}`;
  }

  document.querySelectorAll('#main-nav .nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === state.tab);
  });
}

// ======================= RENDERERS =======================

function render() {
  if (!state.db) return;
  const alerts = computeAlerts();
  updateBadges(alerts);

  const root = document.getElementById('app-root');
  if (state.tab === 'dashboard') root.innerHTML = renderDashboard(alerts);
  else if (state.tab === 'claims') root.innerHTML = state.selectedClaimId ? renderClaimDetail() : renderClaimsList();
  else if (state.tab === 'ave') root.innerHTML = state.selectedAveId ? renderAveDetail() : renderAveList();
  else if (state.tab === 'parts') root.innerHTML = renderParts();
  else if (state.tab === 'reports') root.innerHTML = renderReports();
  else if (state.tab === 'subsidies') root.innerHTML = renderSubsidies();
  else if (state.tab === 'settings') root.innerHTML = renderSettings();

  bindEvents();
}

function renderDashboard(alerts) {
  const { claims, defectiveParts, reports } = state.db;
  const activeClaims = claims.filter(c => c.status !== 'closed' && c.status !== 'rejected');
  const pendingSum = activeClaims.reduce((s, c) => s + calculateClaimTotals(c).grandTotal, 0);
  const unpaidReportsSum = reports.filter(r => !r.paidAt).reduce((s, r) => s + (r.items || []).reduce((x, i) => x + Number(i.amount || 0), 0), 0);
  const storedParts = defectiveParts.filter(p => p.status === 'stored' || p.status === 'requested').length;

  return `
    <div class="topbar">
      <div>
        <h1>Дашборд гарантийной службы</h1>
        <p>Контроль жестких сроков ООО «СДМ» (UMG) · ${esc(state.db.settings.dealerName)}</p>
      </div>
      <div class="actions-row">
        <button class="btn btn-primary" data-action="new-claim">+ Новая рекламация</button>
        <button class="btn btn-outline" data-action="new-ave">+ Ввод в эксплуатацию (АВЭ)</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card ${alerts.some(a => a.level === 'danger') ? 'danger' : 'ok'}">
        <div class="kpi-label">Горящие дедлайны</div>
        <div class="kpi-val">${alerts.length}</div>
        <div class="kpi-sub">48ч / 5дн / 30дн / 180дн</div>
      </div>
      <div class="kpi-card warn">
        <div class="kpi-label">В работе по гарантии</div>
        <div class="kpi-val">${activeClaims.length}</div>
        <div class="kpi-sub">На сумму ${fmtMoney(pendingSum)}</div>
      </div>
      <div class="kpi-card info">
        <div class="kpi-label">Ждем оплаты от СДМ</div>
        <div class="kpi-val">${fmtMoney(unpaidReportsSum)}</div>
        <div class="kpi-sub">Срок оплаты: 60 кал. дней</div>
      </div>
      <div class="kpi-card ok">
        <div class="kpi-label">Деталей на хранении</div>
        <div class="kpi-val">${storedParts}</div>
        <div class="kpi-sub">Хранение 180 дн. с биркой 4.5</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Контроль сроков и рисков отказа в возмещении</h2>
      </div>
      ${alerts.length === 0
        ? '<p class="muted">Все сроки по договору с ООО «СДМ» соблюдены. Просрочек нет.</p>'
        : alerts.map(a => `
          <div class="alert-item ${a.level}">
            <div>
              <div class="fw-bold">${esc(a.title)}</div>
              <div class="muted" style="font-size:12.5px;">${esc(a.desc)}</div>
            </div>
            <button class="btn btn-outline btn-sm" data-goto-tab="${a.actionTab}" data-goto-id="${a.actionId}">Открыть →</button>
          </div>
        `).join('')}
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Шпаргалка по срокам Сервис-Дилерского договора</h2>
      </div>
      <div class="form-grid" style="font-size:12.5px;">
        <div><strong>48 часов</strong> — регистрация рекламации в 1С:ERP + фото</div>
        <div><strong>7 раб. дней</strong> — выполнение гарантийного ремонта</div>
        <div><strong>5 кал. дней</strong> — загрузка АВР и фотоотчета 4.9</div>
        <div><strong>30 кал. дней</strong> — предельный срок сдачи всего пакета</div>
        <div><strong>5 раб. дней</strong> — загрузка АВЭ в 1С:ERP после ввода</div>
        <div><strong>10 раб. дней</strong> — заключение договора ТО с клиентом</div>
        <div><strong>180 кал. дней</strong> — хранение дефектных деталей с биркой 4.5</div>
        <div><strong>60 кал. дней</strong> — оплата от СДМ после получения оригиналов</div>
      </div>
    </div>
  `;
}

// ======================= CLAIMS MODULE =======================

function renderClaimsList() {
  const rows = state.db.claims.map(c => {
    const st = CLAIM_STATUSES[c.status] || { label: c.status, cls: 'neutral' };
    const calc = calculateClaimTotals(c);
    const photoCount = Object.keys(c.photos || {}).filter(k => c.photos[k]).length;
    return `
      <tr>
        <td><strong>${esc(c.erpNumber || 'Не в ERP')}</strong><br/><span class="muted" style="font-size:11.5px;">${esc(c.avrNumber || 'без АВР')}</span></td>
        <td><strong>${esc(c.model)}</strong><br/><span class="muted" style="font-size:11.5px;">Зав. № ${esc(c.serialNumber)} · ${esc(c.plant)}</span></td>
        <td>${esc(c.clientName)}<br/><span class="muted" style="font-size:11.5px;">${esc(c.motohours)} м/ч</span></td>
        <td><span class="badge ${st.cls}">${esc(st.label)}</span>${c.isYmz ? ' <span class="badge info">ЯМЗ</span>' : ''}</td>
        <td><strong>${fmtMoney(calc.grandTotal)}</strong><br/><span class="muted" style="font-size:11.5px;">${calc.totalHours} н/ч · фото ${photoCount}/10</span></td>
        <td>
          <div class="actions-row">
            <button class="btn btn-primary btn-sm" data-open-claim="${c.id}">Открыть</button>
            <button class="btn btn-outline btn-sm" data-print-form="41" data-id="${c.id}">4.1</button>
            <button class="btn btn-outline btn-sm" data-print-form="42" data-id="${c.id}">4.2</button>
            <button class="btn btn-outline btn-sm" data-print-form="43" data-id="${c.id}">4.3</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-claim="${c.id}" title="Удалить рекламацию">Удалить</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div class="topbar">
      <div>
        <h1>Рекламации и гарантийные ремонты</h1>
        <p>Единая карточка дела: контроль сроков, калькулятор Приложения № 5, фотоотчет 4.9 и печать всех бланков</p>
      </div>
      <div class="actions-row">
        <label class="btn btn-dark" style="cursor:pointer;">
          📄 Создать из ЭПСМ (PDF/XML)
          <input type="file" id="new-claim-from-epsm" accept=".pdf,.xml,.png,.jpg,.jpeg,.webp" style="display:none;" />
        </label>
        <button class="btn btn-primary" data-action="new-claim">+ Новая рекламация</button>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>№ ERP / АВР</th><th>Техника и завод</th><th>Клиент / м.ч.</th><th>Статус</th><th>Возмещение / Фото</th><th>Действия</th></tr>
          </thead>
          <tbody>${rows || '<tr><td colspan="6" class="muted">Нет рекламаций</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderGateBox(title, audit) {
  const label = audit.status === 'pass'
    ? 'ГОТОВО К ОТПРАВКЕ В 1С:ERP — рисков отказа нет'
    : audit.status === 'warn'
      ? `ЕСТЬ ЗАМЕЧАНИЯ (${audit.warnings.length}) — проверьте перед отправкой`
      : `СТОП! ЕСТЬ КРИТИЧЕСКИЕ ОШИБКИ (${audit.errors.length}) — СДМ может отказать в оплате`;
  return `
    <div class="gate-box ${audit.status}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong>${esc(title)}: ${label}</strong>
      </div>
      <div class="gate-list">
        ${audit.checks.map(it => `
          <div class="gate-item ${it.err ? 'err' : it.wrn ? 'wrn' : 'ok'}">
            <span>${it.err ? '✖' : it.wrn ? '⚠' : '✓'}</span>
            <span>${esc(it.msg)}</span>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function renderClaimDetail() {
  const c = state.db.claims.find(x => x.id === state.selectedClaimId);
  if (!c) { state.selectedClaimId = null; return renderClaimsList(); }
  const calc = calculateClaimTotals(c);
  const audit = auditClaim(c);
  const photoCount = Object.keys(c.photos || {}).filter(k => c.photos[k]).length;

  return `
    <div class="topbar">
      <div>
        <button class="btn btn-outline btn-sm" data-action="back-claims" style="margin-bottom:6px;">← К списку рекламаций</button>
        <h1>${esc(c.model)} — Зав. № ${esc(c.serialNumber)}</h1>
        <p>${esc(c.clientName)} · ${esc(c.plant)} · Возмещение: <strong>${fmtMoney(calc.grandTotal)}</strong></p>
      </div>
      <div class="actions-row">
        <a class="btn btn-primary btn-sm" href="${esc(state.db.settings.erpUrl || 'https://web1c.umg-sdm.com/erp24/ru/')}" target="_blank" rel="noopener" style="text-decoration:none;">1С:ERP СДМ ↗</a>
        <button class="btn btn-outline btn-sm" data-copy-erp="${c.id}">Копировать для 1С:ERP</button>
        <button class="btn btn-outline btn-sm" data-print-form="41" data-id="${c.id}">Бланк 4.1</button>
        <button class="btn btn-outline btn-sm" data-print-form="42" data-id="${c.id}">АВР 4.2</button>
        <button class="btn btn-outline btn-sm" data-print-form="43" data-id="${c.id}">Кальк. 4.3</button>
        <button class="btn btn-outline btn-sm" data-print-form="48" data-id="${c.id}">Заявка ЗЧ 4.8</button>
        <button class="btn btn-dark btn-sm" data-print-form="49" data-id="${c.id}">Фотоотчет 4.9 (${photoCount}/10)</button>
        <button class="btn btn-danger btn-sm" data-delete-claim="${c.id}">Удалить</button>
      </div>
    </div>

    ${renderGateBox('Защита от ошибок СДМ', audit)}

    <div class="subtabs">
      <button class="subtab ${state.claimSubtab === 'main' ? 'active' : ''}" data-subtab="main">1. Карточка и сроки</button>
      <button class="subtab ${state.claimSubtab === 'calc' ? 'active' : ''}" data-subtab="calc">2. Калькулятор (Прил. №5) — ${fmtMoney(calc.grandTotal)}</button>
      <button class="subtab ${state.claimSubtab === 'photos' ? 'active' : ''}" data-subtab="photos">3. Фотоотчет 4.9 (${photoCount}/10)</button>
    </div>

    ${state.claimSubtab === 'main' ? renderClaimMainTab(c) : ''}
    ${state.claimSubtab === 'calc' ? renderClaimCalcTab(c, calc) : ''}
    ${state.claimSubtab === 'photos' ? renderClaimPhotosTab(c) : ''}
  `;
}

function renderClaimMainTab(c) {
  return `
    <form id="claim-main-form" class="card">
      <div class="card-header">
        <h2 class="card-title">Основные сведения и контрольные даты</h2>
        <div class="actions-row">
          <label class="btn btn-dark btn-sm" style="cursor:pointer;">
            📄 Заполнить из ЭПСМ (PDF/XML/скан)
            <input type="file" id="claim-epsm-upload" accept=".pdf,.xml,.png,.jpg,.jpeg,.webp" style="display:none;" />
          </label>
          ${c.epsmFileUrl ? `<a class="btn btn-outline btn-sm" href="${esc(c.epsmFileUrl)}" target="_blank" style="text-decoration:none;">Открыть ЭПСМ ${esc(c.epsmNumber || '')} ↗</a>` : ''}
          <button type="submit" class="btn btn-primary">Сохранить изменения</button>
        </div>
      </div>
      <div class="form-grid">
        <div class="field">
          <label>Статус претензии (как в 1С:ERP)</label>
          <select name="status">
            ${Object.entries(CLAIM_STATUSES).map(([k, v]) => `<option value="${k}" ${c.status === k ? 'selected' : ''}>${v.label}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Статус калькуляции (как в 1С:ERP)</label>
          <select name="calcStatus">
            ${Object.entries(CALC_STATUSES).map(([k, v]) => `<option value="${k}" ${(c.calcStatus || 'none') === k ? 'selected' : ''}>${v.label}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Код претензии / № в 1С:ERP</label><input name="erpNumber" value="${esc(c.erpNumber)}" placeholder="Код из 1С:ERP" /></div>
        <div class="field"><label>Номер акта (АВР 4.2)</label><input name="avrNumber" value="${esc(c.avrNumber)}" placeholder="АВР-26/001" /></div>
        <div class="field"><label>Документ основание (для «Ремонт» в 1С)</label><input name="baseDoc" value="${esc(c.baseDoc || c.erpNumber)}" placeholder="Претензия №..." /></div>
        <div class="field">
          <label>Состояние техники (1С:ERP)</label>
          <select name="equipmentState">
            <option value="Простаивает" ${c.equipmentState === 'Простаивает' ? 'selected' : ''}>Простаивает</option>
            <option value="В работе с ограничениями" ${c.equipmentState === 'В работе с ограничениями' ? 'selected' : ''}>В работе с ограничениями</option>
            <option value="В работе" ${c.equipmentState === 'В работе' ? 'selected' : ''}>В работе</option>
          </select>
        </div>
        <div class="field">
          <label>Сервисный центр</label>
          <select name="centerId">
            ${(state.db.settings.centers || []).map(ct => `<option value="${ct.id}" ${c.centerId === ct.id ? 'selected' : ''}>${esc(ct.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Производитель (Завод)</label>
          <select name="plant">
            ${PLANTS.map(p => `<option value="${esc(p)}" ${c.plant === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Техника (Модель)</label><input name="model" value="${esc(c.model)}" /></div>
        <div class="field"><label>Зав. номер (ключ поиска в 1С:ERP!)</label><input name="serialNumber" value="${esc(c.serialNumber)}" /></div>
        <div class="field"><label>Модель двигателя</label><input name="engineModel" value="${esc(c.engineModel)}" /></div>
        <div class="field"><label>Заводской № двигателя</label><input name="engineSerial" value="${esc(c.engineSerial)}" /></div>
        <div class="field"><label>Наработка (моточасов)</label><input type="number" name="motohours" value="${esc(c.motohours)}" /></div>
        <div class="field"><label>Дата выпуска</label><input type="date" name="manufactureDate" value="${esc(c.manufactureDate)}" /></div>
        <div class="field"><label>Дата постановки (ввода в экспл.)</label><input type="date" name="commissioningDate" value="${esc(c.commissioningDate)}" /></div>
        <div class="field"><label>Конечный клиент</label><input name="clientName" value="${esc(c.clientName)}" /></div>
        <div class="field"><label>Регион эксплуатации</label><input name="region" value="${esc(c.region || 'Республика Башкортостан')}" /></div>
        <div class="field"><label>Населенный пункт</label><input name="city" value="${esc(c.city || '')}" placeholder="г. Стерлитамак" /></div>
        <div class="field"><label>Ответственное лицо клиента</label><input name="clientContact" value="${esc(c.clientContact)}" /></div>
        <div class="field"><label>Контактный телефон</label><input name="clientPhone" value="${esc(c.clientPhone)}" /></div>
        <div class="field"><label>Машинист (ФИО)</label><input name="operatorName" value="${esc(c.operatorName)}" /></div>
        <div class="field"><label>Менеджер ДПО (в СДМ)</label><input name="dpoManager" value="${esc(c.dpoManager || '')}" placeholder="ФИО менеджера ДПО" /></div>
        <div class="field"><label>Классификатор / характер дефекта</label><input name="defectCharacter" value="${esc(c.defectCharacter || '')}" placeholder="Гидросистема / течь / отказ" /></div>
        <div class="field"><label>Расчетная дата выезда на ремонт</label><input type="date" name="plannedVisitDate" value="${esc(c.plannedVisitDate || '')}" /></div>
        <div class="field"><label>Расчетная дата отгрузки запчастей</label><input type="date" name="plannedPartsDate" value="${esc(c.plannedPartsDate || '')}" /></div>
        <div class="field full"><label>Адрес местонахождения техники</label><input name="clientAddress" value="${esc(c.clientAddress)}" /></div>
        <div class="field full"><label>Описание претензии / детальное описание дефекта</label><textarea name="defectDescription" rows="2">${esc(c.defectDescription)}</textarea></div>
        <div class="field"><label>Исполнители работ (ФИО)</label><input name="executors" value="${esc(c.executors)}" /></div>
        <div class="field"><label>Мероприятия (текущие действия) / Выводы</label><input name="conclusions" value="${esc(c.conclusions)}" /></div>
      </div>

      <div style="margin-top:14px;padding:10px 12px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;font-size:12px;color:#1e3a8a;">
        <strong>Памятка по вводу в 1С:ERP СДМ (СДМ ЕРП 2.5):</strong>
        1) В «Претензии» нажмите <b>Создать</b> → введите <b>Зав. номер</b> → <b>Найти технику</b> → заполните поля → нажмите <b>Записать</b> (без записи вкладка <b>Файлы</b> не откроется!) → прикрепите скан 4.1 и фото.
        2) После ремонта создайте документ <b>Ремонт</b> (обязательно укажите <b>Документ основание</b> = Претензия) → <b>Записать</b> → прикрепите АВР 4.2 и фотоотчет 4.9 во вкладку <b>Файлы</b> → перейдите на вкладку <b>Калькуляция</b> → нажмите <b>Ввести калькуляцию</b>.
      </div>

      <h3 style="margin:18px 0 10px;font-size:14px;">Таймлайн соблюдения сроков СДМ</h3>
      <div class="form-grid">
        <div class="field"><label>Получена от клиента (старт 48 ч)</label><input type="date" name="claimReceivedAt" value="${esc((c.claimReceivedAt || '').slice(0, 10))}" /></div>
        <div class="field"><label>Зарегистрирована в 1С:ERP</label><input type="date" name="erpRegisteredAt" value="${esc((c.erpRegisteredAt || '').slice(0, 10))}" /></div>
        <div class="field"><label>Согласована СДМ</label><input type="date" name="sdmApprovedAt" value="${esc((c.sdmApprovedAt || '').slice(0, 10))}" /></div>
        <div class="field"><label>Поступили запчасти (старт 30 дн.)</label><input type="date" name="partsReceivedAt" value="${esc((c.partsReceivedAt || '').slice(0, 10))}" /></div>
        <div class="field"><label>Ремонт выполнен (старт 5 дн. на АВР)</label><input type="date" name="repairCompletedAt" value="${esc((c.repairCompletedAt || '').slice(0, 10))}" /></div>
        <div class="field"><label>АВР и фото загружены в 1С:ERP</label><input type="date" name="avrUploadedAt" value="${esc((c.avrUploadedAt || '').slice(0, 10))}" /></div>
        <div class="field"><label>Калькуляция загружена в 1С:ERP</label><input type="date" name="calcUploadedAt" value="${esc((c.calcUploadedAt || '').slice(0, 10))}" /></div>
        <div class="field"><label>Калькуляция согласована (старт 180 дн.)</label><input type="date" name="calcApprovedAt" value="${esc((c.calcApprovedAt || '').slice(0, 10))}" /></div>
      </div>
    </form>
  `;
}

function renderClaimCalcTab(c, calc) {
  const tr = c.travel || {};
  const normGroups = Object.keys(TIME_NORMS);
  const firstGroup = normGroups[0];

  return `
    ${calc.warnings.map(w => `<div class="alert-item warn"><strong>Внимание:</strong> ${esc(w)}</div>`).join('')}

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">1. Тариф и трудозатраты (справочник Приложения № 5)</h2>
        <div class="actions-row">
          <select id="calc-worktype">
            ${Object.entries(TARIFFS).map(([k, v]) => `<option value="${k}" ${(c.workType || 'warranty') === k ? 'selected' : ''}>${v.label} — ${v.hourRate} ₽/н-ч</option>`).join('')}
          </select>
          <label style="font-size:12.5px;display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" id="calc-diag" ${c.includeDiagHour ? 'checked' : ''} /> +1 н/ч диагностика и документы
          </label>
        </div>
      </div>

      <div class="form-grid" style="background:#f8fafc;padding:12px;border-radius:8px;margin-bottom:12px;">
        <div class="field">
          <label>Раздел справочника Приложения № 5</label>
          <select id="norm-group">
            ${normGroups.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Операция по нормам времени</label>
          <select id="norm-item">
            ${TIME_NORMS[firstGroup].map((op, i) => `<option value="${i}">[${op.code}] ${op.unit}: ${op.name} (${op.hours} н/ч)</option>`).join('')}
          </select>
        </div>
        <div class="field" style="justify-content:flex-end;">
          <button type="button" class="btn btn-primary" id="btn-add-norm">+ Добавить из справочника</button>
        </div>
      </div>

      <table class="data-table">
        <thead><tr><th>Код</th><th>Наименование работы</th><th>Нормо-часы</th><th>Сумма (${calc.tariff.hourRate} ₽/ч)</th><th></th></tr></thead>
        <tbody>
          ${c.includeDiagHour ? `<tr><td>ДИАГ</td><td>Контрольно-диагностические работы и оформление документов (Прил. №5)</td><td>1.00</td><td>${fmtMoney(calc.tariff.hourRate)}</td><td></td></tr>` : ''}
          ${(c.works || []).map((w, idx) => `
            <tr>
              <td>${esc(w.code)}</td>
              <td>${esc(w.name)}</td>
              <td>${esc(w.hours)}</td>
              <td>${fmtMoney(Number(w.hours) * calc.tariff.hourRate)}</td>
              <td><button class="btn btn-danger btn-sm" data-del-work="${idx}">×</button></td>
            </tr>
          `).join('')}
          <tr><td colspan="2"><strong>Итого трудозатраты</strong></td><td><strong>${calc.totalHours} н/ч</strong></td><td><strong>${fmtMoney(calc.laborSum)}</strong></td><td></td></tr>
        </tbody>
      </table>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">2. Запасные части и расходные материалы (по цене закупки)</h2>
        <button type="button" class="btn btn-outline btn-sm" id="btn-move-to-warehouse">→ Перенести детали на склад (180 дн.)</button>
      </div>
      <div class="form-grid" style="background:#f8fafc;padding:12px;border-radius:8px;margin-bottom:12px;">
        <div class="field"><label>Каталожный №</label><input id="new-part-cat" placeholder="Артикул" /></div>
        <div class="field"><label>Наименование детали</label><input id="new-part-name" placeholder="Название (для ЯМЗ — гарант. фонд)" /></div>
        <div class="field"><label>Кол-во</label><input type="number" id="new-part-qty" value="1" min="1" /></div>
        <div class="field"><label>Цена закупки (₽)</label><input type="number" id="new-part-price" value="0" /></div>
        <div class="field" style="justify-content:flex-end;"><button type="button" class="btn btn-primary" id="btn-add-part">+ Добавить деталь</button></div>
      </div>
      <table class="data-table">
        <thead><tr><th>Каталожный №</th><th>Наименование</th><th>Кол-во</th><th>Цена</th><th>Сумма</th><th></th></tr></thead>
        <tbody>
          ${(c.parts || []).map((p, idx) => `
            <tr>
              <td>${esc(p.catalogNo)}</td>
              <td>${esc(p.name)}</td>
              <td>${esc(p.qty)}</td>
              <td>${fmtMoney(p.price)}</td>
              <td>${fmtMoney(Number(p.qty) * Number(p.price))}</td>
              <td><button class="btn btn-danger btn-sm" data-del-part="${idx}">×</button></td>
            </tr>
          `).join('')}
          <tr><td colspan="4"><strong>Итого запчасти</strong></td><td><strong>${fmtMoney(calc.partsSum)}</strong></td><td></td></tr>
        </tbody>
      </table>
    </div>

    <form id="claim-travel-form" class="card">
      <div class="card-header">
        <h2 class="card-title">3. Выезд, командировочные и доставка (лимиты Приложения № 3)</h2>
        <button type="submit" class="btn btn-primary">Сохранить расчет</button>
      </div>
      <div class="form-grid">
        <div class="field">
          <label>Тип сервисного авто</label>
          <select name="vehicleType">
            <option value="van" ${tr.vehicleType !== 'crane' ? 'selected' : ''}>Фургон / пикап (${calc.tariff.kmVan} ₽/км)</option>
            <option value="crane" ${tr.vehicleType === 'crane' ? 'selected' : ''}>ПРМ / кран (${calc.tariff.kmCrane} ₽/км)</option>
          </select>
        </div>
        <div class="field"><label>Маршрут (по Яндекс Картам)</label><input name="route" value="${esc(tr.route)}" /></div>
        <div class="field"><label>Пробег туда-обратно (км)</label><input type="number" name="distanceKm" value="${esc(tr.distanceKm || 0)}" /></div>
        <div class="field"><label>Кол-во выездов (норма: 1)</label><input type="number" name="tripsCount" value="${esc(tr.tripsCount || 1)}" min="1" /></div>
        <div class="field"><label>Суточные: чел.</label><input type="number" name="perDiemPeople" value="${esc(tr.perDiemPeople || 0)}" /></div>
        <div class="field"><label>Суточные: дней</label><input type="number" name="perDiemDays" value="${esc(tr.perDiemDays || 0)}" /></div>
        <div class="field"><label>Ставка суточных (макс. 1 200 ₽)</label><input type="number" name="perDiemRate" value="${esc(tr.perDiemRate || 1200)}" /></div>
        <div class="field"><label>Гостиница: чел.</label><input type="number" name="hotelPeople" value="${esc(tr.hotelPeople || 0)}" /></div>
        <div class="field"><label>Гостиница: ночей</label><input type="number" name="hotelDays" value="${esc(tr.hotelDays || 0)}" /></div>
        <div class="field"><label>Цена гостиницы (макс. 4 500 ₽)</label><input type="number" name="hotelRate" value="${esc(tr.hotelRate || 0)}" /></div>
        <div class="field"><label>Доставка ЗЧ / возврат деталей (₽)</label><input type="number" name="deliveryCost" value="${esc(tr.deliveryCost || 0)}" /></div>
        <div class="field"><label>№ накладной доставки</label><input name="deliveryDoc" value="${esc(tr.deliveryDoc)}" /></div>
      </div>
      <div style="margin-top:14px;">
        <div class="fw-bold" style="font-size:13px;margin-bottom:8px;">Обязательный контроль подтверждающих документов (чтобы СДМ не срезал оплату):</div>
        <div class="form-grid">
          <label class="check-row ${(c.checks?.hasYandexScreenshot) ? 'checked' : ''}"><input type="checkbox" data-claim-check="hasYandexScreenshot" ${c.checks?.hasYandexScreenshot ? 'checked' : ''} /> Приложен маршрутный лист + скриншот Яндекс.Карт</label>
          <label class="check-row ${(c.checks?.hasPartsInvoices) ? 'checked' : ''}"><input type="checkbox" data-claim-check="hasPartsInvoices" ${c.checks?.hasPartsInvoices ? 'checked' : ''} /> Приложены копии накладных закупки запчастей</label>
          <label class="check-row ${(c.checks?.hasMultiTripApproval) ? 'checked' : ''}"><input type="checkbox" data-claim-check="hasMultiTripApproval" ${c.checks?.hasMultiTripApproval ? 'checked' : ''} /> Есть письменное согласие СДМ на повторный выезд (если >1)</label>
          <label class="check-row ${(c.checks?.hasThirdPartyApproval) ? 'checked' : ''}"><input type="checkbox" data-claim-check="hasThirdPartyApproval" ${c.checks?.hasThirdPartyApproval ? 'checked' : ''} /> Есть согласие СДМ на сторонние з/ч (если не у СДМ)</label>
          ${(c.isYmz || c.workType === 'ymz') ? `
          <label class="check-row ${(c.checks?.hasSurYmzRegistered) ? 'checked' : ''}"><input type="checkbox" data-claim-check="hasSurYmzRegistered" ${c.checks?.hasSurYmzRegistered ? 'checked' : ''} /> Заведена рекламация в системе СУР ЯМЗ</label>
          <label class="check-row ${(c.checks?.hasYmzFundPhrase) ? 'checked' : ''}"><input type="checkbox" data-claim-check="hasYmzFundPhrase" ${c.checks?.hasYmzFundPhrase ? 'checked' : ''} /> В заявке дилеру ЯМЗ указано «для гарантийного фонда/ремонта»</label>
          ` : ''}
        </div>
      </div>

      <div style="margin-top:16px;padding:14px;background:#0f172a;color:#fff;border-radius:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <span style="color:#94a3b8;font-size:12px;">Работы: ${fmtMoney(calc.laborSum)} · Запчасти: ${fmtMoney(calc.partsSum)} · Пробег: ${fmtMoney(calc.travelSum)} · Прочее: ${fmtMoney(calc.otherSum)}</span>
          <div style="font-size:20px;font-weight:800;color:#fbbf24;">ИТОГО К ВОЗМЕЩЕНИЮ: ${fmtMoney(calc.grandTotal)}</div>
        </div>
        <button type="button" class="btn btn-primary" data-print-form="43" data-id="${c.id}">Печать Калькуляции 4.3 (PDF / Word)</button>
      </div>
    </form>
  `;
}

function renderClaimPhotosTab(c) {
  const photos = c.photos || {};
  return `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Автосборка фотоотчета по форме 4.9</h2>
          <p class="muted" style="margin:2px 0 0;font-size:12.5px;">Загрузите фото от механика в соответствующие слоты — система сама разложит их по 4 фото на лист A4 с подписями.</p>
        </div>
        <button class="btn btn-primary" data-print-form="49" data-id="${c.id}">Сформировать Фотоотчет 4.9 (PDF / Word)</button>
      </div>
      <div class="photo-slots">
        ${PHOTO_SLOTS.map(slot => {
          const url = photos[slot.key];
          return `
            <div class="photo-slot ${url ? 'filled' : ''}">
              <div class="photo-slot-title">${esc(slot.title)}</div>
              <div class="photo-slot-hint">${esc(slot.hint)}</div>
              ${url ? `<img src="${esc(url)}" alt="${esc(slot.title)}" />` : ''}
              <input type="file" accept="image/*" data-upload-slot="${slot.key}" style="font-size:11.5px;" />
              ${url ? `<button type="button" class="btn btn-danger btn-sm" data-clear-slot="${slot.key}">Удалить фото</button>` : ''}
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

// ======================= AVE MODULE =======================

function renderAveList() {
  const rows = state.db.commissionings.map(a => {
    const compSum = a.saleType === 'corporate' ? (LIMITS.commissioningHours * TARIFFS.commissioning.hourRate + Number(a.travelKm || 0) * (a.vehicleType === 'crane' ? 60 : 45)) : 0;
    return `
      <tr>
        <td><strong>${esc(a.aveNumber)}</strong><br/><span class="muted" style="font-size:11.5px;">${fmtDate(a.clientHandoverDate)}</span></td>
        <td><strong>${esc(a.model)}</strong><br/><span class="muted" style="font-size:11.5px;">Зав. № ${esc(a.serialNumber)} · ${esc(a.plant)}</span></td>
        <td>${esc(a.clientName)}</td>
        <td>${a.erpUploadedAt ? `<span class="badge ok">В 1С:ERP (${fmtDate(a.erpUploadedAt)})</span>` : `<span class="badge danger">Не загружен (5 р.д.!)</span>`}</td>
        <td>${a.serviceContractSigned ? `<span class="badge ok">Договор ТО есть</span>` : a.serviceContractRefused ? `<span class="badge neutral">Отказ клиента</span>` : `<span class="badge warn">Нужен договор ТО (10 р.д.)</span>`}</td>
        <td>${a.saleType === 'corporate' ? `<strong>${fmtMoney(compSum)}</strong><br/><span class="muted" style="font-size:11px;">Корп. поставка</span>` : '<span class="muted">Своя продажа</span>'}</td>
        <td>
          <div class="actions-row">
            <button class="btn btn-primary btn-sm" data-open-ave="${a.id}">Открыть</button>
            <button class="btn btn-outline btn-sm" data-print-ave="${a.id}">Печать АВЭ</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-ave="${a.id}" title="Удалить АВЭ">Удалить</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div class="topbar">
      <div>
        <h1>Ввод в эксплуатацию (АВЭ) и постановка на гарантийный учет</h1>
        <p>Новая форма Приложения № 5 к ДД (2 листа) · Срок загрузки в 1С:ERP — 5 раб. дней · Договор ТО — 10 раб. дней</p>
      </div>
      <div class="actions-row">
        <label class="btn btn-dark" style="cursor:pointer;">
          📄 Создать АВЭ из ЭПСМ
          <input type="file" id="new-ave-from-epsm" accept=".pdf,.xml,.png,.jpg,.jpeg,.webp" style="display:none;" />
        </label>
        <button class="btn btn-primary" data-action="new-ave">+ Новый Акт ввода (АВЭ)</button>
      </div>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>№ АВЭ / Дата</th><th>Техника</th><th>Клиент</th><th>Учет в 1С:ERP</th><th>Договор ТО</th><th>Компенсация</th><th>Действия</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="muted">Нет актов ввода</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderAveDetail() {
  const a = state.db.commissionings.find(x => x.id === state.selectedAveId);
  if (!a) { state.selectedAveId = null; return renderAveList(); }
  const audit = auditAve(a);

  return `
    <div class="topbar">
      <div>
        <button class="btn btn-outline btn-sm" data-action="back-ave" style="margin-bottom:6px;">← К списку АВЭ</button>
        <h1>АВЭ № ${esc(a.aveNumber)} — ${esc(a.model)} (${esc(a.serialNumber)})</h1>
      </div>
      <div class="actions-row">
        <a class="btn btn-dark btn-sm" href="${esc(state.db.settings.erpUrl || 'https://web1c.umg-sdm.com/erp24/ru/')}" target="_blank" rel="noopener" style="text-decoration:none;">Загрузить в 1С:ERP ↗</a>
        <button class="btn btn-primary" data-print-ave="${a.id}">Печать АВЭ (2 листа PDF / Word)</button>
        ${a.serviceContractRefused ? `<button class="btn btn-dark btn-sm" data-print-to-refusal="${a.id}">Письмо в СДМ об отказе от ТО</button>` : ''}
        <button class="btn btn-danger btn-sm" data-delete-ave="${a.id}">Удалить</button>
      </div>
    </div>

    ${renderGateBox('Проверка АВЭ перед загрузкой в 1С:ERP', audit)}

    <form id="ave-form" class="card">
      <div class="card-header">
        <h2 class="card-title">Данные техники, клиента и статусы</h2>
        <div class="actions-row">
          <label class="btn btn-dark btn-sm" style="cursor:pointer;">
            📄 Заполнить из ЭПСМ (PDF/XML/скан)
            <input type="file" id="ave-epsm-upload" accept=".pdf,.xml,.png,.jpg,.jpeg,.webp" style="display:none;" />
          </label>
          ${a.epsmFileUrl ? `<a class="btn btn-outline btn-sm" href="${esc(a.epsmFileUrl)}" target="_blank" style="text-decoration:none;">Открыть ЭПСМ ${esc(a.epsmNumber || '')} ↗</a>` : ''}
          <button type="submit" class="btn btn-primary">Сохранить АВЭ</button>
        </div>
      </div>
      <div class="form-grid">
        <div class="field"><label>№ АВЭ</label><input name="aveNumber" value="${esc(a.aveNumber)}" /></div>
        <div class="field"><label>Документ основание (обязательно в 1С:ERP!)</label><input name="baseDoc" value="${esc(a.baseDoc || '')}" placeholder="Реализация / УПД №..." /></div>
        <div class="field">
          <label>Тип поставки</label>
          <select name="saleType">
            <option value="own" ${a.saleType === 'own' ? 'selected' : ''}>Собственная продажа дилера (без компенсации)</option>
            <option value="corporate" ${a.saleType === 'corporate' ? 'selected' : ''}>Корпоративная поставка СДМ (компенсация 8 н/ч × 4 500 ₽)</option>
          </select>
        </div>
        <div class="field"><label>Завод</label><select name="plant">${PLANTS.map(p => `<option value="${esc(p)}" ${a.plant === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
        <div class="field"><label>Наименование</label><input name="name" value="${esc(a.name)}" /></div>
        <div class="field"><label>Модель</label><input name="model" value="${esc(a.model)}" /></div>
        <div class="field"><label>Заводской номер</label><input name="serialNumber" value="${esc(a.serialNumber)}" /></div>
        <div class="field"><label>Модель и № двигателя</label><input name="engineModelSerial" value="${esc(a.engineModelSerial)}" /></div>
        <div class="field"><label>Дата изготовления</label><input type="date" name="manufactureDate" value="${esc(a.manufactureDate)}" /></div>
        <div class="field"><label>Дата продажи дилеру (контроль 6 мес.)</label><input type="date" name="dealerSaleDate" value="${esc(a.dealerSaleDate)}" /></div>
        <div class="field"><label>Дата передачи клиенту</label><input type="date" name="clientHandoverDate" value="${esc(a.clientHandoverDate)}" /></div>
        <div class="field"><label>Дата начала гарантии</label><input type="date" name="warrantyStartDate" value="${esc(a.warrantyStartDate)}" /></div>
        <div class="field"><label>Дата загрузки АВЭ в 1С:ERP</label><input type="date" name="erpUploadedAt" value="${esc(a.erpUploadedAt)}" /></div>
        <div class="field"><label>Клиент (эксплуатирующая орг.)</label><input name="clientName" value="${esc(a.clientName)}" /></div>
        <div class="field"><label>Лизинговая компания</label><input name="leasingCompany" value="${esc(a.leasingCompany)}" /></div>
        <div class="field"><label>Контактное лицо (ФИО)</label><input name="clientContact" value="${esc(a.clientContact)}" /></div>
        <div class="field"><label>Телефон клиента</label><input name="clientPhone" value="${esc(a.clientPhone)}" /></div>
        <div class="field"><label>Email клиента</label><input name="clientEmail" value="${esc(a.clientEmail)}" /></div>
        <div class="field"><label>Город / Регион</label><input name="clientCity" value="${esc(a.clientCity)}" /></div>
        <div class="field"><label>Адрес клиента</label><input name="clientAddress" value="${esc(a.clientAddress)}" /></div>
        <div class="field"><label>Пробег выезда (км, для корп.)</label><input type="number" name="travelKm" value="${esc(a.travelKm || 0)}" /></div>
        <div class="field"><label>Ответственный СЦ (ФИО)</label><input name="responsibleName" value="${esc(a.responsibleName)}" /></div>
        <div class="field"><label>Договор ТО подписан?</label><select name="serviceContractSigned"><option value="false" ${!a.serviceContractSigned ? 'selected' : ''}>Нет</option><option value="true" ${a.serviceContractSigned ? 'selected' : ''}>Да, подписан</option></select></div>
        <div class="field"><label>Отказ клиента от договора ТО?</label><select name="serviceContractRefused"><option value="false" ${!a.serviceContractRefused ? 'selected' : ''}>Нет</option><option value="true" ${a.serviceContractRefused ? 'selected' : ''}>Да (уведомить СДМ!)</option></select></div>
        <div class="field full"><label>Ведомость несоответствий, выводы и примечания</label><input name="remarks" value="${esc(a.remarks)}" /></div>
      </div>

      <h3 style="margin:18px 0 10px;font-size:14px;">Чек-лист проверки (32 пункта Приложения № 5)</h3>
      <div class="ave-checklist">
        ${AVE_CHECKLIST_ITEMS.map(it => {
          const val = a.checklist?.[String(it.id)] || 'v';
          return `
            <div class="ave-item">
              <span><strong>${it.id}.</strong> ${esc(it.text)}</span>
              <select name="chk_${it.id}">
                <option value="v" ${val === 'v' ? 'selected' : ''}>v (норма)</option>
                <option value="x" ${val === 'x' ? 'selected' : ''}>x (откл.)</option>
                <option value="⊗" ${val === '⊗' ? 'selected' : ''}>⊗ (рем.)</option>
              </select>
            </div>
          `;
        }).join('')}
      </div>
    </form>
  `;
}

// ======================= DEFECTIVE PARTS MODULE =======================

function renderParts() {
  const parts = state.db.defectiveParts;
  const rows = parts.map(p => {
    const daysStored = p.calcApprovedDate ? Math.floor(daysBetween(p.calcApprovedDate)) : 0;
    const left180 = Math.max(0, 180 - daysStored);
    const statusMap = {
      stored: { label: `На хранении (ост. ${left180} дн.)`, cls: left180 === 0 ? 'info' : 'ok' },
      requested: { label: 'Запрошена СДМ (отгр. 5 дн.!)', cls: 'danger' },
      shipped: { label: `Отгружена (${fmtDate(p.shippedAt)})`, cls: 'info' },
      disposed: { label: `Утилизирована (${fmtDate(p.disposedAt)})`, cls: 'neutral' }
    };
    const st = statusMap[p.status] || statusMap.stored;
    return `
      <tr>
        <td><strong>${esc(p.partName)}</strong><br/><span class="muted" style="font-size:11.5px;">Кат. № ${esc(p.catalogNo)} · ${p.qty} шт. (${fmtMoney(p.price)})</span></td>
        <td>${esc(p.model)}<br/><span class="muted" style="font-size:11.5px;">Зав. № ${esc(p.serialNumber)} · АВР ${esc(p.avrNumber)}</span></td>
        <td>${fmtDate(p.calcApprovedDate)}<br/><span class="muted" style="font-size:11.5px;">Хранится: ${daysStored} дн.</span></td>
        <td><span class="badge ${st.cls}">${st.label}</span></td>
        <td>
          <div class="actions-row">
            <button class="btn btn-primary btn-sm" data-print-tag="${p.id}">Бирка 4.5</button>
            ${p.status === 'stored' ? `<button class="btn btn-outline btn-sm" data-part-status="requested" data-id="${p.id}">СДМ запросил</button>` : ''}
            ${p.status === 'requested' ? `<button class="btn btn-outline btn-sm" data-part-status="shipped" data-id="${p.id}">Отгружено (М-15)</button>` : ''}
            ${p.status === 'stored' ? `<button class="btn btn-outline btn-sm" data-print-disposal="${p.id}">Акт утил. 4.4</button>` : ''}
            <button class="btn btn-danger btn-sm" data-del-stored-part="${p.id}">×</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div class="topbar">
      <div>
        <h1>Склад дефектных деталей (хранение 180 дней)</h1>
        <p>п. 2.10 СДД: хранение 180 дн. с согласования калькуляции · отгрузка по запросу за 5 раб. дн. по М-15 · бирка 4.5 · утилизация 4.4</p>
      </div>
      <button class="btn btn-primary" data-action="new-stored-part">+ Добавить деталь вручную</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Деталь / Артикул</th><th>Техника и АВР</th><th>Старт 180 дн.</th><th>Статус</th><th>Действия</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" class="muted">Дефектных деталей на складе нет</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;
}

// ======================= REPORTS MODULE =======================

function renderReports() {
  const reports = state.db.reports;
  const rows = reports.map(r => {
    const sum = (r.items || []).reduce((s, i) => s + Number(i.amount || 0), 0);
    let payBadge = '<span class="badge warn">Оригиналы не получены</span>';
    if (r.paidAt) payBadge = `<span class="badge ok">Оплачено ${fmtDate(r.paidAt)}</span>`;
    else if (r.originalsReceivedAt) {
      const left = Math.ceil(60 - daysBetween(r.originalsReceivedAt));
      payBadge = left < 0
        ? `<span class="badge danger">Просрочка оплаты ${Math.abs(left)} дн.</span>`
        : `<span class="badge info">Оплата через ${left} дн. (60 дн.)</span>`;
    }
    return `
      <tr>
        <td><strong>${esc(r.periodLabel)}</strong><br/><span class="muted" style="font-size:11.5px;">${esc(r.actNumber)} от ${fmtDate(r.actDate)}</span></td>
        <td>${esc(r.plant)}</td>
        <td>${(r.items || []).length} док.</td>
        <td><strong>${fmtMoney(sum)}</strong></td>
        <td>${payBadge}</td>
        <td>
          <div class="actions-row">
            <button class="btn btn-primary btn-sm" data-print-46="${r.id}">Отчет 4.6</button>
            <button class="btn btn-outline btn-sm" data-print-47="${r.id}">Акт 4.7</button>
            ${!r.originalsReceivedAt ? `<button class="btn btn-outline btn-sm" data-mark-originals="${r.id}">Оригиналы в СДМ</button>` : ''}
            ${!r.paidAt ? `<button class="btn btn-outline btn-sm" data-mark-paid="${r.id}">Оплачено ✓</button>` : ''}
            <button type="button" class="btn btn-danger btn-sm" data-delete-report="${r.id}" title="Удалить отчет">Удалить</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div class="topbar">
      <div>
        <h1>Ежемесячное закрытие (формы 4.6 и 4.7) и оплата 60 дней</h1>
        <p>Акт/УПД датой не позднее последнего числа месяца · Оригиналы (или ЭДО Диадок) до 30-го числа следующего · Оплата 60 дн.</p>
      </div>
      <div class="actions-row">
        <button class="btn btn-primary" data-action="generate-month-report">+ Собрать отчет за текущий месяц</button>
        <button type="button" class="btn btn-dark" id="btn-export-1c">Выгрузить CSV для 1С</button>
      </div>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Период / Акт</th><th>Завод / Заказчик</th><th>Позиций</th><th>Сумма</th><th>Статус оплаты</th><th>Документы и отметки</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="6" class="muted">Ежемесячных отчетов пока нет</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  `;
}

// ======================= SUBSIDIES (MINPROMTORG) MODULE =======================

function renderSubsidies() {
  const list = state.db.subsidies || [];
  const cards = list.map(s => {
    const ch = s.checks || {};
    const allChecked = ch.app2Included && ch.exactPriceNameAndOkpd && ch.extrasSeparated && ch.serialInUpdAndAct && ch.paymentPurposeChecked;
    const fine10 = Math.round(Number(s.priceWithoutDiscount || 0) * 0.1);
    const totalRisk = fine10 + Number(s.subsidyAmount || 0);
    return `
      <div class="card" style="border-left:4px solid ${s.paperSentAt ? 'var(--ok)' : 'var(--danger)'};">
        <div class="card-header">
          <div>
            <h2 class="card-title">${esc(s.model)} (Зав. № ${esc(s.serialNumber)}) — ${esc(s.clientName)}</h2>
            <div class="muted" style="font-size:12px;">Договор: ${esc(s.contractNo)} · ОКПД 2: <strong>${esc(s.okpd2)}</strong> · Отгрузка: ${fmtDate(s.handoverDate)}</div>
          </div>
          <div class="actions-row">
            <span class="badge ${s.paperSentAt ? 'ok' : 'danger'}">${s.paperSentAt ? 'Сделка закрыта безопасно ✓' : `Риск штрафа + возврата: ${fmtMoney(totalRisk)}`}</span>
            <button class="btn btn-danger btn-sm" data-del-subsidy="${s.id}">×</button>
          </div>
        </div>

        <div class="form-grid" style="margin-bottom:12px;">
          <label class="check-row ${ch.app2Included ? 'checked' : ''}"><input type="checkbox" data-sub-check="${s.id}" data-key="app2Included" ${ch.app2Included ? 'checked' : ''} /> 1. Текст Приложения №2 (запрет перепродажи 1 год) дословно в договоре/спецификации</label>
          <label class="check-row ${ch.exactPriceNameAndOkpd ? 'checked' : ''}"><input type="checkbox" data-sub-check="${s.id}" data-key="exactPriceNameAndOkpd" ${ch.exactPriceNameAndOkpd ? 'checked' : ''} /> 2. Наименование, модификация и код ОКПД 2 100% совпадают с прайсом завода</label>
          <label class="check-row ${ch.extrasSeparated ? 'checked' : ''}"><input type="checkbox" data-sub-check="${s.id}" data-key="extrasSeparated" ${ch.extrasSeparated ? 'checked' : ''} /> 3. Доп. оборудование и доставка вынесены отдельными строками БЕЗ скидки</label>
          <label class="check-row ${ch.serialInUpdAndAct ? 'checked' : ''}"><input type="checkbox" data-sub-check="${s.id}" data-key="serialInUpdAndAct" ${ch.serialInUpdAndAct ? 'checked' : ''} /> 4. В УПД и Акте (форма Прил. №3) указан заводской № и реквизиты договора</label>
          <label class="check-row ${ch.paymentPurposeChecked ? 'checked' : ''}"><input type="checkbox" data-sub-check="${s.id}" data-key="paymentPurposeChecked" ${ch.paymentPurposeChecked ? 'checked' : ''} /> 5. Назначение платежа клиента проверено (договор, спец., название, зав. №)</label>
        </div>

        <div class="actions-row">
          ${!s.scansSentAt
            ? `<button class="btn btn-primary btn-sm" data-sub-stage="${s.id}" data-stage="scansSentAt" ${!allChecked ? 'title="Сначала отметьте все 5 проверок!"' : ''}>1. Сканы отправлены на sales@umg.ru (до 3 р.д.)</button>`
            : `<span class="badge ok">Сканы отправлены: ${fmtDate(s.scansSentAt)}</span>`}
          ${s.scansSentAt && !s.scansApprovedAt
            ? `<button class="btn btn-outline btn-sm" data-sub-stage="${s.id}" data-stage="scansApprovedAt">2. СДМ подтвердил сканы (старт 10 р.д.)</button>`
            : s.scansApprovedAt ? `<span class="badge info">СДМ одобрил сканы: ${fmtDate(s.scansApprovedAt)}</span>` : ''}
          ${s.scansApprovedAt && !s.paperSentAt
            ? `<button class="btn btn-dark btn-sm" data-sub-stage="${s.id}" data-stage="paperSentAt">3. Заверенные бумажные копии отправлены в Москву</button>`
            : s.paperSentAt ? `<span class="badge ok">Бумага отправлена: ${fmtDate(s.paperSentAt)}</span>` : ''}
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="topbar">
      <div>
        <h1>Анти-штраф: Субсидированные сделки (Минпромторг)</h1>
        <p>п. 3.12–3.15 ДД-П: ошибка в документах или просрочка 3/10 раб. дней = штраф 10% + безакцептный возврат субсидии</p>
      </div>
      <button class="btn btn-primary" data-action="new-subsidy">+ Новая сделка с субсидией</button>
    </div>
    ${cards || '<div class="card muted">Нет сделок с субсидией Минпромторга</div>'}
  `;
}

// ======================= SETTINGS MODULE =======================

function renderSettings() {
  const s = state.db.settings;
  return `
    <div class="topbar">
      <div>
        <h1>Настройки дилера и интеграции (1С / Битрикс24 / Telegram)</h1>
        <p>Эти реквизиты автоматически подставляются во все печатные бланки UMG</p>
      </div>
    </div>

    <form id="settings-form" class="card">
      <div class="card-header">
        <h2 class="card-title">Реквизиты ООО «АЛЬФА МАШИНЕРИ»</h2>
        <button type="submit" class="btn btn-primary">Сохранить настройки</button>
      </div>
      <div class="form-grid">
        <div class="field"><label>Наименование дилера</label><input name="dealerName" value="${esc(s.dealerName)}" /></div>
        <div class="field"><label>Генеральный директор</label><input name="director" value="${esc(s.director)}" /></div>
        <div class="field"><label>ИНН</label><input name="inn" value="${esc(s.inn)}" /></div>
        <div class="field"><label>КПП</label><input name="kpp" value="${esc(s.kpp)}" /></div>
        <div class="field"><label>Телефон</label><input name="phone" value="${esc(s.phone)}" /></div>
        <div class="field"><label>Email</label><input name="email" value="${esc(s.email)}" /></div>
        <div class="field"><label>№ Сервис-Дилерского договора</label><input name="serviceContractNo" value="${esc(s.serviceContractNo)}" /></div>
        <div class="field"><label>Класс СЦ (после аттестации)</label><input name="serviceCenterClass" value="${esc(s.serviceCenterClass)}" /></div>
        <div class="field"><label>Руководитель сервисной службы</label><input name="serviceHead" value="${esc(s.serviceHead)}" /></div>
        <div class="field"><label>Инженер по гарантии</label><input name="warrantyEngineer" value="${esc(s.warrantyEngineer)}" /></div>
        <div class="field"><label>Бухгалтер (для комиссии 4.4)</label><input name="accountant" value="${esc(s.accountant)}" /></div>
        <div class="field full"><label>Почтовый адрес (Уфа)</label><input name="postAddress" value="${esc(s.postAddress)}" /></div>
      </div>

      <h3 style="margin:18px 0 10px;font-size:14px;">Порталы СДМ и интеграции (1С / Битрикс24 / Telegram)</h3>
      <div class="form-grid">
        <div class="field"><label>URL 1С:ERP СДМ</label><input name="erpUrl" value="${esc(s.erpUrl || 'https://web1c.umg-sdm.com/erp24/ru/')}" /></div>
        <div class="field"><label>URL портала ЯМЗ (СУР)</label><input name="ymzUrl" value="${esc(s.ymzUrl || 'http://www.ymzmotor.ru')}" /></div>
        <div class="field"><label>Telegram Bot Token (для алертов сроков)</label><input name="telegramBotToken" value="${esc(s.telegramBotToken)}" placeholder="123456:ABC-..." /></div>
        <div class="field"><label>Telegram Chat ID (группа сервиса)</label><input name="telegramChatId" value="${esc(s.telegramChatId)}" placeholder="-100..." /></div>
      </div>
      <div style="margin-top:12px;font-size:12.5px;color:#475569;background:#f8fafc;padding:12px;border-radius:8px;">
        <strong>REST API для подключения 1С и Битрикс24 уже работает:</strong><br/>
        • <code>GET /api/state</code> — полная выгрузка рекламаций, АВЭ, деталей и отчетов в JSON<br/>
        • <code>POST /api/claims</code> — создание новой рекламации из Битрикс24 / Telegram-бота<br/>
        • <code>GET /api/export/1c</code> — готовый CSV-реестр актов и сумм возмещения для загрузки в 1С
      </div>
      <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        ${IS_CLOUD_MODE ? `<button type="button" class="btn btn-primary btn-sm" id="btn-copy-invite">Скопировать ссылку-приглашение для сотрудника (под ключ)</button>` : '<span class="muted" style="font-size:12.5px;">Хотите начать работу с чистого листа и удалить все тестовые/демо записи (реквизиты сохранятся)?</span>'}
        <button type="button" class="btn btn-danger btn-sm" id="btn-clear-all-data">Очистить все записи</button>
      </div>
    </form>
  `;
}

// ======================= EVENTS =======================

function bindEvents() {
  // Navigation
  document.querySelectorAll('#main-nav .nav-btn').forEach(btn => {
    btn.onclick = () => {
      state.tab = btn.dataset.tab;
      state.selectedClaimId = null;
      state.selectedAveId = null;
      render();
    };
  });

  // Alert deep-link
  document.querySelectorAll('[data-goto-tab]').forEach(btn => {
    btn.onclick = () => {
      state.tab = btn.dataset.gotoTab;
      if (state.tab === 'claims') state.selectedClaimId = btn.dataset.gotoId;
      if (state.tab === 'ave') state.selectedAveId = btn.dataset.gotoId;
      render();
    };
  });

  // Helper: upload & parse EPSM file
  function handleEpsmFile(inputEl, onParsed) {
    if (!inputEl) return;
    inputEl.onchange = () => {
      const file = inputEl.files?.[0];
      if (!file) return;
      toast('Распознаем выписку ЭПСМ...');
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = await api('/api/parse-epsm', 'POST', { dataUrl: reader.result, filename: file.name });
          await onParsed(parsed);
        } catch (err) {
          alert('Не удалось разобрать ЭПСМ: ' + err.message);
        }
      };
      reader.readAsDataURL(file);
    };
  }

  // Create new Claim directly from EPSM
  handleEpsmFile(document.getElementById('new-claim-from-epsm'), async (p) => {
    const created = await api('/api/claims', 'POST', {
      erpNumber: '',
      status: 'new',
      calcStatus: 'none',
      centerId: 'ufa',
      plant: p.plant || PLANTS[0],
      model: p.model || p.name || 'Техника UMG',
      serialNumber: p.serialNumber || 'Б/Н',
      engineModel: p.engineModel || '',
      engineSerial: p.engineSerial || '',
      isYmz: Boolean(p.isYmz),
      manufactureDate: p.manufactureDate || '',
      commissioningDate: '',
      motohours: 0,
      clientName: p.owner || 'Укажите клиента',
      clientAddress: '',
      clientContact: '',
      clientPhone: '',
      operatorName: '',
      defectDescription: '',
      defectCircumstances: 'при работе',
      claimReceivedAt: new Date().toISOString(),
      erpRegisteredAt: '',
      sdmApprovedAt: '',
      partsReceivedAt: '',
      repairCompletedAt: '',
      avrUploadedAt: '',
      calcUploadedAt: '',
      calcApprovedAt: '',
      avrNumber: `АВР-26/${String(state.db.claims.length + 1).padStart(3, '0')}`,
      executors: '',
      partsSource: 'дилера',
      conclusions: 'Работы выполнены в полном объеме, претензий нет, работоспособность техники подтверждается.',
      workType: p.isYmz ? 'ymz' : 'warranty',
      includeDiagHour: true,
      works: [],
      parts: [],
      travel: { vehicleType: 'van', route: '', distanceKm: 0, tripsCount: 1, perDiemPeople: 1, perDiemDays: 0, perDiemRate: 1200, hotelPeople: 0, hotelDays: 0, hotelRate: 0, deliveryCost: 0, deliveryDoc: '' },
      checks: {},
      photos: {},
      epsmNumber: p.epsmNumber || '',
      epsmFileUrl: p.fileUrl || ''
    });
    state.tab = 'claims';
    state.selectedClaimId = created.id;
    state.claimSubtab = 'main';
    await loadState();
    toast(`Рекламация создана из ЭПСМ (${p.serialNumber || 'проверьте поля'})!`);
  });

  // Fill existing Claim from EPSM
  handleEpsmFile(document.getElementById('claim-epsm-upload'), async (p) => {
    const patch = {
      epsmNumber: p.epsmNumber || '',
      epsmFileUrl: p.fileUrl || ''
    };
    if (p.plant) patch.plant = p.plant;
    if (p.model) patch.model = p.model;
    if (p.serialNumber) patch.serialNumber = p.serialNumber;
    if (p.engineModel) patch.engineModel = p.engineModel;
    if (p.engineSerial) patch.engineSerial = p.engineSerial;
    if (p.manufactureDate) patch.manufactureDate = p.manufactureDate;
    if (p.owner) patch.clientName = p.owner;
    if (p.isYmz) patch.isYmz = true;
    await api(`/api/claims/${state.selectedClaimId}`, 'PUT', patch);
    await loadState();
    toast(`Данные заполнены из ЭПСМ (${p.serialNumber || 'проверьте поля'})!`);
  });

  // Create new AVE directly from EPSM
  handleEpsmFile(document.getElementById('new-ave-from-epsm'), async (p) => {
    const today = new Date().toISOString().slice(0, 10);
    const created = await api('/api/commissionings', 'POST', {
      aveNumber: `АВЭ-26/${String(state.db.commissionings.length + 1).padStart(3, '0')}`,
      centerId: 'ufa',
      saleType: 'own',
      plant: p.plant || PLANTS[0],
      name: p.name || 'Техника UMG',
      model: p.model || '',
      serialNumber: p.serialNumber || '',
      engineModelSerial: p.engineModelSerial || '',
      manufactureDate: p.manufactureDate || '',
      dealerSaleDate: today,
      clientHandoverDate: today,
      warrantyStartDate: today,
      erpUploadedAt: '',
      serviceContractSigned: false,
      serviceContractRefused: false,
      leasingCompany: '',
      clientName: p.owner || '',
      clientContact: '',
      clientAddress: '',
      clientCity: 'Уфа',
      clientRegion: 'Республика Башкортостан',
      clientCountry: 'РФ',
      clientEmail: '',
      clientPhone: '',
      responsibleName: state.db.settings.warrantyEngineer,
      responsiblePhone: state.db.settings.phone,
      checklist: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [String(i + 1), 'v'])),
      remarks: '',
      travelKm: 0,
      vehicleType: 'van',
      epsmNumber: p.epsmNumber || '',
      epsmFileUrl: p.fileUrl || ''
    });
    state.tab = 'ave';
    state.selectedAveId = created.id;
    await loadState();
    toast(`АВЭ создан из ЭПСМ (${p.serialNumber || 'проверьте поля'})!`);
  });

  // Fill existing AVE from EPSM
  handleEpsmFile(document.getElementById('ave-epsm-upload'), async (p) => {
    const patch = {
      epsmNumber: p.epsmNumber || '',
      epsmFileUrl: p.fileUrl || ''
    };
    if (p.plant) patch.plant = p.plant;
    if (p.name) patch.name = p.name;
    if (p.model) patch.model = p.model;
    if (p.serialNumber) patch.serialNumber = p.serialNumber;
    if (p.engineModelSerial) patch.engineModelSerial = p.engineModelSerial;
    if (p.manufactureDate) patch.manufactureDate = p.manufactureDate;
    if (p.owner) patch.clientName = p.owner;
    await api(`/api/commissionings/${state.selectedAveId}`, 'PUT', patch);
    await loadState();
    toast(`АВЭ заполнен из ЭПСМ (${p.serialNumber || 'проверьте поля'})!`);
  });

  // New Claim
  document.querySelectorAll('[data-action="new-claim"]').forEach(btn => {
    btn.onclick = async () => {
      const today = new Date().toISOString().slice(0, 10);
      const created = await api('/api/claims', 'POST', {
        erpNumber: '',
        status: 'new',
        centerId: 'ufa',
        plant: PLANTS[0],
        model: 'Новая техника UMG',
        serialNumber: 'Б/Н',
        engineModel: '',
        engineSerial: '',
        isYmz: false,
        manufactureDate: '',
        commissioningDate: '',
        motohours: 0,
        clientName: 'Новый клиент',
        clientAddress: '',
        clientContact: '',
        clientPhone: '',
        operatorName: '',
        defectDescription: '',
        defectCircumstances: 'при работе',
        claimReceivedAt: new Date().toISOString(),
        erpRegisteredAt: '',
        sdmApprovedAt: '',
        partsReceivedAt: '',
        repairCompletedAt: '',
        avrUploadedAt: '',
        calcUploadedAt: '',
        calcApprovedAt: '',
        avrNumber: `АВР-26/${String(state.db.claims.length + 1).padStart(3, '0')}`,
        executors: '',
        partsSource: 'дилера',
        conclusions: 'Работы выполнены в полном объеме, претензий нет, работоспособность техники подтверждается.',
        workType: 'warranty',
        includeDiagHour: true,
        works: [],
        parts: [],
        travel: { vehicleType: 'van', route: '', distanceKm: 0, tripsCount: 1, perDiemPeople: 1, perDiemDays: 0, perDiemRate: 1200, hotelPeople: 0, hotelDays: 0, hotelRate: 0, deliveryCost: 0, deliveryDoc: '' },
        photos: {}
      });
      state.tab = 'claims';
      state.selectedClaimId = created.id;
      state.claimSubtab = 'main';
      await loadState();
      toast('Создана новая рекламация — запущен таймер 48 часов!');
    };
  });

  // Надежное удаление в 2 клика (не зависит от блокировки window.confirm в браузере)
  function bindTwoStepDelete(btn, onConfirm) {
    if (!btn) return;
    btn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        const orig = btn.textContent;
        btn.textContent = 'Точно?';
        btn.style.background = '#dc2626';
        btn.style.color = '#fff';
        setTimeout(() => {
          if (btn.dataset.armed === '1') {
            btn.dataset.armed = '0';
            btn.textContent = orig;
            btn.style.background = '';
            btn.style.color = '';
          }
        }, 4000);
        return;
      }
      btn.dataset.armed = '0';
      await onConfirm();
    };
  }

  // Open / Back / Delete Claim
  document.querySelectorAll('[data-open-claim]').forEach(b => b.onclick = () => { state.selectedClaimId = b.dataset.openClaim; state.claimSubtab = 'main'; render(); });
  document.querySelectorAll('[data-action="back-claims"]').forEach(b => b.onclick = () => { state.selectedClaimId = null; render(); });
  document.querySelectorAll('[data-subtab]').forEach(b => b.onclick = () => { state.claimSubtab = b.dataset.subtab; render(); });
  document.querySelectorAll('[data-delete-claim]').forEach(b => bindTwoStepDelete(b, async () => {
    await api(`/api/claims/${b.dataset.deleteClaim}`, 'DELETE');
    if (state.selectedClaimId === b.dataset.deleteClaim) state.selectedClaimId = null;
    await loadState();
    toast('Рекламация удалена');
  }));

  // Copy structured summary for pasting into 1C:ERP SDM
  document.querySelectorAll('[data-copy-erp]').forEach(b => {
    b.onclick = async () => {
      const c = state.db.claims.find(x => x.id === b.dataset.copyErp);
      if (!c) return;
      const calc = calculateClaimTotals(c);
      const text = [
        `=== ДАННЫЕ ДЛЯ 1С:ERP СДМ (СДМ ЕРП 2.5) ===`,
        `Производитель: ${c.plant}`,
        `Заводской номер (для «Найти технику»): ${c.serialNumber}`,
        `Техника: ${c.model} | Двигатель: ${c.engineModel} № ${c.engineSerial}`,
        `Состояние техники: ${c.equipmentState || 'Простаивает'} | Наработка: ${c.motohours} м/ч`,
        `Конечный клиент: ${c.clientName}`,
        `Регион / Нас. пункт: ${c.region || '—'} / ${c.city || '—'} (${c.clientAddress})`,
        `Ответственное лицо: ${c.clientContact}, тел.: ${c.clientPhone}`,
        `Описание претензии: ${c.defectDescription}`,
        `Характер дефекта: ${c.defectCharacter || '—'}`,
        `Номер акта (АВР): ${c.avrNumber} от ${c.repairCompletedAt || '—'}`,
        `Итого калькуляция: ${calc.grandTotal} руб. (Работы ${calc.totalHours} н/ч = ${calc.laborSum} руб.; ЗЧ = ${calc.partsSum} руб.; Выезд = ${calc.travelSum} руб.; Прочее = ${calc.otherSum} руб.)`
      ].join('\n');
      try {
        await navigator.clipboard.writeText(text);
        toast('Данные скопированы! Вставьте в 1С:ERP СДМ.');
      } catch {
        prompt('Скопируйте данные для 1С:ERP:', text);
      }
    };
  });

  // Print forms for claim (with Anti-Error gatekeeper)
  document.querySelectorAll('[data-print-form]').forEach(b => {
    b.onclick = () => {
      const c = state.db.claims.find(x => x.id === b.dataset.id);
      if (!c) return;
      const f = b.dataset.printForm;
      if (f === '42' || f === '43' || f === '49') {
        const audit = auditClaim(c);
        if (audit.errors.length > 0) {
          const errText = audit.errors.map(e => `• ${e.msg}`).join('\n');
          const ok = confirm(`ВНИМАНИЕ! Обнаружены ошибки, из-за которых СДМ может отказать в оплате:\n\n${errText}\n\nВсё равно открыть черновик бланка?`);
          if (!ok) return;
        }
      }
      if (f === '41') generateForm41(c, state.db.settings);
      if (f === '42') generateForm42(c, state.db.settings);
      if (f === '43') generateForm43(c, state.db.settings);
      if (f === '48') generateForm48(c, state.db.settings);
      if (f === '49') generateForm49(c, state.db.settings);
    };
  });

  // Claim anti-error checkboxes
  document.querySelectorAll('[data-claim-check]').forEach(chk => {
    chk.onchange = async () => {
      const c = state.db.claims.find(x => x.id === state.selectedClaimId);
      if (!c) return;
      const checks = { ...(c.checks || {}), [chk.dataset.claimCheck]: chk.checked };
      await api(`/api/claims/${c.id}`, 'PUT', { checks });
      await loadState();
    };
  });

  // Save claim main form
  const claimForm = document.getElementById('claim-main-form');
  if (claimForm) {
    claimForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(claimForm);
      const data = Object.fromEntries(fd.entries());
      data.motohours = Number(data.motohours || 0);
      await api(`/api/claims/${state.selectedClaimId}`, 'PUT', data);
      await loadState();
      toast('Карточка рекламации сохранена');
    };
  }

  // Calculator bindings
  const normGroup = document.getElementById('norm-group');
  const normItem = document.getElementById('norm-item');
  if (normGroup && normItem) {
    normGroup.onchange = () => {
      const list = TIME_NORMS[normGroup.value] || [];
      normItem.innerHTML = list.map((op, i) => `<option value="${i}">[${op.code}] ${op.unit}: ${op.name} (${op.hours} н/ч)</option>`).join('');
    };
  }

  const workTypeSel = document.getElementById('calc-worktype');
  if (workTypeSel) {
    workTypeSel.onchange = async () => {
      await api(`/api/claims/${state.selectedClaimId}`, 'PUT', { workType: workTypeSel.value, isYmz: workTypeSel.value === 'ymz' });
      await loadState();
    };
  }

  const diagChk = document.getElementById('calc-diag');
  if (diagChk) {
    diagChk.onchange = async () => {
      await api(`/api/claims/${state.selectedClaimId}`, 'PUT', { includeDiagHour: diagChk.checked });
      await loadState();
    };
  }

  const btnAddNorm = document.getElementById('btn-add-norm');
  if (btnAddNorm) {
    btnAddNorm.onclick = async () => {
      const c = state.db.claims.find(x => x.id === state.selectedClaimId);
      const op = TIME_NORMS[normGroup.value][Number(normItem.value)];
      if (!op) return;
      const works = [...(c.works || []), { code: op.code, name: `${op.unit}: ${op.name}`, hours: op.hours }];
      await api(`/api/claims/${c.id}`, 'PUT', { works });
      await loadState();
      toast(`Добавлена операция (${op.hours} н/ч)`);
    };
  }

  document.querySelectorAll('[data-del-work]').forEach(b => {
    b.onclick = async () => {
      const c = state.db.claims.find(x => x.id === state.selectedClaimId);
      const works = (c.works || []).filter((_, i) => i !== Number(b.dataset.delWork));
      await api(`/api/claims/${c.id}`, 'PUT', { works });
      await loadState();
    };
  });

  const btnAddPart = document.getElementById('btn-add-part');
  if (btnAddPart) {
    btnAddPart.onclick = async () => {
      const c = state.db.claims.find(x => x.id === state.selectedClaimId);
      const name = document.getElementById('new-part-name').value.trim();
      if (!name) return alert('Укажите наименование детали');
      const parts = [...(c.parts || []), {
        catalogNo: document.getElementById('new-part-cat').value.trim() || '—',
        name,
        qty: Number(document.getElementById('new-part-qty').value || 1),
        price: Number(document.getElementById('new-part-price').value || 0)
      }];
      await api(`/api/claims/${c.id}`, 'PUT', { parts });
      await loadState();
      toast('Деталь добавлена в калькуляцию');
    };
  }

  document.querySelectorAll('[data-del-part]').forEach(b => {
    b.onclick = async () => {
      const c = state.db.claims.find(x => x.id === state.selectedClaimId);
      const parts = (c.parts || []).filter((_, i) => i !== Number(b.dataset.delPart));
      await api(`/api/claims/${c.id}`, 'PUT', { parts });
      await loadState();
    };
  });

  const btnMoveWh = document.getElementById('btn-move-to-warehouse');
  if (btnMoveWh) {
    btnMoveWh.onclick = async () => {
      const c = state.db.claims.find(x => x.id === state.selectedClaimId);
      if (!c.parts?.length) return alert('Сначала добавьте запчасти в калькуляцию');
      for (const p of c.parts) {
        await api('/api/parts', 'POST', {
          claimId: c.id,
          avrNumber: c.avrNumber,
          avrDate: c.repairCompletedAt || new Date().toISOString().slice(0, 10),
          plant: c.plant,
          model: c.model,
          serialNumber: c.serialNumber,
          engineModel: c.engineModel,
          engineSerial: c.engineSerial,
          motohours: c.motohours,
          partName: p.name,
          catalogNo: p.catalogNo,
          partSerial: '—',
          defectCharacter: c.defectDescription,
          qty: p.qty,
          price: p.price,
          calcApprovedDate: c.calcApprovedAt || new Date().toISOString().slice(0, 10),
          status: 'stored'
        });
      }
      await loadState();
      toast('Дефектные детали поставлены на склад (таймер 180 дней)');
    };
  }

  const travelForm = document.getElementById('claim-travel-form');
  if (travelForm) {
    travelForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(travelForm);
      const travel = Object.fromEntries(fd.entries());
      for (const k of ['distanceKm', 'tripsCount', 'perDiemPeople', 'perDiemDays', 'perDiemRate', 'hotelPeople', 'hotelDays', 'hotelRate', 'deliveryCost']) {
        travel[k] = Number(travel[k] || 0);
      }
      await api(`/api/claims/${state.selectedClaimId}`, 'PUT', { travel });
      await loadState();
      toast('Расчет выезда и командировочных сохранен');
    };
  }

  // Photo uploads
  document.querySelectorAll('[data-upload-slot]').forEach(input => {
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const uploaded = await api('/api/upload', 'POST', { dataUrl: reader.result, filename: file.name });
        const c = state.db.claims.find(x => x.id === state.selectedClaimId);
        const photos = { ...(c.photos || {}), [input.dataset.uploadSlot]: uploaded.url };
        await api(`/api/claims/${c.id}`, 'PUT', { photos });
        await loadState();
        toast('Фото загружено в фотоотчет 4.9');
      };
      reader.readAsDataURL(file);
    };
  });

  document.querySelectorAll('[data-clear-slot]').forEach(b => {
    b.onclick = async () => {
      const c = state.db.claims.find(x => x.id === state.selectedClaimId);
      const photos = { ...(c.photos || {}) };
      delete photos[b.dataset.clearSlot];
      await api(`/api/claims/${c.id}`, 'PUT', { photos });
      await loadState();
    };
  });

  // AVE bindings
  document.querySelectorAll('[data-action="new-ave"]').forEach(b => {
    b.onclick = async () => {
      const today = new Date().toISOString().slice(0, 10);
      const created = await api('/api/commissionings', 'POST', {
        aveNumber: `АВЭ-26/${String(state.db.commissionings.length + 1).padStart(3, '0')}`,
        centerId: 'ufa',
        saleType: 'own',
        plant: PLANTS[0],
        name: 'Техника UMG',
        model: '',
        serialNumber: '',
        engineModelSerial: '',
        manufactureDate: '',
        dealerSaleDate: today,
        clientHandoverDate: today,
        warrantyStartDate: today,
        erpUploadedAt: '',
        serviceContractSigned: false,
        serviceContractRefused: false,
        leasingCompany: '',
        clientName: '',
        clientContact: '',
        clientAddress: '',
        clientCity: 'Уфа',
        clientRegion: 'Республика Башкортостан',
        clientCountry: 'РФ',
        clientEmail: '',
        clientPhone: '',
        responsibleName: state.db.settings.warrantyEngineer,
        responsiblePhone: state.db.settings.phone,
        checklist: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [String(i + 1), 'v'])),
        remarks: '',
        travelKm: 0,
        vehicleType: 'van'
      });
      state.tab = 'ave';
      state.selectedAveId = created.id;
      await loadState();
      toast('Создан новый АВЭ — срок загрузки в 1С:ERP 5 раб. дней');
    };
  });

  document.querySelectorAll('[data-open-ave]').forEach(b => b.onclick = () => { state.selectedAveId = b.dataset.openAve; render(); });
  document.querySelectorAll('[data-action="back-ave"]').forEach(b => b.onclick = () => { state.selectedAveId = null; render(); });
  document.querySelectorAll('[data-print-ave]').forEach(b => b.onclick = () => {
    const a = state.db.commissionings.find(x => x.id === b.dataset.printAve);
    if (!a) return;
    const audit = auditAve(a);
    if (audit.errors.length > 0) {
      const ok = confirm(`В АВЭ найдены критические ошибки:\n\n${audit.errors.map(e => `• ${e.msg}`).join('\n')}\n\nОткрыть черновик?`);
      if (!ok) return;
    }
    generateAVE(a, state.db.settings);
  });
  document.querySelectorAll('[data-print-to-refusal]').forEach(b => b.onclick = () => {
    const a = state.db.commissionings.find(x => x.id === b.dataset.printToRefusal);
    if (a) generateToRefusalNotice(a, state.db.settings);
  });
  document.querySelectorAll('[data-delete-ave]').forEach(b => bindTwoStepDelete(b, async () => {
    await api(`/api/commissionings/${b.dataset.deleteAve}`, 'DELETE');
    if (state.selectedAveId === b.dataset.deleteAve) state.selectedAveId = null;
    await loadState();
    toast('Акт ввода в эксплуатацию удален');
  }));

  const aveForm = document.getElementById('ave-form');
  if (aveForm) {
    aveForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(aveForm);
      const raw = Object.fromEntries(fd.entries());
      const checklist = {};
      const payload = {};
      for (const [k, v] of Object.entries(raw)) {
        if (k.startsWith('chk_')) checklist[k.slice(4)] = v;
        else if (k === 'serviceContractSigned' || k === 'serviceContractRefused') payload[k] = v === 'true';
        else if (k === 'travelKm') payload[k] = Number(v || 0);
        else payload[k] = v;
      }
      payload.checklist = checklist;
      await api(`/api/commissionings/${state.selectedAveId}`, 'PUT', payload);
      await loadState();
      toast('Акт ввода в эксплуатацию сохранен');
    };
  }

  // Defective parts bindings
  document.querySelectorAll('[data-print-tag]').forEach(b => b.onclick = () => {
    const p = state.db.defectiveParts.find(x => x.id === b.dataset.printTag);
    if (p) generateForm45(p, state.db.settings);
  });
  document.querySelectorAll('[data-print-disposal]').forEach(b => b.onclick = async () => {
    const p = state.db.defectiveParts.find(x => x.id === b.dataset.printDisposal);
    if (!p) return;
    generateForm44([p], state.db.settings);
    if (confirm('Отметить эту деталь как утилизированную?')) {
      await api(`/api/parts/${p.id}`, 'PUT', { status: 'disposed', disposedAt: new Date().toISOString().slice(0, 10) });
      await loadState();
    }
  });
  document.querySelectorAll('[data-part-status]').forEach(b => b.onclick = async () => {
    const st = b.dataset.partStatus;
    const today = new Date().toISOString().slice(0, 10);
    const patch = st === 'requested' ? { status: 'requested', sdmRequestedAt: today } : { status: 'shipped', shippedAt: today };
    await api(`/api/parts/${b.dataset.id}`, 'PUT', patch);
    await loadState();
    toast(st === 'requested' ? 'Запущен таймер 5 раб. дней на отгрузку по М-15!' : 'Деталь отмечена как отгруженная');
  });
  document.querySelectorAll('[data-del-stored-part]').forEach(b => bindTwoStepDelete(b, async () => {
    await api(`/api/parts/${b.dataset.delStoredPart}`, 'DELETE');
    await loadState();
    toast('Деталь удалена со склада');
  }));
  document.querySelectorAll('[data-action="new-stored-part"]').forEach(b => b.onclick = async () => {
    const name = prompt('Наименование дефектной детали:');
    if (!name) return;
    const today = new Date().toISOString().slice(0, 10);
    await api('/api/parts', 'POST', {
      avrNumber: 'АВР-26/___',
      avrDate: today,
      plant: PLANTS[0],
      model: 'Техника UMG',
      serialNumber: '—',
      engineModel: '—',
      engineSerial: '—',
      motohours: 0,
      partName: name,
      catalogNo: '—',
      defectCharacter: 'Производственный дефект',
      qty: 1,
      price: 0,
      calcApprovedDate: today,
      status: 'stored'
    });
    await loadState();
    toast('Деталь добавлена на склад (180 дней)');
  });

  // Reports bindings
  document.querySelectorAll('[data-print-46]').forEach(b => b.onclick = () => {
    const r = state.db.reports.find(x => x.id === b.dataset.print46);
    if (r) generateForm46(r, state.db.settings);
  });
  document.querySelectorAll('[data-print-47]').forEach(b => b.onclick = () => {
    const r = state.db.reports.find(x => x.id === b.dataset.print47);
    if (r) generateForm47(r, state.db.settings);
  });
  document.querySelectorAll('[data-mark-originals]').forEach(b => b.onclick = async () => {
    await api(`/api/reports/${b.dataset.markOriginals}`, 'PUT', { originalsReceivedAt: new Date().toISOString().slice(0, 10) });
    await loadState();
    toast('Запущен таймер оплаты 60 календарных дней');
  });
  document.querySelectorAll('[data-mark-paid]').forEach(b => b.onclick = async () => {
    await api(`/api/reports/${b.dataset.markPaid}`, 'PUT', { paidAt: new Date().toISOString().slice(0, 10) });
    await loadState();
    toast('Отмечено как оплаченное СДМ');
  });
  document.querySelectorAll('[data-delete-report]').forEach(b => bindTwoStepDelete(b, async () => {
    await api(`/api/reports/${b.dataset.deleteReport}`, 'DELETE');
    await loadState();
    toast('Ежемесячный отчет удален');
  }));
  document.querySelectorAll('[data-action="generate-month-report"]').forEach(b => b.onclick = async () => {
    const now = new Date();
    const ym = now.toISOString().slice(0, 7);
    const items = [];
    for (const c of state.db.claims) {
      if (c.status === 'repair_done' || c.status === 'calc_sent' || c.status === 'closed') {
        items.push({
          plant: c.plant,
          model: c.model,
          serialNumber: c.serialNumber,
          erpNumber: c.erpNumber || '—',
          docNumber: c.avrNumber || 'АВР',
          docDate: c.repairCompletedAt || now.toISOString().slice(0, 10),
          amount: calculateClaimTotals(c).grandTotal
        });
      }
    }
    for (const a of state.db.commissionings) {
      if (a.saleType === 'corporate') {
        const sum = LIMITS.commissioningHours * TARIFFS.commissioning.hourRate + Number(a.travelKm || 0) * (a.vehicleType === 'crane' ? 60 : 45);
        items.push({
          plant: a.plant,
          model: a.model,
          serialNumber: a.serialNumber,
          erpNumber: 'АВЭ',
          docNumber: a.aveNumber,
          docDate: a.clientHandoverDate,
          amount: sum
        });
      }
    }
    await api('/api/reports', 'POST', {
      periodMonth: ym,
      periodLabel: now.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }),
      plant: items[0]?.plant || 'ООО «СДМ»',
      actNumber: `АКТ-${ym.slice(2)}-${state.db.reports.length + 1}`,
      actDate: now.toISOString().slice(0, 10),
      originalsSentAt: '',
      originalsReceivedAt: '',
      paidAt: '',
      items
    });
    await loadState();
    toast(`Сформирован ежемесячный отчет (${items.length} поз.)`);
  });

  // Subsidies bindings
  document.querySelectorAll('[data-action="new-subsidy"]').forEach(b => b.onclick = async () => {
    const clientName = prompt('Клиент / Лизинговая компания:');
    if (!clientName) return;
    const model = prompt('Модель техники (точно по прайсу завода):') || 'Техника UMG';
    const serialNumber = prompt('Заводской номер техники:') || '—';
    const okpd2 = prompt('Код ОКПД 2:') || '';
    const subsidyAmount = Number(prompt('Размер субсидируемой скидки (руб.):') || 0);
    const today = new Date().toISOString().slice(0, 10);
    await api('/api/subsidies', 'POST', {
      clientName,
      model,
      okpd2,
      serialNumber,
      contractNo: `ДКП-${today.slice(2, 4)}/___`,
      handoverDate: today,
      paymentDate: today,
      scansSentAt: '',
      scansApprovedAt: '',
      paperSentAt: '',
      priceWithoutDiscount: subsidyAmount * 8,
      subsidyAmount,
      checks: { app2Included: false, exactPriceNameAndOkpd: false, extrasSeparated: false, serialInUpdAndAct: false, paymentPurposeChecked: false }
    });
    await loadState();
    toast('Сделка с субсидией добавлена — запущен таймер 3 рабочих дня!');
  });

  document.querySelectorAll('[data-sub-check]').forEach(chk => {
    chk.onchange = async () => {
      const s = (state.db.subsidies || []).find(x => x.id === chk.dataset.subCheck);
      if (!s) return;
      const checks = { ...(s.checks || {}), [chk.dataset.key]: chk.checked };
      await api(`/api/subsidies/${s.id}`, 'PUT', { checks });
      await loadState();
    };
  });

  document.querySelectorAll('[data-sub-stage]').forEach(b => {
    b.onclick = async () => {
      const s = (state.db.subsidies || []).find(x => x.id === b.dataset.subStage);
      if (!s) return;
      const stage = b.dataset.stage;
      if (stage === 'scansSentAt') {
        const ch = s.checks || {};
        if (!(ch.app2Included && ch.exactPriceNameAndOkpd && ch.extrasSeparated && ch.serialInUpdAndAct && ch.paymentPurposeChecked)) {
          alert('СТОП! Нельзя отправлять сканы по субсидии, пока не проверены все 5 обязательных пунктов (штраф 10% + возврат субсидии)!');
          return;
        }
      }
      await api(`/api/subsidies/${s.id}`, 'PUT', { [stage]: new Date().toISOString().slice(0, 10) });
      await loadState();
      toast('Этап по субсидии зафиксирован');
    };
  });

  document.querySelectorAll('[data-del-subsidy]').forEach(b => bindTwoStepDelete(b, async () => {
    await api(`/api/subsidies/${b.dataset.delSubsidy}`, 'DELETE');
    await loadState();
    toast('Запись по субсидии удалена');
  }));

  bindTwoStepDelete(document.getElementById('btn-clear-all-data'), async () => {
    await api('/api/clear-all', 'POST');
    state.selectedClaimId = null;
    state.selectedAveId = null;
    await loadState();
    toast('Все тестовые записи очищены!');
  });

  // Export CSV for 1C (works in both local & GitHub Pages cloud mode)
  const btnExport1c = document.getElementById('btn-export-1c');
  if (btnExport1c) {
    btnExport1c.onclick = () => {
      if (IS_CLOUD_MODE) download1cCsv(state.db);
      else window.location.href = '/api/export/1c';
    };
  }

  // Open stored EPSM file (resolves private gh:// links if in cloud mode)
  document.querySelectorAll('a[href^="gh://"]').forEach(a => {
    a.onclick = async (e) => {
      e.preventDefault();
      toast('Загружаем ЭПСМ из закрытого хранилища...');
      const dataUrl = await resolveAssetUrl(a.getAttribute('href'));
      if (!dataUrl) return alert('Не удалось загрузить файл ЭПСМ');
      const win = window.open();
      if (win) win.document.write(`<iframe src="${dataUrl}" style="width:100%;height:100%;border:none;"></iframe>`);
    };
  });

  // Copy invite link for staff (auto-connects without GitHub login)
  const btnInvite = document.getElementById('btn-copy-invite');
  if (btnInvite) {
    btnInvite.onclick = async () => {
      const link = buildInviteLink();
      try {
        await navigator.clipboard.writeText(link);
        toast('Ссылка-приглашение скопирована! Отправьте сотруднику — он войдет сразу без ввода ключа.');
      } catch {
        prompt('Скопируйте ссылку для сотрудника:', link);
      }
    };
  }

  // Settings form
  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.onsubmit = async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(settingsForm).entries());
      await api('/api/settings', 'PUT', data);
      await loadState();
      toast('Настройки сохранены');
    };
  }
}

loadState();
