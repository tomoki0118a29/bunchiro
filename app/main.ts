// app/main.ts
// タイトル画面 ⇄ ロビー画面の切替、入室/新規作成、募集締切、設定モーダル、サマリ更新。
// 状態同期は app/network.ts の RoomClient に委譲します。

import { RoomClient, Snapshot, Options } from "./network";

// --------------------- 定数（network.ts と同一のキーを使用） ---------------------
const STATE_PREFIX = "bunchiro.state.v2."; // + ROOMCODE（存在確認用）

// --------------------- ユーティリティ ---------------------
const qs = <T extends Element>(sel: string) => {
  const el = document.querySelector(sel) as T | null;
  if (!el) throw new Error(`element not found: ${sel}`);
  return el;
};
const setText = (el: Element, text: string) => { el.textContent = text; };

function normalizeRoom(v: string): string {
  return (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}
function validRoom(v: string): boolean {
  return /^[A-Z0-9]{4,8}$/.test(v);
}
function readLocalState(room: string): any | null {
  const raw = localStorage.getItem(STATE_PREFIX + room);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
function sumDeck(o: Options): number {
  const d = o.deck;
  return (d.rerollPlus | 0) + (d.sugoro | 0) + (d.hifumi | 0) + (d.dummy | 0);
}
function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

// --------------------- DOM 参照 ---------------------
const $ = {
  // 通知
  notice: qs<HTMLElement>("#notice"),

  // タイトル
  scrTitle: qs<HTMLElement>("#screen-title"),
  inputName: qs<HTMLInputElement>("#name"),
  inputRoom: qs<HTMLInputElement>("#room"),
  btnNew: qs<HTMLButtonElement>("#btn-new"),
  btnJoin: qs<HTMLButtonElement>("#btn-join"),
  msgTitle: qs<HTMLElement>("#msg-title"),

  // ロビー
  scrLobby: qs<HTMLElement>("#screen-lobby"),
  lblRoom: qs<HTMLElement>("#lbl-room"),
  lblMe: qs<HTMLElement>("#lbl-me"),
  listMembers: qs<HTMLUListElement>("#member-list"),
  btnStart: qs<HTMLButtonElement>("#btn-start"),
  btnSetting: qs<HTMLButtonElement>("#btn-setting"),
  btnLeave: qs<HTMLButtonElement>("#btn-leave"),
  msgLobby: qs<HTMLElement>("#msg-lobby"),

  // 募集締切
  chkLocked: qs<HTMLInputElement>("#ui-locked"),
  lockedStatus: qs<HTMLElement>("#locked-status"),

  // サマリ
  sum: {
    chipsInit: qs<HTMLElement>("#sum-chipsInit"),
    betMax: qs<HTMLElement>("#sum-betMax"),
    setCount: qs<HTMLElement>("#sum-setCount"),
    cardsOn: qs<HTMLElement>("#sum-cardsOn"),
    dealPerPlayer: qs<HTMLElement>("#sum-dealPerPlayer"),
    deck_rerollPlus: qs<HTMLElement>("#sum-deck-rerollPlus"),
    deck_sugoro: qs<HTMLElement>("#sum-deck-sugoro"),
    deck_hifumi: qs<HTMLElement>("#sum-deck-hifumi"),
    deck_dummy: qs<HTMLElement>("#sum-deck-dummy"),
  },

  // 設定モーダル
  overlay: qs<HTMLDivElement>("#modal-overlay"),
  errSettings: qs<HTMLElement>("#err-settings"),
  btnSettingsSave: qs<HTMLButtonElement>("#btn-settings-save"),
  btnSettingsCancel: qs<HTMLButtonElement>("#btn-settings-cancel"),
  opt: {
    chipsInit: qs<HTMLInputElement>("#opt-chipsInit"),
    betMax: qs<HTMLInputElement>("#opt-betMax"),
    setCount: qs<HTMLInputElement>("#opt-setCount"),
    cardsOn: qs<HTMLInputElement>("#opt-cardsOn"),
    dealPerPlayer: qs<HTMLInputElement>("#opt-dealPerPlayer"),
    deck_rerollPlus: qs<HTMLInputElement>("#opt-deck-rerollPlus"),
    deck_sugoro: qs<HTMLInputElement>("#opt-deck-sugoro"),
    deck_hifumi: qs<HTMLInputElement>("#opt-deck-hifumi"),
    deck_dummy: qs<HTMLInputElement>("#opt-deck-dummy"),
  },
};

// --------------------- 画面切替 ---------------------
function showScreen(id: "title" | "lobby") {
  $.scrTitle.classList.toggle("active", id === "title");
  $.scrLobby.classList.toggle("active", id === "lobby");
  if (id === "title") { $.msgTitle.textContent = ""; }
  if (id === "lobby") { $.msgLobby.textContent = ""; }
}

// --------------------- 通知（進行系／10s自動消去） ---------------------
let noticeTimer: number | null = null;
function pushNotice(msg: string) {
  $.notice.textContent = msg;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    if ($.notice.textContent === msg) $.notice.textContent = "";
    noticeTimer = null;
  }, 10_000);
}

