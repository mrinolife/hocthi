// progress.js — spaced-repetition + gamification engine for the flashcard PWA.
// Pure vanilla JS, no dependencies. Everything lives under one localStorage key.
(function (global) {
  'use strict';

  var STORAGE_KEY = 'flashPWA.progress.v1';
  var BOX_INTERVAL_DAYS = [0, 1, 3, 7]; // leitner box -> days until next due (box 0 = due immediately)
  var XP_CORRECT = 10;
  var XP_WRONG = 2; // participation XP so wrong answers still feel productive
  var DAY_MS = 24 * 60 * 60 * 1000;
  var DEFAULT_DAILY_GOAL = 20;

  function today() {
    return new Date().toISOString().slice(0, 10); // 'YYYY-MM-DD'
  }

  function daysBetween(a, b) {
    return Math.round((new Date(b) - new Date(a)) / DAY_MS);
  }

  function defaultState() {
    return {
      xp: 0,
      streakDays: 0,
      lastActiveDate: null,
      dailyGoal: { date: today(), count: 0, goal: DEFAULT_DAILY_GOAL },
      decks: {}, // deckId -> { cardIds: [] }
      cards: {}  // cardId -> { box, dueAt, reps, lapses }
    };
  }

  function load() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      var parsed = JSON.parse(raw);
      // shallow-merge to survive schema additions across versions
      var base = defaultState();
      return Object.assign(base, parsed, {
        dailyGoal: Object.assign(base.dailyGoal, parsed.dailyGoal),
        decks: parsed.decks || {},
        cards: parsed.cards || {}
      });
    } catch (e) {
      return defaultState();
    }
  }

  function save(state) {
    global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function ensureDailyGoalFresh(state) {
    if (state.dailyGoal.date !== today()) {
      state.dailyGoal = { date: today(), count: 0, goal: state.dailyGoal.goal || DEFAULT_DAILY_GOAL };
    }
  }

  function isDue(cardProg, now) {
    return !cardProg || cardProg.dueAt <= now;
  }

  var Progress = {
    // Register a deck and any new cards it introduces. Safe to call every load.
    init: function (deckId, cardIds) {
      var state = load();
      if (!state.decks[deckId]) state.decks[deckId] = { cardIds: [] };
      var deck = state.decks[deckId];
      var known = {};
      deck.cardIds.forEach(function (id) { known[id] = true; });
      cardIds.forEach(function (id) {
        if (!known[id]) deck.cardIds.push(id);
        if (!state.cards[id]) {
          state.cards[id] = { box: 0, dueAt: Date.now(), reps: 0, lapses: 0 };
        }
      });
      ensureDailyGoalFresh(state);
      save(state);
      return true;
    },

    // Update a card's leitner box + due date, award XP, bump today's goal counter.
    recordAnswer: function (cardId, correct) {
      var state = load();
      ensureDailyGoalFresh(state);
      var prog = state.cards[cardId] || { box: 0, dueAt: Date.now(), reps: 0, lapses: 0 };

      if (correct) {
        prog.box = Math.min(3, prog.box + 1);
        state.xp += XP_CORRECT;
      } else {
        prog.box = 0; // any miss drops the card back to the shortest interval
        prog.lapses++;
        state.xp += XP_WRONG;
      }
      prog.reps++;
      prog.dueAt = Date.now() + BOX_INTERVAL_DAYS[prog.box] * DAY_MS;
      state.cards[cardId] = prog;
      state.dailyGoal.count++;

      save(state);
      return { box: prog.box, xp: state.xp, dailyGoalCount: state.dailyGoal.count };
    },

    // Cards due now, weakest mastery first, then soonest-due first, capped at `limit`.
    getDueQueue: function (deckId, allCardIds, limit) {
      var state = load();
      var now = Date.now();
      var ids = allCardIds || (state.decks[deckId] ? state.decks[deckId].cardIds : []);
      var due = ids.filter(function (id) { return isDue(state.cards[id], now); });
      due.sort(function (a, b) {
        var pa = state.cards[a] || { box: -1, dueAt: 0 };
        var pb = state.cards[b] || { box: -1, dueAt: 0 };
        if (pa.box !== pb.box) return pa.box - pb.box; // lowest mastery resurfaces first
        return pa.dueAt - pb.dueAt;
      });
      return typeof limit === 'number' ? due.slice(0, limit) : due;
    },

    getStats: function (deckId) {
      var state = load();
      ensureDailyGoalFresh(state);
      var ids = state.decks[deckId] ? state.decks[deckId].cardIds : [];
      var now = Date.now();
      var mastered = 0, dueToday = 0;
      ids.forEach(function (id) {
        var prog = state.cards[id];
        if (prog && prog.box === 3) mastered++;
        if (isDue(prog, now)) dueToday++;
      });
      return {
        streakDays: state.streakDays,
        xp: state.xp,
        masteredCount: mastered,
        totalCount: ids.length,
        dueTodayCount: dueToday
      };
    },

    // Call once per session/day. Increments streak on consecutive-day activity,
    // resets it after a missed day, and rolls the daily-goal counter over.
    bumpStreakIfNewDay: function () {
      var state = load();
      var t = today();
      if (state.lastActiveDate === t) {
        // already counted today, nothing to do
      } else if (state.lastActiveDate && daysBetween(state.lastActiveDate, t) === 1) {
        state.streakDays += 1;
      } else {
        state.streakDays = 1;
      }
      state.lastActiveDate = t;
      ensureDailyGoalFresh(state);
      save(state);
      return state.streakDays;
    }
  };

  global.Progress = Progress;
})(typeof window !== 'undefined' ? window : this);
