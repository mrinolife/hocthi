/* Hoc Thi — app.js
 * Vanilla JS PWA logic: data loading, routing, flashcard/quiz flow,
 * speech synthesis + speech recognition grading, profile substitution.
 * No frameworks, no build step, no external network calls.
 */
(function () {
  'use strict';

  var LS_LANG = 'hocthi.lang.v1';       // 'vi' | 'en' — which language leads on cards
  var LS_PROFILE = 'hocthi.profile.v1'; // { legalName, familyName, ... }
  var LS_THEME = 'hocthi.theme.v1';     // 'light' | 'dark' — explicit choice overrides OS setting

  // ---------------- theme (light/dark toggle) ----------------
  function currentTheme() {
    var saved = localStorage.getItem(LS_THEME);
    if (saved === 'light' || saved === 'dark') return saved;
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
  }

  function setTheme(theme) {
    localStorage.setItem(LS_THEME, theme);
    applyTheme(theme);
    render();
  }

  applyTheme(currentTheme());

  var STOPWORDS = new Set([
    'the','a','an','of','to','in','on','for','and','or','is','are','was','were',
    'do','does','did','you','your','it','its','that','this','be','have','has',
    'had','with','as','at','by','from','than','what','who','how','when','where',
    'why','which','their','they','we','our','us','one','two','can','will','would',
    'i','he','she','him','her','his','if','not','no','yes'
  ]);

  var state = {
    lang: localStorage.getItem(LS_LANG) || 'vi',
    civics: null,        // civics-en.json
    civicsVi: null,       // civics-vi.json -> map by id
    n400: null,           // n400.json
    profile: loadProfile(),
    route: '#/'
  };

  // ---------------- data loading ----------------
  function loadJSON(path) {
    return fetch(path, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('failed to load ' + path);
      return r.json();
    });
  }

  function loadProfile() {
    try {
      return JSON.parse(localStorage.getItem(LS_PROFILE)) || {};
    } catch (e) { return {}; }
  }

  function saveProfile(p) {
    state.profile = p;
    localStorage.setItem(LS_PROFILE, JSON.stringify(p));
  }

  // ---------------- card id helpers ----------------
  function civicsCardId(q) { return 'civics:' + q.id; }
  function interviewCardId(item) { return 'interview:' + item.id; }
  function vocabCardId(item) { return 'vocab:' + item.id; }

  function allCivicsIds() { return state.civics.questions.map(civicsCardId); }
  function allInterviewIds() { return state.n400.interview.map(interviewCardId); }
  function allVocabIds() { return state.n400.vocab.map(vocabCardId); }

  function civicsViById(id) {
    if (!state.civicsVi) return null;
    if (!state.civicsVi._map) {
      state.civicsVi._map = {};
      state.civicsVi.items.forEach(function (it) { state.civicsVi._map[it.id] = it; });
    }
    return state.civicsVi._map[id] || null;
  }

  // ---------------- text normalization / fuzzy match ----------------
  function stripParentheticals(s) {
    return s.replace(/\([^)]*\)/g, ' ');
  }

  function normalize(s) {
    s = stripParentheticals(s || '');
    s = s.toLowerCase();
    s = s.replace(/[.,!?;:"'’]/g, ' ');
    s = s.replace(/[^a-z0-9\s\-]/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    // strip a single leading article
    s = s.replace(/^(the|a|an)\s+/, '');
    return s;
  }

  function contentWords(s) {
    return normalize(s).split(' ').filter(function (w) {
      return w.length > 0 && !STOPWORDS.has(w);
    });
  }

  // bigram Dice coefficient — cheap, dependency-free string similarity
  function bigrams(s) {
    var out = [];
    var padded = ' ' + s + ' ';
    for (var i = 0; i < padded.length - 1; i++) out.push(padded.slice(i, i + 2));
    return out;
  }

  function similarity(a, b) {
    a = normalize(a); b = normalize(b);
    if (!a.length || !b.length) return 0;
    if (a === b) return 1;
    var ba = bigrams(a), bb = bigrams(b);
    var counts = {};
    ba.forEach(function (g) { counts[g] = (counts[g] || 0) + 1; });
    var overlap = 0;
    bb.forEach(function (g) {
      if (counts[g] > 0) { overlap++; counts[g]--; }
    });
    return (2 * overlap) / (ba.length + bb.length);
  }

  function keywordOverlapScore(transcript, accepted) {
    var tWords = new Set(contentWords(transcript));
    var aWords = contentWords(accepted);
    if (!aWords.length) return 0;
    var hit = aWords.filter(function (w) { return tWords.has(w); }).length;
    return hit / aWords.length;
  }

  // Returns { verdict: 'correct'|'partial'|'wrong', best, score }
  function gradeTranscript(transcript, acceptedList) {
    var best = { verdict: 'wrong', best: '', score: 0 };
    acceptedList.forEach(function (accepted) {
      var kw = keywordOverlapScore(transcript, accepted);
      var sim = similarity(transcript, accepted);
      var score = Math.max(kw, sim);
      var verdict;
      if (kw >= 0.999 || sim >= 0.72) verdict = 'correct';
      else if (kw >= 0.5 || sim >= 0.45) verdict = 'partial';
      else verdict = 'wrong';
      var rank = { correct: 2, partial: 1, wrong: 0 };
      if (rank[verdict] > rank[best.verdict] || (rank[verdict] === rank[best.verdict] && score > best.score)) {
        best = { verdict: verdict, best: accepted, score: score };
      }
    });
    return best;
  }

  // ---------------- speech synthesis ----------------
  var enVoice = null;
  function pickEnVoice() {
    if (!('speechSynthesis' in window)) return;
    var voices = speechSynthesis.getVoices();
    if (!voices.length) return;
    enVoice = voices.find(function (v) { return v.lang === 'en-US'; }) ||
              voices.find(function (v) { return /^en/i.test(v.lang); }) ||
              voices[0];
  }
  if ('speechSynthesis' in window) {
    pickEnVoice();
    speechSynthesis.onvoiceschanged = pickEnVoice;
  }

  function speak(text) {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    if (enVoice) u.voice = enVoice;
    u.rate = 0.92;
    speechSynthesis.speak(u);
  }

  // ---------------- speech recognition ----------------
  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  function micAvailable() { return !!SpeechRec; }

  function listenOnce(onResult, onError, onEnd) {
    var rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    rec.onresult = function (e) {
      var transcript = '';
      for (var i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript + ' ';
      onResult(transcript.trim());
    };
    rec.onerror = function (e) { onError && onError(e); };
    rec.onend = function () { onEnd && onEnd(); };
    try { rec.start(); } catch (e) { onError && onError(e); }
    return rec;
  }

  // ---------------- profile substitution ----------------
  var PROFILE_FIELDS = [
    { key: 'legalName', label_vi: 'Tên hợp pháp đầy đủ (Legal name)' },
    { key: 'familyName', label_vi: 'Họ (Family name)' },
    { key: 'givenName', label_vi: 'Tên (Given name)' },
    { key: 'countryOfBirth', label_vi: 'Quốc gia nơi sinh (Country of birth)' },
    { key: 'countryOfCitizenship', label_vi: 'Quốc tịch hiện tại (Country of citizenship)' },
    { key: 'maritalStatus', label_vi: 'Tình trạng hôn nhân (Marital status)' },
    { key: 'occupation', label_vi: 'Nghề nghiệp (Occupation)' },
    { key: 'employer', label_vi: 'Chỗ làm hiện tại (Current employer)' },
    { key: 'addressHistory', label_vi: 'Các địa chỉ 5 năm qua (Address history)', textarea: true }
  ];

  function substituteBio(template) {
    var m = /^\{\{(\w+)\}\}$/.exec(template);
    if (!m) return template;
    var key = m[1];
    var val = state.profile[key];
    if (val && val.trim()) return val.trim();
    return null; // signal: not filled in yet
  }

  // ---------------- rendering helpers ----------------
  var app = document.getElementById('app');

  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c == null) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  // ---------------- routing ----------------
  function navigate(hash) {
    window.location.hash = hash;
  }

  window.addEventListener('hashchange', render);

  function currentRoute() {
    return window.location.hash || '#/';
  }

  // ---------------- boot ----------------
  function boot() {
    Promise.all([
      loadJSON('civics-en.json'),
      loadJSON('civics-vi.json'),
      loadJSON('n400.json')
    ]).then(function (results) {
      state.civics = results[0];
      state.civicsVi = results[1];
      state.n400 = results[2];

      Progress.init('civics', allCivicsIds());
      Progress.init('interview', allInterviewIds().concat()); // yesno + bio share one deck
      Progress.init('vocab', allVocabIds());
      Progress.bumpStreakIfNewDay();

      render();
    }).catch(function (err) {
      app.innerHTML = '';
      app.appendChild(el('div', { class: 'card' }, [
        el('h2', {}, ['Lỗi tải dữ liệu (Data load error)']),
        el('p', {}, [String(err && err.message || err)])
      ]));
    });
  }

  // ================= VIEWS =================

  function render() {
    var hash = currentRoute();
    app.innerHTML = '';
    if (hash === '#/' || hash === '') return renderHome();
    if (hash === '#/profile') return renderProfile();
    if (hash === '#/civics') return renderCivicsPicker();
    if (hash.indexOf('#/civics/quiz/') === 0) return renderQuiz('civics', hash.slice('#/civics/quiz/'.length));
    if (hash === '#/interview/quiz') return renderQuiz('interview');
    if (hash === '#/vocab/quiz') return renderQuiz('vocab');
    if (hash === '#/review/quiz') return renderQuiz('review');
    renderHome();
  }

  function topbar(showLangToggle) {
    var bar = el('div', { class: 'topbar' }, [
      el('div', { class: 'brand' }, ['Học Thi']),
    ]);
    var right = el('div', { style: 'display:flex;align-items:center;gap:8px;' });
    if (showLangToggle !== false) {
      var toggle = el('div', { class: 'lang-toggle' }, [
        el('button', {
          class: state.lang === 'vi' ? 'active' : '',
          onclick: function () { state.lang = 'vi'; localStorage.setItem(LS_LANG, 'vi'); render(); }
        }, ['VI']),
        el('button', {
          class: state.lang === 'en' ? 'active' : '',
          onclick: function () { state.lang = 'en'; localStorage.setItem(LS_LANG, 'en'); render(); }
        }, ['EN'])
      ]);
      right.appendChild(toggle);
    }
    var theme = currentTheme();
    right.appendChild(el('button', {
      class: 'icon-btn',
      title: theme === 'dark' ? 'Chuyển sang giao diện sáng (Switch to light)' : 'Chuyển sang giao diện tối (Switch to dark)',
      onclick: function () { setTheme(theme === 'dark' ? 'light' : 'dark'); }
    }, [theme === 'dark' ? '☀️' : '🌙']));
    right.appendChild(el('button', {
      class: 'icon-btn', title: 'Hồ sơ của tôi', onclick: function () { navigate('#/profile'); }
    }, ['⚙️']));
    bar.appendChild(right);
    return bar;
  }

  function backRow(label) {
    return el('div', { class: 'back-row' }, [
      el('button', { class: 'btn btn-ghost', onclick: function () { navigate('#/'); } }, ['← Trang chính']),
    ]);
  }

  // -------- Home --------
  var GOAL_STEPS = [10, 20, 30, 50];

  function renderHome() {
    app.appendChild(topbar());

    var civicsStats = Progress.getStats('civics');
    var interviewStats = Progress.getStats('interview');
    var vocabStats = Progress.getStats('vocab');
    var dash = Progress.getDashboard();

    var totalMastered = civicsStats.masteredCount + interviewStats.masteredCount + vocabStats.masteredCount;
    var totalCount = civicsStats.totalCount + interviewStats.totalCount + vocabStats.totalCount;

    app.appendChild(el('div', { class: 'card' }, [
      el('h2', {}, ['Xin chào! 👋']),
      el('p', {}, ['Chúc bạn học vui — mỗi ngày một chút sẽ tới gần hơn với kỳ thi quốc tịch.'])
    ]));

    // Daily goal ring + streak/xp/mastered pills
    var dashCard = el('div', { class: 'card dash-card' });
    dashCard.appendChild(goalRing(dash.dailyGoal.count, dash.dailyGoal.goal));
    var pills = el('div', { class: 'stat-strip', style: 'flex:1;margin-bottom:0;' }, [
      statPill('🔥 ' + dash.streakDays, 'Chuỗi ngày', 'Kỷ lục: ' + dash.bestStreak),
      statPill(dash.xp, 'Điểm XP', null),
      statPill(totalMastered + '/' + totalCount, 'Đã thành thạo', null)
    ]);
    dashCard.appendChild(pills);
    app.appendChild(dashCard);

    // Last-7-days activity chart
    app.appendChild(weekChart(dash.week, dash.dailyGoal.goal));

    // Review Today queue
    var allIds = allCivicsIds().concat(allInterviewIds(), allVocabIds());
    var due = Progress.getDueQueue(null, allIds, 20);
    app.appendChild(el('div', { class: 'section-title' }, ['Ôn Tập Hôm Nay']));
    if (due.length === 0) {
      app.appendChild(el('div', { class: 'empty-note' }, ['Không có thẻ nào cần ôn lại lúc này. Tuyệt vời!']));
    } else {
      var reviewBtn = el('button', { class: 'btn btn-primary btn-block', onclick: function () { navigate('#/review/quiz'); } },
        ['Ôn lại ' + due.length + ' thẻ (Review Today)']);
      app.appendChild(reviewBtn);
    }

    app.appendChild(el('div', { class: 'section-title' }, ['Bộ Thẻ Học']));
    app.appendChild(el('div', { class: 'deck-grid' }, [
      deckButton('🏛️', '100 Câu Hỏi Công Dân', '100 civics questions', civicsStats, function () { navigate('#/civics'); }),
      deckButton('🎙️', 'Phỏng Vấn N-400', 'Interview yes/no + bio questions', interviewStats, function () { navigate('#/interview/quiz'); }),
      deckButton('📚', 'Từ Vựng', 'N-400 vocabulary flashcards', vocabStats, function () { navigate('#/vocab/quiz'); })
    ]));

    app.appendChild(el('footer', { class: 'tiny' }, ['Học Thi — học offline, không gửi dữ liệu ra ngoài.']));
  }

  function statPill(num, label, sub) {
    var kids = [
      el('div', { class: 'num' }, [String(num)]),
      el('div', { class: 'lbl' }, [label])
    ];
    if (sub) kids.push(el('div', { class: 'sub' }, [sub]));
    return el('div', { class: 'stat-pill' }, kids);
  }

  // SVG progress ring for today's goal; tapping it cycles the goal size.
  function goalRing(count, goal) {
    var pct = goal ? Math.min(1, count / goal) : 0;
    var R = 34, C = 2 * Math.PI * R;
    var done = count >= goal;
    var svg =
      '<svg viewBox="0 0 84 84" width="84" height="84" role="img" aria-label="Mục tiêu hôm nay: ' + count + ' / ' + goal + '">' +
      '<circle cx="42" cy="42" r="' + R + '" fill="none" stroke="var(--border)" stroke-width="8"/>' +
      '<circle cx="42" cy="42" r="' + R + '" fill="none" stroke="var(--' + (done ? 'good' : 'accent2') + ')" stroke-width="8" ' +
      'stroke-linecap="round" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - pct)).toFixed(1) + '" ' +
      'transform="rotate(-90 42 42)"/>' +
      '<text x="42" y="39" text-anchor="middle" class="ring-num">' + (done ? '🎉' : count) + '</text>' +
      '<text x="42" y="55" text-anchor="middle" class="ring-goal">/' + goal + '</text>' +
      '</svg>';
    return el('button', {
      class: 'goal-ring', html: svg + '<div class="ring-lbl">Hôm nay' + (done ? ' — đạt rồi!' : '') + '</div>',
      title: 'Bấm để đổi mục tiêu mỗi ngày (10/20/30/50 thẻ)',
      onclick: function () {
        var i = GOAL_STEPS.indexOf(goal);
        Progress.setDailyGoal(GOAL_STEPS[(i + 1) % GOAL_STEPS.length]);
        render();
      }
    });
  }

  var WEEKDAY_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

  function weekChart(week, goal) {
    var max = Math.max(goal, 1);
    week.forEach(function (d) { if (d.answered > max) max = d.answered; });
    var wrap = el('div', { class: 'card week-card' }, [
      el('div', { class: 'week-title' }, ['7 ngày qua'])
    ]);
    var row = el('div', { class: 'week-chart', role: 'img', 'aria-label': 'Số thẻ đã ôn trong 7 ngày qua' });
    week.forEach(function (d, i) {
      var h = Math.round(46 * d.answered / max);
      var isToday = i === week.length - 1;
      var col = el('div', { class: 'week-col' + (isToday ? ' today' : '') }, [
        el('div', { class: 'week-val' }, [d.answered ? String(d.answered) : '']),
        el('div', { class: 'week-bar-track' }, [
          el('div', {
            class: 'week-bar' + (d.answered >= goal ? ' goal-hit' : ''),
            style: 'height:' + Math.max(d.answered ? 4 : 0, h) + 'px;'
          })
        ]),
        el('div', { class: 'week-day' }, [WEEKDAY_VI[new Date(d.date + 'T12:00:00').getDay()]])
      ]);
      row.appendChild(col);
    });
    wrap.appendChild(row);
    return wrap;
  }

  function deckButton(emoji, titleVi, subtitleEn, stats, onclick) {
    return el('button', { class: 'deck-btn', onclick: onclick }, [
      el('div', { class: 'emoji' }, [emoji]),
      el('div', { style: 'flex:1;' }, [
        el('div', { class: 'title' }, [titleVi]),
        el('div', { class: 'subtitle' }, [subtitleEn + ' · ' + stats.masteredCount + '/' + stats.totalCount + ' thành thạo' +
          (stats.dueTodayCount ? ' · ' + stats.dueTodayCount + ' cần ôn' : '')]),
        boxBar(stats)
      ])
    ]);
  }

  // Stacked Leitner-box distribution: new → learning → good → mastered.
  function boxBar(stats) {
    var total = stats.totalCount || 1;
    var bar = el('div', {
      class: 'progress-bar box-bar',
      title: 'Mới: ' + stats.boxCounts[0] + ' · Đang học: ' + stats.boxCounts[1] + ' · Khá: ' + stats.boxCounts[2] + ' · Thành thạo: ' + stats.boxCounts[3]
    });
    var classes = ['seg-new', 'seg-learn', 'seg-good', 'seg-master'];
    stats.boxCounts.forEach(function (n, i) {
      if (!n) return;
      bar.appendChild(el('div', { class: 'box-seg ' + classes[i], style: 'width:' + (100 * n / total) + '%;' }));
    });
    return bar;
  }

  // -------- Civics section picker --------
  var SECTION_LABELS = {
    government: 'Chính Quyền (Government)',
    history: 'Lịch Sử (History)',
    geography: 'Địa Lý (Geography)',
    symbols: 'Biểu Tượng (Symbols)',
    holidays: 'Ngày Lễ (Holidays)'
  };

  function renderCivicsPicker() {
    app.appendChild(topbar());
    app.appendChild(backRow());
    app.appendChild(el('h2', {}, ['100 Câu Hỏi Công Dân']));
    app.appendChild(el('p', { style: 'color:var(--text-dim);margin-bottom:14px;' }, ['Chọn một phần để bắt đầu, hoặc học hết 100 câu.']));

    var sections = ['government', 'history', 'geography', 'symbols', 'holidays'];
    var grid = el('div', { class: 'deck-grid' });
    sections.forEach(function (sec) {
      var qs = state.civics.questions.filter(function (q) { return q.section === sec; });
      var ids = qs.map(civicsCardId);
      var due = Progress.getDueQueue('civics', ids, null);
      grid.appendChild(el('button', { class: 'deck-btn', onclick: function () { navigate('#/civics/quiz/' + sec); } }, [
        el('div', { class: 'emoji' }, [sectionEmoji(sec)]),
        el('div', { style: 'flex:1;' }, [
          el('div', { class: 'title' }, [SECTION_LABELS[sec]]),
          el('div', { class: 'subtitle' }, [qs.length + ' câu · ' + due.length + ' cần ôn'])
        ])
      ]));
    });
    grid.appendChild(el('button', { class: 'deck-btn', onclick: function () { navigate('#/civics/quiz/all'); } }, [
      el('div', { class: 'emoji' }, ['⭐']),
      el('div', { style: 'flex:1;' }, [
        el('div', { class: 'title' }, ['Tất Cả 100 Câu']),
        el('div', { class: 'subtitle' }, ['Học liên tục từ đầu đến cuối'])
      ])
    ]));
    app.appendChild(grid);
  }

  function sectionEmoji(sec) {
    return { government: '🏛️', history: '📜', geography: '🗺️', symbols: '🎖️', holidays: '🎉' }[sec] || '📖';
  }

  // -------- Unified quiz engine --------
  // Builds a list of normalized "cards" for the requested deck/filter, then
  // drives one flashcard at a time with self-grade + optional mic grading.

  function buildCivicsCards(filterSection) {
    var qs = state.civics.questions.filter(function (q) { return filterSection === 'all' || q.section === filterSection; });
    return qs.map(function (q) {
      var vi = civicsViById(q.id);
      var dynamicNote = null;
      if (q.dynamic) {
        dynamicNote = 'Đáp án hiện tại (cập nhật ' + (state.civics.meta.asOf || '') + ') — hãy TẬP NÓI, đúng đoạn.';
      }
      return {
        id: civicsCardId(q),
        kind: 'civics',
        topic: q.topic,
        q_en: q.q,
        q_vi: vi ? vi.q_vi : null,
        hint_vi: vi ? vi.hint_vi : null,
        accepted: q.a,
        dynamicNote: dynamicNote,
        micGradable: true
      };
    });
  }

  function buildInterviewCards() {
    return state.n400.interview.map(function (item) {
      if (item.type === 'yesno') {
        return {
          id: interviewCardId(item),
          kind: 'yesno',
          topic: 'Phong Van N-400',
          q_en: item.q,
          q_vi: item.q_vi,
          hint_vi: item.hint_vi,
          accepted: [item.a, item.a + ', officer', item.a + ' officer'],
          micGradable: true
        };
      }
      // bio
      var resolved = substituteBio(item.a);
      return {
        id: interviewCardId(item),
        kind: 'bio',
        topic: 'Hồ Sơ Cá Nhân',
        q_en: item.q,
        q_vi: item.q_vi,
        hint_vi: item.hint_vi,
        accepted: resolved ? [resolved] : null,
        bioUnfilled: !resolved,
        bioAnswer: resolved,
        // bio answers are free-form (a full address history, a legal name) so we don't
        // grade them right/wrong — the mic just lets her hear her own attempt back
        // alongside her saved answer, for pronunciation practice only.
        micGradable: !!resolved,
        micPracticeOnly: true
      };
    });
  }

  function buildVocabCards() {
    return state.n400.vocab.map(function (item) {
      return {
        id: vocabCardId(item),
        kind: 'vocab',
        topic: 'Từ Vựng',
        q_en: item.en,
        q_vi: null,
        hint_vi: item.vi,
        accepted: [item.en],
        micGradable: true,
        vocabVi: item.vi
      };
    });
  }

  function cardsForDeck(deck, param) {
    if (deck === 'civics') return buildCivicsCards(param);
    if (deck === 'interview') return buildInterviewCards();
    if (deck === 'vocab') return buildVocabCards();
    if (deck === 'review') {
      var allCards = buildCivicsCards('all').concat(buildInterviewCards(), buildVocabCards());
      var byId = {};
      allCards.forEach(function (c) { byId[c.id] = c; });
      var allIds = allCivicsIds().concat(allInterviewIds(), allVocabIds());
      var due = Progress.getDueQueue(null, allIds, 20);
      return due.map(function (id) { return byId[id]; }).filter(Boolean);
    }
    return [];
  }

  function progressDeckIdFor(cardId) {
    return cardId.split(':')[0];
  }

  function renderQuiz(deck, param) {
    var cards = cardsForDeck(deck, param);
    if (!cards.length) {
      app.appendChild(topbar());
      app.appendChild(backRow());
      app.appendChild(el('div', { class: 'deck-complete' }, [
        el('div', { class: 'big-emoji' }, ['🎉']),
        el('h2', {}, ['Không có gì để học lúc này!'])
      ]));
      return;
    }

    var idx = 0;
    var revealed = false;
    var lastFeedback = null;
    var listening = false;

    function currentCard() { return cards[idx]; }

    function advance() {
      idx++;
      revealed = false;
      lastFeedback = null;
      listening = false;
      if (idx >= cards.length) { renderDone(); return; }
      draw();
    }

    function renderDone() {
      app.innerHTML = '';
      app.appendChild(topbar());
      app.appendChild(backRow());
      app.appendChild(el('div', { class: 'deck-complete' }, [
        el('div', { class: 'big-emoji' }, ['✅']),
        el('h2', {}, ['Xong rồi! Làm tốt lắm!']),
        el('p', { style: 'color:var(--text-dim);' }, ['Bạn vừa ôn ' + cards.length + ' thẻ.']),
        el('button', { class: 'btn btn-primary', style: 'margin-top:14px;', onclick: function () { navigate('#/'); } }, ['Về Trang Chính'])
      ]));
    }

    function grade(correct) {
      var c = currentCard();
      Progress.recordAnswer(c.id, correct);
      advance();
    }

    function onMicResult(transcript) {
      var c = currentCard();
      listening = false;
      if (c.micPracticeOnly) {
        lastFeedback = { verdict: 'practice', transcript: transcript, best: (c.accepted && c.accepted[0]) || '' };
      } else {
        var result = gradeTranscript(transcript, c.accepted);
        lastFeedback = { verdict: result.verdict, transcript: transcript, best: result.best };
      }
      revealed = true;
      draw();
    }

    function draw() {
      app.innerHTML = '';
      app.appendChild(topbar());
      app.appendChild(backRow());

      var pct = Math.round(100 * idx / cards.length);
      app.appendChild(el('div', { class: 'quiz-header' }, [
        el('div', { class: 'quiz-progress-track' }, [el('div', { class: 'quiz-progress-fill', style: 'width:' + pct + '%;' })]),
        el('div', { class: 'quiz-count' }, [(idx + 1) + ' / ' + cards.length])
      ]));

      var c = currentCard();
      var showVi = state.lang === 'vi';

      var cardChildren = [
        el('div', { class: 'topic-tag' }, [c.topic || '']),
        el('div', { class: 'qtext' }, [c.q_en])
      ];
      if (showVi && c.q_vi) cardChildren.push(el('div', { class: 'qtext-vi' }, [c.q_vi]));
      if (showVi && c.hint_vi) cardChildren.push(el('div', { class: 'hint-vi' }, [c.hint_vi]));
      if (c.dynamicNote && showVi) cardChildren.push(el('div', { class: 'dynamic-note' }, [c.dynamicNote]));
      if (c.kind === 'bio' && c.bioUnfilled) {
        cardChildren.push(el('div', { class: 'dynamic-note' }, ['Bạn chưa điền thông tin này. Vào "Hồ Sơ Của Tôi" (bánh răng ở trên) để điền.']));
      }
      if (c.kind === 'vocab' && c.vocabVi && showVi) {
        cardChildren.push(el('div', { class: 'hint-vi' }, [c.vocabVi]));
      }

      var flash = el('div', { class: 'card flashcard' }, cardChildren);
      app.appendChild(flash);

      var controls = el('div', { class: 'controls-row' });
      controls.appendChild(el('button', { class: 'btn btn-outline', onclick: function () { speak(c.q_en); } }, ['🔊 Nghe (Listen)']));

      if (micAvailable() && c.micGradable) {
        var micBtn = el('button', {
          class: 'btn btn-secondary mic-btn' + (listening ? ' listening' : ''),
          onclick: function () {
            if (listening) return;
            listening = true;
            draw();
            listenOnce(onMicResult, function () {
              listening = false;
              lastFeedback = { verdict: 'wrong', transcript: '(khong nghe ro / not recognized)', best: '' };
              revealed = true;
              draw();
            }, function () { /* onend no-op, handled in onresult/onerror */ });
          }
        }, [listening ? '🎤 Đang nghe...' : '🎤 Nói câu trả lời']);
        controls.appendChild(micBtn);
      }
      app.appendChild(controls);

      if (!revealed) {
        app.appendChild(el('button', { class: 'btn btn-outline btn-block', onclick: function () { revealed = true; draw(); } }, ['Xem đáp án (Show answer)']));
      } else {
        var answerBox = el('div', { class: 'answer-box' });
        if (c.kind === 'bio') {
          answerBox.appendChild(el('div', { class: 'ans-en' }, [c.bioAnswer || '(chưa điền / not filled in)']));
        } else {
          answerBox.appendChild(el('div', { class: 'ans-en' }, [c.accepted.join('  ·  ')]));
          var vi = civicsViById ? null : null;
        }
        if (c.kind === 'civics') {
          var viEntry = civicsViById(c.id.split(':')[1]);
          if (viEntry && showVi) answerBox.appendChild(el('div', { class: 'ans-vi' }, [viEntry.a_vi]));
        }
        app.appendChild(answerBox);

        if (lastFeedback) {
          var fbClass = lastFeedback.verdict === 'practice' ? 'partial'
            : lastFeedback.verdict === 'correct' ? 'correct' : (lastFeedback.verdict === 'partial' ? 'partial' : 'wrong');
          var fbText = lastFeedback.verdict === 'practice' ? '🎧 Nghe lại xem bạn nói có giống câu trả lời không nhé.'
            : lastFeedback.verdict === 'correct' ? '✅ Chính xác! Rất tốt!'
            : lastFeedback.verdict === 'partial' ? '👍 Gần đúng rồi! Còn thiếu vài từ — cố gắng thêm chút nữa.'
            : '❌ Chưa đúng. Xem lại đáp án và thử lại nhé.';
          app.appendChild(el('div', { class: 'feedback ' + fbClass }, [
            fbText,
            el('span', { class: 'transcript' }, ['Bạn nói: "' + lastFeedback.transcript + '"'])
          ]));
        }

        var gradeRow = el('div', { class: 'grade-row' }, [
          el('button', { class: 'btn btn-outline', onclick: function () { grade(false); } }, ['❌ Chưa thuộc']),
          el('button', { class: 'btn btn-primary', onclick: function () { grade(true); } }, ['✅ Đã thuộc'])
        ]);
        app.appendChild(gradeRow);
      }
    }

    draw();
  }

  // -------- Profile --------
  function renderProfile() {
    app.appendChild(topbar(false));
    app.appendChild(backRow());
    app.appendChild(el('h2', {}, ['Hồ Sơ Của Tôi']));
    app.appendChild(el('p', { style: 'color:var(--text-dim);margin-bottom:14px;' }, [
      'Thông tin này chỉ lưu trên máy của bạn (localStorage), không bao giờ được gửi đi đâu cả.'
    ]));

    var form = el('form', { class: 'card' });
    var values = Object.assign({}, state.profile);

    PROFILE_FIELDS.forEach(function (f) {
      var input = f.textarea
        ? el('textarea', { id: 'field-' + f.key }, [])
        : el('input', { type: 'text', id: 'field-' + f.key });
      input.value = values[f.key] || '';
      form.appendChild(el('div', { class: 'field' }, [
        el('label', { for: 'field-' + f.key }, [f.label_vi]),
        input
      ]));
    });

    var saveBtn = el('button', { type: 'button', class: 'btn btn-primary btn-block' }, ['Lưu (Save)']);
    saveBtn.addEventListener('click', function () {
      var next = {};
      PROFILE_FIELDS.forEach(function (f) {
        var input = document.getElementById('field-' + f.key);
        next[f.key] = input.value;
      });
      saveProfile(next);
      navigate('#/');
    });
    form.appendChild(saveBtn);
    app.appendChild(form);
  }

  boot();
})();