// --------------------- 状態 ---------------------
let client: RoomClient | null = null;
let lastSnap: Snapshot | null = null;
let myName = "";
let myRoom = "";

// --------------------- レンダリング ---------------------
function renderMembers(snap: Snapshot) {
  $.listMembers.innerHTML = "";
  snap.members.forEach((m, i) => {
    const li = document.createElement("li");
    const seat = m.seat ? `${m.seat}. ` : `${i + 1}. `;
    const star = m.id === snap.hostId ? "★ " : "";
    const me = client && m.id === client.id ? "（あなた）" : "";
    li.textContent = `${star}${seat}${m.name}${me}`;
    $.listMembers.appendChild(li);
  });
}

function renderSummary(opt: Options) {
  setText($.sum.chipsInit, String(opt.chipsInit));
  setText($.sum.betMax, String(opt.betMax));
  setText($.sum.setCount, String(opt.setCount));
  setText($.sum.cardsOn, opt.cardsOn ? "ON" : "OFF");
  setText($.sum.dealPerPlayer, String(opt.dealPerPlayer));
  setText($.sum.deck_rerollPlus, String(opt.deck.rerollPlus));
  setText($.sum.deck_sugoro, String(opt.deck.sugoro));
  setText($.sum.deck_hifumi, String(opt.deck.hifumi));
  setText($.sum.deck_dummy, String(opt.deck.dummy));
}

function refreshControls(snap: Snapshot) {
  const amHost = client && snap.hostId === client.id;
  const enough = snap.members.length >= 2;
  $.btnStart.disabled = !(amHost && enough && !snap.locked);
  $.btnSetting.disabled = !amHost;
  $.chkLocked.checked = !!snap.locked;
  $.chkLocked.disabled = !amHost;
  setText($.lockedStatus, snap.locked ? "締切中" : "受付中");
}

// --------------------- 入室/新規作成 ---------------------
function titleError(msg: string) { $.msgTitle.textContent = msg; }

async function doJoin(asHost: boolean) {
  const name = (myName = ($.inputName.value ?? "").trim().slice(0, 20) || "noname");
  const room = (myRoom = normalizeRoom($.inputRoom.value));

  if (!validRoom(room)) { titleError("ルームコードは英数字4〜8文字で入力してください。"); return; }
  if (!name) { titleError("ニックネームを入力してください。"); return; }

  // 事前チェック：存在/重複（localStorage の state 有無で判定）
  const st = readLocalState(room);
  if (asHost) {
    if (st) { titleError("そのルームコードは既に存在します。"); return; }
  } else {
    if (!st) { titleError("そのルームは存在しません。"); return; }
    if (st.locked) { titleError("締切中のため入室できません。"); return; }
  }

  // 連打ガード：同タブで既に参加中なら無効
  if (client) { titleError("すでに入室しています。退室してから操作してください。"); return; }

  client = new RoomClient(room);
  await client.join(name, asHost);

  // 画面遷移ラベル
  setText($.lblRoom, room);
  setText($.lblMe, name);
  showScreen("lobby");

  // スナップショット購読
  client.onSnapshot((snap) => {
    lastSnap = snap;
    renderMembers(snap);
    renderSummary(snap.options);
    refreshControls(snap);
  });

  pushNotice(asHost ? "ホストとして入室しました。" : "ゲストとして入室しました。");
  $.msgTitle.textContent = "";
}

function doLeave() {
  client?.leave();
  client = null;
  lastSnap = null;
  showScreen("title");
}

// --------------------- 募集締切（ホストのみ） ---------------------
$.chkLocked.addEventListener("change", () => {
  if (!client || !lastSnap) return;
  const amHost = lastSnap.hostId === client.id;
  if (!amHost) { $.msgLobby.textContent = "ホストのみ操作できます。"; $.chkLocked.checked = !!lastSnap.locked; return; }
  const next = $.chkLocked.checked;
  client.update((s) => ({ ...s, locked: next }));
  pushNotice(next ? "募集を締切りました。" : "募集を再開しました。");
});

