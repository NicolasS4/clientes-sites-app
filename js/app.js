// Controlador principal do PWA Clientes Sites POCO

import {
  CLIENT_STATUSES,
  STATUS_MAP,
  CONTACTED_GROUP_STATUSES,
  QUEUE_STATUS_MAP,
  MESSAGE_TYPES,
  MESSAGE_TYPE_MAP,
  PRIORITY_LEVELS,
  WEEKDAYS,
  APP_VERSION,
  APP_VERSION_CODE,
  DEFAULT_SETTINGS,
  sanitizeVisible,
  formatPricingSummary,
  formatDateTimeBR,
  formatDateOnlyBR,
  localDateKey
} from "./constants.js";
import { LocalDatabase } from "./db.js";
import {
  parseMarkdownDatabase,
  parseCsvClients,
  parseJsonBackup,
  mergeImportedClients,
  exportClientsToCsv,
  exportFullBackupJson,
  normalizePhoneDigits,
  isLandlinePhone
} from "./importer.js";
import {
  evaluateSafetyLocks,
  generateScheduleSlots,
  getActiveDailyLimit,
  getShiftFromDate,
  validateCadenceConfig
} from "./cadence.js";
import {
  renderMessageTemplate,
  getTemplateForType,
  validateMessageApproval,
  buildWhatsAppUrl
} from "./templates.js";
import { LocalAlertManager, buildQueueIcsCalendar } from "./notifications.js";

const db = new LocalDatabase();

const state = {
  activeTab: "dashboard",
  clients: [],
  queue: [],
  settings: null,
  safetyState: null,
  versionInfo: null,
  filters: {
    search: "",
    status: "",
    prioridade: "",
    nicho: "",
    local: "",
    proximo: ""
  },
  queueFilter: "ativas",
  agendaDate: localDateKey(),
  editingClientId: null,
  confirmingQueueId: null
};

function esc(val) {
  const clean = sanitizeVisible(val === null || val === undefined ? "" : String(val));
  return clean
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const banner = document.getElementById("toast-banner");
  if (!banner) return;
  banner.textContent = sanitizeVisible(msg);
  banner.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    banner.classList.remove("show");
  }, 3800);
}

function downloadTextFile(filename, content, mimeType = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const alertManager = new LocalAlertManager({
  onDueItem: async (item) => {
    if (item.status === "pendente") {
      item.status = "pronto";
      await db.saveQueueItem(item);
      state.queue = await db.getAllQueue();
      renderAll();
    }
    showToast(`Hora do envio: ${item.clientName}`);
  },
  onMorningSummary: (msg) => {
    showToast(msg);
  }
});

let swRegistration = null;
let waitingWorker = null;
let remoteManifest = null;

function compareVersionCode(remote, localCode, localVer) {
  if (!remote) return false;
  if (typeof remote.versionCode === "number" && remote.versionCode > localCode) return true;
  if (typeof remote.version === "string" && remote.version !== localVer) {
    const a = remote.version.split(".").map(Number);
    const b = String(localVer).split(".").map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av > bv) return true;
      if (av < bv) return false;
    }
  }
  return false;
}

async function checkForUpdates(silent = false) {
  try {
    if (swRegistration && typeof swRegistration.update === "function") {
      await swRegistration.update();
      if (swRegistration.waiting) {
        waitingWorker = swRegistration.waiting;
      }
    }
    const resp = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!resp.ok) throw new Error("Falha ao ler version.json");
    const data = await resp.json();
    remoteManifest = data;
    const hasNew = compareVersionCode(data, APP_VERSION_CODE, APP_VERSION) || Boolean(waitingWorker);
    renderVersionCard();
    if (!silent) {
      showToast(
        hasNew
          ? `Nova versão disponível: v${sanitizeVisible(data.version || "")}`
          : `Aplicativo já está na versão mais recente (v${APP_VERSION})`
      );
    }
  } catch (_err) {
    renderVersionCard(true);
    if (!silent) {
      showToast("Sem conexão para verificar atualização agora (modo offline ativo)");
    }
  }
}

async function applySafeUpdateNow() {
  // Nunca limpa IndexedDB: atualiza apenas o Service Worker e recarrega os arquivos estaticos
  if (waitingWorker) {
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
    return;
  }
  if (swRegistration) {
    await swRegistration.update();
    if (swRegistration.waiting) {
      waitingWorker = swRegistration.waiting;
      waitingWorker.postMessage({ type: "SKIP_WAITING" });
      return;
    }
  }
  showToast("Recarregando arquivos do app mantendo seus clientes no IndexedDB");
  window.location.reload();
}

function renderVersionCard(offlineError = false) {
  const lbl = document.getElementById("app-version-label");
  const meta = document.getElementById("app-version-meta");
  const badge = document.getElementById("app-update-badge");
  const notes = document.getElementById("app-update-notes");
  if (!lbl || !badge || !notes) return;

  lbl.textContent = sanitizeVisible(`Versão instalada: v${APP_VERSION} (build ${APP_VERSION_CODE})`);
  const vInfo = state.versionInfo || {};
  if (meta) {
    const dt = vInfo.installedAt ? formatDateTimeBR(vInfo.installedAt) : "agora";
    meta.textContent = sanitizeVisible(`Registrada no IndexedDB em ${dt} | ${state.clients.length} clientes locais`);
  }

  const hasNew = compareVersionCode(remoteManifest, APP_VERSION_CODE, APP_VERSION) || Boolean(waitingWorker);
  if (hasNew) {
    const targetVer = remoteManifest?.version ? `v${remoteManifest.version}` : "nova versão";
    badge.className = "badge badge-cyan";
    badge.textContent = sanitizeVisible(`Disponível ${targetVer}`);
    notes.className = "alert-box warn";
    notes.textContent = sanitizeVisible(
      `Atualização ${targetVer} pronta: ${remoteManifest?.notes || "toque em Atualizar agora"}. Seus dados no IndexedDB não serão apagados.`
    );
  } else if (offlineError) {
    badge.className = "badge";
    badge.textContent = "Offline";
    notes.className = "alert-box";
    notes.textContent = "Operando offline com cache local. Quando houver internet, toque em Verificar atualização.";
  } else {
    badge.className = "badge badge-ok";
    badge.textContent = "Atualizado";
    notes.className = "alert-box ok";
    notes.textContent = "Nenhuma atualização pendente. Seus clientes e fila no IndexedDB permanecem salvos ao atualizar.";
  }
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    swRegistration = await navigator.serviceWorker.register("./sw.js");
    if (swRegistration.waiting) {
      waitingWorker = swRegistration.waiting;
    }
    swRegistration.addEventListener("updatefound", () => {
      const installing = swRegistration.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller) {
          waitingWorker = installing;
          renderVersionCard();
          showToast("Nova versão do app pronta. Toque em Atualizar agora na aba Ajustes");
        }
      });
    });
  } catch (_err) {
    // Ignora em contextos sem HTTPS ou file://
  }
}

async function reloadAllFromDb() {
  state.clients = await db.getAllClients();
  state.queue = await db.getAllQueue();
  state.settings = await db.getSettings();
  state.safetyState = await db.getSafetyState();
  state.versionInfo = await db.getVersionInfo();
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".view-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${tabName}`);
  });
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  renderAll();
}

function statusBadgeClass(statusId) {
  if (["fechado", "quer_fechar", "exemplo_aprovado"].includes(statusId)) return "badge-ok";
  if (["respondeu", "interessado", "pediu_exemplo", "prototipo_enviado", "na_fila"].includes(statusId)) return "badge-cyan";
  if (["automatica", "contatado"].includes(statusId)) return "badge-warn";
  if (["sem_whatsapp", "sem_interesse", "excluido"].includes(statusId)) return "badge-danger";
  return "";
}

function priorityBadgeClass(prio) {
  if (prio === "alta") return "badge-cyan";
  if (prio === "media") return "badge-warn";
  return "";
}

function queueBadgeClass(qStatus) {
  if (["enviado", "respondeu"].includes(qStatus)) return "badge-ok";
  if (["pronto", "aberto_whatsapp"].includes(qStatus)) return "badge-cyan";
  if (qStatus === "erro") return "badge-danger";
  return "";
}

