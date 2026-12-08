import { DomainError } from '@virtualism/shared';

export const MAX_SVG_BYTES = 8 * 1024 * 1024;
export const MAX_SVG_DEPTH = 64;
export const MAX_SVG_ELEMENTS = 10_000;

const BLOCKED_ELEMENTS: ReadonlySet<string> = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'audio',
  'video',
  'canvas',
  'frame',
  'frameset',
  'meta',
  'link',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'handler',
  'listener',
]);

const SMIL_ELEMENTS: ReadonlySet<string> = new Set([
  'animate',
  'animatemotion',
  'animatetransform',
  'animatecolor',
  'set',
  'discard',
]);

const LINK_ATTRIBUTES: ReadonlySet<string> = new Set([
  'href',
  'xlink:href',
  'src',
  'action',
  'formaction',
  'poster',
  'background',
  'cite',
  'data',
]);

const PAINT_URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  'fill',
  'stroke',
  'filter',
  'clip-path',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
  'cursor',
]);

const SAFE_FRAGMENT_ID_PATTERN = /^#[A-Za-z_][A-Za-z0-9._:-]*$/;
const SAFE_DATA_IMAGE_URI_PATTERN = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const ALLOWED_XMLNS_URIS: ReadonlySet<string> = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
]);

interface XmlAttr {
  readonly name: string;
  readonly value: string;
}

type XmlNode =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'element';
      readonly tagName: string;
      readonly attrs: readonly XmlAttr[];
      readonly children: readonly XmlNode[];
    };

export interface SvgSanitizeResult {
  readonly sanitizedSvg: string;
  readonly strippedItems: readonly string[];
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(
    /&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|(lt|gt|amp|quot|apos));/g,
    (full, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }
      if (dec !== undefined) {
        const cp = Number.parseInt(dec, 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }
      switch (named) {
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default:
          return full;
      }
    },
  );
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function localNameOf(tagOrAttr: string): string {
  const colon = tagOrAttr.indexOf(':');
  return (colon >= 0 ? tagOrAttr.slice(colon + 1) : tagOrAttr).toLowerCase();
}

function decodeCssEscapes(css: string): string {
  // Strip CSS comments first, then decode \hex escapes and escaped characters so obfuscated
  // `@\69mport` or `j\61vascript:` cannot evade inspection.
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return withoutComments.replace(
    /\\([0-9a-fA-F]{1,6})\s?|\\(.)/g,
    (_full, hex: string | undefined, literal: string | undefined) => {
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }
      return literal ?? '';
    },
  );
}

function isSafeCssText(rawCss: string): boolean {
  const normalized = decodeCssEscapes(rawCss);
  if (/@import\b/i.test(normalized)) {
    return false;
  }
  if (/\b(?:javascript|vbscript|livescript)\s*:/i.test(normalized)) {
    return false;
  }
  if (/\bexpression\s*\(/i.test(normalized) || /-moz-binding\s*:/i.test(normalized)) {
    return false;
  }
  if (/\bbehavior\s*:/i.test(normalized)) {
    return false;
  }

  // Every url(...) reference in CSS must be a pure internal fragment `url(#safeId)`
  const urlRegex = /url\s*\(([^)]*)\)/gi;
  let match = urlRegex.exec(normalized);
  while (match !== null) {
    const inner = (match[1] ?? '')
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .trim();
    if (!SAFE_FRAGMENT_ID_PATTERN.test(inner)) {
      return false;
    }
    match = urlRegex.exec(normalized);
  }
  return true;
}

function normalizeUrlSchemeInput(rawValue: string): string {
  // Strip ASCII control characters and whitespace (<= 0x20) to defeat `java\tscript:` tricks
  let out = '';
  for (let i = 0; i < rawValue.length; i += 1) {
    if (rawValue.charCodeAt(i) > 0x20) {
      out += rawValue[i] ?? '';
    }
  }
  return out;
}

