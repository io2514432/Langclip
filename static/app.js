/* =========================================================
   Langclip · 문장별 셰도잉  v3.8
   - 연속 재생 / 반복(문장 끝 자연 반복) / 별표 북마크
   - 전체 스크립트 · 최종 검증(완료 판정) · 원본 음성
   - 쉐도잉: 듣기 → 카운트다운 → 녹음 → 파형 겹치기 → 채점
   ========================================================= */
const __D={textContent:"",innerHTML:"",innerText:"",value:"",hidden:true,checked:false,disabled:false,dataset:{},style:{},children:[],scrollHeight:0,clientHeight:0,clientWidth:0,offsetHeight:0,width:0,height:0,readyState:0,classList:{add(){},remove(){},toggle(){},contains(){return false}},appendChild(){},removeChild(){},querySelector(){return null},querySelectorAll(){return []},addEventListener(){},removeEventListener(){},setAttribute(){},getAttribute(){return null},removeAttribute(){},focus(){},blur(){},closest(){return null},contains(){return false},scrollIntoView(){},getContext(){return null},play(){return Promise.resolve()},pause(){},load(){}};
const $ = (s) => document.querySelector(s) || __D;
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const S = {
  langFilter: "all",
  videos: [], cur: null, idx: 0,
  player: null, ready: false,
  sub: "both", repeat: false, rate: 1,
  seg: null, tick: null,
  takeBlob: null, takeUrl: null,
  notes: { sentences: [], words: [] },
  progress: null, word: null, lastResult: null,
  admin: true, lockUntil: 0,
  account: null, authRequired: false,
};
const acctPrefix = () => (S.account && S.account.uid ? S.account.uid + ":" : "");

/* 쉐도잉 상태 */
const SH = {
  phase: "idle",              // idle | listen | count | take | scoring | done
  dur: 1, ref: new Float32Array(0), user: [],
  playT: 0, raf: 0, cdTimer: 0, startAt: 0,
  stream: null, rec: null, chunks: [], actx: null, an: null, buf: null,
  audio: null, audioUrl: "", decoded: null, score: null, skipListen: false,
  meBuf: null, takeDecoded: null,
};

/* 백지 테스트 */
const VF = { on: false, stage: "recall", typed: {}, n: 0 };

/* ---------------- utils ---------------- */
function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.hidden = true), ms);
}
const LC = window.LCUtil;
const fmt = LC.fmt;
const esc = LC.esc;
const mmss = LC.mmss;
const ic = (id, cls = "ic") => `<svg class="${cls}"><use href="#${id}"/></svg>`;
const MEDALS = ["bronze", "silver", "gold"];
const LANG_LIST = [
  { code: "en", name: "English" }, { code: "es", name: "Español" },
];
const LANG_NAME = (c) => (LANG_LIST.find((l) => l.code === c) || {}).name || "English";
const LANG_TTS = { en: "en-US", es: "es-ES" };
const SHADOW_RATES = [
  { v: 1, name: "1.0x (기본)" },
  { v: 0.75, name: "0.75x (느리게)" },
  { v: 0.5, name: "0.5x (매우 느리게)" },
];
const getShadowRate = () => {
  try {
    const raw = parseFloat(localStorage.getItem(acctPrefix() + "lc_shadow_rate") || localStorage.getItem("lc_shadow_rate") || "1");
    return SHADOW_RATES.some((r) => r.v === raw) ? raw : 1;
  } catch (e) { return 1; }
};
const setShadowRate = (v) => {
  const rate = SHADOW_RATES.some((r) => r.v === v) ? v : 1;
  try {
    localStorage.setItem(acctPrefix() + "lc_shadow_rate", String(rate));
    localStorage.setItem("lc_shadow_rate", String(rate));
  } catch (e) {}
};
window.getShadowRate = getShadowRate;
const VOCAB_GUIDE_KEY = "lc_vocab_guide_v1";
const LIST_SORT_KEY = "lc_list_sort";
const LIST_SORTS = { todo: "미완료 우선", newest: "최신순", short: "짧은 순", long: "긴 순" };
const getListSort = () => {
  try {
    const k = localStorage.getItem(acctPrefix() + LIST_SORT_KEY) || localStorage.getItem(LIST_SORT_KEY) || "todo";
    return LIST_SORTS[k] ? k : "todo";
  } catch (e) { return "todo"; }
};
const setListSort = (k) => {
  const mode = LIST_SORTS[k] ? k : "todo";
  try {
    localStorage.setItem(acctPrefix() + LIST_SORT_KEY, mode);
    localStorage.setItem(LIST_SORT_KEY, mode);
  } catch (e) {}
};
const learnLang = () => {
  try {
    return localStorage.getItem(acctPrefix() + "lc_lang") || localStorage.getItem("lc_lang") || "en";
  } catch (e) { return "en"; }
};
const setLearnLang = (c) => {
  const code = c || "en";
  try {
    localStorage.setItem(acctPrefix() + "lc_lang", code);
    localStorage.setItem("lc_lang", code);
  } catch (e) {}
  S.langFilter = code;
  if (S.account && S.account.uid) {
    S.account.lang = code;
    jsonPost("/api/auth/lang", { lang: code }).catch(() => {});
  }
};

function renderLangChips() {
  const box = $("#lang-chips");
  if (!box) return;
  box.innerHTML = "";
  box.hidden = true;
}

function renderSettings() {
  const ab = $("#set-account");
  if (ab) {
    if (S.account && S.account.id) {
      ab.innerHTML = `<div class="sec-title" style="margin-top:14px">계정</div>
        <div class="set-group">
          <div class="set-row set-acct-row">
            <span class="set-n">${esc(S.account.id)}</span>
            <button type="button" class="set-acct-act danger" id="btn-logout">로그아웃</button>
          </div>
        </div>`;
      const lo = $("#btn-logout");
      if (lo) lo.onclick = () => openConfirmPop({
        html: "로그아웃 하시겠습니까?",
        cancelText: "취소",
        okText: "로그아웃",
        onOk: logoutAccount,
      });
    } else {
      ab.innerHTML = `<div class="sec-title" style="margin-top:14px">계정</div>
        <div class="set-group">
          <div class="set-row set-acct-row">
            <span class="set-n">${S.admin ? "관리자" : "로그인 필요"}</span>
            <button type="button" class="set-acct-act" id="btn-acct-login">로그인</button>
          </div>
        </div>`;
      const li = $("#btn-acct-login");
      if (li) li.onclick = () => showAuthGate(true);
    }
  }
  const box = $("#set-langs");
  if (!box) return;
  const cur = learnLang();
  box.innerHTML = `<div class="set-group">` + LANG_LIST.map((l) => `<button class="set-row${l.code === cur ? " on" : ""}" data-set="${l.code}">
      <span class="set-n">${esc(l.name)}</span>
      ${l.code === cur ? '<span class="set-ck">사용 중</span>' : ""}
    </button>`).join("") + `</div>`;
  box.querySelectorAll("[data-set]").forEach((el) => {
    el.onclick = () => {
      const code = el.dataset.set;
      if (!code || code === learnLang()) return;
      const found = LANG_LIST.find((x) => x.code === code);
      const name = found ? found.name : code;
      openConfirmPop({
        html: `학습 언어를 <b>${esc(name)}</b>로 변경하시겠습니까?<br />선택한 언어에 해당하는 영상만 표시됩니다.`,
        cancelText: "취소",
        okText: "변경",
        onOk: async () => {
          showSplash();
          setLearnLang(code);
          if (S.account) {
            S.account.lang = code;
            jsonPost("/api/auth/lang", { lang: code }).catch(() => {});
          }
          show("s-home");
          renderSettings();
          renderVideos();
          await loadHome();
          await waitFocusImage(500);
          reloadNotes();
          await hideSplash();
        },
      });
    };
  });
  const srBox = $("#set-shadow-rate");
  if (srBox) {
    const curRate = getShadowRate();
    srBox.innerHTML = `<div class="set-group">` + SHADOW_RATES.map((r) => `<button class="set-row${r.v === curRate ? " on" : ""}" data-srate="${r.v}">
        <span class="set-n">${esc(r.name)}</span>
        ${r.v === curRate ? '<span class="set-ck">사용 중</span>' : ""}
      </button>`).join("") + `</div>`;
    srBox.querySelectorAll("[data-srate]").forEach((el) => {
      el.onclick = () => {
        const v = Number(el.dataset.srate);
        if (!v || v === getShadowRate()) return;
        setShadowRate(v);
        renderSettings();
      };
    });
  }
  const tb = $("#set-tour");
  if (tb) {
    tb.innerHTML = `<div class="set-group"><button class="set-row" id="set-tour-btn">
        <span class="set-n">앱 사용법 익히기</span>
      </button></div>`;
    const b = $("#set-tour-btn");
    if (b) b.onclick = () => obShow(true);
  }
}
const medalHTML = (on) => {
  const set = new Set(on || []);
  return `<span class="m-med">${MEDALS.map((k) => `<svg class="med ${k}${set.has(k) ? " on" : ""}"><use href="#i-fstar"/></svg>`).join("")}</span>`;
};

function collapseVideoRows() {
  $$("#vlist .vexp").forEach((x) => { x.hidden = true; });
  $$("#vlist .vrow-wrap").forEach((x) => x.classList.remove("is-open"));
}

function openVocabGuide() {
  const el = $("#vocab-guide");
  if (el) el.hidden = false;
}
function closeVocabGuide() {
  const el = $("#vocab-guide");
  if (el) el.hidden = true;
  try { localStorage.setItem(acctPrefix() + VOCAB_GUIDE_KEY, "1"); } catch (e) {}
}
function maybeShowVocabGuide() {
  if (hasOpenOverlay()) return;
  const scr = $("#s-notes");
  if (!scr || !scr.classList.contains("is-active")) return;
  try {
    if (localStorage.getItem(acctPrefix() + VOCAB_GUIDE_KEY) !== "1") openVocabGuide();
  } catch (e) {}
}

function show(id) {
  document.body.classList.toggle("tab-home", id === "s-home");
  document.body.classList.toggle("tab-map", id === "s-map");
  document.body.classList.toggle("tab-settings", id === "s-settings");
  if (id !== "s-verify") document.body.classList.remove("vf-focus");
  if (id !== "s-list") collapseVideoRows();
  document.body.classList.toggle("res-focus", id === "s-result");
  document.body.classList.toggle("study-focus", id === "s-study" || id === "s-deck");
  if (id === "s-script") setTimeout(loadScripts, 0);
  if (id === "s-notes") { setTimeout(refreshReview, 0); setTimeout(maybeShowVocabGuide, 120); }
  if (id === "s-rank") setTimeout(loadRanking, 0);
  if (id === "s-settings") setTimeout(renderSettings, 0);
  if (id === "s-home") setTimeout(checkCelebrate, 260);
  if (id !== "s-play") closeWord();
  if (id === "s-play") stopAudioBar();
  $$(".screen").forEach((el) => el.classList.toggle("is-active", el.id === id));
  if (id === "s-list") requestAnimationFrame(fitVideoTitles);
  if (id === "s-map" && window.LCWorld) window.LCWorld.onShow();
  $$(".tab").forEach((t) => t.classList.toggle("is-on", t.dataset.tab === id));
  const sc = $("#" + id + " .scroll");
  if (sc) sc.scrollTop = 0;
  S.lockUntil = performance.now() + 420;
  document.body.classList.toggle("play-focus", id === "s-play" || id === "s-sync");
  if (id !== "s-play") { stopTick(); pausePlayer(); closeWave(true); stopMix(); }
  else if (SH.phase !== "idle") closeWave(true);
}

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) {
    let m = "HTTP " + r.status;
    try { const j = await r.json(); m = j.detail || j.error || m; } catch { try { m = (await r.text()).slice(0, 160); } catch {} }
    throw new Error(m);
  }
  return r.json();
}
const jsonPost = (url, body) => api(url, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}),
});

/* ---------------- YouTube ---------------- */
let ytPromise = null;
function loadYT() {
  if (ytPromise) return ytPromise;
  ytPromise = new Promise((res) => {
    if (window.YT && window.YT.Player) return res(window.YT);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onload = () => {
      const wait = () => (window.YT && window.YT.Player ? res(window.YT) : setTimeout(wait, 60));
      wait();
    };
    s.onerror = () => res(null);
    document.head.appendChild(s);
  });
  return ytPromise;
}

function sizeVideo() {
  const host = $("#vframe");
  if (!host) return;
  const iw = host.clientWidth, ih = host.clientHeight;
  if (!iw || !ih) return;
  const scale = Math.max(iw / 16, ih / 9);
  const w = Math.round(16 * scale), h = Math.round(9 * scale);
  const f = host.querySelector("iframe");
  if (!f) return;
  f.style.width = w + "px";
  f.style.height = h + "px";
  f.style.left = Math.round((iw - w) / 2) + "px";
  f.style.top = Math.round((ih - h) / 2) + "px";
}
window.addEventListener("resize", () => {
  if (S.cur) { sizeVideo(); sizeWave(); drawWave(); }
  const sr = document.getElementById("s-result");
  if (sr && sr.classList.contains("is-active") && S.lastResult && typeof S.lastResult.pitch === "number") {
    drawResultPitch(S.lastResult.tc || [], S.lastResult.pc || []);
  }
});

function killCaptions(p) {
  try { p.unloadModule("captions"); } catch {}
  try { p.unloadModule("cc"); } catch {}
  try { p.setOption("captions", "track", {}); } catch {}
}
function pausePlayer() {
  try { if (S.player && S.ready) S.player.pauseVideo(); } catch {}
}

async function mountPlayer(videoId) {
  const YT = await loadYT();
  const host = $("#yt");
  host.innerHTML = "";
  const box = document.createElement("div");
  host.appendChild(box);
  if (!YT) {
    box.innerHTML = `<div style="display:grid;place-items:center;width:100vw;height:100vh;color:#8AA5BC;font-size:12px;text-align:center;padding:24px;line-height:1.7">YouTube 플레이어를 불러오지 못했습니다.<br/>네트워크 차단 환경에서는 대본만 볼 수 있습니다.</div>`;
    S.player = null; S.ready = false;
    return;
  }
  S.player = null; S.ready = false;
  await new Promise((resolve) => {
    S.player = new YT.Player(box, {
      videoId,
      playerVars: {
        enablejsapi: 1, playsinline: 1, rel: 0, modestbranding: 1, controls: 0,
        cc_load_policy: 0, cc_lang_pref: "", iv_load_policy: 3, fs: 0,
        origin: location.origin,
      },
      events: {
        onReady: () => {
          S.ready = true;
          killCaptions(S.player);
          setTimeout(() => S.player && killCaptions(S.player), 900);
          if (S.rate && S.rate !== 1) applyPlayRate(S.rate);
          sizeVideo();
          resolve();
        },
        onStateChange: (e) => {
          if (e.data === 1) {
            killCaptions(S.player);
            if (typeof SH !== "undefined" && SH.phase === "idle" && S.rate && S.rate !== 1) {
              try { S.player.setPlaybackRate(S.rate); } catch {}
            }
          }
          // 쇼츠가 끝까지 재생되면 처음으로 돌아가 다시 튼다 (쉐도잉·검증 중 제외)
          if (e.data === 0 && SH.phase === "idle") {
            try { S.player.seekTo(0, true); S.player.playVideo(); } catch {}
          }
        },
        onError: () => { S.ready = false; resolve(); },
      },
    });
  });
  setTimeout(sizeVideo, 200);
}


const OB = { i: 0, n: 6, lang: null, tour: false, dir: 1 };
const OB_KEY = "lc_onboard_v1";

function obRenderLangs() {
  const box = $("#ob-langs");
  if (!box) return;
  box.innerHTML = LANG_LIST.map((l) => `<button class="ob-lang${l.code === OB.lang ? " on" : ""}" data-obl="${l.code}">${esc(l.name)}</button>`).join("");
  box.querySelectorAll("[data-obl]").forEach((el) => {
    el.onclick = () => {
      OB.lang = el.dataset.obl;
      setLearnLang(OB.lang);
      obRenderLangs();
      obPaint();
    };
  });
}

function obGo(idx) {
  if (idx < 0 || idx >= OB.n || idx === OB.i) return;
  OB.dir = idx < OB.i ? -1 : 1;
  OB.i = idx;
  obPaint();
}

function obPaint() {
  $$("#ob-body .ob-step").forEach((s) => {
    const on = +s.dataset.step === OB.i;
    s.classList.toggle("is-on", on);
    s.classList.toggle("from-prev", on && OB.dir < 0);
  });
  const box = $("#ob-dots");
  if (box) {
    box.innerHTML = Array.from({ length: OB.n }, (_, k) =>
      `<button type="button" class="ob-dot${k === OB.i ? " on" : ""}" data-ob-dot="${k}" aria-label="${k + 1}단계"></button>`
    ).join("");
    box.querySelectorAll("[data-ob-dot]").forEach((el) => {
      el.onclick = () => obGo(+el.dataset.obDot);
    });
  }
  const skip = $("#ob-skip");
  if (skip) skip.hidden = OB.i >= OB.n - 1;
  const cta = $("#ob-cta");
  const last = OB.i === OB.n - 1;
  const pick = OB.n === 6;
  if (cta) {
    cta.disabled = last && pick && !OB.lang;
    cta.textContent = !last ? "다음"
      : (pick ? (OB.lang ? "시작하기" : "언어를 선택해 주세요") : "확인");
  }
  const body = $("#ob-body");
  if (body) body.scrollTop = 0;
}

function obSkip() {
  if (OB.n < 6) return obClose();
  obGo(5);
}

