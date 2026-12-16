/* =========================================================
   Langclip · 별 & 세계지도 (175개국 · N회차 · 완성 배지)
   ========================================================= */
(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const App = () => window.LangclipApp;
  const api = (u, o) => App().api(u, o);
  const jsonPost = (u, b) => App().jsonPost(u, b);
  const toast = (m, ms) => App() && App().toast(m, ms);
  const esc = (s) => (App() ? App().esc(s) : String(s || ""));
  const SVGNS = "http://www.w3.org/2000/svg";

  const CONT = [
    { id: "asia", ko: "아시아" },
    { id: "europe", ko: "유럽" },
    { id: "africa", ko: "아프리카" },
    { id: "namerica", ko: "북아메리카" },
    { id: "samerica", ko: "남아메리카" },
    { id: "oceania", ko: "오세아니아" },
  ];
  const CONT_KO = Object.fromEntries(CONT.map((c) => [c.id, c.ko]));
  const COLOR = {
    asia: "#F5B942",
    europe: "#38BDF8",
    africa: "#F97316",
    namerica: "#34D399",
    samerica: "#A78BFA",
    oceania: "#22D3EE",
  };
  const OCEAN_DARK = "#122036";
  const OCEAN_LIGHT = "#F4FAFF";
  const LAND_DARK = "#1E293B";
  const LAND_LIGHT = "#DCE6F0";
  const TOP_H = 56;
  const MAP_GUIDE_KEY = "lc_map_guide_v1";
  const MAP_SORT_LABEL = {
    cont: "대륙별",
    todo: "미완료 우선",
    cost_asc: "필요 별수 적은 순",
    cost_desc: "필요 별수 많은 순",
  };
  const TOUR_STEPS = [
    { sel: "#btn-prog", msg: "진행도를 누르면 전체 국가 목록을 보고 원하는 나라를 바로 검색할 수 있어요.", btn: "다음" },
    { sel: "#btn-star", msg: "별을 누르면 별을 모으는 방법과 획득 수량을 확인할 수 있어요.", btn: "확인" },
  ];
  const acctPrefix = () => {
    const s = App() && App().S;
    return s && s.account && s.account.uid ? s.account.uid + ":" : "";
  };

  let MAP = null;
  let BY_ID = {};
  let ST = {
    round: 1, balance: 0, earned: 0, spent: 0,
    lit: {}, inv: {}, cont: {}, badges: [],
    total_countries: 175, lit_count: 0, world_done: false,
  };
  let busy = false;
  let bound = false;
  let ghostGuardUntil = 0;

  const V = { k: 0, tx: 0, ty: 0, W: 0, H: 0, fitK: 1 };

  const costOf = (c) => Number(c.cost || 1) * Math.max(1, Number(ST.round || 1));
  const invOf = (c) => Math.min(Number((ST.inv || {})[c.id] || 0), costOf(c));
  const remainOf = (c) => Math.max(0, costOf(c) - invOf(c));
  const isLit = (c) => !!(ST.lit && ST.lit[c.id]);
  const litCount = () => (MAP ? MAP.countries.filter((c) => isLit(c)).length : Number(ST.lit_count || 0));

  function el(tag, attrs = {}) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (p, s) => (p >> s) & 255;
    const r = Math.round(ch(pa, 16) + (ch(pb, 16) - ch(pa, 16)) * t);
    const g = Math.round(ch(pa, 8) + (ch(pb, 8) - ch(pa, 8)) * t);
    const bl = Math.round(ch(pa, 0) + (ch(pb, 0) - ch(pa, 0)) * t);
    return "#" + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
  }

  function popText(p) {
    p = Number(p || 0);
    if (p >= 1e8) {
      const eok = Math.floor(p / 1e8);
      const man = Math.round((p % 1e8) / 1e4);
      return man ? `${eok}억 ${man.toLocaleString()}만 명` : `${eok}억 명`;
    }
    if (p >= 1e4) return `${Math.round(p / 1e4).toLocaleString()}만 명`;
    return `${p.toLocaleString()}명`;
  }

  function badgeHTML(item, lg) {
    const c = item && item.c ? BY_ID[item.c] : null;
    if (c && c.a2) {
      return `<span class="flag-badge${lg ? " lg" : ""}"><img src="https://flagcdn.com/w80/${esc(c.a2)}.png" alt="${esc(c.ko)}" /></span>`;
    }
    return `<span class="flag-badge is-num${lg ? " lg" : ""}">${esc((item && item.r) || 1)}</span>`;
  }

  const ICON_STAR = '<svg viewBox="0 0 24 24" width="44" height="44" style="color:#FBBF24"><use href="#i-fstar"/></svg>';

  function mapPopup({ ic = "", t = "", s = "", btns = [{ label: "확인" }] }) {
    const pop = $("#map-pop");
    if (!pop) return;
    const tst = $("#toast");
    if (tst) tst.hidden = true;
    const icEl = $("#mpop-ic");
    if (icEl) icEl.innerHTML = ic;
    $("#mpop-t").textContent = t;
    $("#mpop-s").textContent = s;
    const box = $("#mpop-btns");
    box.innerHTML = "";
    pop.classList.toggle("single", btns.length <= 1);
    btns.forEach((b) => {
      const x = document.createElement("button");
      x.type = "button";
      x.className = "btn " + (b.sub ? "ghost" : "primary");
      x.textContent = b.label;
      x.onclick = () => { pop.hidden = true; if (b.fn) b.fn(); };
      box.appendChild(x);
    });
    pop.hidden = false;
  }

  function measure() {
    const wrap = $("#map-wrap");
    if (!wrap || !MAP) return false;
    const r = wrap.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    V.W = r.width;
    V.H = r.height;
    V.fitK = Math.min(V.W / MAP.w, (V.H - TOP_H) / MAP.h);
    return true;
  }
  const minK = () => V.fitK * 0.92;
  const maxK = () => V.fitK * 16;

  function clampView() {
    if (!MAP || !V.W || !V.H) return;
    const mw = MAP.w * V.k, mh = MAP.h * V.k;
    V.tx = Math.min(V.W * 0.5, Math.max(V.W * 0.5 - mw, V.tx));
    V.ty = Math.min(V.H * 0.55, Math.max(V.H * 0.45 - mh, V.ty));
  }

  function apply() {
    const vp = $("#vp");
    if (!vp) return;
    vp.setAttribute("transform", `translate(${V.tx.toFixed(2)} ${V.ty.toFixed(2)}) scale(${V.k.toFixed(4)})`);
  }

  function fitAll(animate) {
    if (!MAP || !measure()) return;
    const k = V.fitK;
    const tx = (V.W - MAP.w * k) / 2;
    const ty = TOP_H + (V.H - TOP_H - MAP.h * k) / 2;
    if (animate) flyTo(k, tx, ty);
    else { V.k = k; V.tx = tx; V.ty = ty; apply(); }
  }

  let flyRaf = 0;
  function flyTo(k, tx, ty, ms = 440) {
    cancelAnimationFrame(flyRaf);
    const s = { k: V.k, tx: V.tx, ty: V.ty }, t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - p, 3);
      V.k = s.k + (k - s.k) * e;
      V.tx = s.tx + (tx - s.tx) * e;
      V.ty = s.ty + (ty - s.ty) * e;
      apply();
      if (p < 1) flyRaf = requestAnimationFrame(step);
    };
    flyRaf = requestAnimationFrame(step);
  }

  function zoomAt(f, sx, sy, animate) {
    if (!MAP || !V.W) return;
    const k = Math.min(maxK(), Math.max(minK(), V.k * f));
    const mx = (sx - V.tx) / V.k, my = (sy - V.ty) / V.k;
    const tx = sx - mx * k, ty = sy - my * k;
    if (animate) {
      const sv = { k: V.k, tx: V.tx, ty: V.ty };
      V.k = k; V.tx = tx; V.ty = ty; clampView();
      const tgt = { k: V.k, tx: V.tx, ty: V.ty };
      Object.assign(V, sv);
      flyTo(tgt.k, tgt.tx, tgt.ty, 300);
    } else {
      V.k = k; V.tx = tx; V.ty = ty; clampView(); apply();
    }
  }

  function buildMap() {
    const land = $("#g-land");
    if (!land || !MAP) return;
    land.innerHTML = "";
    MAP.countries.forEach((c) => {
      const p = el("path", { d: c.d, class: "land", "data-id": c.id });
      c.el = p;
      land.appendChild(p);
    });
  }

  function fillOf(c, landBase = LAND_DARK) {
    if (isLit(c)) return COLOR[c.c];
    const r = invOf(c) / Math.max(1, costOf(c));
    return r > 0 ? mix(landBase, COLOR[c.c], 0.18 + 0.42 * r) : landBase;
  }

  function paint() {
    const glow = $("#g-glow");
    if (!glow || !MAP) return;
    const total = MAP.countries.length;
    const ratio = total > 0 ? Math.min(1, litCount() / total) : 0;
    const ocean = mix(OCEAN_DARK, OCEAN_LIGHT, ratio);
    const scr = $("#s-map"), wrap = $("#map-wrap");
    if (scr) {
      scr.style.backgroundColor = ocean;
      scr.classList.toggle("is-light", ratio >= 0.52);
    }
    if (wrap) wrap.style.backgroundColor = ocean;
    const landBase = mix(LAND_DARK, LAND_LIGHT, ratio);
    glow.innerHTML = "";
    MAP.countries.forEach((c) => {
      if (!c.el) return;
      const lit = isLit(c);
      c.el.classList.toggle("lit", lit);
      c.el.style.fill = fillOf(c, landBase);
      if (lit) glow.appendChild(el("path", { d: c.d, class: "glow", fill: COLOR[c.c] }));
    });
  }

  let sweepTimer = 0;
  function playOceanSweep() {
    const sw = $("#ocean-sweep");
    if (!sw) return;
    clearTimeout(sweepTimer);
    sw.classList.remove("go");
    void sw.offsetWidth;
    sw.classList.add("go");
    sweepTimer = setTimeout(() => sw.classList.remove("go"), 1600);
  }

  function ripple(c) {
    const fx = $("#g-fx");
    if (!fx || !c || !c.el) return;
    const r = Math.max(14, Math.min(60, Math.max(c.bb[2] - c.bb[0], c.bb[3] - c.bb[1]) * 0.8));
    const ci = el("circle", { cx: c.lx, cy: c.ly, r, class: "ripple", stroke: COLOR[c.c] });
    fx.appendChild(ci);
    setTimeout(() => ci.remove(), 1200);
    c.el.classList.remove("flash");
    void c.el.getBBox();
    c.el.classList.add("flash");
  }

  function renderBadges() {
    const box = $("#map-badges");
    if (!box) return;
    const list = ST.badges || [];
    box.innerHTML = list.map((b, i) => {
      const c = b && b.c ? BY_ID[b.c] : null;
      if (c && c.a2) {
        return `<button type="button" class="mbadge" data-bi="${i}" aria-label="${esc(c.ko)} (${b.r}번째 완성)"><img src="https://flagcdn.com/w80/${esc(c.a2)}.png" alt="${esc(c.ko)}" /></button>`;
      }
      return `<button type="button" class="mbadge is-num" data-bi="${i}" aria-label="${b.r}번째 완성">${esc(b.r)}</button>`;
    }).join("");
  }

  function renderTop(bump) {
    if (!MAP) return;
    const total = MAP.countries.length;
    const cnt = litCount();
    const mp = $("#m-prog");
    if (mp) mp.textContent = `${cnt} / ${total}`;
    const mr = $("#m-round");
    if (mr) mr.textContent = `${ST.round || 1}회차`;
    const ms = $("#m-star");
    if (ms) {
      ms.textContent = String(ST.balance || 0);
      if (bump && ms.animate) {
        ms.animate([{ transform: "scale(1.3)" }, { transform: "scale(1)" }], { duration: 360, easing: "ease-out" });
      }
    }
    const devBtn = $("#btn-map-dev");
    renderBadges();
    let nb = $("#btn-next");
    const done = total > 0 && cnt >= total;
    if (devBtn) devBtn.hidden = done;
    const helpBtn = $("#btn-map-help");
    if (helpBtn) helpBtn.hidden = false;
    const scr = $("#s-map");
    if (done && !nb && scr) {
      nb = document.createElement("button");
      nb.type = "button";
      nb.id = "btn-next";
      nb.className = "btn primary next-round";
      nb.textContent = "배지 획득";
      nb.onclick = openBadgePicker;
      scr.appendChild(nb);
    } else if (!done && nb) {
      nb.remove();
    }
  }

  let CUR = null;
  function openCountry(c, { guardGhost = false } = {}) {
    if (!c) return;
    if (CUR && CUR.el) CUR.el.classList.remove("sel");
    CUR = c;
    if (c.el) {
      c.el.classList.add("sel");
      c.el.parentNode.appendChild(c.el);
    }
    renderCountry();
    if (guardGhost) ghostGuardUntil = Date.now() + 400;
    $("#sh-country").hidden = false;
  }

  function closeCountry() {
    const sh = $("#sh-country");
    if (sh) sh.hidden = true;
    if (CUR && CUR.el) CUR.el.classList.remove("sel");
    CUR = null;
  }

  function renderCountry() {
    const c = CUR;
    if (!c) return;
    const cost = costOf(c), inv = invOf(c), rem = remainOf(c), bal = Number(ST.balance || 0);
    const lit = isLit(c);
    $("#cs-dot").style.background = lit ? COLOR[c.c] : "#CBD5E1";
    $("#cs-ko").textContent = c.ko;
    $("#cs-en").textContent = c.en;
    $("#cs-cont").textContent = CONT_KO[c.c] || "";
    $("#cs-pop").textContent = popText(c.pop);
    $("#cs-cost").textContent = `${cost}개`;
    const showBar = !lit && cost > 1 && inv > 0;
    $("#cs-barwrap").hidden = !showBar;
    $("#cs-barn").textContent = `${inv} / ${cost}`;
    $("#cs-bar").style.width = `${Math.min(100, (inv / Math.max(1, cost)) * 100)}%`;
    $("#cs-done").hidden = !lit;
    const box = $("#cs-btns");
    box.innerHTML = "";
    const add = (label, cls, fn, dis) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn " + (cls || "primary");
      b.textContent = label;
      if (dis || busy) b.disabled = true;
      if (fn) b.onclick = fn;
      box.appendChild(b);
    };
    if (lit) {
      add("닫기", "ghost", closeCountry);
    } else if (bal <= 0) {
      add("닫기", "ghost", closeCountry);
      add("별이 부족해요", "primary", null, true);
    } else if (bal >= rem) {
      add("닫기", "ghost", closeCountry);
      add(`별 ${rem}개로 빛 밝히기`, "primary", () => invest(c, rem));
    } else if (bal === 1) {
      add("닫기", "ghost", closeCountry);
      add("1개 넣기", "primary", () => invest(c, 1));
    } else {
      add("1개 넣기", "ghost", () => invest(c, 1));
      add(`${bal}개 모두 넣기`, "primary", () => invest(c, bal));
    }
  }

  async function invest(c, n) {
    if (busy || !c) return;
    busy = true;
    renderCountry();
    try {
      const r = await jsonPost("/api/world/light", { code: c.id, amount: n });
      if (r && r.state) ST = r.state;
      paint();
      renderTop();
      renderCountry();
      if (!r.now_lit) {
        if (c.el) { c.el.classList.remove("flash"); void c.el.getBBox(); c.el.classList.add("flash"); }
        return;
      }
      ripple(c);
      if (r.continent_bonus > 0 && r.continent_done) {
        setTimeout(() => mapPopup({
          ic: ICON_STAR,
          t: `${CONT_KO[r.continent_done]}의 모든 나라를 밝혔어요`,
          s: `대륙 완성 보너스로 별 ${r.continent_bonus}개를 받았어요.`,
          btns: [{ label: "확인", fn: renderCountry }],
        }), 650);
        return;
      }
      if (ST.world_done) {
        setTimeout(() => {
          closeCountry();
          fitAll(true);
          setTimeout(() => playOceanSweep(), 380);
          setTimeout(() => celebrate(), 1950);
        }, 650);
      }
    } catch (e) {
      toast(e.message || "별 투입에 실패했습니다", 2600);
    } finally {
      busy = false;
      renderCountry();
    }
  }

  function celebrate() {
    mapPopup({
      t: "축하합니다!",
      s: "모든 국가에 빛을 밝혔습니다.",
      btns: [{ label: "닫기", sub: true }, { label: "배지 획득", fn: openBadgePicker }],
    });
  }

  function renderBadgePicker() {
    if (!MAP) return;
    const q = ($("#bp-q").value || "").trim().toLowerCase();
    const box = $("#bp-body");
    let html = "";
    CONT.forEach((ct) => {
      const all = MAP.countries.filter((c) => c.c === ct.id);
      const list = q ? all.filter((c) => c.ko.toLowerCase().includes(q) || c.en.toLowerCase().includes(q)) : all;
      if (!list.length) return;
      html += `<div class="ls-sec"><span><i style="background:${COLOR[ct.id]}"></i>${ct.ko}</span><b>${list.length}개국</b></div>`;
      list.forEach((c) => {
        const flag = c.a2 ? `<span class="flag-badge sm"><img src="https://flagcdn.com/w80/${esc(c.a2)}.png" alt="" loading="lazy" /></span>` : "";
        html += `<button type="button" class="ls-row" data-bid="${esc(c.id)}"><span class="bp-left">${flag}<span class="ls-n">${esc(c.ko)}<small>${esc(c.en)}</small></span></span></button>`;
      });
    });
    box.innerHTML = html || `<p class="ls-empty">검색 결과가 없어요</p>`;
  }

  function openBadgePicker() {
    if (!MAP) return;
    $("#bp-q").value = "";
    renderBadgePicker();
    $("#sh-badge-pick").hidden = false;
    $("#bp-body").scrollTop = 0;
  }

  function confirmBadgeCountry(c) {
    if (!c) return;
    const nextR = Number(ST.round || 1) + 1;
    mapPopup({
      ic: badgeHTML({ c: c.id, r: ST.round || 1 }, true),
      t: `${c.ko} 배지를 획득할까요?`,
      s: `우상단에 배지가 추가되고 ${nextR}회차가 시작돼요.\n(필요한 별 ${nextR}배)`,
      btns: [{ label: "취소", sub: true }, { label: "획득", fn: () => nextRound(c.id) }],
    });
  }

  async function nextRound(code) {
    if (busy) return;
    busy = true;
    try {
      const r = await jsonPost("/api/world/next-round", { code: code || "" });
      if (r && r.state) ST = r.state;
      closeCountry();
      paint();
      renderTop(true);
      fitAll(true);
      setTimeout(() => toast(`${ST.round}회차가 시작됐어요`), 450);
    } catch (e) {
      toast(e.message || "다음 회차 시작에 실패했습니다", 2600);
    } finally {
      busy = false;
    }
  }

  let mapSort = "cont";
  function syncMapSortUI() {
    const btn = $("#btn-map-sort");
    if (btn) btn.textContent = (MAP_SORT_LABEL[mapSort] || "대륙별") + " ▾";
    document.querySelectorAll("#sh-map-sort [data-msort]").forEach((opt) => {
      opt.classList.toggle("on", opt.dataset.msort === mapSort);
    });
  }

  function countryRowHTML(c) {
    let st, cls = "";
    if (isLit(c)) { st = "밝힘"; cls = " lit"; }
    else if (invOf(c) > 0) st = `${invOf(c)} / ${costOf(c)}`;
    else st = `별 ${costOf(c)}개`;
    return `<button type="button" class="ls-row" data-id="${esc(c.id)}"><span class="ls-n">${esc(c.ko)}<small>${esc(c.en)}</small></span><span class="ls-s${cls}">${esc(st)}</span></button>`;
  }

  function renderList() {
    if (!MAP) return;
    syncMapSortUI();
    const q = ($("#ls-q").value || "").trim().toLowerCase();
    const match = (c) => !q || c.ko.toLowerCase().includes(q) || c.en.toLowerCase().includes(q);
    const box = $("#ls-body");
    let html = "";
    if (mapSort === "cont") {
      CONT.forEach((ct) => {
        const all = MAP.countries.filter((c) => c.c === ct.id);
        const list = all.filter(match);
        if (!list.length) return;
        const lit = all.filter((c) => isLit(c)).length;
        html += `<div class="ls-sec"><span><i style="background:${COLOR[ct.id]}"></i>${ct.ko}</span><b>${lit} / ${all.length}</b></div>`;
        list.forEach((c) => { html += countryRowHTML(c); });
      });
    } else {
      const list = MAP.countries.filter(match).slice();
      const cmpKo = (a, b) => a.ko.localeCompare(b.ko, "ko");
      if (mapSort === "todo") {
        list.sort((a, b) => ((isLit(a) ? 1 : 0) - (isLit(b) ? 1 : 0))
          || ((invOf(b) > 0 ? 1 : 0) - (invOf(a) > 0 ? 1 : 0))
          || (costOf(a) - costOf(b))
          || cmpKo(a, b));
      } else if (mapSort === "cost_asc") {
        list.sort((a, b) => (costOf(a) - costOf(b)) || cmpKo(a, b));
      } else if (mapSort === "cost_desc") {
        list.sort((a, b) => (costOf(b) - costOf(a)) || cmpKo(a, b));
      }
      list.forEach((c) => { html += countryRowHTML(c); });
    }
    box.innerHTML = html || `<p class="ls-empty">검색 결과가 없어요</p>`;
  }

  function openList() {
    $("#ls-q").value = "";
    renderList();
    $("#sh-list").hidden = false;
    $("#ls-body").scrollTop = 0;
  }

  function flyToCountry(c) {
    if (!c || !measure()) return;
    const [x0, y0, x1, y1] = c.bb;
    const bw = Math.max(4, x1 - x0), bh = Math.max(4, y1 - y0);
    const availW = V.W - 48, availH = V.H - TOP_H - 24;
    const k = Math.min(maxK() * 0.6, Math.max(V.fitK, Math.min(availW / bw, availH / bh)));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const sv = { k: V.k, tx: V.tx, ty: V.ty };
    V.k = k; V.tx = V.W / 2 - cx * k; V.ty = TOP_H + 12 + availH / 2 - cy * k;
    clampView();
    const tgt = { k: V.k, tx: V.tx, ty: V.ty };
    Object.assign(V, sv);
    flyTo(tgt.k, tgt.tx, tgt.ty, 620);
  }

  function bindGestures() {
    const svg = $("#map");
    if (!svg) return;
    const P = new Map();
    let G = null;
    let lastTap = { t: 0, x: 0, y: 0 };
    let lastDragAt = 0;
    let lastOpenAt = 0;
    let lastPointerEndAt = 0;

    const idAt = (x, y) => {
      const hit = document.elementFromPoint(x, y);
      const p = hit && hit.closest ? hit.closest("[data-id]") : null;
      return p ? (p.getAttribute("data-id") || "") : "";
    };
    const hitIdNear = (x, y) => {
      for (const [dx, dy] of [[0, 0], [-6, 0], [6, 0], [0, -6], [0, 6], [-12, 0], [12, 0], [0, -12], [0, 12], [-8, -8], [8, -8], [-8, 8], [8, 8]]) {
        const id = idAt(x + dx, y + dy);
        if (id && BY_ID[id]) return id;
      }
      return "";
    };

    svg.addEventListener("pointerdown", (e) => {
      if (!MAP) return;
      P.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cancelAnimationFrame(flyRaf);
      if (P.size === 1) {
        G = {
          mode: "pan", x: e.clientX, y: e.clientY, tx: V.tx, ty: V.ty,
          moved: false, pinched: false, captured: false,
          downId: (e.target && e.target.closest && e.target.closest("[data-id]"))
            ? (e.target.closest("[data-id]").getAttribute("data-id") || "")
            : hitIdNear(e.clientX, e.clientY),
        };
      } else if (P.size === 2) {
        const [a, b] = [...P.values()];
        G = G || {};
        G.mode = "pinch"; G.pinched = true; G.moved = true;
        G.d = Math.hypot(a.x - b.x, a.y - b.y);
        G.k = V.k; G.tx = V.tx; G.ty = V.ty;
        const r = svg.getBoundingClientRect();
        G.mx = (a.x + b.x) / 2 - r.left; G.my = (a.y + b.y) / 2 - r.top;
      }
    });

    svg.addEventListener("pointermove", (e) => {
      if (!P.has(e.pointerId) || !G) return;
      P.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (G.mode === "pan" && P.size === 1) {
        const dx = e.clientX - G.x, dy = e.clientY - G.y;
        if (!G.moved && Math.hypot(dx, dy) > 14) {
          G.moved = true;
          svg.classList.add("dragging");
          if (!G.captured) {
            G.captured = true;
            try { svg.setPointerCapture(e.pointerId); } catch (_) {}
          }
        }
        if (G.moved) {
          lastDragAt = Date.now();
          V.tx = G.tx + dx; V.ty = G.ty + dy; clampView(); apply();
        }
      } else if (G.mode === "pinch" && P.size >= 2) {
        const [a, b] = [...P.values()];
        const r = svg.getBoundingClientRect();
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        const k = Math.min(maxK(), Math.max(minK(), G.k * (d / G.d)));
        const px = (G.mx - G.tx) / G.k, py = (G.my - G.ty) / G.k;
        lastDragAt = Date.now();
        V.k = k; V.tx = mx - px * k; V.ty = my - py * k;
        clampView(); apply();
      }
    });

    const endPointer = (e) => {
      if (!P.has(e.pointerId)) return;
      P.delete(e.pointerId);
      svg.classList.remove("dragging");
      if (!G) return;
      if (P.size === 1 && G.mode === "pinch") {
        const [a] = [...P.values()];
        G = { mode: "pan", x: a.x, y: a.y, tx: V.tx, ty: V.ty, moved: true, pinched: true, downId: "" };
        return;
      }
      if (P.size === 0) {
        const g = G; G = null;
        lastPointerEndAt = Date.now();
        if (e.type === "pointerup" && !g.moved && !g.pinched) {
          onTap(e.clientX, e.clientY, g.downId);
        }
      }
    };
    svg.addEventListener("pointerup", endPointer);
    svg.addEventListener("pointercancel", endPointer);
    svg.addEventListener("touchend", (e) => {
      if (MAP && (G || Date.now() - lastPointerEndAt < 120)) {
        e.preventDefault();
      }
    }, { passive: false });
    svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top, false);
    }, { passive: false });

    const gLand = $("#g-land");
    if (gLand) {
      gLand.addEventListener("click", (e) => {
        if (Date.now() - lastDragAt < 360 || Date.now() - lastOpenAt < 360) return;
        const p = e.target && e.target.closest ? e.target.closest("[data-id]") : null;
        const id = p ? (p.getAttribute("data-id") || "") : "";
        if (id && BY_ID[id]) {
          lastOpenAt = Date.now();
          openCountry(BY_ID[id]);
        }
      });
    }

    function onTap(x, y, downId) {
      const id = (downId && BY_ID[downId]) ? downId : hitIdNear(x, y);
      if (id && BY_ID[id]) {
        lastOpenAt = Date.now();
        lastTap.t = 0;
        openCountry(BY_ID[id], { guardGhost: true });
        return;
      }
      const now = performance.now();
      const r = svg.getBoundingClientRect();
      if (now - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
        zoomAt(2, x - r.left, y - r.top, true);
        lastTap.t = 0;
      } else {
        lastTap = { t: now, x, y };
      }
    }
  }

  let tourIdx = -1;
  function positionMapTour() {
    const wrap = $("#map-tour");
    if (!wrap || wrap.hidden || tourIdx < 0 || tourIdx >= TOUR_STEPS.length) return;
    const step = TOUR_STEPS[tourIdx];
    const target = $(step.sel);
    const hole = $("#mtour-hole"), ring = $("#mtour-ring"), tip = $("#mtour-tip"), arrow = $("#mtour-arrow");
    if (!target || !hole || !ring || !tip || !arrow) return;
    const r = target.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const hx = Math.max(4, r.left - 8), hy = Math.max(4, r.top - 4);
    const hw = r.width + 16, hh = r.height + 8;
    [hole, ring].forEach((elR) => {
      elR.setAttribute("x", String(hx));
      elR.setAttribute("y", String(hy));
      elR.setAttribute("width", String(hw));
      elR.setAttribute("height", String(hh));
    });
    $("#mtour-msg").textContent = step.msg;
    $("#mtour-step").textContent = `${tourIdx + 1} / ${TOUR_STEPS.length}`;
    $("#mtour-next").textContent = step.btn;
    const vw = window.innerWidth;
    const tipW = Math.min(276, vw - 32);
    tip.style.width = `${tipW}px`;
    const cx = r.left + r.width / 2;
    const left = Math.max(16, Math.min(vw - tipW - 16, cx - tipW / 2));
    tip.style.left = `${left}px`;
    tip.style.top = `${r.bottom + 14}px`;
    arrow.style.left = `${Math.max(16, Math.min(tipW - 26, cx - left - 5))}px`;
  }

  function startMapTour() {
    const scr = $("#s-map"), wrap = $("#map-tour");
    if (!scr || !scr.classList.contains("is-active") || !wrap) return;
    tourIdx = 0;
    wrap.hidden = false;
    positionMapTour();
  }

  function closeMapTour() {
    tourIdx = -1;
    const wrap = $("#map-tour");
    if (wrap) wrap.hidden = true;
  }

  function openMapGuide() {
    const elG = $("#map-guide");
    if (elG) elG.hidden = false;
  }

  function closeMapGuide({ startTour = false } = {}) {
    const elG = $("#map-guide");
    if (elG) elG.hidden = true;
    try { localStorage.setItem(acctPrefix() + MAP_GUIDE_KEY, "1"); } catch (_) {}
    if (startTour) requestAnimationFrame(() => startMapTour());
  }

  function maybeShowMapGuide() {
    if (hasOverlay()) return;
    const scr = $("#s-map");
    if (!scr || !scr.classList.contains("is-active")) return;
    try {
      if (localStorage.getItem(acctPrefix() + MAP_GUIDE_KEY) !== "1") openMapGuide();
    } catch (_) {}
  }

  async function runDevAction(action) {
    if (busy || !action) return;
    busy = true;
    try {
      const r = await jsonPost("/api/world/dev", { action });
      if (r && r.state) ST = r.state;
      paint();
      renderTop(action === "stars10" || action === "stars100");
      renderCountry();
      if (action === "stars10") toast("테스트용 별 10개 추가");
      else if (action === "stars100") toast("테스트용 별 100개 추가");
      else if (action === "badge") toast("완성 배지 1개 추가");
      else if (action === "reset") {
        $("#sh-map-dev").hidden = true;
        closeCountry();
        fitAll(true);
        toast("지도를 초기화했습니다");
      } else if (action === "almost" && r.focus && BY_ID[r.focus]) {
        $("#sh-map-dev").hidden = true;
        flyToCountry(BY_ID[r.focus]);
        setTimeout(() => openCountry(BY_ID[r.focus]), 260);
        toast(`${BY_ID[r.focus].ko}만 남았습니다`);
      }
    } catch (e) {
      toast(e.message || "테스트 실행 실패", 2600);
    } finally {
      busy = false;
    }
  }

  function bindUI() {
    if (bound) return;
    bound = true;
    bindGestures();
    const zIn = $("#z-in"), zOut = $("#z-out"), zFit = $("#z-fit");
    if (zIn) zIn.onclick = () => zoomAt(1.8, V.W / 2, TOP_H + (V.H - TOP_H) / 2, true);
    if (zOut) zOut.onclick = () => zoomAt(1 / 1.8, V.W / 2, TOP_H + (V.H - TOP_H) / 2, true);
    if (zFit) zFit.onclick = () => fitAll(true);

    const bp = $("#btn-prog");
    if (bp) bp.onclick = openList;
    const shCountry = $("#sh-country");
    if (shCountry) {
      shCountry.addEventListener("click", (e) => {
        if (Date.now() < ghostGuardUntil) {
          e.stopPropagation();
          e.preventDefault();
        }
      }, true);
    }
    const csBg = $("#cs-bg");
    if (csBg) csBg.onclick = () => { if (Date.now() >= ghostGuardUntil) closeCountry(); };
    const lsBg = $("#ls-bg");
    if (lsBg) lsBg.onclick = () => { $("#sh-list").hidden = true; };
    const bSort = $("#btn-map-sort");
    if (bSort) bSort.onclick = () => { syncMapSortUI(); $("#sh-map-sort").hidden = false; };
    const msBg = $("#ms-bg");
    if (msBg) msBg.onclick = () => { $("#sh-map-sort").hidden = true; };
    document.querySelectorAll("#sh-map-sort [data-msort]").forEach((opt) => {
      opt.onclick = () => {
        mapSort = opt.dataset.msort || "cont";
        $("#sh-map-sort").hidden = true;
        renderList();
        const body = $("#ls-body");
        if (body) body.scrollTop = 0;
      };
    });
    const lsQ = $("#ls-q");
    if (lsQ) lsQ.addEventListener("input", renderList);
    const lsBody = $("#ls-body");
    if (lsBody) {
      lsBody.addEventListener("click", (e) => {
        const r = e.target.closest(".ls-row");
        if (!r) return;
        const c = BY_ID[r.dataset.id];
        $("#sh-list").hidden = true;
        flyToCountry(c);
        openCountry(c);
      });
    }
    const badges = $("#map-badges");
    if (badges) {
      badges.addEventListener("click", (e) => {
        const b = e.target.closest(".mbadge");
        if (!b) return;
        const item = (ST.badges || [])[Number(b.dataset.bi)];
        if (!item) return;
        const c = item.c ? BY_ID[item.c] : null;
        mapPopup({
          ic: badgeHTML(item, true),
          t: `${item.r}번째 완성`,
          s: [c ? c.ko : "", item.d || ""].filter(Boolean).join("\n"),
          btns: [{ label: "확인" }],
        });
      });
    }
    const mpopBg = $("#mpop-bg");
    if (mpopBg) mpopBg.onclick = () => { $("#map-pop").hidden = true; };

    const bStar = $("#btn-star");
    if (bStar) bStar.onclick = () => { $("#sh-stars").hidden = false; };
    const ssBg = $("#ss-bg");
    if (ssBg) ssBg.onclick = () => { $("#sh-stars").hidden = true; };
    const ssClose = $("#ss-close");
    if (ssClose) ssClose.onclick = () => { $("#sh-stars").hidden = true; };

    const bpBg = $("#bp-bg");
    if (bpBg) bpBg.onclick = () => { $("#sh-badge-pick").hidden = true; };
    const bpQ = $("#bp-q");
    if (bpQ) bpQ.addEventListener("input", renderBadgePicker);
    const bpBody = $("#bp-body");
    if (bpBody) {
      bpBody.addEventListener("click", (e) => {
        const r = e.target.closest("[data-bid]");
        if (!r) return;
        const c = BY_ID[r.dataset.bid];
        $("#sh-badge-pick").hidden = true;
        confirmBadgeCountry(c);
      });
    }

    const bHelp = $("#btn-map-help");
    if (bHelp) bHelp.onclick = openMapGuide;
    const mgOk = $("#mg-ok");
    if (mgOk) mgOk.onclick = () => closeMapGuide({ startTour: true });
    const mgBg = $("#mg-bg");
    if (mgBg) mgBg.onclick = () => closeMapGuide({ startTour: false });
    const mtNext = $("#mtour-next");
    if (mtNext) {
      mtNext.onclick = () => {
        if (tourIdx + 1 < TOUR_STEPS.length) { tourIdx++; positionMapTour(); }
        else closeMapTour();
      };
    }

    const bDev = $("#btn-map-dev");
    if (bDev) bDev.onclick = () => { $("#sh-map-dev").hidden = false; };
    const mdvBg = $("#mdv-bg");
    if (mdvBg) mdvBg.onclick = () => { $("#sh-map-dev").hidden = true; };
    document.querySelectorAll("#sh-map-dev [data-mdev]").forEach((btn) => {
      btn.onclick = () => runDevAction(btn.dataset.mdev);
    });
    const mReset = $("#mdev-reset");
    if (mReset) mReset.onclick = () => runDevAction("reset");

    window.addEventListener("resize", () => {
      positionMapTour();
      if (!MAP || !V.k) return;
      const cx = (V.W / 2 - V.tx) / V.k, cy = (V.H / 2 - V.ty) / V.k;
      const rel = V.k / V.fitK;
      if (!measure()) return;
      V.k = V.fitK * rel;
      V.tx = V.W / 2 - cx * V.k;
      V.ty = V.H / 2 - cy * V.k;
      clampView();
      apply();
    });
  }

  let initPromise = null;
  async function ensureMap() {
    if (MAP) return;
    if (!initPromise) {
      initPromise = api("/world_map.json").then((data) => {
        MAP = data;
        BY_ID = {};
        MAP.countries.forEach((c) => { BY_ID[c.id] = c; });
        buildMap();
        bindUI();
      }).catch((e) => {
        initPromise = null;
        throw e;
      });
    }
    await initPromise;
  }

  async function load() {
    bindUI();
    try {
      await ensureMap();
      const r = await api("/api/world");
      ST = r;
      paint();
      renderTop(false);
    } catch (e) {
      if (window.logErr) window.logErr("world:load", e);
    }
  }

  function onShow() {
    bindUI();
    load().then(() => {
      requestAnimationFrame(() => {
        if (!V.k) fitAll(false);
        else { measure(); clampView(); apply(); }
      });
    });
    setTimeout(maybeShowMapGuide, 160);
  }

  function hasOverlay() {
    const mp = $("#map-pop"), mg = $("#map-guide"), mt = $("#map-tour"), sc = $("#sh-country"),
      sl = $("#sh-list"), sms = $("#sh-map-sort"), sd = $("#sh-map-dev"), ss = $("#sh-stars"), bp = $("#sh-badge-pick");
    return (mp && !mp.hidden) || (mg && !mg.hidden) || (mt && !mt.hidden) || (sc && !sc.hidden)
      || (sl && !sl.hidden) || (sms && !sms.hidden) || (sd && !sd.hidden) || (ss && !ss.hidden) || (bp && !bp.hidden);
  }

  function closeOverlay() {
    const mp = $("#map-pop");
    if (mp && !mp.hidden) { mp.hidden = true; return true; }
    const mt = $("#map-tour");
    if (mt && !mt.hidden) { closeMapTour(); return true; }
    const mg = $("#map-guide");
    if (mg && !mg.hidden) { closeMapGuide({ startTour: false }); return true; }
    const bp = $("#sh-badge-pick");
    if (bp && !bp.hidden) { bp.hidden = true; return true; }
    const ss = $("#sh-stars");
    if (ss && !ss.hidden) { ss.hidden = true; return true; }
    const sd = $("#sh-map-dev");
    if (sd && !sd.hidden) { sd.hidden = true; return true; }
    const sc = $("#sh-country");
    if (sc && !sc.hidden) { closeCountry(); return true; }
    const sms = $("#sh-map-sort");
    if (sms && !sms.hidden) { sms.hidden = true; return true; }
    const sl = $("#sh-list");
    if (sl && !sl.hidden) { sl.hidden = true; return true; }
    return false;
  }

  function handleArrow(key) {
    if (!MAP || hasOverlay()) return false;
    const step = 60;
    if (key === "ArrowLeft") V.tx += step;
    else if (key === "ArrowRight") V.tx -= step;
    else if (key === "ArrowUp") V.ty += step;
    else if (key === "ArrowDown") V.ty -= step;
    else return false;
    clampView();
    apply();
    return true;
  }

  window.LCWorld = { load, onShow, hasOverlay, closeOverlay, closeGuide: closeMapGuide, handleArrow };
})();
