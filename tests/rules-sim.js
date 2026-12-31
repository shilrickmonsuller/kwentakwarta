/* A small stand-in for Firestore's rules engine, for tests only. It reads firestore.rules and answers allow or deny. */
(function (root) {
  function lex(src) {
    const out = [], re = /\s+|\/\/[^\n]*|(\/(?:[A-Za-z_]\w*|\$\([^()]*(?:\([^()]*\)[^()]*)*\))(?:\/(?:[A-Za-z_]\w*|\$\([^()]*(?:\([^()]*\)[^()]*)*\)))+)|('(?:[^'\\]|\\.)*')|(\d+)|([A-Za-z_]\w*)|(&&|\|\||==|!=|<=|>=|[-+*%<>!?:.,;(){}\[\]=\/])/gy;
    let m; re.lastIndex = 0;
    while (re.lastIndex < src.length) { const at = re.lastIndex; m = re.exec(src); if (!m) throw Error('lex at ' + src.slice(at, at + 40)); const k = ['path', 'str', 'num', 'id', 'op'][[1, 2, 3, 4, 5].findIndex((i) => m[i] !== undefined)]; if (k) out.push({ k, v: m[0] }); }
    return out;
  }
  function parse(src) {
    src = src.replace(/rules_version[^\n]*/, '').replace(/match\s+((?:\/[\w{}=*]+)+)\s*\{/g, (_, p) => "match '" + p + "' {");
    const t = lex(src); let i = 0; const peek = () => t[i] || {}, eat = (v) => { if (v && peek().v !== v) throw Error('want ' + v + ' got ' + peek().v + ' near ' + t.slice(i - 5, i + 5).map((x) => x.v).join(' ')); return t[i++]; };
    const PREC = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, in: 4, is: 4, '+': 5, '-': 5, '*': 6 };
    function unary() {
      const x = eat(); let n;
      if (x.v === '!') return { t: 'not', a: unary() };
      if (x.k === 'str') n = { t: 'lit', v: x.v.slice(1, -1) }; else if (x.k === 'num') n = { t: 'lit', v: Number(x.v) };
      else if (x.k === 'path') n = { t: 'path', parts: x.v.slice(1).split(/\/(?![^(]*\))/).map((p) => (p.startsWith('$(') ? sub(p.slice(2, -1)) : { t: 'lit', v: p })) };
      else if (x.v === '(') { n = expr(0); eat(')'); } else if (x.v === '[') { const l = []; while (peek().v !== ']') { l.push(expr(0)); if (peek().v === ',') eat(); } eat(']'); n = { t: 'list', l }; }
      else if (x.k === 'id') n = ['true', 'false', 'null'].includes(x.v) ? { t: 'lit', v: { true: true, false: false, null: null }[x.v] } : { t: 'id', v: x.v }; else throw Error('bad ' + x.v);
      for (;;) { if (peek().v === '.') { eat(); n = { t: 'get', o: n, k: eat().v }; } else if (peek().v === '[') { eat(); const k = expr(0); eat(']'); n = { t: 'idx', o: n, k }; } else if (peek().v === '(') { eat(); const a = []; while (peek().v !== ')') { a.push(expr(0)); if (peek().v === ',') eat(); } eat(')'); n = { t: 'call', f: n, a }; } else return n; }
    }
    function expr(min) { let l = unary(); while (PREC[peek().v] > min) { const op = eat().v; l = { t: 'bin', op, l, r: op === 'is' ? { t: 'lit', v: eat().v } : expr(PREC[op]) }; } if (min === 0 && peek().v === '?') { eat(); const a = expr(0); eat(':'); l = { t: 'tern', c: l, a, b: expr(0) }; } return l; }
    function sub(s) { const p = parseExpr(s); return p; }
    function parseExpr(s) { const save = [t.splice(0), i]; t.push(...lex(s)); i = 0; const e = expr(0); t.splice(0, t.length, ...save[0]); i = save[1]; return e; }
    function block() {
      const b = { fns: {}, allow: [], kids: [] };
      while (peek().v !== '}') {
        const k = eat().v;
        if (k === 'match') { const p = eat().v.slice(1, -1); eat('{'); const c = block(); c.path = p.slice(1).split('/'); b.kids.push(c); eat('}'); }
        else if (k === 'function') { const n = eat().v, ps = []; eat('('); while (peek().v !== ')') { ps.push(eat().v); if (peek().v === ',') eat(); } eat(')'); eat('{'); eat('return'); const e = expr(0); eat(';'); eat('}'); b.fns[n] = { ps, e }; }
        else if (k === 'allow') { const ops = []; do ops.push(eat().v); while (peek().v === ',' && eat()); let e = { t: 'lit', v: true }; if (peek().v === ':') { eat(); eat('if'); e = expr(0); } eat(';'); b.allow.push({ ops, e }); } else throw Error('unknown ' + k);
      }
      return b;
    }
    eat('service'); eat('cloud'); eat('.'); eat('firestore'); eat('{'); const r = block(); eat('}'); return r;
  }
  const eq = (a, b) => { if (a === b) return true; if (typeof a !== typeof b || !a || !b || typeof a !== 'object') return false; const x = Object.keys(a), y = Object.keys(b); return Array.isArray(a) === Array.isArray(b) && x.length === y.length && x.every((k) => k in b && eq(a[k], b[k])); };
  class Err extends Error {}
  const own = (o, k) => { if (o === null || typeof o !== 'object' || !Object.hasOwn(o, k)) throw new Err('no ' + k); return o[k]; };
  function ev(n, s) {
    switch (n.t) {
      case 'lit': return n.v; case 'list': return n.l.map((x) => ev(x, s)); case 'not': { const v = ev(n.a, s); if (typeof v !== 'boolean') throw new Err('not'); return !v; }
      case 'path': return n.parts.map((p) => ev(p, s)).join('/'); case 'tern': return ev(ev(n.c, s) ? n.a : n.b, s);
      case 'id': if (n.v in s.vars) return s.vars[n.v]; throw new Err('unknown name ' + n.v);
      case 'get': return own(ev(n.o, s), n.k); case 'idx': return own(ev(n.o, s), ev(n.k, s));
      case 'bin': {
        const { op } = n;
        if (op === '&&' || op === '||') { const stopOn = op === '||'; let l, e1; try { l = ev(n.l, s); } catch (e) { e1 = e; } if (l === stopOn) return l; const r = ev(n.r, s); if (r === stopOn) return r; if (e1) throw e1; return r; }
        const l = ev(n.l, s), r = ev(n.r, s);
        if (op === 'is') return { string: typeof l === 'string', int: Number.isInteger(l), number: typeof l === 'number', list: Array.isArray(l), map: !!l && typeof l === 'object' && !Array.isArray(l), bool: typeof l === 'boolean' }[r];
        if (op === 'in') return Array.isArray(r) ? r.some((x) => eq(x, l)) : Object.hasOwn(r, l);
        if (op === '==') return eq(l, r); if (op === '!=') return !eq(l, r); if (typeof l !== typeof r) throw new Err('types ' + op);
        return { '+': () => l + r, '-': () => l - r, '*': () => l * r, '<': () => l < r, '>': () => l > r, '<=': () => l <= r, '>=': () => l >= r }[op]();
      }
      case 'call': {
        const a = n.a.map((x) => () => ev(x, s));
        if (n.f.t === 'id') {
          const name = n.f.v, clean = (p) => p.replace(/^databases\/[^/]+\/documents\//, '');
          if (['get', 'exists', 'getAfter', 'existsAfter'].includes(name)) { const db = name.endsWith('After') ? s.after : s.db, p = clean(a[0]()); if (name.startsWith('exists')) return db.has(p); if (!db.has(p)) throw new Err('missing ' + p); return { data: db.get(p) }; }
          for (let sc = s; sc; sc = sc.up) if (sc.fns && Object.hasOwn(sc.fns, name)) { const f = sc.fns[name]; return ev(f.e, { ...s, fns: sc.fns, up: sc.up, vars: { ...sc.vars, ...Object.fromEntries(f.ps.map((p, i) => [p, a[i]()])) } }); }
          throw new Err('no function ' + name);
        }
        const o = ev(n.f.o, s), k = n.f.k, v = a.map((f) => f());
        if (typeof o === 'string') { if (k === 'size') return o.length; if (k === 'lower') return o.toLowerCase(); if (k === 'matches') return new RegExp('^(?:' + v[0] + ')$').test(o); }
        if (Array.isArray(o)) { const H = (x, l) => l.some((y) => eq(x, y)); if (k === 'size') return o.length; if (k === 'hasOnly') return o.every((x) => H(x, v[0])); if (k === 'hasAll') return v[0].every((x) => H(x, o)); if (k === 'concat') return [...o, ...v[0]]; if (k === 'removeAll') return o.filter((x) => !H(x, v[0])); }
        else if (o && typeof o === 'object') { if (k === 'keys') return Object.keys(o); if (k === 'size') return Object.keys(o).length; if (k === 'diff') return { __d: [...new Set([...Object.keys(o), ...Object.keys(v[0])])].filter((x) => !eq(o[x], v[0][x])) }; if (k === 'affectedKeys') return o.__d; }
        throw new Err('no method ' + k);
      }
    }
  }
  /* op: get, list, create, update, delete */
  function allowed(rules, { op, path, auth, db, after, data }) {
    const seg = ['databases', 'x', 'documents', ...path.split('/')], group = { get: 'read', list: 'read' }[op] || 'write', why = [];
    const walk = (b, i, scope) => b.kids.some((c) => {
      const vars = { ...scope.vars }; for (let j = 0; j < c.path.length; j++) { const p = c.path[j], x = seg[i + j]; if (x === undefined) return false; if (p[0] === '{') vars[p.slice(1, -1)] = x; else if (p !== x) return false; }
      const sc = { ...scope, vars, fns: c.fns, up: scope }, next = i + c.path.length;
      if (next < seg.length) return walk(c, next, sc);
      return c.allow.some((r) => { if (!r.ops.includes(op) && !r.ops.includes(group)) return false; try { return ev(r.e, sc) === true; } catch (e) { if (!(e instanceof Err)) throw e; why.push(e.message); return false; } });
    });
    const ok = walk({ kids: rules.kids }, 0, { db, after: after || db, fns: rules.fns, vars: { request: { auth, resource: { data } }, resource: db.has(path) ? { data: db.get(path) } : null } });
    return { ok, why };
  }
  root.RulesSim = { parse, allowed };
})(typeof window === 'undefined' ? globalThis : window);