function isSafeLinkHref(rawValue: string): boolean {
  const trimmed = rawValue.trim();
  if (SAFE_FRAGMENT_ID_PATTERN.test(trimmed)) {
    return true;
  }
  const compact = normalizeUrlSchemeInput(trimmed);
  if (compact.length === 0) {
    return false;
  }
  if (SAFE_DATA_IMAGE_URI_PATTERN.test(trimmed)) {
    return true;
  }
  // Reject javascript:, vbscript:, data: (other than safe raster base64), external http(s):, file:, //
  return false;
}

function isSafePaintUrlValue(rawValue: string): boolean {
  const normalized = decodeCssEscapes(rawValue);
  if (/\b(?:javascript|vbscript)\s*:/i.test(normalized)) {
    return false;
  }
  const urlRegex = /url\s*\(([^)]*)\)/gi;
  let match = urlRegex.exec(normalized);
  while (match !== null) {
    const inner = (match[1] ?? '')
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .trim();
    if (!SAFE_FRAGMENT_ID_PATTERN.test(inner)) {
      return false;
    }
    match = urlRegex.exec(normalized);
  }
  return true;
}

function isXmlNameStartChar(ch: string): boolean {
  return /[A-Za-z_:]/.test(ch);
}

function isXmlNameChar(ch: string): boolean {
  return /[A-Za-z0-9._:-]/.test(ch);
}

/**
 * Strict, non-regex recursive-descent XML parser tailored for SVG sanitization.
 * Immediately rejects DTD / ENTITY declarations (XXE) and enforces depth & node caps.
 */
class StrictSvgParser {
  private pos = 0;
  private elementCount = 0;

  constructor(private readonly input: string) {}

  parseRoot(): XmlNode & { readonly kind: 'element' } {
    this.skipBom();
    this.skipProlog();

    const root = this.parseElement(0);
    if (root === undefined) {
      throw new DomainError('SVG_MALFORMED', 'SVG document does not contain a root element');
    }
    this.skipTrailing();

    if (localNameOf(root.tagName) !== 'svg') {
      throw new DomainError(
        'SVG_MALFORMED',
        `SVG root element must be <svg>, got <${root.tagName}>`,
      );
    }
    return root;
  }

  private skipBom(): void {
    if (this.input.charCodeAt(this.pos) === 0xfeff) {
      this.pos += 1;
    }
  }

  private skipWhitespace(): void {
    while (this.pos < this.input.length && /\s/.test(this.input[this.pos] ?? '')) {
      this.pos += 1;
    }
  }

  private skipProlog(): void {
    while (this.pos < this.input.length) {
      this.skipWhitespace();
      if (this.input.startsWith('<!--', this.pos)) {
        this.consumeComment();
        continue;
      }
      if (this.input.startsWith('<?', this.pos)) {
        this.consumeProcessingInstruction();
        continue;
      }
      if (this.input.startsWith('<!', this.pos)) {
        this.rejectDoctypeOrDeclaration();
      }
      break;
    }
  }

  private skipTrailing(): void {
    while (this.pos < this.input.length) {
      this.skipWhitespace();
      if (this.pos >= this.input.length) {
        return;
      }
      if (this.input.startsWith('<!--', this.pos)) {
        this.consumeComment();
        continue;
      }
      if (this.input.startsWith('<?', this.pos)) {
        this.consumeProcessingInstruction();
        continue;
      }
      throw new DomainError(
        'SVG_MALFORMED',
        `Unexpected trailing content after </svg> at offset ${this.pos}`,
      );
    }
  }

  private consumeComment(): void {
    const end = this.input.indexOf('-->', this.pos + 4);
    if (end < 0) {
      throw new DomainError('SVG_MALFORMED', 'Unterminated XML comment in SVG');
    }
    this.pos = end + 3;
  }

  private consumeProcessingInstruction(): void {
    const end = this.input.indexOf('?>', this.pos + 2);
    if (end < 0) {
      throw new DomainError('SVG_MALFORMED', 'Unterminated XML processing instruction in SVG');
    }
    const target = this.input.slice(this.pos + 2, end).trimStart();
    if (/^xml-stylesheet\b/i.test(target)) {
      throw new DomainError(
        'SVG_XXE_FORBIDDEN',
        'Processing instruction <?xml-stylesheet?> is forbidden in SVG',
      );
    }
    this.pos = end + 2;
  }