function bindObSwipe() {
  const host = $("#ob-in");
  if (!host || host._obSwipe) return;
  host._obSwipe = true;
  let st = null;
  let lastSwipeAt = 0;
  const finish = (x, y) => {
    const s0 = st; st = null;
    if (!s0) return;
    const dx = x - s0.x;
    const dy = y - s0.y;
    const ms = Date.now() - s0.ms;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.25 || ms > 900) return;
    const nextIdx = dx < 0 ? OB.i + 1 : OB.i - 1;
    if (nextIdx < 0 || nextIdx >= OB.n) return;
    lastSwipeAt = Date.now();
    obGo(nextIdx);
  };
  host.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) { st = null; return; }
    if (!e.isPrimary) { st = null; return; }
    const t = e.target;
    if (t && t.closest && t.closest("button,input,textarea,select")) { st = null; return; }
    st = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, ms: Date.now() };
  });
  host.addEventListener("pointermove", (e) => {
    if (!st || e.pointerId !== st.id) return;
    st.lx = e.clientX;
    st.ly = e.clientY;
  });
  host.addEventListener("pointerup", (e) => {
    if (!st || e.pointerId !== st.id) return;
    finish(e.clientX, e.clientY);
  });
  host.addEventListener("pointercancel", (e) => {
    if (!st || e.pointerId !== st.id) return;
    finish(e.lx, e.ly);
  });
  host.addEventListener("click", (e) => {
    if (Date.now() - lastSwipeAt < 300) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
}

function obShow(tour) {
  const box = $("#ob");
  if (!box) return;
  OB.i = 0;
  OB.dir = 1;
  OB.tour = !!tour;
  OB.lang = tour ? learnLang() : null;
  /* 설정에서 다시 볼 때 이미 언어를 골랐으면 언어 선택 단계는 건너뜀 */
  OB.n = (tour && OB.lang) ? 5 : 6;
  $$("#ob-body .ob-step").forEach((s) => { if (+s.dataset.step === 5) s.hidden = OB.n < 6; });
  box.hidden = false;
  bindObSwipe();
  obRenderLangs();
  obPaint();
}

function obClose() {
  const box = $("#ob");
  if (box) box.hidden = true;
  try { localStorage.setItem(acctPrefix() + OB_KEY, "1"); } catch (e) {}
  renderLangChips();
  renderSettings();
  renderVideos();
  loadHome();
  refreshReview();
}

function obNext() {
  if (OB.i >= OB.n - 1) {
    if (OB.n === 6 && !OB.lang) return;
    return obClose();
  }
  obGo(OB.i + 1);
}

/* ================= 홈 ================= */
async function loadHome() {
  try { S.progress = await api("/api/progress?lang=" + encodeURIComponent(learnLang())); } catch { S.progress = null; }
  try { S.notes = await api("/api/notes?lang=" + encodeURIComponent(learnLang())); } catch { S.notes = { sentences: [], words: [] }; }
  renderHome();
}

function checkCelebrate() {
  const p = S.progress;
  if (!p) return;
  const f = p.focus;
  const st1 = !!((p.streak && p.streak.today_done) || (f && (f.stage1 || (f.stage && f.stage.stage1))));
  if (!st1) return;
  const day = typeof localTodayKey === "function" ? localTodayKey() : new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const key = acctPrefix() + "lc_cele:" + day;
  try { if (localStorage.getItem(key)) return; } catch {}
  const days = (p.streak && p.streak.days) || 1;
  const box = $("#cele");
  if (!box) return;
  $("#cele-n").textContent = days;
  $("#cele-flame").className = "cele-flame silver";
  $("#cele-msg").innerHTML = "오늘 학습을 완료했어요.<br>내일도 아니모!";
  $("#cele-cta").textContent = "확인";
  $("#cele-cta").dataset.kind = "close";
  box.hidden = false;
  try { localStorage.setItem(key, "1"); } catch {}
}

function renderHome() {
  const p = S.progress || {};
  const f = p.focus;
  const st = p.streak || { days: 0, week: [] };

  setStreak(st.days, st.today_done);
  
  

  const CK = '<svg class="wd-ck" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6 10 17.4 19 6.8"/></svg>';
  $("#week").innerHTML = (st.week || []).map((d) => `
    <div class="wday${d.done ? " done" : ""}${d.is_today && !d.done ? " today-open" : ""}${d.is_future ? " future" : ""}">
      <span class="wd-lab">${esc(d.label)}</span>
      <span class="wd-dot">${d.done ? CK : ""}</span>
    </div>`).join("");

  const ft = $("#focus-title"), fs = $("#focus-sub"), fm = $("#focus-meta");
  if (f) {
    if (f.title_ko) {
      if (ft) ft.textContent = f.title_ko;
      if (fs) { fs.textContent = f.title || ""; fs.hidden = !f.title; }
    } else {
      if (ft) ft.textContent = f.title || "오늘의 쇼츠";
      if (fs) { fs.textContent = ""; fs.hidden = true; }
    }
    if (fm) fm.textContent = `문장 ${f.segs}개`;
    $("#btn-start").disabled = false;
    $("#btn-start").textContent = "영상 학습하기";
    const fi = $("#focus-img");
    if (fi) fi.src = `https://i.ytimg.com/vi/${esc(f.yt)}/hqdefault.jpg`;
    const fc = $("#focus-card"); if (fc) fc.classList.remove("empty");
  } else {
    if (ft) ft.textContent = "아직 등록된 영상이 없습니다";
    if (fs) { fs.textContent = ""; fs.hidden = true; }
    if (fm) fm.textContent = "추가 탭에서 쇼츠를 등록해주세요";
    $("#btn-start").disabled = true;
    $("#btn-start").textContent = "영상 학습하기";
    const fi0 = $("#focus-img"); if (fi0) fi0.removeAttribute("src");
    const fc0 = $("#focus-card"); if (fc0) fc0.classList.add("empty");
  }

  const nw = S.notes.words || [];
  setCount("note-count", nw.length);
  const box = $("#note-preview");
  if (!box) return;
  if (!nw.length) {
    box.innerHTML = `<div class="note-empty"><b>아직 저장한 단어가 없습니다</b><br />학습 중 단어를 눌러 북마크하면 여기에 모입니다.</div>`;
  } else {
    box.innerHTML = nw.slice(0, 4).map((w) => `
      <button class="note-card" data-vid="${esc(w.vid)}" data-idx="${w.idx}">
        <div class="nc-en">${esc(w.word)}</div>
        ${w.meaning ? `<div class="nc-ko">${esc(w.meaning)}</div>` : ""}
      </button>`).join("");
    $$("#note-preview .note-card").forEach((el) => {
      el.onclick = () => jumpTo(el.dataset.vid, +el.dataset.idx);
    });
  }
  renderNotesScreen();
}

const noteCard = (n) => `
  <button class="note-card" data-vid="${esc(n.vid)}" data-idx="${n.idx}">
    <div class="nc-en">${esc(n.en)}</div>
    ${n.ko ? `<div class="nc-ko">${esc(n.ko)}</div>` : ""}
    <div class="nc-meta">
      <span class="tag">${fmt(n.start)}–${fmt(n.end)}s</span>
      <span>${esc(n.title || "")}</span>
      <span class="nc-go">${ic("i-right", "ic xs")}</span>
    </div>
  </button>`;

/* ================= 복습 덱 (단어 + 문장) ================= */
/* ================= v8.7 · 북마크 (Anki 덱 3단계) ================= */
const DK = { cards: [], due: 0, today: "", vid: "", decks: [] };
const AK = { q: [], i: 0, flip: false, n: 0, good: 0, again: 0, vid: "", hint: false };

function dkVideo(vid) { return (S.videos || []).find((x) => x.id === vid) || null; }
function dkTitle(v) { return (v && (v.title || v.name)) || "영상"; }
function dkThumb(v) {
  if (!v) return "";
  const yid = v.yt || v.youtube_id || v.yid || "";
  return v.thumb || v.thumbnail || v.cover || (yid ? `https://i.ytimg.com/vi/${yid}/mqdefault.jpg` : "");
}
function dkPct(list) {
  if (!list.length) return 0;
  const s = list.reduce((a, c) => a + Math.min(4, Number(c.step || 0)) / 4, 0);
  return Math.round((s / list.length) * 100);
}
function dkCtx(c) {
  const parts = String(c.cloze || "").split("____");
  let out = esc(parts[0] || "");
  for (let i = 1; i < parts.length; i++) out += `<mark>${esc(c.answer || "")}</mark>` + esc(parts[i] || "");
  return out || esc(c.ko || "");
}

async function refreshReview() {
  try {
    const r = await api("/api/review?lang=" + encodeURIComponent(learnLang()));
    DK.cards = r.cards || [];
    DK.due = r.due || 0;
    DK.today = r.today || "";
    dkBuild();
    renderDecks();
    if ($("#s-deck") && $("#s-deck").classList.contains("is-active")) renderDeck();
  } catch (e) { /* 목록은 비워둔다 */ }
}

function dkBuild() {
  const map = new Map();
  DK.cards.forEach((c) => {
    if (!c.vid) return;
    if (!map.has(c.vid)) map.set(c.vid, []);
    map.get(c.vid).push(c);
  });
  DK.decks = [...map.entries()].map(([vid, cards]) => {
    cards.sort((a, b) => (a.idx - b.idx) || (a.kind === "word" ? -1 : 1));
    return { vid, cards, n: cards.length, due: cards.filter((c) => c.is_due).length, pct: dkPct(cards) };
  }).sort((a, b) => b.n - a.n);
}

function renderDecks() {
  const box = $("#dk-list");
  if (!box) return;
  const nd = $("#dk-n"); if (nd) nd.textContent = DK.decks.length;
  const an = $("#dk-all-n"); if (an) an.textContent = DK.due + "장";
  const as = $("#dk-all-sub");
  if (as) as.textContent = DK.due ? "여러 덱의 카드를 한 번에" : "오늘 복습할 카드가 없어요";
  const ab = $("#dk-all");
  if (ab) {
    const noDue = !DK.due;
    ab.classList.toggle("off", noDue);
    ab.disabled = noDue;
  }
  if (!DK.decks.length) {
    box.innerHTML = `<div class="note-empty"><b>아직 담은 단어가 없어요</b><br />학습 화면에서 단어를 눌러 저장하면 단어장이 만들어집니다.</div>`;
    return;
  }
  box.innerHTML = `<div class="dk-g3">` + DK.decks.map((d) => {
    const v = dkVideo(d.vid);
    const th = dkThumb(v);
    const label = (v && v.title_ko) || dkTitle(v);
    return `<button class="dc" data-vid="${esc(d.vid)}">
      <span class="dc-th">${th ? `<img src="${esc(th)}" alt="" loading="lazy">` : `<i>${esc(label.slice(0, 1))}</i>`}</span>
      <span class="dc-t">${esc(label)}</span>
      <span class="dc-m">단어 ${d.n}개</span>
    </button>`;
  }).join("") + `</div>`;
  $$("#dk-list .dc").forEach((el) => { el.onclick = () => openDeck(el.dataset.vid); });
}

function openDeck(vid) {
  DK.vid = vid;
  renderDeck();
  show("s-deck");
}

function renderDeck() {
  const d = DK.decks.find((x) => x.vid === DK.vid);
  const body = $("#dk-body");
  if (!d || !body) return;
  const v = dkVideo(d.vid);
  const th = dkThumb(v);
  const label = (v && v.title_ko) || dkTitle(v);
  body.innerHTML = `
    <div class="dk-hero">
      <span class="dk-th big">${th ? `<img src="${esc(th)}" alt="">` : `<i>${esc(label.slice(0, 1))}</i>`}</span>
      <div class="dk-hero-tx">
        <b>${esc(label)}</b>
        <em>단어 ${d.n}개 · 복습 대기 ${d.due}장</em>
      </div>
    </div>
    <button class="dk-start" id="dk-start">${d.due
      ? `이 덱 학습 시작하기<em>복습 대기 ${d.due}장</em>`
      : `이 덱 전체 학습하기<em>${d.n}장</em>`}</button>
    <div class="dk-count">카드 ${d.n}개</div>
    <div class="dk-cards">${d.cards.map((c) => `
      <div class="dk-card">
        <button class="dk-del" data-id="${esc(c.id)}" aria-label="삭제"><svg class="ic xs"><use href="#i-close"/></svg></button>
        <div class="dk-w">${esc(c.answer)}${c.meaning ? `<span class="dk-w-m">${esc(c.meaning)}</span>` : ""}</div>
        <div class="dk-ctx">${dkCtx(c)}</div>
      </div>`).join("")}</div>`;
  const st = $("#dk-start");
  if (st) st.onclick = () => startStudy(d.due ? d.cards.filter((c) => c.is_due) : d.cards);
  $$("#dk-body .dk-del").forEach((el) => {
    el.onclick = (e) => { e.stopPropagation(); delCard(el.dataset.id); };
  });
}

async function delCard(id) {
  const c = DK.cards.find((x) => x.id === id);
  if (!c) return;
  if (!confirm(`"${c.answer}" 카드를 삭제할까요?`)) return;
  try {
    const cLang = c.lang || ((dkVideo(c.vid) || {}).lang) || learnLang();
    await jsonPost("/api/notes/word", { word: c.answer, lang: cLang, toggle_only: true });
  } catch (e) { return toast("삭제하지 못했습니다: " + e.message); }
  await refreshReview();
  const still = DK.decks.some((d) => d.vid === DK.vid);
  if (!still) {                      // 마지막 카드였다 → 덱이 사라짐
    DK.vid = "";
    show("s-notes");
    return;
  }
  renderDeck();
}

/* ---- Level 3 : Anki 학습 ---- */
function startStudy(cards) {
  AK.q = (cards || []).slice();
  if (!AK.q.length) return toast("학습할 카드가 없습니다");
  const sc0 = $("#s-study"); if (sc0) sc0.classList.remove("is-done");
  AK.i = 0; AK.flip = false; AK.hint = false;
  AK.n = AK.q.length; AK.good = 0; AK.again = 0;
  show("s-study");
  akRender();
}

function akCloze(c, open) {
  const parts = String(c.cloze || "").split("____");
  const cap = open
    ? `<span class="ak-ans">${esc(c.answer || "")}</span>`
    : `<button type="button" class="ak-blank" id="ak-blank" aria-label="빈칸">&nbsp;</button>`;
  let out = esc(parts[0] || "");
  for (let i = 1; i < parts.length; i++) out += cap + esc(parts[i] || "");
  return out;
}

function akRender() {
  const c = AK.q[AK.i];
  if (!c) return akFinish();
  AK.flip = false; AK.hint = false;
  const sc1 = $("#s-study"); if (sc1) sc1.classList.remove("is-done");
  const done = Math.max(0, AK.i);
  const pct = Math.round((done / Math.max(1, AK.n)) * 100);
  $("#ak-i").textContent = `${Math.min(AK.i + 1, AK.n)} / ${AK.n}`;
  $("#ak-bar").style.width = Math.max(4, pct) + "%";
  $("#ak-flip").hidden = false;
  $("#ak-grades").hidden = true;
  const card = $("#ak-card");
  card.className = "ak-card";
  const hintBtn = `<button class="ak-hint" id="ak-hint">힌트 보기</button>
    <div class="ak-hintbox" id="ak-hintbox" hidden></div>`;
  card.innerHTML = `<div class="ak-ko">${esc(c.ko || "")}</div>
      <div class="ak-en">${akCloze(c, false)}</div>
      ${hintBtn}`;
  const bk = $("#ak-blank");
  if (bk) bk.onclick = () => akFlip();
  const h = $("#ak-hint");
  if (h) h.onclick = (e) => {
    e.stopPropagation();
    const box = $("#ak-hintbox");
    if (!box) return;
    const a = String(c.answer || "");
    box.innerHTML = `<b>${esc(a.slice(0, 1))}${"_".repeat(Math.max(0, a.length - 1))}</b>`
      + (c.meaning ? ` · ${esc(c.meaning)}` : "");
    box.hidden = false;
    h.hidden = true;
  };
}

function akFlip() {
  const c = AK.q[AK.i];
  if (!c || AK.flip) return;
  AK.flip = true;
  const card = $("#ak-card");
  card.className = "ak-card back";
  card.innerHTML = `<div class="ak-ko">${esc(c.ko || "")}</div>
      <div class="ak-en">${akCloze(c, true)}</div>
      <div class="ak-split"></div>
      <div class="ak-word">${esc(c.answer || "")}</div>
      <div class="ak-mean" id="ak-mean">${esc(c.meaning || "")}</div>`;
  $("#ak-flip").hidden = true;
  $("#ak-grades").hidden = false;
  if (!c.meaning) akMeaning(c);
  akSpeak(c);
}

/* 뜻이 비어 있는 카드는 사전에서 한 번만 보충한다 */
async function akMeaning(c) {
  const el = $("#ak-mean");
  if (!el || !c) return;
  try {
    const v = dkVideo(c.vid);
    const lang = c.lang || (v && v.lang) || learnLang();
    const r = await api("/api/words/" + encodeURIComponent(c.answer || "") + "?lang=" + encodeURIComponent(lang) + "&quick=1");
    const defs = (r && Array.isArray(r.ko_defs)) ? r.ko_defs : [];
    const m = (r && (r.ko || (defs[0] && defs[0].ko) || r.meaning)) || "";
    if (m && el.isConnected) { el.textContent = m; el.classList.add("fade"); }
  } catch (e) {}
}

function akSpeak(c) {
  if (!c) return;
  const text = (String(c.cloze || "").replace(/____/g, " " + (c.answer || "") + " ").trim()
    || String(c.answer || ""));
  if (!text) return;
  try {
    const u = window.speechSynthesis;
    if (!u) return;
    u.cancel();
    const sp = new SpeechSynthesisUtterance(text);
    const v = dkVideo(c.vid);
    sp.lang = LANG_TTS[c.lang || (v && v.lang) || (S.cur && S.cur.lang) || learnLang()] || "en-US";
    sp.rate = 0.92; sp.pitch = 1;
    u.speak(sp);
  } catch (e) {}
}

async function akAudio(c) {
  if (!c) return;
  let v = dkVideo(c.vid);
  if (!v) { try { v = await api("/api/videos/" + c.vid); } catch { return akSpeak(c); } }
  const seg = (v.segs || [])[c.idx];
  if (v.audio && v.audio.url && seg) {
    try {
      const a = new Audio(v.audio.url);
      a.currentTime = Math.max(0, seg.start - Number(v.audio.offset || 0));
      await a.play();
      const stop = setInterval(() => {
        if (a.currentTime >= seg.end - Number(v.audio.offset || 0) || a.paused) {
          a.pause(); clearInterval(stop);
        }
      }, 120);
      return;
    } catch (e) {}
  }
  akSpeak(c);
}

async function akGrade(g) {
  const c = AK.q[AK.i];
  if (!c) return;
  try { await jsonPost("/api/review/grade", { id: c.id, grade: g }); } catch (e) {}
  if (g === 0) {
    AK.again += 1;
    AK.q.push({ ...c, is_due: false });      // 모름 → 세션 맨 뒤로 재삽입
  } else {
    AK.good += 1;
  }
  AK.i += 1;
  if (AK.i >= AK.q.length || AK.again > 40) return akFinish();
  akRender();
}

function akFinish() {
  const box = $("#ak-card");
  if (!box) return;
  if (AK.good > 0) {
    jsonPost("/api/review/complete", {})
      .then((r) => { if (r && r.stars_earned > 0 && window.LCWorld) window.LCWorld.load(); })
      .catch(() => {});
  }
  $("#ak-flip").hidden = true;
  $("#ak-grades").hidden = true;
  $("#ak-i").textContent = "완료";
  const sc = $("#s-study"); if (sc) sc.classList.add("is-done");
  box.className = "ak-card done";
  box.innerHTML = `
    <div class="ak-fin">
      <div class="ak-fin-t">오늘 복습 완료</div>
      <div class="ak-fin-n">${AK.good + AK.again}<small>장</small></div>
      <div class="ak-fin-rows">
        <div><span>익힘</span><b>${AK.good}</b></div>
        <div><span>다시 본 카드</span><b>${AK.again}</b></div>
      </div>
    </div>
    <div class="ak-fin-bar">
      <button type="button" class="btn primary" id="ak-fin-close">닫기</button>
    </div>`;
  const cl = $("#ak-fin-close");
  if (cl) cl.onclick = () => { DK.vid = null; refreshReview(); show("s-notes"); };
}

function renderNotesScreen() { /* v8.7: Anki 덱 3단계로 대체 */ }

async function jumpTo(vid, idx) {
  let v = S.videos.find((x) => x.id === vid);
  if (!v) { try { v = await api("/api/videos/" + vid); } catch { return toast("영상을 찾을 수 없습니다"); } }
  await openVideo(v, idx);
}

/* ================= 영상 목록 ================= */
async function loadVideos() {
  try { S.videos = await api("/api/videos"); }
  catch (e) { S.videos = []; toast("목록을 불러오지 못했습니다: " + e.message, 4000); }
  renderVideos();
}

function sortVideos(list, mode) {
  const arr = (list || []).slice();
  const hasMedal = (v) => (v.medals && v.medals.length > 0) || !!v.complete;
  const pubOf = (v) => String(v.published || "");
  if (mode === "newest") {
    return arr.sort((a, b) => {
      const pa = pubOf(a), pb = pubOf(b);
      if (pa !== pb) return pb.localeCompare(pa);
      return String(b.id || "").localeCompare(String(a.id || ""));
    });
  }
  if (mode === "short") {
    return arr.sort((a, b) => (a.n - b.n) || pubOf(b).localeCompare(pubOf(a)));
  }
  if (mode === "long") {
    return arr.sort((a, b) => (b.n - a.n) || pubOf(b).localeCompare(pubOf(a)));
  }
  // todo: 올림픽 메달 순위 역순 (미완료 -> 동 -> 은 -> 은동 -> 금 -> 금동 -> 금은 -> 금은동), 동률 시 최신순
  const medalRank = (v) => {
    const s = new Set(v.medals || []);
    return (s.has("gold") ? 4 : 0) + (s.has("silver") ? 2 : 0) + (s.has("bronze") ? 1 : 0);
  };
  return arr.sort((a, b) => {
    const ma = medalRank(a), mb = medalRank(b);
    if (ma !== mb) return ma - mb;
    const pa = pubOf(a), pb = pubOf(b);
    if (pa !== pb) return pb.localeCompare(pa);
    return String(b.id || "").localeCompare(String(a.id || ""));
  });
}

function openSortSheet() {
  const sh = $("#sheet-sort");
  if (!sh) return;
  const cur = getListSort();
  $$("#sort-list .sort-opt").forEach((b) => b.classList.toggle("on", b.dataset.sort === cur));
  sh.hidden = false;
}

function renderVideos() {
  const box = $("#vlist");
  renderLangChips();
  const lang = learnLang();
  const raw = (S.videos || []).filter((v) => (v.lang || "en") === lang);
  const sortMode = getListSort();
  const list = sortVideos(raw, sortMode);
  const vc = $("#v-count");
  if (vc) vc.textContent = "총 " + list.length + "개";
  const sb = $("#btn-list-sort");
  if (sb) sb.textContent = (LIST_SORTS[sortMode] || "미완료 우선") + " ▾";
  if (!S.videos.length) {
    box.innerHTML = `<div class="note-empty"><b>아직 영상이 없습니다</b><br />아래 <b>추가</b>에서 쇼츠 주소와 대본을 넣어주세요.</div>`;
    return;
  }
  if (!list.length) {
    box.innerHTML = `<div class="note-empty"><b>${esc(LANG_NAME(lang))} 영상이 없습니다</b><br />설정 탭에서 학습 언어를 변경하거나 새 영상을 추가해 보세요.</div>`;
    return;
  }
  box.innerHTML = "";
  list.forEach((v) => {
    const el = document.createElement("div");
    el.className = "vrow-wrap";
    const mainTitle = v.title_ko || v.title;
    const subTitle = v.title_ko && v.title ? `<div class="nc-sub">${esc(v.title)}</div>` : "";
    el.innerHTML = `
      ${S.admin ? `<button class="vdel" title="삭제" data-del="${esc(v.id)}">${ic("i-close", "ic xs")}</button>` : ""}
      <div class="vc-body${S.admin ? "" : " has-med"}">
        <div class="vc-thumb">
          <img src="https://i.ytimg.com/vi/${esc(v.yt)}/mqdefault.jpg" alt="" />
        </div>
        <div class="vc-main${subTitle ? " has-sub" : ""}">
          <div class="nc-en">${esc(mainTitle)}</div>${subTitle}
          <div class="nc-meta">
            <span class="m-l">
              ${v.has_audio ? '<span class="tag ok">원본 음성</span>' : ""}
              <span class="m-n">총 ${v.n}문장</span>
              ${S.admin ? medalHTML(v.medals) : ""}
            </span>
            ${S.admin ? `<button class="v-audio" data-edit="${esc(v.id)}">수정</button><button class="v-audio" data-au="${esc(v.id)}">${v.has_audio ? "음원 교체" : "음원 추가"}</button><button class="v-audio" data-pick="${esc(v.id)}">${v.pick ? "오늘의 영상 ✓" : "오늘의 영상으로 설정"}</button>` : `<span class="m-sp"></span>`}
          </div>
        </div>
        <div class="vc-pct" hidden></div>
        ${S.admin ? "" : `<span class="med-corner">${medalHTML(v.medals)}</span>`}
      </div>
      <div class="vexp" hidden>
        <button class="vexp-b" data-open="video">영상 보기</button>
        <button class="vexp-b" data-open="script">대본 보기</button>
      </div>`;
    const exp = el.querySelector(".vexp");
    el.querySelector(".vc-body").onclick = () => {
      const open = exp.hidden;
      $$("#vlist .vexp").forEach((x) => { x.hidden = true; });
      $$("#vlist .vrow-wrap").forEach((x) => x.classList.remove("is-open"));
      exp.hidden = !open;
      el.classList.toggle("is-open", open);
    };
    el.querySelector('[data-open="video"]').onclick = (e) => { e.stopPropagation(); openVideo(v, 0); };
    el.querySelector('[data-open="script"]').onclick = (e) => { e.stopPropagation(); openScript(v.id); };
    const del = el.querySelector(".vdel");
    if (del) del.onclick = (e) => { e.stopPropagation(); deleteVideo(v); };
    const ebtn = el.querySelector("[data-edit]");
    if (ebtn) ebtn.onclick = (e) => { e.stopPropagation(); openScript(v.id, true); };
    const abtn = el.querySelector("[data-au]");
    if (abtn) abtn.onclick = (e) => { e.stopPropagation(); openAudioSheet(v.id); };
    box.appendChild(el);
  });
  requestAnimationFrame(fitVideoTitles);
}

function fitVideoTitles() {
  $$("#vlist .vc-main.has-sub").forEach((m) => {
    const t = m.querySelector(".nc-en");
    if (!t || !t.offsetWidth) return;
    m.classList.remove("is-2line");
    const lh = parseFloat(getComputedStyle(t).lineHeight) || 16;
    if (t.getBoundingClientRect().height > lh * 1.45) {
      m.classList.add("is-2line");
    }
  });
}

async function deleteVideo(v) {
  if (!confirm(`「${v.title}」을(를) 삭제할까요?\n\n대본과 학습 기록이 함께 사라집니다.`)) return;
  try {
    await api("/api/videos/" + v.id, { method: "DELETE" });
    if (S.cur && S.cur.id === v.id) { S.cur = null; show("s-list"); }
    await loadVideos();
    await loadHome();
    toast("삭제했습니다");
  } catch (e) { toast("삭제 실패: " + e.message, 4000); }
}

/* ================= 전체 스크립트 ================= */
function openScriptSheet() {
  if (!S.cur) { toast("학습할 쇼츠를 먼저 열어주세요"); return; }
  $("#sc-title").textContent = S.cur.title || "전체 스크립트";
  const segs = S.cur.segs || [];
  $("#sc-list").innerHTML = segs.map((s, i) => `
    <button class="sc-row ${i === S.idx ? "on" : ""}" data-i="${i}">
      <b>${i + 1}</b>
      <span class="sc-txt">
        <em>${esc(s.en || s.text || "")}</em>
        ${s.ko ? `<i>${esc(s.ko)}</i>` : ""}
      </span>
      <span class="sc-time">${fmt(s.start)}s</span>
    </button>`).join("");
  $$("#sc-list .sc-row").forEach((b) => {
    b.onclick = () => { $("#sheet-script").hidden = true; playFrom(+b.dataset.i); };
  });
  $("#sheet-script").hidden = false;
  const cur = $("#sc-list .sc-row.on");
  if (cur) setTimeout(() => cur.scrollIntoView({ block: "center" }), 60);
}


/* ================= 구문 설정 (관리자 · 일괄 입력) ================= */
function phraseFallbackText(video) {
  if (!video || !Array.isArray(video.segs)) return "";
  const seen = new Map();
  video.segs.forEach((seg) => {
    (seg.phr || []).forEach((p) => {
      const t = String(p.text || "").trim();
      const m = String(p.meaning || "").trim();
      if (t && !seen.has(t)) seen.set(t, m);
    });
  });
  return [...seen.entries()].map(([t, m]) => (m ? `${t} | ${m}` : t)).join("\n");
}

function openPhraseSheet() {
  if (!S.admin || !S.cur) return toast("영상 안에서만 구문을 설정할 수 있습니다");
  const ta = document.getElementById("ph-bulk");
  if (!ta) return;
  ta.value = typeof S.cur.phrases_text === "string"
    ? S.cur.phrases_text
    : phraseFallbackText(S.cur);
  const sh = $("#sheet-phrase");
  if (sh) sh.hidden = false;
  setTimeout(() => { try { ta.focus(); } catch (e) {} }, 60);
}

async function savePhraseNow() {
  if (!S.admin || !S.cur) return;
  const ta = document.getElementById("ph-bulk");
  const text = ta ? ta.value : "";
  const btn = document.getElementById("ph-save");
  if (btn) btn.disabled = true;
  try {
    const r = await api(`/api/videos/${S.cur.id}/phrases`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (Array.isArray(r.segs)) S.cur.segs = r.segs;
    S.cur.phrases_text = typeof r.phrases_text === "string" ? r.phrases_text : text;
    S.seg = S.cur.segs[S.idx];
    const k = S.videos.findIndex((x) => x.id === S.cur.id);
    if (k >= 0) {
      S.videos[k].segs = S.cur.segs;
      S.videos[k].phrases_text = S.cur.phrases_text;
    }
    delete SCRC[S.cur.id];
    renderSeg();
    const sh = $("#sheet-phrase");
    if (sh) sh.hidden = true;
    const unmatched = Array.isArray(r.unmatched) ? r.unmatched : [];
    if (!String(text || "").trim()) {
      toast("구문을 삭제했습니다", 2200);
    } else if (unmatched.length) {
      const head = unmatched.slice(0, 2).join(", ");
      toast(`구문 ${r.matched || 0}곳 적용 · 미일치 ${unmatched.length}개 (${head})`, 3600);
    } else {
      toast(`구문 ${r.matched || 0}곳 적용`, 2400);
    }
  } catch (e) {
    toast("저장 실패: " + e.message, 4000);
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ================= 오늘 학습 목표 ================= */
const TM = {
  day: "", secs: 0, sent: false, sending: false, act: 0, started: 0,
  listen: [], listenSent: false, listenSending: false,
  shadow: [], shadowSent: false, shadowSending: false,
};

function localTodayKey() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
function studySecsKey(day) {
  return acctPrefix() + "lc_study_secs:" + day;
}
function studyListKey(kind, day) {
  return acctPrefix() + "lc_study_" + kind + ":" + day;
}
function mergeUniqueStrings(a, b) {
  const out = [];
  const seen = new Set();
  const add = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) {
      const s = String(arr[i] || "").trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
  };
  add(a);
  add(b);
  return out;
}
function loadLocalStudySecs(day) {
  try {
    const v = parseInt(localStorage.getItem(studySecsKey(day)) || "0", 10);
    return Number.isFinite(v) && v > 0 ? Math.min(180, v) : 0;
  } catch (e) { return 0; }
}
function saveLocalStudySecs(day, secs) {
  try { localStorage.setItem(studySecsKey(day), String(Math.min(180, Math.max(0, Math.floor(secs))))); } catch (e) {}
}
function loadLocalStudyList(kind, day) {
  try {
    const raw = localStorage.getItem(studyListKey(kind, day));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return mergeUniqueStrings(parsed, []);
  } catch (e) { return []; }
}
function saveLocalStudyList(kind, day, arr) {
  try { localStorage.setItem(studyListKey(kind, day), JSON.stringify(mergeUniqueStrings(arr, []))); } catch (e) {}
}
function resetLocalStudyState() {
  TM.day = "";
  TM.secs = 0; TM.sent = false; TM.sending = false;
  TM.listen = []; TM.listenSent = false; TM.listenSending = false;
  TM.shadow = []; TM.shadowSent = false; TM.shadowSending = false;
}
function syncLocalStudyTime(stage) {
  const day = localTodayKey();
  if (TM.day !== day) {
    TM.day = day;
    TM.secs = loadLocalStudySecs(day);
    TM.listen = loadLocalStudyList("listen", day);
    TM.shadow = loadLocalStudyList("shadow", day);
    TM.sent = false;
    TM.sending = false;
    TM.listenSent = false;
    TM.listenSending = false;
    TM.shadowSent = false;
    TM.shadowSending = false;
  }
  const srvSecs = (stage && Number(stage.secs)) || 0;
  const best = Math.min(180, Math.max(TM.secs, loadLocalStudySecs(day), srvSecs));
  if (best !== TM.secs) {
    TM.secs = best;
    saveLocalStudySecs(day, TM.secs);
  }
  const mergedListen = mergeUniqueStrings(TM.listen, loadLocalStudyList("listen", day));
  if (mergedListen.length !== TM.listen.length) {
    TM.listen = mergedListen;
    saveLocalStudyList("listen", day, TM.listen);
  }
  const mergedShadow = mergeUniqueStrings(TM.shadow, loadLocalStudyList("shadow", day));
  if (mergedShadow.length !== TM.shadow.length) {
    TM.shadow = mergedShadow;
    saveLocalStudyList("shadow", day, TM.shadow);
  }
  if (stage && stage.time_ok) {
    TM.secs = Math.max(TM.secs, stage.goal || 180);
    TM.sent = true;
  }
  if (stage && stage.listen_ok) TM.listenSent = true;
  if (stage && stage.shadow_ok) TM.shadowSent = true;
}

async function flushLocalGoals() {
  if (!S.cur) return null;
  const st = S.cur.stage || {};
  syncLocalStudyTime(st);
  const vid = S.cur.id;
  const timeGoal = st.goal || 180;
  const listenGoal = st.listen_goal || 10;
  const shadowGoal = st.shadow_goal || 3;
  const jobs = [];
  if (TM.secs >= timeGoal && !TM.sent && !TM.sending) {
    TM.sending = true;
    jobs.push(
      postStudyTime(timeGoal)
        .then((r) => { if (r) TM.sent = true; return r; })
        .finally(() => { TM.sending = false; })
    );
  }
  if (TM.listen.length >= listenGoal && !TM.listenSent && !TM.listenSending) {
    TM.listenSending = true;
    jobs.push(
      jsonPost("/api/progress/event", { vid, kind: "listen", items: TM.listen.slice() })
        .then((r) => { TM.listenSent = true; applyStage(r); return r; })
        .catch(() => null)
        .finally(() => { TM.listenSending = false; })
    );
  }
  if (TM.shadow.length >= shadowGoal && !TM.shadowSent && !TM.shadowSending) {
    TM.shadowSending = true;
    jobs.push(
      jsonPost("/api/progress/event", { vid, kind: "shadow", items: TM.shadow.slice() })
        .then((r) => { TM.shadowSent = true; applyStage(r); return r; })
        .catch(() => null)
        .finally(() => { TM.shadowSending = false; })
    );
  }
  if (!jobs.length) return null;
  const res = await Promise.all(jobs);
  return res.filter(Boolean).pop() || null;
}

async function recordLocalStageEvent(kind, vid, idx) {
  if (!vid || (kind !== "listen" && kind !== "shadow")) return null;
  const i = Number(idx);
  if (!Number.isFinite(i) || i < 0) return null;
  const st = (S.cur && S.cur.stage) || {};
  syncLocalStudyTime(st);
  const token = `${vid}:${i}`;
  const list = kind === "listen" ? TM.listen : TM.shadow;
  if (!list.includes(token)) {
    list.push(token);
    saveLocalStudyList(kind, TM.day, list);
  }
  paintGoals();
  const goal = kind === "listen" ? (st.listen_goal || 10) : (st.shadow_goal || 3);
  const sentKey = kind === "listen" ? "listenSent" : "shadowSent";
  const sendingKey = kind === "listen" ? "listenSending" : "shadowSending";
  if (list.length >= goal && !TM[sentKey] && !TM[sendingKey]) {
    TM[sendingKey] = true;
    try {
      const r = await jsonPost("/api/progress/event", { vid, kind, items: list.slice() });
      TM[sentKey] = true;
      applyStage(r);
      return r;
    } catch (e) {
      return null;
    } finally {
      TM[sendingKey] = false;
    }
  }
  return null;
}

function goalState() {
  const st = (S.cur && S.cur.stage) || {};
  syncLocalStudyTime(st);
  const listenGoal = st.listen_goal || 10;
  const shadowGoal = st.shadow_goal || 3;
  return {
    secs: TM.secs,
    goal: st.goal || 180,
    listen: Math.max(TM.listen.length, Number(st.listen) || 0),
    listenGoal,
    n: listenGoal,
    shadow: Math.max(TM.shadow.length, Number(st.shadow) || 0),
    shadowGoal,
  };
}

function setDonut(el, pct) {
  if (!el) return;
  const fg = el.querySelector(".gk-fg");
  if (!fg) return;
  const r = 19, c = 2 * Math.PI * r;
  fg.style.strokeDasharray = c + " " + c;
  fg.style.strokeDashoffset = String(c * (1 - Math.max(0, Math.min(1, pct))));
}

const GOAL_DESC = {
  time: "학습 시간 링을 완성해보세요!",
  listen: "10문장 이상 들어보세요!",
  shadow: "섀도잉 3문장을 해보세요!"
};

function goalNoteText(k, g) {
  const t = `${Math.floor(g.secs / 60)}:${String(g.secs % 60).padStart(2, "0")}/3:00`;
  const val = { time: t, listen: `${Math.min(g.listenGoal, g.listen)}/${g.listenGoal}`, shadow: `${Math.min(g.shadowGoal, g.shadow)}/${g.shadowGoal}` };
  if (!GOAL_DESC[k]) return "";
  return `${GOAL_DESC[k]} ${val[k]}`;
}

function paintGoals() {
  if (!$("#goals")) return;
  const vb0 = $(".vbottom");
  if (vb0 && S.doneShown && !(S.cur && S.cur.stage && S.cur.stage.stage1)) vb0.classList.remove("done");
  const g = goalState();
  const pt = Math.min(1, g.secs / g.goal);
  const pl = Math.min(1, g.listen / Math.max(1, g.listenGoal));
  const ps = Math.min(1, g.shadow / Math.max(1, g.shadowGoal));
  setDonut($("#goal-time"), pt);
  setDonut($("#goal-listen"), pl);
  setDonut($("#goal-shadow"), ps);
  ["time", "listen", "shadow"].forEach((k) => {
    const el = $("#goal-" + k);
    if (!el) return;
    const done = k === "time" ? pt >= 1 : (k === "listen" ? pl >= 1 : ps >= 1);
    el.classList.toggle("done", done);
  });
  const tm = $("#gl-time-v");
  if (tm) tm.textContent = `${Math.floor(g.secs / 60)}:${String(g.secs % 60).padStart(2, "0")} / 3:00`;
  const ln = $("#gl-listen-v");
  if (ln) ln.textContent = `${Math.min(g.listenGoal, g.listen)} / ${g.listenGoal}`;
  const sh = $("#gl-shadow-v");
  if (sh) sh.textContent = `${Math.min(g.shadowGoal, g.shadow)} / ${g.shadowGoal}`;
  const note = $("#goal-note"), vb = $(".vbottom");
  if (note) {
    const k = S.goalSel || "";
    note.textContent = goalNoteText(k, g);
    if (vb) vb.classList.toggle("explain", !!k);
  }
  ["time", "listen", "shadow"].forEach((k) => {
    const row = $("#gl-" + k);
    if (!row) return;
    const ok = k === "time" ? pt >= 1 : (k === "listen" ? pl >= 1 : ps >= 1);
    row.classList.toggle("ok", ok);
  });
}

async function postStudyTime(secs) {
  if (!S.cur || secs <= 0) return null;
  try {
    const r = await jsonPost("/api/progress/event", { vid: S.cur.id, kind: "time", secs });
    applyStage(r);
    return r;
  } catch { return null; }
}

function showDone(ms) {
  const box = $("#gdone"), vb = $(".vbottom");
  if (!box || !vb) return;
  const d = ((S.progress && S.progress.streak && S.progress.streak.days) || 1);
  box.innerHTML = `<svg class="gf" viewBox="0 0 24 24" aria-hidden="true">`
    + `<path d="M13.5 0.67s0.74 2.65 0.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l0.03-0.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5 0.67z"/>`
    + `<b>${d}</b>일 연속 학습 달성`;
  S.doneShown = true;
  vb.classList.remove("explain");
  S.goalSel = "";
  paintGoals();
  vb.classList.remove("done");
  void vb.offsetWidth;
  vb.classList.add("done");
  clearTimeout(S.doneTimer);
  S.doneTimer = setTimeout(() => {
    vb.classList.remove("done");
    S.doneShown = false;
  }, ms || 2000);          // 2초 뒤 도넛으로 복귀
}

function applyStage(r) {
  if (!r || !S.cur) return;
  const was = !!(S.cur.stage && S.cur.stage.stage1);
  S.cur.stage = r;
  S.cur.stage1 = !!r.stage1;
  (S.videos || []).forEach((v) => { v.stage = r; v.stage1 = !!r.stage1; });
  paintGoals();
  if (r.stars_earned > 0 && window.LCWorld) window.LCWorld.load();
  if (r.stage1 && !was) {
    loadHome().catch(() => {});
    renderVideos();
    const onRes = $("#s-result") && $("#s-result").classList.contains("is-active");
    S.pendDone = true;
    if (!onRes) { S.pendDone = false; showDone(); }
  }
}

function studyTick() {
  if (!S.cur) return;
  if (!$("#s-play").classList.contains("is-active")) return;
  if (document.visibilityState !== "visible") return;
  const playing = (() => { try { return S.player.getPlayerState() === 1; } catch { return false; } })();
  const shadowing = typeof SH !== "undefined" && SH.phase !== "idle" && SH.phase !== "done";
  if (!playing && !shadowing) return;
  syncLocalStudyTime(S.cur && S.cur.stage);
  const goal = (S.cur && S.cur.stage && S.cur.stage.goal) || 180;
  if (TM.secs < goal) {
    TM.secs = Math.min(goal, TM.secs + 1);
    saveLocalStudySecs(TM.day, TM.secs);
    paintGoals();
  }
  if (TM.secs >= goal && !TM.sent && !TM.sending) {
    TM.sending = true;
    postStudyTime(goal)
      .then((r) => { if (r) TM.sent = true; })
      .finally(() => { TM.sending = false; });
  }
}

function bindStudyTimer() {
  setInterval(studyTick, 1000);
  ["pointerdown", "keydown"].forEach((ev) => {
    document.addEventListener(ev, () => { TM.act = performance.now(); }, true);
  });
}

/* ================= 자막 싱크 미세조정 (관리자) ================= */
/* mode: end(이 문장의 끝) / start(이 문장의 시작) / seg(구간 통째로) — 각 문장 start·end는 서로 독립 */
const NUDGE = { mode: "end", all: false, timer: 0, saving: false, now: 0 };

function nudgeLabel() {
  const el = $("#segadj-hint");
  if (!el || !S.cur || !S.cur.segs) return;
  const s = S.cur.segs[S.idx];
  if (!s) { el.textContent = ""; return; }
  const live = NUDGE.now ? ` · 지금 ${NUDGE.now.toFixed(1)}s` : "";
  el.textContent = `${S.idx + 1}번 ${s.start.toFixed(2)}–${s.end.toFixed(2)}s${live}`;
}

function nudgeMode(m) {
  NUDGE.mode = m;
  if (m !== "seg") NUDGE.all = false;
  $$("#segadj .mode").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  const all = $("#segadj-all");
  if (all) {
    all.classList.toggle("on", NUDGE.all);
    all.disabled = m !== "seg";
    all.style.opacity = m === "seg" ? "" : ".4";
  }
  nudgeLabel();
}

function nudgeToggle(force) {
  if (!S.admin || !S.cur) return;
  const box = $("#segadj");
  const on = typeof force === "boolean" ? force : (box ? box.hidden : true);
  if (box) box.hidden = !on;
  const rail = $("#btn-nudge");
  if (rail) rail.classList.toggle("on", !!on);
  if (!on) { NUDGE.now = 0; }
  nudgeMode(NUDGE.mode);
}

function nudgeBy(d) {
  if (!S.cur) return;
  const segs = S.cur.segs || [];
  const i = S.idx;
  if (!segs.length || !segs[i]) return;
  const r2 = (x) => Math.round(x * 100) / 100;
  const MIN = 0.2;

  // 각 문장의 시작/끝은 독립 지점 - 조정해도 다른 문장은 절대 움직이지 않는다
  if (NUDGE.all) {
    let minStart = Infinity;
    segs.forEach((s) => { minStart = Math.min(minStart, s.start); });
    const dd = (minStart + d < 0) ? -minStart : d;
    segs.forEach((s) => {
      s.start = r2(Math.max(0, s.start + dd));
      s.end = r2(Math.max(s.start + MIN, s.end + dd));
    });
  } else if (NUDGE.mode === "end") {
    const s = segs[i];
    s.end = r2(Math.max(s.start + MIN, s.end + d));
  } else if (NUDGE.mode === "start") {
    const s = segs[i];
    let st = r2(Math.max(0, s.start + d));
    if (st > s.end - MIN) st = r2(s.end - MIN);
    s.start = st;
  } else {
    const s = segs[i];
    let st = r2(s.start + d);
    let en = r2(s.end + d);
    if (st < 0) { en = r2(en - st); st = 0; }
    s.start = st;
    s.end = r2(Math.max(st + MIN, en));
  }

  S.seg = segs[i];
  renderSeg();
  nudgeLabel();
  clearTimeout(NUDGE.timer);
  NUDGE.timer = setTimeout(nudgeSave, 400);
}

async function nudgeSave() {
  if (!S.cur || NUDGE.saving) return;
  NUDGE.saving = true;
  try {
    const r = await api(`/api/videos/${S.cur.id}/segs`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ segs: S.cur.segs.map((s) => ({ start: s.start, end: s.end })) }),
    });
    S.cur.segs = r.segs;
    S.cur.n = r.n;
    const k = S.videos.findIndex((x) => x.id === S.cur.id);
    if (k >= 0) S.videos[k] = S.cur;
    delete SCRC[S.cur.id];
    const j = S.cur.segs.findIndex((x) => S.idx < S.cur.segs.length && x === S.cur.segs[S.idx]);
    S.seg = S.cur.segs[S.idx] || S.cur.segs[0];
    nudgeLabel();
  } catch (e) {
    toast("싱크 저장 실패: " + e.message, 4200);
  } finally {
    NUDGE.saving = false;
  }
}

