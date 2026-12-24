// Finds imports that point at nothing, names imported but never used, and h() calls that forgot their attributes.
import fs from 'node:fs'; import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../web/js'), files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js')); let bad = 0;
for (const f of files) {
  const full = path.join(root, f), src = fs.readFileSync(full, 'utf8');
  for (const m of src.matchAll(/\bh\('[^']+', ?(?=h\(|\[|\.\.\.|'|`)/g)) { console.log(`${f}:${src.slice(0, m.index).split('\n').length}: ${m[0]} needs {} before its content`); bad++; }
  for (const m of src.matchAll(/import \{([^}]+)\} from '([^']+)'/g)) {
    const to = path.resolve(path.dirname(full), m[2]), other = fs.readFileSync(to, 'utf8'), rest = src.replace(m[0], '');
    for (const n of m[1].split(',').map((x) => x.trim()).filter(Boolean)) {
      if (!new RegExp(`export (async )?(const|let|function|class) \\${n[0] === '$' ? '$' : n}\\b|export const \\$ `.replace('\\' + n, n)).test(other)) { console.log(`${f}: ${m[2]} has no ${n}`); bad++; }
      if (!rest.includes(n === '$' ? '$(' : n) ) { console.log(`${f}: ${n} is imported but not used`); bad++; }
    }
  }
}
process.exit(bad ? 1 : 0);
