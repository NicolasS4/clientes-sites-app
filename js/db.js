// Banco local offline via IndexedDB (sem dados pessoais embutidos) com registro de versao instalada

import {
  APP_VERSION,
  APP_VERSION_CODE,
  DEFAULT_SETTINGS,
  DEFAULT_SAFETY_STATE,
  localDateKey
} from "./constants.js";

const DB_NAME = "EonClientesPOCO_DB";
const DB_VERSION = 1;

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export class LocalDatabase {
  constructor() {
    this.db = null;
    this.memoryFallback = null;
  }

  async open() {
    if (this.db) return this.db;
    if (typeof indexedDB === "undefined") {
      if (!this.memoryFallback) {
        this.memoryFallback = {
          clients: new Map(),
          queue: new Map(),
          meta: new Map()
        };
      }
      return null;
    }
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains("clients")) {
          const store = db.createObjectStore("clients", { keyPath: "id" });
          store.createIndex("status", "status", { unique: false });
          store.createIndex("prioridade", "prioridade", { unique: false });
          store.createIndex("nicho", "nicho", { unique: false });
        }
        if (!db.objectStoreNames.contains("queue")) {
          const qStore = db.createObjectStore("queue", { keyPath: "id" });
          qStore.createIndex("status", "status", { unique: false });
          qStore.createIndex("scheduledAt", "scheduledAt", { unique: false });
          qStore.createIndex("clientId", "clientId", { unique: false });
        }
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        this.db = req.result;
        resolve(this.db);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getAllClients() {
    await this.open();
    if (!this.db) {
      return Array.from(this.memoryFallback.clients.values()).map(clone);
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("clients", "readonly");
      const req = tx.objectStore("clients").getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async saveClient(client) {
    const item = clone(client);
    await this.open();
    if (!this.db) {
      this.memoryFallback.clients.set(item.id, item);
      return item;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("clients", "readwrite");
      tx.objectStore("clients").put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error);
    });
  }

  async bulkPutClients(clients, { replace = false } = {}) {
    await this.open();
    const list = (clients || []).map(clone);
    if (!this.db) {
      if (replace) this.memoryFallback.clients.clear();
      for (const c of list) this.memoryFallback.clients.set(c.id, c);
      return list.length;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("clients", "readwrite");
      const store = tx.objectStore("clients");
      if (replace) store.clear();
      for (const c of list) store.put(c);
      tx.oncomplete = () => resolve(list.length);
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteClient(id) {
    await this.open();
    if (!this.db) {
      this.memoryFallback.clients.delete(id);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("clients", "readwrite");
      tx.objectStore("clients").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllQueue() {
    await this.open();
    if (!this.db) {
      return Array.from(this.memoryFallback.queue.values()).map(clone);
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("queue", "readonly");
      const req = tx.objectStore("queue").getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async saveQueueItem(item) {
    const copy = clone(item);
    await this.open();
    if (!this.db) {
      this.memoryFallback.queue.set(copy.id, copy);
      return copy;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("queue", "readwrite");
      tx.objectStore("queue").put(copy);
      tx.oncomplete = () => resolve(copy);
      tx.onerror = () => reject(tx.error);
    });
  }

  async bulkPutQueue(items, { replace = false } = {}) {
    await this.open();
    const list = (items || []).map(clone);
    if (!this.db) {
      if (replace) this.memoryFallback.queue.clear();
      for (const q of list) this.memoryFallback.queue.set(q.id, q);
      return list.length;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("queue", "readwrite");
      const store = tx.objectStore("queue");
      if (replace) store.clear();
      for (const q of list) store.put(q);
      tx.oncomplete = () => resolve(list.length);
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteQueueItem(id) {
    await this.open();
    if (!this.db) {
      this.memoryFallback.queue.delete(id);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("queue", "readwrite");
      tx.objectStore("queue").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getMeta(key, fallbackValue) {
    await this.open();
    if (!this.db) {
      const entry = this.memoryFallback.meta.get(key);
      return entry ? clone(entry.value) : clone(fallbackValue);
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("meta", "readonly");
      const req = tx.objectStore("meta").get(key);
      req.onsuccess = () => {
        resolve(req.result ? clone(req.result.value) : clone(fallbackValue));
      };
      req.onerror = () => reject(req.error);
    });
  }

  async setMeta(key, value) {
    const copy = clone(value);
    await this.open();
    if (!this.db) {
      this.memoryFallback.meta.set(key, { key, value: copy });
      return copy;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("meta", "readwrite");
      tx.objectStore("meta").put({ key, value: copy });
      tx.oncomplete = () => resolve(copy);
      tx.onerror = () => reject(tx.error);
    });
  }

  async getSettings() {
    const saved = await this.getMeta("settings", null);
    if (!saved) return clone(DEFAULT_SETTINGS);
    return {
      ...clone(DEFAULT_SETTINGS),
      ...saved,
      templates: {
        ...clone(DEFAULT_SETTINGS.templates),
        ...(saved.templates || {})
      }
    };
  }

  async saveSettings(settings) {
    return this.setMeta("settings", settings);
  }

  async getSafetyState() {
    const saved = await this.getMeta("safetyState", null);
    const today = localDateKey();
    const state = {
      ...clone(DEFAULT_SAFETY_STATE),
      ...(saved || {})
    };
    if (state.lastResetDate !== today) {
      state.lastResetDate = today;
      state.shiftMorningSemWhatsapp = 0;
      state.shiftAfternoonSemWhatsapp = 0;
    }
    return state;
  }

  async saveSafetyState(state) {
    return this.setMeta("safetyState", state);
  }

  async syncInstalledVersion() {
    const current = await this.getMeta("versionInfo", null);
    const nowIso = new Date().toISOString();
    if (!current || current.version !== APP_VERSION || current.versionCode !== APP_VERSION_CODE) {
      const history = Array.isArray(current?.history) ? current.history.slice(-9) : [];
      history.push({
        version: APP_VERSION,
        versionCode: APP_VERSION_CODE,
        installedAt: nowIso
      });
      const updated = {
        version: APP_VERSION,
        versionCode: APP_VERSION_CODE,
        installedAt: nowIso,
        previousVersion: current?.version || null,
        history
      };
      await this.setMeta("versionInfo", updated);
      return updated;
    }
    return current;
  }

  async getVersionInfo() {
    return this.getMeta("versionInfo", {
      version: APP_VERSION,
      versionCode: APP_VERSION_CODE,
      installedAt: null,
      previousVersion: null,
      history: []
    });
  }
}
