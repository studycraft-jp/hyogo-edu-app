/* 兵庫県・小学校教員採用試験 勉強アプリ（試作版）本体
 * 外部ライブラリ不使用・端末内保存（localStorage）・オフラインPWA対応
 */
(function () {
  "use strict";

  const STORAGE_KEY = "hyogo_kyosai_state_v1";
  const BACKUP_SCHEMA_VERSION = 1;
  const REVIEW_INTERVALS = [1, 3, 7, 14]; // 日数：1日後・3日後・7日後・14日後

  const SUBJECTS = window.HYOGO_SUBJECTS;
  const EXTRA = window.HYOGO_EXTRA || { questions: [], cards: [], sets: [] };
  const ALL_CARDS = [
    ...(window.HYOGO_CARDS_KIHONHO || []),
    ...(window.HYOGO_CARDS_OTHER || []),
    ...EXTRA.cards
  ];
  const LAW_CATEGORY = "kyoshoku_law";
  const ALL_QUESTIONS = [...(window.HYOGO_QUESTIONS_LAW || []), ...EXTRA.questions];
  // 教育法規の「全問」は、法令別の内訳と同じ集め方にそろえる
  const LAW_QUESTIONS = ALL_QUESTIONS.filter((q) => q.categoryId === LAW_CATEGORY);
  const ALL_SETS = EXTRA.sets || [];
  // データがある追加分野だけを表示する
  const FIELDS = SUBJECTS.fields.filter((f) => ALL_CARDS.some((c) => c.categoryId === f.id));
  const CATEGORIES = [{ id: LAW_CATEGORY, name: "教育法規" }, ...FIELDS];

  const CARD_MAP = new Map(ALL_CARDS.map((c) => [c.id, c]));
  const QUESTION_MAP = new Map(ALL_QUESTIONS.map((q) => [q.id, q]));
  const LAW_MAP = new Map([...SUBJECTS.laws, ...FIELDS].map((l) => [l.id, l]));
  const SET_MAP = new Map(ALL_SETS.map((s) => [s.id, s]));
  const CORE_KIHONHO_CARDS = ALL_CARDS.filter((c) => c.isCoreKihonho);

  // ---------- 日付ユーティリティ（ローカル日付 YYYY-MM-DD） ----------
  function getTodayStr() {
    const d = new Date();
    return formatDateStr(d);
  }

  function formatDateStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function addDays(dateStr, days) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + days);
    return formatDateStr(dt);
  }

  function diffDays(fromStr, toStr) {
    const [y1, m1, d1] = fromStr.split("-").map(Number);
    const [y2, m2, d2] = toStr.split("-").map(Number);
    const t1 = new Date(y1, m1 - 1, d1).getTime();
    const t2 = new Date(y2, m2 - 1, d2).getTime();
    return Math.round((t2 - t1) / 86400000);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ---------- 状態管理 ----------
  function createDefaultState() {
    return {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      settings: {
        examDate: "", // 初期値は未設定（勝手な日付を入れない）
        dailyQuestions: 5, // 初期値5問
        dailyCards: 5, // 初期値5枚
        theme: "auto",
        focusMode: "kihon_gakushiki" // 'kihon_gakushiki'（初期値） | 'all'
      },
      questionRecords: {}, // { [qId]: { attempts, correct, lastResult, lastAnsweredAt, reviewStep, nextReviewDate } }
      cardRecords: {}, // { [cardId]: { status: 'unlearned'|'check'|'learned', reviews, lastReviewedAt, reviewStep, nextReviewDate } }
      dailyLog: {} // { [YYYY-MM-DD]: { questionsDone, cardsDone } }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      return normalizeState(parsed);
    } catch (e) {
      return createDefaultState();
    }
  }

  function normalizeState(obj) {
    const def = createDefaultState();
    if (!obj || typeof obj !== "object") return def;
    const s = obj.settings && typeof obj.settings === "object" ? obj.settings : {};
    const dq = Number(s.dailyQuestions);
    const dc = Number(s.dailyCards);
    return {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      settings: {
        examDate: typeof s.examDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.examDate) ? s.examDate : "",
        dailyQuestions: Number.isInteger(dq) && dq >= 1 && dq <= 30 ? dq : 5,
        dailyCards: Number.isInteger(dc) && dc >= 1 && dc <= 30 ? dc : 5,
        theme: ["auto", "light", "dark"].includes(s.theme) ? s.theme : "auto",
        focusMode: ["kihon_gakushiki", "all"].includes(s.focusMode) ? s.focusMode : "kihon_gakushiki"
      },
      questionRecords: obj.questionRecords && typeof obj.questionRecords === "object" ? obj.questionRecords : {},
      cardRecords: obj.cardRecords && typeof obj.cardRecords === "object" ? obj.cardRecords : {},
      dailyLog: obj.dailyLog && typeof obj.dailyLog === "object" ? obj.dailyLog : {}
    };
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      showToast("保存できませんでした。端末の空き容量を確認してください。");
    }
  }

  function applyTheme() {
    const root = document.documentElement;
    if (state.settings.theme === "light" || state.settings.theme === "dark") {
      root.setAttribute("data-theme", state.settings.theme);
    } else {
      root.removeAttribute("data-theme");
    }
  }

  // ---------- 学習記録・復習ロジック ----------
  function getTodayLog() {
    const today = getTodayStr();
    if (!state.dailyLog[today]) {
      state.dailyLog[today] = { questionsDone: 0, cardsDone: 0 };
    }
    return state.dailyLog[today];
  }

  // ---------- メイン2法令（教育基本法＋学施規）判定・相互リンク・順序ガイド ----------
  function isMainFocus(item) {
    return !!(item && (item.lawId === "kihonho" || item.lawId === "gakushiki"));
  }

  // 教育基本法と学施規のつながり（条文に根拠がある対応関係のみ）
  const CROSS_LAW_PAIRS = [
    ["card-kihon-05", "card-gakushiki-06", "義務教育の理念（教基法5条）と小学校の教育課程（学施規50〜52条）"],
    ["card-kihon-05", "card-gakushiki-03", "義務教育の保障（教基法5条）と学齢児童への懲戒制限（学施規26条）"],
    ["card-kihon-06", "card-gakushiki-06", "体系的な学校教育（教基法6条）と小学校の教育課程（学施規50〜52条）"],
    ["card-kihon-06", "card-gakushiki-01", "法律に定める学校（教基法6条）と学校教育法・施行令・学施規の位置付け"],
    ["card-kihon-13", "card-gakushiki-12", "学校・家庭・地域の連携協力（教基法13条）と学校評議員（学施規49条）"],
    ["card-kihon-16", "card-gakushiki-04", "教育行政（教基法16条）と設置者の定めによる職員会議（学施規48条）"],
    ["card-kihon-16", "card-gakushiki-10", "教育行政（教基法16条）と学校評価・設置者への報告（学施規66〜68条）"],
    ["card-kihon-18", "card-gakushiki-01", "法令の制定（教基法18条）と学校教育法・施行令・学施規の3段階"]
  ];

  function getCrossLawLinks(cardId, extraCardIds) {
    const out = [];
    const seen = new Set();
    function add(targetId, label) {
      if (!targetId || targetId === cardId || seen.has(targetId) || !CARD_MAP.has(targetId)) return;
      seen.add(targetId);
      out.push({ card: CARD_MAP.get(targetId), label: label || "" });
    }
    CROSS_LAW_PAIRS.forEach(([a, b, desc]) => {
      if (a === cardId) add(b, desc);
      else if (b === cardId) add(a, desc);
    });
    (extraCardIds || []).forEach((id) => add(id, ""));
    return out;
  }

  const STUDY_GUIDE_STEPS = [
    {
      no: 1,
      title: "教育基本法の全体像（前文と4つの章）",
      cardId: "card-kihon-00",
      setId: "set-kihon-01",
      lawId: "kihonho",
      checkCards: ["card-kihon-00"]
    },
    {
      no: 2,
      title: "教育基本法 第1条・第2条（目的と5つの目標）",
      cardId: "card-kihon-01",
      setId: "set-kihon-01",
      lawId: "kihonho",
      checkCards: ["card-kihon-01", "card-kihon-02"]
    },
    {
      no: 3,
      title: "学施規の教育課程（第50条〜第54条）",
      cardId: "card-gakushiki-06",
      setId: "set-gakushiki-02",
      lawId: "gakushiki",
      checkCards: ["card-gakushiki-06", "card-gakushiki-07"]
    },
    {
      no: 4,
      title: "教育基本法 第3条〜第6条（生涯学習・機会均等・義務教育・学校教育）",
      cardId: "card-kihon-03",
      setId: "set-kihon-02",
      lawId: "kihonho",
      checkCards: ["card-kihon-03", "card-kihon-04", "card-kihon-05", "card-kihon-06"]
    },
    {
      no: 5,
      title: "学施規の校長と学校運営（指導要録・出席簿・懲戒・職員会議など）",
      cardId: "card-gakushiki-01",
      setId: "set-gakushiki-01",
      lawId: "gakushiki",
      checkCards: ["card-gakushiki-01", "card-gakushiki-02", "card-gakushiki-04"]
    },
    {
      no: 6,
      title: "教育基本法 第7条〜第13条（大学・私立学校・教員・家庭・幼児・社会・連携）",
      cardId: "card-kihon-07",
      setId: "set-kihon-03",
      lawId: "kihonho",
      checkCards: ["card-kihon-09", "card-kihon-10", "card-kihon-13"]
    },
    {
      no: 7,
      title: "学施規の校務分掌・主任・学校評議員・学級数",
      cardId: "card-gakushiki-11",
      setId: "set-gakushiki-03",
      lawId: "gakushiki",
      checkCards: ["card-gakushiki-09", "card-gakushiki-10", "card-gakushiki-11"]
    },
    {
      no: 8,
      title: "教育基本法 第14条〜第18条と全体の復習",
      cardId: "card-kihon-16",
      setId: "set-kihon-04",
      lawId: "kihonho",
      checkCards: ["card-kihon-14", "card-kihon-15", "card-kihon-16", "card-kihon-17", "card-kihon-18"]
    },
    {
      no: 9,
      title: "学施規の授業時数と特別の教育課程（別表第一・第56条）",
      cardId: "card-gakushiki-15",
      setId: "set-gakushiki-04",
      lawId: "gakushiki",
      checkCards: ["card-gakushiki-15", "card-gakushiki-16", "card-gakushiki-17"]
    },
    {
      no: 10,
      title: "学施規の記録と校長の仕事（指導要録・懲戒・表簿）",
      cardId: "card-gakushiki-19",
      setId: "set-gakushiki-05",
      lawId: "gakushiki",
      checkCards: ["card-gakushiki-19", "card-gakushiki-20", "card-gakushiki-21"]
    },
    {
      no: 11,
      title: "学施規の卒業・休業日・学校評価のくわしい所",
      cardId: "card-gakushiki-23",
      setId: "set-gakushiki-06",
      lawId: "gakushiki",
      checkCards: ["card-gakushiki-23", "card-gakushiki-24", "card-gakushiki-25"]
    },
    {
      no: 12,
      title: "学施規の学校の基礎と職員（学則・校長の資格・支える職員）",
      cardId: "card-gakushiki-29",
      setId: "set-gakushiki-07",
      lawId: "gakushiki",
      checkCards: ["card-gakushiki-28", "card-gakushiki-29", "card-gakushiki-30"]
    }
  ];

  function isGuideStepDone(step) {
    const cardsOk = step.checkCards.length > 0 && step.checkCards.every((cid) => !CARD_MAP.has(cid) || getCardStatus(cid) === "learned");
    if (cardsOk) return true;
    if (step.setId && SET_MAP.has(step.setId)) {
      const qs = ALL_QUESTIONS.filter((q) => q.setId === step.setId);
      if (qs.length > 0 && qs.every((q) => state.questionRecords[q.id])) return true;
    }
    return false;
  }

  function sortDuePriority(list, records) {
    return [...list].sort((a, b) => {
      const pa = isMainFocus(a) ? 0 : 1;
      const pb = isMainFocus(b) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return records[a.id].nextReviewDate.localeCompare(records[b.id].nextReviewDate);
    });
  }

  function getDueQuestions() {
    const today = getTodayStr();
    const list = ALL_QUESTIONS.filter((q) => {
      const rec = state.questionRecords[q.id];
      return rec && rec.nextReviewDate && rec.nextReviewDate <= today;
    });
    return sortDuePriority(list, state.questionRecords);
  }

  function getTodayWrongQuestions() {
    const today = getTodayStr();
    return ALL_QUESTIONS.filter((q) => {
      const rec = state.questionRecords[q.id];
      return rec && rec.lastAnsweredAt === today && rec.lastResult !== "correct";
    });
  }

  function getDueCards() {
    const today = getTodayStr();
    const list = ALL_CARDS.filter((c) => {
      const rec = state.cardRecords[c.id];
      return rec && rec.nextReviewDate && rec.nextReviewDate <= today;
    });
    return sortDuePriority(list, state.cardRecords);
  }

  function recordQuestionAnswer(q, isCorrect, isDontKnow) {
    const today = getTodayStr();
    const prev = state.questionRecords[q.id] || {
      attempts: 0,
      correct: 0,
      lastResult: null,
      lastAnsweredAt: null,
      reviewStep: -1,
      nextReviewDate: null
    };
    const next = { ...prev };
    next.attempts += 1;
    next.lastAnsweredAt = today;

    if (isCorrect) {
      next.correct += 1;
      next.lastResult = "correct";
      // 復習に入っていた問題なら次の間隔へ進める（1→3→7→14日）
      // 同じ日の解き直しでは間隔を進めない
      const sameDayRetry = prev.lastAnsweredAt === today && prev.nextReviewDate > today;
      if (prev.nextReviewDate && !sameDayRetry) {
        const nextStep = Math.min((prev.reviewStep >= 0 ? prev.reviewStep + 1 : 0), REVIEW_INTERVALS.length - 1);
        next.reviewStep = nextStep;
        next.nextReviewDate = addDays(today, REVIEW_INTERVALS[nextStep]);
      }
    } else {
      next.lastResult = isDontKnow ? "dontknow" : "wrong";
      // 間違えたら最初（1日後）に戻す
      next.reviewStep = 0;
      next.nextReviewDate = addDays(today, REVIEW_INTERVALS[0]);

      // 間違えた問題の条文を暗記カードの復習にも入れる
      if (q.cardId && CARD_MAP.has(q.cardId)) {
        const cPrev = state.cardRecords[q.cardId] || {
          status: "unlearned",
          reviews: 0,
          lastReviewedAt: null,
          reviewStep: -1,
          nextReviewDate: null
        };
        state.cardRecords[q.cardId] = {
          ...cPrev,
          status: "check",
          reviewStep: 0,
          nextReviewDate: addDays(today, REVIEW_INTERVALS[0])
        };
      }
    }

    state.questionRecords[q.id] = next;
    const log = getTodayLog();
    log.questionsDone += 1;
    saveState();
    updateReviewBadge();
  }

  function recordCardResult(cardId, result) {
    // result: 'learned' | 'check'
    const today = getTodayStr();
    const prev = state.cardRecords[cardId] || {
      status: "unlearned",
      reviews: 0,
      lastReviewedAt: null,
      reviewStep: -1,
      nextReviewDate: null
    };
    const next = { ...prev };
    next.reviews += 1;
    next.lastReviewedAt = today;

    if (result === "learned") {
      next.status = "learned";
      const nextStep = prev.status === "learned" && prev.reviewStep >= 0
        ? Math.min(prev.reviewStep + 1, REVIEW_INTERVALS.length - 1)
        : 0;
      next.reviewStep = nextStep;
      next.nextReviewDate = addDays(today, REVIEW_INTERVALS[nextStep]);
    } else {
      next.status = "check";
      next.reviewStep = 0;
      next.nextReviewDate = addDays(today, REVIEW_INTERVALS[0]);
    }

    state.cardRecords[cardId] = next;
    const log = getTodayLog();
    log.cardsDone += 1;
    saveState();
    updateReviewBadge();
  }

  function getCardStatus(cardId) {
    const rec = state.cardRecords[cardId];
    return rec ? rec.status : "unlearned";
  }

  function getKihonhoMasteredCount() {
    return CORE_KIHONHO_CARDS.filter((c) => getCardStatus(c.id) === "learned").length;
  }

  // 学習が少ない分野から順に、1つずつ取り出して並べる
  function mixByCategory(candidates, studied) {
    const groups = CATEGORIES.map((cat) => ({
      count: studied.filter((x) => x.categoryId === cat.id).length,
      list: candidates.filter((x) => x.categoryId === cat.id)
    }));
    const mixed = [];
    while (groups.some((g) => g.list.length > 0)) {
      const next = groups.filter((g) => g.list.length > 0).sort((a, b) => a.count - b.count)[0];
      mixed.push(next.list.shift());
      next.count += 1;
    }
    return mixed;
  }

  // メイン2法令は「教基法3：学施規2」の順で混ぜる（片方が尽きたらもう片方）
  function mixMainLaws(list) {
    const k = list.filter((x) => x.lawId === "kihonho");
    const g = list.filter((x) => x.lawId === "gakushiki");
    const out = [];
    const pattern = ["k", "g", "k", "g", "k"];
    for (let i = 0; k.length > 0 || g.length > 0; i += 1) {
      const first = pattern[i % pattern.length] === "k" ? k : g;
      const other = first === k ? g : k;
      out.push((first.length > 0 ? first : other).shift());
    }
    return out;
  }

  function getTodayQueueQuestions() {
    const limit = state.settings.dailyQuestions;
    const due = getDueQuestions();
    const dueIds = new Set(due.map((q) => q.id));
    const focusOnly = state.settings.focusMode === "kihon_gakushiki";
    const pool = focusOnly ? ALL_QUESTIONS.filter(isMainFocus) : ALL_QUESTIONS;
    const unseenRaw = pool.filter((q) => !state.questionRecords[q.id] && !dueIds.has(q.id));
    const unseen = focusOnly
      ? mixMainLaws(unseenRaw)
      : mixByCategory(unseenRaw, ALL_QUESTIONS.filter((q) => state.questionRecords[q.id]));
    const rest = pool.filter((q) => state.questionRecords[q.id] && !dueIds.has(q.id));
    return [...due, ...unseen, ...rest].slice(0, limit);
  }

  function getTodayQueueCards() {
    const limit = state.settings.dailyCards;
    const due = getDueCards();
    const dueIds = new Set(due.map((c) => c.id));
    const focusOnly = state.settings.focusMode === "kihon_gakushiki";
    const pool = focusOnly ? ALL_CARDS.filter(isMainFocus) : ALL_CARDS;
    const check = pool.filter((c) => getCardStatus(c.id) === "check" && !dueIds.has(c.id));
    const checkIds = new Set(check.map((c) => c.id));
    const unseenRaw = pool.filter((c) => getCardStatus(c.id) === "unlearned" && !dueIds.has(c.id) && !checkIds.has(c.id));
    const unseen = focusOnly
      ? mixMainLaws(unseenRaw)
      : mixByCategory(unseenRaw, ALL_CARDS.filter((c) => getCardStatus(c.id) !== "unlearned"));
    const rest = pool.filter((c) => !dueIds.has(c.id) && !checkIds.has(c.id) && getCardStatus(c.id) === "learned");
    return [...due, ...check, ...unseen, ...rest].slice(0, limit);
  }

  // ---------- UI状態 ----------
  const ui = {
    activeTab: "home",
    // 暗記タブ状態
    memSubject: "kyoshoku_law", // 分野ID
    memFilter: "kihonho", // 法規: 'kihonho' | 'other' | 'compare' / 追加分野: 'all' | カードの種類
    matchDir: "name_to_desc", // 当てっこの向き
    matchKind: "term", // 'person' | 'term'
    matchItem: null,
    matchAnswered: null,
    memMode: "list", // 'list' | 'flash' | 'cloze' | 'numquiz'
    memSearch: "",
    memStatus: "all", // カード・穴埋めで出すもの: 'all' | 'check' | 'unlearned'
    memBase: null, // 絞り込む前の一覧
    memCardList: [],
    memCardIdx: 0,
    flashFlipped: false,
    flashFrontType: "title", // 'title' | 'blank'
    clozeLevel: 1, // 1 | 2 | 3
    clozeRevealed: new Set(),
    clozeFullShown: false,
    numQuizDir: "title_to_no", // 'title_to_no' | 'no_to_title' | 'kw_to_no'
    numQuizItem: null,
    numQuizAnswered: null,
    memReturnContext: null, // 解説から暗記カードに飛んだときの戻り先

    memOptOpen: false, // 暗記の設定欄を開いているか

    // 読む状態
    yomuLaw: null, // 読んでいる法令（nullは目次）
    yomuTocLaw: "kihonho",

    // 演習・クイズ状態
    practiceLawId: null, // null=分野・法令選択, lawId=分野または法令画面
    practiceSetId: null, // 小テーマ（1セット）選択時のID
    quizSession: null // { title, questions, idx, selected, isDontKnow, correctCount, returnTab }
  };

  // ---------- トースト＆モーダル ----------
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  }

  let modalConfirmHandler = null;
  function openModal(title, body, confirmText, onConfirm) {
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").textContent = body;
    document.getElementById("modalConfirmBtn").textContent = confirmText || "実行する";
    modalConfirmHandler = onConfirm;
    document.getElementById("modalBackdrop").hidden = false;
  }

  function closeModal() {
    document.getElementById("modalBackdrop").hidden = true;
    modalConfirmHandler = null;
  }

  // ---------- タブ切替 ----------
  // ----- 画面の履歴：端末の「戻る」やスワイプで、前の画面の同じ位置に戻る -----
  const nav = { stack: [], i: 0 };

  function screenKey() {
    return [
      ui.activeTab,
      ui.activeTab === "practice" ? `${ui.practiceLawId || ""}/${ui.practiceSetId || ""}/${ui.quizSession ? "quiz" : ""}` : "",
      ui.activeTab === "memorize" && ui.memReturnContext ? "from" : "",
      ui.activeTab === "yomu" ? ui.yomuLaw || "" : ""
    ].join("|");
  }

  function navSave() {
    const e = nav.stack[nav.i];
    if (!e) return;
    e.ui = Object.assign({}, ui);
    e.y = window.scrollY;
  }

  function navInit() {
    nav.stack = [{ ui: Object.assign({}, ui), y: 0 }];
    nav.i = 0;
    history.scrollRestoration = "manual";
    history.replaceState({ i: 0 }, "");
    window.addEventListener("popstate", (e) => {
      const i = e.state && typeof e.state.i === "number" ? e.state.i : 0;
      const entry = nav.stack[i];
      navSave();
      nav.i = entry ? i : 0;
      const target = nav.stack[nav.i];
      Object.assign(ui, target.ui);
      switchTab(ui.activeTab);
      window.scrollTo(0, target.y);
    });
  }

  // 操作の前後で画面が変わったら、履歴を1つ積む
  function navRun(fn) {
    const before = screenKey();
    navSave();
    fn();
    if (screenKey() === before) return;
    nav.i += 1;
    nav.stack.length = nav.i;
    nav.stack.push({ ui: Object.assign({}, ui), y: 0 });
    history.pushState({ i: nav.i }, "");
    window.scrollTo(0, 0);
  }

  // 「戻る」系のボタン：履歴があれば前の画面へ
  function navBack(skipQuiz) {
    let n = 1;
    if (skipQuiz) {
      while (nav.i - n > 0 && nav.stack[nav.i - n].ui.quizSession) n += 1;
    }
    if (nav.i - n < 0) return false;
    history.go(-n);
    return true;
  }

  function switchTab(tabName) {
    ui.activeTab = tabName;
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    const target = document.getElementById(`view-${tabName}`);
    if (target) target.classList.add("active");

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });

    window.scrollTo({ top: 0, behavior: "instant" });
    renderActiveTab();
  }

  function updateReviewBadge() {
    const count = getDueQuestions().length + getDueCards().length;
    const badge = document.getElementById("reviewBadge");
    if (count > 0) {
      badge.textContent = String(count);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  function renderActiveTab() {
    updateReviewBadge();
    if (ui.activeTab === "home") renderHome();
    else if (ui.activeTab === "memorize") renderMemorize();
    else if (ui.activeTab === "yomu") renderYomu();
    else if (ui.activeTab === "practice") renderPractice();
    else if (ui.activeTab === "review") renderReview();
    else if (ui.activeTab === "record") renderRecord();
  }

  function renderYomu() {
    const container = document.getElementById("view-yomu");
    if (ui.yomuLaw) window.HYOGO_YOMU_VIEW.renderRead(container, ui.yomuLaw);
    else window.HYOGO_YOMU_VIEW.renderToc(container, ui.yomuTocLaw);
  }

  function categoryStats(catId) {
    const qs = ALL_QUESTIONS.filter((q) => q.categoryId === catId);
    const cards = ALL_CARDS.filter((c) => c.categoryId === catId);
    let attempts = 0;
    let correct = 0;
    let solved = 0;
    qs.forEach((q) => {
      const r = state.questionRecords[q.id];
      if (r) {
        solved += 1;
        attempts += r.attempts;
        correct += r.correct;
      }
    });
    return {
      total: qs.length,
      solved,
      attempts,
      correct,
      cards: cards.length,
      learned: cards.filter((c) => getCardStatus(c.id) === "learned").length
    };
  }

  function categoryRowsHtml() {
    return CATEGORIES.map((cat) => {
      const s = categoryStats(cat.id);
      const acc = s.attempts > 0 ? `${Math.round((s.correct / s.attempts) * 100)}%` : "未挑戦";
      const cardPct = s.cards > 0 ? Math.round((s.learned / s.cards) * 100) : 0;
      return `
        <li>
          <button type="button" class="flat-row" data-action="open-category" data-cat="${cat.id}">
            <div>
              <div class="flat-title">${escapeHtml(cat.name)}</div>
              <div class="flat-meta">問題 ${s.solved}/${s.total}問・暗記 ${s.learned}/${s.cards}枚（${cardPct}%）</div>
            </div>
            <div class="flat-right">
              <span class="badge ${s.attempts > 0 && s.correct / s.attempts >= 0.8 ? "badge-ok" : ""}">正答率 ${acc}</span>
            </div>
            <div class="prog-bar"><span class="${cardPct === 100 ? "is-ok" : ""}" style="width:${cardPct}%"></span></div>
          </button>
        </li>
      `;
    }).join("");
  }

  // =========================================================================
  // 1. ホーム画面
  // =========================================================================
  function renderHome() {
    const container = document.getElementById("view-home");
    const today = getTodayStr();
    const log = getTodayLog();
    const dueQ = getDueQuestions();
    const dueC = getDueCards();

    const targetQ = state.settings.dailyQuestions;
    const targetC = state.settings.dailyCards;
    const doneTotal = Math.min(log.questionsDone, targetQ) + Math.min(log.cardsDone, targetC);
    const targetTotal = targetQ + targetC;
    const pct = targetTotal > 0 ? Math.min(100, Math.round((doneTotal / targetTotal) * 100)) : 0;
    const r = 36;
    const circ = 2 * Math.PI * r;
    const dashOffset = circ * (1 - pct / 100);

    // 試験日カウントダウン
    let countdownHtml = "";
    if (!state.settings.examDate) {
      countdownHtml = `
        <div class="countdown-bar">
          <div class="countdown-main">
            <div class="countdown-days">試験日：未設定</div>
            <div class="countdown-sub">兵庫県（神戸市以外）・小学校区分</div>
          </div>
          <button type="button" class="btn btn-sub btn-sm" data-action="go-settings">設定する</button>
        </div>
      `;
    } else {
      const rem = diffDays(today, state.settings.examDate);
      const label = rem > 0 ? `あと ${rem} 日` : rem === 0 ? "試験当日" : `試験日から ${Math.abs(rem)} 日経過`;
      countdownHtml = `
        <div class="countdown-bar">
          <div class="countdown-main">
            <div class="countdown-days ${rem <= 30 && rem >= 0 ? "is-red" : ""}">${escapeHtml(label)}</div>
            <div class="countdown-sub">設定日：${escapeHtml(state.settings.examDate)}（兵庫県・小学校）</div>
          </div>
          <button type="button" class="btn btn-sub btn-sm" data-action="go-settings">変更</button>
        </div>
      `;
    }

    const kihonLearned = getKihonhoMasteredCount();
    const kihonTotal = CORE_KIHONHO_CARDS.length;

    // メイン2法令（教育基本法・学校教育法施行規則）の大きな進捗カード用集計
    function mainLawStats(lawId) {
      const qs = ALL_QUESTIONS.filter((q) => q.lawId === lawId);
      const solved = qs.filter((q) => state.questionRecords[q.id]).length;
      let attempts = 0;
      let correct = 0;
      qs.forEach((q) => {
        const r = state.questionRecords[q.id];
        if (r) {
          attempts += r.attempts;
          correct += r.correct;
        }
      });
      const acc = attempts > 0 ? `${Math.round((correct / attempts) * 100)}%` : "未挑戦";
      const cards = ALL_CARDS.filter((c) => c.lawId === lawId);
      const learned = cards.filter((c) => getCardStatus(c.id) === "learned").length;
      const pctCard = cards.length > 0 ? Math.round((learned / cards.length) * 100) : 0;
      return { totalQ: qs.length, solved, acc, attempts, correct, totalC: cards.length, learned, pctCard };
    }

    const kihonSt = mainLawStats("kihonho");
    const gakuSt = mainLawStats("gakushiki");
    const isFocusMain = state.settings.focusMode === "kihon_gakushiki";
    const guideDoneCount = STUDY_GUIDE_STEPS.filter(isGuideStepDone).length;

    const guideStepsHtml = STUDY_GUIDE_STEPS.map((st) => {
      const done = isGuideStepDone(st);
      const hasSet = st.setId && SET_MAP.has(st.setId);
      const hasCard = st.cardId && CARD_MAP.has(st.cardId);
      return `
        <li class="guide-item ${done ? "is-done" : ""}">
          <div class="guide-top">
            <div class="guide-step-title">${st.no}. ${escapeHtml(st.title)}</div>
            <span class="badge ${done ? "badge-ok" : ""}">${done ? "済" : "これから"}</span>
          </div>
          <div class="guide-actions">
            ${hasCard ? `<button type="button" class="btn btn-sub btn-sm" data-action="guide-to-card" data-card-id="${st.cardId}">暗記カード</button>` : ""}
            <button type="button" class="btn btn-navy btn-sm" data-action="guide-to-quiz" data-law="${st.lawId}" data-set="${hasSet ? st.setId : ""}">問題へ</button>
          </div>
        </li>
      `;
    }).join("");

    // 分野別（法令別）の集計
    const lawRowsHtml = SUBJECTS.laws.map((law) => {
      const qs = ALL_QUESTIONS.filter((q) => q.lawId === law.id);
      const solved = qs.filter((q) => state.questionRecords[q.id]).length;
      let attempts = 0;
      let correct = 0;
      qs.forEach((q) => {
        const r = state.questionRecords[q.id];
        if (r) {
          attempts += r.attempts;
          correct += r.correct;
        }
      });
      const acc = attempts > 0 ? `${Math.round((correct / attempts) * 100)}%` : "未挑戦";
      const cards = ALL_CARDS.filter((c) => c.lawId === law.id);
      const learnedCards = cards.filter((c) => getCardStatus(c.id) === "learned").length;
      const barPct = qs.length > 0 ? Math.round((solved / qs.length) * 100) : 0;

      return `
        <li>
          <button type="button" class="flat-row" data-action="open-law-practice" data-law="${law.id}">
            <div>
              <div class="flat-title">${escapeHtml(law.name)}</div>
              <div class="flat-meta">問題 ${solved}/${qs.length}問・暗記 ${learnedCards}/${cards.length}枚${law.id === "kihonho" ? "（比較カードを含む）" : ""}</div>
            </div>
            <div class="flat-right">
              <span class="badge ${attempts > 0 && correct / attempts >= 0.8 ? "badge-ok" : ""}">正答率 ${acc}</span>
            </div>
            <div class="prog-bar"><span class="${barPct === 100 ? "is-ok" : ""}" style="width:${barPct}%"></span></div>
          </button>
        </li>
      `;
    }).join("");

    // 将来追加予定の分野
    const futureRowsHtml = SUBJECTS.categories
      .filter((c) => !c.active && !FIELDS.some((f) => f.group === c.id))
      .map((c) => `
        <li>
          <div class="flat-row">
            <div>
              <div class="flat-title">${escapeHtml(c.name)}</div>
              <div class="flat-meta">${escapeHtml(c.note)}</div>
            </div>
            <span class="badge">準備中</span>
          </div>
        </li>
      `).join("");

    const homeLawCard = (lawId, title, st) => `
      <div class="focus-card">
        <div class="focus-card-head">
          <span class="focus-card-title">${title}</span>
          ${st.attempts > 0 ? `<span class="badge ${st.correct / st.attempts >= 0.8 ? "badge-ok" : "badge-navy"}">正答率 ${st.acc}</span>` : ""}
        </div>
        <div class="focus-card-stats">覚えた ${st.learned}/${st.totalC}枚・解いた ${st.solved}/${st.totalQ}問</div>
        <div class="prog-bar"><span class="${st.pctCard === 100 ? "is-ok" : ""}" style="width:${st.pctCard}%"></span></div>
        <div class="btn-row" style="margin-top:10px;">
          <button type="button" class="btn btn-navy" data-action="home-cards" data-law="${lawId}">覚える</button>
          <button type="button" class="btn btn-primary" data-action="open-law-practice" data-law="${lawId}">解く</button>
        </div>
      </div>`;

    container.innerHTML = `
      ${state.settings.examDate ? countdownHtml : ""}

      <div class="main-focus-grid">
        ${homeLawCard("kihonho", "教育基本法", kihonSt)}
        ${homeLawCard("gakushiki", "学施規（小学校の主な条文）", gakuSt)}
      </div>

      <h2 class="sec-head">今日やること</h2>
      ${isFocusMain ? "" : '<p class="sec-sub">全分野からバランスよく出題します。</p>'}
      <div class="today-box">
        <div class="ring-wrap" aria-label="今日の進み具合 ${pct}%">
          <svg class="ring-svg" viewBox="0 0 88 88">
            <circle class="ring-track" cx="44" cy="44" r="${r}"></circle>
            <circle class="ring-fill" cx="44" cy="44" r="${r}"
              stroke-dasharray="${circ.toFixed(1)}"
              stroke-dashoffset="${dashOffset.toFixed(1)}"></circle>
          </svg>
          <div class="ring-center">
            <span class="ring-val">${pct}%</span>
            <span class="ring-lbl">${doneTotal}/${targetTotal}</span>
          </div>
        </div>
        <div class="today-info">
          <div class="today-line">
            <span>今日の問題（復習優先）</span>
            <b>${log.questionsDone} / ${targetQ}問</b>
          </div>
          <div class="today-line">
            <span>今日の暗記（復習優先）</span>
            <b>${log.cardsDone} / ${targetC}枚</b>
          </div>
          <div class="flat-meta">
            期限の復習：問題 ${dueQ.length}問・暗記 ${dueC.length}枚
          </div>
        </div>
      </div>

      <div class="btn-row" style="margin-bottom: 14px;">
        <button type="button" class="btn btn-primary" data-action="start-today-quiz">今日の問題へ</button>
        <button type="button" class="btn btn-navy" data-action="start-today-cards">今日の暗記へ</button>
      </div>

      ${state.settings.examDate ? "" : `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:14px;">
        <span class="flat-meta">試験日：未設定</span>
        <button type="button" class="btn btn-sub btn-sm" data-action="go-settings">設定する</button>
      </div>`}

      <h2 class="sec-head">勉強の順序ガイド（${guideDoneCount}/${STUDY_GUIDE_STEPS.length} 済）</h2>
      ${(() => {
        const nextStep = STUDY_GUIDE_STEPS.find((s) => !isGuideStepDone(s)) || STUDY_GUIDE_STEPS[STUDY_GUIDE_STEPS.length - 1];
        const nextHasSet = nextStep.setId && SET_MAP.has(nextStep.setId);
        const nextHasCard = nextStep.cardId && CARD_MAP.has(nextStep.cardId);
        return `
          <div class="guide-item" style="margin-bottom:8px;">
            <div class="guide-top">
              <div class="guide-step-title">次のおすすめ：${nextStep.no}. ${escapeHtml(nextStep.title)}</div>
              <span class="badge badge-navy">${guideDoneCount === STUDY_GUIDE_STEPS.length ? "全済" : "次"}</span>
            </div>
            <div class="guide-actions">
              ${nextHasCard ? `<button type="button" class="btn btn-sub btn-sm" data-action="guide-to-card" data-card-id="${nextStep.cardId}">暗記カード</button>` : ""}
              <button type="button" class="btn btn-navy btn-sm" data-action="guide-to-quiz" data-law="${nextStep.lawId}" data-set="${nextHasSet ? nextStep.setId : ""}">問題へ</button>
            </div>
          </div>
        `;
      })()}
      <details class="other-fields-details">
        <summary>全${STUDY_GUIDE_STEPS.length}ステップの一覧を開く／閉じる（${guideDoneCount}/${STUDY_GUIDE_STEPS.length} 済）</summary>
        <ul class="guide-list" style="margin-top:10px; margin-bottom:0;">${guideStepsHtml}</ul>
      </details>

      <details class="other-fields-details">
        <summary>その他の分野の進み具合を見る（演習・暗記タブからも選べます）</summary>
        <div style="margin-top:10px;">
          <h3 class="sec-head" style="font-size:15px; margin-top:4px;">分野別</h3>
          <ul class="flat-list">${categoryRowsHtml()}</ul>
          <h3 class="sec-head" style="font-size:15px;">教育法規（法令別）</h3>
          <ul class="flat-list">${lawRowsHtml}</ul>
          <h3 class="sec-head" style="font-size:15px;">今後追加予定の分野</h3>
          <ul class="flat-list">${futureRowsHtml}</ul>
        </div>
      </details>
    `;
  }

  // =========================================================================
  // 2. 暗記画面
  // =========================================================================
  function getFilteredCards() {
    let list = ALL_CARDS.filter((c) => c.categoryId === ui.memSubject);
    if (ui.memSubject !== LAW_CATEGORY) {
      if (ui.memFilter !== "all") list = list.filter((c) => c.cardType === ui.memFilter);
    } else if (ui.memFilter === "kihonho") {
      list = list.filter((c) => c.lawId === "kihonho" && c.cardType !== "compare");
    } else if (ui.memFilter === "compare") {
      list = list.filter((c) => c.cardType === "compare");
    } else {
      list = list.filter((c) => c.lawId !== "kihonho" && c.cardType !== "compare");
    }

    const q = ui.memSearch.trim();
    if (q) {
      list = list.filter((c) => {
        const hay = [
          c.articleNo,
          c.title,
          c.oneLine,
          c.lawName,
          ...(c.keywords || []),
          ...(c.textSegments || [])
        ].join(" ");
        return hay.includes(q);
      });
    }
    return list;
  }

  function renderHighlightedText(segments) {
    return segments
      .map((seg) => {
        const html = escapeHtml(seg).replace(/\{\{(.+?)\}\}/g, '<mark class="kw-mark">$1</mark>');
        return `<p class="article-para">${html}</p>`;
      })
      .join("");
  }

  function renderClozeText(card, level) {
    // レベル1: 最初の1〜2キーワードを隠す / レベル2: すべてのキーワードを隠す / レベル3: ほぼ全文を隠す
    if (level === 3) {
      if (ui.clozeFullShown) {
        return `
          <div class="cloze-full-box" data-action="toggle-cloze-full">
            <div class="article-text">${renderHighlightedText(card.textSegments)}</div>
            <div class="flat-meta" style="text-align:center; margin-top:8px;">タップで再び隠す</div>
          </div>
        `;
      }
      return `
        <div class="cloze-full-box" data-action="toggle-cloze-full">
          <div class="cloze-full-mask">
            内容を頭の中で思い出してからタップしてください<br>
            <span style="font-size:13px; color:var(--ink-soft);">ヒント：${escapeHtml(card.oneLine)}</span>
          </div>
        </div>
      `;
    }

    let kwIndex = 0;
    const htmlParas = card.textSegments.map((seg) => {
      const replaced = escapeHtml(seg).replace(/\{\{(.+?)\}\}/g, (_, word) => {
        const idx = kwIndex++;
        const shouldHide = level === 2 || idx === 0;
        if (!shouldHide) {
          return `<mark class="kw-mark">${word}</mark>`;
        }
        const isRev = ui.clozeRevealed.has(idx);
        return `<button type="button" class="cloze-blank ${isRev ? "revealed" : ""}" data-action="toggle-cloze-blank" data-idx="${idx}" aria-pressed="${isRev}">${word}</button>`;
      });
      return `<p class="article-para">${replaced}</p>`;
    });
    return `<div class="article-text">${htmlParas.join("")}</div>`;
  }

  function buildNumberQuizQuestion() {
    const pool = CORE_KIHONHO_CARDS;
    const correctCard = pool[Math.floor(Math.random() * pool.length)];
    const others = pool.filter((c) => c.id !== correctCard.id);
    // シャッフルして3つ選ぶ
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    const choicesCards = [correctCard, ...others.slice(0, 3)];
    for (let i = choicesCards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [choicesCards[i], choicesCards[j]] = [choicesCards[j], choicesCards[i]];
    }

    const dir = ui.numQuizDir;
    let prompt = "";
    let choices = [];
    if (dir === "title_to_no") {
      prompt = `見出し「${correctCard.title}」は、教育基本法のどれか？`;
      choices = choicesCards.map((c) => ({ id: c.id, label: c.articleNo }));
    } else if (dir === "no_to_title") {
      prompt = `教育基本法「${correctCard.articleNo}」の見出しはどれか？`;
      choices = choicesCards.map((c) => ({ id: c.id, label: c.title }));
    } else {
      const kw = correctCard.keywords[0] || correctCard.title;
      prompt = `キーワード「${kw}」が出てくるのは、教育基本法のどれか？`;
      choices = choicesCards.map((c) => ({ id: c.id, label: `${c.articleNo}（${c.title}）` }));
    }

    ui.numQuizItem = {
      correctId: correctCard.id,
      card: correctCard,
      prompt,
      choices
    };
    ui.numQuizAnswered = null;
  }

  function statusBadgeHtml(status) {
    if (status === "learned") return '<span class="badge badge-ok">覚えた</span>';
    if (status === "check") return '<span class="badge badge-warn">あやしい</span>';
    return '<span class="badge">未学習</span>';
  }

  function filterFor(card) {
    if (card.categoryId !== LAW_CATEGORY) return "all";
    if (card.cardType === "compare") return "compare";
    return card.lawId === "kihonho" ? "kihonho" : "other";
  }

  function setMemSubject(catId) {
    ui.memSubject = catId;
    ui.memFilter = catId === LAW_CATEGORY ? "kihonho" : "all";
    ui.memMode = "list";
    ui.memCardList = [];
    ui.memCardIdx = 0;
    ui.memSearch = "";
    ui.memDone = false;
    ui.memStatus = "all";
    ui.memBase = null;
    ui.flashFlipped = false;
    ui.clozeRevealed = new Set();
    ui.clozeFullShown = false;
    ui.matchItem = null;
  }

  function firstUnlearnedIdx(list) {
    return Math.max(0, list.findIndex((c) => getCardStatus(c.id) !== "learned"));
  }

  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  // ---------- 人物・用語の当てっこ ----------
  function matchPool(kind) {
    return ALL_CARDS.filter((c) => c.categoryId === ui.memSubject && c.cardType === kind);
  }

  function buildMatchQuestion() {
    if (matchPool(ui.matchKind).length < 4) ui.matchKind = ui.matchKind === "term" ? "person" : "term";
    const pool = matchPool(ui.matchKind);
    const card = pool[Math.floor(Math.random() * pool.length)];
    const picks = shuffle([card, ...shuffle(pool.filter((c) => c.id !== card.id)).slice(0, 3)]);
    const toDesc = ui.matchDir === "name_to_desc";
    const word = ui.matchKind === "person" ? "人物" : "用語";
    const desc = ui.matchKind === "person" ? "主張" : "意味";
    ui.matchItem = {
      card,
      correctId: card.id,
      prompt: toDesc ? `${word}「${card.title}」の${desc}はどれか？` : `次の${desc}に当てはまる${word}はどれか？\n\n${card.oneLine}`,
      choices: picks.map((c) => ({ id: c.id, label: toDesc ? c.oneLine : c.title }))
    };
    ui.matchAnswered = null;
  }

  function matchHtml() {
    const kinds = [["person", "人物"], ["term", "用語"]].filter(([k]) => matchPool(k).length >= 4);
    if (!ui.matchItem) buildMatchQuestion();
    const item = ui.matchItem;
    const answered = ui.matchAnswered;
    const isOk = answered === item.correctId;
    const word = ui.matchKind === "person" ? "人物" : "用語";
    const desc = ui.matchKind === "person" ? "主張" : "意味";
    return `
      ${kinds.length > 1 ? `
        <div class="segments" aria-label="当てっこの種類">
          ${kinds.map(([k, label]) => `<button type="button" class="seg-btn ${ui.matchKind === k ? "active" : ""}" data-action="match-kind" data-val="${k}">${label}</button>`).join("")}
        </div>
      ` : ""}
      <div class="segments" aria-label="出題の向き">
        <button type="button" class="seg-btn ${ui.matchDir === "name_to_desc" ? "active" : ""}" data-action="match-dir" data-val="name_to_desc">${word}→${desc}</button>
        <button type="button" class="seg-btn ${ui.matchDir === "desc_to_name" ? "active" : ""}" data-action="match-dir" data-val="desc_to_name">${desc}→${word}</button>
      </div>
      <div class="card">
        <div class="quiz-prompt">${escapeHtml(item.prompt)}</div>
        <ul class="choices-list">
          ${item.choices.map((ch, i) => {
            let cls = "";
            if (answered) {
              if (ch.id === item.correctId) cls = "is-correct";
              else if (ch.id === answered) cls = "is-wrong";
            }
            return `
              <li>
                <button type="button" class="choice-btn ${cls}" data-action="match-answer" data-val="${ch.id}" ${answered ? "disabled" : ""}>
                  <span class="choice-num">${i + 1}</span>
                  <span>${escapeHtml(ch.label)}</span>
                </button>
              </li>
            `;
          }).join("")}
        </ul>
        ${answered ? `
          <div class="judge-banner ${isOk ? "is-ok" : "is-ng"}">${isOk ? "正解" : "不正解"}：${escapeHtml(item.card.title)}</div>
          <p style="margin-bottom:12px;">${escapeHtml(item.card.oneLine)}</p>
          <div class="btn-row">
            <button type="button" class="btn btn-sub btn-sm" data-action="open-card-detail" data-card-id="${item.card.id}">このカードを読む</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="match-next">次の問題へ</button>
          </div>
        ` : ""}
      </div>
    `;
  }

  function memResultsHtml() {
    const isLaw = ui.memSubject === LAW_CATEGORY;
    const cards = getFilteredCards();
    const structureHtml = isLaw && ui.memFilter === "kihonho" && !ui.memSearch.trim()
      ? `
        <h3 class="sec-head" style="font-size:17px;">教育基本法の全体構造</h3>
        <div class="structure-list">
          ${SUBJECTS.kihonhoStructure.map((st) => `
            <div class="structure-item">
              <b>${escapeHtml(st.title)}（${escapeHtml(st.range)}）</b>
              <span>${escapeHtml(st.summary)}</span>
            </div>
          `).join("")}
        </div>
      `
      : "";

    // 章ごと（または法令ごと）にグルーピング
    const groups = new Map();
    cards.forEach((c) => {
      const gKey = isLaw && ui.memFilter === "other" ? c.lawName : c.chapter;
      if (!groups.has(gKey)) groups.set(gKey, []);
      groups.get(gKey).push(c);
    });

    let groupsHtml = "";
    if (cards.length === 0) {
      groupsHtml = `<div class="card">該当するカードが見つかりませんでした。</div>`;
    } else {
      groups.forEach((list, gTitle) => {
        groupsHtml += `<h3 class="sec-head" style="font-size:17px;">${escapeHtml(gTitle)}</h3>`;
        groupsHtml += `<ul class="flat-list">`;
        list.forEach((c) => {
          const st = getCardStatus(c.id);
          groupsHtml += `
            <li>
              <button type="button" class="flat-row" data-action="open-card-detail" data-card-id="${c.id}">
                <div>
                  <div class="flat-title">${isLaw ? `${escapeHtml(c.articleNo)} ` : ""}${escapeHtml(c.title)}</div>
                  <div class="flat-meta">${escapeHtml(c.oneLine)}</div>
                </div>
                <div class="flat-right">${statusBadgeHtml(st)}</div>
              </button>
            </li>
          `;
        });
        groupsHtml += `</ul>`;
      });
    }
    return structureHtml + groupsHtml;
  }

  function renderMemorize() {
    // 分野が混ざる一覧（今日の暗記・復習）では、上の切り替えを表示中のカードに合わせる
    if ((ui.memMode === "flash" || ui.memMode === "cloze") && new Set(ui.memCardList.map((c) => c.lawId)).size > 1) {
      const cur = ui.memCardList[Math.max(0, Math.min(ui.memCardIdx, ui.memCardList.length - 1))];
      ui.memSubject = cur.categoryId;
      ui.memFilter = cur.lawId === "kihonho" ? "kihonho" : filterFor(cur);
    }
    const isLaw = ui.memSubject === LAW_CATEGORY;
    const stats = categoryStats(ui.memSubject);
    const unit = isLaw ? "条" : "カード";
    const typeLabels = [["all", "すべて"], ["person", "人物"], ["term", "用語"], ["formula", "公式・手順"], ["compare", "比較"], ["timeline", "年表"]]
      .filter(([k]) => k === "all" || ALL_CARDS.some((c) => c.categoryId === ui.memSubject && c.cardType === k));
    const canMatch = !isLaw && (matchPool("person").length >= 4 || matchPool("term").length >= 4);
    if (ui.memMode === "match" && !canMatch) ui.memMode = "list";
    if (ui.memMode === "numquiz" && !(isLaw && ui.memFilter === "kihonho")) ui.memMode = "list";
    const container = document.getElementById("view-memorize");
    const kihonLearned = getKihonhoMasteredCount();
    const kihonTotal = CORE_KIHONHO_CARDS.length;

    const returnBtnHtml = ui.memReturnContext
      ? `<button type="button" class="btn btn-sub btn-sm back-btn" data-action="return-from-card">← ${escapeHtml(ui.memReturnContext.label || "解説に戻る")}</button>`
      : "";

    const isKihon = isLaw && ui.memFilter === "kihonho";
    const isGaku = ui.memSubject === "gakushiki";
    const opt = (value, name, selected) => `<option value="${value}" ${selected ? "selected" : ""}>${escapeHtml(name)}</option>`;

    const hasTypes = !isLaw;
    const isDeck = ui.memMode === "flash" || ui.memMode === "cloze";
    const hasOptions = hasTypes || isDeck;
    const statusLabels = [["all", "すべて"], ["check", "あやしい"], ["unlearned", "未学習"]];
    const activeStatus = isDeck && ui.memStatus !== "all" ? statusLabels.find(([k]) => k === ui.memStatus) : null;
    const activeType = hasTypes && ui.memFilter !== "all" ? typeLabels.find(([k]) => k === ui.memFilter) : null;
    const headerHtml = `
      ${returnBtnHtml}
      <div style="display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap;">
        <h2 class="sec-head" style="margin-top:4px;">暗記カード</h2>
        <div class="mem-head-right">
          <span class="badge badge-navy">${isKihon ? `教育基本法 ${kihonLearned}/${kihonTotal}条 覚えた` : isLaw ? "教育法規" : `${stats.learned}/${stats.cards}枚 覚えた`}</span>
          ${hasOptions ? `<button type="button" class="opt-toggle" aria-expanded="${!!ui.memOptOpen}" data-action="mem-opt">${activeStatus ? activeStatus[1] : activeType ? activeType[1] : "設定"} ${ui.memOptOpen ? "▴" : "▾"}</button>` : ""}
        </div>
      </div>

      <div class="law-switch">
        <button type="button" class="seg-btn ${isKihon ? "active" : ""}" aria-pressed="${isKihon}" data-action="mem-law" data-val="kihonho">教育基本法</button>
        <button type="button" class="seg-btn ${isGaku ? "active" : ""}" aria-pressed="${isGaku}" data-action="mem-law" data-val="gakushiki">学施規</button>
        <select id="memSubjectSelect" class="other-select ${isKihon || isGaku ? "" : "active"}" aria-label="ほかの分野・法令を選ぶ">
          ${isKihon || isGaku ? '<option value="" selected disabled>ほか ▾</option>' : ""}
          ${opt("law:other", "他の法令", isLaw && ui.memFilter === "other")}
          ${opt("law:compare", "比較カード", isLaw && ui.memFilter === "compare")}
          ${CATEGORIES.filter((cat) => cat.id !== LAW_CATEGORY && cat.id !== "gakushiki")
            .map((cat) => opt(cat.id, cat.name, ui.memSubject === cat.id)).join("")}
        </select>
      </div>

      <div class="segments mode-row" role="tablist" aria-label="覚え方の切り替え">
        <button type="button" class="seg-btn ${ui.memMode === "list" ? "active" : ""}" data-action="mem-mode" data-val="list">一覧</button>
        <button type="button" class="seg-btn ${ui.memMode === "flash" ? "active" : ""}" data-action="mem-mode" data-val="flash">カード</button>
        <button type="button" class="seg-btn ${ui.memMode === "cloze" ? "active" : ""}" data-action="mem-mode" data-val="cloze">穴埋め</button>
        ${isKihon
          ? `<button type="button" class="seg-btn ${ui.memMode === "numquiz" ? "active" : ""}" data-action="mem-mode" data-val="numquiz">条番号当て</button>`
          : canMatch
            ? `<button type="button" class="seg-btn ${ui.memMode === "match" ? "active" : ""}" data-action="mem-mode" data-val="match">当てっこ</button>`
            : ""}
      </div>

      ${hasOptions && ui.memOptOpen ? `
      <div class="mem-options">
        ${isDeck ? `
        ${hasTypes ? '<div class="flat-meta">覚え具合</div>' : ""}
        <div class="segments one-row" aria-label="出すカード">
          ${statusLabels.map(([k, label]) => `<button type="button" class="seg-btn ${ui.memStatus === k ? "active" : ""}" data-action="mem-status" data-val="${k}">${label}</button>`).join("")}
        </div>` : ""}
        ${hasTypes ? `
        ${isDeck ? '<div class="flat-meta">種類</div>' : ""}
        <div class="segments" role="tablist" aria-label="カードの種類">
          ${typeLabels.map(([k, label]) => `<button type="button" class="seg-btn ${ui.memFilter === k ? "active" : ""}" data-action="mem-filter" data-val="${k}">${label}</button>`).join("")}
        </div>` : ""}
        ${ui.memMode === "flash" ? `
        <button type="button" class="btn btn-sub btn-sm" data-action="toggle-flash-front">
          表：${ui.flashFrontType === "title" ? (isLaw ? "条番号と見出し" : "見出し") : "キーワード穴"}
        </button>` : ""}
      </div>` : ""}
    `;

    let bodyHtml = "";

    if (ui.memMode === "list") {
      bodyHtml = `
        <input type="search" id="memSearchInput" class="search-input"
          placeholder="${isLaw ? "条番号やキーワードで探す（例：第14条、人格の完成）" : "名前やキーワードで探す"}"
          value="${escapeHtml(ui.memSearch)}">
        <div id="memResults">${memResultsHtml()}</div>
      `;
    } else if (ui.memMode === "flash") {
      const list = ui.memCardList.length > 0 ? ui.memCardList : getFilteredCards();
      if (list.length === 0) {
        bodyHtml = `<div class="card">表示できるカードがありません。</div>`;
      } else {
        const idx = Math.max(0, Math.min(ui.memCardIdx, list.length - 1));
        ui.memCardIdx = idx;
        const card = list[idx];
        const st = getCardStatus(card.id);
        const frontPreview = ui.flashFrontType === "blank"
          ? escapeHtml(card.textSegments[0]).replace(/\{\{(.+?)\}\}/g, "［　　　］")
          : "";

        bodyHtml = `
          <div class="flash-meta">
            <span class="flat-meta">${idx + 1} / ${list.length} 枚目</span>
            ${statusBadgeHtml(st)}
          </div>

          <div class="card flash-surface" data-action="flip-flash" role="button" tabindex="0" aria-label="カードをめくる">
            <div class="flash-front-no">${escapeHtml(card.lawName)}・${escapeHtml(card.articleNo)}</div>
            <div class="flash-front-title">${escapeHtml(card.title)}</div>
            ${!ui.flashFlipped ? `
              ${ui.flashFrontType === "blank" ? `<p class="article-text">${frontPreview}</p>` : ""}
              <p class="flash-hint">タップして答え${isLaw ? "・条文" : ""}を見る</p>
            ` : `
              <div class="detail-block">
                <div class="detail-label">${isLaw ? "条文（現行）" : "覚える内容"}</div>
                <div class="article-text">${renderHighlightedText(card.textSegments)}</div>
              </div>
              <details class="card-more">
                <summary>くわしく見る（要約・言い換え・具体例・出典）</summary>
                <div class="detail-block">
                <div class="detail-label">一言要約</div>
                <p>${escapeHtml(card.oneLine)}</p>
              </div>
              <div class="detail-block">
                <div class="detail-label">キーワード</div>
                <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:4px;">
                  ${card.keywords.map((k) => `<span class="badge badge-navy">${escapeHtml(k)}</span>`).join("")}
                </div>
              </div>
              <div class="detail-block">
                <div class="detail-label">やさしい言い換え</div>
                <p>${escapeHtml(card.plainLanguage)}</p>
              </div>
              <div class="detail-block">
                <div class="detail-label">学校現場での具体例・なぜ大事か</div>
                <p>${escapeHtml(card.example)}</p>
              </div>
              <div class="detail-block">
                <div class="detail-label">よく間違える所</div>
                <p>${escapeHtml(card.pitfall)}</p>
              </div>
              ${card.memoryTip ? `
                <div class="detail-note">
                  <b>覚え方の補助（条文の正確な言葉とは別）：</b><br>${escapeHtml(card.memoryTip)}
                </div>
              ` : ""}
              ${card.related && card.related.length > 0 ? `
                <div class="detail-block">
                  <div class="detail-label">${isLaw ? "関連する条文" : "関連するカード"}</div>
                  <p>${escapeHtml(card.related.join(" ／ "))}</p>
                </div>
              ` : ""}
              ${(() => {
                const links = getCrossLawLinks(card.id, card.relatedCards);
                if (links.length === 0) return "";
                return `
                  <div class="cross-links-box">
                    <div class="detail-label">つながるもう一方の法令の条文へ移動</div>
                    <div class="cross-link-list">
                      ${links.map((lk) => `
                        <button type="button" class="btn btn-sub btn-sm btn-block" data-action="jump-to-card" data-card-id="${lk.card.id}">
                          ${escapeHtml(lk.card.lawName)}：${escapeHtml(lk.card.title)} を開く
                        </button>
                      `).join("")}
                    </div>
                  </div>
                `;
              })()}
              <div class="source-box">
                出典：${card.source.url ? `<a href="${escapeHtml(card.source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(card.source.name)}</a>` : escapeHtml(card.source.name)} ${escapeHtml(card.source.article)}（確認日：${escapeHtml(card.source.checkedDate)}）<br>
                ${card.source.url ? `<a href="${escapeHtml(card.source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(card.source.url)}</a>` : ""}
              </div>
              </details>
            `}
          </div>

          <div class="action-dock">
            <button type="button" class="btn btn-sub dock-nav" data-action="mem-prev" aria-label="前の${unit}へ" ${idx === 0 ? "disabled" : ""}>‹</button>
            <button type="button" class="btn btn-warn" data-action="rate-card" data-card-id="${card.id}" data-rate="check">まだあやしい</button>
            <button type="button" class="btn btn-ok" data-action="rate-card" data-card-id="${card.id}" data-rate="learned">覚えた</button>
            <button type="button" class="btn btn-sub dock-nav" data-action="mem-next" aria-label="次の${unit}へ" ${idx >= list.length - 1 ? "disabled" : ""}>›</button>
          </div>
        `;
      }
    } else if (ui.memMode === "cloze") {
      const list = ui.memCardList.length > 0 ? ui.memCardList : getFilteredCards();
      if (list.length === 0) {
        bodyHtml = `<div class="card">表示できるカードがありません。</div>`;
      } else {
        const idx = Math.max(0, Math.min(ui.memCardIdx, list.length - 1));
        ui.memCardIdx = idx;
        const card = list[idx];

        bodyHtml = `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
            <span class="flat-meta">${idx + 1} / ${list.length} 枚目</span>
            ${statusBadgeHtml(getCardStatus(card.id))}
          </div>

          <div class="segments one-row" aria-label="隠す段階">
            <button type="button" class="seg-btn ${ui.clozeLevel === 1 ? "active" : ""}" data-action="cloze-level" data-val="1">1か所隠す</button>
            <button type="button" class="seg-btn ${ui.clozeLevel === 2 ? "active" : ""}" data-action="cloze-level" data-val="2">複数隠す</button>
            <button type="button" class="seg-btn ${ui.clozeLevel === 3 ? "active" : ""}" data-action="cloze-level" data-val="3">全文隠す</button>
          </div>

          <div class="card">
            <div class="flash-front-no">${escapeHtml(card.lawName)}・${escapeHtml(card.articleNo)}</div>
            <div class="flash-front-title" style="font-size:19px;">${escapeHtml(card.title)}</div>
            <p class="flat-meta" style="margin-bottom:8px;">赤い部分をタップすると答えが出ます。</p>
            ${renderClozeText(card, ui.clozeLevel)}
            <div style="margin-top:12px;">
              <button type="button" class="btn btn-sub btn-sm" data-action="cloze-reveal-all">すべて表示する</button>
            </div>
          </div>

          <div class="action-dock">
            <button type="button" class="btn btn-sub dock-nav" data-action="mem-prev" aria-label="前の${unit}へ" ${idx === 0 ? "disabled" : ""}>‹</button>
            <button type="button" class="btn btn-warn" data-action="rate-card" data-card-id="${card.id}" data-rate="check">まだあやしい</button>
            <button type="button" class="btn btn-ok" data-action="rate-card" data-card-id="${card.id}" data-rate="learned">覚えた</button>
            <button type="button" class="btn btn-sub dock-nav" data-action="mem-next" aria-label="次の${unit}へ" ${idx >= list.length - 1 ? "disabled" : ""}>›</button>
          </div>
        `;
      }
    } else if (ui.memMode === "match") {
      bodyHtml = matchHtml();
    } else if (ui.memMode === "numquiz") {
      if (!ui.numQuizItem) buildNumberQuizQuestion();
      const item = ui.numQuizItem;
      const answered = ui.numQuizAnswered;
      const isOk = answered && answered === item.correctId;

      bodyHtml = `
        <p class="sec-sub">教育基本法（前文＋第1〜18条）の条番号と見出し・キーワードを3方向で覚えるミニクイズです。</p>
        <div class="segments one-row" aria-label="出題方向">
          <button type="button" class="seg-btn ${ui.numQuizDir === "title_to_no" ? "active" : ""}" data-action="numquiz-dir" data-val="title_to_no">見出し→番号</button>
          <button type="button" class="seg-btn ${ui.numQuizDir === "no_to_title" ? "active" : ""}" data-action="numquiz-dir" data-val="no_to_title">番号→見出し</button>
          <button type="button" class="seg-btn ${ui.numQuizDir === "kw_to_no" ? "active" : ""}" data-action="numquiz-dir" data-val="kw_to_no">語句→番号</button>
        </div>

        <div class="card">
          <div class="quiz-prompt">${escapeHtml(item.prompt)}</div>
          <ul class="choices-list">
            ${item.choices.map((ch, i) => {
              let cls = "";
              if (answered) {
                if (ch.id === item.correctId) cls = "is-correct";
                else if (ch.id === answered) cls = "is-wrong";
              }
              return `
                <li>
                  <button type="button" class="choice-btn ${cls}" data-action="numquiz-answer" data-val="${ch.id}" ${answered ? "disabled" : ""}>
                    <span class="choice-num">${i + 1}</span>
                    <span>${escapeHtml(ch.label)}</span>
                  </button>
                </li>
              `;
            }).join("")}
          </ul>

          ${answered ? `
            <div class="judge-banner ${isOk ? "is-ok" : "is-ng"}">
              ${isOk ? "正解" : "不正解"}：${escapeHtml(item.card.articleNo)}「${escapeHtml(item.card.title)}」
            </div>
            <p style="margin-bottom:12px;">${escapeHtml(item.card.oneLine)}</p>
            <div class="btn-row">
              <button type="button" class="btn btn-sub btn-sm" data-action="open-card-detail" data-card-id="${item.card.id}">この条文を読む</button>
              <button type="button" class="btn btn-primary btn-sm" data-action="numquiz-next">次の問題へ</button>
            </div>
          ` : ""}
        </div>
      `;
    }

    if (ui.memDone && (ui.memMode === "flash" || ui.memMode === "cloze")) {
      const count = (ui.memCardList.length > 0 ? ui.memCardList : getFilteredCards()).length;
      bodyHtml = `
        <div class="done-panel">
          <div class="done-title">最後まで終わりました</div>
          <div class="done-score">${count}枚</div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-sub" data-action="mem-restart">最初からもう一度</button>
          <button type="button" class="btn btn-navy" data-action="${ui.memReturnContext ? "return-from-card" : "mem-finish"}">${escapeHtml(ui.memReturnContext ? ui.memReturnContext.label || "解説に戻る" : "ホームへ")}</button>
        </div>
      `;
    }

    container.innerHTML = headerHtml + bodyHtml;

    const subjectSelect = document.getElementById("memSubjectSelect");
    if (subjectSelect) {
      subjectSelect.addEventListener("change", (e) => {
        const [cat, filter] = e.target.value.split(":");
        ui.memReturnContext = null;
        setMemSubject(cat === "law" ? LAW_CATEGORY : cat);
        if (filter) ui.memFilter = filter;
        renderMemorize();
      });
    }

    const searchInput = document.getElementById("memSearchInput");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        ui.memSearch = e.target.value;
        ui.memCardList = [];
        ui.memCardIdx = 0;
        ui.memStatus = "all";
        ui.memBase = null;
        document.getElementById("memResults").innerHTML = memResultsHtml();
      });
    }
  }

  // =========================================================================
  // 3. 演習画面（法令選択 → 3ステップ学習 → 1問1画面クイズ）
  // =========================================================================
  function startQuizSession(title, questions, returnTab) {
    if (!questions || questions.length === 0) {
      showToast("出題できる問題がありません。");
      return;
    }
    ui.quizSession = {
      title,
      questions,
      // 選択肢は毎回並べ替える（値は元の番号）
      orders: questions.map((q) => shuffle(q.choices.map((_, i) => i))),
      wrong: [],
      idx: 0,
      selected: null,
      isDontKnow: false,
      correctCount: 0,
      finished: false,
      returnTab: returnTab || "practice"
    };
    switchTab("practice");
  }

  function renderPractice() {
    const container = document.getElementById("view-practice");

    // クイズ進行中または完了画面
    if (ui.quizSession) {
      renderQuizView(container);
      return;
    }

    // 法令・分野選択後の画面（小テーマセットがある分野は「説明→暗記→問題」を表示）
    if (ui.practiceLawId) {
      const law = LAW_MAP.get(ui.practiceLawId);
      const fieldSets = ALL_SETS.filter((s) => s.fieldId === law.id);
      const activeSet = ui.practiceSetId
        ? SET_MAP.get(ui.practiceSetId)
        : fieldSets.length === 1
          ? fieldSets[0]
          : null;

      if (activeSet) {
        const setQuestions = ALL_QUESTIONS.filter((q) => q.setId === activeSet.id);
        const setCards = ALL_CARDS.filter((c) => c.setId === activeSet.id);
        const g = activeSet.guide;
        const backAction = fieldSets.length > 1 ? "back-to-field-sets" : "back-to-law-list";
        const backLabel = "← 戻る";

        container.innerHTML = `
          <button type="button" class="btn btn-sub btn-sm back-btn" data-action="${backAction}">${escapeHtml(backLabel)}</button>
          <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
            <span class="badge badge-navy">${escapeHtml(law.name)}</span>
            ${activeSet.recheck ? '<span class="badge badge-warn">試験前に最新を再確認</span>' : ""}
          </div>
          <h2 class="sec-head" style="margin-top:4px;">${escapeHtml(activeSet.title)}</h2>
          <p class="sec-sub">問題を解く前に「説明」を読んでから、暗記カード・問題の順に進めるのがおすすめです。</p>

          <div class="card">
            <div class="badge badge-navy" style="margin-bottom:10px;">ステップ1：まず読む説明</div>

            <div class="detail-label">これは何か</div>
            <p>${escapeHtml(g.what)}</p>

            <div class="detail-block">
              <div class="detail-label">なぜ大事か・試験での問われ方</div>
              <p>${escapeHtml(g.why)}</p>
            </div>

            ${g.keywords && g.keywords.length > 0 ? `
              <div class="detail-block">
                <div class="detail-label">キーワード</div>
                <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:4px;">
                  ${g.keywords.map((k) => `<span class="badge badge-navy">${escapeHtml(k)}</span>`).join("")}
                </div>
              </div>
            ` : ""}

            <div class="detail-block">
              <div class="detail-label">よく間違える所・混同しやすい違い</div>
              <p>${escapeHtml(g.pitfall)}</p>
            </div>

            <div class="detail-block">
              <div class="detail-label">具体例（学校現場・日常生活）</div>
              <p>${escapeHtml(g.example)}</p>
            </div>

            ${activeSet.recheck && activeSet.recheckNote ? `
              <div class="detail-note">
                <b>再確認の目安：</b>${escapeHtml(activeSet.recheckNote)}
              </div>
            ` : ""}

            <div class="source-box">
              出典：${g.source.url ? `<a href="${escapeHtml(g.source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(g.source.name)}</a>` : escapeHtml(g.source.name)} ${escapeHtml(g.source.article)}（確認日：${escapeHtml(g.source.checkedDate)}）<br>
              ${g.source.url ? `<a href="${escapeHtml(g.source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(g.source.url)}</a>` : ""}
            </div>
          </div>

          <div class="card">
            <div class="badge badge-navy" style="margin-bottom:8px;">ステップ2：暗記カードで覚える</div>
            <p class="flat-meta" style="margin-bottom:12px;">このテーマの暗記カード（${setCards.length}枚）を確認します。</p>
            <button type="button" class="btn btn-navy btn-block" data-action="set-to-cards" data-set="${activeSet.id}">暗記カードを開く（${setCards.length}枚）</button>
          </div>

          <div class="card">
            <div class="badge badge-red" style="margin-bottom:8px;">ステップ3：問題を解く</div>
            <p class="flat-meta" style="margin-bottom:12px;">このテーマの4択・穴埋め問題（${setQuestions.length}問）に挑戦します。</p>
            <button type="button" class="btn btn-primary btn-block" data-action="start-set-quiz" data-set="${activeSet.id}">問題を解く（${setQuestions.length}問）</button>
          </div>
        `;
        return;
      }

      if (fieldSets.length > 1) {
        const lawQuestions = ALL_QUESTIONS.filter((q) => q.lawId === law.id);
        container.innerHTML = `
          <button type="button" class="btn btn-sub btn-sm back-btn" data-action="back-to-law-list">← 戻る</button>
          <h2 class="sec-head">${escapeHtml(law.name)}</h2>
          <p class="sec-sub">${escapeHtml(law.summary.lead)}</p>

          <button type="button" class="btn btn-primary btn-block" style="margin-bottom:16px;" data-action="start-law-quiz" data-law="${law.id}">全${lawQuestions.length}問をまとめて解く</button>

          <h3 class="sec-head" style="font-size:17px;">小テーマを選ぶ（説明＋問題＋暗記カード）</h3>
          <ul class="flat-list">
            ${fieldSets.map((s) => {
              const qs = ALL_QUESTIONS.filter((q) => q.setId === s.id);
              const solved = qs.filter((q) => state.questionRecords[q.id]).length;
              const cs = ALL_CARDS.filter((c) => c.setId === s.id);
              return `
                <li>
                  <button type="button" class="flat-row" data-action="open-set-practice" data-set="${s.id}">
                    <div>
                      <div class="flat-title">${escapeHtml(s.title)}</div>
                      <div class="flat-meta">問題 ${solved}/${qs.length}問・暗記 ${cs.length}枚（説明→暗記→演習）</div>
                    </div>
                    <span class="badge badge-navy">開く</span>
                  </button>
                </li>
              `;
            }).join("")}
          </ul>
        `;
        return;
      }

      const lawQuestions = ALL_QUESTIONS.filter((q) => q.lawId === law.id);
      const lawCards = ALL_CARDS.filter((c) => c.lawId === law.id && (c.categoryId !== LAW_CATEGORY || c.cardType !== "compare"));
      const compareCount = ALL_CARDS.filter((c) => c.lawId === law.id).length - lawCards.length;

      container.innerHTML = `
        <button type="button" class="btn btn-sub btn-sm back-btn" data-action="back-to-law-list">← 戻る</button>
        <h2 class="sec-head">${escapeHtml(law.name)}</h2>
        <p class="sec-sub">はじめて学ぶ方向けの3ステップです。上から順に進めるのがおすすめです。</p>

        <div class="card">
          <div class="badge badge-navy" style="margin-bottom:8px;">ステップ1：要点を1画面で読む</div>
          <p style="margin-bottom:10px;">${escapeHtml(law.summary.lead)}</p>
          <ul class="wrong-list">
            ${law.summary.points.map((pt) => `<li>${escapeHtml(pt)}</li>`).join("")}
          </ul>
        </div>

        <div class="card">
          <div class="badge badge-navy" style="margin-bottom:8px;">ステップ2：暗記カードで覚える</div>
          <p class="flat-meta" style="margin-bottom:12px;">この範囲の暗記カード（${lawCards.length}枚）を確認します。${compareCount ? `ほかに比較カード${compareCount}枚があり、暗記タブの「比較カード」で開けます。` : ""}</p>
          <button type="button" class="btn btn-navy btn-block" data-action="practice-to-cards" data-law="${law.id}">暗記カードを開く（${lawCards.length}枚）</button>
        </div>

        <div class="card">
          <div class="badge badge-red" style="margin-bottom:8px;">ステップ3：問題を解く</div>
          <p class="flat-meta" style="margin-bottom:12px;">4択・穴埋め問題（${lawQuestions.length}問）に挑戦します。</p>
          <button type="button" class="btn btn-primary btn-block" data-action="start-law-quiz" data-law="${law.id}">問題を解く（${lawQuestions.length}問）</button>
        </div>
      `;
      return;
    }

    // 法令一覧画面
    const rowsHtml = SUBJECTS.laws.map((law) => {
      const qs = ALL_QUESTIONS.filter((q) => q.lawId === law.id);
      const solved = qs.filter((q) => state.questionRecords[q.id]).length;
      return `
        <li>
          <button type="button" class="flat-row" data-action="open-law-practice" data-law="${law.id}">
            <div>
              <div class="flat-title">${escapeHtml(law.name)}</div>
              <div class="flat-meta">${qs.length}問・${solved}問解答済み（要点→暗記→演習）</div>
            </div>
            <span class="badge badge-navy">開く</span>
          </button>
        </li>
      `;
    }).join("");

    container.innerHTML = `
      <h2 class="sec-head">演習</h2>
      ${FIELDS.length > 0 ? `
        <ul class="flat-list">
          ${FIELDS.map((f) => `
            <li>
              <button type="button" class="flat-row" data-action="open-law-practice" data-law="${f.id}">
                <div>
                  <div class="flat-title">${escapeHtml(f.name)}</div>
                  <div class="flat-meta">${categoryStats(f.id).total}問・${categoryStats(f.id).solved}問解答済み（要点→暗記→演習）</div>
                </div>
                <span class="badge badge-navy">開く</span>
              </button>
            </li>
          `).join("")}
        </ul>
      ` : ""}

      <h2 class="sec-head">教育法規（${LAW_QUESTIONS.length}問）</h2>
      <p class="sec-sub">法令を選んで「要点を読む → 暗記カード → 問題」の順に進められます。</p>

      <button type="button" class="btn btn-primary btn-block" style="margin-bottom:16px;" data-action="start-all-quiz">教育法規 全${LAW_QUESTIONS.length}問をまとめて解く</button>

      <ul class="flat-list">${rowsHtml}</ul>
    `;
  }

  function renderQuizView(container) {
    const sess = ui.quizSession;

    if (sess.finished) {
      const total = sess.questions.length;
      const pct = Math.round((sess.correctCount / total) * 100);
      container.innerHTML = `
        <div class="done-panel">
          <div class="done-title">${escapeHtml(sess.title)} 完了</div>
          <div class="done-score">${sess.correctCount} / ${total} 問正解</div>
          <div class="done-stamp">正答率 ${pct}%</div>
        </div>
        ${sess.wrong.length > 0 ? `
          <button type="button" class="btn btn-primary btn-block" style="margin-bottom:10px;" data-action="retry-wrong">間違えた問題だけ解く（${sess.wrong.length}問）</button>
        ` : ""}
        <div class="btn-row">
          <button type="button" class="btn btn-sub" data-action="close-quiz">戻る</button>
          <button type="button" class="btn ${sess.wrong.length > 0 ? "btn-sub" : "btn-primary"}" data-action="retry-quiz">${sess.wrong.length > 0 ? "全部もう一度" : "もう一度解く"}</button>
        </div>
      `;
      return;
    }

    const q = sess.questions[sess.idx];
    const order = sess.orders[sess.idx];
    const total = sess.questions.length;
    const answered = sess.selected !== null || sess.isDontKnow;
    const isCorrect = sess.selected === q.answerIndex && !sess.isDontKnow;
    const pct = Math.round(((sess.idx + (answered ? 1 : 0)) / total) * 100);

    let judgeHtml = "";
    let expHtml = "";

    if (answered) {
      const judgeLabel = isCorrect
        ? "正解"
        : sess.isDontKnow
          ? "わからない（不正解扱い・復習に追加）"
          : "不正解（復習に追加）";

      judgeHtml = `
        <div class="judge-banner ${isCorrect ? "is-ok" : "is-ng"}">
          ${judgeLabel}　正解：${order.indexOf(q.answerIndex) + 1}番
        </div>
      `;

      const exp = q.explanation;
      expHtml = `
        <div class="card">
          <div class="detail-label">正解の理由</div>
          <p>${escapeHtml(exp.reason)}</p>

          <div class="detail-block">
            <div class="detail-label">他の選択肢が違う理由</div>
            <ul class="wrong-list">
              ${order.map((i, pos) => {
                if (i === q.answerIndex) return "";
                // wrongReasons は元の並びで誤答の順
                let r = exp.wrongReasons[i > q.answerIndex ? i - 1 : i];
                if (r.startsWith(`${q.choices[i]}：`)) r = r.slice(q.choices[i].length + 1);
                return `<li><b>${pos + 1}番</b>　${escapeHtml(r)}</li>`;
              }).join("")}
            </ul>
          </div>

          <div class="detail-block">
            <div class="detail-label">やさしい言い換え</div>
            <p>${escapeHtml(exp.plainLanguage)}</p>
          </div>

          <div class="detail-block">
            <div class="detail-label">学校現場での具体例</div>
            <p>${escapeHtml(exp.example)}</p>
          </div>

          <div class="source-box">
            出典：${exp.source.url ? `<a href="${escapeHtml(exp.source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(exp.source.name)}</a>` : escapeHtml(exp.source.name)} ${escapeHtml(exp.source.article)}（確認日：${escapeHtml(exp.source.checkedDate)}）<br>
            ${exp.source.url ? `<a href="${escapeHtml(exp.source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(exp.source.url)}</a>` : ""}
          </div>

          ${q.cardId && CARD_MAP.has(q.cardId) ? `
            <div style="margin-top:14px;">
              <button type="button" class="btn btn-navy btn-block btn-sm" data-action="jump-to-card" data-card-id="${q.cardId}">
                ${q.categoryId === LAW_CATEGORY ? "この条文" : "この問題"}の暗記カードを見る
              </button>
              ${!isCorrect ? `<p class="flat-meta" style="margin-top:6px;">対応する暗記カードは、暗記の復習（1日後）にも追加されました。</p>` : ""}
            </div>
          ` : ""}
          ${(() => {
            const links = getCrossLawLinks(q.cardId, q.relatedCards);
            if (links.length === 0) return "";
            return `
              <div class="cross-links-box">
                <div class="detail-label">関係するもう一方の法令の条文へ</div>
                <div class="cross-link-list">
                  ${links.map((lk) => `
                    <button type="button" class="btn btn-sub btn-sm btn-block" data-action="jump-to-card" data-card-id="${lk.card.id}">
                      ${escapeHtml(lk.card.lawName)}：${escapeHtml(lk.card.title)} を見る
                    </button>
                  `).join("")}
                </div>
              </div>
            `;
          })()}
        </div>

        <div class="action-dock is-single">
          <button type="button" class="btn btn-primary btn-block" data-action="next-question">
            ${sess.idx + 1 < total ? "次の問題へ" : "結果を見る"}
          </button>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="quiz-bar">
        <button type="button" class="btn btn-sub btn-sm" data-action="close-quiz">終了</button>
        <div class="quiz-prog"><span style="width:${pct}%"></span></div>
        <span class="flat-meta">${sess.idx + 1} / ${total}</span>
      </div>

      <div class="card">
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
          <span class="badge badge-navy">${escapeHtml(q.lawName)}</span>
          <span class="badge">${q.format === "blank" ? (q.categoryId === LAW_CATEGORY ? "条文の穴埋め" : "穴埋め") : q.scene ? "場面で考える" : "4択問題"}</span>
        </div>
        <div class="quiz-prompt">${escapeHtml(q.prompt)}</div>

        <ul class="choices-list">
          ${order.map((i, pos) => {
            const c = q.choices[i];
            let cls = "";
            if (answered) {
              if (i === q.answerIndex) cls = "is-correct";
              else if (i === sess.selected) cls = "is-wrong";
            }
            return `
              <li>
                <button type="button" class="choice-btn ${cls}" data-action="answer-choice" data-idx="${i}" ${answered ? "disabled" : ""}>
                  <span class="choice-num">${pos + 1}</span>
                  <span>${escapeHtml(c)}</span>
                </button>
              </li>
            `;
          }).join("")}
        </ul>

        ${!answered ? `
          <button type="button" class="btn btn-sub btn-block btn-sm" data-action="answer-dontknow">
            わからない（復習に入れて解説を見る）
          </button>
        ` : ""}
      </div>

      ${judgeHtml}
      ${expHtml}
    `;
  }

  // =========================================================================
  // 4. 復習画面
  // =========================================================================
  function renderReview() {
    const container = document.getElementById("view-review");
    const today = getTodayStr();
    const dueQ = getDueQuestions();
    const dueC = getDueCards();
    const wrongToday = getTodayWrongQuestions();

    // 明日以降の復習予定
    const upcomingQ = ALL_QUESTIONS.filter((q) => {
      const r = state.questionRecords[q.id];
      return r && r.nextReviewDate && r.nextReviewDate > today;
    }).sort((a, b) => state.questionRecords[a.id].nextReviewDate.localeCompare(state.questionRecords[b.id].nextReviewDate));

    const upcomingC = ALL_CARDS.filter((c) => {
      const r = state.cardRecords[c.id];
      return r && r.nextReviewDate && r.nextReviewDate > today;
    }).sort((a, b) => state.cardRecords[a.id].nextReviewDate.localeCompare(state.cardRecords[b.id].nextReviewDate));

    container.innerHTML = `
      <h2 class="sec-head">復習</h2>
      <div class="info-box">
        <b>間隔復習のルール：</b>1日後 → 3日後 → 7日後 → 14日後の順に出題します。正解（覚えた）で次の間隔へ進み、間違い（「わからない」や「まだあやしい」）で最初（1日後）に戻ります。
      </div>

      <div class="metrics-3">
        <div class="metric">
          <div class="metric-num ${dueQ.length > 0 ? "is-red" : ""}">${dueQ.length}</div>
          <div class="metric-lbl">期限の問題</div>
        </div>
        <div class="metric">
          <div class="metric-num ${dueC.length > 0 ? "is-red" : ""}">${dueC.length}</div>
          <div class="metric-lbl">期限の暗記</div>
        </div>
        <div class="metric">
          <div class="metric-num">${upcomingQ.length + upcomingC.length}</div>
          <div class="metric-lbl">明日以降の予定</div>
        </div>
      </div>

      <div class="card">
        <div class="flat-title" style="margin-bottom:6px;">期限が来た問題の復習</div>
        <p class="flat-meta" style="margin-bottom:12px;">
          ${dueQ.length > 0 ? `${dueQ.length}問の復習期限が来ています。` : "いま期限が来ている問題はありません。"}
        </p>
        <button type="button" class="btn btn-primary btn-block" data-action="start-due-quiz" ${dueQ.length === 0 ? "disabled" : ""}>
          期限が来た問題を解く（${dueQ.length}問）
        </button>
        ${wrongToday.length > 0 ? `
        <button type="button" class="btn btn-sub btn-block" style="margin-top:10px;" data-action="start-wrong-quiz">今日の間違いを解き直す（${wrongToday.length}問）</button>
        ` : ""}
      </div>

      <div class="card">
        <div class="flat-title" style="margin-bottom:6px;">期限が来た暗記カードの復習</div>
        <p class="flat-meta" style="margin-bottom:12px;">
          ${dueC.length > 0 ? `${dueC.length}枚の復習期限が来ています。` : "いま期限が来ている暗記カードはありません。"}
        </p>
        <button type="button" class="btn btn-navy btn-block" data-action="start-due-cards" ${dueC.length === 0 ? "disabled" : ""}>
          期限が来た暗記カードを復習する（${dueC.length}枚）
        </button>
      </div>

      <h3 class="sec-head" style="font-size:17px;">今後の復習予定（問題）</h3>
      ${upcomingQ.length === 0
        ? `<p class="sec-sub">予定されている問題復習はありません。</p>`
        : `<ul class="flat-list">
            ${upcomingQ.slice(0, 10).map((q) => {
              const r = state.questionRecords[q.id];
              const daysLeft = diffDays(today, r.nextReviewDate);
              return `
                <li>
                  <div class="flat-row">
                    <div>
                      <div class="flat-title">${escapeHtml(q.lawName)}</div>
                      <div class="flat-meta">${escapeHtml(q.explanation.source.article)}（次回：${escapeHtml(r.nextReviewDate)}）</div>
                    </div>
                    <span class="badge">あと${daysLeft}日</span>
                  </div>
                </li>
              `;
            }).join("")}
          </ul>`
      }

      <h3 class="sec-head" style="font-size:17px;">今後の復習予定（暗記カード）</h3>
      ${upcomingC.length === 0
        ? `<p class="sec-sub">予定されている暗記復習はありません。</p>`
        : `<ul class="flat-list">
            ${upcomingC.slice(0, 10).map((c) => {
              const r = state.cardRecords[c.id];
              const daysLeft = diffDays(today, r.nextReviewDate);
              return `
                <li>
                  <button type="button" class="flat-row" data-action="open-card-detail" data-card-id="${c.id}">
                    <div>
                      <div class="flat-title">${escapeHtml(c.lawName)} ${escapeHtml(c.articleNo)}</div>
                      <div class="flat-meta">${escapeHtml(c.title)}（次回：${escapeHtml(r.nextReviewDate)}）</div>
                    </div>
                    <span class="badge">あと${daysLeft}日</span>
                  </button>
                </li>
              `;
            }).join("")}
          </ul>`
      }
    `;
  }

  // =========================================================================
  // 5. 記録・設定・バックアップ画面
  // =========================================================================
  function renderRecord() {
    const container = document.getElementById("view-record");

    let totalAttempts = 0;
    let totalCorrect = 0;
    Object.values(state.questionRecords).forEach((r) => {
      totalAttempts += r.attempts || 0;
      totalCorrect += r.correct || 0;
    });
    const overallAcc = totalAttempts > 0 ? `${Math.round((totalCorrect / totalAttempts) * 100)}%` : "0%";
    const learnedCardsTotal = ALL_CARDS.filter((c) => getCardStatus(c.id) === "learned").length;

    const lawRows = SUBJECTS.laws.map((law) => {
      const qs = ALL_QUESTIONS.filter((q) => q.lawId === law.id);
      let att = 0;
      let cor = 0;
      let solved = 0;
      qs.forEach((q) => {
        const r = state.questionRecords[q.id];
        if (r) {
          solved += 1;
          att += r.attempts;
          cor += r.correct;
        }
      });
      const acc = att > 0 ? `${Math.round((cor / att) * 100)}%` : "未挑戦";
      return `
        <li>
          <div class="flat-row">
            <div>
              <div class="flat-title">${escapeHtml(law.name)}</div>
              <div class="flat-meta">解いた数 ${solved}/${qs.length}問（延べ${att}回）</div>
            </div>
            <span class="badge ${att > 0 && cor / att >= 0.8 ? "badge-ok" : ""}">正答率 ${acc}</span>
          </div>
        </li>
      `;
    }).join("");

    container.innerHTML = `
      <h2 class="sec-head">学習の記録</h2>
      <div class="metrics-3">
        <div class="metric">
          <div class="metric-num">${totalAttempts}</div>
          <div class="metric-lbl">解いた回数</div>
        </div>
        <div class="metric">
          <div class="metric-num is-red">${overallAcc}</div>
          <div class="metric-lbl">全体の正答率</div>
        </div>
        <div class="metric">
          <div class="metric-num">${learnedCardsTotal}<small>/${ALL_CARDS.length}</small></div>
          <div class="metric-lbl">覚えたカード</div>
        </div>
      </div>

      <h3 class="sec-head" style="font-size:17px;">分野別の記録</h3>
      <ul class="flat-list">${categoryRowsHtml()}</ul>

      <h3 class="sec-head" style="font-size:17px;">教育法規（法令別）の記録</h3>
      <ul class="flat-list">${lawRows}</ul>

      <h2 class="sec-head" id="settingsAnchor">設定</h2>
      <div class="form-group">
        <span class="form-label">今のメイン（「今日やること」の出し方）</span>
        <div class="segments" style="margin-bottom:4px;">
          <button type="button" class="seg-btn ${state.settings.focusMode === "kihon_gakushiki" ? "active" : ""}" data-action="set-focus-mode" data-val="kihon_gakushiki">教育基本法と学施規</button>
          <button type="button" class="seg-btn ${state.settings.focusMode === "all" ? "active" : ""}" data-action="set-focus-mode" data-val="all">全分野</button>
        </div>
        <p class="flat-meta">演習・暗記タブでは、どの設定でも他の分野を手で選んで勉強できます。</p>
      </div>

      <div class="form-group">
        <label class="form-label" for="examDateInput">試験日（未確定なら空欄のままで使えます）</label>
        <div class="form-row">
          <input type="date" id="examDateInput" class="input-box" value="${escapeHtml(state.settings.examDate)}">
          <button type="button" class="btn btn-sub btn-sm" data-action="clear-exam-date">未設定に戻す</button>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="dailyQInput">今日やる問題数（初期値：5問）</label>
        <div class="form-row">
          <input type="number" id="dailyQInput" class="input-box" min="1" max="20" value="${state.settings.dailyQuestions}" style="width:90px;">
          <span>問 / 日</span>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="dailyCInput">今日やる暗記枚数（初期値：5枚）</label>
        <div class="form-row">
          <input type="number" id="dailyCInput" class="input-box" min="1" max="30" value="${state.settings.dailyCards}" style="width:90px;">
          <span>枚 / 日</span>
        </div>
      </div>

      <div class="form-group">
        <span class="form-label">画面の明るさ</span>
        <div class="segments" style="margin-bottom:0;">
          <button type="button" class="seg-btn ${state.settings.theme === "auto" ? "active" : ""}" data-action="set-theme" data-val="auto">端末に合わせる</button>
          <button type="button" class="seg-btn ${state.settings.theme === "light" ? "active" : ""}" data-action="set-theme" data-val="light">明るい画面</button>
          <button type="button" class="seg-btn ${state.settings.theme === "dark" ? "active" : ""}" data-action="set-theme" data-val="dark">暗い画面</button>
        </div>
      </div>

      <h2 class="sec-head">バックアップと復元</h2>
      <p class="sec-sub">学習記録はこの端末の中だけに保存されます。機種変更や万一のときに備え、ファイルとして保存・読み込みできます。</p>
      <div class="btn-row" style="margin-bottom:12px;">
        <button type="button" class="btn btn-navy" data-action="export-backup">ファイルに書き出す</button>
        <label class="btn btn-sub" for="importFileInput" style="cursor:pointer;">
          ファイルから復元
          <input type="file" id="importFileInput" accept=".json,application/json" hidden>
        </label>
      </div>

      <div style="margin-top:24px; padding-top:16px; border-top:2px solid var(--line);">
        <button type="button" class="btn btn-sub btn-sm" data-action="reset-all-data">学習記録を初期化する</button>
      </div>
    `;

    // 設定変更イベント
    document.getElementById("examDateInput").addEventListener("change", (e) => {
      state.settings.examDate = e.target.value || "";
      saveState();
      showToast(state.settings.examDate ? `試験日を ${state.settings.examDate} に設定しました` : "試験日を未設定にしました");
    });

    document.getElementById("dailyQInput").addEventListener("change", (e) => {
      const v = Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 5));
      e.target.value = v;
      state.settings.dailyQuestions = v;
      saveState();
      showToast(`今日の問題数を ${v}問 に変更しました`);
    });

    document.getElementById("dailyCInput").addEventListener("change", (e) => {
      const v = Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 5));
      e.target.value = v;
      state.settings.dailyCards = v;
      saveState();
      showToast(`今日の暗記枚数を ${v}枚 に変更しました`);
    });

    document.getElementById("importFileInput").addEventListener("change", handleBackupFileSelect);
  }

  // ---------- バックアップ書き出し・安全な復元 ----------
  function exportBackup() {
    const payload = {
      app: "hyogo-kyosai-edu-law",
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: state
    };
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `hyogo-kyosai-backup-${getTodayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("バックアップファイルを書き出しました");
  }

  function validateBackupObject(parsed) {
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: "ファイルの形式が正しくありません（JSONとして読み込めませんでした）。" };
    }
    if (parsed.app !== "hyogo-kyosai-edu-law") {
      return { ok: false, error: "このアプリのバックアップファイルではありません。既存の記録はそのまま残しています。" };
    }
    if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
      return { ok: false, error: `対応していない形式バージョン（${String(parsed.schemaVersion)}）です。既存の記録はそのまま残しています。` };
    }
    if (!parsed.data || typeof parsed.data !== "object") {
      return { ok: false, error: "バックアップの中身（data）が見つかりません。既存の記録はそのまま残しています。" };
    }
    const d = parsed.data;
    if (
      typeof d.settings !== "object" ||
      typeof d.questionRecords !== "object" ||
      typeof d.cardRecords !== "object"
    ) {
      return { ok: false, error: "バックアップデータが壊れているか不完全です。既存の記録はそのまま残しています。" };
    }
    return { ok: true, normalized: normalizeState(d) };
  }

  function handleBackupFileSelect(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      let parsed;
      try {
        parsed = JSON.parse(String(reader.result));
      } catch (err) {
        showToast("壊れたファイルのため読み込めませんでした。記録は消えていません。");
        return;
      }

      const check = validateBackupObject(parsed);
      if (!check.ok) {
        showToast(check.error);
        return;
      }

      const qCount = Object.keys(check.normalized.questionRecords).length;
      const cCount = Object.keys(check.normalized.cardRecords).length;
      openModal(
        "学習記録を復元しますか？",
        `選択したバックアップ（形式バージョン ${BACKUP_SCHEMA_VERSION}）で現在の記録を上書きします。\n\n含まれる記録：問題 ${qCount}件、暗記カード ${cCount}件`,
        "復元する",
        () => {
          state = check.normalized;
          saveState();
          applyTheme();
          renderActiveTab();
          showToast("学習記録を復元しました");
        }
      );
    };
    reader.onerror = () => {
      showToast("ファイルの読み込みに失敗しました。記録は消えていません。");
    };
    reader.readAsText(file);
  }

  // ---------- グローバルクリック委譲 ----------
  document.addEventListener("click", (e) => navRun(() => handleClick(e)));

  function handleClick(e) {
    const tabBtn = e.target.closest(".tab-btn");
    if (tabBtn && tabBtn.dataset.tab) {
      // いま開いているタブをもう一度押すと、そのタブの最初の画面へ
      if (tabBtn.dataset.tab === ui.activeTab) {
        if (ui.activeTab === "practice" && !ui.quizSession) {
          ui.practiceLawId = null;
          ui.practiceSetId = null;
          renderPractice();
        }
        if (ui.activeTab === "memorize" && ui.memDone) {
          ui.memDone = false;
          ui.memCardIdx = 0;
          renderMemorize();
        }
        if (ui.activeTab === "yomu" && ui.yomuLaw) {
          ui.yomuLaw = null;
          renderYomu();
        }
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      ui.memReturnContext = null;
      switchTab(tabBtn.dataset.tab);
      return;
    }

    const actEl = e.target.closest("[data-action]");
    if (!actEl) return;
    const action = actEl.dataset.action;

    switch (action) {
      case "go-settings":
        switchTab("record");
        setTimeout(() => {
          const anchor = document.getElementById("settingsAnchor");
          if (anchor) anchor.scrollIntoView({ behavior: "smooth" });
        }, 50);
        break;

      case "open-category":
        if (actEl.dataset.cat === LAW_CATEGORY) {
          ui.practiceLawId = null;
          ui.practiceSetId = null;
          ui.quizSession = null;
          switchTab("practice");
        } else {
          ui.practiceLawId = actEl.dataset.cat;
          ui.practiceSetId = null;
          ui.quizSession = null;
          switchTab("practice");
        }
        break;

      case "mem-subject":
        setMemSubject(actEl.dataset.val);
        renderMemorize();
        break;

      case "match-kind":
        ui.matchKind = actEl.dataset.val;
        ui.matchItem = null;
        renderMemorize();
        break;

      case "match-dir":
        ui.matchDir = actEl.dataset.val;
        ui.matchItem = null;
        renderMemorize();
        break;

      case "match-answer":
        if (!ui.matchAnswered) {
          ui.matchAnswered = actEl.dataset.val;
          renderMemorize();
        }
        break;

      case "match-next":
        ui.matchItem = null;
        renderMemorize();
        break;

      case "go-kihonho":
        ui.memSubject = LAW_CATEGORY;
        ui.memFilter = "kihonho";
        ui.memMode = "list";
        ui.memCardList = [];
        ui.memCardIdx = 0;
        ui.memStatus = "all";
        ui.memBase = null;
        switchTab("memorize");
        break;

      case "start-today-quiz":
        startQuizSession("今日の問題", getTodayQueueQuestions(), "home");
        break;

      case "start-today-cards": {
        const list = getTodayQueueCards();
        if (list.length === 0) {
          showToast("暗記カードがありません。");
          return;
        }
        setMemSubject(list[0].categoryId);
        ui.memCardList = list;
        ui.memCardIdx = 0;
        ui.flashFlipped = false;
        ui.memMode = "flash";
        switchTab("memorize");
        break;
      }

      case "open-law-practice":
        ui.quizSession = null;
        ui.practiceLawId = actEl.dataset.law;
        ui.practiceSetId = null;
        switchTab("practice");
        break;

      case "open-set-practice":
        ui.quizSession = null;
        ui.practiceSetId = actEl.dataset.set;
        renderPractice();
        break;

      case "back-to-field-sets":
        if (navBack()) return;
        ui.practiceSetId = null;
        renderPractice();
        break;

      case "back-to-law-list":
        if (navBack()) return;
        ui.practiceLawId = null;
        ui.practiceSetId = null;
        renderPractice();
        break;

      case "set-to-cards": {
        const setId = actEl.dataset.set;
        const cards = ALL_CARDS.filter((c) => c.setId === setId);
        if (cards.length === 0) return;
        ui.memReturnContext = { tab: "practice", label: "テーマに戻る" };
        setMemSubject(cards[0].categoryId);
        ui.memFilter = filterFor(cards[0]);
        ui.memCardList = cards;
        ui.memCardIdx = 0;
        ui.flashFlipped = false;
        ui.memMode = "flash";
        switchTab("memorize");
        break;
      }

      case "start-set-quiz": {
        const setId = actEl.dataset.set;
        const s = SET_MAP.get(setId);
        const qs = ALL_QUESTIONS.filter((q) => q.setId === setId);
        startQuizSession(s ? s.title : "演習", qs, "practice");
        break;
      }

      case "practice-to-cards": {
        const lawId = actEl.dataset.law;
        const cards = ALL_CARDS.filter((c) => c.lawId === lawId && (c.categoryId !== LAW_CATEGORY || c.cardType !== "compare"));
        if (cards.length === 0) return;
        setMemSubject(cards[0].categoryId);
        ui.memFilter = filterFor(cards[0]);
        ui.memCardList = cards;
        ui.memCardIdx = 0;
        ui.flashFlipped = false;
        ui.memMode = "flash";
        switchTab("memorize");
        break;
      }

      case "start-law-quiz": {
        const lawId = actEl.dataset.law;
        const law = LAW_MAP.get(lawId);
        const qs = ALL_QUESTIONS.filter((q) => q.lawId === lawId);
        startQuizSession(law ? law.name : "演習", qs, "practice");
        break;
      }

      case "start-all-quiz":
        startQuizSession(`教育法規 全${LAW_QUESTIONS.length}問`, LAW_QUESTIONS, "practice");
        break;

      case "start-due-quiz":
        startQuizSession("期限が来た復習問題", getDueQuestions(), "review");
        break;

      case "start-due-cards": {
        const dueC = getDueCards();
        if (dueC.length === 0) return;
        setMemSubject(dueC[0].categoryId);
        ui.memCardList = dueC;
        ui.memCardIdx = 0;
        ui.flashFlipped = false;
        ui.memMode = "flash";
        switchTab("memorize");
        break;
      }

      // 暗記タブ操作
      case "mem-restart":
        ui.memDone = false;
        ui.memCardIdx = 0;
        ui.flashFlipped = false;
        ui.clozeRevealed = new Set();
        ui.clozeFullShown = false;
        renderMemorize();
        break;

      case "mem-finish":
        ui.memDone = false;
        switchTab("home");
        break;

      case "mem-opt":
        ui.memOptOpen = !ui.memOptOpen;
        renderMemorize();
        break;

      case "mem-law": {
        const val = actEl.dataset.val;
        const mode = ui.memMode === "match" ? "list" : ui.memMode;
        ui.memReturnContext = null;
        setMemSubject(val === "gakushiki" ? "gakushiki" : LAW_CATEGORY);
        ui.memMode = val === "gakushiki" && mode === "numquiz" ? "list" : mode;
        if (ui.memMode === "flash" || ui.memMode === "cloze") ui.memCardIdx = firstUnlearnedIdx(getFilteredCards());
        if (ui.memMode === "numquiz") buildNumberQuizQuestion();
        renderMemorize();
        break;
      }

      case "yomu-law":
        ui.yomuTocLaw = actEl.dataset.law;
        renderYomu();
        break;

      case "yomu-open":
        ui.yomuLaw = actEl.dataset.law;
        ui.yomuTocLaw = ui.yomuLaw;
        renderYomu();
        window.HYOGO_YOMU_VIEW.jump(actEl.dataset.art);
        break;

      case "yomu-toc":
        if (navBack()) return;
        ui.yomuLaw = null;
        renderYomu();
        break;

      case "yomu-hide":
        window.HYOGO_YOMU_VIEW.toggleHide();
        break;

      case "yomu-kw":
        if (actEl.closest(".is-hide")) actEl.classList.toggle("open");
        break;

      case "home-cards": {
        const lawId = actEl.dataset.law;
        const cards = ALL_CARDS.filter((c) => c.lawId === lawId);
        if (cards.length === 0) return;
        setMemSubject(cards[0].categoryId);
        ui.memFilter = filterFor(cards[0]);
        ui.memCardList = cards;
        ui.memCardIdx = Math.max(0, cards.findIndex((c) => getCardStatus(c.id) !== "learned"));
        ui.memMode = "flash";
        ui.memReturnContext = null;
        switchTab("memorize");
        break;
      }

      case "mem-filter":
        ui.memDone = false;
        ui.memStatus = "all";
        ui.memBase = null;
        ui.memFilter = actEl.dataset.val;
        ui.memCardList = [];
        ui.memCardIdx = 0;
        ui.flashFlipped = false;
        ui.clozeRevealed = new Set();
        ui.clozeFullShown = false;
        renderMemorize();
        break;

      case "mem-mode": {
        // いまの一覧と位置のまま、覚え方だけ切り替える
        if (ui.memDone) ui.memCardIdx = 0;
        ui.memDone = false;
        ui.memMode = actEl.dataset.val;
        if (ui.memMode === "list" && ui.memCardList.length === 1 && !ui.memBase) {
          ui.memCardList = [];
          ui.memCardIdx = 0;
        }
        if ((ui.memMode === "flash" || ui.memMode === "cloze") && ui.memCardList.length === 0 && ui.memCardIdx === 0) {
          ui.memCardIdx = firstUnlearnedIdx(getFilteredCards());
        }
        ui.flashFlipped = false;
        ui.clozeRevealed = new Set();
        ui.clozeFullShown = false;
        if (ui.memMode === "numquiz") buildNumberQuizQuestion();
        renderMemorize();
        break;
      }

      case "mem-status": {
        const val = actEl.dataset.val;
        const base = ui.memBase || (ui.memCardList.length > 0 ? ui.memCardList : getFilteredCards());
        const list = val === "all" ? base : base.filter((c) => getCardStatus(c.id) === val);
        if (list.length === 0) {
          showToast(val === "check" ? "あやしいカードはありません" : "未学習のカードはありません");
          return;
        }
        ui.memStatus = val;
        ui.memBase = val === "all" ? null : base;
        ui.memCardList = list;
        ui.memCardIdx = 0;
        ui.memDone = false;
        ui.flashFlipped = false;
        ui.clozeRevealed = new Set();
        ui.clozeFullShown = false;
        renderMemorize();
        break;
      }

      case "open-card-detail": {
        const cid = actEl.dataset.cardId;
        const card = CARD_MAP.get(cid);
        if (!card) return;
        setMemSubject(card.categoryId);
        ui.memFilter = filterFor(card);
        const filtered = getFilteredCards();
        const foundIdx = filtered.findIndex((c) => c.id === cid);
        ui.memCardList = foundIdx >= 0 ? filtered : [card];
        ui.memCardIdx = foundIdx >= 0 ? foundIdx : 0;
        ui.flashFlipped = true;
        ui.memMode = "flash";
        switchTab("memorize");
        break;
      }

      case "jump-to-card": {
        const cid = actEl.dataset.cardId;
        const card = CARD_MAP.get(cid);
        if (!card) return;
        if (ui.activeTab !== "memorize") ui.memReturnContext = { tab: ui.activeTab };
        setMemSubject(card.categoryId);
        ui.memFilter = filterFor(card);
        ui.memCardList = [card];
        ui.memCardIdx = 0;
        ui.flashFlipped = true;
        ui.memMode = "flash";
        switchTab("memorize");
        break;
      }

      case "return-from-card": {
        if (navBack()) return;
        const ret = ui.memReturnContext;
        ui.memReturnContext = null;
        switchTab(ret ? ret.tab : "practice");
        break;
      }

      case "flip-flash":
        // リンク・ボタンクリック時はめくらない
        if (e.target.closest("a, button, details")) return;
        ui.flashFlipped = !ui.flashFlipped;
        renderMemorize();
        break;

      case "set-focus-mode": {
        const val = actEl.dataset.val;
        if (val === "kihon_gakushiki" || val === "all") {
          state.settings.focusMode = val;
          saveState();
          renderRecord();
          showToast(val === "kihon_gakushiki" ? "今のメインを「教育基本法と学施規」にしました" : "今のメインを「全分野」にしました");
        }
        break;
      }

      case "guide-to-card": {
        const cid = actEl.dataset.cardId;
        const card = CARD_MAP.get(cid);
        if (!card) return;
        ui.memReturnContext = { tab: "home", label: "ホームに戻る" };
        setMemSubject(card.categoryId);
        ui.memFilter = filterFor(card);
        const filtered = getFilteredCards();
        const foundIdx = filtered.findIndex((c) => c.id === cid);
        ui.memCardList = foundIdx >= 0 ? filtered : [card];
        ui.memCardIdx = foundIdx >= 0 ? foundIdx : 0;
        ui.flashFlipped = false;
        ui.memMode = "flash";
        switchTab("memorize");
        break;
      }

      case "guide-to-quiz": {
        const lawId = actEl.dataset.law;
        const setId = actEl.dataset.set;
        ui.quizSession = null;
        ui.practiceLawId = lawId || null;
        ui.practiceSetId = setId && SET_MAP.has(setId) ? setId : null;
        switchTab("practice");
        break;
      }

      case "toggle-flash-front":
        ui.flashFrontType = ui.flashFrontType === "title" ? "blank" : "title";
        ui.flashFlipped = false;
        renderMemorize();
        break;

      case "rate-card": {
        const cid = actEl.dataset.cardId;
        const rate = actEl.dataset.rate;
        recordCardResult(cid, rate);
        showToast(rate === "learned" ? "「覚えた」に記録しました" : "「あやしい」に入れました（復習に追加）");
        const list = ui.memCardList.length > 0 ? ui.memCardList : getFilteredCards();
        if (ui.memCardIdx < list.length - 1) {
          ui.memCardIdx += 1;
          ui.flashFlipped = false;
          ui.clozeRevealed = new Set();
          ui.clozeFullShown = false;
          window.scrollTo(0, 0);
        } else {
          ui.memDone = true;
          window.scrollTo(0, 0);
        }
        renderMemorize();
        break;
      }

      case "mem-prev":
        ui.memDone = false;
        if (ui.memCardIdx > 0) {
          ui.memCardIdx -= 1;
          ui.flashFlipped = false;
          ui.clozeRevealed = new Set();
          ui.clozeFullShown = false;
          window.scrollTo(0, 0);
          renderMemorize();
        }
        break;

      case "mem-next": {
        const list = ui.memCardList.length > 0 ? ui.memCardList : getFilteredCards();
        if (ui.memCardIdx < list.length - 1) {
          ui.memCardIdx += 1;
          ui.flashFlipped = false;
          ui.clozeRevealed = new Set();
          ui.clozeFullShown = false;
          window.scrollTo(0, 0);
          renderMemorize();
        }
        break;
      }

      case "cloze-level":
        ui.clozeLevel = Number(actEl.dataset.val) || 1;
        ui.clozeRevealed = new Set();
        ui.clozeFullShown = false;
        renderMemorize();
        break;

      case "toggle-cloze-blank": {
        const idx = Number(actEl.dataset.idx);
        if (ui.clozeRevealed.has(idx)) ui.clozeRevealed.delete(idx);
        else ui.clozeRevealed.add(idx);
        renderMemorize();
        break;
      }

      case "toggle-cloze-full":
        ui.clozeFullShown = !ui.clozeFullShown;
        renderMemorize();
        break;

      case "cloze-reveal-all":
        if (ui.clozeLevel === 3) {
          ui.clozeFullShown = true;
        } else {
          for (let i = 0; i < 40; i++) ui.clozeRevealed.add(i);
        }
        renderMemorize();
        break;

      case "numquiz-dir":
        ui.numQuizDir = actEl.dataset.val;
        buildNumberQuizQuestion();
        renderMemorize();
        break;

      case "numquiz-answer":
        if (!ui.numQuizAnswered) {
          ui.numQuizAnswered = actEl.dataset.val;
          renderMemorize();
        }
        break;

      case "numquiz-next":
        buildNumberQuizQuestion();
        renderMemorize();
        break;

      // クイズ操作
      case "answer-choice": {
        const sess = ui.quizSession;
        if (!sess || sess.selected !== null || sess.isDontKnow) return;
        const idx = Number(actEl.dataset.idx);
        const q = sess.questions[sess.idx];
        sess.selected = idx;
        const ok = idx === q.answerIndex;
        if (ok) sess.correctCount += 1;
        else sess.wrong.push(q);
        recordQuestionAnswer(q, ok, false);
        renderPractice();
        break;
      }

      case "answer-dontknow": {
        const sess = ui.quizSession;
        if (!sess || sess.selected !== null || sess.isDontKnow) return;
        const q = sess.questions[sess.idx];
        sess.isDontKnow = true;
        sess.wrong.push(q);
        recordQuestionAnswer(q, false, true);
        renderPractice();
        break;
      }

      case "next-question": {
        const sess = ui.quizSession;
        if (!sess) return;
        if (sess.idx + 1 < sess.questions.length) {
          sess.idx += 1;
          sess.selected = null;
          sess.isDontKnow = false;
        } else {
          sess.finished = true;
        }
        window.scrollTo({ top: 0, behavior: "instant" });
        renderPractice();
        break;
      }

      case "close-quiz": {
        if (navBack(true)) return;
        const ret = ui.quizSession ? ui.quizSession.returnTab : "practice";
        ui.quizSession = null;
        switchTab(ret);
        break;
      }

      case "retry-quiz": {
        const sess = ui.quizSession;
        if (!sess) return;
        startQuizSession(sess.title, sess.questions, sess.returnTab);
        break;
      }

      case "retry-wrong": {
        const sess = ui.quizSession;
        if (!sess) return;
        startQuizSession("間違えた問題", sess.wrong, sess.returnTab);
        break;
      }

      case "start-wrong-quiz":
        startQuizSession("今日間違えた問題", getTodayWrongQuestions(), "review");
        break;

      // 設定・バックアップ操作
      case "clear-exam-date":
        state.settings.examDate = "";
        saveState();
        renderRecord();
        showToast("試験日を未設定に戻しました");
        break;

      case "set-theme":
        state.settings.theme = actEl.dataset.val;
        saveState();
        applyTheme();
        renderRecord();
        break;

      case "export-backup":
        exportBackup();
        break;

      case "reset-all-data":
        openModal(
          "学習記録を初期化しますか？",
          "これまでの問題・暗記カードの記録と設定がすべて消えます。必要なら先にバックアップを書き出してください。",
          "初期化する",
          () => {
            state = createDefaultState();
            saveState();
            applyTheme();
            renderRecord();
            showToast("学習記録を初期化しました");
          }
        );
        break;
    }
  }

  // モーダルボタン
  document.getElementById("modalCancelBtn").addEventListener("click", closeModal);
  document.getElementById("modalConfirmBtn").addEventListener("click", () => {
    const fn = modalConfirmHandler;
    closeModal();
    if (fn) fn();
  });

  // Service Worker 登録＆更新通知
  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (location.protocol !== "http:" && location.protocol !== "https:") return;

    navigator.serviceWorker.register("./sw.js").then((reg) => {
      const showUpdate = (worker) => {
        const banner = document.getElementById("updateBanner");
        const btn = document.getElementById("reloadAppBtn");
        banner.hidden = false;
        btn.onclick = () => {
          worker.postMessage({ type: "SKIP_WAITING" });
        };
      };

      if (reg.waiting) showUpdate(reg.waiting);

      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) {
            showUpdate(nw);
          }
        });
      });

      let refreshing = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!refreshing) {
          refreshing = true;
          location.reload();
        }
      });
    }).catch(() => {
      // ローカル環境等で登録不可でもアプリ本体は通常通り動く
    });
  }

  // 初期化
  applyTheme();
  renderActiveTab();
  navInit();
  document.addEventListener("touchstart", () => {}, { passive: true });
  registerServiceWorker();
})();
