// ============================================================================
// Dice Management
// ============================================================================

export type KindB = 'normal' | 'red' | 'blue';

export interface DiceState {
  a1: number;
  a2: number;
  b: number;
  kindB: KindB;
  rerollsUsed: number;
  maxRerolls: number; // 2..3
  initialDone: boolean;
  rerolled: boolean;
}

export class DiceManager {
  /**
   * 初期状態
   */
  static initState(): DiceState {
    return {
      a1: 0,
      a2: 0,
      b: 0,
      kindB: 'normal',
      rerollsUsed: 0,
      maxRerolls: 2,
      initialDone: false,
      rerolled: false,
    };
  }

  /**
   * サイコロ1個を振る
   */
  private static rollOne(min: number = 1, max: number = 6): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  /**
   * 初回 A→B
   */
  static rollInitial(state: DiceState): DiceState {
    if (state.initialDone) throw new Error('初回ロールは1度だけです');
    const a1 = this.rollOne();
    const a2 = this.rollOne();
    const b = this.rollOne();
    return { ...state, a1, a2, b, initialDone: true, rerolled: false };
  }

  /**
   * A のみ振り直し
   */
  static rerollA(state: DiceState): DiceState {
    if (!state.initialDone) throw new Error('まず初回ロール（A→B）を行ってください');
    if (state.rerollsUsed >= state.maxRerolls) throw new Error('振り直し回数の上限に達しています');
    const a1 = this.rollOne();
    const a2 = this.rollOne();
    return { ...state, a1, a2, rerollsUsed: state.rerollsUsed + 1, rerolled: true };
  }

  /**
   * B のみ振り直し
   */
  static rerollB(state: DiceState): DiceState {
    if (!state.initialDone) throw new Error('まず初回ロール（A→B）を行ってください');
    if (state.rerollsUsed >= state.maxRerolls) throw new Error('振り直し回数の上限に達しています');
    if (state.a1 === state.a2) throw new Error('Aがゾロ目のためBのみは不可です（ABは可）');
    let b: number;
    switch (state.kindB) {
      case 'red': b = this.rollOne(4, 6); break;
      case 'blue': b = this.rollOne(1, 3); break;
      default: b = this.rollOne(); break;
    }
    return { ...state, b, rerollsUsed: state.rerollsUsed + 1, rerolled: true, kindB: 'normal' };
  }

  /**
   * AB 振り直し（分割進行: A→停止→B）
   * A 側だけ先に更新し、B 側は `applyBInAB` で確定
   */
  static startAB(state: DiceState): DiceState {
    if (!state.initialDone) throw new Error('まず初回ロール（A→B）を行ってください');
    if (state.rerollsUsed >= state.maxRerolls) throw new Error('振り直し回数の上限に達しています');
    const a1 = this.rollOne();
    const a2 = this.rollOne();
    return { ...state, a1, a2 }; // B は未確定
  }

  static applyBInAB(state: DiceState): DiceState {
    let b: number;
    switch (state.kindB) {
      case 'red': b = this.rollOne(4, 6); break;
      case 'blue': b = this.rollOne(1, 3); break;
      default: b = this.rollOne(); break;
    }
    return { ...state, b, rerollsUsed: state.rerollsUsed + 1, rerolled: true, kindB: 'normal' };
  }

  /**
   * B 宣言の設定（赤 or 青 or 通常）
   */
  static setKindB(state: DiceState, kind: KindB): DiceState {
    return { ...state, kindB: kind };
  }
}
