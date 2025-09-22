var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};

// app/network.ts
function normalizeRoom(v) {
  return (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}
function loadState(room) {
  const key = ROOM_STATE_PREFIX + room;
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (!s || !Array.isArray(s.members)) return null;
    return s;
  } catch {
    return null;
  }
}
function saveState(state) {
  const key = ROOM_STATE_PREFIX + state.room;
  localStorage.setItem(key, JSON.stringify(state));
}
function deleteState(room) {
  const key = ROOM_STATE_PREFIX + room;
  localStorage.removeItem(key);
}
function indexOfMember(members, id) {
  return members.findIndex((m) => m.id === id);
}
function getStableClientId() {
  const KEY = "bunchiro.clientId";
  let id = sessionStorage.getItem(KEY);
  if (id) return id;
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  id = Array.from(a, (x) => x.toString(16).padStart(2, "0")).join("");
  sessionStorage.setItem(KEY, id);
  return id;
}
var ROOM_STATE_PREFIX, RoomClient;
var init_network = __esm({
  "app/network.ts"() {
    "use strict";
    ROOM_STATE_PREFIX = "bunchiro.roomstate.v1.";
    RoomClient = class {
      room;
      id;
      // main.ts から参照される
      name = "";
      bc;
      disposed = false;
      current = null;
      listeners = [];
      constructor(roomCode) {
        this.room = normalizeRoom(roomCode);
        this.id = getStableClientId();
        const chName = `bunchiro.ch.${this.room}`;
        this.bc = new BroadcastChannel(chName);
        this.bc.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg) return;
          if (msg.type === "state") {
            this.applyIncomingState(msg.payload);
          } else if (msg.type === "ask") {
            if (this.current) {
              this.bc.postMessage({ type: "state", payload: this.current });
            }
          } else if (msg.type === "closed") {
            deleteState(this.room);
            this.current = null;
            this.emit();
          }
        };
        window.addEventListener("storage", (e) => {
          if (e.key === ROOM_STATE_PREFIX + this.room && e.newValue) {
            try {
              const s = JSON.parse(e.newValue);
              this.applyIncomingState(s);
            } catch {
            }
          }
        });
        this.bc.postMessage({ type: "ask" });
      }
      /** 現在 state を購読（即時 1 回発火あり） */
      onSnapshot(cb) {
        this.listeners.push(cb);
        if (this.current) cb(this.publicSnapshot(this.current));
        return () => {
          const i = this.listeners.indexOf(cb);
          if (i >= 0) this.listeners.splice(i, 1);
        };
      }
      /** 入室。asHost=true でも既にホストがいれば従来ホストが優先 */
      async join(name, asHost) {
        if (this.disposed) throw new Error("client disposed");
        this.name = (name ?? "").slice(0, 20) || "noname";
        let st = loadState(this.room);
        if (!st) {
          if (!asHost) {
            throw new Error("room not found");
          }
          st = {
            room: this.room,
            hostId: this.id,
            members: [{ id: this.id, name: this.name }],
            rev: 1
          };
          saveState(st);
          this.current = st;
          this.emit();
          this.broadcastState();
          return;
        }
        const idx = indexOfMember(st.members, this.id);
        if (idx >= 0) {
          st.members[idx].name = this.name;
        } else {
          st.members.push({ id: this.id, name: this.name });
        }
        if (!st.hostId || indexOfMember(st.members, st.hostId) < 0) {
          st.hostId = st.members[0]?.id || this.id;
        }
        st.rev = (st.rev || 0) + 1;
        saveState(st);
        this.current = st;
        this.emit();
        this.broadcastState();
      }
      /** 退室。最後の 1 人なら部屋削除、ホストなら委譲 */
      leave() {
        if (this.disposed) return;
        const st = loadState(this.room);
        if (!st) return;
        const idx = indexOfMember(st.members, this.id);
        if (idx >= 0) st.members.splice(idx, 1);
        if (st.hostId === this.id) {
          st.hostId = st.members[0]?.id || "";
        }
        if (st.members.length === 0) {
          deleteState(this.room);
          this.current = null;
          this.emit();
          try {
            this.bc.postMessage({ type: "closed" });
          } catch {
          }
          return;
        }
        st.rev = (st.rev || 0) + 1;
        saveState(st);
        this.current = st;
        this.emit();
        this.broadcastState();
      }
      /** 明示的破棄（使わないなら呼ばなくてOK） */
      dispose() {
        if (this.disposed) return;
        this.disposed = true;
        try {
          this.bc.close();
        } catch {
        }
        this.listeners = [];
      }
      // ---------- 内部：状態反映/配布 ----------
      applyIncomingState(incoming) {
        if (!incoming || incoming.room !== this.room) return;
        const curRev = this.current?.rev ?? 0;
        if ((incoming.rev ?? 0) <= curRev) return;
        if (incoming.hostId && indexOfMember(incoming.members, incoming.hostId) < 0) {
          incoming.hostId = incoming.members[0]?.id || "";
          incoming.rev = (incoming.rev || 0) + 1;
          saveState(incoming);
        }
        this.current = incoming;
        this.emit();
      }
      broadcastState() {
        if (!this.current) return;
        try {
          this.bc.postMessage({ type: "state", payload: this.current });
        } catch {
        }
      }
      emit() {
        if (!this.current) {
          const empty = { room: this.room, hostId: "", members: [] };
          this.listeners.forEach((cb) => cb(empty));
          return;
        }
        const pub = this.publicSnapshot(this.current);
        this.listeners.forEach((cb) => cb(pub));
      }
      publicSnapshot(s) {
        return { room: s.room, hostId: s.hostId, members: s.members.slice() };
      }
    };
  }
});

