// Guides are written as plain text with a few marks: **bold**, *slanted*, 1. steps and - points. Never as HTML.
import { h } from './dom.js';

const inline = (t) => t.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/).filter(Boolean).map((p) => (/^\*\*[^*]+\*\*$/.test(p) ? h('b', {}, p.slice(2, -2)) : /^\*[^*]+\*$/.test(p) ? h('em', {}, p.slice(1, -1)) : p));
export function rich(text) {
  const out = []; let list = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(?:(\d+)[.)]|[-•*])\s+(.*)$/.exec(line);
    if (m) { const tag = m[1] ? 'ol' : 'ul'; if (list?.tagName !== tag.toUpperCase()) out.push(list = h(tag)); list.append(h('li', {}, inline(m[2]))); continue; }
    if (!line.trim()) { list = null; out.push(null); continue; }
    list = null; const last = out.at(-1); if (last?.tagName === 'P') last.append(h('br'), ...inline(line)); else out.push(h('p', {}, inline(line)));
  }
  return h('div.rich', {}, out.filter(Boolean));
}