/* ================= 원본 음성 등록 ================= */
function openAudioSheet(vid) {
  if (!S.admin) return toast("관리자만 사용할 수 있습니다", 3000);
  const id = vid || (S.cur && S.cur.id) || SCR.vid || "";
  const v = (S.videos || []).find((x) => x.id === id) || null;
  if (!v) return toast("학습할 쇼츠를 먼저 열어주세요");
  AUD.v = v;
  $("#au-file").value = "";
  $("#au-title").value = v.title || "";
  $("#au-license").value = "";
  $("#au-source").value = "owned";
  $("#au-offset").value = "0";
  $("#au-ok").checked = false;
  $("#sheet-audio").hidden = false;
}

async function saveAudio() {
  const v = AUD.v;
  const f = $("#au-file");
  const file = f && f.files && f.files[0];
  if (!v) return toast("영상을 선택해주세요");
  if (!file) return toast("음성 파일을 선택해주세요");
  if (!$("#au-ok").checked) return toast("권리 확인에 체크해주세요");
  if (file.size > 60 * 1024 * 1024) return toast("60MB를 초과했습니다");
  const b = $("#au-save");
  b.disabled = true; b.textContent = "올리는 중…";
  try {
    const off = Number($("#au-offset").value) || 0;
    const fd = new FormData();
    fd.append("file", file, file.name);
    fd.append("title", $("#au-title").value.trim() || v.title || file.name);
    fd.append("offset", String(off));
    fd.append("source", $("#au-source").value);
    fd.append("license", $("#au-license").value.trim());
    const au = await api("/api/audios", { method: "POST", body: fd });
    await jsonPost(`/api/videos/${v.id}/link-audio`, { audio_id: au.id, offset: off });
    delete SCRC[v.id];
    await loadVideos();
    await loadHome();
    AUD.v = (S.videos || []).find((x) => x.id === v.id) || v;
    if (S.cur && S.cur.id === v.id) await refreshCur();
    AUD.v = null;
    $("#sheet-audio").hidden = true;
    toast("원본 음성을 연결했습니다", 3200);
    if ($("#s-script").classList.contains("is-active")) renderScript();
  } catch (e) {
    toast("올리기 실패: " + e.message, 4600);
  } finally {
    b.disabled = false; b.textContent = "올리고 연결하기";
  }
}

async function unlinkAudio() {
  const v = AUD.v || S.cur;
  if (!v) return;
  if (!confirm("이 영상에서 원본 음성 연결을 해제할까요? (파일은 서버에 남습니다)")) return;
  try {
    await jsonPost(`/api/videos/${v.id}/link-audio`, { audio_id: null });
    delete SCRC[v.id];
    await loadVideos();
    await loadHome();
    AUD.v = (S.videos || []).find((x) => x.id === v.id) || v;
    if (S.cur && S.cur.id === v.id) await refreshCur();
    toast("연결을 해제했습니다");
  } catch (e) { toast("해제 실패: " + e.message, 4000); }
}

async function refreshCur() {
  if (!S.cur) return;
  try {
    const v = await api("/api/videos/" + S.cur.id);
    Object.assign(S.cur, v);
    const i = S.videos.findIndex((x) => x.id === v.id);
    if (i >= 0) S.videos[i] = v;
    S.seg = S.cur.segs[S.idx];
    renderSeg();
  } catch {}
}

/* ================= 결과 ================= */
function encodeWav16(x, sr) {
  const len = x.length;
  const buf = new ArrayBuffer(44 + len * 2);
  const v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + len * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, len * 2, true);
  let o = 44;
  for (let i = 0; i < len; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, x[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

function takeFileName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  const vid = (S.cur && S.cur.id) || "video";
  const idx = S.idx + 1;
  const seg = (S.cur && S.cur.segs && S.cur.segs[S.idx]) || {};
  const a = seg.start != null ? Number(seg.start).toFixed(1) : "0";
  const b = seg.end != null ? Number(seg.end).toFixed(1) : "0";
  return `langclip_${vid}_s${String(idx).padStart(2, "0")}_${a}-${b}s_${stamp}.wav`;
}

function isNativeApp() {
  try {
    const cap = window.Capacitor;
    if (cap) {
      if (typeof cap.isNativePlatform === "function") {
        if (cap.isNativePlatform()) return true;
      } else if (typeof cap.getPlatform === "function" && cap.getPlatform() !== "web") {
        return true;
      }
    }
  } catch {}
  const ua = navigator.userAgent || "";
  return (/Android/i.test(ua) && /\bwv\b/i.test(ua)) || /; wv\)/i.test(ua);
}