// app/main.ts
var require_main = __commonJS({
  "app/main.ts"() {
    init_network();
    var STATE_PREFIX = "bunchiro.state.v2.";
    var qs = (sel) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`element not found: ${sel}`);
      return el;
    };
    var setText = (el, text) => {
      el.textContent = text;
    };
    function normalizeRoom2(v) {
      return (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    }
    function validRoom(v) {
      return /^[A-Z0-9]{4,8}$/.test(v);
    }
    function readLocalState(room) {
      const raw = localStorage.getItem(STATE_PREFIX + room);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }
    function sumDeck(o) {
      const d = o.deck;
      return (d.rerollPlus | 0) + (d.sugoro | 0) + (d.hifumi | 0) + (d.dummy | 0);
    }
    function clamp(n, min, max) {
      if (!Number.isFinite(n)) return min;
      return Math.max(min, Math.min(max, Math.trunc(n)));
    }
    var $ = {
      // 通知
      notice: qs("#notice"),
      // タイトル
      scrTitle: qs("#screen-title"),
      inputName: qs("#name"),
      inputRoom: qs("#room"),
      btnNew: qs("#btn-new"),
      btnJoin: qs("#btn-join"),
      msgTitle: qs("#msg-title"),
      // ロビー
      scrLobby: qs("#screen-lobby"),
      lblRoom: qs("#lbl-room"),
      lblMe: qs("#lbl-me"),
      listMembers: qs("#member-list"),
      btnStart: qs("#btn-start"),
      btnSetting: qs("#btn-setting"),
      btnLeave: qs("#btn-leave"),
      msgLobby: qs("#msg-lobby"),
      // 募集締切
      chkLocked: qs("#ui-locked"),
      lockedStatus: qs("#locked-status"),
      // サマリ
      sum: {
        chipsInit: qs("#sum-chipsInit"),
        betMax: qs("#sum-betMax"),
        setCount: qs("#sum-setCount"),
        cardsOn: qs("#sum-cardsOn"),
        dealPerPlayer: qs("#sum-dealPerPlayer"),
        deck_rerollPlus: qs("#sum-deck-rerollPlus"),
        deck_sugoro: qs("#sum-deck-sugoro"),
        deck_hifumi: qs("#sum-deck-hifumi"),
        deck_dummy: qs("#sum-deck-dummy")
      },
      // 設定モーダル
      overlay: qs("#modal-overlay"),
      errSettings: qs("#err-settings"),
      btnSettingsSave: qs("#btn-settings-save"),
      btnSettingsCancel: qs("#btn-settings-cancel"),
      opt: {
        chipsInit: qs("#opt-chipsInit"),
        betMax: qs("#opt-betMax"),
        setCount: qs("#opt-setCount"),
        cardsOn: qs("#opt-cardsOn"),
        dealPerPlayer: qs("#opt-dealPerPlayer"),
        deck_rerollPlus: qs("#opt-deck-rerollPlus"),
        deck_sugoro: qs("#opt-deck-sugoro"),
        deck_hifumi: qs("#opt-deck-hifumi"),
        deck_dummy: qs("#opt-deck-dummy")
      }
    };
    function showScreen(id) {
      $.scrTitle.classList.toggle("active", id === "title");
      $.scrLobby.classList.toggle("active", id === "lobby");
      if (id === "title") {
        $.msgTitle.textContent = "";
      }
      if (id === "lobby") {
        $.msgLobby.textContent = "";
      }
    }
    var noticeTimer = null;
    function pushNotice(msg) {
      $.notice.textContent = msg;
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => {
        if ($.notice.textContent === msg) $.notice.textContent = "";
        noticeTimer = null;
      }, 1e4);
    }
    var client = null;
    var lastSnap = null;
    var myName = "";
    var myRoom = "";
    function renderMembers(snap) {
      $.listMembers.innerHTML = "";
      snap.members.forEach((m, i) => {
        const li = document.createElement("li");
        const seat = m.seat ? `${m.seat}. ` : `${i + 1}. `;
        const star = m.id === snap.hostId ? "\u2605 " : "";
        const me = client && m.id === client.id ? "\uFF08\u3042\u306A\u305F\uFF09" : "";
        li.textContent = `${star}${seat}${m.name}${me}`;
        $.listMembers.appendChild(li);
      });
    }
    function renderSummary(opt) {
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
    function refreshControls(snap) {
      const amHost = client && snap.hostId === client.id;
      const enough = snap.members.length >= 2;
      $.btnStart.disabled = !(amHost && enough && !snap.locked);
      $.btnSetting.disabled = !amHost;
      $.chkLocked.checked = !!snap.locked;
      $.chkLocked.disabled = !amHost;
      setText($.lockedStatus, snap.locked ? "\u7DE0\u5207\u4E2D" : "\u53D7\u4ED8\u4E2D");
    }
    function titleError(msg) {
      $.msgTitle.textContent = msg;
    }
    async function doJoin(asHost) {
      const name = myName = ($.inputName.value ?? "").trim().slice(0, 20) || "noname";
      const room = myRoom = normalizeRoom2($.inputRoom.value);
      if (!validRoom(room)) {
        titleError("\u30EB\u30FC\u30E0\u30B3\u30FC\u30C9\u306F\u82F1\u6570\u5B574\u301C8\u6587\u5B57\u3067\u5165\u529B\u3057\u3066\u304F\u3060\u3055\u3044\u3002");
        return;
      }
      if (!name) {
        titleError("\u30CB\u30C3\u30AF\u30CD\u30FC\u30E0\u3092\u5165\u529B\u3057\u3066\u304F\u3060\u3055\u3044\u3002");
        return;
      }
      const st = readLocalState(room);
      if (asHost) {
        if (st) {
          titleError("\u305D\u306E\u30EB\u30FC\u30E0\u30B3\u30FC\u30C9\u306F\u65E2\u306B\u5B58\u5728\u3057\u307E\u3059\u3002");
          return;
        }
      } else {
        if (!st) {
          titleError("\u305D\u306E\u30EB\u30FC\u30E0\u306F\u5B58\u5728\u3057\u307E\u305B\u3093\u3002");
          return;
        }
        if (st.locked) {
          titleError("\u7DE0\u5207\u4E2D\u306E\u305F\u3081\u5165\u5BA4\u3067\u304D\u307E\u305B\u3093\u3002");
          return;
        }
      }
      if (client) {
        titleError("\u3059\u3067\u306B\u5165\u5BA4\u3057\u3066\u3044\u307E\u3059\u3002\u9000\u5BA4\u3057\u3066\u304B\u3089\u64CD\u4F5C\u3057\u3066\u304F\u3060\u3055\u3044\u3002");
        return;
      }
      client = new RoomClient(room);
      await client.join(name, asHost);
      setText($.lblRoom, room);
      setText($.lblMe, name);
      showScreen("lobby");
      client.onSnapshot((snap) => {
        lastSnap = snap;
        renderMembers(snap);
        renderSummary(snap.options);
        refreshControls(snap);
      });
      pushNotice(asHost ? "\u30DB\u30B9\u30C8\u3068\u3057\u3066\u5165\u5BA4\u3057\u307E\u3057\u305F\u3002" : "\u30B2\u30B9\u30C8\u3068\u3057\u3066\u5165\u5BA4\u3057\u307E\u3057\u305F\u3002");
      $.msgTitle.textContent = "";
    }
    function doLeave() {
      client?.leave();
      client = null;
      lastSnap = null;
      showScreen("title");
    }
    $.chkLocked.addEventListener("change", () => {
      if (!client || !lastSnap) return;
      const amHost = lastSnap.hostId === client.id;
      if (!amHost) {
        $.msgLobby.textContent = "\u30DB\u30B9\u30C8\u306E\u307F\u64CD\u4F5C\u3067\u304D\u307E\u3059\u3002";
        $.chkLocked.checked = !!lastSnap.locked;
        return;
      }
      const next = $.chkLocked.checked;
      client.update((s) => ({ ...s, locked: next }));
      pushNotice(next ? "\u52DF\u96C6\u3092\u7DE0\u5207\u308A\u307E\u3057\u305F\u3002" : "\u52DF\u96C6\u3092\u518D\u958B\u3057\u307E\u3057\u305F\u3002");
    });
    function openModalWith(snap) {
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
    function collectOptionsFromUI() {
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
          dummy: clamp(Number($.opt.deck_dummy.value), 0, 999)
        }
      };
    }
    function validateDeckEnough(opt, memberCount) {
      if (!opt.cardsOn) return null;
      const need = opt.dealPerPlayer * memberCount;
      const have = sumDeck(opt);
      if (have < need) return `\u30C7\u30C3\u30AD\u679A\u6570\u304C\u4E0D\u8DB3\u3057\u3066\u3044\u307E\u3059\uFF08\u03A3deck ${have} < \u914D\u5E03\u5FC5\u8981 ${need}\uFF09\u3002`;
      return null;
    }
    $.inputRoom.addEventListener("input", () => {
      const cur = $.inputRoom.selectionStart ?? void 0;
      $.inputRoom.value = normalizeRoom2($.inputRoom.value);
      if (cur !== void 0) $.inputRoom.setSelectionRange(cur, cur);
    });
    $.btnNew.addEventListener("click", () => doJoin(true));
    $.btnJoin.addEventListener("click", () => doJoin(false));
    $.btnLeave.addEventListener("click", () => doLeave());
    $.btnStart.addEventListener("click", () => {
      if (!client || !lastSnap) return;
      if ($.btnStart.disabled) return;
      client.update((s) => ({ ...s, phase: "game" }));
      pushNotice("\u30B2\u30FC\u30E0\u958B\u59CB\uFF01\uFF08\u30C0\u30DF\u30FC\uFF09");
    });
    $.btnSetting.addEventListener("click", () => {
      if (!client || !lastSnap) return;
      const amHost = lastSnap.hostId === client.id;
      if (!amHost) {
        $.msgLobby.textContent = "\u30DB\u30B9\u30C8\u306E\u307F\u64CD\u4F5C\u3067\u304D\u307E\u3059\u3002";
        return;
      }
      openModalWith(lastSnap);
    });
    $.btnSettingsCancel.addEventListener("click", () => {
      closeModal();
    });
    $.btnSettingsSave.addEventListener("click", () => {
      if (!client || !lastSnap) return;
      const amHost = lastSnap.hostId === client.id;
      if (!amHost) {
        $.msgLobby.textContent = "\u30DB\u30B9\u30C8\u306E\u307F\u64CD\u4F5C\u3067\u304D\u307E\u3059\u3002";
        return;
      }
      const next = collectOptionsFromUI();
      const err = validateDeckEnough(next, lastSnap.members.length);
      if (err) {
        $.errSettings.textContent = err;
        return;
      }
      client.update((s) => ({ ...s, options: next }));
      closeModal();
      pushNotice("\u8A2D\u5B9A\u3092\u4FDD\u5B58\u3057\u307E\u3057\u305F\u3002");
    });
    $.overlay.addEventListener("click", (ev) => {
      if (ev.target === $.overlay) closeModal();
    });
    window.addEventListener("keydown", (ev) => {
      if (!$.overlay.hidden && ev.key === "Escape") {
        ev.preventDefault();
        closeModal();
      }
    });
    window.addEventListener("beforeunload", () => client?.leave());
    showScreen("title");
    console.info("[bunchiro] ready", (/* @__PURE__ */ new Date()).toISOString());
  }
});
export default require_main();
//# sourceMappingURL=main.js.map