// --------------------- 設定モーダル ---------------------
function openModalWith(snap: Snapshot) {
  $.errSettings.textContent = "";
  const o = snap.options;
  $.opt.chipsInit.value = String(o.chipsInit);
  $.opt.betMax.value = String(o.betMax);
  $.opt.setCount.value = String(o.setCount);
  $.opt.cardsOn.checked = !!o.cardsOn;
  $.opt.dealPerPlayer.value = String(o.dealPerPlayer);
  $.opt.deck_rerollPlus.value = String(o.deck.rerollPlus);
  $.opt.deck_sugoro.value = String(o.deck.sugoro);
  $.opt.deck_hifumi.value = String(o.deck.hifumi);
  $.opt.deck_dummy.value = String(o.deck.dummy);
  $.overlay.hidden = false;
}
function closeModal() {
  $.overlay.hidden = true;
  $.errSettings.textContent = "";
}

function collectOptionsFromUI(): Options {
  return {
    chipsInit: clamp(Number($.opt.chipsInit.value), 10, 100),
    betMax: clamp(Number($.opt.betMax.value), 1, 20),
    setCount: clamp(Number($.opt.setCount.value), 1, 20),
    cardsOn: !!$.opt.cardsOn.checked,
    dealPerPlayer: clamp(Number($.opt.dealPerPlayer.value), 1, 10),
    deck: {
      rerollPlus: clamp(Number($.opt.deck_rerollPlus.value), 0, 999),
      sugoro: clamp(Number($.opt.deck_sugoro.value), 0, 999),
      hifumi: clamp(Number($.opt.deck_hifumi.value), 0, 999),
      dummy: clamp(Number($.opt.deck_dummy.value), 0, 999),
    },
  };
}

function validateDeckEnough(opt: Options, memberCount: number): string | null {
  if (!opt.cardsOn) return null;
  const need = opt.dealPerPlayer * memberCount;
  const have = sumDeck(opt);
  if (have < need) return `デッキ枚数が不足しています（Σdeck ${have} < 配布必要 ${need}）。`;
  return null;
}

// --------------------- イベント結線 ---------------------
$.inputRoom.addEventListener("input", () => {
  const cur = $.inputRoom.selectionStart ?? undefined;
  $.inputRoom.value = normalizeRoom($.inputRoom.value);
  if (cur !== undefined) $.inputRoom.setSelectionRange(cur, cur);
});

$.btnNew.addEventListener("click", () => doJoin(true));
$.btnJoin.addEventListener("click", () => doJoin(false));
$.btnLeave.addEventListener("click", () => doLeave());

$.btnStart.addEventListener("click", () => {
  if (!client || !lastSnap) return;
  if ($.btnStart.disabled) return;
  // 今フェーズではダミー遷移のみ
  client.update((s) => ({ ...s, phase: "game" }));
  pushNotice("ゲーム開始！（ダミー）");
});

$.btnSetting.addEventListener("click", () => {
  if (!client || !lastSnap) return;
  const amHost = lastSnap.hostId === client.id;
  if (!amHost) { $.msgLobby.textContent = "ホストのみ操作できます。"; return; }
  openModalWith(lastSnap);
});

$.btnSettingsCancel.addEventListener("click", () => { closeModal(); });

$.btnSettingsSave.addEventListener("click", () => {
  if (!client || !lastSnap) return;
  const amHost = lastSnap.hostId === client.id;
  if (!amHost) { $.msgLobby.textContent = "ホストのみ操作できます。"; return; }

  const next = collectOptionsFromUI();
  const err = validateDeckEnough(next, lastSnap.members.length);
  if (err) { $.errSettings.textContent = err; return; }

  client.update((s) => ({ ...s, options: next }));
  closeModal();
  pushNotice("設定を保存しました。");
});

// モーダル外クリック/ESCで閉じる
$.overlay.addEventListener("click", (ev) => { if (ev.target === $.overlay) closeModal(); });
window.addEventListener("keydown", (ev) => { if (!$.overlay.hidden && ev.key === "Escape") { ev.preventDefault(); closeModal(); } });

// ページ離脱で退室
window.addEventListener("beforeunload", () => client?.leave());

// 初期画面
showScreen("title");
console.info("[bunchiro] ready", new Date().toISOString());
