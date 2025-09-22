// ============================================================================
// app/settlement.ts — 倍率選択/四捨五入/即時精算/ログ行生成
// 仕様遵守：
//  - 倍率の採用：親倍率と子倍率の「高い方のみ」を採用（乗算しない）
//  - 勝敗判定：役ランク比較。同格は親勝ち（仕様 §11）
//  - 支払額   ：四捨五入(Math.round)（仕様 §11）
//  - 精算タイミング：呼び出し側（各子の役決定直後）で即時反映（仕様 §9）
//  - ログ     ：役名/採用倍率/支払額/勝敗の1行テキスト（仕様 §12）
// 外部依存：roles.ts（RoleJudge）
// ============================================================================

import { RoleJudge, type Role } from "./roles";

/** ウォレット（仕様 §15 に準拠） */
export interface Wallet {
  chips: number;   // 現在チップ
  setWins: number; // セット勝数（加算はセット終了側で管理）
}

/** 精算結果 */
export interface SettlementResult {
  winner: "parent" | "child";
  adoptedMultiplier: number;
  amount: number;       // 支払額（正の整数）
  logLine: string;      // ログ1行
}

/**
 * 即時精算
 * @param parent 親のウォレット（in-place に増減）
 * @param child  子のウォレット（in-place に増減）
 * @param parentRole 親の確定役
 * @param childRole  子の確定役
 * @param bet 子のベット
 * @param parentName 親の表示名（ログ用）
 * @param childName  子の表示名（ログ用）
 */
export class Settlement {
  static settle(
    parent: Wallet,
    child:  Wallet,
    parentRole: Role,
    childRole:  Role,
    bet: number,
    parentName: string,
    childName:  string
  ): SettlementResult {
    // --- 勝敗（同格は親勝ち） ---
    const cmp = RoleJudge.compare(parentRole, childRole);
    const winner: "parent" | "child" = cmp >= 0 ? "parent" : "child";

    // --- 採用倍率（高い方のみ） ---
    const mParent = RoleJudge.multiplier(parentRole);
    const mChild  = RoleJudge.multiplier(childRole);
    const adopted = Math.max(mParent, mChild);

    // --- 支払額（四捨五入） ---
    const amount = Math.max(0, Math.round(bet * adopted));

    // --- 反映（親子でチップ移動） ---
    if (winner === "parent") {
      parent.chips += amount;
      child.chips  -= amount;
    } else {
      parent.chips -= amount;
      child.chips  += amount;
    }

    // --- ログ行生成（仕様：役名/採用倍率/支払額/勝敗） ---
    const winnerName = winner === "parent" ? parentName : childName;
    const loserName  = winner === "parent" ? childName  : parentName;
    const log = `勝者:${winnerName} / 親:${parentRole.name} vs 子:${childRole.name} / 採用倍率:${adopted} / 支払額:${amount} / 敗者:${loserName}`;

    return {
      winner,
      adoptedMultiplier: adopted,
      amount,
      logLine: log,
    };
  }
}