async function saveTake() {
  const btn = $("#dl-take");
  if (!S.takeBlob || !S.takeBlob.size) return toast("저장할 녹음이 없습니다");
  if (btn) btn.disabled = true;
  try {
    const ctx = SH.actx || (SH.actx = new (window.AudioContext || window.webkitAudioContext)());
    const buf = await ctx.decodeAudioData(await S.takeBlob.arrayBuffer());
    const ch = buf.numberOfChannels;
    const mix = new Float32Array(buf.length);
    for (let c = 0; c < ch; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) mix[i] += d[i] / ch;
    }
    const mono = ctx.createBuffer(1, mix.length, buf.sampleRate);
    mono.copyToChannel(mix, 0);
    const SR16 = 16000;
    const frames = Math.max(1, Math.ceil(mix.length * SR16 / buf.sampleRate));
    const off = new OfflineAudioContext(1, frames, SR16);
    const src = off.createBufferSource();
    src.buffer = mono; src.connect(off.destination); src.start();
    const out = await off.startRendering();
    const blob = encodeWav16(out.getChannelData(0), SR16);

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = takeFileName();
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    const hint = $("#dl-hint");
    if (hint) hint.textContent = `${(blob.size / 1024).toFixed(0)}KB 저장됨`;
    toast("내 목소리를 WAV로 저장했습니다", 2600);
  } catch (e) {
    toast("저장 실패: " + (e && e.message ? e.message : e), 4000);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function drawResultPitch(tc, pc) {
  const cv = document.getElementById("res-pitch-cv");
  if (!cv) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (!w || !h) return;
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  const g = cv.getContext("2d");
  g.clearRect(0, 0, w, h);

  let maxAbs = 420;
  [tc, pc].forEach((arr) => {
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] > -1e5) maxAbs = Math.max(maxAbs, Math.abs(arr[i]));
    }
  });
  const ySpan = maxAbs * 1.22;

  g.strokeStyle = "#E2E8F0";
  g.lineWidth = dpr;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();

  const drawCurve = (arr, color) => {
    if (!arr || !arr.length) return;
    g.strokeStyle = color;
    g.lineWidth = 2.2 * dpr;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    let lastIdx = -99;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v < -1e5) continue;
      const x = (i / Math.max(1, arr.length - 1)) * w;
      const y = h / 2 - (v / ySpan) * (h * 0.42);
      if (i - lastIdx > 4) g.moveTo(x, y);
      else g.lineTo(x, y);
      lastIdx = i;
    }
    g.stroke();
  };
  drawCurve(tc, "#94A3B8");
  drawCurve(pc, "#0095F6");
}

function renderResult(r) {
  const total = Math.round(r.total);
  $("#listen-card").style.display = "";

  $("#total").textContent = total;
  $("#ring").style.setProperty("--p", Math.max(0, Math.min(100, r.total)));
  $("#res-text").textContent = r.text || "";
  $("#res-ko").textContent = r.ko || "";
  const s = S.cur ? S.cur.segs[S.idx] : null;
  $("#res-time").textContent = s ? `${fmt(s.start)}–${fmt(s.end)}s` : "";

  const ac = document.getElementById("analysis-card");
  if (ac) {
    if (typeof r.pitch === "number") {
      ac.hidden = false;
      const setAxis = (key, val) => {
        const v = Math.max(0, Math.min(100, Math.round(typeof val === "number" ? val : 0)));
        const ve = document.getElementById("res-val-" + key);
        const be = document.getElementById("res-bar-" + key);
        if (ve) ve.textContent = v;
        if (be) {
          be.style.width = v + "%";
          be.classList.toggle("low", v < 50);
        }
      };
      setAxis("pitch", r.pitch);
      setAxis("timing", r.timing);
      setAxis("energy", r.energy);
      requestAnimationFrame(() => requestAnimationFrame(() => drawResultPitch(r.tc || [], r.pc || [])));
    } else {
      ac.hidden = true;
    }
  }

  const note = $("#mode-note");
  note.classList.remove("show");
  note.innerHTML = "";

  $("#grade").textContent = "";
  $("#verdict").textContent = "";
  MIX.peaks = {};
  MIX.meBuf = null;
  $("#mix-hint").textContent = "";
  initMixUI();
  const inApp = isNativeApp();
  const mixDl = document.querySelector("#listen-card .mix-dl");
  if (mixDl) mixDl.hidden = inApp;
  const dl = document.getElementById("dl-take");
  if (dl) {
    if (inApp) {
      dl.disabled = true;
      dl.onclick = null;
    } else {
      dl.disabled = !(S.takeBlob && S.takeBlob.size);
      dl.onclick = saveTake;
    }
  }
  
}

function gradeOf(t) {
  if (t >= 90) return { label: "PERFECT", color: "#0EA5E9", verdict: "복제 수준입니다. 원본과 거의 구별되지 않아요." };
  if (t >= 78) return { label: "GREAT", color: "#0EA5E9", verdict: "아주 좋아요. 원본과 거의 같은 파형입니다." };
  if (t >= 62) return { label: "GOOD", color: "#38BDF8", verdict: "방향은 맞습니다. 한두 가지만 다듬으면 크게 오릅니다." };
  if (t >= 45) return { label: "FAIR", color: "#F59E0B", verdict: "핵심이 조금 어긋났어요. 원본을 한 번 더 듣고 따라 해보세요." };
  if (t >= 25) return { label: "WEAK", color: "#FB923C", verdict: "원본과 많이 다릅니다. 한 번 더 듣고 시도해보세요." };
  return { label: "MISS", color: "#F87171", verdict: "거의 다른 소리입니다. 문장을 짧게 끊어서 따라해보세요." };
}

/* ---- 다시 듣기: 파형 3줄 ---- */
const MIX = { playing: "", raf: 0, t0: 0, dur: 1, padTimer: 0, audios: [], sources: [], meBuf: null, seq: 0, peaks: {}, prog: { ref: 0, me: 0, both: 0 } };

function mixCanvas(k) { return $(`.mix-cv[data-k="${k}"]`); }

function sizeMixCanvas(cv) {
  if (!cv) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (!w || !h) return;
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
}

function drawMixRow(k, prog) {
  const cv = mixCanvas(k);
  if (!cv || !cv.width) return;
  const g = cv.getContext("2d");
  const w = cv.width, h = cv.height, dpr = w / Math.max(1, cv.clientWidth);
  g.clearRect(0, 0, w, h);
  g.fillStyle = "rgba(11,21,36,.94)";
  g.beginPath();
  const r = 6 * dpr;
  g.moveTo(r, 0); g.arcTo(w, 0, w, h, r); g.arcTo(w, h, 0, h, r);
  g.arcTo(0, h, 0, 0, r); g.arcTo(0, 0, w, 0, r); g.closePath(); g.fill();

  const mid = h / 2, half = h * 0.38;
  if (SH.pad > 0 && SH.dur > SH.pad * 2) {
    const x1 = (SH.pad / SH.dur) * w;
    const x2 = ((SH.dur - SH.pad) / SH.dur) * w;
    g.save();
    g.strokeStyle = "rgba(255,255,255,.18)";
    g.lineWidth = Math.max(1, dpr * 0.8);
    g.setLineDash([3 * dpr, 3 * dpr]);
    g.beginPath();
    g.moveTo(x1, 2 * dpr); g.lineTo(x1, h - 2 * dpr);
    g.moveTo(x2, 2 * dpr); g.lineTo(x2, h - 2 * dpr);
    g.stroke();
    g.restore();
  }
  const ref = SH.ref, me = MIX.peaks[k] || MIX.peaks.me || new Float32Array(0);

  const drawWave = (arr, color, stroke, alpha) => {
    if (!arr || arr.length < 2) return;
    const N = arr.length;
    g.beginPath();
    for (let i = 0; i < N; i++) g.lineTo((i / (N - 1)) * w, mid - arr[i] * half);
    for (let i = N - 1; i >= 0; i--) g.lineTo((i / (N - 1)) * w, mid + arr[i] * half);
    g.closePath();
    g.fillStyle = color;
    g.globalAlpha = alpha;
    g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = stroke;
    g.lineWidth = Math.max(1, dpr);
    g.stroke();
  };

  if (k === "ref") drawWave(ref, "rgba(139,124,246,.55)", "rgba(196,187,255,.95)", 1);
  else if (k === "me") drawWave(me, "rgba(255,45,149,.5)", "#FF6FBF", 1);
  else {
    drawWave(ref, "rgba(139,124,246,.38)", "rgba(196,187,255,.75)", 1);
    drawWave(me, "rgba(255,45,149,.34)", "#FF6FBF", 1);
  }

  if (prog > 0) {
    const x = Math.min(1, prog) * w;
    g.strokeStyle = "#FF3B5C";
    g.lineWidth = Math.max(1.5, dpr * 1.5);
    g.shadowColor = "#FF3B5C"; g.shadowBlur = 8 * dpr;
    g.beginPath(); g.moveTo(x, 2 * dpr); g.lineTo(x, h - 2 * dpr); g.stroke();
    g.shadowBlur = 0;
  }
}

function drawAllMix(prog) {
  ["ref", "me", "both"].forEach((k) => {
    const p = typeof prog === "number" ? prog : (MIX.prog[k] || 0);
    drawMixRow(k, p);
  });
}

async function peaksFor(kind) {
  if (kind === "me" && MIX.peaks.me && MIX.meBuf) return MIX.peaks.me;
  if (kind !== "me" && MIX.peaks[kind]) return MIX.peaks[kind];
  if (kind === "me" && S.takeBlob) {
    try {
      const ctx = SH.actx || (SH.actx = new (window.AudioContext || window.webkitAudioContext)());
      const buf = MIX.meBuf || await ctx.decodeAudioData(await S.takeBlob.arrayBuffer());
      MIX.meBuf = buf;
      const N = 260, out = new Float32Array(N), ch = buf.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / N));
      let peak = 0;
      for (let i = 0; i < N; i++) {
        let m = 0;
        for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j++) {
          const v = Math.abs(ch[j]); if (v > m) m = v;
        }
        out[i] = m; if (m > peak) peak = m;
      }
      if (peak > 0) for (let i = 0; i < N; i++) out[i] /= peak;
      MIX.peaks.me = out;
    } catch {
      const N = 260, out = new Float32Array(N);
      const us = SH.user || [];
      us.forEach((u) => {
        const i = Math.min(N - 1, Math.max(0, Math.round((u.t / SH.dur) * (N - 1))));
        out[i] = Math.max(out[i], u.a);
      });
      MIX.peaks.me = out;
    }
  }
  return MIX.peaks[kind] || MIX.peaks.me || new Float32Array(0);
}

function stopMix() {
  MIX.seq += 1;
  clearTimeout(MIX.padTimer);
  MIX.padTimer = 0;
  cancelAnimationFrame(MIX.raf);
  (MIX.sources || []).forEach((s) => {
    try { s.stop(); } catch {}
    try { s.disconnect(); } catch {}
  });
  MIX.sources = [];
  (MIX.audios || []).forEach((a) => { try { a.pause(); } catch {} });
  MIX.audios = [];
  pausePlayer();
  MIX.playing = "";
  MIX.prog = { ref: 0, me: 0, both: 0 };
  $$(".mix-play").forEach((b) => { b.classList.remove("on"); b.innerHTML = ic("i-play", "ic xs"); });
  drawAllMix(0);
  $$(".mix-t").forEach((t) => (t.textContent = "0.0s"));
}

async function playMix(kind) {
  if (MIX.playing === kind) return stopMix();
  stopMix();
  if (!S.cur || !S.seg) return;
  const seg = S.seg;
  const seq = ++MIX.seq;
  const pad = Number(SH.pad || 0);
  const rate = Number(SH.rate || 1);
  const segDur = Math.max(0.4, seg.end - seg.start);
  const scaledSegDur = segDur / rate;
  const refTotalDur = scaledSegDur + pad * 2;
  MIX.playing = kind; MIX.dur = refTotalDur;
  const btn = $(`.mix-play[data-k="${kind}"]`);
  if (btn) { btn.classList.add("on"); btn.innerHTML = ic("i-pause", "ic xs"); }

  const au = S.cur.audio;
  const tasks = [];
  if (S.takeBlob) tasks.push(peaksFor("me"));
  if (kind !== "me" && au && au.url && typeof ensureDecoded === "function") {
    tasks.push(ensureDecoded(au.url).catch(() => null));
  }
  await Promise.all(tasks);
  if (seq !== MIX.seq || MIX.playing !== kind) return;

  const meDur = MIX.meBuf ? Math.max(0.4, MIX.meBuf.duration) : refTotalDur;
  const dur = kind === "me" ? meDur : (kind === "both" ? Math.max(refTotalDur, meDur) : refTotalDur);
  MIX.dur = dur;

  const ctx = SH.actx || (SH.actx = new (window.AudioContext || window.webkitAudioContext)());
  if (ctx.state === "suspended") {
    try { await ctx.resume(); } catch {}
    if (seq !== MIX.seq || MIX.playing !== kind) return;
  }

  const startAt = ctx.currentTime + 0.02;
  let usedWebAudio = false;

  if (kind !== "me") {
    if (rate === 1 && au && au.url && SH.decoded && SH.audioUrl === au.url) {
      try {
        const src = ctx.createBufferSource();
        src.buffer = SH.decoded;
        src.connect(ctx.destination);
        const offSec = Math.max(0, seg.start - Number(au.offset || 0));
        const avail = Math.max(0.05, SH.decoded.duration - offSec);
        src.start(startAt + pad, offSec, Math.min(segDur, avail));
        MIX.sources.push(src);
        usedWebAudio = true;
      } catch {}
    }
    if (!usedWebAudio) {
      const startWallRef = () => {
        if (seq !== MIX.seq || MIX.playing !== kind) return;
        if (au && au.url) {
          const a = new Audio(au.url);
          a.playbackRate = rate;
          try {
            a.preservesPitch = true;
            a.mozPreservesPitch = true;
            a.webkitPreservesPitch = true;
          } catch {}
          try { a.currentTime = Math.max(0, seg.start - Number(au.offset || 0)); } catch {}
          a.play().catch(() => {});
          MIX.audios.push(a);
        } else if (S.player && S.ready) {
          try {
            if (typeof S.player.setPlaybackRate === "function") S.player.setPlaybackRate(rate);
            S.player.seekTo(seg.start, true); S.player.playVideo();
          } catch {}
        }
      };
      if (pad > 0) MIX.padTimer = setTimeout(startWallRef, Math.round(pad * 1000));
      else startWallRef();
    }
  }

  if (kind !== "ref") {
    if (MIX.meBuf) {
      try {
        const srcMe = ctx.createBufferSource();
        srcMe.buffer = MIX.meBuf;
        srcMe.connect(ctx.destination);
        srcMe.start(startAt, 0);
        MIX.sources.push(srcMe);
        usedWebAudio = true;
      } catch {}
    } else if (S.takeUrl) {
      const b = new Audio(S.takeUrl);
      b.play().catch(() => {});
      MIX.audios.push(b);
    }
  }

  MIX.t0 = performance.now();
  cancelAnimationFrame(MIX.raf);
  const loop = () => {
    if (seq !== MIX.seq || MIX.playing !== kind) return;
    let el = 0;
    if (usedWebAudio) {
      const lat = Math.min(0.15, Math.max(0, Number(ctx.outputLatency || ctx.baseLatency || 0)));
      el = Math.max(0, ctx.currentTime - startAt - lat);
    } else {
      el = (performance.now() - MIX.t0) / 1000;
    }
    const p = Math.min(1, el / dur);
    MIX.prog[kind] = p;
    drawMixRow(kind, p);
    const t = $(`.mix-t[data-k="${kind}"]`);
    if (t) t.textContent = `${Math.min(dur, el).toFixed(1)}s`;
    if (usedWebAudio) {
      if (el >= dur + 0.08 || (ctx.currentTime - startAt) >= dur + 0.25) { stopMix(); return; }
    } else if (el >= dur + 0.25) {
      stopMix();
      return;
    }
    MIX.raf = requestAnimationFrame(loop);
  };
  loop();
}

function initMixUI() {
  $$(".mix-play").forEach((b) => { b.onclick = () => playMix(b.dataset.k); });
  requestAnimationFrame(() => {
    $$(".mix-cv").forEach(sizeMixCanvas);
    peaksFor("me").then(() => drawAllMix(0));
  });
}

/* ================= 단어 ================= */
/* ---------- 단어 팝업 (작은 검은 박스) ---------- */
const WP = { word: "", ctx: "", ko: "", lang: "en", saved: false, seq: 0 };
const WORD_CACHE = new Map();
const curWordLang = () => (S.cur && S.cur.lang) || learnLang();

function paintWordStar(on) {
  const b = $("#wp-book");
  if (!b) return;
  b.innerHTML = ic(on ? "i-star-fill" : "i-star");
  b.classList.toggle("on", !!on);
  b.setAttribute("aria-pressed", on ? "true" : "false");
}

function isWordBookmarked(word, lang) {
  const target = (word || "").toLowerCase().trim();
  return ((S.notes && S.notes.words) || []).some((n) =>
    (n.word || "").toLowerCase().trim() === target && (!n.lang || n.lang === lang)
  );
}

async function openWord(word, ctx, preset) {
  if (!word) return;
  if (!$("#s-play").classList.contains("is-active")) return;
  if (performance.now() < S.lockUntil) return;
  if (SH.phase !== "idle") return;
  const pop = $("#word-pop"); if (!pop) return;
  const lang = curWordLang();
  if (!pop.hidden && WP.word === word && WP.lang === lang) return;
  const seq = ++WP.seq;
  S.word = { word, ctx, lang };
  const ck = lang + ":" + word.toLowerCase();
  const cached = WORD_CACHE.get(ck);
  const localSaved = isWordBookmarked(word, lang);
  WP.word = word; WP.ctx = ctx || ""; WP.lang = lang;
  WP.ko = preset || (cached && cached.ko) || "";
  WP.saved = localSaved || !!(cached && cached.saved);
  $("#wp-word").textContent = word;
  $("#wp-ko").textContent = WP.ko || "…";
  paintWordStar(WP.saved);
  pop.hidden = false;
  if (cached && cached.ko) return;
  try {
    const r = await api("/api/words/" + encodeURIComponent(word) + "?lang=" + encodeURIComponent(lang) + "&quick=1");
    if (seq !== WP.seq) return;
    const d = (r.definitions || [])[0];
    const kd = (r.ko_defs || [])[0];
    const ko = (r.saved && r.saved.meaning) ? r.saved.meaning
          : (preset || r.ko || (kd ? kd.ko : "") || (d ? d.def : "") || "항목별 뜻이 없는 숙어입니다");
    WP.ko = ko;
    WP.saved = !!r.saved || localSaved;
    if (ko && ko !== "항목별 뜻이 없는 숙어입니다") WORD_CACHE.set(ck, { ko, saved: WP.saved });
    paintWordStar(WP.saved);
    $("#wp-ko").textContent = WP.ko || "뜻을 찾지 못했어요";
    $("#wp-book").classList.toggle("on", !!WP.saved);
  } catch {
    if (seq !== WP.seq) return;
    $("#wp-ko").textContent = "뜻을 불러오지 못했어요";
  }
}

function closeWord() {
  const pop = $("#word-pop");
  if (pop) pop.hidden = true;
}

async function toggleWordStar() {
  if (!WP.word) return;
  const lang = WP.lang || curWordLang();
  try {
    const r = await jsonPost("/api/notes/word", {
      word: WP.word, meaning: WP.ko, ctx: WP.ctx, vid: S.cur?.id || "", idx: S.idx,
      lang, toggle_only: true,
    });
    WP.saved = !!r.bookmarked;
    const ck = lang + ":" + WP.word.toLowerCase();
    if (WORD_CACHE.has(ck)) WORD_CACHE.get(ck).saved = WP.saved;
    paintWordStar(WP.saved);
    await reloadNotes();
    toast(r.bookmarked ? "단어장에 담았습니다" : "단어장에서 뺐습니다");
  } catch (e) { toast("실패: " + e.message, 3800); }
}

async function openDict() {
  const word = WP.word;
  if (!word) return;
  const ctx = WP.ctx;
  const lang = WP.lang || curWordLang();
  closeWord();
  $("#w-word").textContent = word;
  $("#w-phon").textContent = "";
  $("#w-ctx").textContent = ctx || "";
  $("#w-defs").innerHTML = `<div class="word-def" style="opacity:.6">불러오는 중…</div>`;
  $("#w-meaning").value = "";
  $("#w-book").textContent = "단어에 담기";
  $("#sheet-dict").hidden = false;
  try {
    const r = await api("/api/words/" + encodeURIComponent(word) + "?lang=" + encodeURIComponent(lang));
    $("#w-phon").textContent = r.phonetic || "";
    if (r.saved && r.saved.meaning) $("#w-meaning").value = r.saved.meaning;
    const defs = (r.definitions || []).map((d) => `
      <div class="word-def"><i>${esc(d.pos || "")}</i>${esc(d.def)}
        ${d.example ? `<em>${esc(d.example)}</em>` : ""}</div>`).join("");
    const koDefs = (r.ko_defs || []).map((x) => `
      <div class="word-def">${x.pos ? `<i>${esc(x.pos)}</i>` : ""}${esc(x.ko)}</div>`).join("");
    const koh = r.ko ? `<div class="word-ko"><b>${esc(r.ko)}</b></div>` : "";
    const body = koh + (koDefs || defs);
    $("#w-defs").innerHTML = body || `<div class="word-def" style="opacity:.75">사전에 없는 단어예요. 내 뜻을 직접 적어둘 수 있어요.</div>`;
    $("#w-book").textContent = r.saved ? "단어에서 빼기" : "단어에 담기";
  } catch {
    $("#w-defs").innerHTML = `<div class="word-def" style="opacity:.75">사전을 불러오지 못했어요. 내 뜻을 직접 적어둘 수 있어요.</div>`;
  }
}

/* ================= 대본 ================= */
const SCR = { q: "", vid: "", edit: false };
const AUD = { v: null };   // 원본 음성 작업 대상 영상
const SCRC = {};

async function scrVideo(id) {
  if (!id) return null;
  if (SCRC[id]) return SCRC[id];
  try { SCRC[id] = await api("/api/videos/" + id); } catch { SCRC[id] = null; }
  return SCRC[id];
}

function openScript(vid, startEdit) {
  SCR.vid = vid || SCR.vid;
  SCR.edit = !!(startEdit && S.admin);
  show("s-script");
}

async function loadScripts() {
  if (!S.videos || !S.videos.length) { try { await loadVideos(); } catch {} }
  const ids = (S.videos || []).map((x) => x.id);
  if (SCR.vid && ids.indexOf(SCR.vid) < 0) { delete SCRC[SCR.vid]; SCR.vid = ""; }
  if (!SCR.vid) SCR.vid = S.cur?.id || (S.videos[0] && S.videos[0].id) || "";
  renderPick();
  await renderScript();
}

function renderPick() {
  const box = $("#scr-pick");
  if (!box) return;
  const list = S.videos || [];
  box.innerHTML = list.map((v) =>
    `<button class="scr-chip${v.id === SCR.vid ? " on" : ""}" data-vid="${esc(v.id)}">${esc(v.title || "제목 없음")}</button>`
  ).join("");
  $$("#scr-pick .scr-chip").forEach((b) => {
    b.onclick = () => { SCR.vid = b.dataset.vid; renderPick(); renderScript(); };
  });
}

