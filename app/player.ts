// app/player.ts
// ローカル開発用の簡易プレイヤー管理。
// ルーム状態は localStorage に保持し、BroadcastChannel でタブ間同期。

export type LobbySnapshot = {
  room: string | null;
  host: string | null;
  members: string[];
  you: string | null;
  isHost: boolean;
};

type StoredRoom = {
  host: string | null;
  members: string[];
};

// 端末ごとに安定したIDを返す（未保存なら生成して保存）
export function getStableId(): string {
  const KEY = "bunchiro.stableId";
  let id = localStorage.getItem(KEY);
  if (!id) {
    // UUID が使えなければ時刻＋乱数
    const gen =
      (typeof crypto !== "undefined" && "randomUUID" in crypto)
        ? (crypto as any).randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    id = gen;
    localStorage.setItem(KEY, id);
  }
  return id;
}

function uniq<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

function loadRoom(room: string): StoredRoom {
  const raw = localStorage.getItem(`bunchiro.room.${room}`);
  if (!raw) return { host: null, members: [] };
  try {
    const parsed = JSON.parse(raw) as StoredRoom;
    return {
      host: parsed.host ?? null,
      members: Array.isArray(parsed.members) ? parsed.members : [],
    };
  } catch {
    return { host: null, members: [] };
  }
}

function saveRoom(room: string, data: StoredRoom) {
  localStorage.setItem(`bunchiro.room.${room}`, JSON.stringify(data));
}

type ChangeHandler = (snap: LobbySnapshot) => void;

export class PlayerManager {
  private roomId: string | null = null;
  private you: string | null = null;
  private host: string | null = null;
  private members: string[] = [];

  private ch: BroadcastChannel | null = null;
  private listeners = new Set<ChangeHandler>();

  /** 状態購読（現状態も即時通知）。解除関数を返す */
  onChange(handler: ChangeHandler): () => void {
    this.listeners.add(handler);
    handler(this.snapshot());
    return () => this.listeners.delete(handler);
  }

  /** ホストとして部屋を新規作成（またはホストに就任） */
  async reserveRoom(room: string, name: string): Promise<void> {
    await this.detachChannel();

    this.roomId = room;
    this.you = name;

    const data = loadRoom(room);
    // 新規作成想定：自分をホストに
    data.host = name;
    data.members = uniq([...(data.members ?? []), name]);
    saveRoom(room, data);

    this.host = data.host;
    this.members = [...data.members];

    this.openChannel(room);
    this.emit();
    this.broadcastSync();
  }

  /** ゲストとして入室（ホスト不在なら最初の入室者がホスト） */
  async joinRoom(room: string, name: string): Promise<void> {
    await this.detachChannel();

    this.roomId = room;
    this.you = name;

    const data = loadRoom(room);
    if (!data.host) data.host = name;
    data.members = uniq([...(data.members ?? []), name]);
    saveRoom(room, data);

    this.host = data.host;
    this.members = [...data.members];

    this.openChannel(room);
    this.emit();
    this.broadcastSync();
  }

  /** 退室（ホストが抜けたら残りの先頭を新ホストに） */
  async leaveRoom(): Promise<void> {
    if (!this.roomId || !this.you) return;

    const room = this.roomId;
    const data = loadRoom(room);

    data.members = (data.members ?? []).filter((m) => m !== this.you);
    if (data.host === this.you) {
      data.host = data.members.length > 0 ? data.members[0] : null;
    }
    saveRoom(room, data);

    this.host = data.host;
    this.members = [...data.members];

    this.broadcastSync();
    await this.detachChannel();
    this.emit();
  }

  /** 現在のロビースナップショット */
  snapshot(): LobbySnapshot {
    return {
      room: this.roomId,
      host: this.host,
      members: [...this.members],
      you: this.you,
      isHost: !!this.you && this.you === this.host,
    };
  }

  // ============== 内部処理 ==============

  private openChannel(room: string) {
    this.ch = new BroadcastChannel(`bunchiro:${room}`);
    this.ch.onmessage = (ev) => {
      const msg = ev.data as
        | { type: "sync"; payload: StoredRoom }
        | { type: "ping" }
        | undefined;
      if (!msg) return;

      if (msg.type === "sync") {
        this.host = msg.payload.host;
        this.members = [...(msg.payload.members ?? [])];
        this.emit();
      }
    };
  }

  private async detachChannel() {
    if (this.ch) {
      try {
        this.ch.close();
      } catch {}
      this.ch = null;
    }
  }

  private broadcastSync() {
    if (!this.roomId || !this.ch) return;
    const data = loadRoom(this.roomId);
    this.ch.postMessage({ type: "sync", payload: data });
  }

  private emit() {
    const snap = this.snapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch (e) {
        console.error("[PlayerManager] onChange handler error:", e);
      }
    }
  }
}
