// Importador e exportador offline para Markdown (.md), CSV (.csv) e JSON (.json)
// Sem dados inventados e com sanitizacao de travessao e ponto e virgula para exibicao

import { sanitizeVisible } from "./constants.js";

const KNOWN_HEADERS = new Set([
  "Negócio", "Negocio", "Nicho", "Telefone", "Envio", "Status",
  "Resposta", "Próximo passo", "Proximo passo", "Presença atual",
  "Presenca atual", "Prioridade", "Motivo"
]);

function cleanMdCell(text) {
  if (!text) return "";
  const s = String(text).trim();
  if (s === "—" || s === "-" || s === "–") return "";
  return sanitizeVisible(s.replace(/\*\*/g, ""));
}

export function normalizePhoneDigits(raw) {
  if (!raw) return "";
  const m = String(raw).match(/\(?\d{2}\)?\s*\d{4,5}-?\d{4}/);
  if (m) return m[0].replace(/\D/g, "");
  return String(raw).replace(/\D/g, "");
}

export function extractAllPhones(raw) {
  if (!raw) return [];
  const matches = String(raw).match(/\(?\d{2}\)?\s*\d{4,5}-?\d{4}/g);
  return matches ? matches.map((m) => m.trim()) : [];
}

export function isLandlinePhone(digits, rawText = "") {
  if (String(rawText).toLowerCase().includes("fixo")) return true;
  if (!digits) return true;
  if (digits.length === 10 && "2345".includes(digits[2])) return true;
  return false;
}