async function renderScript() {
  const box = $("#scr-body");
  if (!box) return;
  if (!SCR.vid) { box.innerHTML = `<div class="scr-empty">영상이 없습니다</div>`; return; }
  const v = await scrVideo(SCR.vid);
  if (!v) { box.innerHTML = `<div class="scr-empty">대본을 불러오지 못했습니다</div>`; return; }
  if (SCR.vid !== v.id) return;
  const eb = $("#scr-edit");
  if (eb) {
    eb.hidden = !S.admin;
    eb.textContent = SCR.edit ? "보기" : "편집";
    eb.classList.toggle("on", SCR.edit);
  }
  if (SCR.edit && S.admin) return renderScriptEdit(v);
  const q = (SCR.q || "").trim().toLowerCase();
  const segs = (v.segs || []).map((s, i) => ({ s, i })).filter(({ s }) => {
    if (!q) return true;
    return ((s.en || s.text || "") + " " + (s.ko || "")).toLowerCase().indexOf(q) >= 0;
  });
  if (!segs.length) { box.innerHTML = `<div class="scr-empty">검색 결과가 없습니다</div>`; return; }
  box.innerHTML = `<div class="scr-vt">${segs.length}문장</div>` + segs.map(({ s, i }) => `
    <button class="scr-seg" data-i="${i}">
      <div class="en"><span class="n">${i + 1}</span>${esc(s.en || s.text || "")}</div>
      ${s.ko ? `<div class="ko">${esc(s.ko)}</div>` : ""}
    </button>`).join("");
  $$("#scr-body .scr-seg").forEach((b) => {
    b.onclick = () => playSegAudio(SCR.vid, +b.dataset.i);
  });
  auMark();
}

function renderScriptEdit(v, draft, metaDraft) {
  const box = $("#scr-body");
  const curTitle = metaDraft && typeof metaDraft.title === "string" ? metaDraft.title : (v.title || "");
  const curTitleKo = metaDraft && typeof metaDraft.title_ko === "string" ? metaDraft.title_ko : (v.title_ko || "");
  const curPub = metaDraft && typeof metaDraft.published === "string" ? metaDraft.published : (v.published || "");
  const curLang = (metaDraft && metaDraft.lang) || v.lang || "en";
  const rowsData = Array.isArray(draft) ? draft : (v.segs || []).map((s, i) => ({
    orig_i: i,
    start: Number(s.start || 0),
    end: Number(s.end || 0),
    en: s.en || s.text || "",
    ko: s.ko || "",
  }));

  const readDraftFromDom = () => $$("#scr-body .ed-row").map((r) => ({
    orig_i: r.dataset.orig === "" ? null : Number(r.dataset.orig),
    start: Number(r.querySelector(".ed-st").value) || 0,
    end: Number(r.querySelector(".ed-en2").value) || 0,
    en: r.querySelector(".ed-en").value,
    ko: r.querySelector(".ed-ko").value,
  }));
  const readMetaFromDom = () => ({
    title: ($("#ed-title") && $("#ed-title").value) || "",
    title_ko: ($("#ed-title-ko") && $("#ed-title-ko").value) || "",
    published: ($("#ed-pub") && $("#ed-pub").value) || "",
    lang: ($("#ed-lang") && $("#ed-lang").value) || "en",
  });

  box.innerHTML = `
    <div class="ed-meta">
      <div class="ed-meta-row">
        <label class="ed-meta-lab" for="ed-title">영상 제목</label>
        <input class="ed-meta-in" id="ed-title" maxlength="80" value="${esc(curTitle)}" placeholder="영상 제목" />
      </div>
      <div class="ed-meta-row">
        <label class="ed-meta-lab" for="ed-title-ko">한국어 제목 (선택)</label>
        <input class="ed-meta-in" id="ed-title-ko" maxlength="80" value="${esc(curTitleKo)}" placeholder="한글 제목" />
      </div>
      <div class="ed-meta-grid">
        <div class="ed-meta-row">
          <label class="ed-meta-lab" for="ed-pub">유튜브 등록일</label>
          <input class="ed-meta-in" id="ed-pub" type="date" value="${esc(curPub)}" />
        </div>
        <div class="ed-meta-row">
          <label class="ed-meta-lab" for="ed-lang">언어</label>
          <select class="ed-meta-sel" id="ed-lang">
            ${LANG_LIST.map((l) => `<option value="${l.code}"${l.code === curLang ? " selected" : ""}>${esc(l.name)}</option>`).join("")}
          </select>
        </div>
      </div>
    </div>
    <div class="scr-vt">${rowsData.length}문장 편집</div>` +
    rowsData.map((s, i) => `
      <div class="ed-row" data-i="${i}" data-orig="${s.orig_i === null || s.orig_i === undefined ? "" : s.orig_i}">
        <div class="ed-head"><b>${i + 1}</b>
          <span class="ed-time">
            <input class="ed-st" type="number" step="0.1" min="0" value="${Number(s.start || 0).toFixed(2)}" />
            <i>–</i>
            <input class="ed-en2" type="number" step="0.1" min="0" value="${Number(s.end || 0).toFixed(2)}" />
            <i>s</i>
          </span>
          <button type="button" class="ed-del" data-del-row="${i}" aria-label="삭제">&times;</button>
        </div>
        <input class="ed-en" value="${esc(s.en || "")}" placeholder="외국어 문장" />
        <input class="ed-ko" value="${esc(s.ko || "")}" placeholder="한국어 뜻" />
      </div>`).join("") +
    `<button type="button" class="ed-add" id="scr-add">+ 문장 추가</button>
    <div class="ed-actions">
      <button class="btn primary" id="scr-save">저장</button>
      <button class="btn ghost" id="scr-cancel">취소</button>
    </div>`;

  $$("#scr-body [data-del-row]").forEach((btn) => {
    btn.onclick = () => {
      const cur = readDraftFromDom();
      const meta = readMetaFromDom();
      if (cur.length <= 1) return toast("최소 1문장이 필요합니다");
      const idx = Number(btn.dataset.delRow);
      if (idx >= 0 && idx < cur.length) cur.splice(idx, 1);
      renderScriptEdit(v, cur, meta);
    };
  });

  $("#scr-add").onclick = () => {
    const cur = readDraftFromDom();
    const meta = readMetaFromDom();
    const lastEnd = cur.length ? Number(cur[cur.length - 1].end || 0) : 0;
    const st = Math.round(Math.max(0, lastEnd) * 100) / 100;
    cur.push({ orig_i: null, start: st, end: Math.round((st + 3) * 100) / 100, en: "", ko: "" });
    renderScriptEdit(v, cur, meta);
    const inputs = $$("#scr-body .ed-en");
    const lastInput = inputs[inputs.length - 1];
    if (lastInput) {
      lastInput.focus();
      try { lastInput.scrollIntoView({ behavior: "smooth", block: "center" }); } catch {}
    }
  };

  $("#scr-save").onclick = () => saveScriptEdit(v);
  $("#scr-cancel").onclick = () => { SCR.edit = false; SCR.q = ""; renderScript(); };
}

async function saveScriptEdit(v) {
  const title = ($("#ed-title") && $("#ed-title").value.trim()) || "";
  const title_ko = ($("#ed-title-ko") && $("#ed-title-ko").value.trim()) || "";
  const published = ($("#ed-pub") && $("#ed-pub").value.trim()) || "";
  const lang = ($("#ed-lang") && $("#ed-lang").value) || v.lang || "en";
  if (!title) return toast("영상 제목을 입력해주세요");
  const rows = $$("#scr-body .ed-row");
  if (!rows.length) return toast("최소 1문장이 필요합니다");
  const segs = rows.map((r, i) => ({
    i,
    orig_i: r.dataset.orig === "" ? null : Number(r.dataset.orig),
    en: r.querySelector(".ed-en").value.trim(),
    ko: r.querySelector(".ed-ko").value.trim(),
    start: Number(r.querySelector(".ed-st").value) || 0,
    end: Number(r.querySelector(".ed-en2").value) || 0,
  }));
  const empty = segs.find((s) => !s.en);
  if (empty) return toast(`${empty.i + 1}번 문장을 입력해주세요`, 4200);
  const bad = segs.find((s) => s.end <= s.start);
  if (bad) return toast(`${bad.i + 1}번 문장의 종료 시간이 시작보다 빠릅니다`, 4200);
  const b = $("#scr-save");
  if (b) { b.disabled = true; b.textContent = "저장 중…"; }
  try {
    const r = await api(`/api/videos/${v.id}/segs`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, title_ko, published, lang, segs }),
    });
    delete SCRC[v.id];
    const upd = { title: r.title, title_ko: r.title_ko, published: r.published, lang: r.lang, segs: r.segs, n: r.n };
    const i = S.videos.findIndex((x) => x.id === v.id);
    if (i >= 0) S.videos[i] = { ...S.videos[i], ...upd };
    if (S.cur && S.cur.id === v.id) { Object.assign(S.cur, upd); }
    SCR.edit = false;
    renderVideos();
    loadHome();
    toast(`저장했습니다 · ${r.n}문장`, 3000);
    renderScript();
  } catch (e) {
    if (b) { b.disabled = false; b.textContent = "저장"; }
    toast("저장 실패: " + e.message, 4600);
  }
}

async function saveWordMeaning() {
  if (!S.word) return;
  const meaning = $("#w-meaning").value.trim();
  if (!meaning) return toast("뜻을 입력해주세요");
  const lang = S.word.lang || curWordLang();
  try {
    await jsonPost("/api/notes/word", { word: S.word.word, meaning, ctx: S.word.ctx, vid: S.cur?.id || "", idx: S.idx, lang });
    WORD_CACHE.set(lang + ":" + S.word.word.toLowerCase(), { ko: meaning, saved: true });
    await reloadNotes();
    $("#sheet-dict").hidden = true;
    toast("단어에 저장했습니다");
  } catch (e) { toast("저장 실패: " + e.message, 3800); }
}

async function toggleWordBook() {
  if (!S.word) return;
  const lang = S.word.lang || curWordLang();
  try {
    const r = await jsonPost("/api/notes/word", {
      word: S.word.word, meaning: $("#w-meaning").value.trim(),
      ctx: S.word.ctx, vid: S.cur?.id || "", idx: S.idx, lang,
    });
    const ck = lang + ":" + S.word.word.toLowerCase();
    if (WORD_CACHE.has(ck)) WORD_CACHE.get(ck).saved = !!r.bookmarked;
    await reloadNotes();
    $("#w-book").textContent = r.bookmarked ? "단어에서 빼기" : "단어에 담기";
    toast(r.bookmarked ? "단어에 담았습니다" : "단어에서 뺐습니다");
  } catch (e) { toast("실패: " + e.message, 3800); }
}

async function reloadNotes() {
  try { S.notes = await api("/api/notes?lang=" + encodeURIComponent(learnLang())); } catch {}
  refreshReview();
  setCount("note-count", (S.notes.words || []).length);
}

/* ================= 추가(+) · 제목 자동 ================= */
let titleTimer = 0;
let titleAuto = "";
function fillLangSelect() {
  ["#sy-lang", "#ts-lang"].forEach((id) => {
    const sel = $(id);
    if (!sel) return;
    const keep = sel.value;
    sel.innerHTML = LANG_LIST.map((l) => `<option value="${l.code}">${esc(l.name)}</option>`).join("");
    sel.value = keep || learnLang();
  });
}

function openAdd() {
  if (!S.admin) return toast("이 영상은 관리자가 등록합니다", 3000);
  $("#sheet-add-mode").hidden = false;
}

function openAddSub() {
  $("#sheet-add-mode").hidden = true;
  fillLangSelect();
  $("#sheet-add").hidden = false;
  if (!$("#sy-url").value.trim()) setTimeout(() => $("#sy-url").focus(), 80);
}

function openAddTs() {
  $("#sheet-add-mode").hidden = true;
  fillLangSelect();
  $("#sheet-add-ts").hidden = false;
  if (!$("#ts-url").value.trim()) setTimeout(() => $("#ts-url").focus(), 80);
}

async function saveTsVideo() {
  const url = ($("#ts-url") && $("#ts-url").value.trim()) || "";
  const title = ($("#ts-title") && $("#ts-title").value.trim()) || "";
  const title_ko = ($("#ts-title-ko") && $("#ts-title-ko").value.trim()) || "";
  const published = ($("#ts-pub") && $("#ts-pub").value.trim()) || "";
  const lang = ($("#ts-lang") && $("#ts-lang").value) || learnLang();
  const script = ($("#ts-body") && $("#ts-body").value) || "";
  const phrases_text = (document.getElementById("ts-phrases") && document.getElementById("ts-phrases").value) || "";
  if (!url) return toast("쇼츠 주소를 입력해주세요");
  if (!script.trim()) return toast("자막과 타임스탬프를 입력해주세요");
  const btn = $("#btn-save-ts");
  if (btn) btn.disabled = true;
  try {
    const r = await jsonPost("/api/videos", { url, title, title_ko, published, lang, script, phrases_text });
    (r.warnings || []).slice(0, 2).forEach((w) => toast(w, 3200));
    const tf = $("#ts-file");
    if (tf && tf.files && tf.files[0]) {
      try { await attachAudioFile(r.video.id, "#ts-file", "#ts-title"); }
      catch (e2) { toast("원본 음성 연결 실패: " + e2.message, 5200); }
    }
    $("#sheet-add-ts").hidden = true;
    if ($("#ts-body")) $("#ts-body").value = "";
    const tpEl = document.getElementById("ts-phrases"); if (tpEl) tpEl.value = "";
    if ($("#ts-url")) $("#ts-url").value = "";
    if ($("#ts-title")) $("#ts-title").value = "";
    if ($("#ts-title-ko")) $("#ts-title-ko").value = "";
    if ($("#ts-pub")) $("#ts-pub").value = "";
    if ($("#ts-title-state")) $("#ts-title-state").textContent = "";
    await loadVideos();
    await loadHome();
    const msg = phrases_text.trim()
      ? `영상을 추가했습니다 · 구문 ${r.phrases_matched || 0}곳 적용`
      : "영상을 추가했습니다";
    toast(msg, 2400);
  } catch (e) {
    toast("추가하지 못했습니다: " + e.message, 4000);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveBlocks() {
  const url = $("#sy-url").value.trim();
  const title = $("#sy-title").value.trim();
  const title_ko = ($("#sy-title-ko") && $("#sy-title-ko").value.trim()) || "";
  const published = ($("#sy-pub") && $("#sy-pub").value.trim()) || "";
  const native = $("#sy-ko").value;
  const sel = $("#sy-lang");
  const lang = (sel && sel.value) || learnLang();
  const text = ($("#sy-text") && $("#sy-text").value) || "";
  const phrases_text = (document.getElementById("sy-phrases") && document.getElementById("sy-phrases").value) || "";
  const blocks = text.trim() ? [{ lang, text: text.trim() }] : [];
  if (!url) return toast("쇼츠 주소를 입력해주세요");
  if (!native.trim()) return toast("한국어 스크립트를 입력해주세요");
  if (!blocks.length) return toast("학습 언어 스크립트를 입력해주세요");
  const af0 = $("#ad-file");
  if (!(af0 && af0.files && af0.files[0])) return toast("원본 음성 파일을 선택해주세요");
  const btn = $("#btn-save-blocks");
  if (btn) btn.disabled = true;
  try {
    const r = await jsonPost("/api/videos", { url, title, title_ko, published, native, blocks, lang, phrases_text });
    (r.warnings || []).slice(0, 2).forEach((w) => toast(w, 3200));
    try { await attachAddAudio(r.video.id); }
    catch (e2) { toast("원본 음성 연결 실패: " + e2.message, 5200); }
    $("#sheet-add").hidden = true;
    $("#sy-ko").value = "";
    if ($("#sy-text")) $("#sy-text").value = "";
    const spEl = document.getElementById("sy-phrases"); if (spEl) spEl.value = "";
    if ($("#sy-url")) $("#sy-url").value = "";
    if ($("#sy-title")) $("#sy-title").value = "";
    if ($("#sy-title-ko")) $("#sy-title-ko").value = "";
    if ($("#sy-pub")) $("#sy-pub").value = "";
    await loadVideos();
    const msg = phrases_text.trim()
      ? `영상을 추가했습니다 · 구문 ${r.phrases_matched || 0}곳 적용`
      : "영상을 추가했습니다";
    toast(msg, 2400);
  } catch (e) {
    toast("추가하지 못했습니다: " + e.message, 4000);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function fetchTitleFor(urlSel, titleSel, stateSel, pubSel) {
  const url = ($(urlSel) && $(urlSel).value.trim()) || "";
  const state = $(stateSel);
  const titleEl = $(titleSel);
  const pubEl = pubSel ? $(pubSel) : null;
  if (!url || !titleEl) return;
  if (state) state.textContent = "불러오는 중…";
  try {
    const r = await api("/api/yt/meta?url=" + encodeURIComponent(url));
    if (r && r.title) {
      titleAuto = r.title;
      if (!titleEl.value.trim() || titleEl.value === titleAuto) titleEl.value = r.title;
      if (state) state.textContent = r.author ? `· ${r.author}` : "";
      if (r.id) titleEl.dataset.yt = r.id;
    } else if (state) {
      state.textContent = "· 제목을 직접 입력하세요";
    }
    if (pubEl && r && r.published && (!pubEl.value.trim() || pubEl.dataset.auto === "1")) {
      pubEl.value = r.published;
      pubEl.dataset.auto = "1";
    }
  } catch {
    if (state) state.textContent = "· 제목을 직접 입력하세요";
  }
}

function fetchTitle() { return fetchTitleFor("#sy-url", "#sy-title", "#sy-title-state", "#sy-pub"); }
function fetchTsTitle() { return fetchTitleFor("#ts-url", "#ts-title", "#ts-title-state", "#ts-pub"); }

function onUrlInput(fn, urlSel) {
  clearTimeout(titleTimer);
  const url = ($(urlSel || "#sy-url") && $(urlSel || "#sy-url").value.trim()) || "";
  if (url.length < 12) return;
  titleTimer = setTimeout(fn || fetchTitle, 700);
}

async function startSyncFromAdd() {
  const url = $("#sy-url").value.trim();
  const title = $("#sy-title").value.trim();
  const titleKo = ($("#sy-title-ko") && $("#sy-title-ko").value.trim()) || "";
  const published = ($("#sy-pub") && $("#sy-pub").value.trim()) || "";
  const first = $("#sy-text");
  const text = first ? first.value : "";
  const lang = ($("#sy-lang") && $("#sy-lang").value) || learnLang();
  const phrasesText = (document.getElementById("sy-phrases") && document.getElementById("sy-phrases").value) || "";
  if (!url) return toast("쇼츠 주소를 입력해주세요");
  if (!text.trim()) return toast("학습 언어 스크립트를 입력해주세요");
  const af = $("#ad-file");
  if (!(af && af.files && af.files[0])) return toast("원본 음성 파일을 선택해주세요");
  $("#sheet-add").hidden = true;
  if (!window.LangclipSync) return toast("싱크 모듈을 불러오지 못했습니다");
  await window.LangclipSync.start({ url, title, titleKo, published, text, lang, phrasesText });
}

/* ================= 이벤트 ================= */
function bind() {
  $$(".tab[data-tab]").forEach((t) => { t.onclick = () => show(t.dataset.tab); });
  $("#tab-add").onclick = openAdd;
  $$("[data-close]").forEach((el) => (el.onclick = () => { el.closest(".sheet-wrap").hidden = true; }));

  $("#btn-mode-sub").onclick = openAddSub;
  $("#btn-mode-ts").onclick = openAddTs;
  $("#btn-save-ts").onclick = saveTsVideo;
  $("#btn-sync-start").onclick = startSyncFromAdd;
  $("#btn-save-blocks").onclick = saveBlocks;
  const obCta = $("#ob-cta");
  if (obCta) obCta.onclick = obNext;
  const obSkipBtn = $("#ob-skip");
  if (obSkipBtn) obSkipBtn.onclick = obSkip;
  const bHeadSet = $("#btn-head-settings");
  if (bHeadSet) bHeadSet.onclick = () => show("s-settings");
  const bSetBack = $("#btn-set-back");
  if (bSetBack) bSetBack.onclick = () => show("s-home");
  $$(".rk-tab").forEach((el) => {
    el.onclick = () => { RK.tab = el.dataset.rk || "stars"; renderRanking(); };
  });
  $("#sy-url").addEventListener("input", () => onUrlInput(fetchTitle, "#sy-url"));
  $("#sy-url").addEventListener("blur", fetchTitle);
  $("#sy-url").addEventListener("paste", () => setTimeout(() => onUrlInput(fetchTitle, "#sy-url"), 60));
  $("#ts-url").addEventListener("input", () => onUrlInput(fetchTsTitle, "#ts-url"));
  $("#ts-url").addEventListener("blur", fetchTsTitle);
  $("#ts-url").addEventListener("paste", () => setTimeout(() => onUrlInput(fetchTsTitle, "#ts-url"), 60));

  const bSort = $("#btn-list-sort");
  if (bSort) bSort.onclick = openSortSheet;
  $$("#sort-list .sort-opt").forEach((b) => {
    b.onclick = () => {
      setListSort(b.dataset.sort);
      const sh = $("#sheet-sort"); if (sh) sh.hidden = true;
      renderVideos();
    };
  });
  const bHelp = $("#dk-help-btn");
  if (bHelp) bHelp.onclick = openVocabGuide;
  const vgOk = $("#vg-ok");
  if (vgOk) vgOk.onclick = closeVocabGuide;
  const vgBg = $("#vg-bg");
  if (vgBg) vgBg.onclick = closeVocabGuide;
  window.addEventListener("resize", fitVideoTitles);
  const bStart = $("#btn-start");
  if (bStart) bStart.onclick = () => {
    const f = S.progress && S.progress.focus;
    if (!f) return;
    jumpTo(f.id, 0);
  };
  $("#note-more").onclick = () => show("s-notes");
  $("#wp-book").onclick = toggleWordStar;
  const sq = $("#scr-q");
  if (sq) sq.oninput = () => { SCR.q = sq.value; renderScript(); };
  const se = $("#scr-edit");
  if (se) se.onclick = () => {
    if (!S.admin) return;
    SCR.edit = !SCR.edit;
    renderScript();
  };
  document.addEventListener("pointerdown", (e) => {
    const pop = $("#word-pop");
    if (!pop || pop.hidden) return;
    if (pop.contains(e.target)) return;
    if (e.target.closest && e.target.closest("#sub-en .w")) return;
    closeWord();
  }, true);

  if ($("#goals")) {
    $$(".goal").forEach((g) => {
      g.onclick = () => {
        const k = g.dataset.goal || "";
        S.goalSel = S.goalSel === k ? "" : k;
        paintGoals();
      };
    });
    const gn = $("#goal-note");
    if (gn) gn.onclick = () => { S.goalSel = ""; paintGoals(); };
  }
  const bCta = $("#cele-cta");
  if (bCta) bCta.onclick = () => { $("#cele").hidden = true; };
  bindStudyTimer();
  bindScrub();
  $$("#sheet-test [data-mode]").forEach((b) => {
    b.onclick = () => openTestStartPop(b.dataset.mode);
  });
  const bNext = $("#vf-next");
  if (bNext) bNext.onclick = () => tqNext();
  const bPh = $("#btn-phrase");
  if (bPh) bPh.onclick = () => { try { openPhraseSheet(); } catch (e) { toast("열지 못했습니다: " + e.message, 3000); } };
  const bPhs = $("#ph-save");
  if (bPhs) bPhs.onclick = savePhraseNow;
  const bAllDk = $("#dk-all");
  if (bAllDk) bAllDk.onclick = () => { if (!DK.due) return; startStudy(DK.cards.filter((c) => c.is_due)); };
  const bDkBack = $("#dk-back");
  if (bDkBack) bDkBack.onclick = () => { refreshReview(); show("s-notes"); };
  const bAkX = $("#ak-x");
  if (bAkX) bAkX.onclick = () => { AK.q = []; refreshReview(); show(DK.vid ? "s-deck" : "s-notes"); };
  const bAkFlip = $("#ak-flip");
  if (bAkFlip) bAkFlip.onclick = akFlip;
  const bAkSnd = $("#ak-snd");
  if (bAkSnd) bAkSnd.onclick = () => akAudio(AK.q[AK.i]);
  $$("#ak-grades [data-g]").forEach((b) => { b.onclick = () => akGrade(+b.dataset.g); });
  const akCard = $("#ak-card");
  if (akCard) akCard.onclick = (e) => {
    if (e.target.closest("#ak-hint") || e.target.closest("#ak-hintbox")) return;
    if (!AK.flip && !AK.q[AK.i]) return;
    if (!AK.flip) akFlip();
  };
  const bCd = null;
  const bFl = null;
  const bNudge = $("#btn-nudge");
  if (bNudge) bNudge.onclick = () => {
    if (!S.cur) return toast("먼저 영상을 열어주세요");
    if (!window.LangclipSync || !window.LangclipSync.resync) return toast("싱크 모듈을 불러오지 못했습니다");
    try { pausePlayer(); } catch (e) {}
    try { window.LangclipSync.resync({ video: S.cur }); } catch (e) { toast("열지 못했습니다: " + e.message, 3200); }
  };
  $$("#segadj .mode").forEach((b) => {
    b.onclick = () => nudgeMode(b.dataset.mode);
  });
  const bAll = $("#segadj-all");
  if (bAll) bAll.onclick = () => {
    if (NUDGE.mode !== "seg") return;
    NUDGE.all = !NUDGE.all;
    bAll.classList.toggle("on", NUDGE.all);
    nudgeLabel();
  };
  $$("#segadj [data-nudge]").forEach((b) => {
    b.onclick = () => nudgeBy(Number(b.dataset.nudge) || 0);
  });
  $("#btn-back").onclick = () => {
    if (SH.phase !== "idle") {
      closeWave();
      return;
    }
    pausePlayer(); stopTick(); show("s-home");
  };
  const vstage = $("#vstage");
  const vtap = $("#vtap");
  if (vtap) vtap.onclick = null;
  if (vstage) {
    let p0 = null;
    let lastSwipeAt = 0;
    vstage.addEventListener("pointerdown", (e) => {
      if (SH.phase !== "idle") { p0 = null; return; }
      if (e.target.closest(".vtop, .vrail, .vprog, .gbar, .wave, .countdown, #word-pop, button")) {
        p0 = null;
        return;
      }
      p0 = {
        x: e.clientX,
        y: e.clientY,
        ms: Date.now(),
        onVtap: !!(vtap && (e.target === vtap || e.target.closest("#vtap"))),
      };
    });
    vstage.addEventListener("pointerup", (e) => {
      const s0 = p0; p0 = null;
      if (!s0 || SH.phase !== "idle") return;
      const dx = e.clientX - s0.x, dy = e.clientY - s0.y;
      const ms = Date.now() - s0.ms;
      if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.3 && ms < 900) {
        lastSwipeAt = Date.now();
        slideTo(dx > 0 ? -1 : 1);
        return;
      }
      if (Math.abs(dy) >= 54 && Math.abs(dy) > Math.abs(dx) * 1.25 && ms < 900) {
        if (!hasOpenOverlay()) {
          const wp = document.getElementById("word-pop");
          if (!wp || wp.hidden) {
            lastSwipeAt = Date.now();
            if (typeof swipeVideo === "function") swipeVideo(dy < 0 ? 1 : -1);
          }
        }
        return;
      }
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && ms < 500 && s0.onVtap) togglePlay();
    });
    vstage.addEventListener("pointercancel", () => { p0 = null; });
    vstage.addEventListener("click", (e) => {
      if (Date.now() - lastSwipeAt < 320) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);
  }
  $("#btn-sub").onclick = cycleSub;
  $("#btn-repeat").onclick = toggleRepeat;
  const bSpd = document.getElementById("btn-speed");
  if (bSpd) bSpd.onclick = cyclePlayRate;
  $("#btn-shadow").onclick = onShadowBtn;
  $("#wv-skip").onclick = endListen;

  $("#btn-retry").onclick = () => {
    stopMix();
    closeWave(true);
    show("s-play");
    startTick();
    selectSeg(S.idx, true);
    SH.skipListen = true;
    setTimeout(() => startShadow(), 180);
  };
  $("#btn-result-close").onclick = () => {
    stopMix(); closeWave(true); show("s-play"); startTick();
    if (typeof resumeAfterShadow === "function") resumeAfterShadow();
    if (S.pendDone) { S.pendDone = false; setTimeout(showDone, 240); }
  };
  $("#wv-cancel").onclick = cancelShadow;
  $("#btn-verify-close").onclick = () => exitVerify(true);
  const vfs = $("#vf-submit");
  if (vfs) vfs.onclick = submitRecall;


  const bAsv = $("#au-save");
  if (bAsv) bAsv.onclick = saveAudio;

  $("#w-save").onclick = saveWordMeaning;
  $("#w-book").onclick = toggleWordBook;
  bindMainTabSwipe();

  document.addEventListener("keydown", (e) => {
    const isSpace = e.key === " " || e.code === "Space";
    const isEnter = e.key === "Enter";
    const inField = e.target && e.target.matches && e.target.matches("input,textarea,select,[contenteditable]");
    if ((isSpace || isEnter) && !e.repeat && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const sy = $("#s-sync");
      if (sy && sy.classList.contains("is-active")) return;
      const tc = $("#tcele");
      if (tc && !tc.hidden) { e.preventDefault(); $("#tcele-cta").click(); return; }
      const ce = $("#cele");
      if (isSpace && ce && !ce.hidden) { e.preventDefault(); $("#cele-cta").click(); return; }
      const vg = $("#vocab-guide");
      if (isSpace && vg && !vg.hidden) { e.preventDefault(); closeVocabGuide(); return; }
      const mg = $("#map-guide");
      if (isSpace && mg && !mg.hidden) { e.preventDefault(); if (window.LCWorld) window.LCWorld.closeGuide(); return; }
      const ob = $("#ob");
      if (isSpace && ob && !ob.hidden) { e.preventDefault(); $("#ob-cta").click(); return; }
      const ag = $("#auth-gate");
      if ((ag && !ag.hidden) || document.querySelector(".sheet-wrap:not([hidden])")) return;
      const tp = document.getElementById("test-pop");
      if (isSpace && tp && !tp.hidden) { e.preventDefault(); const okb = document.getElementById("tpop-ok"); if (okb) okb.click(); return; }
      if ($("#s-verify").classList.contains("is-active")) {
        if (TQ.on && TQ.phase === "check") {
          e.preventDefault();
          if (Date.now() - (TQ.checkedAt || 0) < 200) return;
          tqNext();
          return;
        }
        if (TQ.on && TQ.phase === "q") {
          if (isEnter && !e.shiftKey) { e.preventDefault(); tqCheck(); return; }
          if (isSpace && !(inField && !e.target.disabled)) { e.preventDefault(); tqCheck(); return; }
        }
      }
      if (isSpace && $("#s-study").classList.contains("is-active")) {
        if (!AK.flip) { e.preventDefault(); akFlip(); return; }
      }
    }
    if (e.key === "Escape") {
      const vg = $("#vocab-guide");
      if (vg && !vg.hidden) { e.preventDefault(); closeVocabGuide(); return; }
      const mg = $("#map-guide");
      if (mg && !mg.hidden) { e.preventDefault(); if (window.LCWorld) window.LCWorld.closeGuide(); return; }
      const ob = $("#ob");
      if (ob && !ob.hidden && OB.tour) { e.preventDefault(); obClose(); return; }
    }
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "ArrowDown") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (inField) return;
      if ($("#s-map") && $("#s-map").classList.contains("is-active")) {
        if (window.LCWorld && window.LCWorld.handleArrow(e.key)) e.preventDefault();
        return;
      }
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const ob = $("#ob");
        if (ob && !ob.hidden) {
          e.preventDefault();
          const nextIdx = e.key === "ArrowRight" ? OB.i + 1 : OB.i - 1;
          if (nextIdx >= 0 && nextIdx < OB.n) obGo(nextIdx);
          return;
        }
        if ($("#s-play").classList.contains("is-active")) {
          e.preventDefault();
          step(e.key === "ArrowRight" ? 1 : -1);
          return;
        }
        if (!hasOpenOverlay()) {
          const act = document.querySelector(".screen.is-active");
          const curIdx = act ? MAIN_TABS.indexOf(act.id) : -1;
          if (curIdx >= 0) {
            const nextIdx = e.key === "ArrowRight" ? curIdx + 1 : curIdx - 1;
            if (nextIdx >= 0 && nextIdx < MAIN_TABS.length) {
              e.preventDefault();
              switchMainTab(MAIN_TABS[nextIdx], e.key === "ArrowLeft");
            }
            return;
          }
        }
        return;
      }
      if ($("#s-play").classList.contains("is-active") && SH.phase === "idle" && !hasOpenOverlay()) {
        e.preventDefault();
        if (typeof swipeVideo === "function") swipeVideo(e.key === "ArrowDown" ? 1 : -1);
      }
      return;
    }
    if (!$("#s-play").classList.contains("is-active")) return;
    if (inField) return;
    if (isSpace) { e.preventDefault(); togglePlay(); }
  });
}

