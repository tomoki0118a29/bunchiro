// app/roles.ts
// ------------------------------------------------------------------
// 役割：役判定・ランク比較・昇格ヒフミ判定・倍率取得（仕様準拠）
// ランク（強→弱）と倍率：
//   1) ピンゾロ               ×5
//   2) ゾロ目2–6             ×3
//   3) 昇格ヒフミ(1-2-3, 振り直しで成立) ×2
//   4) シゴロ(4-5-6)          ×2
//   5) 通常役（ペア+単体、単体が大きいほど強） ×1
//   6) 目なし                 ×1
//   7) 通常ヒフミ(初回成立)   ×2（最弱）
// 比較：ランク比較で勝敗。同格は親勝ち（本モジュールでは 0 を返す。親側で優先処理）。
// ------------------------------------------------------------------

export type RoleName =
  | "ピンゾロ"
  | "ゾロ目"
  | "昇格ヒフミ"
  | "シゴロ"
  | "通常役"
  | "目なし"
  | "通常ヒフミ";

export interface DiceTriple {
  a1: number;
  a2: number;
  b: number;
}

export interface Role {
  name: RoleName;
  rank: number;      // 小さいほど強い（1=最強）
  mult: number;      // 倍率
  point?: number;    // 通常役の単体値（1..6）。比較用
  dice: [number, number, number];
  detail?: string;   // 任意の補足
}

/** ランク順（1=最強） */
const RANK: Record<RoleName, { rank: number; mult: number }> = {
  "ピンゾロ":   { rank: 1, mult: 5 },
  "ゾロ目":     { rank: 2, mult: 3 },
  "昇格ヒフミ": { rank: 3, mult: 2 },
  "シゴロ":     { rank: 4, mult: 2 },
  "通常役":     { rank: 5, mult: 1 },
  "目なし":     { rank: 6, mult: 1 },
  "通常ヒフミ": { rank: 7, mult: 2 },
};

/* ========== ユーティリティ ========== */

function sorted(a: number, b: number, c: number): [number, number, number] {
  const arr = [a, b, c].sort((x, y) => x - y);
  return [arr[0], arr[1], arr[2]];
}

function isTriple(a: number, b: number, c: number) {
  return a === b && b === c;
}

function isHifumi(a: number, b: number, c: number) {
  const [x, y, z] = sorted(a, b, c);
  return x === 1 && y === 2 && z === 3;
}

function isShigoro(a: number, b: number, c: number) {
  const [x, y, z] = sorted(a, b, c);
  return x === 4 && y === 5 && z === 6;
}

/** ペア+単体を検出（通常役）。単体の目を返す。無ければ 0 */
function pairPoint(a: number, b: number, c: number): number {
  if (a === b && b !== c) return c;
  if (a === c && a !== b) return b;
  if (b === c && a !== b) return a;
  return 0;
}

/* ========== 役判定 ========== */
/**
 * 役を判定する。
 * @param dice {a1,a2,b}
 * @param madeByReroll その役が「振り直しで成立」したか（昇格ヒフミ判定用）
 *   - A→B の初回で 1-2-3 になった場合は false（=通常ヒフミ）
 *   - 振り直し後に 1-2-3 になった場合は true（=昇格ヒフミ）
 */
export function judgeRole(dice: DiceTriple, madeByReroll: boolean): Role {
  const { a1, a2, b } = dice;
  const d: [number, number, number] = [a1 | 0, a2 | 0, b | 0];

  // ピンゾロ / ゾロ目
  if (isTriple(d[0], d[1], d[2])) {
    if (d[0] === 1) {
      return role("ピンゾロ", d);
    } else {
      return role("ゾロ目", d);
    }
  }

  // ヒフミ / シゴロ
  if (isHifumi(d[0], d[1], d[2])) {
    return madeByReroll ? role("昇格ヒフミ", d) : role("通常ヒフミ", d);
  }
  if (isShigoro(d[0], d[1], d[2])) {
    return role("シゴロ", d);
  }

  // 通常役（ペア+単体）
  const p = pairPoint(d[0], d[1], d[2]);
  if (p > 0) {
    const r = role("通常役", d);
    r.point = p; // 単体が大きいほど強い
    return r;
  }

  // 目なし
  return role("目なし", d);
}

/** 役名から Role を生成（rank/mult 付与） */
function role(name: RoleName, dice: [number, number, number]): Role {
  const base = RANK[name];
  return {
    name,
    rank: base.rank,
    mult: base.mult,
    dice,
  };
}

/* ========== 比較（親勝ちの裁定は上位で実施） ========== */
/**
 * 役比較。
 * @returns  1: A が強い / -1: B が強い / 0: 同格（上位で親勝ち裁定）
 */
export function compareRoles(a: Role, b: Role): 1 | -1 | 0 {
  if (a.rank !== b.rank) return a.rank < b.rank ? 1 : -1;

  // 同ランク内の比較
  switch (a.name) {
    case "通常役": {
      const ap = a.point ?? 0;
      const bp = b.point ?? 0;
      if (ap !== bp) return ap > bp ? 1 : -1;
      return 0; // 同格 → 親勝ちは上位で扱う
    }
    case "ゾロ目":
    case "ピンゾロ":
    case "昇格ヒフミ":
    case "シゴロ":
    case "目なし":
    case "通常ヒフミ":
    default:
      return 0; // ランクで決しており同一ランク内優劣が無い／同値
  }
}

/* ========== 倍率 ========== */
/** 役に紐づく倍率（×n） */
export function getMultiplier(r: Role): number {
  return r.mult;
}

/* ========== ログ表示用の短い役名/詳細 ========== */
export function formatRole(r: Role): string {
  switch (r.name) {
    case "通常役":
      return `通常役（${r.point ?? 0}）`;
    default:
      return r.name;
  }
}

/* ========== テスト用の簡易API ========== */
export function _debug(a1: number, a2: number, b: number, reroll: boolean = false): Role {
  return judgeRole({ a1, a2, b }, reroll);
}
