// Motor de cadencia prudente, gerador de horarios e travas automaticas de protecao

import {
  DEFAULT_SETTINGS,
  DEFAULT_SAFETY_STATE,
  MESSAGE_TYPE_MAP,
  localDateKey,
  sanitizeVisible
} from "./constants.js";

export function parseTimeToMinutes(hhmm) {
  const [h, m] = String(hhmm || "09:00").split(":").map(Number);
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
}

export function getActiveDailyLimit(settings) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  if (s.cadenceMode === "normal") {
    return Math.max(1, Number(s.dailyLimitNormal) || 12);
  }
  return Math.max(1, Number(s.dailyLimitRetomada) || 6);
}

export function getShiftFromDate(dateObj = new Date(), settings = DEFAULT_SETTINGS) {
  const mins = dateObj.getHours() * 60 + dateObj.getMinutes();
  const afternoonStart = parseTimeToMinutes(settings.afternoonStart || "14:30");
  return mins < afternoonStart ? "manha" : "tarde";
}

export function validateCadenceConfig(settings) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const warnings = [];
  const mStart = parseTimeToMinutes(s.morningStart);
  const mEnd = parseTimeToMinutes(s.morningEnd);
  const aStart = parseTimeToMinutes(s.afternoonStart);
  const aEnd = parseTimeToMinutes(s.afternoonEnd);

  if (mEnd <= mStart) {
    warnings.push("Fim do bloco da manha deve ser depois do inicio");
  }
  if (aEnd <= aStart) {
    warnings.push("Fim do bloco da tarde deve ser depois do inicio");
  }
  const breakMins = aStart - mEnd;
  if (breakMins < Number(s.minBreakBetweenBlocksMinutes || 60)) {
    warnings.push(`Pausa entre manha e tarde esta em ${breakMins} min (recomendado minimo ${s.minBreakBetweenBlocksMinutes} min)`);
  }
  if (Number(s.minIntervalMinutes) < 10) {
    warnings.push("Intervalo minimo abaixo de 10 min aumenta risco de restricao");
  }
  if (!Array.isArray(s.activeWeekdays) || s.activeWeekdays.length === 0) {
    warnings.push("Selecione ao menos um dia da semana ativo");
  }
  return { valid: warnings.length === 0, warnings, breakMinutes: breakMins };
}

export function countColdSentOnDate(queue, clients, targetDateKey) {
  const queueIds = new Set();
  let count = 0;

  for (const item of queue || []) {
    const typeInfo = MESSAGE_TYPE_MAP[item.messageType] || { isColdNew: item.messageType === "primeira_mensagem" };
    if (!typeInfo.isColdNew) continue;
    if (item.status === "enviado" || item.status === "respondeu") {
      const dt = item.sentAt || item.scheduledAt;
      if (dt && localDateKey(new Date(dt)) === targetDateKey) {
        count++;
        if (item.clientId) queueIds.add(item.clientId);
      }
    }
  }

  for (const c of clients || []) {
    if (queueIds.has(c.id)) continue;
    if (c.status === "sem_whatsapp" || c.status === "excluido" || c.status === "possivel" || c.status === "na_fila") {
      continue;
    }
    if (c.dataUltimoEnvio && localDateKey(new Date(c.dataUltimoEnvio)) === targetDateKey) {
      // Only count as cold new if first contact happened on targetDateKey
      const createdKey = c.dataCriacao ? localDateKey(new Date(c.dataCriacao)) : "";
      if (!createdKey || createdKey === targetDateKey) {
        count++;
      }
    }
  }

  return count;
}