  private rejectDoctypeOrDeclaration(): never {
    const snippet = this.input.slice(this.pos, this.pos + 32).toUpperCase();
    if (
      snippet.startsWith('<!DOCTYPE') ||
      snippet.startsWith('<!ENTITY') ||
      snippet.startsWith('<!ELEMENT') ||
      snippet.startsWith('<!ATTLIST') ||
      snippet.startsWith('<!NOTATION')
    ) {
      throw new DomainError(
        'SVG_XXE_FORBIDDEN',
        'DTD/ENTITY declarations (<!DOCTYPE / <!ENTITY) are strictly forbidden in SVG',
      );
    }
    throw new DomainError('SVG_MALFORMED', `Disallowed XML declaration at offset ${this.pos}`);
  }

  private readName(): string {
    const start = this.pos;
    const first = this.input[this.pos];
    if (first === undefined || !isXmlNameStartChar(first)) {
      throw new DomainError('SVG_MALFORMED', `Expected XML name at offset ${this.pos}`);
    }
    this.pos += 1;
    while (this.pos < this.input.length && isXmlNameChar(this.input[this.pos] ?? '')) {
      this.pos += 1;
    }
    return this.input.slice(start, this.pos);
  }

  private parseAttributes(): readonly XmlAttr[] {
    const attrs: XmlAttr[] = [];
    const seen = new Set<string>();

    while (this.pos < this.input.length) {
      this.skipWhitespace();
      const ch = this.input[this.pos];
      if (ch === undefined || ch === '>' || ch === '/') {
        break;
      }
      const name = this.readName();
      this.skipWhitespace();
      if (this.input[this.pos] !== '=') {
        throw new DomainError(
          'SVG_MALFORMED',
          `Expected "=" after attribute "${name}" at offset ${this.pos}`,
        );
      }
      this.pos += 1;
      this.skipWhitespace();

      const quote = this.input[this.pos];
      if (quote !== '"' && quote !== "'") {
        throw new DomainError(
          'SVG_MALFORMED',
          `Expected quoted value for attribute "${name}" at offset ${this.pos}`,
        );
      }
      this.pos += 1;
      const valueStart = this.pos;
      const quoteEnd = this.input.indexOf(quote, valueStart);
      if (quoteEnd < 0) {
        throw new DomainError('SVG_MALFORMED', `Unterminated attribute "${name}"`);
      }
      const rawValue = this.input.slice(valueStart, quoteEnd);
      this.pos = quoteEnd + 1;

      const lower = name.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        attrs.push({ name, value: decodeXmlEntities(rawValue) });
      }
    }

