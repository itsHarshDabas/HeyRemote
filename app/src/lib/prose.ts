// Agents are asked to answer in plain spoken sentences, but code and lists do turn up. This understands
// just those. Everything stays text, so nothing an agent writes can do anything on this phone.
export type Span = { text: string; style?: 'code' | 'strong' | 'link'; href?: string };
export type Block =
  | { kind: 'p'; spans: Span[]; title?: boolean }
  | { kind: 'li'; mark: string; spans: Span[] }
  | { kind: 'pre'; text: string };

const INLINE = /(`+)(.+?)\1|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"])/g;

export function inline(text: string): Span[] {
  const out: Span[] = [];
  let end = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > end) out.push({ text: text.slice(end, m.index) });
    end = m.index + m[0].length;
    if (m[2]) out.push({ text: m[2], style: 'code' });
    else if (m[3]) out.push({ text: m[3], style: 'strong' });
    else out.push({ text: m[4] ?? m[6], style: 'link', href: m[5] ?? m[6] });
  }
  if (end < text.length) out.push({ text: text.slice(end) });
  return out;
}

export function prose(text: string): Block[] {
  const out: Block[] = [];
  text.split(/^\s*```.*$/m).forEach((part, i) => {
    if (i % 2) {
      const code = part.replace(/^\n|\s+$/g, '');
      if (code) out.push({ kind: 'pre', text: code });
      return;
    }
    for (const block of part.split(/\n\s*\n/)) {
      let lines: string[] = [];
      const flush = () => {
        if (lines.length) out.push({ kind: 'p', spans: inline(lines.join('\n')) });
        lines = [];
      };
      for (const line of block.split('\n')) {
        const item = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.*)/);
        const title = line.match(/^#{1,6}\s+(.*)/);
        if (item) {
          flush();
          out.push({ kind: 'li', mark: item[1] ? '•' : `${item[2]}.`, spans: inline(item[3]) });
        } else if (title) {
          flush();
          out.push({ kind: 'p', title: true, spans: inline(title[1]) });
        } else if (line.trim()) lines.push(line);
      }
      flush();
    }
  });
  return out;
}

/** The same text without its marks, for a one-line preview. */
export const plain = (text: string) =>
  text.replace(/^\s*```.*$/gm, '').replace(/^\s*[-*+]\s+|\*\*|`+|^#{1,6}\s+/gm, '').replace(/\s+/g, ' ').trim();
