import { describe, expect, it } from 'vitest';
import { createNarrativeStreamParser, parseNarrativeXml } from '../narrative-xml.ts';

function parseInFixedChunks(text: string, chunkSize: number) {
  const parser = createNarrativeStreamParser();
  for (let i = 0; i < text.length; i += chunkSize) {
    parser.push(text.slice(i, i + chunkSize));
  }
  return parser.finish();
}

function parseInSeededRandomChunks(text: string, seedStart: number) {
  const parser = createNarrativeStreamParser();
  let seed = seedStart;
  let offset = 0;
  while (offset < text.length) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const size = (seed % 7) + 1;
    parser.push(text.slice(offset, offset + size));
    offset += size;
  }
  return parser.finish();
}

describe('narrative-xml streaming FSM', () => {
  it('assigns deterministic seg-0..N IDs and parses narration and speech attributes', () => {
    const input = [
      '  \n\t  ',
      '<narration>Rain taps against the glass.</narration>',
      '\n\n  ',
      `<speech char=" elena " emotion="warm" tone='soft &amp; calm' note="a>b">Hello &amp; welcome!</speech>`,
      '   ',
      '<speech emotion="confused">Who is there?</speech>',
    ].join('');

    const segments = parseNarrativeXml(input);
    expect(segments).toEqual([
      {
        kind: 'narration',
        id: 'seg-0',
        markdown: 'Rain taps against the glass.',
        closed: true,
      },
      {
        kind: 'speech',
        id: 'seg-1',
        characterId: 'elena',
        attributes: { emotion: 'warm', tone: 'soft & calm', note: 'a>b' },
        markdown: 'Hello & welcome!',
        closed: true,
      },
      {
        kind: 'speech',
        id: 'seg-2',
        characterId: 'unknown',
        attributes: { emotion: 'confused' },
        markdown: 'Who is there?',
        closed: true,
      },
    ]);
  });

  it('preserves literal <, <3, inline HTML, and auto-closes unclosed structural blocks', () => {
    const input =
      '<narration>Score 1 < 2 &amp; I <3 <em>stories</em><speech char="kael">Unclosed speech &lt;raw&gt;<narration>Back to narration.</narration>';

    const segments = parseNarrativeXml(input);
    expect(segments).toEqual([
      {
        kind: 'narration',
        id: 'seg-0',
        markdown: 'Score 1 < 2 & I <3 <em>stories</em>',
        closed: true,
      },
      {
        kind: 'speech',
        id: 'seg-1',
        characterId: 'kael',
        attributes: {},
        markdown: 'Unclosed speech <raw>',
        closed: true,
      },
      {
        kind: 'narration',
        id: 'seg-2',
        markdown: 'Back to narration.',
        closed: true,
      },
    ]);
  });

  it('wraps bare non-whitespace prose into fallback narration while suppressing whitespace gaps', () => {
    const input = '   A sudden knock echoes.<speech char="elena">Enter.</speech>\n\n  ';
    const segments = parseNarrativeXml(input);
    expect(segments).toEqual([
      {
        kind: 'narration',
        id: 'seg-0',
        markdown: 'A sudden knock echoes.',
        closed: true,
      },
      {
        kind: 'speech',
        id: 'seg-1',
        characterId: 'elena',
        attributes: {},
        markdown: 'Enter.',
        closed: true,
      },
    ]);
  });

  it('guarantees chunk-boundary invariance across sizes 1..N and random splits', () => {
    const corpus = [
      '  \n',
      '<narration>Wind &amp; rain: a < b, <3, <strong>bold</strong>, &quot;quoted&quot; &apos;ok&apos; &unknown; &verylongnotanentity;</narration>',
      '\n   \n',
      `<speech char="elena" emotion='tense' target="player">Look &lt;here&gt; &amp; listen!<speech char="marcus">Wait!</speech>`,
      '\nFallback tail prose with &amp; and <br/>.',
    ].join('');

    const expected = parseNarrativeXml(corpus);

    for (const size of [1, 2, 3, 4, 5, 7, 13, 31]) {
      expect(parseInFixedChunks(corpus, size)).toEqual(expected);
    }

    for (let seed = 1; seed <= 20; seed += 1) {
      expect(parseInSeededRandomChunks(corpus, seed * 997)).toEqual(expected);
    }
  });

  it('reports open segments as closed: false during streaming and closes them on finish()', () => {
    const parser = createNarrativeStreamParser();
    const mid = parser.push('<speech char="elena">Hel&am');
    expect(mid).toEqual([
      {
        kind: 'speech',
        id: 'seg-0',
        characterId: 'elena',
        attributes: {},
        markdown: 'Hel',
        closed: false,
      },
    ]);

    const afterEntity = parser.push('p;lo');
    expect(afterEntity[0]?.markdown).toBe('Hel&lo');
    expect(afterEntity[0]?.closed).toBe(false);

    const final = parser.finish();
    expect(final[0]?.markdown).toBe('Hel&lo');
    expect(final[0]?.closed).toBe(true);
    // finish() is idempotent
    expect(parser.finish()).toEqual(final);
  });
});
