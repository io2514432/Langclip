/* =========================================================
   Langclip · 싱크 맞추기 (문장 시작·끝 찍기)  v4.0
   · 영상은 들어가자마자 재생되고, 찍어도 멈추지 않는다.
   · 각 문장의 '시작'과 '끝'을 교대로 찍는다. (문장 n개 → 2n번)
   · 재생바: 지정 완료 구간은 파랑, 미지정은 회색. 드래그로 이동하고,
     파란 구간을 터치하면 '재시도' 팝업이 뜬다.
   ========================================================= */
(function () {
  "use strict";
  const ST = {
    url: "", title: "", titleKo: "", published: "", lang: "en", items: [], marks: [],
    sentences: [], player: null, ready: false, speed: 1,
    clock: 0, finished: false, need: 0, pending: null,
    uploadedAid: "", durFixed: 0,
    mode: "new", vid: "", phrasesText: "",
  };

  const fmtT = (t) => {
    t = Math.max(0, Number(t) || 0);
    const m = Math.floor(t / 60), s = t - m * 60;
    return `${m}:${s.toFixed(1).padStart(4, "0")}`;
  };
  const App = () => window.LangclipApp;
  const toast = (m, ms) => App() && App().toast(m, ms);
  const show = (id) => App() && App().show(id);
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => App().esc(s);

  function fitFrame() {
    const host = $("#sync-frame");
    if (!host) return;
    const iw = host.clientWidth, ih = host.clientHeight;
    if (!iw || !ih) return;
    const k = Math.max(iw / 16, ih / 9);
    const w = Math.round(16 * k), h = Math.round(9 * k);
    const f = host.querySelector("iframe");
    if (!f) return;
    f.style.width = w + "px";
    f.style.height = h + "px";
    f.style.left = Math.round((iw - w) / 2) + "px";
    f.style.top = Math.round((ih - h) / 2) + "px";
  }
  window.addEventListener("resize", fitFrame);

  async function start(opts) {
    const url = (opts.url || "").trim();
    const text = opts.text || "";
    const title = (opts.title || "").trim();
    if (!url) return toast("쇼츠 주소를 입력해주세요");
    if (!text.trim()) return toast("대본을 붙여넣어 주세요");

    const b = $("#btn-sync-start");
    if (b) { b.disabled = true; b.textContent = "준비 중…"; }
    try {
      const r = await App().jsonPost("/api/sync/split", { text, split_sentences: true });
      if (!r.items || !r.items.length) throw new Error("문장을 찾지 못했습니다");
      ST.url = url; ST.title = title;
      ST.titleKo = (opts.titleKo || "").trim();
      ST.published = (opts.published || "").trim();
      ST.items = r.items;
      ST.lang = opts.lang || ($("#sy-lang") && $("#sy-lang").value) || (App() && App().learnLang ? App().learnLang() : "en");
      ST.phrasesText = opts.phrasesText || "";
      ST.mode = "new"; ST.vid = "";
      ST.marks = []; ST.finished = false; ST.pending = null;
      ST.need = r.items.length * 2;
      show("s-sync");
      const te = $("#sync-title"); if (te) te.textContent = title || "싱크 맞추기";
      render();
      mount(url);
    } catch (e) {
      toast("시작 실패: " + e.message, 4400);
    } finally {
      if (b) { b.disabled = false; b.textContent = "싱크"; }
    }
  }

  async function mount(url) {
    const YT = await (window.loadYT ? window.loadYT() : Promise.resolve(null));
    const host = $("#yt-sync");
    host.innerHTML = "";
    const box = document.createElement("div");
    host.appendChild(box);
    if (!YT || !YT.Player) {
      ST.ready = false;
      return toast("YouTube 플레이어를 불러오지 못했습니다", 4000);
    }
    const vid = (url.match(/(?:v=|shorts\/|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/) || [])[1] || url;
    await new Promise((res) => {
      ST.player = new YT.Player(box, {
        videoId: vid,
        playerVars: {
          enablejsapi: 1, playsinline: 1, rel: 0, modestbranding: 1, controls: 0,
          cc_load_policy: 0, cc_lang_pref: "", iv_load_policy: 3, fs: 0,
          origin: location.origin,
        },
        events: {
          onReady: () => {
            ST.ready = true;
            try { ST.player.unloadModule("captions"); } catch (e) {}
            fitFrame();
            res();
          },
          onStateChange: (e) => {
            if (e.data === 1) { try { ST.player.unloadModule("captions"); } catch (e2) {} }
          },
          onError: () => { ST.ready = false; res(); },
        },
      });
    });
    setTimeout(fitFrame, 220);

    // 들어가자마자 재생
    try {
      ST.player.seekTo(0, true);
      ST.player.playVideo();
      ST.player.setPlaybackRate(ST.speed);
    } catch (e) {}

    if (ST.clock) clearInterval(ST.clock);
    ST.clock = setInterval(() => {
      if (ST.pending) {
        const ce = $("#sync-clock"); if (ce) ce.textContent = fmtT(ST.pending.t);
        paintDot(ST.pending.t);
        return;
      }
      if (!ST.player || !ST.player.getCurrentTime) return;
      const t = ST.player.getCurrentTime() || 0;
      const ce = $("#sync-clock"); if (ce) ce.textContent = fmtT(t);
      paintDot(t);
    }, 80);
  }

  function tipFor() {
    const k = ST.marks.length;
    if (k >= ST.need) return "완료";
    const i = Math.floor(k / 2);
    return `${i + 1}번 · ${k % 2 === 0 ? "시작" : "끝"}`;
  }

  function render() {
    const n = ST.items.length, k = ST.marks.length;
    const cnt = $("#sync-count"); if (cnt) cnt.textContent = `${Math.min(Math.floor(k / 2), n)} / ${n}`;
    const i = Math.min(Math.floor(k / 2), n - 1);
    const it = ST.items[i] || { en: "", ko: "" };

    const ste = $("#sync-step"); if (ste) ste.textContent = tipFor();
    const ene = $("#sync-en"); if (ene) ene.textContent = it.en || "—";
    const koe = $("#sync-ko"); if (koe) koe.textContent = it.ko || "";

    const nudgeBar = $("#sync-nudge-bar");
    if (nudgeBar) nudgeBar.hidden = !(ST.pending && !ST.finished);

    const tap = $("#sync-tap");
    if (tap) {
      tap.classList.toggle("is-confirm", !!(ST.pending && !ST.finished));
      const lab = tap.querySelector("span");
      if (lab) {
        if (ST.finished) lab.textContent = "저장";
        else if (ST.pending) lab.textContent = "확정";
        else lab.textContent = (k % 2 === 0) ? "문장 시작" : "문장 끝";
      }
    }
    paintBar();
  }

  function nudgePending(delta) {
    if (!ST.pending || !ST.player || !ST.ready) return;
    const d = barDur();
    let nt = Math.round((ST.pending.t + delta) * 100) / 100;
    nt = Math.max(0, d > 0 ? Math.min(d, nt) : nt);
    ST.pending.t = nt;
    try {
      ST.player.seekTo(nt, true);
      ST.player.pauseVideo();
    } catch (e) {}
    const ce = $("#sync-clock"); if (ce) ce.textContent = fmtT(nt);
    paintDot(nt);
    render();
  }

  function cancelPending() {
    if (!ST.pending) return false;
    ST.pending = null;
    try { ST.player && ST.player.playVideo(); } catch (e) {}
    render();
    return true;
  }

  function tap() {
    if (!ST.player || !ST.ready) return toast("플레이어 준비 중입니다");
    if (ST.finished) return save();
    if (ST.marks.length >= ST.need) return;

    if (!ST.pending) {
      const t = Math.round((ST.player.getCurrentTime() || 0) * 100) / 100;
      try { ST.player.pauseVideo(); } catch (e) {}
      ST.pending = { t };
      const ce = $("#sync-clock"); if (ce) ce.textContent = fmtT(t);
      paintDot(t);
      render();
      return;
    }

    const t = ST.pending.t;
    const last = ST.marks.length ? ST.marks[ST.marks.length - 1] : -1;
    if (last >= 0 && t - last < 0.15) return toast("너무 가깝습니다 (+0.1초로 이동)");
    if (ST.marks.length && t <= last) return toast("이전 지점보다 뒤로 맞춰주세요");

    ST.marks.push(t);
    ST.pending = null;
    render();
    if (ST.marks.length >= ST.need) {
      finish();
    } else {
      try { ST.player.seekTo(t, true); ST.player.playVideo(); } catch (e) {}
    }
  }

  function undo() {
    if (cancelPending()) return;
    if (!ST.marks.length) return;
    ST.marks.pop();
    ST.finished = false;
    render();
    toast("마지막 지점을 지웠습니다");
  }

  function duration() {
    if (ST.durFixed) return ST.durFixed;
    let d = 0;
    try { d = ST.player.getDuration() || 0; } catch (e) {}
    return d > 0 ? Math.round(d * 100) / 100 : 0;
  }

  function finish() {
    if (ST.finished) return;
    ST.finished = true;
    ST.pending = null;
    hidePop();
    try { ST.player && ST.player.pauseVideo(); } catch (e) {}
    build();
    render();
    toast("지정 완료", 2600);
  }

  function build() {
    const n = ST.items.length, m = ST.marks;
    ST.sentences = ST.items.map((it, i) => {
      let st = m[2 * i] != null ? m[2 * i] : 0;
      let en = m[2 * i + 1] != null ? m[2 * i + 1] : st + 2;
      if (en <= st + 0.15) en = st + 0.4;
      return {
        en: it.en || "", ko: it.ko || "",
        start: Math.round(st * 100) / 100, end: Math.round(en * 100) / 100,
      };
    });
  }

  function vidOf(url) {
    return (url.match(/(?:v=|shorts\/|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/) || [])[1] || "";
  }

  async function save() {
    if (!ST.sentences.length) return toast("저장할 문장이 없습니다");
    const b = $("#btn-sync-save");
    b.disabled = true; b.textContent = "저장 중…";
    try {
      if (ST.mode === "resync" && ST.vid) {
        const A = App();
        const r = await A.api(`/api/videos/${ST.vid}/segs`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ segs: ST.sentences.map((s) => ({ en: s.en, ko: s.ko, start: s.start, end: s.end })) }),
        });
        $("#sheet-sync-review").hidden = true;
        toast(`싱크를 다시 맞췄습니다 · 문장 ${(r.segs || []).length}개`, 3000);
        if (A.dropScriptCache) A.dropScriptCache(ST.vid);
        await A.loadVideos();
        try { await A.loadHome(); } catch (e) {}
        const v = A.S.videos.find((x) => x.id === ST.vid);
        if (v && r.segs) v.segs = r.segs;
        if (v) A.openVideo(v, 0); else A.show("s-list");
        return;
      }
      const r = await App().jsonPost("/api/sync/apply", {
        url: ST.url, title: ST.title, title_ko: ST.titleKo || "", published: ST.published || "",
        vid: null, lang: ST.lang || "en",
        sentences: ST.sentences,
        duration: duration(),
        phrases_text: ST.phrasesText || "",
      });
      const spEl = document.getElementById("sy-phrases"); if (spEl) spEl.value = "";
      ST.phrasesText = "";
      try {
        if (ST.uploadedAid) {
          await App().jsonPost(`/api/videos/${r.video.id}/link-audio`, {
            audio_id: ST.uploadedAid,
            offset: 0,
          });
        } else if (window.attachAddAudio) await window.attachAddAudio(r.video.id);
      }
      catch (e) { toast("원본 음성 연결 실패: " + e.message, 5200); }
      $("#sheet-sync-review").hidden = true;
      toast(`저장 완료 · 문장 ${r.segs.length}개`, 3000);
      await App().loadVideos();
      await App().loadHome();
      const v = App().S.videos.find((x) => x.id === r.video.id);
      if (v) App().openVideo(v, 0);
      else show("s-list");
    } catch (e) {
      toast("저장 실패: " + e.message, 4600);
    } finally {
      b.disabled = false; b.textContent = "저장";
    }
  }

  /* 파란 구간 '재시도': k번 문장의 지정을 지우고, 바로 앞 문장의 끝부터
     다시 재생해 시작·끝을 새로 찍는다. 앞의 지정은 모두 유지된다. */
  function retrySentence(k) {
    hidePop();
    if (k >= ST.items.length) return;
    ST.marks = ST.marks.slice(0, 2 * k);
    ST.finished = false;
    ST.pending = null;
    const prev = k > 0 ? ST.marks[2 * k - 1] : 0;
    try { ST.player && ST.player.seekTo(Math.max(0, prev - 0.05), true); ST.player.playVideo(); } catch (e) {}
    render();
    toast(`${k + 1}번 문장을 다시 지정합니다`);
  }

  function stopAll() {
    try { ST.player && ST.player.pauseVideo(); } catch (e) {}
    if (ST.clock) clearInterval(ST.clock);
    ST.clock = 0;
  }

  async function waitDuration(ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { const d = ST.player && ST.player.getDuration && ST.player.getDuration(); if (d > 0.5) return d; } catch (e) {}
      await new Promise((r) => setTimeout(r, 120));
    }
    return 0;
  }

  /* 자동 싱크 (v8.14.35): 음성 파일이 첨부되어 있으면 서버에서
     espeak-ng + MFCC + DTW 로 실제 문장 위치를 찾고, 없으면 종전처럼
     영상 길이를 문장 수로 균등 분배한다. 둘 다 저장 후 미세조정 전제. */
  async function auto(opts) {
    const url = (opts.url || "").trim();
    const text = opts.text || "";
    const title = (opts.title || "").trim();
    if (!url) return toast("쇼츠 주소를 입력해주세요");
    if (!text.trim()) return toast("대본을 붙여넣어 주세요");

    const b = $("#btn-auto-sync");
    if (b) { b.disabled = true; b.textContent = "계산 중…"; }
    try {
      const r = await App().jsonPost("/api/sync/split", { text, split_sentences: true });
      if (!r.items || !r.items.length) throw new Error("문장을 찾지 못했습니다");
      ST.url = url; ST.title = title;
      ST.titleKo = (opts.titleKo || "").trim();
      ST.published = (opts.published || "").trim();
      ST.items = r.items;
      ST.lang = opts.lang || ($("#sy-lang") && $("#sy-lang").value) || (App() && App().learnLang ? App().learnLang() : "en");
      ST.phrasesText = opts.phrasesText || "";
      ST.mode = "new"; ST.vid = "";
      ST.marks = []; ST.finished = false; ST.pending = null;
      ST.need = r.items.length * 2;
      ST.uploadedAid = ""; ST.durFixed = 0;

      const fin = $("#ad-file");
      const file = (fin && fin.files && fin.files[0]) ? fin.files[0] : null;
      if (!file) throw new Error("자동 싱크는 원본 음성이 필요합니다 · 음성 파일을 선택해주세요");
      const sheet = $("#sheet-add"); if (sheet) sheet.hidden = true;
      show("s-sync");
      const te = $("#sync-title"); if (te) te.textContent = title || "자동 싱크";

      if (file) {
        const fd = new FormData();
        fd.append("file", file, file.name);
        fd.append("title", (title || file.name || "").slice(0, 80));
        fd.append("offset", "0");
        fd.append("source", "owned");
        fd.append("license", "자동 싱크에서 등록");
        const up = await fetch("/api/audios", { method: "POST", body: fd, credentials: "same-origin" });
        if (!up.ok) throw new Error("음성 업로드 실패 (" + up.status + ")");
        const au = await up.json();
        const al = await App().jsonPost("/api/sync/auto-align", {
          text, split_sentences: true,
          lang: (($("#sy-lang") || {}).value || "en"),
          audio_id: au.id, offset: au.offset || 0,
        });
        ST.sentences = al.sentences || [];
        ST.durFixed = al.duration || 0;
        ST.marks = ST.sentences.flatMap((s) => [s.start, s.end]);
        ST.need = ST.marks.length || 2;
        if (al.warnings && al.warnings.length)
          toast("일부 문장은 정렬 신뢰도가 낮습니다 · 미세조정 후 저장하세요", 5000);
        else
          toast(`음성에서 문장 위치를 찾았습니다 · ${(al.duration || 0).toFixed(1)}초`, 4200);
        ST.finished = true;
        render();
        return;
      }

      render();
      await mount(url);
      const dur = await waitDuration(9000);
      if (!dur) throw new Error("영상 길이를 읽지 못했습니다. '싱크 맞추기'로 직접 맞춰주세요");

      const n = ST.items.length;
      ST.marks = [];
      for (let i = 0; i < n; i++) {
        ST.marks.push(Math.round((dur * i / n) * 100) / 100);
        ST.marks.push(Math.round((dur * (i + 1) / n) * 100) / 100);
      }
      ST.need = ST.marks.length;
      render();
      finish();
      toast(`영상 ${dur.toFixed(1)}초 ÷ ${n}문장으로 배치했습니다 · 저장 후 미세조정하세요`, 4200);
    } catch (e) {
      toast("자동 싱크 실패: " + e.message, 5200);
    } finally {
      if (b) { b.disabled = false; b.textContent = "자동 싱크"; }
    }
  }

  /* ---------- 재생바 ---------- */
  function barDur() {
    if (ST.durFixed) return ST.durFixed;
    let d = 0;
    try { d = ST.player && ST.player.getDuration ? ST.player.getDuration() : 0; } catch (e) {}
    return d > 0 ? d : 0;
  }

  function paintBar() {
    const blue = $("#sync-bar-blue"); if (!blue) return;
    const d = barDur();
    const segs = [];
    for (let j = 0; j < Math.floor(ST.marks.length / 2); j++) {
      const st = ST.marks[2 * j], en = ST.marks[2 * j + 1];
      if (!d) {
        const w = 100 / Math.max(1, ST.items.length);
        segs.push(`<i data-sb="${j}" style="left:${(j * w).toFixed(2)}%;width:${w.toFixed(2)}%"></i>`);
      } else {
        segs.push(`<i data-sb="${j}" style="left:${((st / d) * 100).toFixed(2)}%;width:${Math.max(0.4, ((en - st) / d) * 100).toFixed(2)}%"></i>`);
      }
    }
    blue.innerHTML = segs.join("");
  }

  function paintDot(overrideT) {
    const dot = $("#sync-bar-dot"); if (!dot) return;
    const d = barDur(); if (!d) return;
    let t = 0;
    if (typeof overrideT === "number") t = overrideT;
    else { try { t = ST.player && ST.player.getCurrentTime ? ST.player.getCurrentTime() : 0; } catch (e) {} }
    dot.style.left = Math.min(100, Math.max(0, (t / d) * 100)) + "%";
  }

  let popK = -1;
  function showPop(k, clientX) {
    const pop = $("#sync-pop"); if (!pop) return;
    const bar = $("#sync-bar"); if (!bar) return;
    const r = bar.getBoundingClientRect();
    const st = ST.marks[2 * k], en = ST.marks[2 * k + 1];
    const tm = $("#sync-pop-time");
    if (tm) tm.textContent = (st != null && en != null) ? `${fmtT(st)} – ${fmtT(en)}` : "";
    popK = k;
    pop.hidden = false;
    pop.style.left = Math.max(54, Math.min(r.width - 54, clientX - r.left)) + "px";
  }
  function hidePop() {
    const pop = $("#sync-pop"); if (pop) pop.hidden = true;
    popK = -1;
  }

  function bindBar() {
    const bar = $("#sync-bar");
    if (!bar) return;
    let dragging = false, moved = 0, sx = 0;
    const seekAt = (ev) => {
      const r = bar.getBoundingClientRect();
      const x = Math.min(r.width, Math.max(0, ev.clientX - r.left));
      const d = barDur();
      const t = (x / Math.max(1, r.width)) * (d || 0);
      try { ST.player && ST.player.seekTo(t, true); } catch (e) {}
      if (ST.pending) {
        ST.pending.t = Math.round(t * 100) / 100;
        try { ST.player && ST.player.pauseVideo(); } catch (e) {}
        const ce = $("#sync-clock"); if (ce) ce.textContent = fmtT(ST.pending.t);
        render();
      }
      const dot = $("#sync-bar-dot");
      if (dot && d) dot.style.left = (t / d) * 100 + "%";
      return t;
    };
    bar.addEventListener("pointerdown", (ev) => {
      dragging = true; moved = 0; sx = ev.clientX;
      try { bar.setPointerCapture(ev.pointerId); } catch (e) {}
      seekAt(ev);
    });
    bar.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      moved += Math.abs(ev.clientX - sx); sx = ev.clientX;
      seekAt(ev);
    });
    bar.addEventListener("pointerup", (ev) => {
      if (!dragging) return;
      dragging = false;
      if (moved < 6) {            // 탭: 파란 구간이면 재시도 팝업
        const d = barDur();
        const t = seekAt(ev);
        let hit = -1;
        if (d) {
          for (let j = 0; j < Math.floor(ST.marks.length / 2); j++) {
            if (t >= ST.marks[2 * j] - 0.05 && t <= ST.marks[2 * j + 1] + 0.05) hit = j;
          }
        }
        if (hit >= 0) showPop(hit, ev.clientX); else hidePop();
      }
    });
    bar.addEventListener("pointercancel", () => { dragging = false; });
  }

  /* 다시 싱크 (v8.14.37): 기존 영상의 문장을 그대로 가져와
     처음 등록할 때와 같은 캘리브레이션을 다시 돌린다. */
  async function resync(opts) {
    const v = opts && opts.video;
    if (!v || !v.id) return toast("먼저 영상을 열어주세요");
    if (!v.segs || !v.segs.length) return toast("이 영상에는 문장이 없습니다");
    const yt = v.yt || v.yt_id || (v.id && /^[A-Za-z0-9_-]{11}$/.test(v.id) ? v.id : "");
    if (!yt) return toast("이 영상의 유튜브 주소를 찾지 못했습니다");
    ST.mode = "resync"; ST.vid = v.id;
    ST.lang = v.lang || "en";
    ST.url = "https://youtu.be/" + yt;
    ST.title = v.title || "";
    ST.items = v.segs.map((s) => ({ en: s.en || s.text || "", ko: s.ko || "" }));
    ST.marks = []; ST.finished = false; ST.pending = null;
    ST.need = ST.items.length * 2;
    ST.uploadedAid = ""; ST.durFixed = 0;
    show("s-sync");
    const te = $("#sync-title"); if (te) te.textContent = (ST.title || "") + " · 싱크 다시 맞추기";
    render();
    await mount(ST.url);
  }

  /* 취소: 지금까지 찍은 싱크를 버리고 학습 플레이어로 돌아간다. */
  function cancel() {
    const had = ST.marks.length > 0 || !!ST.pending;
    stopAll();
    hidePop();
    ST.marks = []; ST.finished = false; ST.pending = null;
    if (had) toast("싱크를 취소했습니다 · 기존 싱크가 유지됩니다");
    const A = App();
    if (ST.mode === "resync" && A.S && A.S.cur && A.S.cur.id === ST.vid) show("s-play");
    else show("s-home");
  }

  function bind() {
    $("#sync-tap").onclick = tap;
    $("#btn-sync-back").onclick = cancel;
    const nm = $("#sync-nudge-minus");
    if (nm) nm.onclick = () => nudgePending(-0.1);
    const np = $("#sync-nudge-plus");
    if (np) np.onclick = () => nudgePending(0.1);
    const br = $("#sync-retry");
    if (br) br.onclick = (e) => { e.stopPropagation(); if (popK >= 0) retrySentence(popK); };
    bindBar();
    const bauto = $("#btn-auto-sync");
    if (bauto) bauto.onclick = () => auto({
      url: ($("#sy-url") || {}).value || "",
      title: ($("#sy-title") || {}).value || "",
      titleKo: ($("#sy-title-ko") || {}).value || "",
      published: ($("#sy-pub") || {}).value || "",
      text: ($("#sy-text") || {}).value || "",
      lang: ($("#sy-lang") || {}).value || "",
    });

    document.addEventListener("keydown", (e) => {
      if (!$("#s-sync").classList.contains("is-active")) return;
      if ($("#sheet-sync-review").hidden === false) return;
      if (e.target.matches("input,textarea")) return;
      if (e.key === "ArrowLeft" && ST.pending) { e.preventDefault(); nudgePending(-0.1); }
      else if (e.key === "ArrowRight" && ST.pending) { e.preventDefault(); nudgePending(0.1); }
      else if (e.key === "Escape" && ST.pending) { e.preventDefault(); cancelPending(); }
      else if (e.code === "Space" || e.key === "Enter") { e.preventDefault(); tap(); }
      else if (e.key === "Backspace") { e.preventDefault(); undo(); }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();

  window.LangclipSync = { ST, start, auto, tap, undo, nudgePending, cancelPending, finish, resync, cancel, retrySentence };
})();
