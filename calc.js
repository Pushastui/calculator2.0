/* =====================================================================
   ЧИСТІ ФУНКЦІЇ РОЗРАХУНКУ (без DOM і localStorage)
   Працює в браузері (window.Calc, window.runTests) і в node (require).
   ===================================================================== */
(function (root) {
  "use strict";

  /* ---------- Модель ----------
     settings = {
       workers: [{ id, name, role: "worker"|"boss", road, color, own: Rates|null }],
       rates: Rates,                       // спільна таблиця
       lastBackup
     }
     Rates = { none: [0 інших, 1, 2, 3+], boss: [...] }   // % робітника; none — шефа немає
     day = {
       date,
       items: [{ a, card }],
       marks: [{ i, w, t: "in"|"out" }],   // позначка стоїть перед записом i (i = n — у кінці)
       crew: [{ id, name, role, start, road: { on, a }, rates: Rates }],   // знімок на день
       ovr: { "from-to|id": % },           // ручна ставка відрізка для робітника
       exp: [{ a, note }],
       open: число|null,
       paid: { id: сума }
     }
  */
  const DEFAULT_RATES = { none: [45, 22.5, 22.5, 22.5], boss: [25, 22.5, 22.5, 22.5] };
  const COLORS = 8;
  const cloneRates = (t) => ({ none: [...t.none], boss: [...t.boss] });
  const defaultSettings = () => ({ workers: [], rates: cloneRates(DEFAULT_RATES), lastBackup: null });

  function newId(taken = []) {
    let id;
    do { id = Math.random().toString(36).slice(2, 8); } while (!id || taken.includes(id));
    return id;
  }

  function newWorker(settings, name, role = "worker", road = 0) {
    const used = settings.workers.map((w) => w.color);
    let color = settings.workers.length % COLORS;
    for (let k = 0; k < COLORS; k++) if (!used.includes(k)) { color = k; break; }
    return { id: newId(settings.workers.map((w) => w.id)), name, role, road, color, own: null };
  }

  const ratesFor = (settings, worker) => cloneRates(worker.own || settings.rates);

  // Знімок робітника на день: дорога і ставки, що діють зараз
  function crewEntry(settings, worker, start = true) {
    return {
      id: worker.id, name: worker.name, role: worker.role, start: Boolean(start),
      road: { on: worker.role === "worker", a: worker.road },
      rates: ratesFor(settings, worker)
    };
  }

  // crew: [{ id, start }] — хто на зміні (знімки беруться з поточних налаштувань)
  function newDay(date, settings, crew = []) {
    const day = { date, items: [], marks: [], crew: [], ovr: {}, exp: [], open: null, paid: {} };
    for (const c of crew) {
      const w = settings.workers.find((x) => x.id === c.id);
      if (w) day.crew.push(crewEntry(settings, w, c.start !== false));
    }
    return day;
  }

  function addToCrew(day, settings, id, start = true) {
    if (day.crew.some((c) => c.id === id)) return;
    const w = settings.workers.find((x) => x.id === id);
    if (!w) return;
    const entry = crewEntry(settings, w, start);
    // Порядок на зміні — як у списку робітників
    const order = (wid) => { const k = settings.workers.findIndex((x) => x.id === wid); return k < 0 ? 1e9 : k; };
    const at = day.crew.findIndex((c) => order(c.id) > order(id));
    if (at < 0) day.crew.push(entry); else day.crew.splice(at, 0, entry);
  }

  function removeFromCrew(day, id) {
    day.crew = day.crew.filter((c) => c.id !== id);
    day.marks = day.marks.filter((m) => m.w !== id);
    delete day.paid[id];
    for (const key of Object.keys(day.ovr)) if (key.endsWith(`|${id}`)) delete day.ovr[key];
  }

  /* ---------- Ввід ---------- */
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // "500.600 ●Іван 300.1000к ○Бодя 400" → записи + позначки (at — перед яким записом цього вводу)
  // workers — робітники, чиї імена можна писати після ● / ○
  function parseInput(text, cardAll = false, workers = []) {
    let src = String(text).replace(/\s+(?=[кkКK](?![\p{L}]))/gu, "");
    const byLen = [...workers].filter((w) => w.name).sort((a, b) => b.name.length - a.name.length);
    for (const w of byLen) {
      src = src.replace(new RegExp(`([●○])\\s*${escRe(w.name)}(?![\\p{L}\\d])`, "giu"), (_, sym) => ` @${sym === "●" ? "in" : "out"}:${w.id}@ `);
    }
    src = src.replace(/,/g, ".");
    const items = [];
    const marks = [];
    for (const token of src.split(/[.\s;+]+/).filter(Boolean)) {
      const mk = /^@(in|out):([^@]+)@$/.exec(token);
      if (mk) { marks.push({ at: items.length, w: mk[2], t: mk[1] }); continue; }
      if (/^[●○]/.test(token)) {
        return { error: token.length > 1 ? `Немає робітника «${token.slice(1)}»` : "Позначки ставте кнопками «● … прийшов» / «○ … пішов» під полем" };
      }
      const m = /^(\d+)([кkКK])?$/.exec(token);
      if (!m) return { error: `Не зрозумів «${token}». Пишіть цілі суми через крапку: 500.600.1000к` };
      const a = Number(m[1]);
      if (!Number.isSafeInteger(a) || a <= 0) return { error: "Сума має бути більшою за 0" };
      items.push({ a, card: Boolean(m[2]) || cardAll });
    }
    return { items, marks };
  }

  // Додати розібраний ввід у кінець дня
  function appendParsed(day, parsed) {
    const base = day.items.length;
    day.items.push(...parsed.items);
    for (const m of parsed.marks) day.marks.push({ i: base + m.at, w: m.w, t: m.t });
  }

  // Видалення запису: позначки після нього зсуваються
  function removeItem(day, idx) {
    day.items.splice(idx, 1);
    for (const m of day.marks) if (m.i > idx) m.i--;
  }

  /* ---------- Округлення ---------- */
  // Ставка в сотих частках відсотка: 22.5 → 2250 (щоб рахувати в цілих числах)
  const pct = (rate) => Math.round(Number(rate) * 100);
  const stepFor = (total) => (total > 10000 ? 10 : 5);
  // num = сума × pct (тобто гривні × 10000). До найближчого step, рівно посередині — вгору.
  const roundNum = (num, step) => Math.floor((num + step * 5000) / (step * 10000)) * step;

  const rateFrom = (table, others, boss) => table[boss ? "boss" : "none"][Math.min(Math.max(others, 0), 3)];

  /* ---------- Відрізки ---------- */
  // Позначки в порядку стрічки (стабільно в межах однієї позиції)
  function sortedMarks(day) {
    const n = day.items.length;
    return day.marks
      .map((m, k) => ({ m, k, i: Math.min(Math.max(m.i, 0), n) }))
      .sort((a, b) => a.i - b.i || a.k - b.k);
  }

  function segments(day) {
    const n = day.items.length;
    const inCrew = new Set(day.crew.map((c) => c.id));
    const present = new Set(day.crew.filter((c) => c.start).map((c) => c.id));
    const ever = new Set(present);
    const warnings = [];
    const nameOf = (id) => (day.crew.find((c) => c.id === id) || { name: "?" }).name;
    const marks = sortedMarks(day);
    const segs = [];
    let seg = null;
    let p = 0;
    for (let i = 0; i <= n; i++) {
      while (p < marks.length && marks[p].i === i) {
        const { m } = marks[p++];
        if (!inCrew.has(m.w)) continue;
        if (m.t === "in") {
          if (present.has(m.w)) warnings.push(`${nameOf(m.w)}: «прийшов», хоча вже був`);
          present.add(m.w);
          ever.add(m.w);
        } else {
          if (!present.has(m.w)) warnings.push(`${nameOf(m.w)}: «пішов», хоча його не було`);
          present.delete(m.w);
        }
        seg = null;
      }
      if (i < n) {
        if (!seg) {
          seg = { from: i, to: i, sum: 0, present: day.crew.filter((c) => present.has(c.id)).map((c) => c.id) };
          segs.push(seg);
        }
        seg.to = i + 1;
        seg.sum += day.items[i].a;
      }
    }
    for (const s of segs) if (!s.present.some((id) => day.crew.find((c) => c.id === id).role === "worker")) {
      warnings.push(`${s.sum} грн (записи ${s.from + 1}–${s.to}) — нікого з робітників не було`);
    }
    return { segs, ever, warnings };
  }

  const segKey = (seg, id) => `${seg.from}-${seg.to}|${id}`;

  /* ---------- Розрахунок дня ---------- */
  function calcDay(day) {
    let total = 0, cash = 0;
    for (const it of day.items) { total += it.a; if (!it.card) cash += it.a; }
    const step = stepFor(total);
    const { segs, ever, warnings } = segments(day);
    const roleOf = (id) => day.crew.find((c) => c.id === id).role;
    const workers = day.crew.map((c) => {
      const parts = [];
      let num = 0;
      if (c.role === "worker") {
        for (const s of segs) {
          if (!s.present.includes(c.id)) continue;
          const others = s.present.filter((id) => id !== c.id && roleOf(id) === "worker").length;
          const boss = s.present.some((id) => roleOf(id) === "boss");
          const auto = rateFrom(c.rates, others, boss);
          const key = segKey(s, c.id);
          const manual = day.ovr != null && Object.prototype.hasOwnProperty.call(day.ovr, key);
          const rate = manual ? day.ovr[key] : auto;
          num += s.sum * pct(rate);
          parts.push({ key, from: s.from, to: s.to, sum: s.sum, rate, auto, manual, others, boss });
        }
      }
      const zp = c.role === "worker" ? roundNum(num, step) : 0;
      const road = c.role === "worker" && c.road.on && ever.has(c.id) ? c.road.a : 0;
      return {
        id: c.id, name: c.name, role: c.role, parts, exact: num / 10000, zp, road, total: zp + road,
        worked: ever.has(c.id), paid: day.paid[c.id] ?? null
      };
    });
    const expenses = day.exp.reduce((s, e) => s + e.a, 0);
    const paid = Object.values(day.paid).reduce((s, a) => s + a, 0);
    return { total, cash, card: total - cash, step, segs, workers, warnings, expenses, paid };
  }

  const num = (x) => String(Math.round(x * 10000) / 10000);

  // "Бодя: 1100 × 45% + 1500 × 22.5% = 832.5 → 835"
  function breakdown(w) {
    if (w.role !== "worker") return `${w.name}: шеф, ЗП не рахується`;
    let s = `${w.name}: `;
    if (!w.parts.length) s += "0";
    else {
      s += w.parts.map((p) => `${p.sum} × ${p.rate}%`).join(" + ");
      s += w.exact === w.zp ? ` = ${w.zp}` : ` = ${num(w.exact)} → ${w.zp}`;
    }
    if (w.road) s += ` + дорога ${w.road} = ${w.total}`;
    return s;
  }

  // Ланцюжок залишків по всіх днях у порядку дат
  function balances(days) {
    const out = {};
    let prev = 0;
    for (const date of Object.keys(days).sort()) {
      const day = days[date];
      const c = calcDay(day);
      const open = day.open ?? prev;
      const close = open + c.cash - c.paid - c.expenses;
      out[date] = { open, close, auto: day.open == null, prev };
      prev = close;
    }
    return out;
  }

  // "500.600 ●Іван 300.1200 ○Бодя 400"
  function itemsText(day) {
    const n = day.items.length;
    const marks = sortedMarks(day);
    const nameOf = (id) => (day.crew.find((c) => c.id === id) || { name: "?" }).name;
    let s = "";
    let p = 0;
    for (let i = 0; i <= n; i++) {
      let marked = false;
      while (p < marks.length && marks[p].i === i) {
        const { m } = marks[p++];
        s += `${s ? " " : ""}${m.t === "in" ? "●" : "○"}${nameOf(m.w)}`;
        marked = true;
      }
      if (i < n) {
        if (marked) s += " ";
        else if (i > 0) s += ".";
        s += day.items[i].a + (day.items[i].card ? "к" : "");
      }
    }
    return s;
  }

  function summaryLine(day, c, bal) {
    const parts = [`${itemsText(day) || "—"} / ${c.total}`, `готівка ${c.cash}`];
    for (const w of c.workers) if (w.role === "worker") parts.push(`${w.name} ${w.total}`);
    if (c.expenses) parts.push(`витрати ${c.expenses}`);
    parts.push(`залишок ${bal.close}`);
    return parts.join(" · ");
  }

  function periodSummary(days, from, to) {
    const sum = { days: 0, total: 0, cash: 0, card: 0, expenses: 0, expList: [], workers: [] };
    const byId = {};
    for (const date of Object.keys(days).sort()) {
      if ((from && date < from) || (to && date > to)) continue;
      const day = days[date];
      const c = calcDay(day);
      sum.days++;
      sum.total += c.total;
      sum.cash += c.cash;
      sum.card += c.card;
      sum.expenses += c.expenses;
      for (const w of c.workers) {
        if (w.role !== "worker" || !w.worked) continue;
        const acc = byId[w.id] || (byId[w.id] = { id: w.id, name: w.name, days: 0, zp: 0, road: 0, total: 0, paid: 0 });
        acc.name = w.name;
        acc.days++;
        acc.zp += w.zp;
        acc.road += w.road;
        acc.total += w.total;
        acc.paid += w.paid || 0;
      }
      for (const e of day.exp) sum.expList.push({ date, a: e.a, note: e.note });
    }
    sum.workers = Object.values(byId);
    return sum;
  }

  /* ---------- Перевірка та нормалізація (імпорт, завантаження) ---------- */
  function int(x, what, min = 0) {
    const n = Number(x);
    if (!Number.isSafeInteger(n) || n < min) throw new Error(`Некоректне значення: ${what}`);
    return n;
  }
  const validRate = (x) => { const n = Number(x); return Number.isFinite(n) && n >= 0 && n <= 100; };
  function normalizeRates(raw, fallback = DEFAULT_RATES) {
    const out = cloneRates(fallback);
    if (!raw) return out;
    for (const col of ["none", "boss"]) {
      if (!Array.isArray(raw[col])) continue;
      for (let k = 0; k < 4; k++) if (validRate(raw[col][k])) out[col][k] = Number(raw[col][k]);
    }
    return out;
  }
  const cleanName = (s) => String(s || "").trim().slice(0, 30);
  const cleanId = (s) => String(s || "").replace(/[^a-z0-9]/gi, "").slice(0, 12);

  function normalizeSettings(raw = {}) {
    const rates = normalizeRates(raw.rates);
    const workers = [];
    for (const w of Array.isArray(raw.workers) ? raw.workers : []) {
      const id = cleanId(w.id);
      if (!id || workers.some((x) => x.id === id)) continue;
      workers.push({
        id,
        name: cleanName(w.name) || "Без імені",
        role: w.role === "boss" ? "boss" : "worker",
        road: Number.isSafeInteger(Number(w.road)) && Number(w.road) >= 0 ? Number(w.road) : 0,
        color: Number.isInteger(w.color) && w.color >= 0 ? w.color % COLORS : workers.length % COLORS,
        own: w.own ? normalizeRates(w.own, rates) : null
      });
    }
    return { workers, rates, lastBackup: raw.lastBackup || null };
  }

  function normalizeDay(raw, date) {
    if (!raw || !Array.isArray(raw.items)) throw new Error(`День ${date}: немає записів`);
    const items = raw.items.map((it) => ({ a: int(it.a, "сума запису", 1), card: Boolean(it.card) }));
    const crew = [];
    for (const c of Array.isArray(raw.crew) ? raw.crew : []) {
      const id = cleanId(c.id);
      if (!id || crew.some((x) => x.id === id)) continue;
      const role = c.role === "boss" ? "boss" : "worker";
      crew.push({
        id, name: cleanName(c.name) || "Без імені", role, start: c.start !== false,
        road: { on: role === "worker" && !(c.road && c.road.on === false), a: c.road ? int(c.road.a, "дорога") : 0 },
        rates: normalizeRates(c.rates)
      });
    }
    const ids = crew.map((c) => c.id);
    const marks = (Array.isArray(raw.marks) ? raw.marks : [])
      .filter((m) => m && ids.includes(cleanId(m.w)))
      .map((m) => ({ i: Math.min(int(m.i, "позиція позначки"), items.length), w: cleanId(m.w), t: m.t === "out" ? "out" : "in" }));
    const ovr = {};
    for (const [k, v] of Object.entries(raw.ovr || {})) if (/^\d+-\d+\|[a-z0-9]+$/i.test(k) && validRate(v)) ovr[k] = Number(v);
    const paid = {};
    for (const [k, v] of Object.entries(raw.paid || {})) if (ids.includes(k) && v != null) paid[k] = int(v, "видана ЗП");
    return {
      date, items, marks, crew, ovr,
      exp: (raw.exp || []).map((e) => ({ a: int(e.a, "сума витрати", 1), note: String(e.note || "").slice(0, 200) })),
      open: raw.open == null ? null : int(raw.open, "залишок на початок", -Number.MAX_SAFE_INTEGER),
      paid
    };
  }

  function normalizeState(data) {
    if (!data || data.v !== 3 || typeof data.days !== "object") throw new Error("Це не файл резервної копії каси (потрібна версія 3)");
    const settings = normalizeSettings(data.settings);
    const days = {};
    for (const [date, d] of Object.entries(data.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Некоректна дата: ${date}`);
      days[date] = normalizeDay(d, date);
    }
    return { v: 3, settings, days };
  }

  const Calc = {
    DEFAULT_RATES, COLORS, cloneRates, defaultSettings, newId, newWorker, ratesFor, crewEntry, newDay, addToCrew, removeFromCrew,
    parseInput, appendParsed, removeItem, stepFor, roundNum, rateFrom, sortedMarks, segments, segKey, calcDay, breakdown,
    balances, itemsText, summaryLine, periodSummary, normalizeRates, normalizeSettings, normalizeDay, normalizeState
  };

  /* =====================================================================
     ПЕРЕВІРКА НА ПРИКЛАДАХ
     ===================================================================== */
  function runTests() {
    const out = [];
    const eq = (name, actual, expected) => out.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });

    // Бодя та Іван — робітники, Шеф — шеф. Дорога: Бодя 0, Іван 100.
    const mkSettings = () => {
      const s = defaultSettings();
      s.workers.push({ id: "bodya", name: "Бодя", role: "worker", road: 0, color: 0, own: null });
      s.workers.push({ id: "ivan", name: "Іван", role: "worker", road: 100, color: 1, own: null });
      s.workers.push({ id: "shef", name: "Шеф", role: "boss", road: 0, color: 2, own: null });
      return s;
    };
    const S = mkSettings();
    // crew: { bodya: true (з початку), ivan: false (прийде пізніше) }
    const make = (text, crew, settings = S, date = "2026-01-01") => {
      const d = newDay(date, settings, Object.entries(crew).map(([id, start]) => ({ id, start })));
      const p = parseInput(text, false, settings.workers);
      if (p.error) throw new Error(p.error);
      appendParsed(d, p);
      return d;
    };
    const W = (c, id) => c.workers.find((w) => w.id === id);
    const bal = (days, date) => balances(days)[date];

    // 1. Бодя сам
    let d = make("500.100.150к.400.200.1000к.1100", { bodya: true });
    d.exp.push({ a: 300, note: "матеріали" });
    let c = calcDay(d);
    eq("1. каса", c.total, 3450);
    eq("1. готівка / картка", [c.cash, c.card], [2300, 1150]);
    eq("1. ЗП Бодя 1552.5 → 1555", [W(c, "bodya").exact, W(c, "bodya").zp], [1552.5, 1555]);
    d.paid.bodya = W(c, "bodya").total;
    const b1 = bal({ [d.date]: d }, d.date);
    eq("1. залишок 0 + 2300 − 1555 − 300", b1.close, 445);
    eq("1. підсумок рядком", summaryLine(d, calcDay(d), b1), "500.100.150к.400.200.1000к.1100 / 3450 · готівка 2300 · Бодя 1555 · витрати 300 · залишок 445");

    // 2. Бодя з ранку, Іван прийшов після 200 (дорога 100)
    d = make("500.600.1000.200 ●Іван 300.1200", { bodya: true, ivan: false });
    c = calcDay(d);
    eq("2. каса", c.total, 3800);
    eq("2. відрізки", c.segs.map((s) => s.sum), [2300, 1500]);
    eq("2. Бодя 1372.5 → 1375", [W(c, "bodya").exact, W(c, "bodya").total], [1372.5, 1375]);
    eq("2. Іван 337.5 → 340 + 100 = 440", [W(c, "ivan").exact, W(c, "ivan").zp, W(c, "ivan").road, W(c, "ivan").total], [337.5, 340, 100, 440]);
    eq("2. розклад Івана", breakdown(W(c, "ivan")), "Іван: 1500 × 22.5% = 337.5 → 340 + дорога 100 = 440");
    d.crew.find((x) => x.id === "ivan").road.on = false;
    eq("2. без дороги", W(calcDay(d), "ivan").total, 340);

    // 3. Бодя з ранку, Шеф прийшов після 200
    d = make("500.600.1000.200 ●Шеф 300.1200", { bodya: true, shef: false });
    c = calcDay(d);
    eq("3. Бодя 1035 + 375 = 1410", [W(c, "bodya").parts.map((p) => p.sum * p.rate / 100), W(c, "bodya").zp], [[1035, 375], 1410]);
    eq("3. шефу ЗП не рахується", [W(c, "shef").zp, W(c, "shef").total], [0, 0]);

    // 4. Іван прийшов, Бодя пішов
    d = make("500.600 ●Іван 300.1200 ○Бодя 400", { bodya: true, ivan: false });
    c = calcDay(d);
    eq("4. розклад Боді", breakdown(W(c, "bodya")), "Бодя: 1100 × 45% + 1500 × 22.5% = 832.5 → 835");
    eq("4. Іван 517.5 → 520 + 100", [W(c, "ivan").exact, W(c, "ivan").zp, W(c, "ivan").total], [517.5, 520, 620]);
    eq("4. стрічка текстом", itemsText(d), "500.600 ●Іван 300.1200 ○Бодя 400");

    // 5. Бодя, Іван і Шеф з початку, каса 4000
    const S5 = mkSettings();
    d = make("4000", { bodya: true, ivan: true, shef: true }, S5);
    c = calcDay(d);
    eq("5. ставка з клітинки «1 інший, шеф є»", [W(c, "bodya").parts[0].rate, W(c, "ivan").parts[0].rate], [S5.rates.boss[1], S5.rates.boss[1]]);
    eq("5. по 900", [W(c, "bodya").zp, W(c, "ivan").zp], [900, 900]);
    S5.rates.boss[1] = 20;
    d = make("4000", { bodya: true, ivan: true, shef: true }, S5);
    c = calcDay(d);
    eq("5. клітинка 20% → по 800", [W(c, "bodya").zp, W(c, "ivan").zp], [800, 800]);
    // ручна ставка відрізка
    d.ovr[W(c, "ivan").parts[0].key] = 30;
    c = calcDay(d);
    eq("5. ручна ставка відрізка лише Івану", [W(c, "bodya").zp, W(c, "ivan").zp, W(c, "ivan").parts[0].manual], [800, 1200, true]);

    // 6. Особисті ставки одного робітника не впливають на інших
    const S6 = mkSettings();
    S6.workers[1].own = cloneRates(S6.rates);
    S6.workers[1].own.none[0] = 50;
    S6.workers[1].own.none[1] = 30;
    eq("6. Бодя сам 1000 → 450", W(calcDay(make("1000", { bodya: true }, S6)), "bodya").zp, 450);
    eq("6. Іван сам 1000 → 500 (+ дорога)", W(calcDay(make("1000", { ivan: true }, S6)), "ivan").total, 600);
    c = calcDay(make("1000", { bodya: true, ivan: true }, S6));
    eq("6. разом: Бодя 22.5%, Іван 30%", [W(c, "bodya").zp, W(c, "ivan").zp], [225, 300]);
    eq("6. спільна таблиця не змінилась", S6.rates.none, [45, 22.5, 22.5, 22.5]);

    // 7. Зміна ставок і дороги не змінює вже збережені дні
    const S7 = mkSettings();
    const old = make("1000", { ivan: true }, S7, "2026-03-01");
    S7.rates.none[0] = 50;
    S7.workers[1].road = 150;
    const fresh = make("1000", { ivan: true }, S7, "2026-03-02");
    eq("7. старий день: 45% + 100", W(calcDay(old), "ivan").total, 550);
    eq("7. новий день: 50% + 150", W(calcDay(fresh), "ivan").total, 650);
    const restored = normalizeState(JSON.parse(JSON.stringify({ v: 3, settings: S7, days: { [old.date]: old } })));
    eq("7. після збереження/відновлення — як було", W(calcDay(restored.days[old.date]), "ivan").total, 550);

    // Округлення: межа 10000 / 10005, середина — вгору
    d = make("9970 ●Іван 30", { bodya: true, ivan: false });
    c = calcDay(d);
    eq("Округл.: каса 10000 → крок 5", c.step, 5);
    eq("Округл.: 4493.25 → 4495", [W(c, "bodya").exact, W(c, "bodya").zp], [4493.25, 4495]);
    eq("Округл.: Іван 6.75 → 5", W(c, "ivan").zp, 5);
    d = make("9975 ●Іван 30", { bodya: true, ivan: false });
    c = calcDay(d);
    eq("Округл.: каса 10005 → крок 10, 4495.5 → 4500", [c.step, W(c, "bodya").zp, W(c, "ivan").zp], [10, 4500, 10]);
    eq("Округл.: 2.5 → 5, 7.5 → 10", [roundNum(25000, 5), roundNum(75000, 5)], [5, 10]);
    eq("Округл.: 1552.4 → 1550", roundNum(15524000, 5), 1550);

    // Ланцюжок залишків на 3 дні
    const d1 = make("1000.500к", { bodya: true }, S, "2026-02-01");
    d1.exp.push({ a: 100, note: "латки" });
    d1.paid.bodya = W(calcDay(d1), "bodya").total;            // 675
    const d2 = make("2000.1000", { bodya: true, ivan: true }, S, "2026-02-02");
    const c2 = calcDay(d2);                                     // 675 і 675 + 100
    d2.paid.bodya = W(c2, "bodya").total;
    d2.paid.ivan = W(c2, "ivan").total;
    d2.exp.push({ a: 50, note: "герметик" });
    const d3 = make("800", { bodya: true }, S, "2026-02-03");
    const chain = { [d3.date]: d3, [d1.date]: d1, [d2.date]: d2 };
    eq("Залишки: ЗП дня 2", [W(c2, "bodya").total, W(c2, "ivan").total], [675, 775]);
    let bs = balances(chain);
    eq("Залишки: 225 → 1725 → 2525", [bs[d1.date].close, bs[d2.date].open, bs[d2.date].close, bs[d3.date].close], [225, 225, 1725, 2525]);
    d3.open = 1000;
    eq("Залишки: ручний на початок", balances(chain)[d3.date].close, 1800);

    // Підсумок за період по робітниках
    const ps = periodSummary(chain, "2026-02-01", "2026-02-03");
    eq("Період: ЗП по робітниках", ps.workers.map((w) => [w.name, w.days, w.total]), [["Бодя", 3, 675 + 675 + 360], ["Іван", 1, 775]]);

    // Позначки: зсув при видаленні запису, попередження
    d = make("500.600 ●Іван 300", { bodya: true, ivan: false });
    removeItem(d, 0);
    eq("Позначки: зсув після видалення запису", d.marks[0].i, 1);
    eq("Позначки: «пішов» без приходу — попередження", calcDay(make("100 ○Іван 200", { bodya: true, ivan: false })).warnings.length > 0, true);
    removeFromCrew(d, "ivan");
    eq("Позначки: прибрали зі зміни — позначки зникли", d.marks.length, 0);

    // Розбір вводу
    eq("Ввід: «к» і пробіли", parseInput("500 . 1000 к").items, [{ a: 500, card: false }, { a: 1000, card: true }]);
    eq("Ввід: перемикач «Картка»", parseInput("300", true).items, [{ a: 300, card: true }]);
    eq("Ввід: сміття — помилка", Boolean(parseInput("50а").error), true);
    eq("Ввід: невідоме ім'я — помилка", Boolean(parseInput("100 ●Петро 200", false, S.workers).error), true);
    eq("Ввід: «●іван» без пробілу", parseInput("100●іван 200", false, S.workers).marks, [{ at: 1, w: "ivan", t: "in" }]);
    return out;
  }

  root.Calc = Calc;
  root.runTests = runTests;
  if (typeof module === "object" && module.exports) module.exports = { Calc, runTests };
})(typeof globalThis !== "undefined" ? globalThis : this);