const PLAY_RATES = [1, 0.75, 0.5, 1.25];
function applyPlayRate(r) {
  const rate = PLAY_RATES.includes(r) ? r : 1;
  S.rate = rate;
  try {
    if (S.player && S.ready && typeof S.player.setPlaybackRate === "function") {
      S.player.setPlaybackRate(rate);
    }
  } catch {}
  const val = document.getElementById("speed-val");
  if (val) val.textContent = rate === 1 ? "1.0x" : rate + "x";
  const btn = document.getElementById("btn-speed");
  if (btn) btn.classList.toggle("on", rate !== 1);
}
window.applyPlayRate = applyPlayRate;

function cyclePlayRate() {
  const cur = PLAY_RATES.indexOf(S.rate);
  const next = PLAY_RATES[(cur + 1) % PLAY_RATES.length];
  applyPlayRate(next);
}

/* ================= 랭킹 ================= */
const RK = { tab: "stars", data: null };

function rkBadgeHtml(rank) {
  if (rank >= 1 && rank <= 3) {
    const fill = rank === 1 ? "#F5B301" : (rank === 2 ? "#94A3B8" : "#CD7F32");
    return `<span class="rk-badge"><svg class="rk-crown" viewBox="0 0 28 22" aria-hidden="true"><path d="M3.5 19.5L2 6.5l6.8 5.2L14 4l5.2 7.7L26 6.5l-1.5 13z" fill="${fill}" stroke="${fill}" stroke-width="1.5" stroke-linejoin="round"/><text x="14" y="16.8" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="800">${rank}</text></svg></span>`;
  }
  return `<span class="rk-badge"><span class="rk-num">${rank}</span></span>`;
}

function renderRanking() {
  const data = RK.data || {};
  $$(".rk-tab").forEach((el) => el.classList.toggle("is-on", el.dataset.rk === RK.tab));
  const list = document.getElementById("rk-list");
  const upd = document.getElementById("rk-updated");
  const bar = document.getElementById("rk-me-bar");
  const rows = (RK.tab === "streak" ? data.streak : (data.stars || data.medals)) || [];
  const unit = RK.tab === "streak" ? "일" : "개";

  if (list) {
    list.innerHTML = rows.length
      ? rows.map((r) => `<div class="rk-row${r.me ? " me" : ""}">${rkBadgeHtml(r.rank)}<span class="rk-id">${esc(r.id)}</span><span class="rk-val">${r.value}${unit}</span></div>`).join("")
      : `<div class="rk-empty">아직 등록된 계정이 없습니다</div>`;
  }
  if (upd) upd.textContent = "랭킹은 매일 자정 업데이트 됩니다.";
  if (bar) {
    const mine = data.me && data.me[RK.tab];
    if (mine) {
      bar.hidden = false;
      bar.innerHTML = `${rkBadgeHtml(mine.rank)}<span class="rk-id">${esc(data.me.id)}</span><span class="rk-val">${mine.value}${unit}</span>`;
      bar.onclick = () => {
        const target = document.querySelector("#rk-list .rk-row.me");
        if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
      };
    } else {
      bar.hidden = true;
      bar.innerHTML = "";
    }
  }
}

async function loadRanking() {
  try {
    RK.data = await api("/api/ranking");
    renderRanking();
  } catch (e) {
    toast("랭킹을 불러오지 못했습니다", 2600);
  }
}

const MAIN_TABS = ["s-home", "s-list", "s-map", "s-notes", "s-rank"];
function hasOpenOverlay() {
  const pg = $("#pass-gate"), ag = $("#auth-gate"), ob = $("#ob"), ce = $("#cele"), tc = $("#tcele"),
    tp = document.getElementById("test-pop"), vg = document.getElementById("vocab-guide");
  return (pg && !pg.hidden) || (ag && !ag.hidden) || (ob && !ob.hidden) || (ce && !ce.hidden) || (tc && !tc.hidden)
    || (tp && !tp.hidden) || (vg && !vg.hidden)
    || (window.LCWorld && window.LCWorld.hasOverlay())
    || !!document.querySelector(".sheet-wrap:not([hidden])");
}
function switchMainTab(id, back) {
  const next = $("#" + id);
  if (next) {
    if (back) {
      next.classList.add("from-left");
      void next.offsetWidth;
    } else {
      next.classList.remove("from-left");
    }
  }
  show(id);
  if (back && next) setTimeout(() => next.classList.remove("from-left"), 320);
}
function bindMainTabSwipe() {
  const host = $(".screens");
  if (!host || host._tabSwipe) return;
  host._tabSwipe = true;
  let st = null;
  let lastSwipeAt = 0;
  const finish = (x, y) => {
    const s0 = st; st = null;
    if (!s0) return;
    const dx = x - s0.x;
    const dy = y - s0.y;
    const ms = Date.now() - s0.ms;
    if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.25 || ms > 900) return;
    const nextIdx = dx < 0 ? s0.idx + 1 : s0.idx - 1;
    if (nextIdx < 0 || nextIdx >= MAIN_TABS.length) return;
    lastSwipeAt = Date.now();
    switchMainTab(MAIN_TABS[nextIdx], dx > 0);
  };
  host.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) { st = null; return; }
    if (!e.isPrimary) { st = null; return; }
    const act = document.querySelector(".screen.is-active");
    if (!act) { st = null; return; }
    const idx = MAIN_TABS.indexOf(act.id);
    if (idx < 0 || act.id === "s-map") { st = null; return; }
    if (hasOpenOverlay()) { st = null; return; }
    const t = e.target;
    if (t && t.closest && t.closest("input,textarea,select,[contenteditable]")) { st = null; return; }
    st = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, ms: Date.now(), idx };
  });
  host.addEventListener("pointermove", (e) => {
    if (!st || e.pointerId !== st.id) return;
    st.lx = e.clientX;
    st.ly = e.clientY;
  });
  host.addEventListener("pointerup", (e) => {
    if (!st || e.pointerId !== st.id) return;
    finish(e.clientX, e.clientY);
  });
  host.addEventListener("pointercancel", (e) => {
    if (!st || e.pointerId !== st.id) return;
    finish(e.lx, e.ly);
  });
  host.addEventListener("click", (e) => {
    if (Date.now() - lastSwipeAt < 320) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
}

/* ================= 추가 화면: 원본 음성 ================= */
function resetAddAudio() {
  const f = $("#ad-file"); if (f) f.value = "";
}

async function attachAudioFile(vid, fileSel = "#ad-file", titleSel = "#sy-title") {
  if (!vid) return;
  const f = $(fileSel);
  const file = f && f.files && f.files[0];
  if (!file) throw new Error("음성 파일을 선택해주세요");
  const fd = new FormData();
  fd.append("file", file, file.name);
  fd.append("title", (($(titleSel) && $(titleSel).value.trim()) || file.name).slice(0, 80));
  fd.append("offset", "0");
  fd.append("source", "owned");
  fd.append("license", "추가 화면에서 등록");
  const au = await api("/api/audios", { method: "POST", body: fd });
  await jsonPost(`/api/videos/${vid}/link-audio`, {
    audio_id: au.id, offset: 0,
  });
  if (f) f.value = "";
  toast("원본 음성을 연결했습니다", 3200);
}

async function attachAddAudio(vid) {
  return attachAudioFile(vid, "#ad-file", "#sy-title");
}
window.attachAddAudio = attachAddAudio;


/* ================= v8.4 · 3단계 테스트 ================= */
const TQ = { on: false, mode: "beginner", idx: 0, phase: "q", res: [], item: null, n: 0, revealed: false, warnTimer: 0, timer: 0, endAt: 0, timedOut: false, checkedAt: 0 };
const TQ_NAME = { beginner: "초급 테스트", inter: "중급 테스트", recall: "고급 테스트" };
const TQ_LIMIT_MIN = { beginner: 5, inter: 10, recall: 15 };
const TQ_PASS = 80;

function fmtTimer(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function stopTestTimer() {
  if (TQ.timer) { clearInterval(TQ.timer); TQ.timer = 0; }
  const prog = document.getElementById("vf-prog");
  if (prog) prog.classList.remove("low");
}

function openConfirmPop({ html, okText, cancelText, onOk }) {
  const pop = document.getElementById("test-pop");
  if (!pop) return onOk && onOk();
  const msg = document.getElementById("tpop-msg");
  const lim = document.getElementById("tpop-limit");
  const cancel = document.getElementById("tpop-cancel");
  const ok = document.getElementById("tpop-ok");
  const acts = document.getElementById("tpop-acts");
  const bg = document.getElementById("tpop-bg");
  pop.dataset.kind = "confirm";
  if (msg) msg.innerHTML = html || "";
  if (lim) lim.hidden = true;
  if (acts) acts.classList.remove("single");
  if (cancel) { cancel.hidden = false; cancel.textContent = cancelText || "취소"; cancel.onclick = () => { pop.hidden = true; }; }
  if (bg) bg.onclick = () => { pop.hidden = true; };
  if (ok) { ok.textContent = okText || "확인"; ok.onclick = () => { pop.hidden = true; if (onOk) onOk(); }; }
  pop.hidden = false;
}

function openTestStartPop(mode) {
  const sh = $("#sheet-test");
  if (sh) sh.hidden = true;
  const pop = document.getElementById("test-pop");
  if (!pop) return beginTest(mode);
  const msg = document.getElementById("tpop-msg");
  const lim = document.getElementById("tpop-limit");
  const cancel = document.getElementById("tpop-cancel");
  const ok = document.getElementById("tpop-ok");
  const acts = document.getElementById("tpop-acts");
  const bg = document.getElementById("tpop-bg");
  const mins = TQ_LIMIT_MIN[mode] || 5;
  pop.dataset.kind = "start";
  if (msg) msg.innerHTML = '평가 중 화면을 이동하시면 취소될 수 있습니다.<br />평가를 원하시면 <b>[평가 시작]</b>을 눌러주세요.';
  if (lim) { lim.hidden = false; lim.textContent = `제한 시간 : ${mins}분`; }
  if (acts) acts.classList.remove("single");
  if (cancel) { cancel.hidden = false; cancel.onclick = () => { pop.hidden = true; }; }
  if (bg) bg.onclick = () => { pop.hidden = true; };
  if (ok) { ok.textContent = "평가 시작"; ok.onclick = () => { pop.hidden = true; beginTest(mode); }; }
  pop.hidden = false;
}

function openTestTimeoutPop(onConfirm) {
  const pop = document.getElementById("test-pop");
  if (!pop) return onConfirm();
  const msg = document.getElementById("tpop-msg");
  const lim = document.getElementById("tpop-limit");
  const cancel = document.getElementById("tpop-cancel");
  const ok = document.getElementById("tpop-ok");
  const acts = document.getElementById("tpop-acts");
  const bg = document.getElementById("tpop-bg");
  pop.dataset.kind = "timeout";
  if (msg) msg.textContent = "제한시간이 종료되었습니다.";
  if (lim) lim.hidden = true;
  if (acts) acts.classList.add("single");
  if (cancel) cancel.hidden = true;
  if (bg) bg.onclick = null;
  if (ok) { ok.textContent = "확인"; ok.onclick = () => { pop.hidden = true; onConfirm(); }; }
  pop.hidden = false;
}

function finishOnTimeout() {
  if (!S.cur || !S.cur.segs) return;
  if (TQ.on) {
    if (TQ.mode === "recall") {
      if (TQ.phase === "q") {
        const inp = document.getElementById("tq-full");
        const val = ((inp && inp.value) || (TQ.item && TQ.item.val) || "").trim();
        VF.typed[TQ.idx] = val;
      }
      TQ.phase = "done";
      const feed = $("#vf-feed"); if (feed) feed.hidden = true;
      const foot = $("#vf-foot"); if (foot) foot.hidden = true;
      const gz = $("#vfgauge"); if (gz) gz.hidden = true;
      VF.stage = "recall";
      submitVerify();
      return;
    }
    if (TQ.phase === "q" && TQ.item) {
      const body = $("#vf-body");
      const seg = S.cur.segs[TQ.idx] || {};
      let ok = true;
      const blankRes = {};
      if (TQ.mode === "beginner") {
        TQ.item.blanks.forEach((j) => {
          const a = TQ.item.ans[j];
          const hit = !!(a && tqNorm(a.w) === tqNorm(TQ.item.toks[j]));
          blankRes[j] = { ok: hit, typed: a ? a.w : "" };
          if (!hit) ok = false;
        });
      } else {
        TQ.item.blanks.forEach((j) => {
          const el = body && body.querySelector(`.tq-bl[data-b="${j}"]`);
          const v = ((el && el.value) || TQ.item.vals[j] || "").trim();
          const hit = !!v && tqNorm(v) === tqNorm(TQ.item.toks[j]);
          blankRes[j] = { ok: hit, typed: v };
          if (!hit) ok = false;
        });
      }
      TQ.res.push({
        i: TQ.idx,
        ok,
        ko: seg.ko || "",
        en: seg.en || seg.text || "",
        toks: TQ.item.toks.slice(),
        blankRes,
      });
    }
    const segs = S.cur.segs || [];
    for (let k = TQ.res.length; k < TQ.n; k++) {
      const seg = segs[k] || {};
      const it = tqBuild(TQ.mode, k);
      const blankRes = {};
      it.blanks.forEach((j) => { blankRes[j] = { ok: false, typed: "" }; });
      TQ.res.push({
        i: k,
        ok: false,
        ko: seg.ko || "",
        en: seg.en || seg.text || "",
        toks: it.toks.slice(),
        blankRes,
      });
    }
    tqResult();
    return;
  }
  $$("#vf-body .vf-in").forEach((el) => { VF.typed[el.dataset.i] = el.value; });
  submitVerify();
}

function onTestTimeout() {
  if (TQ.timedOut) return;
  const scr = document.getElementById("s-verify");
  if (!scr || !scr.classList.contains("is-active")) { stopTestTimer(); return; }
  if (TQ.phase === "done" || VF.stage === "done") { stopTestTimer(); return; }
  TQ.timedOut = true;
  stopTestTimer();
  const prog = document.getElementById("vf-prog");
  if (prog) { prog.textContent = "00:00"; prog.classList.add("low"); }
  $$("#vf-body input, #vf-body textarea, #vf-body button, #vf-foot button, #vf-feed button").forEach((el) => {
    el.disabled = true;
  });
  openTestTimeoutPop(() => finishOnTimeout());
}

function startTestTimer(mode) {
  stopTestTimer();
  TQ.timedOut = false;
  const totalSec = (TQ_LIMIT_MIN[mode] || 5) * 60;
  TQ.endAt = Date.now() + totalSec * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((TQ.endAt - Date.now()) / 1000));
    const prog = document.getElementById("vf-prog");
    if (prog) {
      prog.textContent = fmtTimer(left);
      prog.classList.toggle("low", left <= 60);
    }
    if (left <= 0) onTestTimeout();
  };
  tick();
  TQ.timer = setInterval(tick, 250);
}

