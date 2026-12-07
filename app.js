(() => {
  'use strict';

  const DATA = window.VOCAB_DATA || { low: [], mid: [], high: [] };
  const GRADE_LABELS = { low: '低年級', mid: '中年級', high: '高年級' };
  const LEADERBOARD_KEY = 'eng_quiz_leaderboard_v1';

  // App State
  const state = {
    soundEnabled: true,
    autoSpeak: true,
    config: {
      grades: ['high'],
      rangeStart: 0,
      rangeEnd: 10,
      contentType: 'both', // 'word' | 'sentence' | 'both'
      questionCount: 10,
      order: 'random', // 'random' | 'sequential'
      gameMode: 'solo', // 'solo' | 'versus' | 'stage'
      quizFormat: 'choice_en2zh', // 'choice_en2zh' | 'choice_zh2en' | 'choice_mix' | 'spelling'
      timeLimit: 15,
      teamAName: '藍隊',
      teamBName: '紅隊'
    },
    game: null,
    explorer: {
      grade: 'high',
      start: 0,
      end: 10,
      search: ''
    }
  };

  // Audio Context for synthesized SFX & Mobile Unlock
  let audioCtx = null;
  let audioUnlocked = false;
  let speechUnlocked = false;
  let ttsAudioUnlocked = false;
  let cachedVoices = [];

  const isIOSThirdParty = /CriOS|FxiOS|EdgiOS|OPiOS|Line\/|FBAN|FBAV|Instagram/i.test(navigator.userAgent);

  // Persistent HTML5 Audio element for reliable mobile/iOS Chrome TTS
  const ttsAudio = document.createElement('audio');
  ttsAudio.setAttribute('playsinline', '');
  ttsAudio.preload = 'auto';
  const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    const v = window.speechSynthesis.getVoices();
    if (v && v.length > 0) cachedVoices = v;
  }
  if ('speechSynthesis' in window) {
    loadVoices();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    } else {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }

  function unlockAudioAndSpeech(e) {
    // 1. iOS 17+ AudioSession playback hint
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch {}

    // 2. Unlock Web Audio API
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        if (!audioCtx) audioCtx = new Ctx();
        if (audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        if (!audioUnlocked) {
          const buf = audioCtx.createBuffer(1, 1, 22050);
          const src = audioCtx.createBufferSource();
          src.buffer = buf;
          src.connect(audioCtx.destination);
          src.start(0);
          if (audioCtx.state === 'running') audioUnlocked = true;
        }
      }
    } catch {}

    const target = e && e.target && e.target.closest ? e.target.closest('#startGameBtn, #speakNormalBtn, #speakSlowBtn, #nextQuestionBtn, .exp-speak, .review-speak-btn') : null;

    // 3. Unlock persistent HTML5 <audio> element for iOS Chrome/Safari
    if (!ttsAudioUnlocked && !target) {
      try {
        ttsAudio.src = SILENT_WAV;
        ttsAudio.volume = 0;
        const p = ttsAudio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            ttsAudioUnlocked = true;
            ttsAudio.pause();
            ttsAudio.volume = 1;
          }).catch(() => {});
        } else {
          ttsAudioUnlocked = true;
          ttsAudio.volume = 1;
        }
      } catch {}
    }

    // 4. Unlock Web Speech API on first user gesture (skip if tapping a button that speaks immediately)
    if (!isIOSThirdParty && !speechUnlocked && !target && 'speechSynthesis' in window) {
      try {
        const primer = new SpeechSynthesisUtterance(' ');
        primer.lang = 'en-US';
        primer.volume = 0;
        primer.rate = 10;
        window.speechSynthesis.speak(primer);
        speechUnlocked = true;
      } catch {}
    }
  }

  // Bind global first-gesture unlockers for mobile browsers
  ['touchstart', 'pointerdown', 'click'].forEach(evt => {
    document.addEventListener(evt, unlockAudioAndSpeech, { passive: true });
  });

  function playTone(type) {
    if (!state.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      const playNote = (freq, startOffset, duration, wave = 'sine', gainVal = 0.14) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(gainVal, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration);
      };

      if (type === 'correct') {
        playNote(523.25, 0, 0.12, 'triangle', 0.16);
        playNote(659.25, 0.08, 0.14, 'triangle', 0.16);
        playNote(783.99, 0.16, 0.22, 'triangle', 0.18);
      } else if (type === 'wrong') {
        playNote(240, 0, 0.18, 'sawtooth', 0.1);
        playNote(180, 0.14, 0.24, 'sawtooth', 0.1);
      } else if (type === 'tick') {
        playNote(880, 0, 0.05, 'sine', 0.06);
      } else if (type === 'finish') {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          playNote(f, i * 0.1, 0.28, 'triangle', 0.16);
        });
      }
    } catch {
      // Ignore audio errors
    }
  }

  // Online Audio TTS Player (works on iPhone Chrome / WKWebView & all mobile browsers)
  function playAudioTTS(text, rate = 1.0) {
    if (!text) return;
    const encoded = encodeURIComponent(text.trim());
    const primaryUrl = `https://dict.youdao.com/dictvoice?audio=${encoded}&type=2`;
    const fallbackUrl = `https://translate.googleapis.com/translate_tts?client=gtx&ie=UTF-8&tl=en&q=${encoded}`;

    ttsAudio.pause();
    ttsAudio.volume = 1;
    ttsAudio.defaultPlaybackRate = rate;
    ttsAudio.playbackRate = rate;

    let triedFallback = false;
    ttsAudio.onerror = () => {
      if (!triedFallback) {
        triedFallback = true;
        ttsAudio.src = fallbackUrl;
        ttsAudio.playbackRate = rate;
        ttsAudio.play().catch(() => {});
      }
    };

    ttsAudio.src = primaryUrl;
    ttsAudioUnlocked = true;
    const p = ttsAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (!triedFallback) {
          triedFallback = true;
          ttsAudio.src = fallbackUrl;
          ttsAudio.playbackRate = rate;
          ttsAudio.play().catch(() => {});
        }
      });
    }
  }

  // Hybrid Speech Synthesis (Audio TTS for iOS Chrome, Web Speech + Audio fallback elsewhere)
  let speakTimer = null;
  let fallbackTimer = null;
  function speakText(text, rate = 1.0) {
    if (!text) return;
    if (speakTimer) {
      clearTimeout(speakTimer);
      speakTimer = null;
    }
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }

    // iOS Chrome / third-party iOS browsers have broken Web Speech API; use <audio> TTS directly
    if (isIOSThirdParty || !('speechSynthesis' in window)) {
      playAudioTTS(text, rate);
      return;
    }

    const synth = window.speechSynthesis;
    const doSpeak = () => {
      if (synth.paused) synth.resume();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = rate;
      utter.volume = 1;
      loadVoices();
      const enVoice =
        cachedVoices.find(v => v.lang.replace('_', '-').toLowerCase() === 'en-us') ||
        cachedVoices.find(v => v.lang.replace('_', '-').toLowerCase().startsWith('en'));
      if (enVoice) utter.voice = enVoice;

      let started = false;
      window._activeUtterance = utter;

      utter.onstart = () => {
        started = true;
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
      };
      utter.onerror = () => {
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (!started) playAudioTTS(text, rate);
      };
      utter.onend = () => {
        if (window._activeUtterance === utter) window._activeUtterance = null;
      };

      speechUnlocked = true;
      fallbackTimer = setTimeout(() => {
        if (!started) {
          try { synth.cancel(); } catch {}
          playAudioTTS(text, rate);
        }
      }, 450);

      synth.speak(utter);
    };

    if (synth.speaking || synth.pending) {
      synth.cancel();
      speakTimer = setTimeout(doSpeak, 60);
    } else {
      doSpeak();
    }
  }

  // Helpers
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function clamp(num, min, max) {
    return Math.max(min, Math.min(max, num));
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // View Switching
  function switchView(viewName) {
    $$('.view').forEach(v => v.classList.remove('active'));
    const target = $(`#view-${viewName}`);
    if (target) target.classList.add('active');

    $$('.nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    if (viewName === 'explorer') renderExplorer();
    if (viewName === 'leaderboard') renderLeaderboard();
  }

  // Pool Calculation
  function getNormalizedRange() {
    const rawS = parseInt($('#rangeStart').value, 10);
    const rawE = parseInt($('#rangeEnd').value, 10);
    const s = Number.isNaN(rawS) ? 0 : clamp(rawS, 0, 200);
    const e = Number.isNaN(rawE) ? 200 : clamp(rawE, 0, 200);
    return s <= e ? [s, e] : [e, s];
  }

  function buildCandidatePool() {
    const [s, e] = getNormalizedRange();
    const pool = [];
    for (const g of state.config.grades) {
      const list = DATA[g] || [];
      for (const item of list) {
        if (item.id >= s && item.id <= e) {
          if (state.config.contentType === 'word' || state.config.contentType === 'both') {
            pool.push({ grade: g, item, kind: 'word' });
          }
          if (state.config.contentType === 'sentence' || state.config.contentType === 'both') {
            pool.push({ grade: g, item, kind: 'sentence' });
          }
        }
      }
    }
    return pool;
  }

  function updateSetupUI() {
    const [s, e] = getNormalizedRange();
    state.config.rangeStart = s;
    state.config.rangeEnd = e;

    const pool = buildCandidatePool();
    const maxQ = Math.max(1, pool.length);

    $('#rangePoolInfo').textContent = `可用題目：${pool.length} 題`;
    $('#maxCountHint').textContent = `上限 ${pool.length} 題`;

    const rangeSlider = $('#questionCountRange');
    const countInput = $('#questionCountInput');
    rangeSlider.max = maxQ;
    countInput.max = maxQ;

    let currentCount = parseInt(countInput.value, 10) || 10;
    if (currentCount > maxQ) currentCount = maxQ;
    if (currentCount < 1) currentCount = 1;
    state.config.questionCount = currentCount;
    rangeSlider.value = currentCount;
    countInput.value = currentCount;

    // Show/hide mode-specific settings
    const mode = state.config.gameMode;
    $('#versusNamesGroup').style.display = mode === 'versus' ? 'block' : 'none';
    $('#quizFormatGroup').style.display = mode === 'stage' ? 'none' : 'block';
    $('#timerGroup').style.display = mode === 'stage' ? 'none' : 'block';

    // Update quick range chips active state
    $$('#quickRangeChips .chip').forEach(ch => {
      const cs = parseInt(ch.dataset.start, 10);
      const ce = parseInt(ch.dataset.end, 10);
      ch.classList.toggle('active', cs === s && ce === e);
    });

    // Update selection preview text
    const gradeText = state.config.grades.map(g => GRADE_LABELS[g]).join('＋');
    const typeMap = { word: '只考單字', sentence: '只考句子', both: '單字＋句子' };
    const modeMap = { solo: '單人極速挑戰', versus: '雙人／分組 PK 賽', stage: '課堂大螢幕搶答' };
    $('#selectionPreview').textContent =
      `已選：${gradeText}｜範圍 ${s}–${e}｜${typeMap[state.config.contentType]}｜${currentCount} 題｜${modeMap[mode]}`;
  }

  // Acceptable spelling answers helper (handles "grandfather/grandpa", "doctor(Dr.)")
  function getAcceptableWords(rawWord) {
    const cleaned = rawWord.trim().toLowerCase();
    const variants = new Set([cleaned]);
    // Remove parenthetical notes like doctor(Dr.) -> doctor
    const noParens = cleaned.replace(/\([^)]*\)/g, '').trim();
    if (noParens) variants.add(noParens);
    // Split by slash
    noParens.split('/').forEach(part => {
      const p = part.trim();
      if (p) variants.add(p);
    });
    return Array.from(variants);
  }

  // Build Question Object
  function createQuestionObj(entry) {
    const { grade, item, kind } = entry;
    const format = state.config.gameMode === 'stage' ? 'stage' : state.config.quizFormat;
    let direction = 'en2zh';
    if (format === 'choice_zh2en') direction = 'zh2en';
    else if (format === 'choice_mix') direction = Math.random() < 0.5 ? 'en2zh' : 'zh2en';
    else if (format === 'spelling') direction = 'spelling';
    else if (format === 'stage') direction = 'stage';

    const gradeBank = DATA[grade] || [];
    const pickDistractors = (correctVal, extractor) => {
      const candidates = shuffle(gradeBank).filter(x => x.id !== item.id);
      const chosen = [];
      const seen = new Set([correctVal]);
      for (const c of candidates) {
        const val = extractor(c);
        if (val && !seen.has(val)) {
          seen.add(val);
          chosen.push(val);
          if (chosen.length === 3) break;
        }
      }
      return shuffle([correctVal, ...chosen]);
    };

    if (direction === 'stage') {
      return {
        grade,
        gradeLabel: GRADE_LABELS[grade],
        id: item.id,
        kind,
        item,
        direction,
        tagText: kind === 'word' ? '單字口說／認證' : '句子口說／認證',
        prompt: kind === 'word' ? item.word : item.sentence,
        subHint: kind === 'word' ? '請唸出單字並說出中文意思' : '請朗讀句子並翻譯成中文',
        speakText: kind === 'word' ? item.word : item.sentence,
        answerZh: kind === 'word' ? item.wordZh : item.sentenceZh,
        extraInfo: kind === 'word' ? `例句：${item.sentence}（${item.sentenceZh}）` : `重點單字：${item.word}（${item.wordZh}）`
      };
    }

    if (direction === 'spelling') {
      const primaryWord = getAcceptableWords(item.word)[0];
      if (kind === 'word') {
        return {
          grade,
          gradeLabel: GRADE_LABELS[grade],
          id: item.id,
          kind,
          item,
          direction,
          tagText: '單字拼寫挑戰',
          prompt: item.wordZh,
          subHint: `請拼出英文單字（共 ${primaryWord.length} 個字元）`,
          targetWord: primaryWord,
          acceptable: getAcceptableWords(item.word),
          speakText: item.word,
          answerDisplay: item.word
        };
      } else {
        // Sentence cloze: replace target word in sentence if possible
        const baseWord = primaryWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\b${baseWord}\\w*\\b`, 'i');
        const match = item.sentence.match(regex);
        const target = match ? match[0] : primaryWord;
        const blanked = match ? item.sentence.replace(regex, '______') : `${item.sentence} (提示單字：______)`;
        return {
          grade,
          gradeLabel: GRADE_LABELS[grade],
          id: item.id,
          kind,
          item,
          direction,
          tagText: '句子填空挑戰',
          prompt: blanked,
          subHint: item.sentenceZh,
          targetWord: target,
          acceptable: [target.toLowerCase(), ...getAcceptableWords(item.word)],
          speakText: item.sentence,
          answerDisplay: `${target}（完整句：${item.sentence}）`
        };
      }
    }

    // Multiple Choice
    if (kind === 'word') {
      if (direction === 'en2zh') {
        return {
          grade,
          gradeLabel: GRADE_LABELS[grade],
          id: item.id,
          kind,
          item,
          direction,
          tagText: '單字｜看英選中',
          prompt: item.word,
          subHint: '請選出正確的中文意思',
          answer: item.wordZh,
          options: pickDistractors(item.wordZh, x => x.wordZh),
          speakText: item.word
        };
      } else {
        return {
          grade,
          gradeLabel: GRADE_LABELS[grade],
          id: item.id,
          kind,
          item,
          direction,
          tagText: '單字｜看中選英',
          prompt: item.wordZh,
          subHint: '請選出正確的英文單字',
          answer: item.word,
          options: pickDistractors(item.word, x => x.word),
          speakText: item.word
        };
      }
    } else {
      if (direction === 'en2zh') {
        return {
          grade,
          gradeLabel: GRADE_LABELS[grade],
          id: item.id,
          kind,
          item,
          direction,
          tagText: '句子｜看英選中',
          prompt: item.sentence,
          subHint: '請選出正確的中文翻譯',
          answer: item.sentenceZh,
          options: pickDistractors(item.sentenceZh, x => x.sentenceZh),
          speakText: item.sentence
        };
      } else {
        return {
          grade,
          gradeLabel: GRADE_LABELS[grade],
          id: item.id,
          kind,
          item,
          direction,
          tagText: '句子｜看中選英',
          prompt: item.sentenceZh,
          subHint: '請選出正確的英文句子',
          answer: item.sentence,
          options: pickDistractors(item.sentence, x => x.sentence),
          speakText: item.sentence
        };
      }
    }
  }

  // Start Game
  function startGame(customEntries = null) {
    let entries = customEntries;
    if (!entries) {
      let pool = buildCandidatePool();
      if (pool.length === 0) {
        alert('目前範圍內沒有題目，請調整年級或編號範圍！');
        return;
      }
      if (state.config.order === 'random') {
        pool = shuffle(pool);
      }
      entries = pool.slice(0, state.config.questionCount);
    }

    const questions = entries.map(createQuestionObj);
    state.config.teamAName = ($('#teamAName').value || '藍隊').trim();
    state.config.teamBName = ($('#teamBName').value || '紅隊').trim();

    state.game = {
      questions,
      index: 0,
      score: 0,
      combo: 0,
      maxCombo: 0,
      correctCount: 0,
      teamAScore: 0,
      teamBScore: 0,
      records: [],
      timerId: null,
      timeLeft: state.config.timeLimit,
      questionStartTime: Date.now(),
      totalResponseMs: 0,
      answered: false,
      hintLevel: 0
    };

    switchView('game');
    setupScoreboardVisibility();
    renderQuestion();
  }

  function setupScoreboardVisibility() {
    const mode = state.config.gameMode;
    $('#soloScoreboard').style.display = mode === 'versus' ? 'none' : 'grid';
    $('#versusScoreboard').style.display = mode === 'versus' ? 'grid' : 'none';
    $('#arenaTimerPill').style.display = (mode === 'stage' || state.config.timeLimit === 0) ? 'none' : 'block';

    $('#teamADisplayName').textContent = state.config.teamAName;
    $('#teamBDisplayName').textContent = state.config.teamBName;
    updateScoreboardUI();
  }

  function updateScoreboardUI() {
    const g = state.game;
    if (!g) return;
    $('#soloScore').textContent = g.score;
    $('#soloCombo').textContent = `🔥 ${g.combo}`;
    const answeredCount = g.records.length;
    const acc = answeredCount === 0 ? 100 : Math.round((g.correctCount / answeredCount) * 100);
    $('#soloAccuracy').textContent = `${acc}%`;

    $('#teamAScore').textContent = g.teamAScore;
    $('#teamBScore').textContent = g.teamBScore;
    const isTeamA = g.index % 2 === 0;
    $('#teamABox').classList.toggle('active', isTeamA);
    $('#teamBBox').classList.toggle('active', !isTeamA);
  }

  function clearGameTimer() {
    if (state.game && state.game.timerId) {
      clearInterval(state.game.timerId);
      state.game.timerId = null;
    }
  }

  function startQuestionTimer() {
    clearGameTimer();
    const g = state.game;
    const limit = state.config.timeLimit;
    const pill = $('#arenaTimerPill');
    if (state.config.gameMode === 'stage' || limit === 0) {
      pill.style.display = 'none';
      return;
    }
    pill.style.display = 'block';
    g.timeLeft = limit;
    pill.textContent = `⏱️ ${g.timeLeft}s`;
    pill.classList.remove('urgent');

    g.timerId = setInterval(() => {
      g.timeLeft--;
      pill.textContent = `⏱️ ${g.timeLeft}s`;
      if (g.timeLeft <= 5 && g.timeLeft > 0) {
        pill.classList.add('urgent');
        playTone('tick');
      }
      if (g.timeLeft <= 0) {
        clearGameTimer();
        handleTimeout();
      }
    }, 1000);
  }

  function renderQuestion() {
    const g = state.game;
    const q = g.questions[g.index];
    g.answered = false;
    g.hintLevel = 0;
    g.questionStartTime = Date.now();

    // Header & Progress
    const total = g.questions.length;
    $('#arenaProgressLabel').textContent = `第 ${g.index + 1} / ${total} 題`;
    $('#arenaMetaBadge').textContent = `${q.gradeLabel} #${q.id}・${q.kind === 'word' ? '單字' : '句子'}`;
    $('#arenaProgressBar').style.width = `${((g.index + 1) / total) * 100}%`;

    updateScoreboardUI();

    // Prompt
    $('#qDirectionTag').textContent = q.tagText;
    $('#qPrompt').textContent = q.prompt;
    $('#qSubHint').textContent = q.subHint;
    $('#feedbackBanner').style.display = 'none';

    // Reset areas
    $('#optionsGrid').style.display = 'none';
    $('#spellingArea').style.display = 'none';
    $('#stageArea').style.display = 'none';

    if (q.direction === 'stage') {
      $('#stageArea').style.display = 'block';
      $('#stageRevealBtn').style.display = 'inline-block';
      $('#stageAnswerBox').style.display = 'none';
    } else if (q.direction === 'spelling') {
      $('#spellingArea').style.display = 'block';
      const input = $('#spellingInput');
      input.value = '';
      input.disabled = false;
      $('#spellingSubmitBtn').disabled = false;
      $('#spellingHintBtn').disabled = false;
      renderSpellingMask();
      setTimeout(() => input.focus(), 50);
    } else {
      const grid = $('#optionsGrid');
      grid.style.display = 'grid';
      grid.innerHTML = '';
      q.options.forEach((opt, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'option-btn';
        btn.innerHTML = `<span class="option-key">${idx + 1}</span><span>${escapeHtml(opt)}</span>`;
        btn.addEventListener('click', () => handleChoiceAnswer(opt, btn));
        grid.appendChild(btn);
      });
    }

    if (state.autoSpeak && q.direction !== 'zh2en' && !(q.direction === 'spelling' && q.kind === 'word')) {
      speakText(q.speakText, 1.0);
    }

    startQuestionTimer();
  }

  function renderSpellingMask() {
    const g = state.game;
    const q = g.questions[g.index];
    const target = q.targetWord;
    let masked = '';
    for (let i = 0; i < target.length; i++) {
      const ch = target[i];
      if (!/[a-zA-Z]/.test(ch) || i < g.hintLevel) {
        masked += ch;
      } else {
        masked += '_';
      }
    }
    $('#spellingHintBox').textContent = masked;
  }

  function handleChoiceAnswer(selectedOpt, clickedBtn) {
    const g = state.game;
    if (g.answered) return;
    g.answered = true;
    clearGameTimer();

    const q = g.questions[g.index];
    const isCorrect = selectedOpt === q.answer;
    const buttons = $$('#optionsGrid .option-btn');
    buttons.forEach(btn => {
      btn.disabled = true;
      const text = btn.querySelector('span:last-child').textContent;
      if (text === q.answer) btn.classList.add('correct');
    });
    if (!isCorrect && clickedBtn) clickedBtn.classList.add('wrong');

    finalizeAnswer(isCorrect, selectedOpt, q.answer);
  }

  function handleSpellingSubmit() {
    const g = state.game;
    if (g.answered) return;
    const q = g.questions[g.index];
    const raw = $('#spellingInput').value.trim();
    if (!raw) return;

    g.answered = true;
    clearGameTimer();
    $('#spellingInput').disabled = true;
    $('#spellingSubmitBtn').disabled = true;
    $('#spellingHintBtn').disabled = true;

    const normalized = raw.toLowerCase();
    const isCorrect = q.acceptable.includes(normalized);
    finalizeAnswer(isCorrect, raw, q.answerDisplay);
  }

  function handleTimeout() {
    const g = state.game;
    if (g.answered) return;
    g.answered = true;
    const q = g.questions[g.index];

    if (q.direction === 'spelling') {
      $('#spellingInput').disabled = true;
      $('#spellingSubmitBtn').disabled = true;
      $('#spellingHintBtn').disabled = true;
      finalizeAnswer(false, '（逾時未作答）', q.answerDisplay);
    } else {
      $$('#optionsGrid .option-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.querySelector('span:last-child').textContent === q.answer) {
          btn.classList.add('correct');
        }
      });
      finalizeAnswer(false, '（逾時未作答）', q.answer);
    }
  }

  function finalizeAnswer(isCorrect, userAnswer, correctAnswer) {
    const g = state.game;
    const q = g.questions[g.index];
    const elapsedMs = Date.now() - g.questionStartTime;
    g.totalResponseMs += elapsedMs;

    let earned = 0;
    if (isCorrect) {
      g.correctCount++;
      g.combo++;
      if (g.combo > g.maxCombo) g.maxCombo = g.combo;
      const comboBonus = Math.min(100, (g.combo - 1) * 20);
      const timeBonus = state.config.timeLimit > 0 ? Math.max(0, g.timeLeft * 3) : 0;
      earned = 100 + comboBonus + timeBonus;

      if (state.config.gameMode === 'versus') {
        if (g.index % 2 === 0) g.teamAScore += earned;
        else g.teamBScore += earned;
      } else {
        g.score += earned;
      }
      playTone('correct');
    } else {
      g.combo = 0;
      playTone('wrong');
    }

    g.records.push({
      q,
      isCorrect,
      userAnswer,
      correctAnswer,
      earned
    });

    updateScoreboardUI();

    // Show Feedback Banner
    const banner = $('#feedbackBanner');
    banner.style.display = 'flex';
    banner.className = `feedback-banner ${isCorrect ? 'correct' : 'wrong'}`;
    $('#feedbackIcon').textContent = isCorrect ? '✅' : '❌';
    $('#feedbackTitle').textContent = isCorrect
      ? `答對了！+${earned} 分${g.combo >= 2 ? `（🔥 ${g.combo} 連擊！）` : ''}`
      : `答錯了！正確答案：${correctAnswer}`;
    $('#feedbackDetail').textContent =
      `#${q.id} ${q.item.word}（${q.item.wordZh}）｜例句：${q.item.sentence}（${q.item.sentenceZh}）`;

    const isLast = g.index >= g.questions.length - 1;
    $('#nextQuestionBtn').textContent = isLast ? '查看結算成績 🏆' : '下一題 ➜';
  }

  function nextQuestion() {
    const g = state.game;
    if (!g) return;
    if (g.index >= g.questions.length - 1) {
      finishGame();
    } else {
      g.index++;
      renderQuestion();
    }
  }

  function finishGame() {
    clearGameTimer();
    playTone('finish');
    const g = state.game;
    const total = g.questions.length;
    const acc = Math.round((g.correctCount / total) * 100);
    const avgSec = (g.totalResponseMs / total / 1000).toFixed(1);

    // Headline & Trophy
    if (state.config.gameMode === 'versus') {
      if (g.teamAScore > g.teamBScore) {
        $('#resultTrophy').textContent = '🏆';
        $('#resultHeadline').textContent = `恭喜「${state.config.teamAName}」獲得冠軍！`;
      } else if (g.teamBScore > g.teamAScore) {
        $('#resultTrophy').textContent = '🏆';
        $('#resultHeadline').textContent = `恭喜「${state.config.teamBName}」獲得冠軍！`;
      } else {
        $('#resultTrophy').textContent = '🤝';
        $('#resultHeadline').textContent = '勢均力敵！雙方平手！';
      }
      $('#resultStats').innerHTML = `
        <div class="result-stat-box"><div class="result-stat-val" style="color:var(--team-a)">${g.teamAScore}</div><div class="result-stat-lbl">${escapeHtml(state.config.teamAName)} 總分</div></div>
        <div class="result-stat-box"><div class="result-stat-val" style="color:var(--team-b)">${g.teamBScore}</div><div class="result-stat-lbl">${escapeHtml(state.config.teamBName)} 總分</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${acc}%</div><div class="result-stat-lbl">全場正確率</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${avgSec}s</div><div class="result-stat-lbl">平均反應</div></div>
      `;
    } else {
      let rank = 'C';
      let trophy = '👏';
      if (acc >= 90) { rank = 'S'; trophy = '👑'; }
      else if (acc >= 75) { rank = 'A'; trophy = '🏆'; }
      else if (acc >= 60) { rank = 'B'; trophy = '🥈'; }

      $('#resultTrophy').textContent = trophy;
      $('#resultHeadline').textContent = `競賽完成！評級 ${rank} 級`;
      $('#resultStats').innerHTML = `
        <div class="result-stat-box"><div class="result-stat-val">${g.score}</div><div class="result-stat-lbl">總得分</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${acc}%</div><div class="result-stat-lbl">正確率 (${g.correctCount}/${total})</div></div>
        <div class="result-stat-box"><div class="result-stat-val">🔥 ${g.maxCombo}</div><div class="result-stat-lbl">最高連擊</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${avgSec}s</div><div class="result-stat-lbl">平均作答</div></div>
      `;

      saveToLeaderboard({
        date: new Date().toLocaleString('zh-TW', { hour12: false }),
        grades: state.config.grades.map(gr => GRADE_LABELS[gr]).join('+'),
        range: `${state.config.rangeStart}–${state.config.rangeEnd}`,
        total,
        score: g.score,
        accuracy: acc
      });
    }

    const gradeText = state.config.grades.map(gr => GRADE_LABELS[gr]).join('＋');
    $('#resultSubline').textContent = `${gradeText}｜範圍 ${state.config.rangeStart}–${state.config.rangeEnd}｜共 ${total} 題`;

    const wrongRecords = g.records.filter(r => !r.isCorrect);
    $('#retryWrongBtn').style.display = wrongRecords.length > 0 ? 'inline-block' : 'none';

    renderReviewList('all');
    switchView('result');
  }

  function renderReviewList(filter) {
    const g = state.game;
    if (!g) return;
    const listEl = $('#reviewList');
    const items = filter === 'wrong' ? g.records.filter(r => !r.isCorrect) : g.records;

    if (items.length === 0) {
      listEl.innerHTML = `<p class="muted-text" style="padding:12px 0;">太棒了！沒有答錯的題目 🎉</p>`;
      return;
    }

    listEl.innerHTML = items.map(rec => {
      const q = rec.q;
      return `
        <div class="review-item ${rec.isCorrect ? '' : 'wrong'}">
          <div>
            <div class="review-item-title">
              ${rec.isCorrect ? '✅' : '❌'} [${q.gradeLabel} #${q.id}] ${escapeHtml(q.item.word)} — ${escapeHtml(q.item.wordZh)}
            </div>
            <div class="review-item-sub">
              例句：${escapeHtml(q.item.sentence)}（${escapeHtml(q.item.sentenceZh)}）
              ${!rec.isCorrect ? `<br>你的作答：<strong>${escapeHtml(rec.userAnswer)}</strong>` : ''}
            </div>
          </div>
          <button type="button" class="btn-speak review-speak-btn" data-text="${escapeHtml(q.speakText)}">🔊</button>
        </div>
      `;
    }).join('');

    $$('.review-speak-btn').forEach(btn => {
      btn.addEventListener('click', () => speakText(btn.dataset.text, 1.0));
    });
  }

  // Leaderboard
  function getLeaderboard() {
    try {
      return JSON.parse(localStorage.getItem(LEADERBOARD_KEY) || '[]');
    } catch {
      return [];
    }
  }

  function saveToLeaderboard(entry) {
    const list = getLeaderboard();
    list.push(entry);
    list.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
    localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(list.slice(0, 20)));
  }

  function renderLeaderboard() {
    const list = getLeaderboard();
    const container = $('#leaderboardList');
    if (list.length === 0) {
      container.innerHTML = `<p class="muted-text" style="padding: 16px 0;">目前還沒有競賽紀錄，快去挑戰一場吧！</p>`;
      return;
    }
    container.innerHTML = list.map((row, idx) => `
      <div class="lb-row">
        <div class="lb-rank">${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}</div>
        <div class="lb-info">
          <div class="lb-title">${escapeHtml(row.grades)}｜範圍 ${escapeHtml(row.range)}（${row.total} 題）</div>
          <div class="lb-meta">正確率 ${row.accuracy}%・${escapeHtml(row.date)}</div>
        </div>
        <div class="lb-score">${row.score} 分</div>
      </div>
    `).join('');
  }

  // Vocab Explorer
  function renderExplorer() {
    const { grade, start, end, search } = state.explorer;
    const s = Math.min(start, end);
    const e = Math.max(start, end);
    const q = search.trim().toLowerCase();

    const rows = (DATA[grade] || []).filter(item => {
      if (item.id < s || item.id > e) return false;
      if (!q) return true;
      return (
        item.word.toLowerCase().includes(q) ||
        item.wordZh.toLowerCase().includes(q) ||
        item.sentence.toLowerCase().includes(q) ||
        item.sentenceZh.toLowerCase().includes(q) ||
        String(item.id) === q
      );
    });

    $('#expCountText').textContent = `顯示 ${GRADE_LABELS[grade]} ${rows.length} 筆資料（編號 ${s}–${e}）`;
    const tbody = $('#explorerTableBody');
    tbody.innerHTML = rows.map(item => `
      <tr>
        <td><strong>#${item.id}</strong></td>
        <td class="word-cell">${escapeHtml(item.word)}</td>
        <td>${escapeHtml(item.wordZh)}</td>
        <td>
          <div class="sent-en">${escapeHtml(item.sentence)}</div>
          <div class="sent-zh">${escapeHtml(item.sentenceZh)}</div>
        </td>
        <td>
          <button type="button" class="btn-speak exp-speak" data-text="${escapeHtml(item.word)}" title="唸單字">🔤</button>
          <button type="button" class="btn-speak exp-speak" data-text="${escapeHtml(item.sentence)}" title="唸例句">💬</button>
        </td>
      </tr>
    `).join('');

    $$('.exp-speak').forEach(btn => {
      btn.addEventListener('click', () => speakText(btn.dataset.text, 1.0));
    });
  }

  // Event Bindings
  function bindEvents() {
    // Top Nav
    $$('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        clearGameTimer();
        switchView(btn.dataset.view);
      });
    });

    $('#brandHomeBtn').addEventListener('click', () => {
      clearGameTimer();
      switchView('setup');
    });

    $('#toggleSoundBtn').addEventListener('click', (e) => {
      state.soundEnabled = !state.soundEnabled;
      e.currentTarget.classList.toggle('active', state.soundEnabled);
      e.currentTarget.textContent = state.soundEnabled ? '🔊 音效開' : '🔇 音效關';
    });

    $('#toggleAutoSpeakBtn').addEventListener('click', (e) => {
      state.autoSpeak = !state.autoSpeak;
      e.currentTarget.classList.toggle('active', state.autoSpeak);
      e.currentTarget.textContent = state.autoSpeak ? '🗣️ 自動發音' : '🤫 手動發音';
    });

    // Grade multi-select
    $$('#gradeSelector .grade-card').forEach(card => {
      card.addEventListener('click', () => {
        const g = card.dataset.grade;
        const idx = state.config.grades.indexOf(g);
        if (idx >= 0) {
          if (state.config.grades.length > 1) {
            state.config.grades.splice(idx, 1);
          }
        } else {
          state.config.grades.push(g);
        }
        $$('#gradeSelector .grade-card').forEach(c => {
          c.classList.toggle('active', state.config.grades.includes(c.dataset.grade));
        });
        updateSetupUI();
      });
    });

    // Range inputs & chips
    $('#rangeStart').addEventListener('change', updateSetupUI);
    $('#rangeEnd').addEventListener('change', updateSetupUI);
    $$('#quickRangeChips .chip').forEach(ch => {
      ch.addEventListener('click', () => {
        $('#rangeStart').value = ch.dataset.start;
        $('#rangeEnd').value = ch.dataset.end;
        updateSetupUI();
      });
    });

    // Content Type
    $$('#contentTypeSelector .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#contentTypeSelector .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.config.contentType = btn.dataset.type;
        updateSetupUI();
      });
    });

    // Question Count
    $('#questionCountRange').addEventListener('input', (e) => {
      $('#questionCountInput').value = e.target.value;
      updateSetupUI();
    });
    $('#questionCountInput').addEventListener('change', (e) => {
      $('#questionCountRange').value = e.target.value;
      updateSetupUI();
    });
    $$('#quickCountChips .chip').forEach(ch => {
      ch.addEventListener('click', () => {
        const val = ch.dataset.count;
        const poolLen = buildCandidatePool().length;
        const targetCount = val === 'all' ? poolLen : Math.min(poolLen, parseInt(val, 10));
        $('#questionCountInput').value = Math.max(1, targetCount);
        $('#questionCountRange').value = Math.max(1, targetCount);
        $$('#quickCountChips .chip').forEach(c => c.classList.remove('active'));
        ch.classList.add('active');
        updateSetupUI();
      });
    });

    // Order
    $$('#orderSelector .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#orderSelector .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.config.order = btn.dataset.order;
      });
    });

    // Game Mode
    $$('#gameModeSelector .mode-card').forEach(card => {
      card.addEventListener('click', () => {
        $$('#gameModeSelector .mode-card').forEach(c => c.classList.remove('active'));
        card.classList.add('active');
        state.config.gameMode = card.dataset.mode;
        updateSetupUI();
      });
    });

    // Quiz Format
    $$('#quizFormatSelector .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#quizFormatSelector .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.config.quizFormat = btn.dataset.format;
      });
    });

    // Timer
    $$('#timerSelector .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#timerSelector .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.config.timeLimit = parseInt(btn.dataset.time, 10);
      });
    });

    // Start & Quit
    $('#startGameBtn').addEventListener('click', () => startGame());
    $('#quitGameBtn').addEventListener('click', () => {
      clearGameTimer();
      switchView('setup');
    });

    // Speak buttons in Arena
    $('#speakNormalBtn').addEventListener('click', () => {
      if (!state.game) return;
      speakText(state.game.questions[state.game.index].speakText, 1.0);
    });
    $('#speakSlowBtn').addEventListener('click', () => {
      if (!state.game) return;
      speakText(state.game.questions[state.game.index].speakText, 0.72);
    });

    // Spelling controls
    $('#spellingSubmitBtn').addEventListener('click', handleSpellingSubmit);
    $('#spellingInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (state.game && state.game.answered) nextQuestion();
        else handleSpellingSubmit();
      }
    });
    $('#spellingHintBtn').addEventListener('click', () => {
      if (!state.game || state.game.answered) return;
      const q = state.game.questions[state.game.index];
      if (state.game.hintLevel < q.targetWord.length) {
        state.game.hintLevel++;
        renderSpellingMask();
      }
    });

    // Stage mode controls
    $('#stageRevealBtn').addEventListener('click', () => {
      const q = state.game.questions[state.game.index];
      $('#stageRevealBtn').style.display = 'none';
      $('#stageAnswerBox').style.display = 'block';
      $('#stageAnswerZh').textContent = q.answerZh;
      $('#stageAnswerExtra').textContent = q.extraInfo;
    });
    $('#stageCorrectBtn').addEventListener('click', () => {
      if (!state.game || state.game.answered) return;
      state.game.answered = true;
      const q = state.game.questions[state.game.index];
      finalizeAnswer(true, '口說通過', q.answerZh);
    });
    $('#stageWrongBtn').addEventListener('click', () => {
      if (!state.game || state.game.answered) return;
      state.game.answered = true;
      const q = state.game.questions[state.game.index];
      finalizeAnswer(false, '未通過／跳過', q.answerZh);
    });

    // Next Question
    $('#nextQuestionBtn').addEventListener('click', nextQuestion);

    // Keyboard shortcuts (1-4 for options, Enter/Space for next)
    document.addEventListener('keydown', (e) => {
      if (!$('#view-game').classList.contains('active') || !state.game) return;
      const g = state.game;
      const q = g.questions[g.index];
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;

      if (!g.answered && q.direction !== 'spelling' && q.direction !== 'stage') {
        if (['1', '2', '3', '4'].includes(e.key)) {
          const idx = parseInt(e.key, 10) - 1;
          const btns = $$('#optionsGrid .option-btn');
          if (btns[idx]) btns[idx].click();
        }
      } else if (g.answered && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        nextQuestion();
      }
    });

    // Result actions
    $('#playAgainBtn').addEventListener('click', () => startGame());
    $('#backToSetupBtn').addEventListener('click', () => switchView('setup'));
    $('#retryWrongBtn').addEventListener('click', () => {
      if (!state.game) return;
      const wrongEntries = state.game.records
        .filter(r => !r.isCorrect)
        .map(r => ({ grade: r.q.grade, item: r.q.item, kind: r.q.kind }));
      if (wrongEntries.length > 0) startGame(wrongEntries);
    });
    $$('#reviewFilter .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#reviewFilter .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        renderReviewList(btn.dataset.filter);
      });
    });

    // Explorer controls
    $$('#explorerGradeTabs .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#explorerGradeTabs .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.explorer.grade = btn.dataset.grade;
        renderExplorer();
      });
    });
    $('#expStart').addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      state.explorer.start = Number.isNaN(val) ? 0 : clamp(val, 0, 200);
      renderExplorer();
    });
    $('#expEnd').addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      state.explorer.end = Number.isNaN(val) ? 200 : clamp(val, 0, 200);
      renderExplorer();
    });
    $('#expSearch').addEventListener('input', (e) => {
      state.explorer.search = e.target.value;
      renderExplorer();
    });
    $('#expResetBtn').addEventListener('click', () => {
      $('#expStart').value = 1;
      $('#expEnd').value = 200;
      $('#expSearch').value = '';
      state.explorer.start = 1;
      state.explorer.end = 200;
      state.explorer.search = '';
      renderExplorer();
    });

    // Leaderboard clear
    $('#clearLeaderboardBtn').addEventListener('click', () => {
      if (confirm('確定要清除所有本機榮譽榜紀錄嗎？')) {
        localStorage.removeItem(LEADERBOARD_KEY);
        renderLeaderboard();
      }
    });
  }

  // Init
  bindEvents();
  updateSetupUI();
})();
