import { describe, expect, it } from 'vitest';
import { linkifyLocalUrls, type OutputSegment } from './outputLinks';

const links = (segments: OutputSegment[]) => segments.filter((s) => s.href).map((s) => s.href);
const joined = (segments: OutputSegment[]) => segments.map((s) => s.text).join('');

describe('linkifyLocalUrls', () => {
  it('links the dev server address a script prints', () => {
    expect(linkifyLocalUrls('QA app ready on http://localhost:5187')).toEqual([
      { text: 'QA app ready on ' },
      { text: 'http://localhost:5187', href: 'http://localhost:5187/' },
    ]);
  });

  it('links localhost, 127.0.0.1 and [::1] over http and https, with a path', () => {
    const text = [
      '  Local:   http://localhost:5173/',
      '  Other:   https://127.0.0.1:8443/app?x=1#top',
      '  v6:      http://[::1]:3000',
    ].join('\n');
    expect(links(linkifyLocalUrls(text))).toEqual([
      'http://localhost:5173/',
      'https://127.0.0.1:8443/app?x=1#top',
      'http://[::1]:3000/',
    ]);
  });

  it('leaves the text exactly as it was', () => {
    const text = 'a  http://localhost:1/x\tb\n\n  (http://localhost:2) c';
    expect(joined(linkifyLocalUrls(text))).toBe(text);
  });

  it('keeps sentence punctuation and wrapping brackets out of the link', () => {
    expect(
      links(linkifyLocalUrls('open http://localhost:3000/, then (http://localhost:4000/).'))
    ).toEqual(['http://localhost:3000/', 'http://localhost:4000/']);
    expect(linkifyLocalUrls('go to http://localhost:3000.')).toEqual([
      { text: 'go to ' },
      { text: 'http://localhost:3000', href: 'http://localhost:3000/' },
      { text: '.' },
    ]);
  });

  it('does not link other hosts, look-alikes, other schemes or credentials', () => {
    const text = [
      'https://example.com/docs',
      'http://localhost.evil.test:3000/',
      'http://localhost@evil.test/',
      'http://user:pw@localhost:3000/',
      'http://evil.test/?next=http://localhost:3000/',
      'ftp://localhost/file',
      'http://192.168.1.20:5173/',
      'http://localhost:99999/',
    ].join('\n');
    expect(links(linkifyLocalUrls(text))).toEqual([]);
  });

  it('does not treat markup in the output as markup', () => {
    const [plain] = linkifyLocalUrls('<img src=x onerror=alert(1)> & <b>hi</b>');
    expect(plain).toEqual({ text: '<img src=x onerror=alert(1)> & <b>hi</b>' });
  });

  it('returns nothing for empty text', () => {
    expect(linkifyLocalUrls('')).toEqual([]);
  });

  it('links a URL at the end of a final line that has no newline', () => {
    expect(linkifyLocalUrls('building...\nready on http://localhost:5187')).toEqual([
      { text: 'building...\nready on ' },
      { text: 'http://localhost:5187', href: 'http://localhost:5187/' },
    ]);
  });
});
