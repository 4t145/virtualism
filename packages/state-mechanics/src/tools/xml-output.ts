import { compareUtf16, isPlainObject } from '@virtualism/shared';

export interface CommitToolOutputValue {
  readonly ok: boolean;
  readonly updatedKeys?: readonly string[];
  readonly notes?: readonly string[];
  readonly awaitingNarrative?: boolean;
  readonly instruction?: string;
}

export interface GenerateImageToolOutputValue {
  readonly ok: boolean;
  readonly status: 'ok' | 'quota_exceeded' | 'error';
  readonly uri?: string;
  readonly sha256?: string;
  readonly aspectRatio?: string;
  readonly embedMarkdown?: string;
  readonly label?: string;
  readonly routeId?: string;
  readonly model?: string;
  readonly revisedPrompt?: string;
  readonly code?: string;
  readonly message?: string;
  readonly usedThisTurn?: number;
  readonly maxPerTurn?: number;
}

export function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function escapeXmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readNumberArray(value: unknown): readonly number[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const out: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      return undefined;
    }
    out.push(item);
  }
  return out;
}

function numberArraysEqual(
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
): boolean {
  if (a === undefined || b === undefined || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function omitKeys(
  record: Readonly<Record<string, unknown>>,
  excluded: readonly string[],
): Record<string, unknown> {
  const excludedSet = new Set(excluded);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (Object.hasOwn(record, key) && !excludedSet.has(key)) {
      const entry = record[key];
      if (entry !== undefined) {
        out[key] = entry;
      }
    }
  }
  return out;
}

function collectSortedEntries(
  record: Readonly<Record<string, unknown>>,
  excluded?: ReadonlySet<string>,
): readonly (readonly [string, unknown])[] {
  const keys = Object.keys(record)
    .filter(
      (key) =>
        Object.hasOwn(record, key) &&
        record[key] !== undefined &&
        (excluded === undefined || !excluded.has(key)),
    )
    .sort(compareUtf16);
  return keys.map((key) => [key, record[key]] as const);
}

function renderTaggedValueLines(
  openTag: string,
  closeTag: string,
  val: unknown,
  indent: string,
): readonly string[] {
  if (val === null) {
    return [`${indent}<${openTag}>null</${closeTag}>`];
  }
  if (typeof val === 'boolean' || typeof val === 'number') {
    return [`${indent}<${openTag}>${String(val)}</${closeTag}>`];
  }
  if (typeof val === 'string') {
    if (val.length === 0) {
      return [`${indent}<${openTag}></${closeTag}>`];
    }
    if (val.includes('\n')) {
      return [`${indent}<${openTag}>\n${escapeXmlText(val)}\n${indent}</${closeTag}>`];
    }
    return [`${indent}<${openTag}>${escapeXmlText(val)}</${closeTag}>`];
  }
  if (Array.isArray(val)) {
    if (val.length === 0) {
      return [`${indent}<${openTag} />`];
    }
    const childIndent = `${indent}  `;
    const children: string[] = [];
    for (const item of val) {
      children.push(...renderTaggedValueLines('item', 'item', item, childIndent));
    }
    return [`${indent}<${openTag}>`, ...children, `${indent}</${closeTag}>`];
  }
  if (isPlainObject(val)) {
    const entries = collectSortedEntries(val);
    if (entries.length === 0) {
      return [`${indent}<${openTag} />`];
    }
    const children = renderObjectFieldLines(entries, `${indent}  `);
    return [`${indent}<${openTag}>`, ...children, `${indent}</${closeTag}>`];
  }
  return [`${indent}<${openTag}>${escapeXmlText(String(val))}</${closeTag}>`];
}

function renderObjectFieldLines(
  entries: readonly (readonly [string, unknown])[],
  indent: string,
): readonly string[] {
  const lines: string[] = [];
  for (const [key, entryVal] of entries) {
    const openTag = `field name="${escapeXmlAttr(key)}"`;
    lines.push(...renderTaggedValueLines(openTag, 'field', entryVal, indent));
  }
  return lines;
}

function extractA2UISurfaceIds(args: unknown): readonly string[] {
  if (!isPlainObject(args) || !Array.isArray(args['a2ui'])) {
    return [];
  }
  const seen = new Set<string>();
  for (const item of args['a2ui']) {
    if (
      isPlainObject(item) &&
      typeof item['surfaceId'] === 'string' &&
      item['surfaceId'].length > 0
    ) {
      seen.add(item['surfaceId']);
    }
  }
  return [...seen];
}

/**
 * Renders the model-facing XML result for `commit_turn_effects` (`<state_synced ...>`),
 * keeping multi-turn context aligned with Virtualism's XML-native prompt grammar.
 */
export function renderCommitTurnEffectsXml(value: Readonly<CommitToolOutputValue>): string {
  const attrs: string[] = [`status="${value.ok ? 'ok' : 'error'}"`];
  if (value.updatedKeys !== undefined && value.updatedKeys.length > 0) {
    attrs.push(`updated="${escapeXmlAttr(value.updatedKeys.join(', '))}"`);
  }
  if (value.awaitingNarrative === true) {
    attrs.push('awaiting_narrative="true"');
  }

  const bodyLines: string[] = [];
  if (value.notes !== undefined && value.notes.length > 0) {
    bodyLines.push(`<reconciled_notes>${escapeXmlText(value.notes.join('; '))}</reconciled_notes>`);
  }
  if (value.instruction !== undefined && value.instruction.length > 0) {
    bodyLines.push(escapeXmlText(value.instruction));
  }

  if (bodyLines.length === 0) {
    return `<state_synced ${attrs.join(' ')} />`;
  }
  return `<state_synced ${attrs.join(' ')}>\n${bodyLines.join('\n')}\n</state_synced>`;
}

/**
 * Renders the model-facing XML result for `render_a2ui` (`<a2ui_rendered ...>`).
 */
export function renderA2UIToolXml(args: unknown, value: Readonly<CommitToolOutputValue>): string {
  const attrs: string[] = [`status="${value.ok ? 'ok' : 'error'}"`];
  const surfaceIds = extractA2UISurfaceIds(args);
  if (surfaceIds.length > 0) {
    attrs.push(`surfaces="${escapeXmlAttr(surfaceIds.join(', '))}"`);
  }
  if (value.awaitingNarrative === true) {
    attrs.push('awaiting_narrative="true"');
  }

  const bodyLines: string[] = [];
  if (value.notes !== undefined && value.notes.length > 0) {
    bodyLines.push(`<reconciled_notes>${escapeXmlText(value.notes.join('; '))}</reconciled_notes>`);
  }
  if (
    value.awaitingNarrative === true &&
    value.instruction !== undefined &&
    value.instruction.length > 0
  ) {
    bodyLines.push(escapeXmlText(value.instruction));
  }

  if (bodyLines.length === 0) {
    return `<a2ui_rendered ${attrs.join(' ')} />`;
  }
  return `<a2ui_rendered ${attrs.join(' ')}>\n${bodyLines.join('\n')}\n</a2ui_rendered>`;
}

function renderDiceCheckXml(args: unknown, value: Readonly<Record<string, unknown>>): string {
  const argsParams =
    isPlainObject(args) && isPlainObject(args['params']) ? args['params'] : undefined;

  const attrs: string[] = ['id="dice_check"', 'status="ok"'];
  const consumed = new Set<string>(['mechanicId', 'ok']);

  if (typeof value['total'] === 'number') {
    attrs.push(`total="${String(value['total'])}"`);
    consumed.add('total');
  }

  const rolls = readNumberArray(value['rolls']);
  if (rolls !== undefined) {
    consumed.add('rolls');
    if (rolls.length > 0) {
      attrs.push(`rolls="${escapeXmlAttr(rolls.join(', '))}"`);
    }
  }

  if (typeof value['modifier'] === 'number') {
    attrs.push(`modifier="${String(value['modifier'])}"`);
    consumed.add('modifier');
  }

  if (Object.hasOwn(value, 'dc')) {
    consumed.add('dc');
    if (typeof value['dc'] === 'number') {
      attrs.push(`dc="${String(value['dc'])}"`);
    }
  }

  const outcome = readNonEmptyString(value['outcome']);
  if (outcome !== undefined) {
    attrs.push(`outcome="${escapeXmlAttr(outcome)}"`);
    consumed.add('outcome');
  }

  const mode = readNonEmptyString(value['mode']);
  if (mode !== undefined) {
    attrs.push(`mode="${escapeXmlAttr(mode)}"`);
    consumed.add('mode');
  }

  const statPath =
    readNonEmptyString(value['statPath']) ?? readNonEmptyString(argsParams?.['statPath']);
  if (Object.hasOwn(value, 'statPath')) {
    consumed.add('statPath');
  }
  if (statPath !== undefined) {
    attrs.push(`stat_path="${escapeXmlAttr(statPath)}"`);
  }

  let statValue: number | undefined;
  if (typeof value['statValue'] === 'number') {
    statValue = value['statValue'];
    consumed.add('statValue');
  } else if (typeof value['statBonus'] === 'number') {
    consumed.add('statBonus');
    if (statPath !== undefined || value['statBonus'] !== 0) {
      statValue = value['statBonus'];
    }
  }
  if (statValue !== undefined) {
    attrs.push(`stat_value="${String(statValue)}"`);
  }

  const keptRolls = readNumberArray(value['keptRolls']);
  if (keptRolls !== undefined) {
    consumed.add('keptRolls');
    if (keptRolls.length > 0 && !numberArraysEqual(keptRolls, rolls)) {
      attrs.push(`kept_rolls="${escapeXmlAttr(keptRolls.join(', '))}"`);
    }
  }

  if (typeof value['sides'] === 'number') {
    attrs.push(`sides="${String(value['sides'])}"`);
    consumed.add('sides');
  }

  if (typeof value['count'] === 'number') {
    attrs.push(`count="${String(value['count'])}"`);
    consumed.add('count');
  }

  const extraEntries = collectSortedEntries(value, consumed);
  if (extraEntries.length === 0) {
    return `<mechanic_result ${attrs.join(' ')} />`;
  }
  const body = renderObjectFieldLines(extraEntries, '  ');
  return `<mechanic_result ${attrs.join(' ')}>\n${body.join('\n')}\n</mechanic_result>`;
}

function renderRevealedSecretBody(revealed: unknown): string {
  if (typeof revealed === 'string') {
    return escapeXmlText(revealed);
  }
  if (typeof revealed === 'number' || typeof revealed === 'boolean' || revealed === null) {
    return String(revealed);
  }
  if (Array.isArray(revealed)) {
    if (revealed.length === 0) {
      return '';
    }
    const lines: string[] = [];
    for (const item of revealed) {
      lines.push(...renderTaggedValueLines('item', 'item', item, '  '));
    }
    return lines.join('\n');
  }
  if (isPlainObject(revealed)) {
    const entries = collectSortedEntries(revealed);
    if (entries.length === 0) {
      return '';
    }
    return renderObjectFieldLines(entries, '  ').join('\n');
  }
  return escapeXmlText(String(revealed));
}

function renderRevealSecretXml(args: unknown, value: Readonly<Record<string, unknown>>): string {
  const argsParams =
    isPlainObject(args) && isPlainObject(args['params']) ? args['params'] : undefined;
  const secretPath =
    readNonEmptyString(value['secretPath']) ?? readNonEmptyString(argsParams?.['secretPath']);
  const unlocked = value['unlocked'] === true;

  const attrs: string[] = ['id="reveal_secret"', 'status="ok"'];
  if (secretPath !== undefined) {
    attrs.push(`path="${escapeXmlAttr(secretPath)}"`);
  }
  attrs.push(`unlocked="${unlocked ? 'true' : 'false'}"`);

  const reason = readNonEmptyString(value['reason']);
  if (reason !== undefined) {
    attrs.push(`reason="${escapeXmlAttr(reason)}"`);
  }
  if (value['missing'] === true) {
    attrs.push('missing="true"');
  }

  if (unlocked && Object.hasOwn(value, 'value') && value['value'] !== undefined) {
    const body = renderRevealedSecretBody(value['value']);
    if (body.length === 0) {
      return `<mechanic_result ${attrs.join(' ')} />`;
    }
    return `<mechanic_result ${attrs.join(' ')}>\n${body}\n</mechanic_result>`;
  }

  const detailLines: string[] = [];
  const errText = readNonEmptyString(value['error']);
  if (errText !== undefined) {
    detailLines.push(`  <field name="error">${escapeXmlText(errText)}</field>`);
  }
  const detailText = readNonEmptyString(value['detail']);
  if (detailText !== undefined) {
    detailLines.push(`  <field name="detail">${escapeXmlText(detailText)}</field>`);
  }
  if (detailLines.length === 0) {
    return `<mechanic_result ${attrs.join(' ')} />`;
  }
  return `<mechanic_result ${attrs.join(' ')}>\n${detailLines.join('\n')}\n</mechanic_result>`;
}

function renderRecallMemoryXml(value: Readonly<Record<string, unknown>>): string {
  const rawMatches = Array.isArray(value['matches']) ? value['matches'] : [];
  const attrs: string[] = [
    'id="recall_memory"',
    'status="ok"',
    `count="${String(rawMatches.length)}"`,
  ];
  const query = readNonEmptyString(value['query']);
  if (query !== undefined) {
    attrs.push(`query="${escapeXmlAttr(query)}"`);
  }
  if (rawMatches.length === 0) {
    return `<mechanic_result ${attrs.join(' ')} />`;
  }

  const memoryLines: string[] = [];
  for (const entry of rawMatches) {
    if (!isPlainObject(entry)) {
      memoryLines.push(`  <memory>${escapeXmlText(String(entry))}</memory>`);
      continue;
    }
    const memAttrs: string[] = [];
    if (typeof entry['turn'] === 'number' || typeof entry['turn'] === 'string') {
      memAttrs.push(`turn="${escapeXmlAttr(String(entry['turn']))}"`);
    }
    const speaker = readNonEmptyString(entry['speaker']);
    if (speaker !== undefined) {
      memAttrs.push(`speaker="${escapeXmlAttr(speaker)}"`);
    }
    if (typeof entry['score'] === 'number' && Number.isFinite(entry['score'])) {
      memAttrs.push(`score="${String(entry['score'])}"`);
    }
    const attrSegment = memAttrs.length > 0 ? ` ${memAttrs.join(' ')}` : '';
    const text =
      typeof entry['content'] === 'string'
        ? entry['content']
        : typeof entry['text'] === 'string'
          ? entry['text']
          : typeof entry['snippet'] === 'string'
            ? entry['snippet']
            : '';
    if (text.length === 0) {
      memoryLines.push(`  <memory${attrSegment} />`);
    } else if (text.includes('\n')) {
      memoryLines.push(`  <memory${attrSegment}>\n${escapeXmlText(text)}\n  </memory>`);
    } else {
      memoryLines.push(`  <memory${attrSegment}>${escapeXmlText(text)}</memory>`);
    }
  }
  return `<mechanic_result ${attrs.join(' ')}>\n${memoryLines.join('\n')}\n</mechanic_result>`;
}

function renderGenericMechanicXml(
  mechanicId: string,
  value: Readonly<Record<string, unknown>>,
): string {
  const stripped = omitKeys(value, ['mechanicId', 'ok']);
  const strippedKeys = Object.keys(stripped);
  const payload =
    strippedKeys.length === 1 && strippedKeys[0] === 'data' && isPlainObject(stripped['data'])
      ? stripped['data']
      : stripped;
  const entries = collectSortedEntries(payload);
  const idAttr = escapeXmlAttr(mechanicId);
  if (entries.length === 0) {
    return `<mechanic_result id="${idAttr}" status="ok" />`;
  }
  const body = renderObjectFieldLines(entries, '  ');
  return `<mechanic_result id="${idAttr}" status="ok">\n${body.join('\n')}\n</mechanic_result>`;
}

/**
 * Renders the model-facing XML result for `resolve_mechanic` (`<mechanic_result ...>`),
 * eliminating JSON escaping noise while preserving deterministic key order and full readability.
 */
export function renderResolveMechanicXml(
  args: unknown,
  value: Readonly<Record<string, unknown>>,
): string {
  const mechanicId =
    readNonEmptyString(value['mechanicId']) ??
    (isPlainObject(args) ? readNonEmptyString(args['mechanicId']) : undefined) ??
    'unknown';

  if (value['ok'] === false) {
    const errorCode = readNonEmptyString(value['errorCode']) ?? readNonEmptyString(value['code']);
    const codeAttr = errorCode !== undefined ? ` code="${escapeXmlAttr(errorCode)}"` : '';
    const errorMessage =
      readNonEmptyString(value['error']) ??
      readNonEmptyString(value['message']) ??
      'Mechanic execution failed';
    return `<mechanic_result id="${escapeXmlAttr(mechanicId)}" status="error"${codeAttr}>\n${escapeXmlText(errorMessage)}\n</mechanic_result>`;
  }

  if (mechanicId === 'dice_check') {
    return renderDiceCheckXml(args, value);
  }
  if (mechanicId === 'reveal_secret') {
    return renderRevealSecretXml(args, value);
  }
  if (mechanicId === 'recall_memory') {
    return renderRecallMemoryXml(value);
  }
  return renderGenericMechanicXml(mechanicId, value);
}

/**
 * Renders the model-facing XML result for `generate_image` (`<image_generated ... />`),
 * returning either a ready-to-embed CAS Markdown snippet, a quota-exceeded notice, or a
 * structured non-fatal error so the narrator can continue writing prose smoothly.
 */
export function renderGenerateImageToolXml(value: Readonly<GenerateImageToolOutputValue>): string {
  if (value.status === 'ok' && value.ok) {
    const attrs: string[] = ['status="ok"'];
    if (value.uri !== undefined && value.uri.length > 0) {
      attrs.push(`uri="${escapeXmlAttr(value.uri)}"`);
    }
    if (value.sha256 !== undefined && value.sha256.length > 0) {
      attrs.push(`sha256="${escapeXmlAttr(value.sha256)}"`);
    }
    if (value.aspectRatio !== undefined && value.aspectRatio.length > 0) {
      attrs.push(`aspect_ratio="${escapeXmlAttr(value.aspectRatio)}"`);
    }
    if (value.embedMarkdown !== undefined && value.embedMarkdown.length > 0) {
      attrs.push(`embed_markdown="${escapeXmlAttr(value.embedMarkdown)}"`);
    }
    return `<image_generated ${attrs.join(' ')} />`;
  }

  if (value.status === 'quota_exceeded') {
    const attrs: string[] = ['status="quota_exceeded"'];
    if (value.usedThisTurn !== undefined) {
      attrs.push(`used="${String(value.usedThisTurn)}"`);
    }
    if (value.maxPerTurn !== undefined) {
      attrs.push(`max="${String(value.maxPerTurn)}"`);
    }
    if (value.message !== undefined && value.message.length > 0) {
      attrs.push(`message="${escapeXmlAttr(value.message)}"`);
    }
    return `<image_generated ${attrs.join(' ')} />`;
  }

  const attrs: string[] = ['status="error"'];
  const code = value.code !== undefined && value.code.length > 0 ? value.code : 'IMAGE_GEN_FAILED';
  attrs.push(`code="${escapeXmlAttr(code)}"`);
  const message =
    value.message !== undefined && value.message.length > 0
      ? value.message
      : 'Image generation failed';
  attrs.push(`message="${escapeXmlAttr(message)}"`);
  return `<image_generated ${attrs.join(' ')} />`;
}