function computeMetrics() {
  const clients = state.clients || [];
  const queue = state.queue || [];
  const todayKey = localDateKey();

  const byStatus = Object.fromEntries(CLIENT_STATUSES.map((s) => [s.id, 0]));
  let totalContatadosGrupo = 0;
  let totalResponderam = 0;

  for (const c of clients) {
    if (byStatus[c.status] !== undefined) byStatus[c.status]++;
    if (CONTACTED_GROUP_STATUSES.has(c.status)) totalContatadosGrupo++;
    if (c.respondedHuman || ["respondeu", "interessado", "pediu_exemplo", "exemplo_aprovado", "prototipo_enviado", "quer_fechar", "fechado"].includes(c.status)) {
      totalResponderam++;
    }
  }

  const sentToday = queue.filter(
    (q) => ["enviado", "respondeu"].includes(q.status) && q.sentAt && localDateKey(new Date(q.sentAt)) === todayKey
  ).length;
  const scheduledToday = queue.filter(
    (q) => ["pendente", "pronto", "aberto_whatsapp"].includes(q.status) && q.scheduledAt && localDateKey(new Date(q.scheduledAt)) === todayKey
  ).length;

  const responseRate = totalContatadosGrupo > 0
    ? ((totalResponderam / totalContatadosGrupo) * 100).toFixed(1).replace(".", ",")
    : "0,0";

  return {
    totalClients: clients.length,
    byStatus,
    totalContatadosGrupo,
    totalResponderam,
    sentToday,
    scheduledToday,
    responseRate
  };
}

function renderSafetyBanner(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const lockInfo = evaluateSafetyLocks({
    settings: state.settings,
    safetyState: state.safetyState,
    queue: state.queue,
    clients: state.clients
  });

  const topPauseBtn = document.getElementById("btn-top-pause");
  if (topPauseBtn) {
    if (state.safetyState.manualPaused) {
      topPauseBtn.textContent = "Retomar fila";
      topPauseBtn.className = "btn btn-sm btn-ok";
    } else {
      topPauseBtn.textContent = "Pausar tudo";
      topPauseBtn.className = "btn btn-sm btn-danger-outline";
    }
  }

  const subtitle = document.getElementById("topbar-subtitle");
  if (subtitle) {
    subtitle.textContent = sanitizeVisible(
      `${state.clients.length} negócios | ${lockInfo.sentColdToday}/${lockInfo.dailyLimit} novas hoje`
    );
  }

  container.className = lockInfo.locked ? "card card-danger" : "card card-highlight";
  const reasonsHtml = lockInfo.reasons.length > 0
    ? lockInfo.reasons.map((r) => `<div class="alert-box danger">${esc(r)}</div>`).join("")
    : `<div class="alert-box ok">Cadência prudente ativa (${state.settings.cadenceMode === "retomada" ? "modo retomada" : "modo normal"}). Nenhum gatilho de parada disparado.</div>`;

  const unlockButtonHtml = lockInfo.locked
    ? `<button class="btn btn-ok btn-block" data-action="unlock-safety" type="button">Conferi no POCO e destravar proteções</button>`
    : `<button class="btn btn-danger-outline btn-block" data-action="toggle-pause" type="button">Pausar todos os envios agora</button>`;

  container.innerHTML = `
    <div class="card-header">
      <div>
        <h2 class="card-title">${lockInfo.locked ? "Proteção acionada - Fila travada" : "Cadência e proteção WhatsApp"}</h2>
        <p class="card-subtitle">Turno atual: ${esc(lockInfo.currentShift)} | Intervalo mínimo: ${esc(state.settings.minIntervalMinutes)} min</p>
      </div>
      <span class="badge ${lockInfo.locked ? "badge-danger" : "badge-ok"}">${lockInfo.locked ? "TRAVADA" : "LIBERADA"}</span>
    </div>
    <div class="btn-row-3">
      <div class="alert-box" style="padding: 10px;">
        <div class="kpi-hint">Novas hoje</div>
        <strong>${lockInfo.sentColdToday} / ${lockInfo.dailyLimit}</strong>
      </div>
      <div class="alert-box" style="padding: 10px;">
        <div class="kpi-hint">Sem WhatsApp turno</div>
        <strong>${lockInfo.shiftSemWhatsapp} / ${state.settings.maxSemWhatsappPerShift}</strong>
      </div>
      <div class="alert-box" style="padding: 10px;">
        <div class="kpi-hint">Sem resp. humana</div>
        <strong>${lockInfo.consecutiveColdWithoutHumanReply} / ${state.settings.maxColdWithoutHumanReply}</strong>
      </div>
    </div>
    ${reasonsHtml}
    ${unlockButtonHtml}
  `;
}

