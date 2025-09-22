// ============================================================================
// Cards Management
// ============================================================================

export type CardType = 'rerollPlus' | 'sugoro' | 'hifumi' | 'dummy';

export interface Card {
  id: string;
  type: CardType;
}

export interface DeckConfig {
  rerollPlus: number;
  sugoro: number;
  hifumi: number;
  dummy: number;
}

export class CardManager {
  private deck: Card[] = [];

  constructor(config: DeckConfig) {
    this.generateDeck(config);
  }

  /**
   * デッキ生成
   */
  private generateDeck(config: DeckConfig) {
    this.deck = [];
    let idCounter = 0;
    const push = (type: CardType, count: number) => {
      for (let i = 0; i < count; i++) {
        this.deck.push({ id: `c${idCounter++}`, type });
      }
    };
    push('rerollPlus', config.rerollPlus);
    push('sugoro', config.sugoro);
    push('hifumi', config.hifumi);
    push('dummy', config.dummy);
    this.shuffle();
  }

  /**
   * シャッフル
   */
  private shuffle() {
    for (let i = this.deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
    }
  }

  /**
   * 配布
   */
  deal(count: number): Card[] {
    return this.deck.splice(0, count);
  }

  /**
   * 在庫残数
   */
  remaining(): number {
    return this.deck.length;
  }

  /**
   * カード説明
   */
  static describe(type: CardType): string {
    switch (type) {
      case 'rerollPlus': return '振り直し+1: 振り直し回数を+1（最大3）。即時消費。';
      case 'sugoro': return 'シゴロ賽: Bを赤(4-6)で振る。Bの瞬間に消費。';
      case 'hifumi': return 'ヒフミ賽: Bを青(1-3)で振る。Bの瞬間に消費。';
      case 'dummy': return 'ダミー: 効果なし。説明のみ。消費しない。';
    }
  }

  /**
   * 使用可能かチェック
   */
  static canUse(card: Card | null): boolean {
    if (!card) return false;
    return card.type !== 'dummy';
  }

  /**
   * 消費処理（dummy は消費しない）
   */
  static consume(cards: Card[], cardId: string): Card[] {
    const idx = cards.findIndex(c => c.id === cardId);
    if (idx === -1) return cards;
    const card = cards[idx];
    if (card.type === 'dummy') {
      return cards; // 消費しない
    }
    const newCards = [...cards];
    newCards.splice(idx, 1);
    return newCards;
  }
}
