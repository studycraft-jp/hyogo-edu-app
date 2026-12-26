/* 「読む」：法令を教科書のように通して読む。読んだ位置は学習記録とは別のキーに保存する */
window.HYOGO_YOMU_VIEW = (function () {
  "use strict";
  const KEY = "hyogo_yomu_v1";
  const LAWS = window.HYOGO_YOMU;
  let pref = { hide: false, last: null, pos: {} };
  try {
    const p = JSON.parse(localStorage.getItem(KEY));
    if (p && typeof p === "object") pref = { hide: !!p.hide, last: p.last || null, pos: p.pos || {} };
  } catch (e) { /* 読めなければ初期値 */ }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) { /* 保存できなくても読める */ }
  }

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const allArticles = (law) => law.parts.flatMap((p) => p.articles);

  function lineHtml(line) {
    const m = line.match(/^([0-9]+|[一二三四五六七八九十]+) (.*)$/);
    const body = esc(m ? m[2] : line).replace(/\{\{(.+?)\}\}/g, '<span class="yomu-kw" data-action="yomu-kw">$1</span>');
    if (!m) return `<p class="yomu-p">${body}</p>`;
    const item = !/^[0-9]/.test(m[1]);
    return `<p class="yomu-p ${item ? "is-item" : "is-kou"}"><span class="yomu-num">${m[1]}</span>${body}</p>`;
  }

  // 条ごとの「説明」。たたんだ状態で表示する
  function explainHtml(law, a) {
    const S = (window.HYOGO_SETSUMEI && window.HYOGO_SETSUMEI[law.id]) || {};
    const e = S[a.id];
    if (!e) return "";
    const rows = [["わかりやすく言うと", e.plain], ["なぜ大事か", e.why], ["キーワード", (e.keywords || []).join("／")],
      ["間違えやすい所", e.pitfall], ["学校での具体例", e.example]];
    return `<details class="yomu-exp"><summary>説明</summary>
      ${rows.filter((r) => r[1]).map((r) => `<p><b>${r[0]}</b>${esc(r[1])}</p>`).join("")}
      <p class="flat-meta">出典：${esc(e.source.name)} ${esc(a.no)}<br><a href="${e.source.url}" target="_blank" rel="noopener">${esc(e.source.url)}</a><br>確認日 ${esc(e.source.checkedDate)}</p>
    </details>`;
  }

  // いま読んでいる条の場所を覚える
  let current = null;
  let timer = null;
  function topArticle() {
    const bar = document.querySelector(".yomu-bar");
    if (!bar) return null;
    const line = bar.getBoundingClientRect().bottom + 24;
    let found = null;
    document.querySelectorAll(".yomu-art").forEach((el) => {
      if (!found || el.getBoundingClientRect().top <= line) found = el;
    });
    return found;
  }
  function remember() {
    if (!current || !document.querySelector("#view-yomu.active .yomu-art")) return;
    const el = topArticle();
    if (!el) return;
    pref.last = current;
    pref.pos[current] = el.dataset.art;
    const now = document.getElementById("yomuNow");
    if (now) now.textContent = el.dataset.art;
    save();
  }
  window.addEventListener("scroll", () => {
    clearTimeout(timer);
    timer = setTimeout(remember, 150);
  }, { passive: true });

  function jump(artId) {
    requestAnimationFrame(() => {
      const el = document.querySelector(`.yomu-art[data-art="${artId}"]`);
      if (!el) return;
      if (el === document.querySelector(".yomu-art")) window.scrollTo({ top: 0, behavior: "instant" });
      else el.scrollIntoView({ block: "start", behavior: "instant" });
      remember();
    });
  }

  function renderToc(container, lawId) {
    const law = LAWS[lawId] || LAWS.kihonho;
    const lastLaw = pref.last && LAWS[pref.last];
    const resume = lastLaw && pref.pos[pref.last]
      ? `<button type="button" class="btn btn-primary yomu-resume" data-action="yomu-open" data-law="${lastLaw.id}" data-art="${esc(pref.pos[lastLaw.id])}">続きから読む（${lastLaw.name} ${esc(pref.pos[lastLaw.id])}）</button>`
      : "";
    container.innerHTML = `
      <h2 class="sec-head">読む</h2>
      ${resume}
      <div class="btn-row" style="margin-bottom:12px;">
        ${[LAWS.kihonho, LAWS.gakushiki].map((l) => `<button type="button" class="btn ${l.id === law.id ? "btn-navy" : "btn-sub"}" data-action="yomu-law" data-law="${l.id}" aria-pressed="${l.id === law.id}">${l.name}</button>`).join("")}
      </div>
      <p class="flat-meta">${law.note}</p>
      ${law.parts.map((part) => `
        ${part.title ? `<h3 class="yomu-part">${esc(part.title)}</h3>` : ""}
        <ul class="yomu-toc">
          ${part.articles.map((a) => `<li><button type="button" data-action="yomu-open" data-law="${law.id}" data-art="${a.id}"><b>${a.no}</b><span>${esc(a.label || "")}</span></button></li>`).join("")}
        </ul>`).join("")}
      <p class="flat-meta">短い見出しはアプリで付けたものです。</p>
    `;
  }

  function renderRead(container, lawId) {
    const law = LAWS[lawId];
    current = lawId;
    container.innerHTML = `
      <div class="yomu-bar">
        <button type="button" class="btn btn-sub btn-sm" data-action="yomu-toc">目次</button>
        <span class="yomu-title">${law.name} <span id="yomuNow">${allArticles(law)[0].no}</span></span>
        <button type="button" class="btn btn-sm ${pref.hide ? "btn-navy" : "btn-sub"}" data-action="yomu-hide" aria-pressed="${pref.hide}">語を隠す</button>
      </div>
      <div class="yomu-body ${pref.hide ? "is-hide" : ""}">
        ${law.parts.map((part) => `
          ${part.title ? `<h3 class="yomu-part">${esc(part.title)}</h3>` : ""}
          ${part.articles.map((a) => `
            <article class="yomu-art" data-art="${a.id}">
              <h4 class="yomu-head">${a.no}${a.label ? `<span>${esc(a.label)}</span>` : ""}</h4>
              ${a.lines.map(lineHtml).join("")}
              ${explainHtml(law, a)}
            </article>`).join("")}`).join("")}
        <p class="flat-meta">ここまで。出典：<a href="${law.url}" target="_blank" rel="noopener">e-Gov法令検索</a>（確認日 ${law.id === "gakushiki" ? "2026-12-26" : "2026-12-25"}）。短い見出しはアプリで付けたものです。</p>
      </div>
    `;
  }

  function toggleHide() {
    pref.hide = !pref.hide;
    save();
    const body = document.querySelector(".yomu-body");
    const btn = document.querySelector('[data-action="yomu-hide"]');
    if (!body || !btn) return;
    body.classList.toggle("is-hide", pref.hide);
    body.querySelectorAll(".yomu-kw.open").forEach((e) => e.classList.remove("open"));
    btn.classList.toggle("btn-navy", pref.hide);
    btn.classList.toggle("btn-sub", !pref.hide);
    btn.setAttribute("aria-pressed", String(pref.hide));
  }

  return { renderToc: renderToc, renderRead: renderRead, jump: jump, toggleHide: toggleHide };
})();
