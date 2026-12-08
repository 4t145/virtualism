/**
 * Normalizes keywords and dialogue windows via Unicode NFKC + lowercase so
 * full-width/half-width Latin, CJK characters, and mixed-case phrases match
 * identically without whitespace tokenization.
 */
export function normalizeForLoreMatch(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

interface TrieNode {
  readonly next: Map<number, number>;
  fail: number;
  readonly outputs: string[];
}

/**
 * Multi-pattern Aho-Corasick substring matcher over UTF-16 code units of
 * NFKC-normalized lowercase text.
 */
export class AhoCorasickAutomaton {
  private readonly nodes: readonly TrieNode[];

  private constructor(nodes: readonly TrieNode[]) {
    this.nodes = nodes;
  }

  static compile(rawPatterns: readonly string[]): AhoCorasickAutomaton {
    const nodes: TrieNode[] = [{ next: new Map(), fail: 0, outputs: [] }];
    const seen = new Set<string>();

    for (const raw of rawPatterns) {
      const pattern = normalizeForLoreMatch(raw);
      if (pattern.length === 0 || seen.has(pattern)) {
        continue;
      }
      seen.add(pattern);

      let state = 0;
      for (let i = 0; i < pattern.length; i += 1) {
        const code = pattern.charCodeAt(i);
        const current = nodes[state];
        if (current === undefined) {
          break;
        }
        let nextState = current.next.get(code);
        if (nextState === undefined) {
          nextState = nodes.length;
          nodes.push({ next: new Map(), fail: 0, outputs: [] });
          current.next.set(code, nextState);
        }
        state = nextState;
      }
      const terminal = nodes[state];
      if (terminal !== undefined) {
        terminal.outputs.push(pattern);
      }
    }

    // BFS to wire failure transitions and propagate dictionary suffix outputs.
    const queue: number[] = [];
    const root = nodes[0];
    if (root !== undefined) {
      for (const childState of root.next.values()) {
        const child = nodes[childState];
        if (child !== undefined) {
          child.fail = 0;
          queue.push(childState);
        }
      }
    }

    let head = 0;
    while (head < queue.length) {
      const state = queue[head];
      head += 1;
      if (state === undefined) {
        continue;
      }
      const node = nodes[state];
      if (node === undefined) {
        continue;
      }

      for (const [code, targetState] of node.next.entries()) {
        const target = nodes[targetState];
        if (target === undefined) {
          continue;
        }
        let fallback = node.fail;
        while (fallback !== 0) {
          const fallbackNode = nodes[fallback];
          if (fallbackNode === undefined || fallbackNode.next.has(code)) {
            break;
          }
          fallback = fallbackNode.fail;
        }
        const fallbackNext = nodes[fallback]?.next.get(code);
        target.fail = fallbackNext !== undefined ? fallbackNext : 0;

        const failOutputs = nodes[target.fail]?.outputs;
        if (failOutputs !== undefined && failOutputs.length > 0) {
          target.outputs.push(...failOutputs);
        }
        queue.push(targetState);
      }
    }

    return new AhoCorasickAutomaton(nodes);
  }

  /**
   * Returns all distinct NFKC-lowercase patterns that occur anywhere in `rawText`.
   */
  matchNormalizedSet(rawText: string): ReadonlySet<string> {
    const matched = new Set<string>();
    if (rawText.length === 0 || this.nodes.length <= 1) {
      return matched;
    }

    const text = normalizeForLoreMatch(rawText);
    let state = 0;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      while (state !== 0 && !this.nodes[state]?.next.has(code)) {
        state = this.nodes[state]?.fail ?? 0;
      }
      const nextState = this.nodes[state]?.next.get(code);
      state = nextState !== undefined ? nextState : 0;

      const outputs = this.nodes[state]?.outputs;
      if (outputs !== undefined && outputs.length > 0) {
        for (const out of outputs) {
          matched.add(out);
        }
      }
    }

    return matched;
  }
}