export function normalizeNameKey(name) {
  return String(name || "")
    .replace(/^⭐\s*/, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function slugId(prefix, index, name) {
  const base = String(name || "item")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${prefix}-${String(index).padStart(3, "0")}-${base.slice(0, 28)}`;
}

function extractLocationFromText(rawName) {
  const name = String(rawName || "").replace(/^⭐\s*/, "").trim();
  let bairro = "";
  let cidade = "";
  let endereco = "";

  const m = name.match(/\(([^)]+)\)\s*$/);
  if (m) {
    const inside = m[1].trim();
    if (!inside.toLowerCase().startsWith("cadastrada como")) {
      const low = inside.toLowerCase();
      if (low.includes("ananindeua")) {
        cidade = "Ananindeua";
        const parts = inside.split(",").map((p) => p.trim());
        if (parts.length > 1) bairro = parts[0];
      } else if (low.includes("marituba")) {
        cidade = "Marituba";
      } else if (low.includes("icoaraci")) {
        bairro = "Icoaraci";
        cidade = "Belém";
      } else if (low.includes("cidade nova")) {
        bairro = inside;
        cidade = "Ananindeua";
      } else if (
        [
          "tapanã", "tapana", "benguí", "bengui", "cabanagem", "cohab",
          "pratinha", "mangueirão", "mangueirao", "coqueiro", "parque verde",
          "cremação", "cremacao", "umarizal", "guamá", "guama",
          "mário covas", "mario covas", "outeiro", "augusto montenegro",
          "cordeiro de farias", "padre bruno sechi"
        ].some((k) => low.includes(k))
      ) {
        if (["estr.", "km ", "padre bruno", "cordeiro de farias"].some((k) => low.includes(k))) {
          endereco = inside;
        } else {
          bairro = inside;
        }
        cidade = "Belém";
      }
    }
  }

  if (!bairro && !cidade) {
    const lowN = name.toLowerCase();
    if (lowN.includes("icoaraci")) {
      bairro = "Icoaraci";
      cidade = "Belém";
    } else if (lowN.includes("ananindeua")) {
      cidade = "Ananindeua";
    } else if (lowN.includes("marituba")) {
      cidade = "Marituba";
    } else if (lowN.includes("mangueirão") || lowN.includes("mangueirao")) {
      bairro = "Mangueirão";
      cidade = "Belém";
    } else if (lowN.includes("benguí") || lowN.includes("bengui")) {
      bairro = "Benguí";
      cidade = "Belém";
    } else if (lowN.includes("arterial 18")) {
      endereco = "Arterial 18";
      cidade = "Ananindeua";
    } else if (lowN.includes("belém") || lowN.includes("belem")) {
      cidade = "Belém";
    }
  }

  return {
    name: sanitizeVisible(name),
    bairro: sanitizeVisible(bairro),
    cidade: sanitizeVisible(cidade),
    endereco: sanitizeVisible(endereco)
  };
}

function extractInstagram(text) {
  const m = String(text || "").match(/@[A-Za-z0-9._]+/);
  return m ? m[0] : "";
}

function parsePriority(raw) {
  const low = String(raw || "").toLowerCase();
  if (low.startsWith("alta")) return { prioridade: "alta", note: sanitizeVisible(raw) };
  if (low.startsWith("baixa")) return { prioridade: "baixa", note: sanitizeVisible(raw) };
  if (low.startsWith("média") || low.startsWith("media")) return { prioridade: "media", note: sanitizeVisible(raw) };
  return { prioridade: "media", note: sanitizeVisible(raw) };
}

function parseSendDate(envioStr) {
  const m = String(envioStr || "").match(/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return "";
  const [, dd, mm, hh, mi] = m;
  return `2026-${mm}-${dd}T${hh}:${mi}:00-03:00`;
}

export function parseMarkdownDatabase(markdownText) {
  const lines = String(markdownText || "").split(/\r?\n/);
  let currentH2 = "";
  let currentH3 = "";
  const rawTables = [];
  let currHeaders = null;
  let currRows = [];

  for (const line of lines) {
    const s = line.trim();
    if (s.startsWith("## ")) {
      if (currHeaders) {
        rawTables.push({ h2: currentH2, h3: currentH3, headers: currHeaders, rows: currRows });
        currHeaders = null;
        currRows = [];
      }
      currentH2 = s.slice(3).trim();
      currentH3 = "";
    } else if (s.startsWith("### ")) {
      if (currHeaders) {
        rawTables.push({ h2: currentH2, h3: currentH3, headers: currHeaders, rows: currRows });
        currHeaders = null;
        currRows = [];
      }
      currentH3 = s.slice(4).trim();
    } else if (s.startsWith("|") && s.endsWith("|")) {
      const cells = s
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      if (!currHeaders) {
        if (KNOWN_HEADERS.has(cells[0])) {
          currHeaders = cells;
        } else if (
          rawTables.length > 0 &&
          rawTables[rawTables.length - 1].h2 === currentH2 &&
          rawTables[rawTables.length - 1].h3 === currentH3
        ) {
          const prev = rawTables.pop();
          prev.rows.push(cells);
          currHeaders = prev.headers;
          currRows = prev.rows;
        } else {
          currHeaders = cells;
        }
      } else {
        currRows.push(cells);
      }
    } else if (currHeaders) {
      rawTables.push({ h2: currentH2, h3: currentH3, headers: currHeaders, rows: currRows });
      currHeaders = null;
      currRows = [];
    }
  }
  if (currHeaders) {
    rawTables.push({ h2: currentH2, h3: currentH3, headers: currHeaders, rows: currRows });
  }

  const rodadaMetaByPhone = new Map();
  const rodadaMetaByName = new Map();

  for (const tbl of rawTables) {
    const lowH2 = tbl.h2.toLowerCase();
    if (lowH2.includes("possíveis") || lowH2.includes("possiveis") || lowH2.includes("ligações") || lowH2.includes("ligacoes")) {
      for (const r of tbl.rows) {
        const loc = extractLocationFromText(r[0]);
        const ph = normalizePhoneDigits(r[2] || "");
        const meta = {
          presencaAtual: cleanMdCell(r[3] || ""),
          prioridadeRaw: r[4] || "",
          bairro: loc.bairro,
          cidade: loc.cidade,
          endereco: loc.endereco,
          origem: sanitizeVisible(tbl.h3 || tbl.h2)
        };
        if (ph) rodadaMetaByPhone.set(ph, meta);
        rodadaMetaByName.set(normalizeNameKey(r[0]), meta);
      }
    }
  }

  const clients = [];
  let idx = 1;

  const contactedTable = rawTables.find((t) => t.h2.toLowerCase().includes("contatados"));
  if (contactedTable) {
    for (const r of contactedTable.rows) {
      const loc = extractLocationFromText(r[0]);
      const nicho = cleanMdCell(r[1] || "");
      const telRaw = cleanMdCell(r[2] || "");
      const envioRaw = cleanMdCell(r[3] || "");
      const statusRaw = cleanMdCell(r[4] || "");
      const respostaRaw = cleanMdCell(r[5] || "");
      const proxRaw = cleanMdCell(r[6] || "");

      const ph = normalizePhoneDigits(telRaw);
      const allPhones = extractAllPhones(telRaw);
      const meta = rodadaMetaByPhone.get(ph) || rodadaMetaByName.get(normalizeNameKey(r[0])) || {};
      const bairro = loc.bairro || meta.bairro || "";
      const cidade = loc.cidade || meta.cidade || "";
      const endereco = loc.endereco || meta.endereco || "";
      const presencaAtual = meta.presencaAtual || "";
      const { prioridade, note: prioNote } = parsePriority(meta.prioridadeRaw || "alta");
      const instagram = extractInstagram(`${presencaAtual} ${respostaRaw} ${proxRaw}`);

      const lowSt = statusRaw.toLowerCase();
      let status = "contatado";
      let whatsapp = allPhones.length > 1 ? allPhones[allPhones.length - 1] : (allPhones[0] || telRaw);
      let respondedHuman = false;
      let exemploAprovado = false;
      let valoresAprovados = false;
      let linkExemplo = "";
      let valoresEnviados = "";
      let envioNaoConfirmado = false;
      let naoCobrarAntesDe = "";
      let dataUltimoEnvio = parseSendDate(envioRaw);
      let dataUltimaResposta = "";
      let proximoPasso = proxRaw;
      let resposta = respostaRaw;

      if (lowSt.includes("sem whatsapp")) {
        status = "sem_whatsapp";
        whatsapp = "Sem WhatsApp";
      } else if (lowSt.includes("envio não confirmado") || lowSt.includes("envio nao confirmado") || lowSt.includes("desconectou")) {
        status = "contatado";
        envioNaoConfirmado = true;
      } else if (lowSt.includes("protótipo") || lowSt.includes("prototipo")) {
        status = "prototipo_enviado";
        respondedHuman = true;
        exemploAprovado = true;
        valoresAprovados = true;
        valoresEnviados = "Site R$ 400 + dominio ~R$ 40/ano + manutencao R$ 50/mes";
      } else if (lowSt.includes("automática") || lowSt.includes("automatica")) {
        status = "automatica";
      } else if (lowSt.includes("respondeu")) {
        status = "respondeu";
        respondedHuman = true;
      }

      const nk = normalizeNameKey(loc.name);
      if (nk.includes("odontoliv")) {
        naoCobrarAntesDe = "2027-01-04";
      } else if (nk.includes("acguafit")) {
        status = "interessado";
        respondedHuman = true;
        exemploAprovado = true;
        valoresAprovados = true;
        linkExemplo = "https://acguafit-app-previa-nicolasalmirbr-1451s-projects.vercel.app";
        valoresEnviados = "R$ 900 montagem app + R$ 50/mes manutencao opcional";
        dataUltimoEnvio = "2026-12-28T09:21:00-03:00";
        dataUltimaResposta = "2026-12-24T17:03:00-03:00";
        proximoPasso = "Aguardar retorno do Gilmar apos follow-up enviado em 28/12 as 09:21";
        if (markdownText.includes("Gilmar Assunção respondeu o formulário")) {
          resposta = sanitizeVisible(
            `${respostaRaw} | Formulario 24/12 17:03: 61 a 100 alunos, vencimento dia 10, sistema Sygoo vencendo em 17 dias, pediu controle por turma, grade, recibo, presenca e cobranca WhatsApp. Follow-up enviado 28/12 09:21`
          );
        }
      } else if (nk.includes("reino encantado") && markdownText.includes("Follow-ups de 28/12/2026")) {
        status = "prototipo_enviado";
        respondedHuman = true;
        exemploAprovado = true;
        valoresAprovados = true;
        valoresEnviados = "Site R$ 400 + dominio ~R$ 40/ano + manutencao R$ 50/mes";
        dataUltimoEnvio = "2026-12-28T09:20:00-03:00";
        dataUltimaResposta = "2026-12-24T16:10:00-03:00";
        proximoPasso = "Aguardar retorno apos exemplo enviado e follow-up de 28/12 as 09:20";
      } else if (nk.includes("vetzoo") && markdownText.includes("Follow-ups de 28/12/2026")) {
        status = "prototipo_enviado";
        exemploAprovado = true;
        proximoPasso = "Aguardar retorno apos exemplo enviado (confirmado em 28/12)";
      } else if (nk.includes("pink patinhas")) {
        status = "prototipo_enviado";
        respondedHuman = true;
        exemploAprovado = true;
        linkExemplo = "https://pink-patinhas-exemplo.vercel.app";
        naoCobrarAntesDe = "2026-12-29";
        dataUltimoEnvio = "2026-12-27T15:17:00-03:00";
        dataUltimaResposta = "2026-12-27T15:10:00-03:00";
      }

      const obsParts = [];
      if (prioNote && !["alta", "média", "media", "baixa"].includes(prioNote.toLowerCase())) {
        obsParts.push(prioNote);
      }
      if (envioNaoConfirmado) {
        obsParts.push("Alerta 24/12 16:21: WhatsApp desconectou neste dispositivo, envio nao confirmado");
      }
      if (naoCobrarAntesDe) {
        obsParts.push(`Nao cobrar antes de ${naoCobrarAntesDe}`);
      }

      const historico = [];
      if (envioRaw) {
        historico.push({
          data: dataUltimoEnvio || "2026-12-24T12:00:00-03:00",
          tipo: "envio",
          descricao: sanitizeVisible(`Contato inicial (${envioRaw}) - ${statusRaw}`)
        });
      }
      if (resposta) {
        historico.push({
          data: dataUltimaResposta || dataUltimoEnvio || "2026-12-24T15:00:00-03:00",
          tipo: "resposta",
          descricao: resposta
        });
      }

      clients.push({
        id: slugId("cli", idx++, loc.name),
        nome: loc.name,
        nicho,
        telefone: telRaw,
        telefoneDigits: ph,
        telefoneFixo: isLandlinePhone(ph, telRaw),
        whatsapp,
        instagram,
        endereco,
        bairro,
        cidade,
        presencaAtual,
        prioridade,
        origem: meta.origem || "Ja contatados 24/12/2026",
        status,
        respondedHuman,
        envioNaoConfirmado,
        historico,
        resposta,
        observacoes: sanitizeVisible(obsParts.join(" | ")),
        linkExemplo,
        exemploAprovado,
        valoresEnviados,
        valoresAprovados,
        proximoPasso,
        dataCriacao: "2026-12-24T10:00:00-03:00",
        dataUltimoEnvio,
        dataUltimaResposta,
        dataProximoContato: naoCobrarAntesDe,
        naoCobrarAntesDe
      });
    }
  }

  const seenPhones = new Set(clients.map((c) => c.telefoneDigits).filter(Boolean));
  const seenNames = new Set(clients.map((c) => normalizeNameKey(c.nome)));

  for (const tbl of rawTables) {
    const lowH2 = tbl.h2.toLowerCase();
    if (lowH2.includes("possíveis") || lowH2.includes("possiveis") || lowH2.includes("ligações") || lowH2.includes("ligacoes")) {
      for (const r of tbl.rows) {
        const loc = extractLocationFromText(r[0]);
        const nicho = cleanMdCell(r[1] || "");
        const telRaw = cleanMdCell(r[2] || "");
        const presRaw = cleanMdCell(r[3] || "");
        const ph = normalizePhoneDigits(telRaw);
        const nk = normalizeNameKey(loc.name);

        if ((ph && seenPhones.has(ph)) || seenNames.has(nk)) continue;
        if (ph) seenPhones.add(ph);
        seenNames.add(nk);

        const { prioridade, note: prioNote } = parsePriority(r[4] || "");
        const instagram = extractInstagram(presRaw);
        const fixo = isLandlinePhone(ph, telRaw);
        const obsParts = [];
        if (prioNote && !["alta", "média", "media", "baixa"].includes(prioNote.toLowerCase())) {
          obsParts.push(prioNote);
        }
        if (fixo) {
          obsParts.push("Telefone fixo (conferir se possui WhatsApp Business ou buscar celular)");
        }

        clients.push({
          id: slugId("cli", idx++, loc.name),
          nome: loc.name,
          nicho,
          telefone: telRaw,
          telefoneDigits: ph,
          telefoneFixo: fixo,
          whatsapp: fixo ? "" : telRaw,
          instagram,
          endereco: loc.endereco,
          bairro: loc.bairro,
          cidade: loc.cidade,
          presencaAtual: presRaw,
          prioridade,
          origem: sanitizeVisible(tbl.h3 || tbl.h2),
          status: "possivel",
          respondedHuman: false,
          envioNaoConfirmado: false,
          historico: [],
          resposta: "",
          observacoes: sanitizeVisible(obsParts.join(" | ")),
          linkExemplo: "",
          exemploAprovado: false,
          valoresEnviados: "",
          valoresAprovados: false,
          proximoPasso: "Conferir WhatsApp e enviar primeira mensagem personalizada",
          dataCriacao: "2026-12-24T18:00:00-03:00",
          dataUltimoEnvio: "",
          dataUltimaResposta: "",
          dataProximoContato: "",
          naoCobrarAntesDe: ""
        });
      }
    }
  }

  const excludedTable = rawTables.find((t) => t.h2.toLowerCase().includes("excluídos") || t.h2.toLowerCase().includes("excluidos"));
  if (excludedTable) {
    for (const r of excludedTable.rows) {
      const nameClean = cleanMdCell(r[0] || "");
      const motivo = cleanMdCell(r[1] || "");
      if (!nameClean || seenNames.has(normalizeNameKey(nameClean))) continue;
      seenNames.add(normalizeNameKey(nameClean));
      clients.push({
        id: slugId("cli", idx++, nameClean),
        nome: nameClean,
        nicho: "",
        telefone: "",
        telefoneDigits: "",
        telefoneFixo: false,
        whatsapp: "",
        instagram: "",
        endereco: "",
        bairro: "",
        cidade: "",
        presencaAtual: "",
        prioridade: "baixa",
        origem: "Excluidos (nao prospectar)",
        status: "excluido",
        respondedHuman: false,
        envioNaoConfirmado: false,
        historico: [{
          data: "2026-12-24T18:00:00-03:00",
          tipo: "exclusao",
          descricao: sanitizeVisible(`Excluido da prospeccao: ${motivo}`)
        }],
        resposta: "",
        observacoes: motivo,
        linkExemplo: "",
        exemploAprovado: false,
        valoresEnviados: "",
        valoresAprovados: false,
        proximoPasso: "Nao prospectar",
        dataCriacao: "2026-12-24T18:00:00-03:00",
        dataUltimoEnvio: "",
        dataUltimaResposta: "",
        dataProximoContato: "",
        naoCobrarAntesDe: ""
      });
    }
  }

  return clients;
}

function splitCsvLine(line, delimiter = ",") {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result.map((s) => s.trim());
}

export function parseCsvClients(csvText) {
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headerLine = lines[0];
  const delimiter = headerLine.split(";").length > headerLine.split(",").length ? ";" : ",";
  const headers = splitCsvLine(headerLine, delimiter).map((h) => h.toLowerCase());
  const clients = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const get = (...keys) => {
      for (const k of keys) {
        const idx = headers.indexOf(k.toLowerCase());
        if (idx >= 0 && cols[idx] !== undefined) return cols[idx];
      }
      return "";
    };
    const nome = sanitizeVisible(get("nome", "negocio", "negócio", "empresa"));
    if (!nome) continue;
    const tel = sanitizeVisible(get("telefone", "fone", "celular"));
    const digits = normalizePhoneDigits(tel);
    const rawStatus = get("status").toLowerCase();
    const status = rawStatus || "possivel";
    clients.push({
      id: get("id") || slugId("csv", i, nome),
      nome,
      nicho: sanitizeVisible(get("nicho", "categoria")),
      telefone: tel,
      telefoneDigits: digits,
      telefoneFixo: isLandlinePhone(digits, tel),
      whatsapp: sanitizeVisible(get("whatsapp") || (isLandlinePhone(digits, tel) ? "" : tel)),
      instagram: sanitizeVisible(get("instagram")),
      endereco: sanitizeVisible(get("endereco", "endereço")),
      bairro: sanitizeVisible(get("bairro")),
      cidade: sanitizeVisible(get("cidade")),
      presencaAtual: sanitizeVisible(get("presencaatual", "presença atual", "presenca")),
      prioridade: ["alta", "media", "baixa"].includes(get("prioridade").toLowerCase())
        ? get("prioridade").toLowerCase()
        : "media",
      origem: sanitizeVisible(get("origem") || "Importacao CSV"),
      status,
      respondedHuman: ["respondeu", "interessado", "pediu_exemplo", "exemplo_aprovado", "prototipo_enviado", "quer_fechar", "fechado"].includes(status),
      envioNaoConfirmado: false,
      historico: [],
      resposta: sanitizeVisible(get("resposta")),
      observacoes: sanitizeVisible(get("observacoes", "observações", "obs")),
      linkExemplo: sanitizeVisible(get("linkexemplo", "link_exemplo", "exemplo")),
      exemploAprovado: ["true", "1", "sim"].includes(get("exemploaprovado", "exemplo_aprovado").toLowerCase()),
      valoresEnviados: sanitizeVisible(get("valoresenviados", "valores_enviados")),
      valoresAprovados: ["true", "1", "sim"].includes(get("valoresaprovados", "valores_aprovados").toLowerCase()),
      proximoPasso: sanitizeVisible(get("proximopasso", "próximo passo", "proximo_passo")),
      dataCriacao: new Date().toISOString(),
      dataUltimoEnvio: sanitizeVisible(get("dataultimoenvio")),
      dataUltimaResposta: sanitizeVisible(get("dataultimaresposta")),
      dataProximoContato: sanitizeVisible(get("naocobrarantesde")),
      naoCobrarAntesDe: sanitizeVisible(get("naocobrarantesde"))
    });
  }
  return clients;
}

export function parseJsonBackup(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (Array.isArray(parsed)) {
    return { clients: parsed, queue: null, settings: null, safetyState: null };
  }
  if (parsed && Array.isArray(parsed.clientes)) {
    return {
      clients: parsed.clientes,
      queue: Array.isArray(parsed.fila) ? parsed.fila : null,
      settings: parsed.ajustes || null,
      safetyState: parsed.protecao || null
    };
  }
  throw new Error("Formato JSON nao reconhecido para importacao");
}

export function mergeImportedClients(existingClients, incomingClients, mode = "merge") {
  if (mode === "replace") {
    return incomingClients.map((c) => ({ ...c }));
  }
  const mapByPhone = new Map();
  const mapByName = new Map();
  const result = existingClients.map((c) => {
    const copy = { ...c };
    if (copy.telefoneDigits) mapByPhone.set(copy.telefoneDigits, copy);
    mapByName.set(normalizeNameKey(copy.nome), copy);
    return copy;
  });

  for (const inc of incomingClients) {
    const byPh = inc.telefoneDigits ? mapByPhone.get(inc.telefoneDigits) : null;
    const byNm = mapByName.get(normalizeNameKey(inc.nome));
    const existing = byPh || byNm;
    if (!existing) {
      result.push({ ...inc });
      if (inc.telefoneDigits) mapByPhone.set(inc.telefoneDigits, inc);
      mapByName.set(normalizeNameKey(inc.nome), inc);
    } else {
      existing.bairro = existing.bairro || inc.bairro;
      existing.cidade = existing.cidade || inc.cidade;
      existing.endereco = existing.endereco || inc.endereco;
      existing.instagram = existing.instagram || inc.instagram;
      existing.presencaAtual = existing.presencaAtual || inc.presencaAtual;
      if (!existing.observacoes && inc.observacoes) existing.observacoes = inc.observacoes;
    }
  }
  return result;
}

export function exportClientsToCsv(clients) {
  const fields = [
    "id", "nome", "nicho", "telefone", "whatsapp", "instagram",
    "endereco", "bairro", "cidade", "presencaAtual", "prioridade",
    "origem", "status", "resposta", "observacoes", "linkExemplo",
    "exemploAprovado", "valoresEnviados", "valoresAprovados",
    "proximoPasso", "dataUltimoEnvio", "dataUltimaResposta", "naoCobrarAntesDe"
  ];
  const escapeCsv = (val) => {
    const s = sanitizeVisible(val === undefined || val === null ? "" : String(val));
    if (s.includes(",") || s.includes('"') || s.includes("\n")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const header = fields.join(",");
  const rows = (clients || []).map((c) => fields.map((f) => escapeCsv(c[f])).join(","));
  return [header, ...rows].join("\n");
}

export function exportFullBackupJson({ clients, queue, settings, safetyState }) {
  return JSON.stringify(
    {
      meta: {
        app: "Clientes Sites POCO",
        exportedAt: new Date().toISOString(),
        totalClientes: (clients || []).length,
        totalFila: (queue || []).length
      },
      clientes: clients || [],
      fila: queue || [],
      ajustes: settings || {},
      protecao: safetyState || {}
    },
    null,
    2
  );
}
