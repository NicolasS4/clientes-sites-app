// Constantes, versao do aplicativo, status, tipos de fila, valores padrao e sanitizacao

export const APP_VERSION = "1.1.0";
export const APP_VERSION_CODE = 2;
export const APP_RELEASE_DATE = "2026-12-28";

export const CLIENT_STATUSES = [
  { id: "possivel", label: "Possível", group: "pipeline" },
  { id: "na_fila", label: "Na fila", group: "pipeline" },
  { id: "contatado", label: "Contatado", group: "contacted" },
  { id: "automatica", label: "Automática", group: "contacted" },
  { id: "respondeu", label: "Respondeu", group: "engaged" },
  { id: "interessado", label: "Interessado", group: "engaged" },
  { id: "pediu_exemplo", label: "Pediu exemplo", group: "engaged" },
  { id: "exemplo_aprovado", label: "Exemplo aprovado", group: "engaged" },
  { id: "prototipo_enviado", label: "Protótipo enviado", group: "engaged" },
  { id: "quer_fechar", label: "Quer fechar", group: "closing" },
  { id: "fechado", label: "Fechado", group: "won" },
  { id: "sem_interesse", label: "Sem interesse", group: "closed" },
  { id: "sem_whatsapp", label: "Sem WhatsApp", group: "invalid" },
  { id: "excluido", label: "Excluído", group: "closed" }
];

export const STATUS_MAP = Object.fromEntries(CLIENT_STATUSES.map((s) => [s.id, s]));

export const CONTACTED_GROUP_STATUSES = new Set([
  "contatado",
  "automatica",
  "respondeu",
  "interessado",
  "pediu_exemplo",
  "exemplo_aprovado",
  "prototipo_enviado",
  "quer_fechar",
  "fechado",
  "sem_interesse"
]);

export const QUEUE_STATUSES = [
  { id: "pendente", label: "Pendente" },
  { id: "pronto", label: "Pronto" },
  { id: "aberto_whatsapp", label: "Aberto no WhatsApp" },
  { id: "enviado", label: "Enviado" },
  { id: "respondeu", label: "Respondeu" },
  { id: "cancelado", label: "Cancelado" },
  { id: "erro", label: "Erro" }
];

export const QUEUE_STATUS_MAP = Object.fromEntries(QUEUE_STATUSES.map((s) => [s.id, s]));

export const MESSAGE_TYPES = [
  { id: "primeira_mensagem", label: "Primeira mensagem", isColdNew: true, requiresExampleApproval: false, requiresPriceApproval: false },
  { id: "follow_up", label: "Follow-up", isColdNew: false, requiresExampleApproval: false, requiresPriceApproval: false },
  { id: "exemplo_aprovado", label: "Exemplo aprovado", isColdNew: false, requiresExampleApproval: true, requiresPriceApproval: false },
  { id: "valores_aprovados", label: "Valores aprovados", isColdNew: false, requiresExampleApproval: false, requiresPriceApproval: true },
  { id: "fechamento", label: "Fechamento", isColdNew: false, requiresExampleApproval: false, requiresPriceApproval: true }
];

export const MESSAGE_TYPE_MAP = Object.fromEntries(MESSAGE_TYPES.map((t) => [t.id, t]));

export const PRIORITY_LEVELS = [
  { id: "alta", label: "Alta" },
  { id: "media", label: "Média" },
  { id: "baixa", label: "Baixa" }
];

export const WEEKDAYS = [
  { id: 1, short: "Seg", label: "Segunda" },
  { id: 2, short: "Ter", label: "Terça" },
  { id: 3, short: "Qua", label: "Quarta" },
  { id: 4, short: "Qui", label: "Quinta" },
  { id: 5, short: "Sex", label: "Sexta" },
  { id: 6, short: "Sáb", label: "Sábado" },
  { id: 0, short: "Dom", label: "Domingo" }
];

export const DEFAULT_TEMPLATES = {
  primeira_mensagem:
    "Oi, tudo bem? Vi a {nome} e notei que voces ainda nao tem um site proprio para o cliente achar rapido no Google e chamar direto no WhatsApp. Posso te mostrar um exemplo gratuito sem compromisso?",
  follow_up:
    "Oi, passando rapido por aqui sobre a {nome}. Se fizer sentido, consigo montar uma previa gratuita para voce ver como ficaria no celular dos clientes.",
  exemplo_aprovado:
    "Oi! Montei aquela previa gratuita para a {nome} com foco em trazer mais clientes direto no WhatsApp: {link_exemplo}. Quando puder dar uma olhada me diz o que achou.",
  valores_aprovados:
    "Sobre os valores para colocar no ar para a {nome}: {valores}. Se quiser, ja ajusto os detalhes finais com as fotos e informacoes oficiais de voces.",
  fechamento:
    "Perfeito! Para publicar o site da {nome} ({valores}), preciso apenas da logo ou fotos principais e do horario de atendimento. Assim que me enviar ja deixo pronto."
};

export const DEFAULT_SETTINGS = {
  cadenceMode: "retomada",
  dailyLimitRetomada: 6,
  dailyLimitNormal: 12,
  minIntervalMinutes: 12,
  morningStart: "09:00",
  morningEnd: "11:45",
  afternoonStart: "14:30",
  afternoonEnd: "17:30",
  minBreakBetweenBlocksMinutes: 60,
  activeWeekdays: [1, 2, 3, 4, 5, 6],
  morningSummaryTime: "08:30",
  notificationsEnabled: true,
  defaultSitePrice: "Site completo R$ 400 pagamento unico",
  defaultDomainPrice: "Dominio proprio cerca de R$ 40 por ano no nome do cliente",
  defaultMaintenancePrice: "Manutencao opcional R$ 50 por mes",
  maxSemWhatsappPerShift: 2,
  maxColdWithoutHumanReply: 8,
  templates: { ...DEFAULT_TEMPLATES }
};

export const DEFAULT_SAFETY_STATE = {
  manualPaused: false,
  manualPauseReason: "",
  unconfirmedSendLocked: false,
  disconnectedLocked: false,
  verificationLocked: false,
  negativeReplyLocked: false,
  negativeReplyClientName: "",
  lastResetDate: "",
  shiftMorningSemWhatsapp: 0,
  shiftAfternoonSemWhatsapp: 0,
  consecutiveColdWithoutHumanReply: 0,
  lockEvents: []
};

export function sanitizeVisible(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[—–]/g, "-")
    .replace(/;/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatPricingSummary(settings) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  return sanitizeVisible(
    `${s.defaultSitePrice}, ${s.defaultDomainPrice}, ${s.defaultMaintenancePrice}`
  );
}

export function formatDateTimeBR(isoString) {
  if (!isoString) return "";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return sanitizeVisible(isoString);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm} ${hh}:${mi}`;
}

export function formatDateOnlyBR(isoOrYmd) {
  if (!isoOrYmd) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrYmd)) {
    const [y, m, d] = isoOrYmd.split("-");
    return `${d}/${m}/${y}`;
  }
  const d = new Date(isoOrYmd);
  if (Number.isNaN(d.getTime())) return sanitizeVisible(isoOrYmd);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function localDateKey(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
