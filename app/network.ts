// app/network.ts
// --- ローカル(同一PC/複数タブ)用の最小リアルタイム同期レイヤ ---
// 後で Firebase 実装に差し替えやすいよう、RoomClient の API を固定化。

/** 表示用の最低型（main.ts と合わせる） */
export type Member = { id: string; name: string };
export type Snapshot = { room: string; hostId: string; members: Member[] };

// ---------- 共通ユーティリティ ----------
const ROOM_STATE_PREFIX = "bunchiro.roomstate.v1."; // + roomCode
type RoomState = Snapshot & { rev: number }; // 変更の世代番号

const now = () => Date.now();

/** ルームコードを正規化（大文字英数字 8 文字まで） */
function normalizeRoom(v: string): string {
  return (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

/** state を localStorage から取得 */
function loadState(room: string): RoomState | null {
  const key = ROOM_STATE_PREFIX + room;
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as RoomState;
    // 型ざっくりガード
    if (!s || !Array.isArray(s.members)) return null;
    return s;
  } catch {
    return null;
  }
}

/** state を保存 */
function saveState(state: RoomState): void {
  const key = ROOM_STATE_PREFIX + state.room;
  localStorage.setItem(key, JSON.stringify(state));
}

/** state を削除（部屋消滅） */
function deleteState(room: string): void {
  const key = ROOM_STATE_PREFIX + room;
  localStorage.removeItem(key);
}

/** メンバー配列から id で探す */
function indexOfMember(members: Member[], id: string): number {
  return members.findIndex((m) => m.id === id);
}

/** クライアント(タブ)ごとのユニークIDを sessionStorage で保持 */
function getStableClientId(): string {
  const KEY = "bunchiro.clientId";
  let id = sessionStorage.getItem(KEY);
  if (id) return id;
  // 16進 20 桁程度の軽いID
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  id = Array.from(a, (x) => x.toString(16).padStart(2, "0")).join("");
  sessionStorage.setItem(KEY, id);
  return id;
}

// ---------- BroadcastChannel のメッセージ ----------
type BroadcastMsg =
  | { type: "state"; payload: RoomState }
  | { type: "ask" } // 状態リクエスト
  | { type: "closed" }; // 部屋消滅通知

// ====================================================
// RoomClient: main.ts から利用される公開クラス
// ====================================================
export class RoomClient {
  public readonly room: string;
  public readonly id: string; // main.ts から参照される
  private name = "";
  private bc: BroadcastChannel;
  private disposed = false;
  private current: RoomState | null = null;
  private listeners: Array<(s: Snapshot) => void> = [];

  constructor(roomCode: string) {
    this.room = normalizeRoom(roomCode);
    this.id = getStableClientId();

    // ルーム名をチャンネル名に
    const chName = `bunchiro.ch.${this.room}`;
    this.bc = new BroadcastChannel(chName);

    // 受信ハンドラ
    this.bc.onmessage = (ev: MessageEvent<BroadcastMsg>) => {
      const msg = ev.data;
      if (!msg) return;

      if (msg.type === "state") {
        this.applyIncomingState(msg.payload);
      } else if (msg.type === "ask") {
        // 自分が最新 state を持っていれば配布
        if (this.current) {
          this.bc.postMessage({ type: "state", payload: this.current });
        }
      } else if (msg.type === "closed") {
        // 部屋破棄 → ローカルも消去
        deleteState(this.room);
        this.current = null;
        this.emit(); // 空表示に更新（main.ts 側で画面遷移等）
      }
    };

    // 他タブが localStorage を更新した時の保険（storage イベントは同一タブには飛ばない）
    window.addEventListener("storage", (e) => {
      if (e.key === ROOM_STATE_PREFIX + this.room && e.newValue) {
        try {
          const s = JSON.parse(e.newValue) as RoomState;
          this.applyIncomingState(s);
        } catch {
          /* noop */
        }
      }
    });

    // 初回に現状の state を募る
    this.bc.postMessage({ type: "ask" });
  }

  /** 現在 state を購読（即時 1 回発火あり） */
  onSnapshot(cb: (s: Snapshot) => void): () => void {
    this.listeners.push(cb);
    if (this.current) cb(this.publicSnapshot(this.current));
    return () => {
      const i = this.listeners.indexOf(cb);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  /** 入室。asHost=true でも既にホストがいれば従来ホストが優先 */
  async join(name: string, asHost: boolean): Promise<void> {
    if (this.disposed) throw new Error("client disposed");
    this.name = (name ?? "").slice(0, 20) || "noname";

    // 既存 state を読み込み。なければ asHost の時だけ新規作成
    let st = loadState(this.room);
    if (!st) {
      if (!asHost) {
        // main.ts 側でもバリデーションしているが、一応防御
        throw new Error("room not found");
      }
      st = {
        room: this.room,
        hostId: this.id,
        members: [{ id: this.id, name: this.name }],
        rev: 1,
      };
      saveState(st);
      this.current = st;
      this.emit();
      this.broadcastState();
      return;
    }

    // すでに参加済みなら名前だけ同期（多重入室防止）
    const idx = indexOfMember(st.members, this.id);
    if (idx >= 0) {
      st.members[idx].name = this.name;
    } else {
      st.members.push({ id: this.id, name: this.name });
    }

    // ホストが欠落していれば先頭をホストに。asHost 要求はここでは「優先」しない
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
  leave(): void {
    if (this.disposed) return;
    const st = loadState(this.room);
    if (!st) return;

    const idx = indexOfMember(st.members, this.id);
    if (idx >= 0) st.members.splice(idx, 1);

    // ホストが抜けたら委譲
    if (st.hostId === this.id) {
      st.hostId = st.members[0]?.id || "";
    }

    if (st.members.length === 0) {
      // 部屋消滅
      deleteState(this.room);
      this.current = null;
      this.emit();
      try { this.bc.postMessage({ type: "closed" }); } catch { /* noop */ }
      return;
    }

    st.rev = (st.rev || 0) + 1;
    saveState(st);
    this.current = st;
    this.emit();
    this.broadcastState();
  }

  /** 明示的破棄（使わないなら呼ばなくてOK） */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try { this.bc.close(); } catch { /* noop */ }
    this.listeners = [];
  }

  // ---------- 内部：状態反映/配布 ----------
  private applyIncomingState(incoming: RoomState): void {
    if (!incoming || incoming.room !== this.room) return;

    // 自分が最後に保存したものより古いなら無視（rev で判定）
    const curRev = this.current?.rev ?? 0;
    if ((incoming.rev ?? 0) <= curRev) return;

    // ホスト整合性（壊れて届いた時の安全弁）
    if (incoming.hostId && indexOfMember(incoming.members, incoming.hostId) < 0) {
      incoming.hostId = incoming.members[0]?.id || "";
      incoming.rev = (incoming.rev || 0) + 1;
      saveState(incoming);
    }

    this.current = incoming;
    this.emit();
  }

  private broadcastState(): void {
    if (!this.current) return;
    try {
      this.bc.postMessage({ type: "state", payload: this.current });
    } catch {
      /* noop */
    }
  }

  private emit(): void {
    if (!this.current) {
      // 空の通知（メンバー0）を投げておくと UI 側で把握できる
      const empty: Snapshot = { room: this.room, hostId: "", members: [] };
      this.listeners.forEach((cb) => cb(empty));
      return;
    }
    const pub = this.publicSnapshot(this.current);
    this.listeners.forEach((cb) => cb(pub));
  }

  private publicSnapshot(s: RoomState): Snapshot {
    // rev を隠して UI 向けの型に整形
    return { room: s.room, hostId: s.hostId, members: s.members.slice() };
  }
}
