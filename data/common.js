/* 追加分野のデータを、教育法規と同じ項目の形にそろえる部品
 * ID の付け方: 問題 q-<分野>-001 / カード card-<分野>-01 / セット set-<分野>-01（一度付けた ID は変えない）
 */
window.HYOGO_EXTRA = { questions: [], cards: [], sets: [] };

window.HYOGO_FIELD = function (fieldId, fieldName, checkedDate, sources, categoryIdOverride) {
  "use strict";
  const catId = categoryIdOverride || fieldId;
  // date: 条文や資料を確認し直した項目だけ、分野の確認日より新しい日付を指定する
  function source(key, article, date) {
    const s = sources[key];
    if (!s) throw new Error("出典キーがありません: " + key);
    return { name: s.name, article: article, url: s.url || "", checkedDate: date || checkedDate };
  }

  return {
    // 小テーマ（1セット：まず読む説明＋問題5問＋暗記カード3〜5枚）
    set: function (s) {
      window.HYOGO_EXTRA.sets.push({
        id: s.id,
        fieldId: fieldId,
        fieldName: fieldName,
        title: s.title,
        recheck: !!s.recheck,
        recheckNote: s.recheckNote || "",
        guide: {
          what: s.what,
          why: s.why,
          keywords: s.keywords || [],
          pitfall: s.pitfall,
          example: s.example,
          source: source(s.src[0], s.src[1], s.src[2])
        }
      });
    },
    // type: "term"（用語） | "person"（人物） | "compare"（比較） | "timeline"（年表） | "formula"（公式・手順）
    card: function (c) {
      const keywords = [];
      c.text.forEach(function (seg) {
        (seg.match(/\{\{.+?\}\}/g) || []).forEach(function (m) { keywords.push(m.slice(2, -2)); });
      });
      const labels = { term: "用語", person: "人物", compare: "比較", timeline: "年表", formula: "公式・手順" };
      window.HYOGO_EXTRA.cards.push({
        id: c.id,
        setId: c.set || null,
        categoryId: catId,
        lawId: fieldId,
        lawName: fieldName,
        cardType: c.type,
        isCoreKihonho: false,
        chapter: c.group,
        articleNo: c.articleNo || labels[c.type] || "要点",
        articleSort: window.HYOGO_EXTRA.cards.length,
        title: c.title,
        oneLine: c.one,
        keywords: keywords,
        textSegments: c.text,
        plainLanguage: c.plain,
        example: c.example,
        pitfall: c.pitfall,
        related: c.related || [],
        relatedCards: c.relatedCards || [],
        source: source(c.src[0], c.src[1], c.src[2])
      });
    },
    // pos: 正解を置く位置（0〜3）。wrong: [[選択肢, 違う理由], ×3]
    q: function (q) {
      const choices = q.wrong.map(function (w) { return w[0]; });
      choices.splice(q.pos, 0, q.answer);
      window.HYOGO_EXTRA.questions.push({
        id: q.id,
        setId: q.set || null,
        categoryId: catId,
        lawId: fieldId,
        lawName: fieldName,
        format: q.format || "choice",
        scene: !!q.scene,
        cardId: q.card,
        relatedCards: q.relatedCards || [],
        prompt: q.prompt,
        choices: choices,
        answerIndex: q.pos,
        explanation: {
          reason: q.reason,
          wrongReasons: q.wrong.map(function (w) { return w[0] + "：" + w[1]; }),
          plainLanguage: q.plain,
          example: q.example,
          source: source(q.src[0], q.src[1], q.src[2])
        }
      });
    }
  };
};
