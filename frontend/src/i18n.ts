// V2c: UI language (TR / EN). The choice is remembered per browser
// (localStorage) and defaults to Turkish. t()/tf() render strings; the
// toggle in the panel header calls setLang(), which notifies every
// subscriber so the whole UI re-renders in the new language.
//
// Scope note: this covers the panel, inspector, connection bar and answer
// card chrome. Character names (Clara, Jade, …) and the ?dev=1 diagnostics
// text stay as they are; event data (confidence values, tool names) is
// never translated.

import { AGENT_META } from "./store.ts";

export type Lang = "tr" | "en";

const STORAGE_KEY = "ao.lang";

type Catalog = Record<string, string>;

const STRINGS: Record<Lang, Catalog> = {
  tr: {
    // panel chrome
    "panel.conversation": "Sohbet",
    "panel.replayDemo": "Demoyu tekrar oynat",
    "tab.chat": "💬 Sohbet",
    "tab.timeline": "🕒 Zaman çizelgesi",
    "conv.working": "🕰 Ekip çalışıyor…",
    "ask.placeholder": "Ekibe sorun… (Enter gönderir, Shift+Enter yeni satır)",
    "ask.send": "Gönder",
    "ask.working": "Çalışıyor…",
    "approvals.title": "✋ Onay gerekiyor",
    "conn.offline": "● çevrimdışı",
    "conn.online": "● çevrimiçi",
    "conn.reconnecting": "● yeniden bağlanıyor…",
    "runstate.active": "çalışma sürüyor…",
    // conversation thread
    "q.kubiAsked": "Kubi sordu",
    "q.replayAsked": "↻ tekrar — Kubi sordu",
    "card.working": "Ekip üzerinde çalışıyor…",
    "conv.empty":
      "Aşağıdan ekibe bir sorun — ya da geçmiş bir çalışmayı izlemek için “Demoyu tekrar oynat”a basın.",
    "timeline.empty": "Henüz bir şey olmadı — bir sorun veya demoyu tekrar oynatın.",
    // answer card
    "sec.short": "KISA CEVAP",
    "sec.details": "DETAY",
    "sec.impact": "MODÜLLER ARASI ETKİ",
    "sec.recommendation": "ÖNERİM",
    "sec.uncertainties": "BELİRSİZ OLANLAR",
    "sec.sources": "KAYNAKLAR",
    "sec.answer": "CEVAP",
    "foot.stats": "⏱ {time} · 📚 {pages} sayfa okundu",
    "spec.tooltip": "{agent} — güven: {conf}. Ayrıntı için tıklayın.",
    // timeline lines
    "tl.asked": "sordu: “{q}”",
    "tl.delegate.a": " görev verdi → ",
    "tl.delegate.b": ": ",
    "tl.browsed": " kütüphane raflarına göz attı",
    "tl.readNote": " {shelf} raflarındaki “{note}” notunu okudu",
    "tl.readFile": " bir dosya okudu: ",
    "tl.savedNote": " {shelf} raflarına yeni not kaydetti: “{note}”",
    "tl.wantsNote": " “{note}” notunu kaydetmek istiyor — onay bekleniyor",
    "tl.searched": " dokümantasyonda arama yaptı",
    "tl.readPage": " bir kaynak sayfası okudu",
    "tl.didWork": " bir iş yaptı: ",
    "tl.answered.a": " cevap verdi → ",
    "tl.answered.b": ": ",
    "tl.finished": " işini bitirdi",
    "tl.needsApproval": " onay bekliyor: ",
    "tl.approved": "✅ onaylandı",
    "tl.denied": "⛔ reddedildi",
    "tl.delivered": "✅ Ekip cevabı teslim etti",
    // inspector
    "insp.close": "Kapat (Esc)",
    "insp.state": "durum: ",
    "insp.elapsedFrozen": "süre dondu (bitti)",
    "insp.elapsedTicking": "süre işliyor",
    "insp.pendingApproval": "✋ onay bekleyen: ",
    "insp.pendingApprovalShort": "✋ onay bekleyen",
    "btn.approve": "Onayla",
    "btn.deny": "Reddet",
    "insp.assignment": "Güncel görev",
    "insp.noAssignment": "(yok — henüz soru yok veya cevaplandı)",
    "insp.upnext": "Sıradakiler (kuyruktaki işler)",
    "insp.queueEmpty": "(kuyruk boş)",
    "insp.counters": "⏱ {time}   🔎 {searches} arama   📚 {pages} sayfa okundu   güven: {conf}",
    "insp.noAnswer": "(henüz cevap yok)",
    "insp.confidence": "güven: ",
    "insp.sources": "Kaynaklar (okunan sayfalar):",
    "insp.lastAnswer": "Son cevap",
    "insp.history": "Geçmiş (bu çalışma)",
    "insp.noEvents": "(bu ajan için henüz olay yok)",
    "insp.assigned": "görevlendirildi: ",
    "insp.delegated": "devredildi → ",
    "insp.kbBrowse": "kb tarama (glob): ",
    "insp.kbRead": "kb okuma: ",
    "insp.readFile": "okuma: ",
    "insp.kbWrite": "kb yazma: ",
    "insp.search": "arama: ",
    "insp.pageFetched": "sayfa alındı: ",
    "insp.answered": "cevap verdi (",
    "insp.done": "bitti",
    "insp.approvalRequested": "onay istendi: ",
    "shelf.library": "kütüphane",
    // agent labels
    "agent.architect": "Çözüm Mimarı",
    "agent.finance": "Finans",
    "agent.procurement": "Satın Alma",
    "agent.sales": "Satış",
    "agent.inventory-warehouse": "Envan & Depo",
    "agent.production": "Üretim",
    "agent.visitor": "Kubi (siz)",
  },
  en: {
    "panel.conversation": "Conversation",
    "panel.replayDemo": "Replay demo",
    "tab.chat": "💬 Chat",
    "tab.timeline": "🕒 Timeline",
    "conv.working": "🕰 The team is working…",
    "ask.placeholder": "Ask the team… (Enter sends, Shift+Enter adds a line)",
    "ask.send": "Send",
    "ask.working": "Working…",
    "approvals.title": "✋ Approvals needed",
    "conn.offline": "● offline",
    "conn.online": "● online",
    "conn.reconnecting": "● reconnecting…",
    "runstate.active": "run in progress…",
    "q.kubiAsked": "Kubi asked",
    "q.replayAsked": "↻ replay — Kubi asked",
    "card.working": "The team is working on it…",
    "conv.empty":
      "Ask the team a question below — or press “Replay demo” to watch a past run play out.",
    "timeline.empty": "Nothing has happened yet — ask a question or replay the demo.",
    "sec.short": "SHORT ANSWER",
    "sec.details": "DETAILS",
    "sec.impact": "CROSS-MODULE IMPACT",
    "sec.recommendation": "RECOMMENDATION",
    "sec.uncertainties": "UNCERTAINTIES",
    "sec.sources": "SOURCES",
    "sec.answer": "ANSWER",
    "foot.stats": "⏱ {time} · 📚 {pages} page{s} read",
    "spec.tooltip": "{agent} — confidence: {conf}. Click to open the inspector.",
    "tl.asked": "asked: “{q}”",
    "tl.delegate.a": " asked ",
    "tl.delegate.b": " to: ",
    "tl.browsed": " browsed the library shelves",
    "tl.readNote": " read the note “{note}” on the {shelf} shelf",
    "tl.readFile": " read a file: ",
    "tl.savedNote": " saved a new note “{note}” to the {shelf} shelf",
    "tl.wantsNote": " wants to save a note “{note}” — awaiting approval",
    "tl.searched": " searched the documentation",
    "tl.readPage": " read a source page",
    "tl.didWork": " did some work: ",
    "tl.answered.a": " answered ",
    "tl.answered.b": " — ",
    "tl.finished": " finished",
    "tl.needsApproval": " needs approval to ",
    "tl.approved": "✅ approval granted",
    "tl.denied": "⛔ approval denied",
    "tl.delivered": "✅ The team delivered the answer",
    "insp.close": "Close (Esc)",
    "insp.state": "state: ",
    "insp.elapsedFrozen": "elapsed frozen (done)",
    "insp.elapsedTicking": "elapsed ticking",
    "insp.pendingApproval": "✋ pending approval: ",
    "insp.pendingApprovalShort": "✋ pending approval",
    "btn.approve": "Approve",
    "btn.deny": "Deny",
    "insp.assignment": "Current assignment",
    "insp.noAssignment": "(none — nothing asked yet, or already answered)",
    "insp.upnext": "Up next (queued jobs)",
    "insp.queueEmpty": "(queue empty)",
    "insp.counters":
      "⏱ {time}   🔎 {searches} searches   📚 {pages} pages read   confidence: {conf}",
    "insp.noAnswer": "(no answer yet)",
    "insp.confidence": "confidence: ",
    "insp.sources": "Sources (pages read):",
    "insp.lastAnswer": "Last answer",
    "insp.history": "History (this run)",
    "insp.noEvents": "(no events for this agent yet)",
    "insp.assigned": "assigned: ",
    "insp.delegated": "delegated to ",
    "insp.kbBrowse": "kb browse (glob): ",
    "insp.kbRead": "kb read: ",
    "insp.readFile": "read: ",
    "insp.kbWrite": "kb write: ",
    "insp.search": "search: ",
    "insp.pageFetched": "page fetched: ",
    "insp.answered": "answered (",
    "insp.done": "done",
    "insp.approvalRequested": "approval requested: ",
    "shelf.library": "the library",
    "agent.architect": "Solution Architect",
    "agent.finance": "Finance",
    "agent.procurement": "Procurement",
    "agent.sales": "Sales",
    "agent.inventory-warehouse": "Inventory & Warehouse",
    "agent.production": "Production",
    "agent.visitor": "Kubi (you)",
  },
};