function renderDashboard() {
  renderSafetyBanner("dashboard-safety-card");
  const m = computeMetrics();
  const kpiContainer = document.getElementById("dashboard-kpis");
  if (kpiContainer) {
    const cards = [
      { label: "Possíveis", value: m.byStatus.possivel, hint: "Ainda não contatados", statusFilter: "possivel", cls: "" },
      { label: "Contatados", value: m.totalContatadosGrupo, hint: `${m.byStatus.contatado} aguardando retorno`, statusFilter: "contatado", cls: "" },
      { label: "Responderam", value: m.totalResponderam, hint: "Respostas humanas reais", statusFilter: "respondeu", cls: "ok" },
      { label: "Taxa de resposta", value: `${m.responseRate}%`, hint: "Sobre contatados válidos", statusFilter: "", cls: "ok" },
      { label: "Interessados", value: m.byStatus.interessado, hint: "Em negociação ativa", statusFilter: "interessado", cls: "ok" },
      { label: "Pediram exemplo", value: m.byStatus.pediu_exemplo + m.byStatus.exemplo_aprovado, hint: `${m.byStatus.exemplo_aprovado} aprovados`, statusFilter: "pediu_exemplo", cls: "" },
      { label: "Protótipo enviado", value: m.byStatus.prototipo_enviado, hint: "Prévias na rua", statusFilter: "prototipo_enviado", cls: "" },
      { label: "Quer fechar", value: m.byStatus.quer_fechar, hint: "Prontos para publicar", statusFilter: "quer_fechar", cls: "ok" },
      { label: "Fechados", value: m.byStatus.fechado, hint: "Vendas concluídas", statusFilter: "fechado", cls: "ok" },
      { label: "Mensagens hoje", value: `${m.sentToday} / ${m.sentToday + m.scheduledToday}`, hint: "Enviadas / programadas", statusFilter: "__fila__", cls: "" },
      { label: "Sem WhatsApp", value: m.byStatus.sem_whatsapp, hint: "Números sem conta", statusFilter: "sem_whatsapp", cls: "warn" },
      { label: "Excluídos", value: m.byStatus.excluido, hint: "Não prospectar", statusFilter: "excluido", cls: "danger" }
    ];

    kpiContainer.innerHTML = cards
      .map(
        (c) => `
        <div class="kpi-card" data-kpi-filter="${esc(c.statusFilter)}">
          <span class="kpi-value ${esc(c.cls)}">${esc(c.value)}</span>
          <span class="kpi-label">${esc(c.label)}</span>
          <span class="kpi-hint">${esc(c.hint)}</span>
        </div>
      `
      )
      .join("");
  }

  const nextCard = document.getElementById("dashboard-next-card");
  if (nextCard) {
    const upcoming = (state.queue || [])
      .filter((q) => ["pendente", "pronto", "aberto_whatsapp"].includes(q.status))
      .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))
      .slice(0, 5);

    nextCard.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">Próximos envios na fila</h2>
          <p class="card-subtitle">Envio final sempre confirmado manualmente no WhatsApp</p>
        </div>
        <button class="btn btn-primary btn-sm" data-goto-tab="fila" type="button">Abrir fila</button>
      </div>
      ${
        upcoming.length === 0
          ? `<p class="info-line">Nenhuma mensagem agendada no momento. Gere horários na aba Fila.</p>`
          : upcoming
              .map(
                (q) => `
              <div class="toggle-row">
                <div>
                  <strong>${esc(formatDateTimeBR(q.scheduledAt))} - ${esc(q.clientName)}</strong>
                  <div class="kpi-hint">${esc(q.messageTypeLabel)} | ${esc(QUEUE_STATUS_MAP[q.status]?.label || q.status)}</div>
                </div>
                <button class="btn btn-sm btn-primary" data-goto-tab="fila" type="button">Ver</button>
              </div>
            `
              )
              .join("")
      }
    `;
  }

  const alertsCard = document.getElementById("dashboard-alerts-card");
  if (alertsCard) {
    const unconfirmed = state.clients.filter((c) => c.envioNaoConfirmado);
    const waitingProto = state.clients.filter((c) => c.status === "prototipo_enviado");
    const recessClients = state.clients.filter((c) => c.naoCobrarAntesDe && c.naoCobrarAntesDe > localDateKey());

    const itemsHtml = [];
    for (const c of unconfirmed) {
      itemsHtml.push(`
        <div class="alert-box danger" data-open-client="${esc(c.id)}" style="cursor:pointer;">
          <strong>Envio não confirmado: ${esc(c.nome)}</strong><br/>
          ${esc(c.proximoPasso || "Conferir conversa no WhatsApp do POCO")}
        </div>
      `);
    }
    for (const c of recessClients) {
      itemsHtml.push(`
        <div class="alert-box warn" data-open-client="${esc(c.id)}" style="cursor:pointer;">
          <strong>Não cobrar antes de ${esc(formatDateOnlyBR(c.naoCobrarAntesDe))}: ${esc(c.nome)}</strong><br/>
          ${esc(c.proximoPasso)}
        </div>
      `);
    }
    if (waitingProto.length > 0) {
      itemsHtml.push(`
        <div class="alert-box">
          <strong>${waitingProto.length} protótipos enviados aguardando retorno</strong><br/>
          ${esc(waitingProto.map((c) => c.nome).join(", "))}
        </div>
      `);
    }

    alertsCard.innerHTML = `
      <h2 class="card-title">Pontos de atenção do banco</h2>
      ${itemsHtml.length > 0 ? itemsHtml.join("") : `<p class="info-line">Nenhum alerta pendente no cadastro.</p>`}
    `;
  }
}

function populateClientFilterOptions() {
  const statusSel = document.getElementById("filter-status");
  if (statusSel) {
    const current = state.filters.status;
    statusSel.innerHTML = [
      `<option value="">Todos (${state.clients.length})</option>`,
      ...CLIENT_STATUSES.map((s) => {
        const cnt = state.clients.filter((c) => c.status === s.id).length;
        return `<option value="${s.id}">${esc(s.label)} (${cnt})</option>`;
      })
    ].join("");
    statusSel.value = current;
  }

  const chipsContainer = document.getElementById("status-quick-chips");
  if (chipsContainer) {
    const quickList = [
      { id: "", label: "Todos" },
      { id: "possivel", label: "Possíveis" },
      { id: "na_fila", label: "Na fila" },
      { id: "contatado", label: "Contatados" },
      { id: "respondeu", label: "Responderam" },
      { id: "interessado", label: "Interessados" },
      { id: "prototipo_enviado", label: "Protótipo" },
      { id: "quer_fechar", label: "Quer fechar" },
      { id: "sem_whatsapp", label: "Sem WhatsApp" },
      { id: "excluido", label: "Excluídos" }
    ];
    chipsContainer.innerHTML = quickList
      .map(
        (q) => `<button type="button" class="chip ${state.filters.status === q.id ? "active" : ""}" data-chip-status="${esc(q.id)}">${esc(q.label)}</button>`
      )
      .join("");
  }

  const nichoSel = document.getElementById("filter-nicho");
  if (nichoSel) {
    const nichos = Array.from(new Set(state.clients.map((c) => c.nicho).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    nichoSel.innerHTML = [`<option value="">Todos os nichos</option>`, ...nichos.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`)].join("");
    nichoSel.value = state.filters.nicho;
  }

  const localSel = document.getElementById("filter-local");
  if (localSel) {
    const locals = Array.from(
      new Set(
        state.clients
          .flatMap((c) => [c.bairro, c.cidade])
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    localSel.innerHTML = [`<option value="">Todos bairros e cidades</option>`, ...locals.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`)].join("");
    localSel.value = state.filters.local;
  }

  const proxSel = document.getElementById("filter-proximo");
  if (proxSel) {
    const passos = Array.from(new Set(state.clients.map((c) => c.proximoPasso).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    proxSel.innerHTML = [`<option value="">Todos os próximos passos</option>`, ...passos.map((p) => `<option value="${esc(p)}">${esc(p.slice(0, 56))}</option>`)].join("");
    proxSel.value = state.filters.proximo;
  }
}

function getFilteredClients() {
  const q = state.filters.search.trim().toLowerCase();
  return state.clients.filter((c) => {
    if (state.filters.status && c.status !== state.filters.status) return false;
    if (state.filters.prioridade && c.prioridade !== state.filters.prioridade) return false;
    if (state.filters.nicho && c.nicho !== state.filters.nicho) return false;
    if (state.filters.local && c.bairro !== state.filters.local && c.cidade !== state.filters.local) return false;
    if (state.filters.proximo && c.proximoPasso !== state.filters.proximo) return false;
    if (q) {
      const hay = [
        c.nome,
        c.nicho,
        c.telefone,
        c.whatsapp,
        c.instagram,
        c.bairro,
        c.cidade,
        c.endereco,
        c.presencaAtual,
        c.resposta,
        c.observacoes,
        c.proximoPasso
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderClientes() {
  populateClientFilterOptions();
  const filtered = getFilteredClients();
  const countLabel = document.getElementById("clientes-count-label");
  if (countLabel) {
    countLabel.textContent = sanitizeVisible(`Exibindo ${filtered.length} de ${state.clients.length} negócios`);
  }

  const list = document.getElementById("clientes-list");
  if (!list) return;

  if (filtered.length === 0) {
    list.innerHTML = `<div class="card"><p class="info-line">Nenhum negócio encontrado com esses filtros.</p></div>`;
    return;
  }

  const visibleSlice = filtered.slice(0, 120);
  list.innerHTML =
    visibleSlice
      .map((c) => {
        const stInfo = STATUS_MAP[c.status] || { label: c.status };
        const locText = [c.bairro, c.cidade].filter(Boolean).join(", ");
        const canQueue = !["excluido", "sem_whatsapp", "fechado", "sem_interesse"].includes(c.status);
        return `
        <article class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">${esc(c.nome)}</h3>
              <p class="card-subtitle">${esc(c.nicho || "Sem nicho")} ${locText ? `| ${esc(locText)}` : ""}</p>
            </div>
            <span class="badge ${statusBadgeClass(c.status)}">${esc(stInfo.label)}</span>
          </div>

          <div class="item-meta">
            <span class="badge ${priorityBadgeClass(c.prioridade)}">Prioridade ${esc(c.prioridade)}</span>
            ${c.telefone ? `<span class="badge">${esc(c.telefone)}</span>` : ""}
            ${c.telefoneFixo ? `<span class="badge badge-warn">Telefone fixo</span>` : ""}
            ${c.exemploAprovado ? `<span class="badge badge-ok">Exemplo aprovado</span>` : ""}
            ${c.valoresAprovados ? `<span class="badge badge-ok">Valores aprovados</span>` : ""}
          </div>

          ${c.presencaAtual ? `<p class="info-line"><strong>Presença:</strong> ${esc(c.presencaAtual)}</p>` : ""}
          ${c.resposta ? `<p class="info-line"><strong>Resposta:</strong> ${esc(c.resposta)}</p>` : ""}
          ${c.proximoPasso ? `<p class="info-line"><strong>Próximo passo:</strong> ${esc(c.proximoPasso)}</p>` : ""}

          <div class="btn-row">
            <button class="btn btn-sm" data-open-client="${esc(c.id)}" type="button">Abrir ficha</button>
            <button class="btn btn-sm btn-primary" data-enqueue-client="${esc(c.id)}" ${canQueue ? "" : "disabled"} type="button">Colocar na fila</button>
          </div>
        </article>
      `;
      })
      .join("") +
    (filtered.length > visibleSlice.length
      ? `<div class="alert-box">Mostrando os primeiros ${visibleSlice.length} resultados de ${filtered.length}. Refine a busca acima para filtrar mais rápido.</div>`
      : "");
}

function renderFila() {
  renderSafetyBanner("fila-safety-card");
  const startInput = document.getElementById("queue-gen-start");
  if (startInput && !startInput.value) {
    startInput.value = localDateKey();
  }
  const countInput = document.getElementById("queue-gen-count");
  if (countInput && !countInput.dataset.touched) {
    countInput.value = String(getActiveDailyLimit(state.settings));
  }

  const list = document.getElementById("fila-list");
  if (!list) return;

  const sorted = [...state.queue].sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
  const filtered = sorted.filter((q) => {
    if (state.queueFilter === "ativas") return ["pendente", "pronto", "aberto_whatsapp"].includes(q.status);
    if (state.queueFilter === "enviado") return ["enviado", "respondeu"].includes(q.status);
    if (state.queueFilter === "erro") return q.status === "erro";
    return true;
  });

  if (filtered.length === 0) {
    list.innerHTML = `<div class="alert-box">Nenhuma mensagem neste filtro da fila.</div>`;
    return;
  }

  const lockInfo = evaluateSafetyLocks({
    settings: state.settings,
    safetyState: state.safetyState,
    queue: state.queue,
    clients: state.clients
  });

  list.innerHTML = filtered
    .map((q) => {
      const client = state.clients.find((c) => c.id === q.clientId);
      const approval = validateMessageApproval({
        client,
        messageType: q.messageType,
        messageText: q.text
      });
      const typeInfo = MESSAGE_TYPE_MAP[q.messageType] || { isColdNew: true };
      const blockedBySafety = typeInfo.isColdNew ? lockInfo.coldLocked : lockInfo.hardLocked;
      const canOpenWa = approval.allowed && !blockedBySafety && client && client.status !== "sem_whatsapp" && client.status !== "excluido";
      const shiftLabel = q.block === "tarde" ? "Tarde" : "Manhã";

      return `
        <article class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">${esc(formatDateTimeBR(q.scheduledAt))} - ${esc(q.clientName)}</h3>
              <p class="card-subtitle">${esc(q.messageTypeLabel)} | Bloco ${esc(shiftLabel)}</p>
            </div>
            <span class="badge ${queueBadgeClass(q.status)}">${esc(QUEUE_STATUS_MAP[q.status]?.label || q.status)}</span>
          </div>

          <div class="item-meta">
            ${client?.telefone ? `<span class="badge">${esc(client.telefone)}</span>` : ""}
            ${client?.telefoneFixo ? `<span class="badge badge-warn">Fixo</span>` : ""}
            ${approval.allowed ? `<span class="badge badge-ok">Aprovado para abrir</span>` : `<span class="badge badge-danger">Bloqueado por aprovação</span>`}
          </div>

          ${
            !approval.allowed
              ? approval.errors.map((err) => `<div class="alert-box danger">${esc(err)}</div>`).join("")
              : ""
          }

          <div class="field">
            <label>Texto personalizado (editável)</label>
            <textarea data-queue-text="${esc(q.id)}">${esc(q.text)}</textarea>
          </div>

          <div class="btn-row">
            <button class="btn btn-primary" data-open-wa="${esc(q.id)}" ${canOpenWa ? "" : "disabled"} type="button">Abrir no WhatsApp</button>
            <button class="btn" data-confirm-queue="${esc(q.id)}" type="button">Confirmar envio</button>
          </div>

          <div class="btn-row">
            ${client ? `<button class="btn btn-sm" data-open-client="${esc(client.id)}" type="button">Ver ficha</button>` : `<span></span>`}
            <button class="btn btn-sm btn-danger-outline" data-cancel-queue="${esc(q.id)}" type="button">Cancelar item</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderAgenda() {
  const picker = document.getElementById("agenda-date-picker");
  if (picker && !picker.value) {
    picker.value = state.agendaDate;
  }
  const selectedDay = state.agendaDate || localDateKey();
  const dayCard = document.getElementById("agenda-day-card");
  if (dayCard) {
    const dayItems = state.queue
      .filter((q) => q.status !== "cancelado" && q.scheduledAt && localDateKey(new Date(q.scheduledAt)) === selectedDay)
      .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));

    const morningItems = dayItems.filter((q) => getShiftFromDate(new Date(q.scheduledAt), state.settings) === "manha");
    const afternoonItems = dayItems.filter((q) => getShiftFromDate(new Date(q.scheduledAt), state.settings) === "tarde");

    const renderGroup = (title, windowLabel, items) => `
      <div class="card" style="background: var(--bg-elevated);">
        <div class="card-header">
          <strong>${esc(title)} (${esc(windowLabel)})</strong>
          <span class="badge badge-cyan">${items.length} envios</span>
        </div>
        ${
          items.length === 0
            ? `<p class="kpi-hint">Sem mensagens neste bloco</p>`
            : items
                .map(
                  (it) => `
                <div class="toggle-row">
                  <div>
                    <strong>${esc(formatDateTimeBR(it.scheduledAt).split(" ")[1])} - ${esc(it.clientName)}</strong>
                    <div class="kpi-hint">${esc(it.messageTypeLabel)} | ${esc(QUEUE_STATUS_MAP[it.status]?.label || it.status)}</div>
                  </div>
                  <button class="btn btn-sm" data-goto-tab="fila" type="button">Fila</button>
                </div>
              `
                )
                .join("")
        }
      </div>
    `;

    dayCard.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">Agenda de ${esc(formatDateOnlyBR(selectedDay))}</h2>
        <span class="badge">${dayItems.length} no dia</span>
      </div>
      ${renderGroup("Bloco Manhã", `${state.settings.morningStart} até ${state.settings.morningEnd}`, morningItems)}
      <div class="alert-box">Pausa longa entre blocos: ${esc(state.settings.morningEnd)} até ${esc(state.settings.afternoonStart)}</div>
      ${renderGroup("Bloco Tarde", `${state.settings.afternoonStart} até ${state.settings.afternoonEnd}`, afternoonItems)}
    `;
  }

  const weekCard = document.getElementById("agenda-week-card");
  if (weekCard) {
    const base = new Date(`${selectedDay}T12:00:00`);
    const daysHtml = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(base.getTime() + i * 86400000);
      const dk = localDateKey(d);
      const wd = WEEKDAYS.find((w) => w.id === d.getDay()) || { label: "" };
      const isActiveDay = (state.settings.activeWeekdays || []).includes(d.getDay());
      const count = state.queue.filter((q) => q.status !== "cancelado" && q.scheduledAt && localDateKey(new Date(q.scheduledAt)) === dk).length;
      daysHtml.push(`
        <div class="toggle-row" data-pick-agenda-day="${esc(dk)}" style="cursor:pointer;">
          <div>
            <strong>${esc(wd.label)} - ${esc(formatDateOnlyBR(dk))}</strong>
            <div class="kpi-hint">${isActiveDay ? "Dia ativo na cadência" : "Dia de descanso"}</div>
          </div>
          <span class="badge ${count > 0 ? "badge-cyan" : ""}">${count} msgs</span>
        </div>
      `);
    }
    weekCard.innerHTML = `
      <h2 class="card-title">Visão dos próximos 7 dias</h2>
      <p class="card-subtitle">Toque em um dia para abrir os horários detalhados</p>
      ${daysHtml.join("")}
    `;
  }
}

function renderAjustes() {
  renderVersionCard();
  const s = state.settings;
  document.getElementById("cfg-cadence-mode").value = s.cadenceMode;
  document.getElementById("cfg-min-interval").value = s.minIntervalMinutes;
  document.getElementById("cfg-limit-retomada").value = s.dailyLimitRetomada;
  document.getElementById("cfg-limit-normal").value = s.dailyLimitNormal;
  document.getElementById("cfg-morning-start").value = s.morningStart;
  document.getElementById("cfg-morning-end").value = s.morningEnd;
  document.getElementById("cfg-afternoon-start").value = s.afternoonStart;
  document.getElementById("cfg-afternoon-end").value = s.afternoonEnd;
  document.getElementById("cfg-summary-time").value = s.morningSummaryTime;
  document.getElementById("cfg-price-site").value = s.defaultSitePrice;
  document.getElementById("cfg-price-domain").value = s.defaultDomainPrice;
  document.getElementById("cfg-price-maint").value = s.defaultMaintenancePrice;

  const wdContainer = document.getElementById("cfg-weekdays");
  if (wdContainer) {
    wdContainer.innerHTML = WEEKDAYS.map((w) => {
      const active = (s.activeWeekdays || []).includes(w.id);
      return `<button type="button" class="weekday-btn ${active ? "active" : ""}" data-toggle-weekday="${w.id}">${esc(w.short)}</button>`;
    }).join("");
  }

  const fb = document.getElementById("cfg-cadence-feedback");
  if (fb) {
    const check = validateCadenceConfig(s);
    fb.innerHTML = check.valid
      ? `<div class="alert-box ok">Configuração de blocos válida. Pausa entre manhã e tarde: ${check.breakMinutes} minutos.</div>`
      : check.warnings.map((w) => `<div class="alert-box warn">${esc(w)}</div>`).join("");
  }

  const tplContainer = document.getElementById("cfg-templates-list");
  if (tplContainer) {
    tplContainer.innerHTML = MESSAGE_TYPES.map(
      (t) => `
      <div class="field">
        <label for="tpl-${esc(t.id)}">${esc(t.label)}</label>
        <textarea id="tpl-${esc(t.id)}" data-template-key="${esc(t.id)}">${esc(s.templates[t.id] || "")}</textarea>
      </div>
    `
    ).join("");
  }
}

function renderAll() {
  if (!state.settings || !state.safetyState) return;
  if (state.activeTab === "dashboard") renderDashboard();
  if (state.activeTab === "clientes") renderClientes();
  if (state.activeTab === "fila") renderFila();
  if (state.activeTab === "agenda") renderAgenda();
  if (state.activeTab === "ajustes") renderAjustes();
}

function openClientModal(clientId = null) {
  state.editingClientId = clientId;
  const existing = clientId ? state.clients.find((c) => c.id === clientId) : null;
  const c = existing || {
    id: `cli-custom-${Date.now()}`,
    nome: "",
    nicho: "",
    telefone: "",
    whatsapp: "",
    instagram: "",
    endereco: "",
    bairro: "",
    cidade: "Belém",
    presencaAtual: "",
    prioridade: "alta",
    origem: "Cadastro manual",
    status: "possivel",
    historico: [],
    resposta: "",
    observacoes: "",
    linkExemplo: "",
    exemploAprovado: false,
    valoresEnviados: "",
    valoresAprovados: false,
    proximoPasso: "Conferir WhatsApp e enviar primeira mensagem",
    dataCriacao: new Date().toISOString(),
    dataUltimoEnvio: "",
    dataUltimaResposta: "",
    naoCobrarAntesDe: ""
  };

  document.getElementById("client-modal-title").textContent = existing ? sanitizeVisible(c.nome) : "Novo negócio";
  const form = document.getElementById("client-form");
  form.innerHTML = `
    <div class="field">
      <label>Nome do negócio</label>
      <input name="nome" type="text" required value="${esc(c.nome)}" />
    </div>
    <div class="filters-grid">
      <div class="field">
        <label>Nicho</label>
        <input name="nicho" type="text" value="${esc(c.nicho)}" />
      </div>
      <div class="field">
        <label>Prioridade</label>
        <select name="prioridade">
          ${PRIORITY_LEVELS.map((p) => `<option value="${p.id}" ${c.prioridade === p.id ? "selected" : ""}>${esc(p.label)}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="filters-grid">
      <div class="field">
        <label>Telefone</label>
        <input name="telefone" type="tel" value="${esc(c.telefone)}" />
      </div>
      <div class="field">
        <label>WhatsApp</label>
        <input name="whatsapp" type="text" value="${esc(c.whatsapp)}" />
      </div>
    </div>
    <div class="filters-grid">
      <div class="field">
        <label>Instagram</label>
        <input name="instagram" type="text" value="${esc(c.instagram)}" />
      </div>
      <div class="field">
        <label>Status</label>
        <select name="status">
          ${CLIENT_STATUSES.map((s) => `<option value="${s.id}" ${c.status === s.id ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="filters-grid">
      <div class="field">
        <label>Bairro</label>
        <input name="bairro" type="text" value="${esc(c.bairro)}" />
      </div>
      <div class="field">
        <label>Cidade</label>
        <input name="cidade" type="text" value="${esc(c.cidade)}" />
      </div>
    </div>
    <div class="field">
      <label>Endereço ou referência</label>
      <input name="endereco" type="text" value="${esc(c.endereco)}" />
    </div>
    <div class="filters-grid">
      <div class="field">
        <label>Presença atual</label>
        <input name="presencaAtual" type="text" value="${esc(c.presencaAtual)}" />
      </div>
      <div class="field">
        <label>Origem</label>
        <input name="origem" type="text" value="${esc(c.origem)}" />
      </div>
    </div>

    <div class="toggle-row">
      <div>
        <strong>Aprovar envio de exemplo</strong>
        <div class="kpi-hint">Bloqueado na fila até o Nicolas marcar aqui</div>
      </div>
      <input name="exemploAprovado" type="checkbox" ${c.exemploAprovado ? "checked" : ""} />
    </div>

    <div class="field">
      <label>Link do exemplo ou protótipo</label>
      <input name="linkExemplo" type="url" placeholder="https://..." value="${esc(c.linkExemplo)}" />
    </div>

    <div class="toggle-row">
      <div>
        <strong>Aprovar envio de valores</strong>
        <div class="kpi-hint">Bloqueado na fila até o Nicolas marcar aqui</div>
      </div>
      <input name="valoresAprovados" type="checkbox" ${c.valoresAprovados ? "checked" : ""} />
    </div>

    <div class="field">
      <label>Valores enviados</label>
      <input name="valoresEnviados" type="text" value="${esc(c.valoresEnviados)}" />
    </div>

    <div class="filters-grid">
      <div class="field">
        <label>Não cobrar antes de</label>
        <input name="naoCobrarAntesDe" type="date" value="${esc(c.naoCobrarAntesDe)}" />
      </div>
      <div class="field">
        <label>Último envio</label>
        <input type="text" disabled value="${esc(formatDateTimeBR(c.dataUltimoEnvio) || "Ainda não enviado")}" />
      </div>
    </div>

    <div class="field">
      <label>Próximo passo</label>
      <input name="proximoPasso" type="text" value="${esc(c.proximoPasso)}" />
    </div>

    <div class="field">
      <label>Resposta recebida</label>
      <textarea name="resposta">${esc(c.resposta)}</textarea>
    </div>

    <div class="field">
      <label>Observações</label>
      <textarea name="observacoes">${esc(c.observacoes)}</textarea>
    </div>

    ${
      c.historico && c.historico.length > 0
        ? `
        <div class="field">
          <label>Histórico registrado (${c.historico.length})</label>
          <div class="list-stack">
            ${c.historico
              .map(
                (h) => `
              <div class="timeline-item">
                <span class="timeline-date">${esc(formatDateTimeBR(h.data))}</span>
                <span class="timeline-desc">${esc(h.descricao)}</span>
              </div>
            `
              )
              .join("")}
          </div>
        </div>
      `
        : ""
    }

    <button class="btn btn-primary btn-block" type="submit">Salvar ficha do cliente</button>
  `;

  document.getElementById("client-modal").classList.add("open");
}

function closeClientModal() {
  document.getElementById("client-modal").classList.remove("open");
  state.editingClientId = null;
}

function openConfirmQueueModal(queueId) {
  const item = state.queue.find((q) => q.id === queueId);
  if (!item) return;
  state.confirmingQueueId = queueId;
  const body = document.getElementById("confirm-modal-body");
  body.innerHTML = `
    <div class="alert-box">
      <strong>${esc(item.clientName)}</strong><br/>
      Horário planejado: ${esc(formatDateTimeBR(item.scheduledAt))}
    </div>
    <p class="info-line">Marque abaixo o resultado real observado na tela do WhatsApp do POCO:</p>
    <button class="btn btn-ok btn-block" data-outcome="enviado" type="button">1. Confirmar enviado no WhatsApp</button>
    <button class="btn btn-warn btn-block" data-outcome="sem_whatsapp" type="button">2. Número não está no WhatsApp</button>
    <button class="btn btn-danger-outline btn-block" data-outcome="nao_confirmado" type="button">3. Envio não confirmado ou desconectou (trava fila)</button>

    <div class="card" style="background: var(--bg-elevated);">
      <strong>4. Cliente respondeu no WhatsApp</strong>
      <div class="field">
        <label>Resumo da resposta</label>
        <textarea id="confirm-reply-text" placeholder="Cole ou resuma o que o cliente respondeu"></textarea>
      </div>
      <div class="btn-row-3">
        <button class="btn btn-sm btn-primary" data-outcome="respondeu_humana" type="button">Humana</button>
        <button class="btn btn-sm" data-outcome="respondeu_auto" type="button">Automática</button>
        <button class="btn btn-sm btn-danger" data-outcome="respondeu_negativa" type="button">Negativa</button>
      </div>
    </div>

    <button class="btn btn-danger btn-block" data-outcome="sem_interesse" type="button">5. Sem interesse (trava fila preventiva)</button>
  `;
  document.getElementById("confirm-modal").classList.add("open");
}

function closeConfirmModal() {
  document.getElementById("confirm-modal").classList.remove("open");
  state.confirmingQueueId = null;
}

async function handleQueueOutcome(outcome) {
  const item = state.queue.find((q) => q.id === state.confirmingQueueId);
  if (!item) return;
  const client = state.clients.find((c) => c.id === item.clientId);
  const nowIso = new Date().toISOString();
  const typeInfo = MESSAGE_TYPE_MAP[item.messageType] || { isColdNew: true };
  const shift = getShiftFromDate(new Date(), state.settings);

  if (outcome === "enviado") {
    item.status = "enviado";
    item.sentAt = nowIso;
    if (client) {
      if (item.messageType === "exemplo_aprovado") {
        client.status = "prototipo_enviado";
      } else if (client.status === "possivel" || client.status === "na_fila") {
        client.status = "contatado";
      }
      if (item.messageType === "valores_aprovados" || item.messageType === "fechamento") {
        client.valoresEnviados = formatPricingSummary(state.settings);
      }
      client.dataUltimoEnvio = nowIso;
      client.envioNaoConfirmado = false;
      client.proximoPasso = "Aguardar retorno";
      client.historico = client.historico || [];
      client.historico.push({
        data: nowIso,
        tipo: "envio",
        descricao: sanitizeVisible(`Mensagem (${item.messageTypeLabel}) confirmada manualmente no WhatsApp`)
      });
      await db.saveClient(client);
    }
    if (typeInfo.isColdNew) {
      state.safetyState.consecutiveColdWithoutHumanReply =
        Number(state.safetyState.consecutiveColdWithoutHumanReply || 0) + 1;
    }
    showToast(`Envio confirmado para ${item.clientName}`);
  } else if (outcome === "sem_whatsapp") {
    item.status = "erro";
    item.errorReason = "Numero nao esta no WhatsApp";
    if (client) {
      client.status = "sem_whatsapp";
      client.whatsapp = "Sem WhatsApp";
      client.proximoPasso = "Procurar outro contato ou deixar";
      client.historico = client.historico || [];
      client.historico.push({
        data: nowIso,
        tipo: "status",
        descricao: "Conferido no WhatsApp: numero sem conta"
      });
      await db.saveClient(client);
    }
    if (shift === "manha") {
      state.safetyState.shiftMorningSemWhatsapp = Number(state.safetyState.shiftMorningSemWhatsapp || 0) + 1;
    } else {
      state.safetyState.shiftAfternoonSemWhatsapp = Number(state.safetyState.shiftAfternoonSemWhatsapp || 0) + 1;
    }
    showToast(`Marcado Sem WhatsApp para ${item.clientName}`);
  } else if (outcome === "nao_confirmado") {
    item.status = "erro";
    item.errorReason = "Envio nao confirmado ou WhatsApp desconectado";
    state.safetyState.unconfirmedSendLocked = true;
    if (client) {
      client.envioNaoConfirmado = true;
      client.proximoPasso = "Conferir WhatsApp no POCO e reconectar antes de tentar novamente";
      client.historico = client.historico || [];
      client.historico.push({
        data: nowIso,
        tipo: "alerta",
        descricao: "Envio nao confirmado - fila travada por seguranca"
      });
      await db.saveClient(client);
    }
    showToast("Fila travada por envio não confirmado");
  } else if (outcome === "respondeu_humana") {
    const replyText = sanitizeVisible(document.getElementById("confirm-reply-text")?.value || "Respondeu no WhatsApp");
    item.status = "respondeu";
    state.safetyState.consecutiveColdWithoutHumanReply = 0;
    if (client) {
      client.status = "respondeu";
      client.respondedHuman = true;
      client.resposta = replyText;
      client.dataUltimaResposta = nowIso;
      client.proximoPasso = "Avaliar resposta e aprovar exemplo se solicitado";
      client.historico = client.historico || [];
      client.historico.push({
        data: nowIso,
        tipo: "resposta",
        descricao: `Resposta humana: ${replyText}`
      });
      await db.saveClient(client);
    }
    showToast(`Resposta humana registrada de ${item.clientName}`);
  } else if (outcome === "respondeu_auto") {
    const replyText = sanitizeVisible(document.getElementById("confirm-reply-text")?.value || "Resposta automatica recebida");
    item.status = "enviado";
    if (client) {
      client.status = "automatica";
      client.resposta = replyText;
      client.dataUltimaResposta = nowIso;
      client.proximoPasso = "Aguardar resposta humana";
      client.historico = client.historico || [];
      client.historico.push({
        data: nowIso,
        tipo: "automatica",
        descricao: `Resposta automatica: ${replyText}`
      });
      await db.saveClient(client);
    }
    showToast(`Resposta automática registrada para ${item.clientName}`);
  } else if (outcome === "respondeu_negativa" || outcome === "sem_interesse") {
    const replyText = sanitizeVisible(document.getElementById("confirm-reply-text")?.value || "Sem interesse");
    item.status = "respondeu";
    state.safetyState.negativeReplyLocked = true;
    state.safetyState.negativeReplyClientName = item.clientName;
    if (client) {
      client.status = "sem_interesse";
      client.respondedHuman = true;
      client.resposta = replyText;
      client.dataUltimaResposta = nowIso;
      client.proximoPasso = "Encerrar contato com cordialidade";
      client.historico = client.historico || [];
      client.historico.push({
        data: nowIso,
        tipo: "negativa",
        descricao: `Resposta negativa / sem interesse: ${replyText}`
      });
      await db.saveClient(client);
    }
    showToast("Fila travada preventivamente após resposta negativa");
  }

  await db.saveQueueItem(item);
  await db.saveSafetyState(state.safetyState);
  await reloadAllFromDb();
  closeConfirmModal();
  renderAll();
}

async function enqueueSingleClient(clientId, messageType = "primeira_mensagem") {
  const client = state.clients.find((c) => c.id === clientId);
  if (!client) return;
  if (client.status === "excluido" || client.status === "sem_whatsapp") {
    showToast("Cliente excluído ou sem WhatsApp não pode entrar na fila");
    return;
  }

  const alreadyActive = state.queue.find(
    (q) => q.clientId === client.id && ["pendente", "pronto", "aberto_whatsapp"].includes(q.status)
  );
  if (alreadyActive) {
    showToast(`${client.nome} já está na fila`);
    switchTab("fila");
    return;
  }

  const typeInfo = MESSAGE_TYPE_MAP[messageType] || MESSAGE_TYPES[0];
  const slots = generateScheduleSlots({
    count: 1,
    settings: state.settings,
    existingQueue: state.queue,
    startFrom: new Date(),
    isColdNew: typeInfo.isColdNew
  });

  if (slots.length === 0) {
    showToast("Não foi possível calcular horário com os ajustes atuais");
    return;
  }

  const tpl = getTemplateForType(messageType, state.settings);
  const text = renderMessageTemplate(tpl, client, state.settings);

  const qItem = {
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    clientId: client.id,
    clientName: client.nome,
    messageType,
    messageTypeLabel: typeInfo.label,
    text,
    scheduledAt: slots[0].scheduledAt,
    block: slots[0].block,
    status: "pendente",
    createdAt: new Date().toISOString()
  };

  if (client.status === "possivel") {
    client.status = "na_fila";
    await db.saveClient(client);
  }
  await db.saveQueueItem(qItem);
  await reloadAllFromDb();
  showToast(`${client.nome} agendado para ${formatDateTimeBR(qItem.scheduledAt)}`);
  switchTab("fila");
}

async function generateBatchQueue() {
  const count = Math.max(1, Math.min(30, Number(document.getElementById("queue-gen-count")?.value || 6)));
  const messageType = document.getElementById("queue-gen-type")?.value || "primeira_mensagem";
  const prioFilter = document.getElementById("queue-gen-prio")?.value || "alta";
  const startYmd = document.getElementById("queue-gen-start")?.value || localDateKey();
  const typeInfo = MESSAGE_TYPE_MAP[messageType] || MESSAGE_TYPES[0];

  const queuedClientIds = new Set(
    state.queue.filter((q) => ["pendente", "pronto", "aberto_whatsapp"].includes(q.status)).map((q) => q.clientId)
  );

  const todayKey = localDateKey();
  const candidates = state.clients
    .filter((c) => {
      if (queuedClientIds.has(c.id)) return false;
      if (["excluido", "sem_whatsapp", "fechado", "sem_interesse"].includes(c.status)) return false;
      if (c.naoCobrarAntesDe && c.naoCobrarAntesDe > todayKey) return false;
      if (messageType === "primeira_mensagem") {
        if (c.status !== "possivel") return false;
        if (c.telefoneFixo) return false;
        if (prioFilter === "alta" && c.prioridade !== "alta") return false;
        if (prioFilter === "todas" && !["alta", "media"].includes(c.prioridade)) return false;
        return true;
      }
      return ["contatado", "automatica", "respondeu", "interessado", "prototipo_enviado"].includes(c.status);
    })
    .sort((a, b) => {
      const rank = { alta: 0, media: 1, baixa: 2 };
      return (rank[a.prioridade] ?? 2) - (rank[b.prioridade] ?? 2);
    })
    .slice(0, count);

  if (candidates.length === 0) {
    showToast("Nenhum cliente elegível encontrado para este filtro");
    return;
  }

  const now = new Date();
  const chosenStart = new Date(`${startYmd}T08:00:00`);
  const effectiveStart = chosenStart.getTime() > now.getTime() ? chosenStart : now;

  const slots = generateScheduleSlots({
    count: candidates.length,
    settings: state.settings,
    existingQueue: state.queue,
    startFrom: effectiveStart,
    isColdNew: typeInfo.isColdNew
  });

  const tpl = getTemplateForType(messageType, state.settings);
  const newItems = [];

  for (let i = 0; i < Math.min(candidates.length, slots.length); i++) {
    const c = candidates[i];
    const slot = slots[i];
    newItems.push({
      id: `q-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
      clientId: c.id,
      clientName: c.nome,
      messageType,
      messageTypeLabel: typeInfo.label,
      text: renderMessageTemplate(tpl, c, state.settings),
      scheduledAt: slot.scheduledAt,
      block: slot.block,
      status: "pendente",
      createdAt: new Date().toISOString()
    });
    if (c.status === "possivel") {
      c.status = "na_fila";
      await db.saveClient(c);
    }
  }

  await db.bulkPutQueue(newItems, { replace: false });
  await reloadAllFromDb();
  showToast(`${newItems.length} mensagens agendadas com cadência prudente`);
  renderAll();
}

async function recalculatePendingQueue() {
  const pending = state.queue
    .filter((q) => ["pendente", "pronto"].includes(q.status))
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));

  if (pending.length === 0) {
    showToast("Nenhuma mensagem pendente para reorganizar");
    return;
  }

  const otherItems = state.queue.filter((q) => !["pendente", "pronto"].includes(q.status));
  const slots = generateScheduleSlots({
    count: pending.length,
    settings: state.settings,
    existingQueue: otherItems,
    startFrom: new Date(),
    isColdNew: true
  });

  for (let i = 0; i < Math.min(pending.length, slots.length); i++) {
    pending[i].scheduledAt = slots[i].scheduledAt;
    pending[i].block = slots[i].block;
    pending[i].status = "pendente";
    await db.saveQueueItem(pending[i]);
  }

  await reloadAllFromDb();
  showToast("Horários pendentes recalculados conforme ajustes");
  renderAll();
}

async function openWhatsAppForQueueItem(queueId) {
  const item = state.queue.find((q) => q.id === queueId);
  if (!item) return;
  const client = state.clients.find((c) => c.id === item.clientId);
  if (!client) {
    showToast("Cliente não encontrado");
    return;
  }

  const lockInfo = evaluateSafetyLocks({
    settings: state.settings,
    safetyState: state.safetyState,
    queue: state.queue,
    clients: state.clients
  });
  const typeInfo = MESSAGE_TYPE_MAP[item.messageType] || { isColdNew: true };
  if (typeInfo.isColdNew ? lockInfo.coldLocked : lockInfo.hardLocked) {
    showToast(`Envio bloqueado: ${lockInfo.reasons[0] || "proteção ativa"}`);
    return;
  }

  const approval = validateMessageApproval({
    client,
    messageType: item.messageType,
    messageText: item.text
  });
  if (!approval.allowed) {
    showToast(approval.errors[0]);
    return;
  }

  const wa = buildWhatsAppUrl(client, item.text);
  if (!wa.ok) {
    showToast(wa.error);
    return;
  }

  if (client.telefoneFixo || isLandlinePhone(normalizePhoneDigits(client.telefone), client.telefone)) {
    const proceed = window.confirm(
      sanitizeVisible(`Atenção: ${client.nome} parece ter telefone fixo (${client.telefone}). Deseja abrir mesmo assim no WhatsApp?`)
    );
    if (!proceed) return;
  }

  item.status = "aberto_whatsapp";
  item.openedAt = new Date().toISOString();
  await db.saveQueueItem(item);
  await reloadAllFromDb();
  renderAll();

  window.open(wa.url, "_blank", "noopener,noreferrer");
  openConfirmQueueModal(item.id);
}

function bindEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("btn-top-pause")?.addEventListener("click", async () => {
    state.safetyState.manualPaused = !state.safetyState.manualPaused;
    state.safetyState.manualPauseReason = state.safetyState.manualPaused ? "Pausado pelo botão rápido" : "";
    await db.saveSafetyState(state.safetyState);
    renderAll();
    showToast(state.safetyState.manualPaused ? "Todos os envios pausados" : "Pausa manual removida");
  });

  document.addEventListener("click", async (e) => {
    const gotoTab = e.target.closest("[data-goto-tab]");
    if (gotoTab) {
      switchTab(gotoTab.dataset.gotoTab);
      return;
    }

    const kpiCard = e.target.closest("[data-kpi-filter]");
    if (kpiCard) {
      const f = kpiCard.dataset.kpiFilter;
      if (f === "__fila__") {
        switchTab("fila");
      } else {
        state.filters.status = f;
        switchTab("clientes");
      }
      return;
    }

    const openClientBtn = e.target.closest("[data-open-client]");
    if (openClientBtn) {
      openClientModal(openClientBtn.dataset.openClient);
      return;
    }

    const enqueueBtn = e.target.closest("[data-enqueue-client]");
    if (enqueueBtn && !enqueueBtn.disabled) {
      await enqueueSingleClient(enqueueBtn.dataset.enqueueClient);
      return;
    }

    const chipStatus = e.target.closest("[data-chip-status]");
    if (chipStatus) {
      state.filters.status = chipStatus.dataset.chipStatus;
      renderClientes();
      return;
    }

    const actionBtn = e.target.closest("[data-action]");
    if (actionBtn) {
      const act = actionBtn.dataset.action;
      if (act === "toggle-pause") {
        state.safetyState.manualPaused = true;
        state.safetyState.manualPauseReason = "Pausa manual acionada no painel";
        await db.saveSafetyState(state.safetyState);
        renderAll();
        showToast("Fila pausada");
      } else if (act === "unlock-safety") {
        state.safetyState.manualPaused = false;
        state.safetyState.manualPauseReason = "";
        state.safetyState.unconfirmedSendLocked = false;
        state.safetyState.disconnectedLocked = false;
        state.safetyState.verificationLocked = false;
        state.safetyState.negativeReplyLocked = false;
        state.safetyState.negativeReplyClientName = "";
        state.safetyState.shiftMorningSemWhatsapp = 0;
        state.safetyState.shiftAfternoonSemWhatsapp = 0;
        state.safetyState.consecutiveColdWithoutHumanReply = 0;
        await db.saveSafetyState(state.safetyState);
        renderAll();
        showToast("Proteções destravadas após conferência manual");
      }
      return;
    }

    const openWaBtn = e.target.closest("[data-open-wa]");
    if (openWaBtn && !openWaBtn.disabled) {
      await openWhatsAppForQueueItem(openWaBtn.dataset.openWa);
      return;
    }

    const confirmQBtn = e.target.closest("[data-confirm-queue]");
    if (confirmQBtn) {
      openConfirmQueueModal(confirmQBtn.dataset.confirmQueue);
      return;
    }

    const cancelQBtn = e.target.closest("[data-cancel-queue]");
    if (cancelQBtn) {
      const q = state.queue.find((item) => item.id === cancelQBtn.dataset.cancelQueue);
      if (q) {
        q.status = "cancelado";
        await db.saveQueueItem(q);
        await reloadAllFromDb();
        renderAll();
        showToast("Item cancelado na fila");
      }
      return;
    }

    const outcomeBtn = e.target.closest("[data-outcome]");
    if (outcomeBtn) {
      await handleQueueOutcome(outcomeBtn.dataset.outcome);
      return;
    }

    const agendaDayRow = e.target.closest("[data-pick-agenda-day]");
    if (agendaDayRow) {
      state.agendaDate = agendaDayRow.dataset.pickAgendaDay;
      const picker = document.getElementById("agenda-date-picker");
      if (picker) picker.value = state.agendaDate;
      renderAgenda();
      return;
    }

    const wdBtn = e.target.closest("[data-toggle-weekday]");
    if (wdBtn) {
      const dayNum = Number(wdBtn.dataset.toggleWeekday);
      const set = new Set(state.settings.activeWeekdays || []);
      if (set.has(dayNum)) set.delete(dayNum);
      else set.add(dayNum);
      state.settings.activeWeekdays = Array.from(set);
      renderAjustes();
    }
  });

  // Filtros de clientes
  document.getElementById("filter-search")?.addEventListener("input", (e) => {
    state.filters.search = e.target.value;
    renderClientes();
  });
  document.getElementById("filter-status")?.addEventListener("change", (e) => {
    state.filters.status = e.target.value;
    renderClientes();
  });
  document.getElementById("filter-prioridade")?.addEventListener("change", (e) => {
    state.filters.prioridade = e.target.value;
    renderClientes();
  });
  document.getElementById("filter-nicho")?.addEventListener("change", (e) => {
    state.filters.nicho = e.target.value;
    renderClientes();
  });
  document.getElementById("filter-local")?.addEventListener("change", (e) => {
    state.filters.local = e.target.value;
    renderClientes();
  });
  document.getElementById("filter-proximo")?.addEventListener("change", (e) => {
    state.filters.proximo = e.target.value;
    renderClientes();
  });

  document.getElementById("btn-new-client")?.addEventListener("click", () => openClientModal(null));
  document.getElementById("btn-close-client-modal")?.addEventListener("click", closeClientModal);
  document.getElementById("btn-close-confirm-modal")?.addEventListener("click", closeConfirmModal);

  document.getElementById("client-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const existing = state.editingClientId ? state.clients.find((c) => c.id === state.editingClientId) : null;
    const tel = sanitizeVisible(fd.get("telefone"));
    const digits = normalizePhoneDigits(tel);
    const status = String(fd.get("status") || "possivel");

    const updated = {
      ...(existing || {}),
      id: existing ? existing.id : `cli-manual-${Date.now()}`,
      nome: sanitizeVisible(fd.get("nome")),
      nicho: sanitizeVisible(fd.get("nicho")),
      telefone: tel,
      telefoneDigits: digits,
      telefoneFixo: isLandlinePhone(digits, tel),
      whatsapp: sanitizeVisible(fd.get("whatsapp")),
      instagram: sanitizeVisible(fd.get("instagram")),
      endereco: sanitizeVisible(fd.get("endereco")),
      bairro: sanitizeVisible(fd.get("bairro")),
      cidade: sanitizeVisible(fd.get("cidade")),
      presencaAtual: sanitizeVisible(fd.get("presencaAtual")),
      prioridade: String(fd.get("prioridade") || "media"),
      origem: sanitizeVisible(fd.get("origem") || "Cadastro manual"),
      status,
      respondedHuman: existing?.respondedHuman || ["respondeu", "interessado", "pediu_exemplo", "exemplo_aprovado", "prototipo_enviado", "quer_fechar", "fechado"].includes(status),
      envioNaoConfirmado: existing?.envioNaoConfirmado || false,
      historico: existing?.historico || [],
      resposta: sanitizeVisible(fd.get("resposta")),
      observacoes: sanitizeVisible(fd.get("observacoes")),
      linkExemplo: sanitizeVisible(fd.get("linkExemplo")),
      exemploAprovado: fd.get("exemploAprovado") === "on",
      valoresEnviados: sanitizeVisible(fd.get("valoresEnviados")),
      valoresAprovados: fd.get("valoresAprovados") === "on",
      proximoPasso: sanitizeVisible(fd.get("proximoPasso")),
      dataCriacao: existing?.dataCriacao || new Date().toISOString(),
      dataUltimoEnvio: existing?.dataUltimoEnvio || "",
      dataUltimaResposta: existing?.dataUltimaResposta || "",
      naoCobrarAntesDe: sanitizeVisible(fd.get("naoCobrarAntesDe")),
      dataProximoContato: sanitizeVisible(fd.get("naoCobrarAntesDe"))
    };

    await db.saveClient(updated);
    await reloadAllFromDb();
    closeClientModal();
    renderAll();
    showToast(`Ficha de ${updated.nome} salva`);
  });

  // Edicao inline de texto da fila
  document.getElementById("fila-list")?.addEventListener("change", async (e) => {
    const ta = e.target.closest("[data-queue-text]");
    if (!ta) return;
    const item = state.queue.find((q) => q.id === ta.dataset.queueText);
    if (item) {
      item.text = sanitizeVisible(ta.value);
      await db.saveQueueItem(item);
      showToast("Texto da fila atualizado");
    }
  });

  document.getElementById("fila-status-filter")?.addEventListener("change", (e) => {
    state.queueFilter = e.target.value;
    renderFila();
  });

  document.getElementById("queue-gen-count")?.addEventListener("input", (e) => {
    e.target.dataset.touched = "1";
  });

  document.getElementById("btn-generate-queue")?.addEventListener("click", generateBatchQueue);
  document.getElementById("btn-recalc-queue")?.addEventListener("click", recalculatePendingQueue);

  document.getElementById("btn-report-disconnect")?.addEventListener("click", async () => {
    state.safetyState.disconnectedLocked = true;
    await db.saveSafetyState(state.safetyState);
    renderAll();
    showToast("Fila travada: WhatsApp desconectado");
  });

  document.getElementById("btn-report-verify")?.addEventListener("click", async () => {
    state.safetyState.verificationLocked = true;
    await db.saveSafetyState(state.safetyState);
    renderAll();
    showToast("Fila travada: nova verificação solicitada");
  });

  document.getElementById("agenda-date-picker")?.addEventListener("change", (e) => {
    state.agendaDate = e.target.value || localDateKey();
    renderAgenda();
  });

  document.getElementById("btn-export-ics")?.addEventListener("click", () => {
    const ics = buildQueueIcsCalendar(state.queue);
    downloadTextFile(`agenda-whatsapp-${localDateKey()}.ics`, ics, "text/calendar;charset=utf-8");
    showToast("Arquivo .ics gerado para o Calendário do POCO");
  });

  document.getElementById("btn-test-notif")?.addEventListener("click", async () => {
    const res = await alertManager.requestPermission();
    await alertManager.showSystemNotification(
      "Teste de alerta local",
      "Notificações locais do app Clientes POCO estão ativas"
    );
    showToast(
      res.permission === "granted"
        ? "Permissão concedida e alerta disparado"
        : "Alerta sonoro/visual testado (verifique permissão de notificação no Android)"
    );
  });

  document.getElementById("btn-save-settings")?.addEventListener("click", async () => {
    const templates = { ...state.settings.templates };
    document.querySelectorAll("[data-template-key]").forEach((ta) => {
      templates[ta.dataset.templateKey] = sanitizeVisible(ta.value);
    });

    state.settings = {
      ...DEFAULT_SETTINGS,
      ...state.settings,
      cadenceMode: document.getElementById("cfg-cadence-mode").value,
      minIntervalMinutes: Math.max(1, Number(document.getElementById("cfg-min-interval").value || 12)),
      dailyLimitRetomada: Math.max(1, Number(document.getElementById("cfg-limit-retomada").value || 6)),
      dailyLimitNormal: Math.max(1, Number(document.getElementById("cfg-limit-normal").value || 12)),
      morningStart: document.getElementById("cfg-morning-start").value || "09:00",
      morningEnd: document.getElementById("cfg-morning-end").value || "11:45",
      afternoonStart: document.getElementById("cfg-afternoon-start").value || "14:30",
      afternoonEnd: document.getElementById("cfg-afternoon-end").value || "17:30",
      morningSummaryTime: document.getElementById("cfg-summary-time").value || "08:30",
      defaultSitePrice: sanitizeVisible(document.getElementById("cfg-price-site").value),
      defaultDomainPrice: sanitizeVisible(document.getElementById("cfg-price-domain").value),
      defaultMaintenancePrice: sanitizeVisible(document.getElementById("cfg-price-maint").value),
      templates
    };

    await db.saveSettings(state.settings);
    renderAll();
    showToast("Configurações e modelos salvos");
  });

  const handleFileImport = async (mode) => {
    const input = document.getElementById("import-file-input");
    const file = input?.files?.[0];
    if (!file) {
      showToast("Escolha primeiro um arquivo .md, .csv ou .json");
      return;
    }
    const text = await file.text();
    const lowerName = file.name.toLowerCase();
    let incomingClients = [];
    let incomingQueue = null;
    let incomingSettings = null;
    let incomingSafety = null;

    if (lowerName.endsWith(".md") || lowerName.endsWith(".markdown")) {
      incomingClients = parseMarkdownDatabase(text);
    } else if (lowerName.endsWith(".csv")) {
      incomingClients = parseCsvClients(text);
    } else {
      const parsed = parseJsonBackup(text);
      incomingClients = parsed.clients;
      incomingQueue = parsed.queue;
      incomingSettings = parsed.settings;
      incomingSafety = parsed.safetyState;
    }

    const merged = mergeImportedClients(state.clients, incomingClients, mode);
    await db.bulkPutClients(merged, { replace: true });
    if (mode === "replace" && incomingQueue) {
      await db.bulkPutQueue(incomingQueue, { replace: true });
    }
    if (mode === "replace" && incomingSettings) {
      await db.saveSettings(incomingSettings);
    }
    if (mode === "replace" && incomingSafety) {
      await db.saveSafetyState(incomingSafety);
    }

    await reloadAllFromDb();
    renderAll();
    showToast(`Importação concluída: ${merged.length} negócios no banco`);
  };

  document.getElementById("btn-import-merge")?.addEventListener("click", () => handleFileImport("merge"));
  document.getElementById("btn-import-replace")?.addEventListener("click", () => handleFileImport("replace"));

  document.getElementById("btn-export-json")?.addEventListener("click", () => {
    const json = exportFullBackupJson({
      clients: state.clients,
      queue: state.queue,
      settings: state.settings,
      safetyState: state.safetyState
    });
    downloadTextFile(`backup-clientes-poco-${localDateKey()}.json`, json, "application/json;charset=utf-8");
    showToast("Backup JSON exportado");
  });

  document.getElementById("btn-export-csv")?.addEventListener("click", () => {
    const csv = exportClientsToCsv(state.clients);
    downloadTextFile(`clientes-poco-${localDateKey()}.csv`, csv, "text/csv;charset=utf-8");
    showToast("Planilha CSV exportada");
  });

  document.getElementById("btn-check-update")?.addEventListener("click", () => checkForUpdates(false));
  document.getElementById("btn-apply-update")?.addEventListener("click", () => applySafeUpdateNow());
}

async function init() {
  await registerServiceWorker();
  await db.syncInstalledVersion();
  await reloadAllFromDb();
  bindEvents();
  renderAll();
  checkForUpdates(true);
  alertManager.startLoop(async () => ({
    settings: state.settings,
    queue: state.queue
  }));
}

init();