export function evaluateSafetyLocks({
  settings,
  safetyState,
  queue,
  clients,
  now = new Date()
}) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const st = { ...DEFAULT_SAFETY_STATE, ...(safetyState || {}) };
  const todayKey = localDateKey(now);
  const dailyLimit = getActiveDailyLimit(s);
  const sentColdToday = countColdSentOnDate(queue, clients, todayKey);
  const currentShift = getShiftFromDate(now, s);
  const shiftSemWhatsapp =
    currentShift === "manha"
      ? Number(st.shiftMorningSemWhatsapp || 0)
      : Number(st.shiftAfternoonSemWhatsapp || 0);

  const reasons = [];

  if (st.manualPaused) {
    reasons.push(st.manualPauseReason ? `Pausa manual ativa: ${st.manualPauseReason}` : "Fila pausada manualmente pelo Nicolas");
  }
  if (st.unconfirmedSendLocked) {
    reasons.push("Envio nao confirmado detectado (conferir WhatsApp no POCO antes de continuar)");
  }
  if (st.disconnectedLocked) {
    reasons.push("WhatsApp desconectado no aparelho (reconectar antes de liberar)");
  }
  if (st.verificationLocked) {
    reasons.push("Nova verificacao solicitada pelo WhatsApp (aguardar estabilizacao)");
  }
  if (st.negativeReplyLocked) {
    reasons.push(
      st.negativeReplyClientName
        ? `Resposta negativa registrada em ${st.negativeReplyClientName} (pausa preventiva do bloco)`
        : "Resposta negativa registrada (pausa preventiva do bloco)"
    );
  }
  if (sentColdToday >= dailyLimit) {
    reasons.push(`Limite diario de ${dailyLimit} conversas novas frias atingido hoje (${sentColdToday}/${dailyLimit})`);
  }
  if (shiftSemWhatsapp >= Number(s.maxSemWhatsappPerShift || 2)) {
    reasons.push(`${shiftSemWhatsapp} numeros sem WhatsApp neste turno (limite ${s.maxSemWhatsappPerShift} por turno)`);
  }
  if (Number(st.consecutiveColdWithoutHumanReply || 0) >= Number(s.maxColdWithoutHumanReply || 8)) {
    reasons.push(
      `${st.consecutiveColdWithoutHumanReply} mensagens iniciais sem resposta humana (teto ${s.maxColdWithoutHumanReply})`
    );
  }

  // Note: When only daily cold limit is reached (without disconnection/manual pause/negative reply),
  // existing active conversations (follow-ups/approved replies) can still be opened carefully if needed,
  // whereas hard locks block everything.
  const hardLocks =
    st.manualPaused ||
    st.unconfirmedSendLocked ||
    st.disconnectedLocked ||
    st.verificationLocked ||
    st.negativeReplyLocked ||
    shiftSemWhatsapp >= Number(s.maxSemWhatsappPerShift || 2) ||
    Number(st.consecutiveColdWithoutHumanReply || 0) >= Number(s.maxColdWithoutHumanReply || 8);

  return {
    locked: reasons.length > 0,
    hardLocked: hardLocks,
    coldLocked: reasons.length > 0,
    reasons: reasons.map(sanitizeVisible),
    dailyLimit,
    sentColdToday,
    remainingColdToday: Math.max(0, dailyLimit - sentColdToday),
    currentShift,
    shiftSemWhatsapp,
    consecutiveColdWithoutHumanReply: Number(st.consecutiveColdWithoutHumanReply || 0)
  };
}

export function generateScheduleSlots({
  count,
  settings,
  existingQueue = [],
  startFrom = new Date(),
  isColdNew = true
}) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const totalNeeded = Math.max(0, Number(count) || 0);
  if (totalNeeded === 0) return [];

  const dailyLimit = isColdNew ? getActiveDailyLimit(s) : 25;
  const intervalMins = Math.max(1, Number(s.minIntervalMinutes) || 12);
  const mStart = parseTimeToMinutes(s.morningStart || "09:00");
  const mEnd = parseTimeToMinutes(s.morningEnd || "11:45");
  const aStart = parseTimeToMinutes(s.afternoonStart || "14:30");
  const aEnd = parseTimeToMinutes(s.afternoonEnd || "17:30");
  const activeDays = new Set(
    Array.isArray(s.activeWeekdays) && s.activeWeekdays.length > 0
      ? s.activeWeekdays
      : [1, 2, 3, 4, 5, 6]
  );

  // Track already scheduled items per day to honor dailyLimit and avoid overlapping timestamps
  const scheduledPerDay = new Map();
  const occupiedTimestamps = [];

  for (const item of existingQueue) {
    if (!item.scheduledAt || item.status === "cancelado") continue;
    const dt = new Date(item.scheduledAt);
    if (Number.isNaN(dt.getTime())) continue;
    const dk = localDateKey(dt);
    scheduledPerDay.set(dk, (scheduledPerDay.get(dk) || 0) + 1);
    occupiedTimestamps.push(dt.getTime());
  }

  const slots = [];
  const cursorDay = new Date(startFrom.getFullYear(), startFrom.getMonth(), startFrom.getDate(), 0, 0, 0, 0);
  const minTimestamp = startFrom.getTime();

  let safetyDayGuard = 0;
  while (slots.length < totalNeeded && safetyDayGuard < 90) {
    safetyDayGuard++;
    const dow = cursorDay.getDay();
    const dk = localDateKey(cursorDay);

    if (activeDays.has(dow)) {
      let usedToday = scheduledPerDay.get(dk) || 0;
      const blocks = [
        { name: "manha", start: mStart, end: mEnd },
        { name: "tarde", start: aStart, end: aEnd }
      ];

      for (const blk of blocks) {
        if (slots.length >= totalNeeded || usedToday >= dailyLimit) break;
        let tMin = blk.start;
        while (tMin <= blk.end && slots.length < totalNeeded && usedToday < dailyLimit) {
          const candidate = new Date(
            cursorDay.getFullYear(),
            cursorDay.getMonth(),
            cursorDay.getDate(),
            Math.floor(tMin / 60),
            tMin % 60,
            0,
            0
          );
          const ts = candidate.getTime();
          const conflict = occupiedTimestamps.some(
            (occ) => Math.abs(occ - ts) < intervalMins * 60 * 1000
          );

          if (ts >= minTimestamp && !conflict) {
            slots.push({
              scheduledAt: candidate.toISOString(),
              dateKey: dk,
              block: blk.name
            });
            occupiedTimestamps.push(ts);
            usedToday++;
            scheduledPerDay.set(dk, usedToday);
            tMin += intervalMins;
          } else {
            tMin += Math.max(1, Math.min(intervalMins, 5));
          }
        }
      }
    }

    cursorDay.setDate(cursorDay.getDate() + 1);
  }

  return slots;
}