function stored(): Lang | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "tr" || v === "en" ? v : null;
  } catch {
    return null; // storage unavailable (private mode etc.) — fall through
  }
}

let current: Lang = stored() ?? "tr";

export function getLang(): Lang {
  return current;
}

export function t(key: string): string {
  return STRINGS[current][key] ?? STRINGS.en[key] ?? key;
}

/** t() with {placeholder} substitution. */
export function tf(key: string, params: Record<string, string | number>): string {
  let s = t(key);
  for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Localised display name of an agent ("Çözüm Mimarı" / "Solution Architect").
 *  Falls back to the store's AGENT_META label, then to the raw id. */
export function agentLabel(agentId: string): string {
  const key = `agent.${agentId}`;
  return STRINGS[current][key] ?? STRINGS.en[key] ?? AGENT_META[agentId]?.label ?? agentId;
}

type Listener = () => void;
const listeners: Listener[] = [];

/** Subscribe to language changes (re-render callbacks). */
export function onLangChange(cb: Listener): () => void {
  listeners.push(cb);
  return () => {
    const i = listeners.indexOf(cb);
    if (i >= 0) listeners.splice(i, 1);
  };
}

export function setLang(lang: Lang): void {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // non-fatal: the choice just won't survive a reload
  }
  for (const cb of [...listeners]) cb();
}