import { describe, expect, it } from 'vitest';
import { createEmptyProject, HTML_OVERRIDE_MAX, htmlFingerprint, projectDocumentSchema } from './index';

describe('htmlFingerprint', () => {
  it('é estável e tem 16 hexadecimais', () => {
    const h = htmlFingerprint('<html><body>oi</body></html>');
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(htmlFingerprint('<html><body>oi</body></html>')).toBe(h);
  });

  it('muda quando o conteúdo muda', () => {
    expect(htmlFingerprint('<p>a</p>')).not.toBe(htmlFingerprint('<p>b</p>'));
  });

  it('ignora o <title>', () => {
    expect(htmlFingerprint('<title>um</title><p>a</p>')).toBe(htmlFingerprint('<title>dois</title><p>a</p>'));
  });
});

describe('htmlOverride no documento', () => {
  const base = () => createEmptyProject({ kind: 'basic', formatId: 'billboard' });

  it('é opcional', () => {
    expect(projectDocumentSchema.safeParse(base()).success).toBe(true);
  });

  it('aceita html e baseHash', () => {
    const doc = { ...base(), htmlOverride: { html: '<html></html>', baseHash: 'abc' } };
    expect(projectDocumentSchema.safeParse(doc).success).toBe(true);
  });

  it('recusa html vazio e acima do limite', () => {
    expect(projectDocumentSchema.safeParse({ ...base(), htmlOverride: { html: '', baseHash: 'a' } }).success).toBe(false);
    expect(
      projectDocumentSchema.safeParse({ ...base(), htmlOverride: { html: 'x'.repeat(HTML_OVERRIDE_MAX + 1), baseHash: 'a' } }).success,
    ).toBe(false);
  });
});
