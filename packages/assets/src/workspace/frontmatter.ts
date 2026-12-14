import { DomainError, type JsonObject } from '@virtualism/shared';
import { stringify as stringifyYaml } from 'yaml';
import { isJsonObject, parseSafeYaml } from '../classifier/yaml-loader.ts';

export interface ParsedFrontmatterMarkdown {
  readonly frontmatter: JsonObject;
  readonly body: string;
  readonly frontmatterLineCount: number;
}

const FRONTMATTER_PATTERN = /^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;

/**
 * Splits a Markdown document into its optional leading YAML frontmatter (`--- ... ---`)
 * and pure Markdown prose body using hardened YAML 1.2 parsing.
 *
 * @throws {DomainError} when YAML frontmatter is malformed or is not a plain mapping
 */
export function parseMarkdownWithFrontmatter(
  raw: string,
  pathLabel: string,
): ParsedFrontmatterMarkdown {
  const normalized = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  const match = FRONTMATTER_PATTERN.exec(normalized);
  if (match === null) {
    return {
      frontmatter: {},
      body: normalized.replace(/\r\n/g, '\n').trim(),
      frontmatterLineCount: 0,
    };
  }

  const fullPrefix = match[0];
  const yamlBlock = match[1] ?? '';
  const frontmatterLineCount = fullPrefix.split('\n').length - 1;
  const body = normalized.slice(fullPrefix.length).replace(/\r\n/g, '\n').trim();

  if (yamlBlock.trim().length === 0) {
    return {
      frontmatter: {},
      body,
      frontmatterLineCount,
    };
  }

  const parsed = parseSafeYaml(yamlBlock, pathLabel);
  if (parsed === null) {
    return {
      frontmatter: {},
      body,
      frontmatterLineCount,
    };
  }
  if (!isJsonObject(parsed)) {
    throw new DomainError(
      'INVALID_FRONTMATTER',
      `YAML frontmatter in "${pathLabel}" must be a key-value mapping`,
    );
  }
  return {
    frontmatter: parsed,
    body,
    frontmatterLineCount,
  };
}

/**
 * Serializes a structured metadata object and Markdown body into canonical frontmatter Markdown.
 */
export function serializeMarkdownWithFrontmatter(frontmatter: JsonObject, body: string): string {
  const keys = Object.keys(frontmatter).filter((key) => frontmatter[key] !== undefined);
  const cleanBody = body.replace(/\r\n/g, '\n').trimEnd();
  if (keys.length === 0) {
    return cleanBody.length > 0 ? `${cleanBody}\n` : '';
  }

  const yamlText = stringifyYaml(frontmatter, {
    indent: 2,
    lineWidth: 0,
  }).trimEnd();

  if (cleanBody.length === 0) {
    return `---\n${yamlText}\n---\n`;
  }
  return `---\n${yamlText}\n---\n\n${cleanBody}\n`;
}

/**
 * Serializes a JSON-compatible object to clean, deterministic YAML.
 */
export function serializeCleanYaml(value: JsonObject): string {
  return `${stringifyYaml(value, {
    indent: 2,
    lineWidth: 0,
  }).trimEnd()}\n`;
}
