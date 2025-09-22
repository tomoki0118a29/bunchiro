// app/main.ts
var ROOM_STATE_PREFIX = "bunchiro.state.v2.";
var CHANNEL_PREFIX = "bunchiro.ch.v2.";
var MAX_MEMBERS = 8;
var now = () => Date.now();
function normalizeRoom(v) {
  return (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}
function readState(room) {
  const raw = localStorage.getItem(ROOM_STATE_PREFIX + room);
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    return migrate(obj, room);
  } catch {
    return null;
  }
}
function writeState(s) {
  localStorage.setItem(ROOM_STATE_PREFIX + s.room, JSON.stringify(s));
}
function deleteState(room) {
  localStorage.removeItem(ROOM_STATE_PREFIX + room);
}
function uidHex(bytes = 12) {
  const a = new Uint8Array(bytes);
  self.crypto.getRandomValues(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, "0")).join("");
}
function stableClientId() {
  const KEY = "bunchiro.clientId";
  let id = sessionStorage.getItem(KEY);
  if (!id) {
    id = uidHex();
    sessionStorage.setItem(KEY, id);
  }
  return id;
}
function defaultOptions() {
  return {
    chipsInit: 30,
    betMax: 5,
    setCount: 3,
    cardsOn: true,
    dealPerPlayer: 1,
    deck: { rerollPlus: 4, sugoro: 4, hifumi: 4, dummy: 8 }
  };
}
function defaultState(room) {
  return {
    room,
    hostId: "",
    members: [],
    locked: false,
    options: defaultOptions(),
    phase: "lobby",
    rev: 1,
    _joinedAt: {}
  };
}
function migrate(obj, room) {
  const base = defaultState(room);
  const s = {
    room: String(obj?.room ?? room),
    hostId: String(obj?.hostId ?? base.hostId),
    members: Array.isArray(obj?.members) ? obj.members.map((m, i) => ({
      id: String(m?.id ?? ""),
      name: String(m?.name ?? ""),
      seat: Number.isFinite(m?.seat) ? Number(m.seat) : i + 1
    })) : [],
    locked: Boolean(obj?.locked ?? base.locked),
    options: {
      chipsInit: clampInt(obj?.options?.chipsInit, 10, 100, base.options.chipsInit),
      betMax: clampInt(obj?.options?.betMax, 1, 20, base.options.betMax),
      setCount: clampInt(obj?.options?.setCount, 1, 20, base.options.setCount),
      cardsOn: typeof obj?.options?.cardsOn === "boolean" ? obj.options.cardsOn : base.options.cardsOn,
      dealPerPlayer: clampInt(obj?.options?.dealPerPlayer, 1, 10, base.options.dealPerPlayer),
      deck: {
        rerollPlus: clampInt(obj?.options?.deck?.rerollPlus, 0, 999, base.options.deck.rerollPlus),
        sugoro: clampInt(obj?.options?.deck?.sugoro, 0, 999, base.options.deck.sugoro),
        hifumi: clampInt(obj?.options?.deck?.hifumi, 0, 999, base.options.deck.hifumi),
        dummy: clampInt(obj?.options?.deck?.dummy, 0, 999, base.options.deck.dummy)
      }
    },
    phase: obj?.phase === "title" || obj?.phase === "lobby" || obj?.phase === "game" || obj?.phase === "result" ? obj.phase : "lobby",
    rev: Number.isFinite(obj?.rev) ? Number(obj.rev) : 1,
    _joinedAt: isObject(obj?._joinedAt) ? obj._joinedAt : {}
  };
  let seat = 1;
  s.members = s.members.slice(0, MAX_MEMBERS).map((m) => ({ ...m, seat: m.seat ?? seat++ }));
  if (!s.hostId || !s.members.find((m) => m.id === s.hostId)) {
    const elected = electHostByJoinedAt(s);
    s.hostId = elected ?? s.members[0]?.id ?? "";
  }
  return s;
}
function clampInt(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}
function isObject(v) {
  return !!v && typeof v === "object";
}
function electHostByJoinedAt(s) {
  const pairs = s.members.map((m) => ({ id: m.id, t: s._joinedAt[m.id] ?? now() })).sort((a, b) => a.t - b.t);
  return pairs[0]?.id ?? null;
}
var RoomClient = class {
  room;
  id;
  // main.ts から参照される
  name = "noname";
  bc;
  state = null;
  listeners = [];
  disposed = false;
  constructor(roomCode) {
    this.room = normalizeRoom(roomCode);
    this.id = stableClientId();
    this.bc = new BroadcastChannel(CHANNEL_PREFIX + this.room);
    this.bc.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === "ask") {
        if (this.state) this.postState(this.state);
      } else if (msg.type === "state") {
        this.applyIncoming(msg.payload);
      } else if (msg.type === "closed") {
        deleteState(this.room);
        this.state = null;
        this.emit();
      }
    };
    window.addEventListener("storage", (e) => {
      if (e.key === ROOM_STATE_PREFIX + this.room && e.newValue) {
        try {
          const next = migrate(JSON.parse(e.newValue), this.room);
          this.applyIncoming(next);
        } catch {
        }
      }
    });
    const s0 = readState(this.room);
    if (s0) {
      this.state = s0;
      this.emit();
    }
    this.bc.postMessage({ type: "ask" });
  }
  /** スナップショット購読（登録時に即1回発火） */
  onSnapshot(cb) {
    this.listeners.push(cb);
    if (this.state) cb(publicSnapshotOf(this.state));
    return () => {
      const i = this.listeners.indexOf(cb);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }
  /** 入室（asHost が true のとき新規作成権限を持つ） */
  async join(name, asHost) {
    if (this.disposed) throw new Error("client disposed");
    this.name = (name ?? "").slice(0, 20) || "noname";
    let s = readState(this.room);
    if (!s) {
      if (!asHost) {
        return;
      }
      s = defaultState(this.room);
      s.hostId = this.id;
      s._joinedAt[this.id] = now();
      s.members.push({ id: this.id, name: this.name, seat: 1 });
      s.rev = 1;
      writeState(s);
      this.state = s;
      this.emit();
      this.postState(s);
      return;
    }
    const exists = s.members.find((m) => m.id === this.id);
    if (exists) {
      exists.name = this.name;
    } else {
      if (s.members.length >= MAX_MEMBERS) {
        this.state = s;
        this.emit();
        return;
      }
      const nextSeat = nextAvailableSeat(s.members);
      s.members.push({ id: this.id, name: this.name, seat: nextSeat });
      s._joinedAt[this.id] = now();
    }
    if (!s.hostId || !s.members.find((m) => m.id === s.hostId)) {
      const elected = electHostByJoinedAt(s);
      s.hostId = elected ?? s.members[0]?.id ?? this.id;
    }
    s.rev = (s.rev || 0) + 1;
    writeState(s);
    this.state = s;
    this.emit();
    this.postState(s);
  }
  /** 退室（最後の1人なら部屋破棄。ホストが抜けたら入室最古へ委譲） */
  leave() {
    if (this.disposed) return;
    const s = readState(this.room);
    if (!s) return;
    const i = s.members.findIndex((m) => m.id === this.id);
    if (i >= 0) s.members.splice(i, 1);
    if (s.members.length === 0) {
      deleteState(this.room);
      this.state = null;
      this.emit();
      try {
        this.bc.postMessage({ type: "closed" });
      } catch {
      }
      return;
    }
    if (s.hostId === this.id) {
      const elected = electHostByJoinedAt(s);
      s.hostId = elected ?? s.members[0].id;
    }
    s.rev = (s.rev || 0) + 1;
    writeState(s);
    this.state = s;
    this.emit();
    this.postState(s);
  }
  /** 部屋状態を更新して配布（ホストの設定変更などから利用予定） */
  update(mutator) {
    const cur = readState(this.room) ?? defaultState(this.room);
    const nextPublic = mutator(publicSnapshotOf(cur));
    const next = {
      ...cur,
      room: nextPublic.room,
      hostId: nextPublic.hostId,
      members: sanitizeMembers(nextPublic.members),
      locked: !!nextPublic.locked,
      options: sanitizeOptions(nextPublic.options),
      phase: nextPublic.phase,
      rev: (cur.rev || 0) + 1,
      _joinedAt: cur._joinedAt
    };
    if (next.hostId && !next.members.find((m) => m.id === next.hostId)) {
      const elected = electHostByJoinedAt(next);
      next.hostId = elected ?? next.members[0]?.id ?? "";
    }
    writeState(next);
    this.state = next;
    this.emit();
    this.postState(next);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.bc.close();
    } catch {
    }
    this.listeners = [];
  }
  // -------------------- 内部 --------------------
  applyIncoming(incoming) {
    if (!incoming || incoming.room !== this.room) return;
    const curRev = this.state?.rev ?? 0;
    if ((incoming.rev ?? 0) <= curRev) return;
    if (incoming.hostId && !incoming.members.find((m) => m.id === incoming.hostId)) {
      const elected = electHostByJoinedAt(incoming);
      incoming.hostId = elected ?? incoming.members[0]?.id ?? "";
      incoming.rev = (incoming.rev || 0) + 1;
      writeState(incoming);
    }
    this.state = incoming;
    this.emit();
  }
  postState(s) {
    try {
      this.bc.postMessage({ type: "state", payload: s });
    } catch {
    }
  }
  emit() {
    const pub = this.state ? publicSnapshotOf(this.state) : defaultPublic(this.room);
    this.listeners.forEach((f) => f(pub));
  }
};
function publicSnapshotOf(s) {
  return {
    room: s.room,
    hostId: s.hostId,
    members: s.members.map((m) => ({ id: m.id, name: m.name, seat: m.seat })),
    locked: s.locked,
    options: sanitizeOptions(s.options),
    phase: s.phase
  };
}
function defaultPublic(room) {
  return {
    room,
    hostId: "",
    members: [],
    locked: false,
    options: defaultOptions(),
    phase: "lobby"
  };
}
function sanitizeOptions(o) {
  return {
    chipsInit: clampInt(o?.chipsInit, 10, 100, 30),
    betMax: clampInt(o?.betMax, 1, 20, 5),
    setCount: clampInt(o?.setCount, 1, 20, 3),
    cardsOn: typeof o?.cardsOn === "boolean" ? o.cardsOn : true,
    dealPerPlayer: clampInt(o?.dealPerPlayer, 1, 10, 1),
    deck: {
      rerollPlus: clampInt(o?.deck?.rerollPlus, 0, 999, 4),
      sugoro: clampInt(o?.deck?.sugoro, 0, 999, 4),
      hifumi: clampInt(o?.deck?.hifumi, 0, 999, 4),
      dummy: clampInt(o?.deck?.dummy, 0, 999, 8)
    }
  };
}
function sanitizeMembers(ms) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const m of ms) {
    if (!m?.id || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({ id: String(m.id), name: String(m.name ?? ""), seat: clampInt(m.seat, 1, MAX_MEMBERS, out.length + 1) });
    if (out.length >= MAX_MEMBERS) break;
  }
  return out;
}
function nextAvailableSeat(ms) {
  const used = new Set(ms.map((m) => m.seat || 0));
  for (let i = 1; i <= MAX_MEMBERS; i++) {
    if (!used.has(i)) return i;
  }
  return Math.min(MAX_MEMBERS, (ms[ms.length - 1]?.seat ?? 0) + 1);
}
export {
  RoomClient
};
//# sourceMappingURL=main.js.map
