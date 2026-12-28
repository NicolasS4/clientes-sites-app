// Alertas locais no horario da fila, resumo da manha, som suave, vibracao e exportacao ICS

import { formatDateTimeBR, localDateKey, sanitizeVisible } from "./constants.js";

export class LocalAlertManager {
  constructor({ onDueItem, onMorningSummary }) {
    this.onDueItem = onDueItem;
    this.onMorningSummary = onMorningSummary;
    this.notifiedQueueIds = new Set();
    this.lastMorningSummaryDate = "";
    this.timerId = null;
  }

  async requestPermission() {
    if (typeof Notification === "undefined") {
      return { supported: false, permission: "unsupported" };
    }
    if (Notification.permission === "granted") {
      return { supported: true, permission: "granted" };
    }
    const perm = await Notification.requestPermission();
    return { supported: true, permission: perm };
  }

  getPermissionStatus() {
    if (typeof Notification === "undefined") return "unsupported";
    return Notification.permission;
  }

  playChime() {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([180, 90, 220]);
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch (_err) {
      // Ignora bloqueio de audio antes de interacao do usuario
    }
  }

  async showSystemNotification(title, body, tag = "clientes-poco") {
    const cleanTitle = sanitizeVisible(title);
    const cleanBody = sanitizeVisible(body);
    this.playChime();

    if (typeof Notification === "undefined" || Notification.permission !== "granted") {
      return false;
    }

    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && typeof reg.showNotification === "function") {
          await reg.showNotification(cleanTitle, {
            body: cleanBody,
            icon: "./icons/icon-192.png",
            badge: "./icons/icon-192.png",
            tag,
            renotify: true
          });
          return true;
        }
      }
      new Notification(cleanTitle, {
        body: cleanBody,
        icon: "./icons/icon-192.png",
        tag
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  startLoop(getStateFn) {
    if (this.timerId) clearInterval(this.timerId);
    const tick = async () => {
      const state = await getStateFn();
      if (!state || !state.settings || !state.settings.notificationsEnabled) return;
      const now = new Date();
      const nowTs = now.getTime();
      const todayKey = localDateKey(now);

      // 1. Check morning summary time
      const summaryHHMM = state.settings.morningSummaryTime || "08:30";
      const [sh, sm] = summaryHHMM.split(":").map(Number);
      const summaryTarget = new Date(now.getFullYear(), now.getMonth(), now.getDate(), sh || 8, sm || 30, 0, 0).getTime();
      if (
        this.lastMorningSummaryDate !== todayKey &&
        nowTs >= summaryTarget &&
        nowTs <= summaryTarget + 30 * 60 * 1000
      ) {
        this.lastMorningSummaryDate = todayKey;
        const todayItems = (state.queue || []).filter(
          (q) => q.scheduledAt && localDateKey(new Date(q.scheduledAt)) === todayKey && ["pendente", "pronto"].includes(q.status)
        );
        if (todayItems.length > 0) {
          const msg = `Hoje voce tem ${todayItems.length} mensagens na fila. Primeiro horario as ${formatDateTimeBR(todayItems[0].scheduledAt).split(" ")[1]}`;
          await this.showSystemNotification("Resumo da manha - Clientes POCO", msg, `morning-${todayKey}`);
          if (this.onMorningSummary) this.onMorningSummary(msg);
        }
      }

      // 2. Check due queue messages
      for (const item of state.queue || []) {
        if (!["pendente", "pronto"].includes(item.status)) continue;
        if (!item.scheduledAt) continue;
        const schedTs = new Date(item.scheduledAt).getTime();
        if (Number.isNaN(schedTs)) continue;
        if (nowTs >= schedTs && !this.notifiedQueueIds.has(item.id)) {
          this.notifiedQueueIds.add(item.id);
          await this.showSystemNotification(
            `Hora do envio: ${item.clientName}`,
            `Mensagem ${item.messageTypeLabel || ""} pronta para conferir e abrir no WhatsApp`,
            `queue-${item.id}`
          );
          if (this.onDueItem) await this.onDueItem(item);
        }
      }
    };

    tick();
    this.timerId = setInterval(tick, 15000);
  }
}

export function buildQueueIcsCalendar(queueItems) {
  const active = (queueItems || []).filter((q) => ["pendente", "pronto"].includes(q.status) && q.scheduledAt);
  const toIcsDate = (iso) => {
    const d = new Date(iso);
    return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  };
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Clientes Sites POCO//Agenda WhatsApp//PT-BR"
  ];
  for (const item of active) {
    const start = toIcsDate(item.scheduledAt);
    const end = toIcsDate(new Date(new Date(item.scheduledAt).getTime() + 5 * 60000).toISOString());
    const summary = sanitizeVisible(`WhatsApp: ${item.clientName}`);
    const desc = sanitizeVisible(item.text || "").replace(/\r?\n/g, " ");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${item.id}@clientes-poco.local`,
      `DTSTAMP:${toIcsDate(new Date().toISOString())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${desc}`,
      "BEGIN:VALARM",
      "TRIGGER:-PT0M",
      "ACTION:DISPLAY",
      `DESCRIPTION:${summary}`,
      "END:VALARM",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
