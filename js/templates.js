// Modelos editaveis, substituicao de variaveis, bloqueio de exemplo/valores e link oficial WhatsApp

import {
  DEFAULT_SETTINGS,
  DEFAULT_TEMPLATES,
  MESSAGE_TYPE_MAP,
  formatPricingSummary,
  sanitizeVisible
} from "./constants.js";
import { normalizePhoneDigits } from "./importer.js";

export function renderMessageTemplate(templateText, client, settings = DEFAULT_SETTINGS) {
  const c = client || {};
  const pricing = formatPricingSummary(settings);
  const vars = {
    "{nome}": c.nome || "",
    "{nicho}": c.nicho || "negocio local",
    "{bairro}": c.bairro || c.cidade || "regiao",
    "{cidade}": c.cidade || "Belem",
    "{presenca}": c.presencaAtual || "",
    "{link_exemplo}": c.linkExemplo || "[link do exemplo pendente]",
    "{valores}": pricing
  };

  let output = String(templateText || "");
  for (const [token, val] of Object.entries(vars)) {
    output = output.split(token).join(val);
  }
  return sanitizeVisible(output);
}

export function getTemplateForType(messageType, settings = DEFAULT_SETTINGS) {
  const templates = (settings && settings.templates) || DEFAULT_TEMPLATES;
  return templates[messageType] || DEFAULT_TEMPLATES[messageType] || DEFAULT_TEMPLATES.primeira_mensagem;
}

export function validateMessageApproval({ client, messageType, messageText }) {
  const c = client || {};
  const typeInfo = MESSAGE_TYPE_MAP[messageType] || {};
  const text = String(messageText || "");
  const errors = [];

  const mentionsExample =
    typeInfo.requiresExampleApproval ||
    text.includes("{link_exemplo}") ||
    /https?:\/\//i.test(text) ||
    text.includes("[link do exemplo pendente]");

  const mentionsPrices =
    typeInfo.requiresPriceApproval ||
    text.includes("{valores}") ||
    /R\$\s*\d+/i.test(text);

  if (mentionsExample && !c.exemploAprovado) {
    errors.push("Exemplo bloqueado: aprove manualmente o envio de exemplo na ficha deste cliente antes de abrir o WhatsApp");
  }
  if (mentionsExample && c.exemploAprovado && !c.linkExemplo && (text.includes("{link_exemplo}") || text.includes("[link do exemplo pendente]"))) {
    errors.push("Preencha o link do exemplo na ficha do cliente antes de enviar");
  }
  if (mentionsPrices && !c.valoresAprovados) {
    errors.push("Valores bloqueados: aprove manualmente o envio de valores na ficha deste cliente antes de abrir o WhatsApp");
  }

  return {
    allowed: errors.length === 0,
    errors: errors.map(sanitizeVisible)
  };
}

export function buildWhatsAppUrl(client, messageText) {
  const c = client || {};
  const rawPhone = c.whatsapp && c.whatsapp !== "Sem WhatsApp" ? c.whatsapp : c.telefone;
  let digits = normalizePhoneDigits(rawPhone);
  if (!digits) {
    return { ok: false, error: "Cliente sem numero de telefone cadastrado", url: "" };
  }
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  const encoded = encodeURIComponent(sanitizeVisible(messageText || ""));
  return {
    ok: true,
    error: "",
    phoneIntl: digits,
    url: `https://wa.me/${digits}?text=${encoded}`
  };
}
