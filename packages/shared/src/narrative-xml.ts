import { NarrativeXmlFsm } from './narrative-xml/fsm.ts';

export type NarrativeSegment =
  | {
      readonly kind: 'narration';
      readonly id: string;
      readonly markdown: string;
      readonly closed: boolean;
    }
  | {
      readonly kind: 'speech';
      readonly id: string;
      readonly characterId: string;
      readonly attributes: Readonly<Record<string, string>>;
      readonly markdown: string;
      readonly closed: boolean;
    };

export interface NarrativeStreamParser {
  push(chunk: string): readonly NarrativeSegment[];
  finish(): readonly NarrativeSegment[];
}

export function createNarrativeStreamParser(): NarrativeStreamParser {
  return new NarrativeXmlFsm();
}

export function parseNarrativeXml(input: string): readonly NarrativeSegment[] {
  const parser = createNarrativeStreamParser();
  parser.push(input);
  return parser.finish();
}