    return attrs;
  }

  private parseElement(depth: number): (XmlNode & { readonly kind: 'element' }) | undefined {
    if (depth > MAX_SVG_DEPTH) {
      throw new DomainError('SVG_LIMIT_EXCEEDED', `SVG nesting exceeds depth ${MAX_SVG_DEPTH}`);
    }
    if (this.input[this.pos] !== '<') {
      return undefined;
    }
    this.pos += 1;
    const tagName = this.readName();
    this.elementCount += 1;
    if (this.elementCount > MAX_SVG_ELEMENTS) {
      throw new DomainError('SVG_LIMIT_EXCEEDED', `SVG element count exceeds ${MAX_SVG_ELEMENTS}`);
    }

    const attrs = this.parseAttributes();
    this.skipWhitespace();

    if (this.input.startsWith('/>', this.pos)) {
      this.pos += 2;
      return { kind: 'element', tagName, attrs, children: [] };
    }
    if (this.input[this.pos] !== '>') {
      throw new DomainError('SVG_MALFORMED', `Expected ">" closing <${tagName}>`);
    }
    this.pos += 1;

    const children: XmlNode[] = [];
    while (this.pos < this.input.length) {
      if (this.input.startsWith('</', this.pos)) {
        this.pos += 2;
        const closeName = this.readName();
        this.skipWhitespace();
        if (this.input[this.pos] !== '>') {
          throw new DomainError('SVG_MALFORMED', `Expected ">" closing </${closeName}>`);
        }
        this.pos += 1;
        if (closeName !== tagName) {
          throw new DomainError(
            'SVG_MALFORMED',
            `Mismatched closing tag </${closeName}> for <${tagName}>`,
          );
        }
        return { kind: 'element', tagName, attrs, children };
      }

      if (this.input.startsWith('<!--', this.pos)) {
        this.consumeComment();
        continue;
      }

      if (this.input.startsWith('<![CDATA[', this.pos)) {
        const endCdata = this.input.indexOf(']]>', this.pos + 9);
        if (endCdata < 0) {
          throw new DomainError('SVG_MALFORMED', 'Unterminated CDATA section in SVG');
        }
        const cdataText = this.input.slice(this.pos + 9, endCdata);
        this.pos = endCdata + 3;
        if (cdataText.length > 0) {
          children.push({ kind: 'text', text: cdataText });
        }
        continue;
      }

      if (this.input.startsWith('<?', this.pos)) {
        this.consumeProcessingInstruction();
        continue;
      }

      if (this.input.startsWith('<!', this.pos)) {
        this.rejectDoctypeOrDeclaration();
      }

      if (this.input[this.pos] === '<') {
        const child = this.parseElement(depth + 1);
        if (child !== undefined) {
          children.push(child);
        }
        continue;
      }

      const nextTag = this.input.indexOf('<', this.pos);
      const end = nextTag < 0 ? this.input.length : nextTag;
      const rawText = this.input.slice(this.pos, end);
      this.pos = end;
      if (rawText.length > 0) {
        children.push({ kind: 'text', text: decodeXmlEntities(rawText) });
      }
    }

    throw new DomainError('SVG_MALFORMED', `Unclosed tag <${tagName}>`);
  }
}

function collectTextContent(children: readonly XmlNode[]): string {
  let out = '';
  for (const child of children) {
    if (child.kind === 'text') {
      out += child.text;
    } else {
      out += collectTextContent(child.children);
    }
  }
  return out;
}

function isDangerousSmilElement(attrs: readonly XmlAttr[]): boolean {
  for (const attr of attrs) {
    const lowerName = attr.name.toLowerCase();
    const local = localNameOf(lowerName);
    if (local === 'attributename') {
      const target = localNameOf(attr.value.trim());
      if (target === 'href' || target === 'src' || target === 'style' || target.startsWith('on')) {
        return true;
      }
    }
    if (
      local === 'href' ||
      local === 'values' ||
      local === 'from' ||
      local === 'to' ||
      local === 'by'
    ) {
      const normalized = decodeCssEscapes(attr.value);
      if (/\b(?:javascript|vbscript)\s*:/i.test(normalized)) {
        return true;
      }
      if (local === 'href' && !isSafeLinkHref(attr.value)) {
        return true;
      }
    }
  }
  return false;
}