function tqNorm(w) {
  let s = String(w || "").toLowerCase()
    .replace(/[.,!?;:"'\u2019\u201c\u201d\u00bf\u00a1()\[\]]/g, "").trim();
  if (S.cur && (S.cur.lang || "en") !== "en") {
    s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  return s;
}
function tqTokens(s) {
  const raw = String((s && (s.en || s.text)) || "").trim();
  return raw ? raw.split(/\s+/).filter(Boolean) : [];
}
function tqSplitTok(raw) {
  const s = String(raw || "");
  const m = s.match(/^([.,!?;:"'\u2018\u2019\u201c\u201d\u00bf\u00a1()\[\]\u00ab\u00bb\u2014\-]*)(.*?)([.,!?;:"'\u2018\u2019\u201c\u201d\u00bf\u00a1()\[\]\u00ab\u00bb\u2014\u2026\-]*)$/);
  if (!m || !m[2]) return { pre: "", core: s, post: "" };
  return { pre: m[1], core: m[2], post: m[3] };
}
function tqCapFirst(w) {
  const s = String(w || "");
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}
function tqIsSentenceStart(toks, j) {
  if (j === 0) return true;
  return j > 0 && /[.!?]["'\u201d\u2019)\]]*$/.test(String(toks[j - 1] || ""));
}
function tqShuffle(a) {
  const x = a.slice();
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = x[i]; x[i] = x[j]; x[j] = t;
  }
  return x;
}
function tqRec() {
  try { return JSON.parse(localStorage.getItem(acctPrefix() + "lc_test_" + ((S.cur && S.cur.id) || "")) || "{}") || {}; }
  catch (e) { return {}; }
}
function tqSave(mode, pct) {
  if (!S.cur) return 0;
  const r = tqRec();
  r[mode] = Math.max(r[mode] || 0, pct);
  try { localStorage.setItem(acctPrefix() + "lc_test_" + S.cur.id, JSON.stringify(r)); } catch (e) {}
  return r[mode];
}

/* 빈칸 개수 : 기본 3개, 길면 최대 5개 */
function tqBlankCount(n) {
  const k = n <= 5 ? 2 : n <= 8 ? 3 : n <= 12 ? 4 : 5;
  return Math.max(1, Math.min(k, n - 1));
}

function tqPickBlanks(toks, k) {
  const cand = [];
  toks.forEach((t, j) => { if (tqNorm(t).length >= 2) cand.push(j); });
  const pool = cand.length >= k ? cand : toks.map((t, j) => j);
  return tqShuffle(pool).slice(0, k).sort((a, b) => a - b);
}

function tqOpenSheet() {
  if (!S.cur) return;
  const rec = tqRec();
  $$("#sheet-test [data-best]").forEach((el) => {
    const v = rec[el.dataset.best];
    el.textContent = v ? v + "점" : "";
    el.classList.toggle("ok", !!v && v >= TQ_PASS);
  });
  const box = $("#sheet-test");
  if (!box) return beginTest("recall");
  box.hidden = false;
}

function tqBuild(mode, i) {
  const seg = S.cur.segs[i] || {};
  const toks = tqTokens(seg);
  const key = tqNorm(toks.join(" "));
  if (mode === "recall") {
    return { toks, key, val: "", missSet: new Set() };
  }
  const n = toks.length;
  const k = tqBlankCount(n);
  const blanks = tqPickBlanks(toks, k);
  if (mode === "beginner") {
    const bset = new Set(blanks);
    const used = new Set(blanks.map((j) => tqNorm(toks[j])));
    const pool = [];
    toks.forEach((t, j) => {
      const core = tqSplitTok(t).core;
      const x = tqNorm(core);
      if (!bset.has(j) && x.length > 1 && !used.has(x)) { used.add(x); pool.push(core.toLowerCase()); }
    });
    S.cur.segs.forEach((x, kk) => {
      if (kk === i) return;
      tqTokens(x).forEach((t) => {
        const core = tqSplitTok(t).core;
        const v = tqNorm(core);
        if (v && v.length > 1 && !used.has(v)) { used.add(v); pool.push(core.toLowerCase()); }
      });
    });
    const nEx = Math.min(2, Math.max(1, 3 - Math.floor(blanks.length / 2)));
    const bank = blanks.map((j) => tqSplitTok(toks[j]).core.toLowerCase())
      .concat(tqShuffle(pool).slice(0, nEx))
      .map((w, idx) => ({ id: "b" + idx, w, used: false }));
    return { toks, key, blanks, bank: tqShuffle(bank), ans: {} };
  }
  return { toks, key, blanks, vals: {}, hinted: {} };
}

function beginTest(mode) {
  if (!S.cur || !S.cur.segs || !S.cur.segs.length) return toast("문장이 없습니다");
  const sh = $("#sheet-test"); if (sh) sh.hidden = true;
  const shs = $("#sheet-script"); if (shs) shs.hidden = true;
  if (SH.phase !== "idle") { try { closeWave(true); } catch (e) {} }
  TQ.on = true;
  TQ.mode = mode; TQ.idx = 0; TQ.phase = "q"; TQ.res = [];
  TQ.n = S.cur.segs.length; TQ.revealed = false;
  TQ.item = tqBuild(mode, 0);
  tqClearWarn();
  const vbD = $(".vbottom"); if (vbD) vbD.classList.remove("done");
  S.doneShown = false;
  VF.on = false; VF.stage = "recall"; VF.typed = {}; VF.n = TQ.n;
  VF.mode = mode;
  document.body.classList.add("vf-focus");
  stopTick(); pausePlayer();
  show("s-verify");
  const feed = $("#vf-feed"); if (feed) feed.hidden = true;
  const tc = $("#tcele"); if (tc) tc.hidden = true;
  $("#vf-title").textContent = TQ_NAME[mode];
  $("#vf-foot").hidden = false;
  const g0 = $("#vfgauge"); if (g0) g0.hidden = false;
  startTestTimer(mode);
  renderTq();
}

function tqBeginnerHtml(seg, it) {
  const bset = new Set(it.blanks);
  const parts = it.toks.map((t, j) => {
    if (!bset.has(j)) return `<span>${esc(t)}</span>`;
    const sp = tqSplitTok(t);
    const w = it.ans[j];
    const disp = w ? (tqIsSentenceStart(it.toks, j) ? tqCapFirst(w.w) : w.w) : "";
    const a = tqNorm(sp.core);
    const wid = Math.min(14, Math.max(3, a.length)) * 0.62 + 1.5;
    return `<span class="tq-bw">${sp.pre ? `<span class="tq-p">${esc(sp.pre)}</span>` : ""}<button type="button" class="tq-blnk${w ? " on" : ""}" data-a="${j}" style="width:${wid}em">${esc(disp)}</button>${sp.post ? `<span class="tq-p">${esc(sp.post)}</span>` : ""}</span>`;
  }).join(" ");
  const bank = it.bank.map((b) => b.used
    ? `<span class="tq-tile gone">${esc(b.w)}</span>`
    : `<button class="tq-tile" data-t="${b.id}">${esc(b.w)}</button>`).join("");
  return `<div class="tq-ko">${esc(seg.ko || "빈칸에 들어갈 단어를 고르세요")}</div>
    <div class="tq-en" id="tq-en">${parts}</div>
    <div class="tq-bank" id="tq-bank">${bank}</div>`;
}

function tqInterHtml(seg, it) {
  const bset = new Set(it.blanks);
  const parts = it.toks.map((t, j) => {
    if (!bset.has(j)) return `<span>${esc(t)}</span>`;
    const sp = tqSplitTok(t);
    const a = tqNorm(sp.core);
    const w = Math.min(14, Math.max(3, a.length)) * 0.62 + 1.7;
    const ph = it.hinted[j] ? esc(sp.core.slice(0, 1)) + "_".repeat(Math.max(1, Math.min(12, a.length - 1))) : "";
    return `<span class="tq-bw">${sp.pre ? `<span class="tq-p">${esc(sp.pre)}</span>` : ""}<input class="tq-bl" data-b="${j}" style="width:${w}em" placeholder="${ph}" autocapitalize="off" autocomplete="off" spellcheck="false">${sp.post ? `<span class="tq-p">${esc(sp.post)}</span>` : ""}</span>`;
  }).join(" ");
  const allHinted = it.blanks.length > 0 && it.blanks.every((j) => it.hinted[j]);
  return `<div class="tq-ko">${esc(seg.ko || "빈칸을 채우세요")}</div>
    <div class="tq-en" id="tq-en">${parts}</div>
    ${allHinted ? "" : '<div class="tq-tools"><button class="tq-tool" id="tq-hint">힌트 보기</button></div>'}`;
}

function tqRecallHtml(seg, it) {
  const isEs = S.cur && (S.cur.lang || "en") === "es";
  return `<div class="tq-ko">${esc(seg.ko || "문장을 작성해 주세요")}</div>
    <textarea class="tq-full" id="tq-full" rows="3" autocapitalize="off" autocomplete="off" spellcheck="false"
      placeholder="${isEs ? "스페인어로 문장을 적어주세요" : "영어로 문장을 적어주세요"}">${esc(it.val || "")}</textarea>`;
}

function tqClearWarn() {
  if (TQ.warnTimer) { clearTimeout(TQ.warnTimer); TQ.warnTimer = 0; }
  const w = $("#tq-warn");
  if (w) w.classList.remove("show");
}

function tqShowWarn(msg) {
  const w = $("#tq-warn");
  if (!w) return;
  w.textContent = msg || "빈칸을 모두 채워주세요";
  w.classList.add("show");
  if (TQ.warnTimer) clearTimeout(TQ.warnTimer);
  TQ.warnTimer = setTimeout(() => {
    if (w) w.classList.remove("show");
    TQ.warnTimer = 0;
  }, 2200);
}

function renderTq() {
  tqClearWarn();
  const seg = S.cur.segs[TQ.idx] || {};
  const body = $("#vf-body");
  const feed = $("#vf-feed");
  if (feed) feed.hidden = true;
  const foot = $("#vf-foot"); if (foot) foot.hidden = false;
  const sub = $("#vf-submit");
  if (sub) { sub.disabled = false; sub.textContent = "확인"; sub.onclick = tqCheck; }
  $("#vf-title").textContent = TQ_NAME[TQ.mode];
  const seqEl = document.getElementById("vf-seq"); if (seqEl) seqEl.textContent = `${TQ.idx + 1}/${TQ.n}`;
  $("#tq-bar").style.width = (TQ.idx / TQ.n) * 100 + "%";
  const gg = $("#vfgauge"); if (gg) gg.hidden = false;
  body.innerHTML = TQ.mode === "beginner"
    ? tqBeginnerHtml(seg, TQ.item)
    : (TQ.mode === "inter" ? tqInterHtml(seg, TQ.item) : tqRecallHtml(seg, TQ.item));
  tqBindBody();
  body.scrollTop = 0;
  const f = body.querySelector(".tq-bl, #tq-full");
  if (f) setTimeout(() => { try { f.focus(); } catch (e) {} }, 80);
}

function tqRecallCompare(en, said) {
  const toks = tqTokens({ en });
  const aw = toks.map((t) => tqNorm(tqSplitTok(t).core)).filter(Boolean);
  const bw = String(said || "").trim().split(/\s+/).filter(Boolean)
    .map((t) => tqNorm(tqSplitTok(t).core)).filter(Boolean);
  if (!aw.length) return { ok: true, missSet: new Set() };
  const n = aw.length, m = bw.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = aw[i] === bw[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const matched = new Set();
  let i = 0, j = 0, extra = 0;
  while (i < n && j < m) {
    if (aw[i] === bw[j]) { matched.add(i); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else { extra++; j++; }
  }
  if (j < m) extra += m - j;
  const missSet = new Set();
  let wi = 0;
  toks.forEach((t, ti) => {
    const nw = tqNorm(tqSplitTok(t).core);
    if (!nw) return;
    if (!matched.has(wi)) missSet.add(ti);
    wi++;
  });
  return { ok: missSet.size === 0 && extra === 0, missSet };
}

function tqBindBody() {
  const body = $("#vf-body");
  if (!body) return;
  if (TQ.mode === "beginner") {
    body.querySelectorAll("#tq-bank [data-t]").forEach((el) => {
      el.onclick = () => {
        if (TQ.phase !== "q") return;
        const it = TQ.item;
        const tile = it.bank.find((b) => b.id === el.dataset.t);
        if (!tile || tile.used) return;
        const j = it.blanks.find((b) => !it.ans[b]);
        if (j == null) return;
        tile.used = true; it.ans[j] = tile;
        renderTq();
      };
    });
    body.querySelectorAll("#tq-en [data-a]").forEach((el) => {
      el.onclick = () => {
        if (TQ.phase !== "q") return;
        const it = TQ.item;
        const j = +el.dataset.a;
        const t = it.ans[j];
        if (!t) return;
        t.used = false; delete it.ans[j];
        renderTq();
      };
    });
    return;
  }
  if (TQ.mode === "recall") {
    const inp = $("#tq-full");
    if (inp) {
      inp.value = TQ.item.val || "";
      inp.oninput = () => {
        TQ.item.val = inp.value;
        if (inp.value.trim()) inp.classList.remove("req");
        tqClearWarn();
      };
      inp.onkeydown = (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault(); e.stopPropagation();
          if (TQ.phase === "check") tqNext(); else tqCheck();
        }
      };
    }
    return;
  }
  body.querySelectorAll(".tq-bl").forEach((el) => {
    el.value = TQ.item.vals[el.dataset.b] || "";
    el.oninput = () => {
      TQ.item.vals[el.dataset.b] = el.value;
      if (el.value.trim()) el.classList.remove("req");
      tqClearWarn();
    };
    el.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault(); e.stopPropagation();
        if (TQ.phase === "check") tqNext(); else tqCheck();
        return;
      }
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat || e.isComposing) return;
        if (TQ.phase === "check") {
          if (Date.now() - (TQ.checkedAt || 0) >= 200) tqNext();
          return;
        }
        TQ.item.vals[el.dataset.b] = el.value;
        if (!el.value.trim()) {
          tqCheck();
          return;
        }
        const inputs = Array.from(body.querySelectorAll(".tq-bl"));
        const curIdx = inputs.indexOf(el);
        const nextEmpty = inputs.slice(curIdx + 1).find((x) => !x.value.trim());
        if (nextEmpty) nextEmpty.focus();
        else tqCheck();
      }
    };
  });
  const h = $("#tq-hint");
  if (h) h.onclick = () => {
    if (TQ.phase !== "q") return;
    TQ.item.blanks.forEach((j) => { TQ.item.hinted[j] = true; });
    const keep = Object.assign({}, TQ.item.vals);
    renderTq();
    TQ.item.vals = keep;
    $("#vf-body").querySelectorAll(".tq-bl").forEach((el) => {
      el.value = keep[el.dataset.b] || "";
    });
  };
}

function tqCheck() {
  if (!TQ.on || !TQ.item) return;
  if (!TQ.on || TQ.phase !== "q") return;
  const body = $("#vf-body");
  if (TQ.mode === "recall") {
    const inp = body && body.querySelector("#tq-full");
    const val = ((inp && inp.value) || TQ.item.val || "").trim();
    if (!val) {
      if (inp) { inp.classList.add("req"); inp.focus(); }
      tqShowWarn("문장을 입력해 주세요");
      return;
    }
    tqClearWarn();
    TQ.item.val = val;
    VF.typed[TQ.idx] = val;
    const seg = S.cur.segs[TQ.idx] || {};
    const cmp = tqRecallCompare(seg.en || seg.text || "", val);
    TQ.item.missSet = cmp.missSet;
    TQ.phase = "check";
    TQ.checkedAt = Date.now();
    TQ.res.push({
      i: TQ.idx,
      ok: cmp.ok,
      ko: seg.ko || "",
      en: seg.en || seg.text || "",
      toks: TQ.item.toks.slice(),
      blankRes: null,
    });
    if (inp) {
      inp.disabled = true;
      inp.classList.remove("req");
      inp.classList.add(cmp.ok ? "ok" : "no");
    }
    $("#tq-bar").style.width = ((TQ.idx + 1) / TQ.n) * 100 + "%";
    const seqEl = document.getElementById("vf-seq"); if (seqEl) seqEl.textContent = `${TQ.idx + 1}/${TQ.n}`;
    showTqFeed(cmp.ok, seg);
    return;
  }
  const empty = TQ.mode === "beginner"
    ? TQ.item.blanks.filter((j) => !TQ.item.ans[j])
    : TQ.item.blanks.filter((j) => {
        const el = body && body.querySelector(`.tq-bl[data-b="${j}"]`);
        const v = ((el && el.value) || TQ.item.vals[j] || "").trim();
        return !v;
      });
  if (empty.length) {
    if (body) {
      body.querySelectorAll(".tq-blnk,.tq-bl").forEach((el) => el.classList.remove("req"));
      empty.forEach((j) => {
        const sel = TQ.mode === "beginner" ? `.tq-blnk[data-a="${j}"]` : `.tq-bl[data-b="${j}"]`;
        const el = body.querySelector(sel);
        if (el) el.classList.add("req");
      });
      if (TQ.mode !== "beginner") {
        const first = body.querySelector(`.tq-bl[data-b="${empty[0]}"]`);
        if (first) first.focus();
      }
    }
    tqShowWarn("빈칸을 모두 채워주세요");
    return;
  }
  tqClearWarn();
  const seg = S.cur.segs[TQ.idx] || {};
  let ok = true;
  const blankRes = {};
  if (TQ.mode === "beginner") {
    TQ.item.blanks.forEach((j) => {
      const a = TQ.item.ans[j];
      const hit = !!(a && tqNorm(a.w) === tqNorm(TQ.item.toks[j]));
      blankRes[j] = { ok: hit, typed: a ? a.w : "" };
      if (!hit) ok = false;
    });
  } else {
    TQ.item.blanks.forEach((j) => {
      const el = body && body.querySelector(`.tq-bl[data-b="${j}"]`);
      const v = (el && el.value) || TQ.item.vals[j] || "";
      const hit = tqNorm(v) === tqNorm(TQ.item.toks[j]);
      blankRes[j] = { ok: hit, typed: v.trim() };
      if (!hit) ok = false;
    });
  }
  TQ.phase = "check";
  TQ.checkedAt = Date.now();
  TQ.res.push({
    i: TQ.idx,
    ok,
    ko: seg.ko || "",
    en: seg.en || seg.text || "",
    toks: TQ.item.toks.slice(),
    blankRes,
  });
  if (TQ.mode === "inter") {
    $("#vf-body").querySelectorAll(".tq-bl").forEach((el) => {
      el.disabled = true;
      const j = +el.dataset.b;
      el.classList.add(tqNorm(el.value) === tqNorm(TQ.item.toks[j]) ? "ok" : "no");
    });
  }
  if (TQ.mode === "beginner") {
    $("#vf-body").querySelectorAll(".tq-blnk").forEach((el) => {
      const j = +el.dataset.a;
      const a = TQ.item.ans[j];
      el.classList.add(a && tqNorm(a.w) === tqNorm(TQ.item.toks[j]) ? "ok" : "no");
    });
  }
  $("#tq-bar").style.width = ((TQ.idx + 1) / TQ.n) * 100 + "%";
  const seqEl = document.getElementById("vf-seq"); if (seqEl) seqEl.textContent = `${TQ.idx + 1}/${TQ.n}`;
  showTqFeed(ok, seg);
}

function showTqFeed(ok, seg) {
  const feed = $("#vf-feed");
  const foot = $("#vf-foot");
  if (foot) foot.hidden = true;
  if (!feed) return;
  feed.hidden = false;
  feed.classList.toggle("no", !ok);
  const t = $("#vf-feed-t"), sx = $("#vf-feed-s"), next = $("#vf-next");
  if (t) t.textContent = ok ? "정답이에요!" : "아쉬워요";
  if (sx) {
    if (ok) {
      sx.innerHTML = "";
      sx.hidden = true;
    } else {
      let en = esc(seg.en || seg.text || "");
      const it = TQ.item;
      if (it && it.toks && TQ.mode === "recall") {
        const mset = it.missSet || new Set();
        en = it.toks.map((tok, j) => {
          const sp = tqSplitTok(tok);
          if (!mset.has(j)) return esc(tok);
          return `${esc(sp.pre)}<b class="ans">${esc(sp.core)}</b>${esc(sp.post)}`;
        }).join(" ");
      } else if (it && it.toks && it.blanks) {
        const bset = new Set(it.blanks);
        en = it.toks.map((tok, j) => {
          if (!bset.has(j)) return esc(tok);
          const sp = tqSplitTok(tok);
          return `${esc(sp.pre)}<b class="ans">${esc(sp.core)}</b>${esc(sp.post)}`;
        }).join(" ");
      }
      sx.innerHTML = en;
      sx.hidden = false;
    }
  }
  if (next) {
    next.textContent = TQ.idx + 1 >= TQ.n ? "결과 보기" : "다음 문제";
    next.onclick = () => tqNext();
  }
}

function tqNext() {
  const feed = $("#vf-feed"); if (feed) feed.hidden = true;
  if (TQ.idx + 1 >= TQ.n) {
    if (TQ.mode === "recall") {
      TQ.phase = "done";
      const foot = $("#vf-foot"); if (foot) foot.hidden = true;
      const gz = $("#vfgauge"); if (gz) gz.hidden = true;
      VF.stage = "recall";
      submitVerify();
      return;
    }
    return tqResult();
  }
  TQ.idx += 1; TQ.phase = "q"; TQ.revealed = false;
  TQ.item = tqBuild(TQ.mode, TQ.idx);
  renderTq();
}

function tqResLineHtml(r) {
  if (!r.toks || !r.toks.length || !r.blankRes) return esc(r.en || "");
  return r.toks.map((t, j) => {
    const b = r.blankRes[j];
    if (!b) return esc(t);
    const sp = tqSplitTok(t);
    return `${esc(sp.pre)}<span class="tr-w ${b.ok ? "ok" : "no"}">${esc(sp.core)}</span>${esc(sp.post)}`;
  }).join(" ");
}

async function tqResult() {
  stopTestTimer();
  tqClearWarn();
  const okN = TQ.res.filter((r) => r.ok).length;
  const n = TQ.n || 1;
  const pct = Math.round((okN / n) * 100);
  const best = tqSave(TQ.mode, pct);
  const pass = pct >= TQ_PASS;
  TQ.phase = "done";
  $("#vf-foot").hidden = true;
  $("#vf-feed").hidden = true;
  $("#vf-prog").textContent = "";
  const seqEl = document.getElementById("vf-seq"); if (seqEl) seqEl.textContent = "";
  const gz = $("#vfgauge"); if (gz) gz.hidden = true;
  $("#vf-title").textContent = TQ_NAME[TQ.mode];
  $("#vf-body").innerHTML = `
    <div class="result-top tr-top">
      <div class="ring" style="--p:${Math.max(0, Math.min(100, pct))}">
        <div class="ring-in"><b>${pct}</b><small>점</small></div>
      </div>
      <div class="tr-cut">통과 기준 ${TQ_PASS}점</div>
    </div>
    <div class="tq-lines">
      ${TQ.res.map((r) => `<div class="tq-line">
        <span class="tq-mark${r.ok ? "" : " no"}">${r.ok ? "\u2713" : "\u2715"}</span>
        <span class="tq-line-b">
          <span>${esc(r.ko || "")}</span>
          <div class="tq-line-en">${tqResLineHtml(r)}</div>
        </span>
      </div>`).join("")}
    </div>
    <div class="tr-acts">
      <button type="button" class="btn primary" id="tr-again">다시 풀기</button>
      <button type="button" class="btn ghost" id="tr-close">닫기</button>
    </div>`;
  const again = $("#tr-again"); if (again) again.onclick = () => openTestStartPop(TQ.mode);
  const out = $("#tr-close"); if (out) out.onclick = () => exitVerify(false);
  $("#vf-body").scrollTop = 0;

  // 서버 기록 (초급·중급·고급 모두 암송 판정에 반영)
  let starsEarned = 0;
  try {
    const r = await jsonPost(`/api/videos/${S.cur.id}/test/grade`, {
      mode: TQ.mode, score: pct, ok: okN,
    });
    if (r) {
      if (S.cur) {
        S.cur.complete = !!r.complete;
        S.cur.verify = r.record || S.cur.verify;
        S.cur.medals = r.medals || S.cur.medals;
      }
      starsEarned = Number(r.stars_earned || 0);
      loadVideos().catch(() => {});
      loadHome().catch(() => {});
      if (starsEarned > 0 && window.LCWorld) window.LCWorld.load();
    }
  } catch (e) {}

  if (pass) setTimeout(() => tqCelebrate(TQ.mode, starsEarned), 320);
}

const STAR_POP = {
  beginner: { cls: "bronze", stars: 1, title: "초급 테스트 완료!" },
  inter: { cls: "silver", stars: 3, title: "중급 테스트 완료!" },
  recall: { cls: "gold", stars: 5, title: "고급 테스트 완료!" },
};

function tqCelebrate(mode, starsEarned = 0) {
  const box = $("#tcele");
  if (!box || !S.cur) return;
  const m = STAR_POP[mode] || STAR_POP[TQ.mode] || STAR_POP.beginner;
  const med = document.getElementById("tcele-med");
  if (med) med.innerHTML = `<svg class="tcele-med-ic ${m.cls}" aria-hidden="true"><use href="#i-fstar"/></svg>`;
  const tEl = $("#tcele-t");
  const subEl = $("#tcele-sub");
  if (tEl) {
    tEl.textContent = m.title;
    tEl.classList.toggle("only", !(starsEarned > 0));
  }
  if (subEl) {
    if (starsEarned > 0) {
      subEl.textContent = `별 ${starsEarned}개 획득!`;
      subEl.hidden = false;
    } else {
      subEl.textContent = "";
      subEl.hidden = true;
    }
  }
  box.hidden = false;
  const close = () => { box.hidden = true; };
  $("#tcele-cta").onclick = close;
  const bg = document.getElementById("tcele-bg");
  if (bg) bg.onclick = close;
}


/* 오늘의 학습 지정 (관리자) — 문서 캡처 단계에서 처리해 카드 열기와 겹치지 않게 한다 */
document.addEventListener("click", async (e) => {
  const b = e.target && e.target.closest ? e.target.closest("[data-pick]") : null;
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const id = b.dataset.pick;
  const cur = (S.videos || []).find((x) => x.id === id) || {};
  const next = !cur.pick;
  b.disabled = true;
  try {
    const r = await fetch("/api/videos/" + encodeURIComponent(id) + "/pick", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pick: next })
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    toast(next ? "오늘의 영상으로 설정했습니다" : "오늘의 영상에서 해제했습니다");
    await loadVideos();
    try { await loadHome(); } catch (e2) {}
  } catch (err) {
    LCUtil.logErr("pick", err);
    toast("설정을 저장하지 못했습니다");
  } finally { b.disabled = false; }
}, true);
/* ================= 계정 로그인 · 부트 ================= */
let _splashAt = 0;
let _splashTimer = 0;
function showSplash() {
  const el = $("#splash");
  if (!el) return;
  clearTimeout(_splashTimer);
  el.classList.remove("out");
  el.hidden = false;
  _splashAt = Date.now();
}

function hideSplash(minMs = 900) {
  const el = $("#splash");
  if (!el || el.hidden) return Promise.resolve();
  const wait = Math.max(0, minMs - (Date.now() - _splashAt));
  return new Promise((resolve) => {
    clearTimeout(_splashTimer);
    _splashTimer = setTimeout(() => {
      el.classList.add("out");
      _splashTimer = setTimeout(() => {
        el.hidden = true;
        el.classList.remove("out");
        resolve();
      }, 460);
    }, wait);
  });
}

function showPassGate() {
  const gate = $("#pass-gate");
  if (!gate) return;
  const err = $("#pass-err");
  if (err) { err.hidden = true; err.textContent = ""; }
  gate.hidden = false;
  const inp = $("#pass-input");
  if (inp) {
    inp.value = "";
    setTimeout(() => { try { inp.focus(); } catch (e) {} }, 60);
  }
}

function hidePassGate() {
  const gate = $("#pass-gate");
  if (gate) gate.hidden = true;
}

async function continueAfterPasscode({ fromPassGate = false } = {}) {
  try {
    const me = await api("/api/auth/me");
    S.account = me.account || null;
    S.authRequired = !!me.required;
    if (S.account && S.account.lang) {
      try {
        localStorage.setItem(acctPrefix() + "lc_lang", S.account.lang);
        localStorage.setItem("lc_lang", S.account.lang);
      } catch (e2) {}
    }
  } catch {
    S.account = null;
    S.authRequired = false;
  }

  if (S.authRequired && !S.account) {
    renderSettings();
    showAuthGate(false);
    if (fromPassGate) hidePassGate();
  } else {
    showSplash();
    if (fromPassGate) hidePassGate();
    show("s-home");
    await enterAppAfterAuth();
  }
}

async function submitPasscode(e) {
  if (e && e.preventDefault) e.preventDefault();
  const inp = $("#pass-input");
  const btn = $("#pass-submit");
  const err = $("#pass-err");
  const passcode = (inp ? inp.value : "").trim();
  if (!passcode) {
    if (err) { err.textContent = "비밀번호를 입력해 주세요"; err.hidden = false; }
    if (inp) inp.focus();
    return;
  }
  if (btn) btn.disabled = true;
  if (err) err.hidden = true;
  try {
    await jsonPost("/api/auth/passcode", { passcode });
    await continueAfterPasscode({ fromPassGate: true });
  } catch (ex) {
    if (err) { err.textContent = ex.message || "비밀번호가 올바르지 않습니다"; err.hidden = false; }
    if (inp) { inp.focus(); try { inp.select(); } catch (e2) {} }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function showAuthGate(allowCancel) {
  const gate = $("#auth-gate");
  if (!gate) return;
  const err = $("#auth-err");
  if (err) { err.hidden = true; err.textContent = ""; }
  const cancel = $("#auth-cancel");
  if (cancel) cancel.hidden = !allowCancel;
  gate.hidden = false;
  const inp = $("#auth-id");
  if (inp) {
    inp.value = "";
    setTimeout(() => { try { inp.focus(); } catch (e) {} }, 60);
  }
}

function hideAuthGate() {
  const gate = $("#auth-gate");
  if (gate) gate.hidden = true;
}

function waitFocusImage(timeoutMs = 500) {
  return new Promise((resolve) => {
    const img = $("#focus-img");
    const src = img ? img.getAttribute("src") : "";
    if (!img || !src || img.complete) return resolve();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    img.addEventListener("load", finish, { once: true });
    img.addEventListener("error", finish, { once: true });
    setTimeout(finish, timeoutMs);
  });
}

function maybeShowOnboarding() {
  const pg = $("#pass-gate");
  if (pg && !pg.hidden) return;
  const gate = $("#auth-gate");
  if (gate && !gate.hidden) return;
  try {
    if (localStorage.getItem(acctPrefix() + OB_KEY) !== "1") {
      const sp = $("#splash");
      const wait = (sp && !sp.hidden) ? 650 : 120;
      setTimeout(obShow, wait);
    }
  } catch (e) {}
}

async function enterAppAfterAuth() {
  await loadVideos();
  await loadHome();
  await waitFocusImage(500);
  refreshReview();
  renderSettings();
  if (window.LCWorld) window.LCWorld.load();
  window.__lcReady = true;
  await hideSplash();
  maybeShowOnboarding();
}

async function submitAuthLogin(e) {
  if (e && e.preventDefault) e.preventDefault();
  const inp = $("#auth-id");
  const btn = $("#auth-submit");
  const err = $("#auth-err");
  const id = (inp ? inp.value : "").trim();
  if (!id) {
    if (err) { err.textContent = "아이디를 입력해 주세요"; err.hidden = false; }
    if (inp) inp.focus();
    return;
  }
  if (btn) btn.disabled = true;
  if (err) err.hidden = true;
  try {
    const r = await jsonPost("/api/auth/login", { id });
    S.account = r.account || null;
    if (S.account && S.account.lang) {
      try {
        localStorage.setItem(acctPrefix() + "lc_lang", S.account.lang);
        localStorage.setItem("lc_lang", S.account.lang);
      } catch (e2) {}
    }
    S.progress = null;
    S.notes = { sentences: [], words: [] };
    resetLocalStudyState();
    if (typeof HEARD !== "undefined") HEARD.clear();
    showSplash();
    hideAuthGate();
    show("s-home");
    await enterAppAfterAuth();
  } catch (ex) {
    if (err) { err.textContent = ex.message || "로그인에 실패했습니다"; err.hidden = false; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function logoutAccount() {
  try { await jsonPost("/api/auth/logout", {}); } catch (e) {}
  S.account = null;
  S.progress = null;
  S.notes = { sentences: [], words: [] };
  resetLocalStudyState();
  if (typeof HEARD !== "undefined") HEARD.clear();
  show("s-home");
  renderSettings();
  if (S.authRequired) {
    showAuthGate(false);
  } else {
    await enterAppAfterAuth();
    showAuthGate(true);
  }
}

/* ================= 시작 ================= */
(async function boot() {
  try {
    try {
      const h = await api("/api/health?boot=1");
      S.admin = h.admin === true || (!h.locked && h.mode !== "public");
      S.passRequired = !!h.passcode_required;
    } catch { S.admin = true; S.passRequired = false; }
    const railNudge = $("#btn-nudge");
    if (railNudge) railNudge.hidden = !S.admin;
    const railPh = $("#btn-phrase");
    if (railPh) railPh.hidden = !S.admin;
    if (!S.admin) {
      $("#tab-add").hidden = true;
    }
    bind();
    document.body.classList.toggle("tab-home", !!($("#s-home") && $("#s-home").classList.contains("is-active")));
    const passForm = $("#pass-form");
    if (passForm) passForm.onsubmit = submitPasscode;
    const authForm = $("#auth-form");
    if (authForm) authForm.onsubmit = submitAuthLogin;
    const authCancel = $("#auth-cancel");
    if (authCancel) authCancel.onclick = hideAuthGate;

    if (S.passRequired) {
      showPassGate();
      document.body.classList.remove("is-booting");
      return;
    }
    showSplash();
    document.body.classList.remove("is-booting");
    await continueAfterPasscode({ fromPassGate: false });
  } finally {
    document.body.classList.remove("is-booting");
    window.__lcReady = true;
  }
})();

window.loadYT = loadYT;
function dropScriptCache(id) { if (id) delete SCRC[id]; }
window.LangclipApp = {
  S, show, toast, esc, fmt, jsonPost, api, loadHome, loadVideos, openVideo,
  startTick, stopTick, sizeVideo, reloadNotes, mmss, pausePlayer, loadYT, ic, dropScriptCache, learnLang,
};


/* ================= 자막 자동 크기 ================= */
function fitSub() {
  const box = $("#sub-en");
  if (!box) return;
  const vsub = $("#vsub");
  const vb = $(".vbottom");
  const st = $("#vstage");
  const plain = box.dataset.plain || "";
  const stageH = st ? st.clientHeight : 720;
  const chromeH = (vb && vsub) ? Math.max(64, vb.offsetHeight - vsub.offsetHeight) : 76;
  const room = Math.max(180, Math.floor(stageH * 0.70 - chromeH));
  let fs = plain.length <= 24 ? 31
    : plain.length <= 40 ? 30
    : plain.length <= 60 ? 28
    : plain.length <= 90 ? 26
    : plain.length <= 130 ? 23 : 21;
  box.style.fontSize = fs + "px";
  const target = vsub || box;
  let guard = 0;
  while (target.scrollHeight > room && fs > 15 && guard++ < 30) {
    fs -= 1;
    box.style.fontSize = fs + "px";
  }
}

/* ================= 대본 음성 재생바 ================= */
const AU = { a: null, vid: "", idx: -1, start: 0, end: 0, loop: false, on: false, url: "" };
const AU_CACHE = {};

function auInit() {
  if (AU.a) return;
  const a = new Audio();
  a.preload = "auto";
  a.addEventListener("timeupdate", auSync);
  a.addEventListener("ended", () => { if (AU.loop) { a.currentTime = AU.start; a.play().catch(() => {}); } else stopAudioBar(); });
  a.addEventListener("play", () => auBtn(true));
  a.addEventListener("pause", () => auBtn(false));
  AU.a = a;
}

function auBtn(on) {
  const b = $("#abar-play");
  if (!b) return;
  b.innerHTML = on ? ic("i-pause") : ic("i-play");
}

function auSync() {
  const a = AU.a;
  if (!a || !AU.on) return;
  const t = a.currentTime;
  if (t >= AU.end - 0.05) {
    if (AU.loop) { a.currentTime = AU.start; }
    else { stopAudioBar(); return; }
  }
  const d = Math.max(0.1, AU.end - AU.start);
  const pr = Math.min(100, Math.max(0, ((t - AU.start) / d) * 100));
  const pb = $("#abar-prog");
  if (pb) pb.style.width = pr + "%";
}

async function playSegAudio(vid, idx) {
  const v = await scrVideo(vid);
  if (!v) return toast("대본을 불러오지 못했습니다");
  const s = (v.segs || [])[idx];
  if (!s) return;
  const au = v.audio || AU_CACHE[vid];
  if (!au || !au.url) return toast("이 영상에는 등록된 음원이 없습니다", 3200);
  auInit();
  const off = Number(au.offset || 0);
  AU.vid = vid;
  AU.idx = idx;
  AU.url = au.url;
  AU.start = Math.max(0, Number(s.start || 0) - off);
  AU.end = Math.max(AU.start + 0.25, Number(s.end || 0) - off);
  AU.on = true;
  const a = AU.a;
  if (a.getAttribute("src") !== au.url) a.src = au.url;
  try { a.currentTime = AU.start; } catch {}
  const bar = $("#abar");
  if (bar) bar.hidden = false;
  document.body.classList.add("has-audio");
  $("#abar-title").textContent = v.title || "대본";
  $("#abar-sub").textContent = (idx + 1) + "문장";
  $("#abar-prog").style.width = "0%";
  const go = () => { try { a.play().catch(() => {}); } catch (e) {} };
  if (a.readyState >= 1) go(); else a.addEventListener("loadedmetadata", go, { once: true });
  setTimeout(go, 140);
}

function stopAudioBar() {
  if (AU.a) { try { AU.a.pause(); } catch {} }
  AU.on = false;
  const bar = $("#abar");
  if (bar) bar.hidden = true;
  document.body.classList.remove("has-audio");
}

function toggleSegAudio() {
  if (!AU.a || !AU.on) return;
  if (AU.a.paused) { AU.a.play().catch(() => {}); } else { AU.a.pause(); }
}

function toggleAuLoop() {
  AU.loop = !AU.loop;
  const b = $("#abar-loop");
  if (b) b.classList.toggle("on", AU.loop);
}

$("#abar-play").onclick = toggleSegAudio;
$("#abar-loop").onclick = toggleAuLoop;
$("#abar-x").onclick = stopAudioBar;
$("#wp-x").onclick = closeWord;
window.addEventListener("resize", () => { if ($("#s-play").classList.contains("is-active")) fitSub(); });


/* ================= v4.4 UI 유틸 ================= */
function setStreak(days, todayDone) {
  const n = Number(days) || 0;
  const badge = $("#head-streak");
  const num = $("#head-streak-n");
  if (num) num.textContent = n + "일";
  if (badge) badge.classList.toggle("on", n > 0);
  const b = $("#streak-days");
  if (b) {
    if (n > 0 && todayDone) b.innerHTML = `<span class="streak-num">${n}일째</span> 연속 학습 중`;
    else if (n > 0) b.textContent = (n + 1) + "일째 연속 학습에 도전하세요!";
    else b.textContent = "오늘의 추천 영상을 확인해보세요!";
    b.classList.toggle("is-zero", n === 0);
  }
}

function setCount(id, n) {
  const el = $("#" + id);
  if (!el) return;
  const v = Number(n) || 0;
  el.textContent = v;
  el.classList.toggle("zero", v === 0);
}

function showScoring(on, ms) {
  const el = $("#scoring");
  if (!el) return;
  el.hidden = !on;
  clearTimeout(window.__scT);
  if (on) window.__scT = setTimeout(() => { el.hidden = true; }, ms || 120000);
}


/* 대본 재생 중 문장 하이라이트 */
function auMark() {
  $$("#scr-body .scr-seg").forEach((b) => {
    b.classList.toggle("on", AU.on && Number(b.dataset.i) === AU.idx);
  });
  const p = $("#abar-play");
  if (p) p.classList.toggle("playing", !!(AU.a && !AU.a.paused));
}

window.auSyncOld = auSync;
auSync = function () {
  window.auSyncOld.apply(this, arguments);
  auMark();
};

window.auStopOld = stopAudioBar;
stopAudioBar = function () {
  window.auStopOld.apply(this, arguments);
  auMark();
};

/* 백지 테스트 진입 (대본 시트) */
(function () {
  const b = $("#sc-final-btn");
  if (b) b.onclick = () => startVerify();
})();


/* ================= v4.5 런타임 보정 ================= */
(function () {
  if (typeof show === "function" && !window.__showWrapped) {
    window.__showWrapped = true;
    const _show = show;
    show = function (id) {
      try { _show(id); } catch (e) { console.warn("show", e); }
      try { showScoring(false); } catch (e) {}
      if (id === "s-script") setTimeout(() => { try { loadScripts(); } catch (e) {} }, 0);
      if (id === "s-list" && (!S.videos || !S.videos.length)) { try { loadVideos(); } catch (e) {} }
      if (id === "s-home") {
        if (!S.videos || !S.videos.length) {
          try { loadVideos().then(() => { try { loadHome(); } catch (e) {} }); } catch (e) {}
        }
        try { loadHome(); } catch (e) {}
      }
    };
  }

  if (typeof renderNotesScreen === "function" && !window.__notesWrapped) {
    window.__notesWrapped = true;
    const _rns = renderNotesScreen;
    renderNotesScreen = function () {
      try { _rns(); } catch (e) { console.warn("notes", e); }
      if (!$("#words-list")) return;
      $$("#words-list .note-card").forEach((el) => {
        el.onclick = null;
        el.style.cursor = "default";
        const ko = el.querySelector(".nc-ko");
        const en = el.querySelector(".nc-en");
        const word = en ? (en.textContent || "").trim() : "";
        if (!ko || !word) return;
        const cur = (ko.textContent || "").trim();
        if (cur && cur.indexOf("적어") < 0) return;
        api("/api/words/" + encodeURIComponent(word) + "?lang=" + encodeURIComponent(learnLang()) + "&quick=1").then((r) => {
          const v = r.ko || ((r.definitions || [])[0] || {}).def || "";
          if (v) ko.textContent = v;
        }).catch(() => {});
      });
    };
  }

  const wire = () => {
    const bs = $("#btn-start");
    if (bs) bs.onclick = () => {
      const f = S.progress && S.progress.focus;
      const go = (v) => { if (v && v.id) jumpTo(v.id, 0); };
      if (f && f.id) return go(f);
      const firstOfLang = () => (S.videos || []).find((v) => (v.lang || "en") === learnLang());
      const lv = firstOfLang();
      if (lv) return go(lv);
      loadVideos().then(() => { const v = firstOfLang(); if (v) go(v); }).catch(() => toast("영상을 불러오지 못했습니다"));
    };
    const btest = $("#btn-test");
    if (btest) btest.onclick = () => {
      try { startVerify(); } catch (e) {
        console.error("[langclip] startVerify failed", e);
        toast("테스트를 열지 못했습니다: " + e.message, 3200);
      }
    };
    const aon = $("#ad-audio-on");
    if (aon) aon.onchange = () => { const b = $("#ad-audio-body"); if (b) b.hidden = !aon.checked; };
    const abox = $("#ad-audio-box");
    if (abox) abox.hidden = !S.admin;
    const bsb = $("#btn-scr-back");
    if (bsb) bsb.onclick = () => show("s-list");
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else setTimeout(wire, 40);

  window.__langclipBack = function () {
    const pgate = $("#pass-gate");
    if (pgate && !pgate.hidden) return false;
    const gate = $("#auth-gate");
    if (gate && !gate.hidden) {
      const cancel = $("#auth-cancel");
      if (cancel && !cancel.hidden) { hideAuthGate(); return true; }
      return false;
    }
    const ob = $("#ob");
    if (ob && !ob.hidden) {
      if (OB.i > 0) { obGo(OB.i - 1); return true; }
      if (OB.tour) { obClose(); return true; }
      return true;
    }
    const tcele = document.getElementById("tcele");
    if (tcele && !tcele.hidden) { tcele.hidden = true; return true; }
    const cele = $("#cele");
    if (cele && !cele.hidden) { cele.hidden = true; return true; }
    const vg = $("#vocab-guide");
    if (vg && !vg.hidden) { closeVocabGuide(); return true; }
    const wp = $("#word-pop");
    if (wp && !wp.hidden) { closeWord(); return true; }
    const tp = document.getElementById("test-pop");
    if (tp && !tp.hidden) {
      if (tp.dataset.kind === "timeout") {
        const okb = document.getElementById("tpop-ok");
        if (okb) okb.click();
      } else {
        tp.hidden = true;
      }
      return true;
    }
    if (window.LCWorld && window.LCWorld.closeOverlay()) return true;
    const sheet = document.querySelector(".sheet-wrap:not([hidden])");
    if (sheet) { sheet.hidden = true; return true; }
    if (typeof SH !== "undefined" && SH.phase && SH.phase !== "idle") {
      if (typeof cancelShadow === "function") cancelShadow();
      else closeWave(true);
      return true;
    }
    const act = document.querySelector(".screen.is-active");
    if (!act || act.id === "s-home") return false;
    if (act.id === "s-verify") { exitVerify(true); return true; }
    if (act.id === "s-result") {
      const rc = $("#btn-result-close");
      if (rc) rc.click();
      else show(S.cur ? "s-play" : "s-home");
      return true;
    }
    if (act.id === "s-script") {
      show(S.cur ? "s-play" : "s-home");
      return true;
    }
    if (act.id === "s-study") { show("s-deck"); return true; }
    if (act.id === "s-deck") { show("s-notes"); return true; }
    show("s-home");
    return true;
  };
})();
