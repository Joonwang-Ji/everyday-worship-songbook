// 송폼(구간 순서) 처리 + 카톡용 콘티 텍스트 (브라우저와 Node 테스트 양쪽에서 사용)
// 송폼은 서버에 "Intro-V1-C-V2-C-B-C" 같은 한 줄 글자로 저장된다. 탭으로 만들든 직접 쓰든 같은 형식. 구간 이름은 sections.js(표준 약어)를 따른다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sections.js'));
  else root.SongForm = factory(root.Sections);
})(typeof self !== 'undefined' ? self : this, function (Sections) {
  const MAX = 200; // 서버가 받는 최대 글자 수

  // 누르는 버튼. code = 실제로 저장되는 글자, hint = 버튼 아래 작은 풀네임 (sections.js 한 곳의 표를 쓴다)
  const PALETTE = Sections.PALETTE;

  // "V1-C-V2 C (2번)" → ['V1','C','V2','C','(2번)']  (구분: - – → > , 와 빈칸. 괄호 안은 한 덩어리)
  // 전조 칩(Key+2(D7 E) · Key-1 · Key:A)은 한 덩어리로 묶는다. "Key+2 (D7 E)"처럼 띄어 쓴 괄호도 전조에 붙인다. (22차)
  function parse(str) {
    const m = String(str || '').match(Sections.FORM_TOKEN());
    const toks = m ? m.map((t) => t.trim()).filter(Boolean) : [];
    const out = [];
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (isKeyChange(t) && !/\(/.test(t) && toks[i + 1] && toks[i + 1][0] === '(') { out.push(t + toks[i + 1]); i++; }
      else out.push(t);
    }
    return out;
  }
  const isKeyChange = (tok) => Sections.isKeyChange(tok);
  const format = (tokens) => tokens.join('-');

  // 마지막이 "C×2" 처럼 반복 표시면 [기본, 횟수]로 나눈다
  function splitRepeat(tok) {
    const m = /^(.*?)[×xX*](\d{1,2})$/.exec(tok);
    return m && m[1] ? { base: m[1], n: +m[2] } : { base: tok, n: 1 };
  }
  // 반복 표시를 한 단계 돌린다: (없음) → ×2 → ×3 → ×4 → 없음
  function cycleRepeat(tok) {
    if (isKeyChange(tok)) return tok; // 전조 칩에는 반복 표시를 쓰지 않는다
    const { base, n } = splitRepeat(tok);
    const next = n >= 4 ? 1 : n + 1;
    return next === 1 ? base : base + '×' + next;
  }

  // ---------- 전조 칩 (22차) ----------
  // 송폼 글자 속 "Key+2(D7 E)" · "Key-1" · "Key:A" → {delta(반음, +위/-아래) | null, to(도착 키) | null, chords(연결 코드)}. 아니면 null.
  const KMAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const KMINOR = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
  const LETTERS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const mod12 = (n) => ((n % 12) + 12) % 12;
  function parseKeyName(str) {
    const m = /^([A-G])([#b]?)(m|min)?$/.exec(String(str || '').trim());
    return m ? { idx: mod12(LETTERS[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0)), minor: !!m[3] } : null;
  }
  const keyNameOf = (idx, minor) => (minor ? KMINOR : KMAJOR)[mod12(idx)] + (minor ? 'm' : '');
  function keyChange(tok) {
    const m = /^(?:Key|전조)(?:([+\-－−–])(\d{1,2})|:([A-Ga-g][#b♯♭]?m?))(?:\(([^)]*)\))?$/i.exec(String(tok || '').trim());
    if (!m) return null;
    const chords = (m[4] || '').trim();
    if (m[3]) {
      let to = m[3].replace('♯', '#').replace('♭', 'b');
      to = to[0].toUpperCase() + to.slice(1);
      return { delta: null, to, chords };
    }
    const n = +m[2];
    return { delta: m[1] === '+' ? n : -n, to: null, chords };
  }
  // 전조 칩 만들기: {delta | to, chords} → 저장 글자. 값이 맞지 않으면 ''.
  function makeKeyChange(o) {
    const chords = String((o && o.chords) || '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
    let core = '';
    if (o && o.to && parseKeyName(String(o.to).replace('♯', '#').replace('♭', 'b'))) core = 'Key:' + String(o.to).replace('♯', '#').replace('♭', 'b');
    else if (o && Number.isInteger(o.delta) && o.delta !== 0 && Math.abs(o.delta) <= 11) core = 'Key' + (o.delta > 0 ? '+' : '-') + Math.abs(o.delta);
    return core ? core + (chords ? '(' + chords + ')' : '') : '';
  }
  // 시작 키에서 송폼을 따라가며 전조 단계 목록을 만든다. 시작 키를 모르면 키 이름 없이 반음만 돌려준다.
  // → [{tok, delta, from, to, chords}]  (delta는 위로 0~11 또는 입력한 값)
  function keySteps(form, startKey) {
    const out = [];
    let cur = parseKeyName(startKey);
    for (const tok of parse(form)) {
      const kc = keyChange(tok);
      if (!kc) continue;
      const from = cur ? keyNameOf(cur.idx, cur.minor) : '';
      let to = '';
      let delta = kc.delta;
      if (kc.to) {
        const t = parseKeyName(kc.to);
        to = kc.to;
        if (cur && t) delta = mod12(t.idx - cur.idx);
        if (t) cur = { idx: t.idx, minor: t.minor };
      } else if (cur) {
        const ni = mod12(cur.idx + kc.delta);
        to = keyNameOf(ni, cur.minor);
        cur = { idx: ni, minor: cur.minor };
      }
      out.push({ tok, delta, from, to, chords: kc.chords });
    }
    return out;
  }
  const deltaText = (d) => (d === null || d === undefined ? '' : (d > 0 ? '+' : '') + d);
  // 전조 칩 하나의 보이는 글자. 예) "♯ 전조 +2 · G → A (D7 E)"
  function keyStepText(st) {
    const head = st.delta !== null && st.delta !== undefined && st.delta !== 0 ? deltaText(st.delta) : '';
    const keys = st.to ? (st.from ? `${st.from} → ${st.to}` : `→ ${st.to}`) : '';
    return `♯ 전조${head ? ' ' + head : ''}${keys ? (head ? ' · ' : ' ') + keys : ''}${st.chords ? ' (' + st.chords + ')' : ''}`;
  }
  // 곡 전체의 키 흐름. 예) "G → A → B". 전조가 없으면 ''. 시작 키를 모르면 ''.
  function keyPathText(form, startKey) {
    const steps = keySteps(form, startKey);
    if (!steps.length || !steps[0].from) return '';
    return [steps[0].from, ...steps.map((s) => s.to)].join(' → ');
  }
  // 송폼을 사람이 읽는 글자로 (카톡·PDF·가사 복사용): 전조 칩만 "전조 +2 G→A (D7 E)"로 풀어 쓴다.
  function formDisplay(form, startKey) {
    const steps = keySteps(form, startKey);
    let k = 0;
    return parse(form)
      .map((t) => (isKeyChange(t) ? keyStepText(steps[k++]).replace(/^♯ /, '').replace(/ · /, ' ').replace(/ → /g, '→') : t))
      .join('-');
  }
  const hasKeyChange = (form) => parse(form).some(isKeyChange);
  // 28차: 도착 키(Key:A)로 적은 전조 칩을 같은 간격만큼 옮긴다. 곡 키를 바꿀 때(콘티 키·연주 모드 키) 전조 도착 키도 함께 바뀌게 한다.
  // 반음 칩(Key+2)은 상대값이라 그대로 둔다.
  function shiftTargets(form, semis) {
    const src = String(form == null ? '' : form);
    const d = mod12(Math.round(+semis || 0));
    if (!d) return src;
    return src.replace(/(Key|전조):([A-Ga-g][#b♯♭]?m?)/gi, (m, pre, k) => {
      const kk = k.replace('♯', '#').replace('♭', 'b');
      const pk = parseKeyName(kk[0].toUpperCase() + kk.slice(1));
      return pk ? pre + ':' + keyNameOf(pk.idx + d, pk.minor) : m;
    });
  }
  // 키 이름 두 개 사이의 반음 수(위로 0~11). 알 수 없으면 null.
  function semisBetween(fromKey, toKey) {
    const a = parseKeyName(fromKey), b = parseKeyName(toKey);
    return a && b ? mod12(b.idx - a.idx) : null;
  }
  // 28차: 송폼의 구간 칩을 차례로 [{tok, id, nth}] — 구간별 버전 지정 화면과 연주 모드가 같은 번호를 쓰도록 한 곳에서 센다.
  function occurrences(form) {
    const seen = {};
    const out = [];
    for (const tok of parse(form)) {
      if (/^\(/.test(tok) || isKeyChange(tok)) continue;
      const id = canonSection(splitRepeat(tok).base);
      if (!id) continue;
      seen[id] = (seen[id] || 0) + 1;
      out.push({ tok, id, nth: seen[id] });
    }
    return out;
  }

  // 42차: 송폼의 각 구간 등장을 { 'C#2': '직전 구간 이름' } 으로. 회차 필기가 송폼 순서가 바뀐 뒤에도 같은 자리를 찾도록 쓴다.
  //  키 = arrangeByForm이 줄에 붙이는 회차 이름(×반복의 '.n'은 뗀 것)과 같은 규칙(전조·괄호 칩은 세지 않음, 직접 적은 구간은 '~이름').
  //  값 = 송폼에서 바로 앞에 놓인 구간 키(맨 처음이면 '').
  function occMap(form) {
    const nth = {};
    const out = {};
    let prev = '';
    for (const tok of parse(form)) {
      if (/^\(/.test(tok) || isKeyChange(tok)) continue;
      const base = splitRepeat(tok).base;
      const id = canonSection(base);
      const key = id || (String(base).trim() ? '~' + String(base).trim() : '');
      if (!key) continue;
      nth[key] = (nth[key] || 0) + 1;
      out[key + '#' + nth[key]] = prev;
      prev = key;
    }
    return out;
  }

  // ---------- 송폼 순서로 다시 배열한 악보 (23차) ----------
  // parsed(Chord.parseChordPro 결과) + 송폼 글자 + 시작 키(소리 나는 키) → 새 parsed. 저장된 악보는 건드리지 않는다.
  //  · 송폼 순서대로 구간을 놓는다. 같은 구간이 다시 나오면, 직전에 나온 같은 이름의 구간과 키가 같을 때만 "위와 같음"(자리표시)로 두고,
  //    키가 달라졌으면(전조 뒤) 그 키의 코드로 다시 펼친다.
  //  · 전조 칩 자리에는 전조 표시줄(keychg)을 넣고, 그 뒤 줄들은 ks(누적 반음)를 갖는다 → renderHTML이 코드를 ks만큼 올려 그린다.
  //  · 송폼에 있는데 악보에 없는 구간은 이름만 놓는다(missing 목록으로도 돌려준다). 직접 적은 구간(그 밖의 구간)도 같다(33차). 악보에 있어도 송폼에 없는 구간은 빠진다(omitted).
  // 송폼에 구간이 하나도 없거나 Chord.buildSections가 없으면 null.
  // 28차: opt = {pick(id, nth) → 버전 번호, parsedFor(버전 번호) → 그 버전의 parsed}. 구간마다 다른 버전(한글·영어 가사 등)의 악보를 가져다 놓는다.
  //   nth = 그 구간 이름이 송폼에서 몇 번째로 나왔는지(전조·괄호 칩은 세지 않고, ×반복은 한 번으로 센다).
  //   같은 구간이라도 버전이 다르면 "위와 같음"으로 줄이지 않고 그 버전 악보를 펼친다.
  function arrangeByForm(parsed, form, startKey, Chord, opt) {
    if (!parsed || !Chord || !Chord.buildSections) return null;
    const toks = parse(form);
    if (!toks.some((t) => !/^\(/.test(t) && !isKeyChange(t))) return null;
    const secs = parsed.sections || [];
    const findIn = (sc, id) =>
      sc.findIndex((x) => !x.isRef && x.id === id) >= 0
        ? sc.findIndex((x) => !x.isRef && x.id === id)
        : sc.findIndex((x) => !x.isRef && x.id && Sections.kindKey(x.id) === Sections.kindKey(id));
    const nthOf = {};
    const usedKinds = new Set();
    const steps = keySteps(form, startKey);
    let stepAt = 0;
    let ks = 0;
    const lines = [];
    const last = {}; // 구간 이름 → 마지막으로 놓은 때의 ks
    const used = new Set();
    const missing = [];
    let prevSec = ''; // 42차: 직전 구간 키(회차 필기가 송폼 순서 변경을 따라가는 단서)
    // 53차: 바로 이어지는 같은 구간(같은 키·버전)은 앞 이름표에 ×횟수로 합친다. tail = 마지막으로 놓은 구간의 이름표·자리표시 줄
    let tail = null;
    const merge = (id, here) => {
      if (!tail || tail.id !== id || tail.here !== here) return false;
      while (lines.length && lines[lines.length - 1].type === 'blank') lines.pop();
      tail.line.times = (tail.line.times || 1) + 1;
      return true;
    };
    const put = (line, id, here) => { lines.push(line); tail = { line, id, here }; };
    for (const tok of toks) {
      if (/^\(/.test(tok)) continue;
      if (isKeyChange(tok)) {
        const st = steps[stepAt++];
        const kc = keyChange(tok);
        const d = st && st.delta !== null && st.delta !== undefined ? st.delta : kc && kc.delta ? kc.delta : 0;
        ks += d;
        if (lines.length && lines[lines.length - 1].type !== 'blank') lines.push({ type: 'blank' });
        lines.push({ type: 'keychg', text: st ? keyStepText(st) : '♯ 전조', ks });
        tail = null;
        continue;
      }
      const { base, n } = splitRepeat(tok);
      const id = canonSection(base);
      if (!id) {
        // 33차: 직접 적은 "그 밖의 구간"(예: 감사하리, 2절반복)도 송폼 순서 악보에 놓는다.
        //  악보에 같은 이름의 구간({comment: 감사하리})이 있으면 그 줄들을, 없으면 이름만.
        const name = String(base).trim();
        if (!name) continue;
        tail = null;
        const fi = secs.findIndex((x) => !x.isRef && !x.id && String(x.label || '').trim() === name);
        const fkey = '~' + name;
        nthOf[fkey] = (nthOf[fkey] || 0) + 1;
        const prevHere = prevSec;
        prevSec = fkey;
        const ftimes = Math.max(1, n);
        if (lines.length && lines[lines.length - 1].type !== 'blank') lines.push({ type: 'blank' });
        if (fi < 0) {
          lines.push({ type: 'comment', text: name + (ftimes > 1 ? ' ×' + ftimes : ''), free: true });
          missing.push(tok);
          continue;
        }
        used.add(fi);
        for (let r = 0; r < ftimes; r++) {
          if (r && lines[lines.length - 1].type !== 'blank') lines.push({ type: 'blank' });
          lines.push({ type: 'comment', text: name, free: true });
          const occ = fkey + '#' + nthOf[fkey] + (ftimes > 1 ? '.' + (r + 1) : '');
          for (const b of Chord.sectionBody(parsed, fi)) lines.push(Object.assign({}, b, ks ? { ks } : {}, { occ, occp: prevHere }));
        }
        continue;
      }
      nthOf[id] = (nthOf[id] || 0) + 1;
      const prevHere = prevSec;
      prevSec = id;
      const vid = opt && opt.pick ? opt.pick(id, nthOf[id]) || 0 : 0;
      const P = (opt && opt.parsedFor ? opt.parsedFor(vid) : null) || parsed;
      const si = findIn(P.sections || [], id);
      const times = Math.max(1, n);
      for (let r = 0; r < times; r++) {
        const here = ks + '|' + (P === parsed ? 'p' : vid);
        if (merge(id, here)) continue;
        if (lines.length && lines[lines.length - 1].type !== 'blank') lines.push({ type: 'blank' });
        if (si < 0) {
          put({ type: 'comment', text: id }, id, here);
          if (r === 0) missing.push(tok);
          continue;
        }
        if (P === parsed) used.add(si); else usedKinds.add(Sections.kindKey(id));
        if (id in last && last[id] === here) {
          put({ type: 'ref', id, rest: '', raw: id }, id, here);
        } else {
          put({ type: 'comment', text: id }, id, here);
          const occ = id + '#' + nthOf[id] + (times > 1 ? '.' + (r + 1) : '');
          for (const b of Chord.sectionBody(P, si)) lines.push(Object.assign({}, b, ks ? { ks } : {}, { occ, occp: prevHere }, P === parsed ? {} : { bv: vid }));
        }
        last[id] = here;
      }
    }
    while (lines.length && lines[lines.length - 1].type === 'blank') lines.pop();
    const omitted = secs.map((x, i) => i).filter((i) => !secs[i].isRef && secs[i].hasLyrics && !used.has(i) && !(secs[i].id && usedKinds.has(Sections.kindKey(secs[i].id)))).map((i) => secs[i].id || secs[i].label || '');
    return { meta: parsed.meta, lines, sections: Chord.buildSections(lines), arranged: true, missing, omitted };
  }

  // ---------- 카톡용 콘티 텍스트 ----------
  const fmtDate = (d) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || '');
    if (!m) return '';
    const dt = new Date(+m[1], +m[2] - 1, +m[3]);
    const cy = new Date(Date.now() + 9 * 3600 * 1000).getUTCFullYear();
    return `${+m[1] !== cy ? m[1] + '.' : ''}${+m[2]}/${+m[3]}(${'일월화수목금토'[dt.getDay()]})`;
  };

  // 인도자: 쉼표 글자 또는 배열 → 이름 배열
  const leaderList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);

  // s: { date, title, memo, leaders, items:[{title, key, original_key, form, memo}] }
  function kakaoText(s) {
    const date = fmtDate(s.date);
    const title = (s.title || '').trim();
    const name = title ? (/콘티$/.test(title) ? title : title + ' 콘티') : '콘티';
    const out = [`📅 ${[date, name].filter(Boolean).join(' ')}`];
    const who = leaderList(s.leaders);
    if (who.length) out.push(`🎤 인도: ${who.join(', ')}`);
    if ((s.memo || '').trim()) out.push(...s.memo.trim().split('\n').map((l) => l.trim()).filter(Boolean).map((l) => '※ ' + l));
    out.push('');
    (s.items || []).forEach((it, i) => {
      const key = (it.key || it.original_key || '').trim();
      out.push(`${i + 1}. ${it.title}${key ? ` (${key})` : ''}`);
      if ((it.form || '').trim()) out.push(`   송폼: ${formDisplay(it.form.trim(), key)}`);
      if ((it.memo || '').trim()) out.push(`   메모: ${it.memo.trim().replace(/\s*\n\s*/g, ' ')}`);
    });
    return out.join('\n');
  }


  // ---------- 가사 복사 (12차) ----------
  // 구간 이름 → 표준 이름(V1·C·B …). 악보의 {comment: 1절} 같은 이름표와 송폼의 V1·C 같은 글자를 같은 이름으로 맞춘다.
  function canonSection(s) {
    const c = Sections.canon(s);
    return c ? c.id : '';
  }

  // 코드 악보(Chord.parseChordPro 결과) → 구간 목록 [{label, canon, paras:[[가사 줄, …], …]}]
  // 코드만 있는 줄(간주 등)은 가사가 없으므로 뺀다. 이름표가 없는 앞부분은 label ''인 구간이 된다.
  // opt.expandRefs: 자리표시({ref})를 원본 구간의 가사로 채워 그 자리에 넣는다. (악보 순서로 복사할 때)
  function lyricSections(parsed, opt) {
    const expand = !!(opt && opt.expandRefs);
    const out = [];
    let cur = { label: '', canon: '', paras: [[]] };
    const hasText = (sec) => sec.paras.some((p) => p.length);
    const flush = () => { if (hasText(cur)) { cur.paras = cur.paras.filter((p) => p.length); out.push(cur); } };
    // 51차: "빈칸" 버튼으로 넣은 코드용 빈칸(NBSP)이 한글 글자 사이에 있으면 복사할 때 뺀다("사랑 으로"→"사랑으로"). 그 밖의 NBSP는 보통 빈칸으로. 원래 띄어쓰기(보통 빈칸)는 건드리지 않는다.
    const lineText = (ln) => (ln.segs || []).map((x) => x.text).join('')
      .replace(/([\uAC00-\uD7A3])\u00a0+(?=[\uAC00-\uD7A3])/g, '$1').replace(/\s+/g, ' ').trim();
    const add = (ln) => {
      if (ln.type === 'blank') { if (cur.paras[cur.paras.length - 1].length) cur.paras.push([]); }
      else if (ln.type === 'lyric') { const t = lineText(ln); if (t) cur.paras[cur.paras.length - 1].push(t); }
    };
    for (const ln of (parsed && parsed.lines) || []) {
      if (ln.type === 'comment') {
        flush();
        const label = String(ln.text || '').trim();
        cur = { label, canon: canonSection(label), paras: [[]] };
      } else if (ln.type === 'ref') {
        flush();
        cur = { label: '', canon: '', paras: [[]] };
        if (expand && ln.src >= 0 && parsed.sections) {
          cur = { label: ln.id, canon: ln.id, paras: [[]] };
          for (const b of sectionBodyOf(parsed, ln.src)) add(b);
          flush();
          cur = { label: '', canon: '', paras: [[]] };
        }
      } else add(ln);
    }
    flush();
    return out;
  }
  // Chord.sectionBody와 같은 일을 하되 Chord 없이도 쓸 수 있게 한 사본 (Node 시험에서 Chord 없이 parsed만 넘길 때)
  function sectionBodyOf(parsed, si) {
    const s = parsed.sections[si];
    if (!s) return [];
    let a = s.start;
    if (parsed.lines[a] && parsed.lines[a].type === 'comment') a++;
    const body = parsed.lines.slice(a, s.end).filter((l) => l.type !== 'colbreak' && l.type !== 'ref');
    while (body.length && body[body.length - 1].type === 'blank') body.pop();
    while (body.length && body[0].type === 'blank') body.shift();
    return body;
  }

  // 송폼 글자 → 순서 목록 [{canon, n, raw}]. 괄호 메모·알 수 없는 글자는 canon ''로 둔다.
  function formOrder(form) {
    const out = [];
    for (const tok of parse(form)) {
      if (/^\(/.test(tok)) continue; // 괄호 메모는 가사 구간이 아니다
      if (isKeyChange(tok)) { out.push({ canon: '', n: 1, raw: tok, kc: true }); continue; } // 전조 칩: 가사 구간은 아니지만 복사할 때 표시는 남긴다
      const { base, n } = splitRepeat(tok);
      out.push({ canon: canonSection(base), n, raw: tok });
    }
    return out;
  }

  const sectionText = (sec) => sec.paras.map((p) => p.join('\n')).join('\n\n');
  // 구간 이름표: 알아보는 이름은 표준 약어([V1]·[C])로, 그 밖의 메모는 적은 그대로
  const tagOf = (x) => (x.canon || x.label || '');

  // 곡 하나의 가사. mode: 'labeled'(구간 이름 + 가사) | 'form'(송폼 순서대로) | 'plain'(가사만)
  // 반환 {text, noForm(송폼이 없어 악보 순서로 대신함), missing(악보에 없어 건너뛴 송폼 글자들), empty(가사가 없음)}
  // labeled·plain은 악보에 적힌 순서이므로 자리표시를 원본 가사로 채워 그 자리에 넣는다. form은 송폼이 순서를 정한다.
  function songLyrics(parsed, form, mode) {
    const secs = lyricSections(parsed, { expandRefs: mode !== 'form' });
    if (!secs.length) return { text: '', noForm: false, missing: [], empty: true };
    if (mode === 'form') {
      const order = formOrder(form);
      const parts = [];
      let real = 0; // 가사가 들어간 구간 수(전조 표시는 세지 않는다)
      const missing = [];
      for (const o of order) {
        if (o.kc) { parts.push(keyStepText(keySteps(o.raw, '')[0])); continue; }
        if (!o.canon) { missing.push(o.raw); continue; }
        // 같은 이름이 있으면 그것, 없으면 같은 종류(C2→C, End↔Outro)
        const hit = secs.find((x) => x.canon === o.canon) || secs.find((x) => x.canon && Sections.kindKey(x.canon) === Sections.kindKey(o.canon));
        if (!hit) {
          if (['Intro', 'Inter'].includes(Sections.kindKey(o.canon))) continue; // 연주 구간은 없어도 정상
          missing.push(o.raw);
          continue;
        }
        for (let i = 0; i < o.n; i++) { parts.push(sectionText(hit)); real++; }
      }
      if (real) return { text: parts.join('\n\n'), noForm: false, missing, empty: false };
      // 송폼이 비어 있거나 하나도 맞지 않으면 악보에 적힌 순서대로
      return { text: secs.map(sectionText).join('\n\n'), noForm: true, missing: [], empty: false };
    }
    if (mode === 'labeled') {
      return { text: secs.map((x) => (tagOf(x) ? `[${tagOf(x)}]\n` : '') + sectionText(x)).join('\n\n'), noForm: false, missing: [], empty: false };
    }
    return { text: secs.map(sectionText).join('\n\n'), noForm: false, missing: [], empty: false };
  }

  // entries: [{title, form, parsed|null}] → {text, noText:[제목], noForm:[제목], missing:[{title, tokens}]}
  // opt.numbered(기본 true): 제목 앞에 "1." 번호. 'plain'은 제목도 번호도 없이 곡 사이에 빈 줄 두 개.
  function lyricsText(entries, mode, opt) {
    const o = Object.assign({ numbered: true }, opt);
    const noText = [], noForm = [], missing = [];
    const blocks = [];
    entries.forEach((e, i) => {
      const r = e.parsed ? songLyrics(e.parsed, e.form, mode) : { text: '', empty: true, noForm: false, missing: [] };
      if (r.empty) { noText.push(e.title); if (mode === 'plain') return; }
      if (mode === 'form' && r.noForm) noForm.push(e.title);
      if (r.missing.length) missing.push({ title: e.title, tokens: r.missing });
      if (mode === 'plain') { blocks.push(r.text); return; }
      const head = o.numbered ? `${i + 1}. ${e.title}` : e.title;
      blocks.push(head + '\n' + (r.empty ? '(이미지·PDF 악보라 가사를 복사할 수 없어요)' : r.text));
    });
    return { text: blocks.join(mode === 'plain' ? '\n\n\n' : '\n\n'), noText, noForm, missing };
  }

  return { MAX, PALETTE, parse, format, splitRepeat, cycleRepeat, isKeyChange, keyChange, makeKeyChange, keySteps, keyStepText, keyPathText, formDisplay, hasKeyChange, shiftTargets, semisBetween, occurrences, occMap, arrangeByForm, parseKeyName, keyNameOf, KEY_NAMES: KMAJOR, KEY_NAMES_MINOR: KMINOR, fmtDate, kakaoText, leaderList, canonSection, lyricSections, formOrder, songLyrics, lyricsText };
});
