// Backend client: WebSocket event stream + REST calls.
// Same-origin relative URLs (vite dev proxies to the backend; in prod the
// backend serves this app itself).

import type { OfficeEvent } from "./types.ts";
import { store } from "./store.ts";

export type ConnState = "online" | "offline" | "reconnecting";

let socket: WebSocket | null = null;
let reconnectAttempt = 0;
let closedByUser = false;

export function onConnChange(cb: (state: ConnState) => void): void {
  connCallbacks.push(cb);
}
const connCallbacks: Array<(state: ConnState) => void> = [];

function setConn(state: ConnState): void {
  store.setConnection(state === "online");
  for (const cb of connCallbacks) cb(state);
}

export function connect(): void {
  closedByUser = false;
  openSocket();
}

function openSocket(): void {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${location.host}/ws`;
  setConn(reconnectAttempt === 0 ? "reconnecting" : "reconnecting");
  socket = new WebSocket(url);

  socket.onopen = () => {
    reconnectAttempt = 0;
    setConn("online");
    seedPending();
  };

  socket.onmessage = (msg) => {
    let ev: OfficeEvent;
    try {
      ev = JSON.parse(String(msg.data)) as OfficeEvent;
    } catch {
      return;
    }
    if (typeof ev.type === "string") store.apply(ev);
  };

  socket.onclose = () => {
    socket = null;
    if (closedByUser) return;
    setConn("reconnecting");
    const delay = Math.min(15000, 1000 * 2 ** reconnectAttempt);
    reconnectAttempt += 1;
    setTimeout(openSocket, delay);
  };

  socket.onerror = () => {
    // onclose follows; nothing to do here.
  };
}

/** After (re)connect, pull any approvals Strata is still holding. */
async function seedPending(): Promise<void> {
  try {
    const res = await fetch("/api/approvals");
    if (!res.ok) return;
    const body = (await res.json()) as unknown;
    // The backend returns a bare array of {id, agent, tool, summary, runId}.
    const list = Array.isArray(body)
      ? (body as Array<{ id: string; agent: string; tool: string; summary: string }>)
      : [];
    for (const a of list) {
      store.apply({
        type: "approval_request",
        id: a.id,
        agent: a.agent,
        tool: a.tool,
        summary: a.summary,
        at: Date.now(),
      });
    }
  } catch {
    // backend unreachable; ignore
  }
}

/** V2c: `lang` is the UI language ("tr"/"en"); the backend forwards it to
 *  the consultant workspace as a "[lang: xx]" first line so the architect
 *  replies in the requested language. */
export async function sendQuestion(text: string, lang: "tr" | "en"): Promise<void> {
  const res = await fetch("/api/questions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, lang }),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")) as string;
    throw new Error(`POST /api/questions failed: ${res.status} ${body.slice(0, 200)}`);
  }
  store.state.runActive = true;
  store.apply({ type: "status", agent: "architect", state: "waiting", at: Date.now() });
}

export async function decideApproval(id: string, decision: "approve" | "deny"): Promise<void> {
  const res = await fetch(`/api/approvals/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision }),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")) as string;
    throw new Error(`POST /api/approvals/${id} failed: ${res.status} ${body.slice(0, 200)}`);
  }
  // The approval_resolved event will arrive over the WebSocket; apply it
  // optimistically as well so the UI reacts instantly.
  store.apply({
    type: "approval_resolved",
    id,
    decision: decision === "approve" ? "approved" : "denied",
    forwarded: true,
    at: Date.now(),
  });
}