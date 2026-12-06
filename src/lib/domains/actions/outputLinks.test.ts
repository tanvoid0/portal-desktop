import { describe, expect, it } from 'vitest';
import { linkifyLocalUrls, OutputLinkifier, type OutputSegment } from './outputLinks';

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
});

describe('OutputLinkifier', () => {
  it('gives the same segments as scanning the whole buffer, chunk by chunk', () => {
    const chunks = [
      'starting\n',
      'ready on http://loc',
      'alhost:5187\n',
      'second http://127.0.0.1:9',
      '000/ and http://localhost:1',
      '\ndone',
    ];
    const linkifier = new OutputLinkifier();
    let buffer = '';
    for (const chunk of chunks) {
      buffer += chunk;
      expect(linkifier.update(buffer)).toEqual(linkifyLocalUrls(buffer));
    }
  });

  it('scans only what is new: finished lines are not looked at again', () => {
    const scanned: string[] = [];
    const linkifier = new OutputLinkifier((text) => {
      scanned.push(text);
      return linkifyLocalUrls(text);
    });
    const first = linkifier.update('a http://localhost:1\nb http://localhost:2\nc');
    expect(links(first)).toEqual(['http://localhost:1/', 'http://localhost:2/']);
    expect(scanned).toEqual(['a http://localhost:1\nb http://localhost:2\n', 'c']);

    scanned.length = 0;
    const second = linkifier.update(
      'a http://localhost:1\nb http://localhost:2\nc http://localhost:3\nd'
    );
    expect(links(second)).toEqual([
      'http://localhost:1/',
      'http://localhost:2/',
      'http://localhost:3/',
    ]);
    expect(scanned).toEqual(['c http://localhost:3\n', 'd']);

    scanned.length = 0;
    linkifier.update('a http://localhost:1\nb http://localhost:2\nc http://localhost:3\nd.');
    expect(scanned).toEqual(['d.']);
  });

  it('follows a redrawn last line, which is not settled until its newline arrives', () => {
    const linkifier = new OutputLinkifier();
    expect(links(linkifier.update('building http://localhost:5'))).toEqual(['http://localhost:5/']);
    expect(links(linkifier.update('ready http://localhost:5173/'))).toEqual([
      'http://localhost:5173/',
    ]);
  });

  it('starts over when the buffer is not an extension of the last one', () => {
    const linkifier = new OutputLinkifier();
    linkifier.update('run one http://localhost:1/\nmore\n');
    expect(linkifier.update('other run\n')).toEqual([{ text: 'other run\n' }]);
    expect(linkifier.update('')).toEqual([]);
  });
});