function sanitizeNode(node: XmlNode, strippedItems: string[]): XmlNode | undefined {
  if (node.kind === 'text') {
    return node;
  }

  const localTag = localNameOf(node.tagName);
  if (BLOCKED_ELEMENTS.has(localTag)) {
    strippedItems.push(`element:${localTag}`);
    return undefined;
  }

  if (localTag === 'use') {
    for (const attr of node.attrs) {
      const lower = attr.name.toLowerCase();
      if (lower === 'href' || lower === 'xlink:href') {
        if (!SAFE_FRAGMENT_ID_PATTERN.test(attr.value.trim())) {
          strippedItems.push('element:use-external');
          return undefined;
        }
      }
    }
  }

  if (SMIL_ELEMENTS.has(localTag) && isDangerousSmilElement(node.attrs)) {
    strippedItems.push(`element:smil-${localTag}`);
    return undefined;
  }

  if (localTag === 'style') {
    const cssText = collectTextContent(node.children);
    if (!isSafeCssText(cssText)) {
      strippedItems.push('element:style-unsafe');
      return undefined;
    }
  }

  const cleanAttrs: XmlAttr[] = [];
  for (const attr of node.attrs) {
    const lower = attr.name.toLowerCase();
    const localAttr = localNameOf(lower);

    if (localAttr.startsWith('on')) {
      strippedItems.push(`attr:${lower}`);
      continue;
    }

    if (lower === 'xmlns' || lower.startsWith('xmlns:')) {
      if (!ALLOWED_XMLNS_URIS.has(attr.value.trim())) {
        strippedItems.push(`attr:${lower}`);
        continue;
      }
      cleanAttrs.push(attr);
      continue;
    }

    if (lower === 'style') {
      if (!isSafeCssText(attr.value)) {
        strippedItems.push('attr:style-unsafe');
        continue;
      }
      cleanAttrs.push(attr);
      continue;
    }

    if (LINK_ATTRIBUTES.has(lower) || LINK_ATTRIBUTES.has(localAttr)) {
      if (!isSafeLinkHref(attr.value)) {
        strippedItems.push(`attr:${lower}-unsafe`);
        continue;
      }
      cleanAttrs.push(attr);
      continue;
    }

    if (PAINT_URL_ATTRIBUTES.has(localAttr)) {
      if (!isSafePaintUrlValue(attr.value)) {
        strippedItems.push(`attr:${lower}-unsafe`);
        continue;
      }
      cleanAttrs.push(attr);
      continue;
    }

    cleanAttrs.push(attr);
  }

  const cleanChildren: XmlNode[] = [];
  for (const child of node.children) {
    const sanitized = sanitizeNode(child, strippedItems);
    if (sanitized !== undefined) {
      cleanChildren.push(sanitized);
    }
  }

  return {
    kind: 'element',
    tagName: node.tagName,
    attrs: cleanAttrs,
    children: cleanChildren,
  };
}

function serializeXmlNode(node: XmlNode): string {
  if (node.kind === 'text') {
    return escapeXmlText(node.text);
  }
  const attrParts = node.attrs.map((attr) => ` ${attr.name}="${escapeXmlAttr(attr.value)}"`);
  if (node.children.length === 0) {
    return `<${node.tagName}${attrParts.join('')}/>`;
  }
  const inner = node.children.map(serializeXmlNode).join('');
  return `<${node.tagName}${attrParts.join('')}>${inner}</${node.tagName}>`;
}

/**
 * Strictly sanitizes an SVG document against XXE and XSS attacks.
 * @throws {DomainError} `SVG_XXE_FORBIDDEN` | `SVG_MALFORMED` | `SVG_LIMIT_EXCEEDED`
 */
export function sanitizeSvg(rawSvg: string): SvgSanitizeResult {
  if (Buffer.byteLength(rawSvg, 'utf8') > MAX_SVG_BYTES) {
    throw new DomainError(
      'SVG_LIMIT_EXCEEDED',
      `SVG document exceeds maximum size of ${MAX_SVG_BYTES} bytes`,
    );
  }
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(rawSvg)) {
    throw new DomainError(
      'SVG_XXE_FORBIDDEN',
      'DTD/ENTITY declarations (<!DOCTYPE / <!ENTITY) are strictly forbidden in SVG',
    );
  }

  const parser = new StrictSvgParser(rawSvg);
  const ast = parser.parseRoot();
  const strippedItems: string[] = [];
  const sanitizedRoot = sanitizeNode(ast, strippedItems);
  if (sanitizedRoot === undefined || sanitizedRoot.kind !== 'element') {
    throw new DomainError('SVG_MALFORMED', 'Sanitized SVG has no valid <svg> root');
  }

  return {
    sanitizedSvg: serializeXmlNode(sanitizedRoot),
    strippedItems,
  };
}

/**
 * UTF-8 convenience wrapper for sanitizing raw SVG bytes prior to CAS ingestion.
 */
export function sanitizeSvgBytes(rawBytes: Uint8Array): {
  readonly bytes: Uint8Array;
  readonly strippedItems: readonly string[];
} {
  const decoded = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  const { sanitizedSvg, strippedItems } = sanitizeSvg(decoded);
  return {
    bytes: new TextEncoder().encode(sanitizedSvg),
    strippedItems,
  };
}
