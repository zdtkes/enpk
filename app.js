(() => {
  'use strict';

  const DATA = window.VOCAB_DATA || { low: [], mid: [], high: [] };
  const GRADE_LABELS = { low: '低年級', mid: '中年級', high: '高年級' };
  const LEADERBOARD_KEY = 'eng_quiz_leaderboard_v1';
  const SRS_KEY = 'eng_quiz_srs_v1';
  const STUDENTS_KEY = 'eng_quiz_students_v1';
  const CURRENT_STUDENT_KEY = 'eng_quiz_current_student_v1';
  const CLOUD_URL_KEY = 'eng_quiz_cloud_url_v2';
  const TEACHER_UNLOCK_KEY = 'eng_quiz_teacher_unlocked_v1';
  const TEACHER_PASSCODE = '2140';
  const SPEAK_RATE_NORMAL = 0.85;
  const SPEAK_RATE_SLOW = 0.65;
  // 選填：若老師想直接把 Google Apps Script 網址寫死，貼在下方引號內後上傳 GitHub 即可
  const DEFAULT_CLOUD_SYNC_URL = 'https://script.google.com/macros/s/AKfycbz28bAjfvTDUHFcw1rbupq9A-5J9GjiRvXVCzR5d8zbx07Tbdw0Fae8P1XZNnM4gxbfpQ/exec';
  const SRS_INTERVALS_DAYS = [0, 1, 3, 7, 14, 30];

  // App State
  const state = {
    soundEnabled: true,
    autoSpeak: true,
    currentStudentId: null,
    loginGrade: 'high',
    cloudUrl: '',
    cloudStatus: 'offline', // 'offline' | 'syncing' | 'online' | 'error'
    cloudTimerId: null,
    teacher: {
      grade: 'all',
      className: 'all',
      search: ''
    },
    pk: {
      grade: 'high',
      contentType: 'both',
      code: '',
      role: null, // 'host' | 'guest'
      room: null,
      pollTimer: null,
      meName: '',
      oppName: ''
    },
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
  ttsAudio.setAttribute('referrerpolicy', 'no-referrer');
  ttsAudio.referrerPolicy = 'no-referrer';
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
      } else if (type === 'type') {
        playNote(660, 0, 0.03, 'sine', 0.045);
      } else if (type === 'typeError') {
        playNote(190, 0, 0.07, 'square', 0.04);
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
  function normalizeSpeakText(raw) {
    return String(raw || '')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\uFF1F/g, '?')
      .replace(/\u00A0/g, ' ')
      .replace(/\([^)]*\)/g, '')
      .replace(/\//g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function playAudioTTS(text, rate = SPEAK_RATE_NORMAL, allowNativeFallback = true) {
    const cleaned = normalizeSpeakText(text);
    if (!cleaned) return;
    const encoded = encodeURIComponent(cleaned);
    // Use no-referrer so Google Translate TTS accepts requests from GitHub Pages
    const primaryUrl = `https://translate.googleapis.com/translate_tts?client=gtx&ie=UTF-8&tl=en&q=${encoded}`;
    const fallbackUrl = `https://dict.youdao.com/dictvoice?audio=${encoded}&type=2`;

    ttsAudio.pause();
    ttsAudio.volume = 1;
    ttsAudio.referrerPolicy = 'no-referrer';
    try {
      ttsAudio.preservesPitch = true;
      ttsAudio.webkitPreservesPitch = true;
    } catch {}
    ttsAudio.defaultPlaybackRate = rate;
    ttsAudio.playbackRate = rate;

    const tryNativeFinal = () => {
      if (allowNativeFallback && 'speechSynthesis' in window) {
        try {
          const synth = window.speechSynthesis;
          synth.cancel();
          const utter = new SpeechSynthesisUtterance(cleaned);
          utter.lang = 'en-US';
          utter.rate = rate;
          utter.volume = 1;
          loadVoices();
          const enVoice =
            cachedVoices.find(v => v.lang.replace('_', '-').toLowerCase() === 'en-us') ||
            cachedVoices.find(v => v.lang.replace('_', '-').toLowerCase().startsWith('en'));
          if (enVoice) utter.voice = enVoice;
          window._activeUtterance = utter;
          synth.speak(utter);
          return;
        } catch {}
      }
      showToast('無法播放語音，請確認網路連線與裝置靜音開關。', true);
    };

    let triedFallback = false;
    const tryFallback = () => {
      if (triedFallback) {
        tryNativeFinal();
        return;
      }
      triedFallback = true;
      ttsAudio.src = fallbackUrl;
      ttsAudio.playbackRate = rate;
      const fp = ttsAudio.play();
      if (fp && typeof fp.catch === 'function') {
        fp.catch(tryNativeFinal);
      }
    };

    ttsAudio.onerror = tryFallback;
    ttsAudio.src = primaryUrl;
    ttsAudio.onloadedmetadata = () => {
      try { ttsAudio.playbackRate = rate; } catch {}
    };
    ttsAudioUnlocked = true;
    const p = ttsAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(tryFallback);
    }
  }

  // Hybrid Speech Synthesis (Audio TTS for iOS Chrome, Web Speech + Audio fallback elsewhere)
  let speakTimer = null;
  let fallbackTimer = null;
  function speakText(text, rate = SPEAK_RATE_NORMAL) {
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

  let toastTimer = null;
  function showToast(msg, isError = false) {
    const host = $('#toastHost');
    if (!host) return;
    host.innerHTML = `<div class="toast ${isError ? 'error' : ''}">${escapeHtml(msg)}</div>`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      host.innerHTML = '';
    }, 2800);
  }

  let confirmCallback = null;
  function openConfirmModal(title, desc, onConfirm) {
    $('#confirmModalTitle').textContent = title;
    $('#confirmModalDesc').textContent = desc;
    confirmCallback = onConfirm;
    $('#confirmModal').hidden = false;
    $('#confirmCancelBtn').focus();
  }

  function closeConfirmModal() {
    $('#confirmModal').hidden = true;
    confirmCallback = null;
  }

  // Cloud Sync Engine (Google Apps Script + Google Sheets)
  function isValidCloudUrl(url) {
    return /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec(\?.*)?$/i.test((url || '').trim());
  }

  function updateCloudStatusUI(status, text) {
    state.cloudStatus = status;
    const badge = $('#cloudStatusBadge');
    const refreshBtn = $('#cloudRefreshBtn');
    const copyBtn = $('#copyStudentLinkBtn');
    const autoChk = $('#cloudAutoRefreshChk');
    const clearBtn = $('#cloudClearBtn');
    const urlInput = $('#cloudUrlInput');
    const hasUrl = Boolean(state.cloudUrl);

    if (urlInput && urlInput !== document.activeElement) {
      urlInput.value = state.cloudUrl;
    }
    if (badge) {
      badge.className = `cloud-badge ${status}`;
      badge.textContent = text || ({
        offline: '未連線（僅本機）',
        syncing: '同步中...',
        online: '雲端已連線',
        error: '連線失敗'
      }[status] || '未連線');
    }
    if (refreshBtn) refreshBtn.disabled = !hasUrl;
    if (copyBtn) copyBtn.disabled = !hasUrl;
    if (autoChk) autoChk.disabled = !hasUrl;
    if (clearBtn) clearBtn.hidden = !hasUrl;
  }

  function stopCloudAutoRefresh() {
    if (state.cloudTimerId) {
      clearInterval(state.cloudTimerId);
      state.cloudTimerId = null;
    }
  }

  function startCloudAutoRefresh() {
    stopCloudAutoRefresh();
    if (!state.cloudUrl || !$('#cloudAutoRefreshChk').checked) return;
    state.cloudTimerId = setInterval(() => {
      if ($('#view-teacher').classList.contains('active')) {
        cloudFetchAll(true);
      }
    }, 30000);
  }

  function mergeStudentsIntoLocal(incoming) {
    if (!incoming || typeof incoming !== 'object') return 0;
    const store = getStudentsStore();
    let merged = 0;
    Object.entries(incoming).forEach(([id, stu]) => {
      if (!stu || !stu.name || !stu.className) return;
      if (!store[id]) {
        store[id] = stu;
      } else {
        const existingKeys = new Set((store[id].sessions || []).map(s => `${s.ts}|${s.total}|${s.score}`));
        const added = (stu.sessions || []).filter(s => !existingKeys.has(`${s.ts}|${s.total}|${s.score}`));
        store[id].sessions = [...added, ...(store[id].sessions || [])]
          .sort((a, b) => (b.ts || 0) - (a.ts || 0))
          .slice(0, 100);
        const mergedSrs = { ...(store[id].srs || {}) };
        Object.entries(stu.srs || {}).forEach(([k, v]) => {
          if (!mergedSrs[k] || (v.lastSeen || 0) > (mergedSrs[k].lastSeen || 0)) {
            mergedSrs[k] = v;
          }
        });
        store[id].srs = mergedSrs;
        if ((stu.lastActive || '') > (store[id].lastActive || '')) {
          store[id].lastActive = stu.lastActive;
        }
      }
      merged++;
    });
    saveStudentsStore(store);
    return merged;
  }

  async function cloudPost(payload) {
    if (!state.cloudUrl) return;
    try {
      // Use text/plain to avoid CORS preflight OPTIONS failure on Google Apps Script
      await fetch(state.cloudUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
    } catch {
      // Graceful offline fallback: local copy is already saved
    }
  }

  async function cloudPing(url) {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}action=ping`, { method: 'GET' });
    const data = await res.json();
    return Boolean(data && data.ok);
  }

  async function cloudFetchAll(silent = false) {
    if (!state.cloudUrl) return;
    if (!silent) updateCloudStatusUI('syncing', '同步全班成績中...');
    try {
      const sep = state.cloudUrl.includes('?') ? '&' : '?';
      const res = await fetch(`${state.cloudUrl}${sep}action=fetchAll&t=${Date.now()}`, { method: 'GET' });
      const data = await res.json();
      if (!data || !data.ok) throw new Error((data && data.error) || 'sync_failed');
      mergeStudentsIntoLocal(data.students || {});
      updateCloudStatusUI('online', `雲端已同步（${new Date().toLocaleTimeString('zh-TW', { hour12: false })}）`);
      renderTeacherDashboard();
      if (!silent) showToast('已同步最新全班成績');
    } catch {
      updateCloudStatusUI('error', '同步失敗（顯示本機快取）');
      if (!silent) showToast('雲端同步失敗，請確認網址與「所有人」存取權限', true);
    }
  }

  function initCloudUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const syncParam = params.get('sync');
      if (syncParam && isValidCloudUrl(syncParam)) {
        state.cloudUrl = syncParam.trim();
        localStorage.setItem(CLOUD_URL_KEY, state.cloudUrl);
        updateCloudStatusUI('online', '雲端已連線（學生連結）');
        return;
      }
      const saved = localStorage.getItem(CLOUD_URL_KEY) || '';
      if (saved && isValidCloudUrl(saved)) {
        state.cloudUrl = saved;
        updateCloudStatusUI('online', '雲端已連線');
        return;
      }
      if (DEFAULT_CLOUD_SYNC_URL && isValidCloudUrl(DEFAULT_CLOUD_SYNC_URL)) {
        state.cloudUrl = DEFAULT_CLOUD_SYNC_URL;
        updateCloudStatusUI('online', '雲端已連線');
        return;
      }
    } catch {}
    updateCloudStatusUI('offline');
  }

  // Student Account & Learning Log Store
  function getStudentsStore() {
    try {
      return JSON.parse(localStorage.getItem(STUDENTS_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function saveStudentsStore(store) {
    try {
      localStorage.setItem(STUDENTS_KEY, JSON.stringify(store));
    } catch {}
  }

  function makeStudentId(grade, className, seat, name) {
    return `${grade}|${className.trim()}|${seat.trim()}|${name.trim()}`.toLowerCase();
  }

  function getCurrentStudent() {
    if (!state.currentStudentId) return null;
    const store = getStudentsStore();
    return store[state.currentStudentId] || null;
  }

  function updateStudentPillUI() {
    const stu = getCurrentStudent();
    const btn = $('#studentLoginBtn');
    const lbl = $('#studentPillLabel');
    if (!btn || !lbl) return;
    if (stu) {
      btn.classList.add('logged-in');
      lbl.textContent = `${stu.className}・${stu.name}`;
    } else {
      btn.classList.remove('logged-in');
      lbl.textContent = '學生登入';
    }
  }

  function applyStudentGrade(grade) {
    if (!GRADE_LABELS[grade]) return;
    state.config.grades = [grade];
    $$('#gradeSelector .grade-card').forEach(c => {
      const isActive = c.dataset.grade === grade;
      c.classList.toggle('active', isActive);
      c.setAttribute('aria-pressed', String(isActive));
    });
    state.explorer.grade = grade;
    $$('#explorerGradeTabs .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.grade === grade);
    });
    updateSetupUI();
  }

  function loginStudent(grade, className, seat, name) {
    const cleanClass = className.trim();
    const cleanSeat = seat.trim();
    const cleanName = name.trim();
    if (!cleanClass || !cleanName) {
      showToast('請輸入班級與學生姓名', true);
      return false;
    }
    const id = makeStudentId(grade, cleanClass, cleanSeat, cleanName);
    const store = getStudentsStore();
    if (!store[id]) {
      store[id] = {
        id,
        grade,
        className: cleanClass,
        seat: cleanSeat,
        name: cleanName,
        createdAt: new Date().toISOString(),
        lastActive: new Date().toISOString(),
        sessions: [],
        srs: {}
      };
    } else {
      store[id].lastActive = new Date().toISOString();
    }
    saveStudentsStore(store);
    state.currentStudentId = id;
    localStorage.setItem(CURRENT_STUDENT_KEY, id);
    updateStudentPillUI();
    applyStudentGrade(grade);
    // Background sync student profile to cloud
    if (state.cloudUrl) {
      cloudPost({ action: 'upsertStudent', student: store[id] });
    }
    showToast(`已登入：${cleanClass} ${cleanName}（${GRADE_LABELS[grade]}）`);
    return true;
  }

  function logoutStudent() {
    state.currentStudentId = null;
    localStorage.removeItem(CURRENT_STUDENT_KEY);
    updateStudentPillUI();
    updateSetupUI();
    showToast('已登出，切換為訪客模式');
  }

  function openLoginModal() {
    const stu = getCurrentStudent();
    state.loginGrade = stu ? stu.grade : (state.config.grades[0] || 'high');
    $$('#loginGradeSelector .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.grade === state.loginGrade);
    });
    $('#loginClassInput').value = stu ? stu.className : '';
    $('#loginSeatInput').value = stu ? (stu.seat || '') : '';
    $('#loginNameInput').value = stu ? stu.name : '';
    $('#logoutStudentBtn').hidden = !stu;

    // Render recent students quick switch
    const allStudents = Object.values(getStudentsStore()).sort((a, b) =>
      String(b.lastActive || '').localeCompare(String(a.lastActive || ''))
    );
    const wrap = $('#recentStudentsWrap');
    const list = $('#recentStudentsList');
    if (allStudents.length > 0) {
      wrap.hidden = false;
      list.innerHTML = allStudents.slice(0, 12).map(s => `
        <button type="button" class="chip quick-stu-chip ${s.id === state.currentStudentId ? 'active' : ''}" data-stu-id="${escapeHtml(s.id)}">
          ${escapeHtml(s.className)} ${s.seat ? `${escapeHtml(s.seat)}號 ` : ''}${escapeHtml(s.name)}
        </button>
      `).join('');
      $$('.quick-stu-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          const target = getStudentsStore()[btn.dataset.stuId];
          if (target) {
            loginStudent(target.grade, target.className, target.seat || '', target.name);
            closeLoginModal();
          }
        });
      });
    } else {
      wrap.hidden = true;
      list.innerHTML = '';
    }

    $('#loginModal').hidden = false;
    $('#loginClassInput').focus();
  }

  function closeLoginModal() {
    $('#loginModal').hidden = true;
  }

  function recordStudentSession(g, total, acc, avgSec) {
    if (!state.currentStudentId) return;
    const store = getStudentsStore();
    const stu = store[state.currentStudentId];
    if (!stu) return;
    if (!Array.isArray(stu.sessions)) stu.sessions = [];
    const wrongWords = g.records
      .filter(r => !r.isCorrect)
      .map(r => ({
        id: r.q.id,
        grade: r.q.grade,
        word: r.q.item.word,
        wordZh: r.q.item.wordZh
      }));
    stu.sessions.unshift({
      date: new Date().toLocaleString('zh-TW', { hour12: false }),
      ts: Date.now(),
      grade: state.config.grades.map(gr => GRADE_LABELS[gr]).join('+'),
      range: `${state.config.rangeStart}–${state.config.rangeEnd}`,
      mode: state.config.gameMode,
      format: state.config.quizFormat,
      isRetryWrong: Boolean(g.isRetryWrong),
      total,
      correct: g.correctCount,
      accuracy: acc,
      score: g.score,
      avgSec: parseFloat(avgSec) || 0,
      wrongWords
    });
    stu.sessions = stu.sessions.slice(0, 100);
    stu.lastActive = new Date().toISOString();
    saveStudentsStore(store);
    // Push session + latest SRS snapshot to cloud immediately
    if (state.cloudUrl && stu.sessions[0]) {
      cloudPost({
        action: 'syncSession',
        student: {
          id: stu.id,
          grade: stu.grade,
          className: stu.className,
          seat: stu.seat || '',
          name: stu.name,
          createdAt: stu.createdAt,
          lastActive: stu.lastActive,
          srs: stu.srs || {}
        },
        session: stu.sessions[0]
      });
    }
  }

  // SRS / FSRS-lite Mastery Store (isolated per logged-in student)
  function getSrsStore() {
    try {
      if (state.currentStudentId) {
        const stu = getCurrentStudent();
        return (stu && stu.srs) ? stu.srs : {};
      }
      return JSON.parse(localStorage.getItem(SRS_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function saveSrsStore(store) {
    try {
      if (state.currentStudentId) {
        const students = getStudentsStore();
        if (students[state.currentStudentId]) {
          students[state.currentStudentId].srs = store;
          students[state.currentStudentId].lastActive = new Date().toISOString();
          saveStudentsStore(students);
          return;
        }
      }
      localStorage.setItem(SRS_KEY, JSON.stringify(store));
    } catch {}
  }

  function getSrsKey(grade, id, kind) {
    return `${grade}:${id}:${kind}`;
  }

  function recordSrsResult(q, isCorrect) {
    if (!q || state.config.gameMode === 'stage') return;
    const store = getSrsStore();
    const key = getSrsKey(q.grade, q.id, q.kind);
    const now = Date.now();
    const cur = store[key] || { correct: 0, wrong: 0, streak: 0, intervalIdx: 0, dueAt: 0, lastSeen: 0 };
    if (isCorrect) {
      cur.correct++;
      cur.streak++;
      cur.intervalIdx = Math.min(SRS_INTERVALS_DAYS.length - 1, cur.intervalIdx + 1);
      const days = SRS_INTERVALS_DAYS[cur.intervalIdx];
      cur.dueAt = now + days * 24 * 60 * 60 * 1000;
    } else {
      cur.wrong++;
      cur.streak = 0;
      cur.intervalIdx = 0;
      cur.dueAt = now; // Due immediately
    }
    cur.lastSeen = now;
    store[key] = cur;
    saveSrsStore(store);
  }

  function getItemMastery(grade, id) {
    const store = getSrsStore();
    const w = store[getSrsKey(grade, id, 'word')];
    const s = store[getSrsKey(grade, id, 'sentence')];
    const entries = [w, s].filter(Boolean);
    if (entries.length === 0) return { code: 'new', label: '未練習' };
    const totalWrong = entries.reduce((acc, e) => acc + e.wrong, 0);
    const totalCorrect = entries.reduce((acc, e) => acc + e.correct, 0);
    const minStreak = Math.min(...entries.map(e => e.streak));
    if (totalWrong > totalCorrect || entries.some(e => e.streak === 0 && e.wrong > 0)) {
      return { code: 'weak', label: '待加強' };
    }
    if (minStreak >= 3) {
      return { code: 'mastered', label: '已熟練' };
    }
    return { code: 'learning', label: '學習中' };
  }

  function countDueInPool(pool) {
    const store = getSrsStore();
    const now = Date.now();
    let due = 0;
    for (const entry of pool) {
      const rec = store[getSrsKey(entry.grade, entry.item.id, entry.kind)];
      if (rec && (rec.dueAt <= now || (rec.wrong > 0 && rec.streak === 0))) {
        due++;
      }
    }
    return due;
  }

  function sortPoolBySmartSrs(pool) {
    const store = getSrsStore();
    const now = Date.now();
    const getPriority = (entry) => {
      const rec = store[getSrsKey(entry.grade, entry.item.id, entry.kind)];
      if (!rec) return 2; // Unseen items after weak/due
      if (rec.streak === 0 && rec.wrong > 0) return 0; // Weakest first
      if (rec.dueAt <= now) return 1; // Overdue for review
      return 3; // Future mastered
    };
    return shuffle(pool).sort((a, b) => getPriority(a) - getPriority(b));
  }

  // Teacher Password Gate
  function isTeacherUnlocked() {
    try {
      return sessionStorage.getItem(TEACHER_UNLOCK_KEY) === '1';
    } catch {
      return false;
    }
  }

  function openTeacherAuthModal() {
    $('#teacherPwdInput').value = '';
    $('#teacherPwdError').hidden = true;
    $('#teacherAuthModal').hidden = false;
    setTimeout(() => $('#teacherPwdInput').focus(), 40);
  }

  function closeTeacherAuthModal() {
    $('#teacherAuthModal').hidden = true;
    $('#teacherPwdInput').value = '';
    $('#teacherPwdError').hidden = true;
  }

  // View Switching
  function switchView(viewName) {
    if (viewName === 'teacher' && !isTeacherUnlocked()) {
      openTeacherAuthModal();
      return;
    }

    $$('.view').forEach(v => v.classList.remove('active'));
    const target = $(`#view-${viewName}`);
    if (target) target.classList.add('active');

    $$('.nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    if (viewName === 'explorer') renderExplorer();
    if (viewName === 'leaderboard') renderLeaderboard();
    if (viewName === 'progress') renderProgressView();
    if (viewName === 'pk') renderPkLobbyState();
    if (viewName === 'teacher') {
      renderTeacherDashboard();
      if (state.cloudUrl) cloudFetchAll(true);
    } else {
      stopCloudAutoRefresh();
    }
    if (viewName !== 'pk' && viewName !== 'game' && viewName !== 'result') {
      stopPkPolling();
    }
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
    const hasPool = pool.length > 0;
    const maxQ = Math.max(1, pool.length);

    const poolInfo = $('#rangePoolInfo');
    poolInfo.textContent = `可用 ${pool.length} 題`;
    poolInfo.classList.toggle('error', !hasPool);
    $('#maxCountHint').textContent = `上限 ${pool.length} 題`;
    $('#rangeErrorText').hidden = hasPool;
    $('#startGameBtn').disabled = !hasPool;

    const dueCount = hasPool ? countDueInPool(pool) : 0;
    const srsDueEl = $('#srsDueInfo');
    if (srsDueEl) {
      srsDueEl.hidden = dueCount === 0;
      srsDueEl.textContent = `待複習 ${dueCount} 題`;
    }

    const rangeSlider = $('#questionCountRange');
    const countInput = $('#questionCountInput');
    rangeSlider.max = maxQ;
    countInput.max = maxQ;
    rangeSlider.disabled = !hasPool;
    countInput.disabled = !hasPool;

    const parsedCount = parseInt(countInput.value, 10);
    let currentCount = Number.isNaN(parsedCount) ? 10 : parsedCount;
    if (currentCount > maxQ) currentCount = maxQ;
    if (currentCount < 1) currentCount = 1;
    state.config.questionCount = hasPool ? currentCount : 0;
    rangeSlider.value = currentCount;
    countInput.value = currentCount;

    // Sync quick count chips active state
    $$('#quickCountChips .chip').forEach(ch => {
      const val = ch.dataset.count;
      const isAll = val === 'all' && hasPool && currentCount === pool.length;
      const isExact = val !== 'all' && hasPool && parseInt(val, 10) === currentCount;
      ch.classList.toggle('active', isAll || isExact);
    });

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
    const modeMap = { solo: '單人極速挑戰', versus: '雙人／分組 PK', stage: '課堂大螢幕搶答' };
    $('#selectionPreview').textContent = hasPool
      ? `已選：${gradeText}｜範圍 ${s}–${e}｜${typeMap[state.config.contentType]}｜${currentCount} 題｜${modeMap[mode]}`
      : `目前範圍 ${s}–${e} 沒有可用題目，請調整編號至 1–200。`;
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
    else if (format === 'typing') direction = 'typing';
    else if (format === 'scramble') direction = 'scramble';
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

    if (direction === 'typing') {
      const targetText = kind === 'word' ? getAcceptableWords(item.word)[0] : item.sentence;
      return {
        grade,
        gradeLabel: GRADE_LABELS[grade],
        id: item.id,
        kind,
        item,
        direction,
        tagText: kind === 'word' ? '單字｜打字連打' : '句子｜打字連打',
        prompt: kind === 'word' ? item.wordZh : item.sentenceZh,
        subHint: '依照提示逐字輸入，建立拼寫肌肉記憶',
        targetText,
        speakText: kind === 'word' ? item.word : item.sentence,
        answerDisplay: kind === 'word' ? item.word : item.sentence
      };
    }

    if (direction === 'scramble') {
      let rawTokens = [];
      let joinSep = ' ';
      if (kind === 'sentence') {
        rawTokens = item.sentence.trim().split(/\s+/).filter(Boolean);
        joinSep = ' ';
      } else {
        const cleanWord = getAcceptableWords(item.word)[0];
        if (cleanWord.includes(' ')) {
          rawTokens = cleanWord.split(/\s+/).filter(Boolean);
          joinSep = ' ';
        } else {
          rawTokens = cleanWord.split('');
          joinSep = '';
        }
      }
      const tokens = rawTokens.map((text, idx) => ({ id: `${idx}-${text}`, text }));
      const shuffledTokens = tokens.length > 1 ? shuffle(tokens) : tokens.slice();
      return {
        grade,
        gradeLabel: GRADE_LABELS[grade],
        id: item.id,
        kind,
        item,
        direction,
        tagText: kind === 'word' ? '單字｜語塊拼排' : '句子｜語塊重組',
        prompt: kind === 'word' ? item.wordZh : item.sentenceZh,
        subHint: kind === 'word' ? '依序點擊字母／語塊拼出單字' : '依序點擊單字語塊組成完整英文句子',
        tokens,
        shuffledTokens,
        joinSep,
        answerText: rawTokens.join(joinSep),
        speakText: kind === 'word' ? item.word : item.sentence,
        answerDisplay: kind === 'word' ? item.word : item.sentence
      };
    }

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
  function startGame(customEntries = null, options = {}) {
    let entries = customEntries;
    if (!entries) {
      let pool = buildCandidatePool();
      if (pool.length === 0) {
        showToast('目前範圍內沒有題目，請調整年級或編號範圍。', true);
        return;
      }
      if (state.config.order === 'random') {
        pool = shuffle(pool);
      } else if (state.config.order === 'smart') {
        pool = sortPoolBySmartSrs(pool);
      }
      entries = pool.slice(0, state.config.questionCount);
    }

    const questions = entries.map(createQuestionObj);
    state.config.teamAName = ($('#teamAName').value || '藍隊').trim();
    state.config.teamBName = ($('#teamBName').value || '紅隊').trim();

    state.game = {
      questions,
      isRetryWrong: Boolean(options.isRetryWrong),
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
    const isOnlinePk = Boolean(state.game && state.game.onlinePk);
    $('#soloScoreboard').style.display = (mode === 'versus' || isOnlinePk) ? 'none' : 'grid';
    $('#versusScoreboard').style.display = mode === 'versus' && !isOnlinePk ? 'grid' : 'none';
    $('#pkLiveStrip').hidden = !isOnlinePk;
    const timeLimit = isOnlinePk ? (state.game.pkTimeLimit || 15) : state.config.timeLimit;
    $('#arenaTimerPill').style.display = (!isOnlinePk && (mode === 'stage' || timeLimit === 0)) ? 'none' : 'block';

    $('#teamADisplayName').textContent = state.config.teamAName;
    $('#teamBDisplayName').textContent = state.config.teamBName;
    updateScoreboardUI();
  }

  function updateScoreboardUI() {
    const g = state.game;
    if (!g) return;
    $('#soloScore').textContent = g.score;
    $('#soloCombo').textContent = `${g.combo}`;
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
    pill.textContent = `${g.timeLeft}s`;
    pill.classList.remove('urgent');

    g.timerId = setInterval(() => {
      g.timeLeft--;
      pill.textContent = `${g.timeLeft}s`;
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
    $('#typingArea').style.display = 'none';
    $('#scrambleArea').style.display = 'none';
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
    } else if (q.direction === 'typing') {
      $('#typingArea').style.display = 'block';
      g.typingCursor = 0;
      g.typingMistakes = 0;
      g.typingErrorAt = -1;
      const tInput = $('#typingInput');
      tInput.value = '';
      tInput.disabled = false;
      advanceTypingCursorPastFixed(q);
      renderTypingDisplay(q);
      setTimeout(() => tInput.focus(), 50);
    } else if (q.direction === 'scramble') {
      $('#scrambleArea').style.display = 'block';
      g.scramblePlaced = [];
      $('#scrambleHintBtn').disabled = false;
      $('#scrambleClearBtn').disabled = false;
      renderScrambleUI(q);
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

    // Avoid spoiling answers in zh2en, word spelling, or sentence cloze
    if (state.autoSpeak && q.direction !== 'zh2en' && q.direction !== 'spelling') {
      speakText(q.speakText, SPEAK_RATE_NORMAL);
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

  // Live Typing Mode helpers
  function isTypableChar(ch) {
    return /[a-zA-Z0-9]/.test(ch);
  }

  function advanceTypingCursorPastFixed(q) {
    const g = state.game;
    while (g.typingCursor < q.targetText.length && !isTypableChar(q.targetText[g.typingCursor])) {
      g.typingCursor++;
    }
  }

  function renderTypingDisplay(q) {
    const g = state.game;
    const display = $('#typingDisplay');
    const text = q.targetText;
    let totalTypable = 0;
    let doneTypable = 0;
    let html = '';

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const typable = isTypableChar(ch);
      if (typable) {
        totalTypable++;
        if (i < g.typingCursor) doneTypable++;
      }
      let cls = 'typing-char';
      if (ch === ' ') cls += ' space';
      else if (!typable) cls += ' fixed';
      else if (i < g.typingCursor) cls += ' done';
      else if (i === g.typingCursor) cls += (g.typingErrorAt === i ? ' error' : ' current');

      html += `<span class="${cls}">${ch === ' ' ? '&nbsp;' : escapeHtml(ch)}</span>`;
    }
    display.innerHTML = html;
    $('#typingProgressText').textContent = `${doneTypable} / ${totalTypable} 字元`;
    $('#typingMistakeText').textContent = `失誤 ${g.typingMistakes} 次`;
  }

  function handleTypingInput(e) {
    const g = state.game;
    if (!g || g.answered) return;
    const q = g.questions[g.index];
    if (q.direction !== 'typing') return;

    const inputEl = e.currentTarget;
    const val = inputEl.value;
    if (!val) return;
    const typedChar = val.slice(-1);
    inputEl.value = ''; // Keep input clean for seamless mobile/desktop char capture

    advanceTypingCursorPastFixed(q);
    if (g.typingCursor >= q.targetText.length) return;

    const expected = q.targetText[g.typingCursor];
    if (typedChar.toLowerCase() === expected.toLowerCase()) {
      g.typingErrorAt = -1;
      g.typingCursor++;
      advanceTypingCursorPastFixed(q);
      playTone('type');
      renderTypingDisplay(q);

      if (g.typingCursor >= q.targetText.length) {
        g.answered = true;
        clearGameTimer();
        inputEl.disabled = true;
        const isClean = g.typingMistakes <= 2;
        finalizeAnswer(true, `${q.targetText}（失誤 ${g.typingMistakes} 次）`, q.answerDisplay);
        if (!isClean) showToast('完成連打！可再練一次減少失誤。');
      }
    } else {
      g.typingMistakes++;
      g.typingErrorAt = g.typingCursor;
      playTone('typeError');
      renderTypingDisplay(q);
      setTimeout(() => {
        if (state.game === g && g.typingErrorAt === g.typingCursor) {
          g.typingErrorAt = -1;
          renderTypingDisplay(q);
        }
      }, 240);
    }
  }

  // Sentence Scramble Mode helpers
  function renderScrambleUI(q) {
    const g = state.game;
    const slots = $('#scrambleSlots');
    const bank = $('#scrambleBank');
    const usedIds = new Set(g.scramblePlaced.map(t => t.id));

    if (g.scramblePlaced.length === 0) {
      slots.innerHTML = `<span class="scramble-placeholder">點擊下方語塊，依序組成正確答案</span>`;
    } else {
      slots.innerHTML = g.scramblePlaced.map((tok, idx) => `
        <button type="button" class="scramble-chip placed" data-placed-idx="${idx}" ${g.answered ? 'disabled' : ''}>${escapeHtml(tok.text)}</button>
      `).join('');
      $$('#scrambleSlots .scramble-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          if (g.answered) return;
          const idx = parseInt(btn.dataset.placedIdx, 10);
          g.scramblePlaced.splice(idx, 1);
          renderScrambleUI(q);
        });
      });
    }

    bank.innerHTML = q.shuffledTokens.map(tok => `
      <button type="button" class="scramble-chip ${usedIds.has(tok.id) ? 'used' : ''}" data-tok-id="${escapeHtml(tok.id)}" ${g.answered || usedIds.has(tok.id) ? 'disabled' : ''}>${escapeHtml(tok.text)}</button>
    `).join('');
    $$('#scrambleBank .scramble-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (g.answered) return;
        const tok = q.shuffledTokens.find(t => t.id === btn.dataset.tokId);
        if (tok && !usedIds.has(tok.id)) {
          g.scramblePlaced.push(tok);
          playTone('type');
          renderScrambleUI(q);
        }
      });
    });

    $('#scrambleSubmitBtn').disabled = g.answered || g.scramblePlaced.length !== q.tokens.length;
    $('#scrambleHintBtn').disabled = g.answered || g.scramblePlaced.length >= q.tokens.length;
    $('#scrambleClearBtn').disabled = g.answered || g.scramblePlaced.length === 0;
  }

  function handleScrambleSubmit() {
    const g = state.game;
    if (!g || g.answered) return;
    const q = g.questions[g.index];
    if (g.scramblePlaced.length !== q.tokens.length) return;

    g.answered = true;
    clearGameTimer();
    const userText = g.scramblePlaced.map(t => t.text).join(q.joinSep);
    const isCorrect = userText.toLowerCase() === q.answerText.toLowerCase();
    renderScrambleUI(q);
    finalizeAnswer(isCorrect, userText, q.answerDisplay);
  }

  function handleScrambleHint() {
    const g = state.game;
    if (!g || g.answered) return;
    const q = g.questions[g.index];
    // Find first mismatch index; trim wrong tail if any
    let matchLen = 0;
    while (matchLen < g.scramblePlaced.length && g.scramblePlaced[matchLen].text === q.tokens[matchLen].text) {
      matchLen++;
    }
    g.scramblePlaced = g.scramblePlaced.slice(0, matchLen);
    if (matchLen < q.tokens.length) {
      const neededText = q.tokens[matchLen].text;
      const usedIds = new Set(g.scramblePlaced.map(t => t.id));
      const candidate = q.shuffledTokens.find(t => t.text === neededText && !usedIds.has(t.id));
      if (candidate) g.scramblePlaced.push(candidate);
    }
    playTone('type');
    renderScrambleUI(q);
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
    } else if (q.direction === 'typing') {
      $('#typingInput').disabled = true;
      finalizeAnswer(false, '（逾時未作答）', q.answerDisplay);
    } else if (q.direction === 'scramble') {
      renderScrambleUI(q);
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
      const isStage = state.config.gameMode === 'stage';
      const comboBonus = isStage ? 0 : Math.min(100, (g.combo - 1) * 20);
      const timeBonus = (!isStage && state.config.timeLimit > 0) ? Math.max(0, g.timeLeft * 3) : 0;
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

    recordSrsResult(q, isCorrect);
    updateScoreboardUI();
    if (g.onlinePk) {
      syncOnlinePkProgress(false);
    }

    // Show Feedback Banner
    const banner = $('#feedbackBanner');
    banner.style.display = 'flex';
    banner.className = `feedback-banner ${isCorrect ? 'correct' : 'wrong'}`;
    $('#feedbackIcon').textContent = isCorrect ? '✓' : '✕';
    $('#feedbackTitle').textContent = isCorrect
      ? `答對了！+${earned} 分${(state.config.gameMode !== 'stage' && g.combo >= 2) ? `（${g.combo} 連擊）` : ''}`
      : `答錯了！正確答案：${correctAnswer}`;
    $('#feedbackDetail').textContent =
      `#${q.id} ${q.item.word}（${q.item.wordZh}）｜例句：${q.item.sentence}（${q.item.sentenceZh}）`;

    const isLast = g.index >= g.questions.length - 1;
    $('#nextQuestionBtn').textContent = isLast ? '查看結算成績' : '下一題';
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

    // Headline & Rank Seal
    if (state.config.gameMode === 'versus') {
      if (g.teamAScore > g.teamBScore) {
        $('#resultTrophy').textContent = 'A';
        $('#resultHeadline').textContent = `恭喜「${state.config.teamAName}」獲得冠軍`;
      } else if (g.teamBScore > g.teamAScore) {
        $('#resultTrophy').textContent = 'B';
        $('#resultHeadline').textContent = `恭喜「${state.config.teamBName}」獲得冠軍`;
      } else {
        $('#resultTrophy').textContent = '=';
        $('#resultHeadline').textContent = '勢均力敵，雙方平手';
      }
      $('#resultStats').innerHTML = `
        <div class="result-stat-box"><div class="result-stat-val" style="color:var(--team-a)">${g.teamAScore}</div><div class="result-stat-lbl">${escapeHtml(state.config.teamAName)} 總分</div></div>
        <div class="result-stat-box"><div class="result-stat-val" style="color:var(--team-b)">${g.teamBScore}</div><div class="result-stat-lbl">${escapeHtml(state.config.teamBName)} 總分</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${acc}%</div><div class="result-stat-lbl">全場正確率</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${avgSec}s</div><div class="result-stat-lbl">平均反應</div></div>
      `;
    } else if (state.config.gameMode === 'stage') {
      $('#resultTrophy').textContent = `${acc >= 80 ? 'OK' : 'GO'}`;
      $('#resultHeadline').textContent = '課堂認證結算';
      $('#resultStats').innerHTML = `
        <div class="result-stat-box"><div class="result-stat-val">${g.score}</div><div class="result-stat-lbl">總得分</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${acc}%</div><div class="result-stat-lbl">通過率 (${g.correctCount}/${total})</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${total - g.correctCount}</div><div class="result-stat-lbl">待加強題數</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${avgSec}s</div><div class="result-stat-lbl">平均每題</div></div>
      `;
    } else {
      let rank = 'C';
      if (acc >= 90) rank = 'S';
      else if (acc >= 75) rank = 'A';
      else if (acc >= 60) rank = 'B';

      $('#resultTrophy').textContent = rank;
      $('#resultHeadline').textContent = g.isRetryWrong ? `錯題重練完成・評級 ${rank}` : `競賽完成・評級 ${rank} 級`;
      $('#resultStats').innerHTML = `
        <div class="result-stat-box"><div class="result-stat-val">${g.score}</div><div class="result-stat-lbl">總得分</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${acc}%</div><div class="result-stat-lbl">正確率 (${g.correctCount}/${total})</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${g.maxCombo}</div><div class="result-stat-lbl">最高連擊</div></div>
        <div class="result-stat-box"><div class="result-stat-val">${avgSec}s</div><div class="result-stat-lbl">平均作答</div></div>
      `;

      // Only save full Solo challenges (not retry-wrong slices) to leaderboard
      if (!g.isRetryWrong) {
        saveToLeaderboard({
          date: new Date().toLocaleString('zh-TW', { hour12: false }),
          grades: state.config.grades.map(gr => GRADE_LABELS[gr]).join('+'),
          range: `${state.config.rangeStart}–${state.config.rangeEnd}`,
          total,
          score: g.score,
          accuracy: acc
        });
      }
    }

    const gradeText = state.config.grades.map(gr => GRADE_LABELS[gr]).join('＋');
    $('#resultSubline').textContent = g.isRetryWrong
      ? `錯題重練｜共 ${total} 題`
      : `${gradeText}｜範圍 ${state.config.rangeStart}–${state.config.rangeEnd}｜共 ${total} 題`;

    // Record session under logged-in student profile
    recordStudentSession(g, total, acc, avgSec);

    // Online PK final progress sync & head-to-head result display
    if (g.onlinePk) {
      syncOnlinePkProgress(true);
      updateOnlinePkResultUI(g, total, acc, avgSec);
      $('#resultSubline').textContent = `跨平板連線 PK｜房號 ${state.pk.code}｜共 ${total} 題`;
    }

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
      listEl.innerHTML = `<div class="empty-state"><h4>沒有符合篩選條件的題目</h4><p>本場表現優異，沒有答錯的題目。</p></div>`;
      return;
    }

    listEl.innerHTML = items.map(rec => {
      const q = rec.q;
      return `
        <div class="review-item ${rec.isCorrect ? '' : 'wrong'}">
          <div>
            <div class="review-item-title">
              ${rec.isCorrect ? '✓' : '✕'} [${q.gradeLabel} #${q.id}] ${escapeHtml(q.item.word)} — ${escapeHtml(q.item.wordZh)}
            </div>
            <div class="review-item-sub">
              例句：${escapeHtml(q.item.sentence)}（${escapeHtml(q.item.sentenceZh)}）
              ${!rec.isCorrect ? `<br>你的作答：<strong>${escapeHtml(rec.userAnswer)}</strong>` : ''}
            </div>
          </div>
          <button type="button" class="btn-speak review-speak-btn" data-text="${escapeHtml(q.speakText)}" aria-label="朗讀">朗讀</button>
        </div>
      `;
    }).join('');

    $$('.review-speak-btn').forEach(btn => {
      btn.addEventListener('click', () => speakText(btn.dataset.text, SPEAK_RATE_NORMAL));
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
      container.innerHTML = `
        <div class="empty-state">
          <h4>目前還沒有榮譽榜紀錄</h4>
          <p>完成一場「單人極速挑戰」後，分數與正確率會自動記錄於此。</p>
          <button type="button" class="btn-primary" id="lbGoSetupBtn">前往競賽大廳</button>
        </div>`;
      const goBtn = $('#lbGoSetupBtn');
      if (goBtn) goBtn.addEventListener('click', () => switchView('setup'));
      return;
    }
    container.innerHTML = list.map((row, idx) => `
      <div class="lb-row">
        <div class="lb-rank">${String(idx + 1).padStart(2, '0')}</div>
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
    if (rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6">
            <div class="empty-state">
              <h4>找不到符合條件的單字或句子</h4>
              <p>請嘗試調整編號範圍或清除搜尋關鍵字。</p>
              <button type="button" class="btn-secondary" id="expEmptyResetBtn">重設篩選條件</button>
            </div>
          </td>
        </tr>`;
      const emptyBtn = $('#expEmptyResetBtn');
      if (emptyBtn) {
        emptyBtn.addEventListener('click', () => $('#expResetBtn').click());
      }
      return;
    }

    tbody.innerHTML = rows.map(item => {
      const mastery = getItemMastery(grade, item.id);
      return `
      <tr>
        <td class="id-mono">#${String(item.id).padStart(3, '0')}</td>
        <td class="word-cell">${escapeHtml(item.word)}</td>
        <td>${escapeHtml(item.wordZh)}</td>
        <td>
          <div class="sent-en">${escapeHtml(item.sentence)}</div>
          <div class="sent-zh">${escapeHtml(item.sentenceZh)}</div>
        </td>
        <td><span class="mastery-badge ${mastery.code}">${mastery.label}</span></td>
        <td>
          <div class="exp-speak-group">
            <button type="button" class="btn-speak exp-speak" data-text="${escapeHtml(item.word)}" title="朗讀單字">單字</button>
            <button type="button" class="btn-speak exp-speak" data-text="${escapeHtml(item.sentence)}" title="朗讀例句">句子</button>
          </div>
        </td>
      </tr>
    `;
    }).join('');

    $$('.exp-speak').forEach(btn => {
      btn.addEventListener('click', () => speakText(btn.dataset.text, SPEAK_RATE_NORMAL));
    });
  }

  // =========================================================================
  // STUDENT PERSONAL LEARNING STATUS VIEW
  // =========================================================================
  function getStudentWeakEntries(stu) {
    const store = stu.srs || {};
    const grade = stu.grade || 'high';
    const weakEntries = [];
    Object.entries(store).forEach(([key, rec]) => {
      if (!rec) return;
      if (rec.streak === 0 && rec.wrong > 0) {
        const parts = key.split(':');
        const g = parts[0] || grade;
        const id = parseInt(parts[1], 10);
        const kind = parts[2] || 'word';
        const item = (DATA[g] || []).find(x => x.id === id);
        if (item) {
          weakEntries.push({ grade: g, item, kind, wrong: rec.wrong });
        }
      }
    });
    return weakEntries.sort((a, b) => b.wrong - a.wrong);
  }

  function renderProgressView() {
    const stu = getCurrentStudent();
    const guestEl = $('#progressGuestState');
    const contentEl = $('#progressContent');
    if (!stu) {
      guestEl.hidden = false;
      contentEl.hidden = true;
      return;
    }
    guestEl.hidden = true;
    contentEl.hidden = false;

    const st = computeStudentSummary(stu);
    const gradeLabel = GRADE_LABELS[stu.grade] || stu.grade;
    $('#progAvatar').textContent = (stu.name || 'S').slice(0, 1);
    $('#progStudentTitle').textContent = stu.name;
    $('#progStudentMeta').textContent = `${gradeLabel}｜${stu.className}${stu.seat ? ` ${stu.seat} 號` : ''}`;

    $('#progSessionsCount').textContent = String(st.sessionCount);
    $('#progQuestionsCount').textContent = String(st.totalQuestions);
    $('#progAvgAcc').textContent = st.avgAcc === null ? '—' : `${st.avgAcc}%`;

    const gradeItems = DATA[stu.grade] || [];
    const srs = stu.srs || {};
    let cntMastered = 0;
    let cntLearning = 0;
    let cntWeak = 0;
    let cntUnseen = 0;
    let dueCount = 0;
    const now = Date.now();

    gradeItems.forEach(item => {
      const w = srs[getSrsKey(stu.grade, item.id, 'word')];
      const s = srs[getSrsKey(stu.grade, item.id, 'sentence')];
      const entries = [w, s].filter(Boolean);
      if (entries.length === 0) {
        cntUnseen++;
        return;
      }
      if (entries.some(e => e.dueAt <= now || (e.streak === 0 && e.wrong > 0))) dueCount++;
      const totalWrong = entries.reduce((acc, e) => acc + e.wrong, 0);
      const totalCorrect = entries.reduce((acc, e) => acc + e.correct, 0);
      const minStreak = Math.min(...entries.map(e => e.streak));
      if (totalWrong > totalCorrect || entries.some(e => e.streak === 0 && e.wrong > 0)) {
        cntWeak++;
      } else if (minStreak >= 3) {
        cntMastered++;
      } else {
        cntLearning++;
      }
    });

    const totalWords = Math.max(1, gradeItems.length);
    $('#progDueCount').textContent = String(dueCount);
    $('#progMasteryTitle').textContent = `${gradeLabel}認證熟練度`;
    $('#progMasterySub').textContent = `已完成 ${totalWords - cntUnseen} / ${totalWords} 個單字練習（${Math.round(((totalWords - cntUnseen) / totalWords) * 100)}%）`;
    $('#progSegMastered').style.width = `${(cntMastered / totalWords) * 100}%`;
    $('#progSegLearning').style.width = `${(cntLearning / totalWords) * 100}%`;
    $('#progSegWeak').style.width = `${(cntWeak / totalWords) * 100}%`;
    $('#progCntMastered').textContent = String(cntMastered);
    $('#progCntLearning').textContent = String(cntLearning);
    $('#progCntWeak').textContent = String(cntWeak);
    $('#progCntUnseen').textContent = String(cntUnseen);

    const weakEntries = getStudentWeakEntries(stu);
    const practiceBtn = $('#progPracticeWeakBtn');
    practiceBtn.disabled = weakEntries.length === 0;
    practiceBtn.textContent = weakEntries.length > 0 ? `專練待加強（${Math.min(20, weakEntries.length)} 題）` : '目前無待加強題';

    // High-frequency wrong words list
    const wordCounts = {};
    (stu.sessions || []).forEach(s => {
      (s.wrongWords || []).forEach(w => {
        const k = `${w.word}（${w.wordZh}）`;
        wordCounts[k] = (wordCounts[k] || 0) + 1;
      });
    });
    const topWeak = Object.entries(wordCounts).sort((a, b) => b[1] - a[1]).slice(0, 14);
    $('#progWeakWordsList').innerHTML = topWeak.length > 0
      ? `<div class="weak-word-list">${topWeak.map(([w, cnt]) => `<span class="weak-chip">${escapeHtml(w)} ×${cnt}</span>`).join('')}</div>`
      : `<div class="empty-state"><p>太棒了！目前沒有高頻常錯單字。</p></div>`;

    // Recent sessions list
    const sessions = stu.sessions || [];
    $('#progRecentSessions').innerHTML = sessions.length > 0
      ? sessions.slice(0, 12).map(s => `
        <div class="session-mini-row">
          <div>
            <strong>${escapeHtml(s.grade)}｜範圍 ${escapeHtml(s.range)}${s.isRetryWrong ? '（錯題重練）' : ''}</strong>
            <div class="session-mini-meta">${escapeHtml(s.date)}・${s.correct}/${s.total} 題・${s.score} 分</div>
          </div>
          <span class="acc-pill ${s.accuracy >= 85 ? 'good' : s.accuracy >= 70 ? 'mid' : 'low'}">${s.accuracy}%</span>
        </div>
      `).join('')
      : `<div class="empty-state"><p>還沒有練習紀錄，快去競賽大廳挑戰第一場吧！</p></div>`;
  }

  // =========================================================================
  // CROSS-TABLET ONLINE PK BATTLE (via Google Apps Script Rooms sheet)
  // =========================================================================
  function getDefaultPkName() {
    const stu = getCurrentStudent();
    if (stu) return `${stu.className} ${stu.name}`;
    return '挑戰者';
  }

  function renderPkLobbyState() {
    const hasCloud = Boolean(state.cloudUrl);
    $('#pkCloudWarning').hidden = hasCloud;
    $('#pkCreateRoomBtn').disabled = !hasCloud;
    $('#pkJoinRoomBtn').disabled = !hasCloud;

    const defaultName = getDefaultPkName();
    if (!$('#pkHostNameInput').value) $('#pkHostNameInput').value = defaultName;
    if (!$('#pkGuestNameInput').value) $('#pkGuestNameInput').value = defaultName;

    const inRoom = Boolean(state.pk.code);
    $('#pkLobbyGrid').style.display = inRoom ? 'none' : 'grid';
    $('#pkWaitingCard').hidden = !inRoom;
  }

  function stopPkPolling() {
    if (state.pk.pollTimer) {
      clearInterval(state.pk.pollTimer);
      state.pk.pollTimer = null;
    }
  }

  async function pkPostJson(payload) {
    const res = await fetch(state.cloudUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    return await res.json();
  }

  async function pkGetRoom(code) {
    const sep = state.cloudUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${state.cloudUrl}${sep}action=getRoom&code=${encodeURIComponent(code)}&t=${Date.now()}`);
    return await res.json();
  }

  function buildPkQuestions(grade, rStart, rEnd, contentType, count) {
    const s = clamp(Math.min(rStart, rEnd), 0, 200);
    const e = clamp(Math.max(rStart, rEnd), 0, 200);
    const bank = DATA[grade] || [];
    const pool = [];
    bank.forEach(item => {
      if (item.id >= s && item.id <= e) {
        if (contentType === 'word' || contentType === 'both') pool.push({ grade, item, kind: 'word' });
        if (contentType === 'sentence' || contentType === 'both') pool.push({ grade, item, kind: 'sentence' });
      }
    });
    const picked = shuffle(pool).slice(0, Math.max(1, Math.min(count, pool.length)));
    return picked.map(entry => {
      const { item, kind } = entry;
      const correctVal = kind === 'word' ? item.wordZh : item.sentenceZh;
      const candidates = shuffle(bank).filter(x => x.id !== item.id);
      const opts = [correctVal];
      const seen = new Set([correctVal]);
      for (const c of candidates) {
        const val = kind === 'word' ? c.wordZh : c.sentenceZh;
        if (val && !seen.has(val)) {
          seen.add(val);
          opts.push(val);
          if (opts.length === 4) break;
        }
      }
      return {
        grade,
        gradeLabel: GRADE_LABELS[grade],
        id: item.id,
        kind,
        item,
        direction: 'en2zh',
        tagText: kind === 'word' ? 'PK 單字｜看英選中' : 'PK 句子｜看英選中',
        prompt: kind === 'word' ? item.word : item.sentence,
        subHint: kind === 'word' ? '選出正確中文意思' : '選出正確中文翻譯',
        answer: correctVal,
        options: shuffle(opts),
        speakText: kind === 'word' ? item.word : item.sentence
      };
    });
  }

  async function createPkRoom() {
    if (!state.cloudUrl) {
      showToast('請先在教師後台設定雲端同步網址', true);
      return;
    }
    const hostName = ($('#pkHostNameInput').value || getDefaultPkName()).trim();
    const grade = state.pk.grade;
    const rStart = parseInt($('#pkRangeStart').value, 10) || 0;
    const rEnd = parseInt($('#pkRangeEnd').value, 10) || 10;
    const contentType = state.pk.contentType;
    const count = parseInt($('#pkCountSelect').value, 10) || 10;
    const timeLimit = parseInt($('#pkTimeSelect').value, 10) || 15;

    const questions = buildPkQuestions(grade, rStart, rEnd, contentType, count);
    if (questions.length === 0) {
      showToast('此編號範圍沒有題目，請調整為 1–200 之間。', true);
      return;
    }

    const code = String(Math.floor(1000 + Math.random() * 9000));
    const hostPlayer = { name: hostName, score: 0, progress: 0, correct: 0, total: questions.length, done: false };
    const config = { grade, rangeStart: rStart, rangeEnd: rEnd, contentType, count: questions.length, timeLimit };

    $('#pkCreateRoomBtn').disabled = true;
    $('#pkCreateRoomBtn').textContent = '建立中...';
    try {
      const data = await pkPostJson({ action: 'createRoom', code, host: hostPlayer, config, questions });
      if (!data || !data.ok) {
        const rawErr = String((data && data.error) || '');
        if (/Invalid action|Unknown action/i.test(rawErr)) {
          throw new Error('雲端後端還是舊版 Code.gs，請覆蓋貼上最新 cloud-sync/Code.gs 並部署「新版本」。');
        }
        throw new Error(rawErr || '後端尚未支援 PK 房間，請重新部署最新版 cloud-sync/Code.gs');
      }
      state.pk.code = code;
      state.pk.role = 'host';
      state.pk.meName = hostName;
      state.pk.oppName = '';
      state.pk.room = { code, status: 'waiting', host: hostPlayer, guest: null, config, questions };
      renderPkWaitingRoom();
      startPkPolling();
      showToast(`已建立房間 #${code}`);
    } catch (err) {
      showToast(String(err.message || '建立房間失敗，請確認已部署新版 Code.gs'), true);
    } finally {
      $('#pkCreateRoomBtn').disabled = !state.cloudUrl;
      $('#pkCreateRoomBtn').textContent = '建立房間產生房號';
    }
  }

  async function joinPkRoom() {
    if (!state.cloudUrl) {
      showToast('請先在教師後台設定雲端同步網址', true);
      return;
    }
    const code = ($('#pkJoinCodeInput').value || '').trim();
    const guestName = ($('#pkGuestNameInput').value || getDefaultPkName()).trim();
    if (!/^\d{4}$/.test(code)) {
      showToast('請輸入正確的 4 位數字房號', true);
      return;
    }

    const guestPlayer = { name: guestName, score: 0, progress: 0, correct: 0, total: 0, done: false };
    $('#pkJoinRoomBtn').disabled = true;
    $('#pkJoinRoomBtn').textContent = '加入中...';
    try {
      const data = await pkPostJson({ action: 'joinRoom', code, guest: guestPlayer });
      if (!data || !data.ok || !data.room) {
        throw new Error((data && data.error) || '找不到此房間或後端未更新');
      }
      guestPlayer.total = (data.room.questions || []).length;
      state.pk.code = code;
      state.pk.role = 'guest';
      state.pk.meName = guestName;
      state.pk.oppName = data.room.host ? data.room.host.name : '房主';
      state.pk.room = data.room;
      renderPkWaitingRoom();
      startPkPolling();
      showToast(`已加入房間 #${code}，等待房主開始`);
    } catch (err) {
      showToast(String(err.message || '加入房間失敗'), true);
    } finally {
      $('#pkJoinRoomBtn').disabled = !state.cloudUrl;
      $('#pkJoinRoomBtn').textContent = '加入房間準備對戰';
    }
  }

  function renderPkWaitingRoom() {
    const room = state.pk.room;
    if (!room) return;
    $('#pkLobbyGrid').style.display = 'none';
    $('#pkWaitingCard').hidden = false;
    $('#pkRoomCodeText').textContent = room.code;

    const cfg = room.config || {};
    const gLbl = GRADE_LABELS[cfg.grade] || cfg.grade || '';
    $('#pkWaitConfigText').textContent = `${gLbl}｜範圍 ${cfg.rangeStart ?? 0}–${cfg.rangeEnd ?? 10}｜${(room.questions || []).length} 題｜${cfg.timeLimit || 15} 秒`;

    const hostName = room.host ? room.host.name : '房主';
    const guestName = room.guest ? room.guest.name : '';
    $('#pkWaitHostName').textContent = hostName;
    $('#pkWaitGuestName').textContent = guestName || '等待加入...';
    $('#pkWaitGuestCard').classList.toggle('active', Boolean(guestName));

    const startBtn = $('#pkStartBattleBtn');
    if (state.pk.role === 'host') {
      startBtn.hidden = false;
      startBtn.disabled = !guestName;
      $('#pkWaitStatusText').textContent = guestName ? '對手已就緒，可點擊開始對戰！' : '等待對手輸入房號加入...';
    } else {
      startBtn.hidden = true;
      $('#pkWaitStatusText').textContent = '已成功加入，等待房主開始對戰...';
    }
  }

  function startPkPolling() {
    stopPkPolling();
    state.pk.pollTimer = setInterval(async () => {
      if (!state.pk.code || !state.cloudUrl) {
        stopPkPolling();
        return;
      }
      try {
        const res = await pkGetRoom(state.pk.code);
        if (!res || !res.ok || !res.room) return;
        state.pk.room = res.room;

        if ($('#view-pk').classList.contains('active')) {
          renderPkWaitingRoom();
          if (res.room.status === 'playing' && !state.game) {
            launchOnlinePkGame(res.room);
          }
        } else if (state.game && state.game.onlinePk) {
          updatePkLiveStrip(res.room);
          if ($('#view-result').classList.contains('active')) {
            const g = state.game;
            const total = g.questions.length;
            const acc = Math.round((g.correctCount / total) * 100);
            const avgSec = (g.totalResponseMs / total / 1000).toFixed(1);
            updateOnlinePkResultUI(g, total, acc, avgSec);
          }
        }
      } catch {}
    }, 1500);
  }

  async function hostStartPkBattle() {
    if (state.pk.role !== 'host' || !state.pk.code) return;
    $('#pkStartBattleBtn').disabled = true;
    try {
      const res = await pkPostJson({ action: 'startRoom', code: state.pk.code });
      if (!res || !res.ok) throw new Error((res && res.error) || '無法開始對戰');
      state.pk.room.status = 'playing';
      launchOnlinePkGame(state.pk.room);
    } catch (err) {
      showToast(String(err.message || '開始失敗'), true);
      $('#pkStartBattleBtn').disabled = false;
    }
  }

  function launchOnlinePkGame(room) {
    const questions = room.questions || [];
    const cfg = room.config || {};
    state.config.timeLimit = cfg.timeLimit || 15;
    state.pk.oppName = state.pk.role === 'host'
      ? (room.guest ? room.guest.name : '對手')
      : (room.host ? room.host.name : '對手');

    state.game = {
      onlinePk: true,
      pkTimeLimit: cfg.timeLimit || 15,
      questions,
      isRetryWrong: false,
      index: 0,
      score: 0,
      combo: 0,
      maxCombo: 0,
      correctCount: 0,
      teamAScore: 0,
      teamBScore: 0,
      records: [],
      timerId: null,
      timeLeft: cfg.timeLimit || 15,
      questionStartTime: Date.now(),
      totalResponseMs: 0,
      answered: false,
      hintLevel: 0
    };

    switchView('game');
    setupScoreboardVisibility();
    updatePkLiveStrip(room);
    renderQuestion();
  }

  function updatePkLiveStrip(room) {
    const g = state.game;
    if (!g || !g.onlinePk) return;
    const total = Math.max(1, g.questions.length);
    const opp = room ? (state.pk.role === 'host' ? room.guest : room.host) : null;
    const myDone = g.records.length;

    $('#pkLiveRoomBadge').textContent = `#${state.pk.code}`;
    $('#pkMeName').textContent = state.pk.meName || '我';
    $('#pkMeScore').textContent = `${g.score} 分`;
    $('#pkMeBar').style.width = `${(myDone / total) * 100}%`;
    $('#pkMeProgress').textContent = `${myDone} / ${total} 題`;

    const oppScore = opp ? (opp.score || 0) : 0;
    const oppProg = opp ? (opp.progress || 0) : 0;
    $('#pkOppName').textContent = (opp && opp.name) || state.pk.oppName || '對手';
    $('#pkOppScore').textContent = `${oppScore} 分`;
    $('#pkOppBar').style.width = `${(oppProg / total) * 100}%`;
    $('#pkOppProgress').textContent = opp && opp.done ? `已完成 (${oppProg}/${total})` : `${oppProg} / ${total} 題`;
  }

  function syncOnlinePkProgress(done) {
    const g = state.game;
    if (!g || !g.onlinePk || !state.pk.code || !state.cloudUrl) return;
    const player = {
      name: state.pk.meName || '挑戰者',
      score: g.score,
      progress: g.records.length,
      correct: g.correctCount,
      total: g.questions.length,
      done: Boolean(done)
    };
    updatePkLiveStrip(state.pk.room);
    pkPostJson({ action: 'updateRoomProgress', code: state.pk.code, role: state.pk.role, player }).catch(() => {});
  }

  function updateOnlinePkResultUI(g, total, acc, avgSec) {
    const room = state.pk.room;
    const opp = room ? (state.pk.role === 'host' ? room.guest : room.host) : null;
    const oppScore = opp ? (opp.score || 0) : 0;
    const oppName = (opp && opp.name) || state.pk.oppName || '對手';
    const oppDone = Boolean(opp && opp.done);

    if (!oppDone) {
      $('#resultTrophy').textContent = '…';
      $('#resultHeadline').textContent = `已完成！等待「${oppName}」作答中`;
    } else if (g.score > oppScore) {
      $('#resultTrophy').textContent = 'WIN';
      $('#resultHeadline').textContent = `你贏了！擊敗「${oppName}」`;
    } else if (g.score < oppScore) {
      $('#resultTrophy').textContent = 'PK';
      $('#resultHeadline').textContent = `「${oppName}」獲勝，再挑戰一次！`;
    } else {
      $('#resultTrophy').textContent = '=';
      $('#resultHeadline').textContent = `與「${oppName}」旗鼓相當，平手！`;
    }

    $('#resultStats').innerHTML = `
      <div class="result-stat-box"><div class="result-stat-val" style="color:var(--accent-primary)">${g.score}</div><div class="result-stat-lbl">${escapeHtml(state.pk.meName || '我')} 得分</div></div>
      <div class="result-stat-box"><div class="result-stat-val" style="color:var(--accent-highlight)">${oppScore}</div><div class="result-stat-lbl">${escapeHtml(oppName)} 得分</div></div>
      <div class="result-stat-box"><div class="result-stat-val">${acc}%</div><div class="result-stat-lbl">我的正確率 (${g.correctCount}/${total})</div></div>
      <div class="result-stat-box"><div class="result-stat-val">${avgSec}s</div><div class="result-stat-lbl">平均作答</div></div>
    `;
  }

  function leavePkRoom() {
    stopPkPolling();
    state.pk.code = '';
    state.pk.role = null;
    state.pk.room = null;
    renderPkLobbyState();
  }

  // Teacher Dashboard Rendering & Export/Import (Grade-Split Edition)
  function computeStudentSummary(stu) {
    const sessions = Array.isArray(stu.sessions) ? stu.sessions : [];
    const totalQuestions = sessions.reduce((acc, s) => acc + (s.total || 0), 0);
    const totalCorrect = sessions.reduce((acc, s) => acc + (s.correct || 0), 0);
    const avgAcc = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : null;
    const srsEntries = Object.values(stu.srs || {});
    const masteredCount = srsEntries.filter(e => e.streak >= 3).length;
    const weakCount = srsEntries.filter(e => e.streak === 0 && e.wrong > 0).length;
    const lastDate = sessions[0] ? sessions[0].date : (stu.lastActive ? new Date(stu.lastActive).toLocaleDateString('zh-TW') : '—');
    return {
      sessionCount: sessions.length,
      totalQuestions,
      avgAcc,
      masteredCount,
      weakCount,
      lastDate
    };
  }

  function renderTeacherDashboard() {
    const store = getStudentsStore();
    const allStudents = Object.values(store);

    // 1. Update Grade-Split Overview Bento Tabs (ALL / LOW / MID / HIGH)
    const calcGradeStats = (gradeKey) => {
      const subset = gradeKey === 'all' ? allStudents : allStudents.filter(s => s.grade === gradeKey);
      const classSet = new Set(subset.map(s => s.className).filter(Boolean));
      let qSum = 0;
      let accWeighted = 0;
      subset.forEach(s => {
        const st = computeStudentSummary(s);
        if (st.avgAcc !== null) {
          qSum += st.totalQuestions;
          accWeighted += st.avgAcc * st.totalQuestions;
        }
      });
      const avg = qSum > 0 ? `${Math.round(accWeighted / qSum)}%` : '—';
      return { students: subset.length, classes: classSet.size, avg };
    };

    const gAll = calcGradeStats('all');
    const gLow = calcGradeStats('low');
    const gMid = calcGradeStats('mid');
    const gHigh = calcGradeStats('high');
    $('#gtAllStudents').textContent = `${gAll.students} 人`;
    $('#gtAllMeta').textContent = `${gAll.classes} 個班級・正確率 ${gAll.avg}`;
    $('#gtLowStudents').textContent = `${gLow.students} 人`;
    $('#gtLowMeta').textContent = `${gLow.classes} 個班級・正確率 ${gLow.avg}`;
    $('#gtMidStudents').textContent = `${gMid.students} 人`;
    $('#gtMidMeta').textContent = `${gMid.classes} 個班級・正確率 ${gMid.avg}`;
    $('#gtHighStudents').textContent = `${gHigh.students} 人`;
    $('#gtHighMeta').textContent = `${gHigh.classes} 個班級・正確率 ${gHigh.avg}`;

    $$('#teacherGradeTabs .grade-tab-card').forEach(btn => {
      const active = btn.dataset.grade === state.teacher.grade;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    // 2. Scope classes to the currently selected grade
    const gradeScoped = state.teacher.grade === 'all'
      ? allStudents
      : allStudents.filter(s => s.grade === state.teacher.grade);

    const classSel = $('#teacherClassFilter');
    const prevClass = state.teacher.className;
    const classes = Array.from(new Set(gradeScoped.map(s => s.className).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    classSel.innerHTML = `<option value="all">全部班級 (${classes.length})</option>` +
      classes.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    if (prevClass !== 'all' && classes.includes(prevClass)) {
      classSel.value = prevClass;
    } else {
      state.teacher.className = 'all';
      classSel.value = 'all';
    }

    const gradeHeadingName = state.teacher.grade === 'all' ? '全部年級' : (GRADE_LABELS[state.teacher.grade] || state.teacher.grade);
    const classSuffix = state.teacher.className === 'all' ? '班級學習總覽' : `${state.teacher.className} 學習明細`;
    $('#teacherActiveHeading').textContent = `${gradeHeadingName} — ${classSuffix}`;

    // Render quick class switcher pills
    const strip = $('#teacherClassCardsStrip');
    if (classes.length > 0) {
      strip.innerHTML =
        `<button type="button" class="class-pill-btn ${state.teacher.className === 'all' ? 'active' : ''}" data-cls="all">全部 (${gradeScoped.length})</button>` +
        classes.map(c => {
          const members = gradeScoped.filter(s => s.className === c);
          let qS = 0, aW = 0;
          members.forEach(m => {
            const ms = computeStudentSummary(m);
            if (ms.avgAcc !== null) { qS += ms.totalQuestions; aW += ms.avgAcc * ms.totalQuestions; }
          });
          const avgTxt = qS > 0 ? `${Math.round(aW / qS)}%` : '—';
          return `<button type="button" class="class-pill-btn ${state.teacher.className === c ? 'active' : ''}" data-cls="${escapeHtml(c)}">${escapeHtml(c)} <span class="class-pill-meta">${members.length}人・${avgTxt}</span></button>`;
        }).join('');
      $$('#teacherClassCardsStrip .class-pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          state.teacher.className = btn.dataset.cls;
          renderTeacherDashboard();
        });
      });
    } else {
      strip.innerHTML = '';
    }

    const q = state.teacher.search.trim().toLowerCase();
    const filtered = gradeScoped.filter(stu => {
      if (state.teacher.className !== 'all' && stu.className !== state.teacher.className) return false;
      if (q) {
        const hay = `${stu.className} ${stu.seat || ''} ${stu.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => {
      if (a.className !== b.className) return a.className.localeCompare(b.className, 'zh-Hant');
      return String(a.seat || '').localeCompare(String(b.seat || ''), undefined, { numeric: true });
    });

    // KPI Summary
    let sumSessions = 0;
    let sumAccWeighted = 0;
    let sumQuestions = 0;
    let needHelpCount = 0;
    const rowsWithStats = filtered.map(stu => {
      const st = computeStudentSummary(stu);
      sumSessions += st.sessionCount;
      sumQuestions += st.totalQuestions;
      if (st.avgAcc !== null) {
        sumAccWeighted += st.avgAcc * st.totalQuestions;
        if (st.avgAcc < 70) needHelpCount++;
      }
      return { stu, st };
    });

    $('#kpiStudents').textContent = String(filtered.length);
    $('#kpiSessions').textContent = String(sumSessions);
    $('#kpiAvgAcc').textContent = sumQuestions > 0 ? `${Math.round(sumAccWeighted / sumQuestions)}%` : '—';
    $('#kpiNeedHelp').textContent = String(needHelpCount);

    const tbody = $('#teacherTableBody');
    if (rowsWithStats.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9">
            <div class="empty-state">
              <h4>尚無符合條件的學生學習紀錄</h4>
              <p>請先點擊右上角「學生登入」建立學生帳號並完成練習，或透過「匯入合併」載入其他裝置的備份檔。</p>
            </div>
          </td>
        </tr>`;
      return;
    }

    tbody.innerHTML = rowsWithStats.map(({ stu, st }) => {
      const accClass = st.avgAcc === null ? '' : st.avgAcc >= 85 ? 'good' : st.avgAcc >= 70 ? 'mid' : 'low';
      const accHtml = st.avgAcc === null ? '<span class="muted-text">—</span>' : `<span class="acc-pill ${accClass}">${st.avgAcc}%</span>`;
      return `
        <tr>
          <td><strong>${escapeHtml(stu.className)}</strong></td>
          <td>${stu.seat ? `<span class="id-mono">${escapeHtml(stu.seat)}</span> ` : ''}${escapeHtml(stu.name)}</td>
          <td>${escapeHtml(GRADE_LABELS[stu.grade] || stu.grade)}</td>
          <td class="id-mono">${st.sessionCount}</td>
          <td class="id-mono">${st.totalQuestions}</td>
          <td>${accHtml}</td>
          <td>
            <span class="mastery-badge mastered">${st.masteredCount}</span>
            <span class="mastery-badge weak">${st.weakCount}</span>
          </td>
          <td class="id-mono">${escapeHtml(st.lastDate)}</td>
          <td>
            <div class="exp-speak-group">
              <button type="button" class="btn-speak stu-detail-btn" data-stu-id="${escapeHtml(stu.id)}">明細</button>
              <button type="button" class="btn-ghost danger stu-del-btn" data-stu-id="${escapeHtml(stu.id)}">刪除</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    $$('.stu-detail-btn').forEach(btn => {
      btn.addEventListener('click', () => openStudentDetailModal(btn.dataset.stuId));
    });
    $$('.stu-del-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = getStudentsStore()[btn.dataset.stuId];
        if (!target) return;
        openConfirmModal(
          `刪除「${target.className} ${target.name}」？`,
          '將一併移除該學生的練習紀錄與熟練度資料，無法復原。',
          () => {
            const store = getStudentsStore();
            delete store[target.id];
            saveStudentsStore(store);
            if (state.cloudUrl) {
              cloudPost({ action: 'deleteStudent', studentId: target.id });
            }
            if (state.currentStudentId === target.id) logoutStudent();
            renderTeacherDashboard();
            showToast('已刪除學生紀錄');
          }
        );
      });
    });
  }

  function openStudentDetailModal(stuId) {
    const stu = getStudentsStore()[stuId];
    if (!stu) return;
    const st = computeStudentSummary(stu);
    $('#detailModalTitle').textContent = `${stu.className} ${stu.seat ? `${stu.seat}號 ` : ''}${stu.name}`;
    $('#detailModalSub').textContent = `${GRADE_LABELS[stu.grade] || stu.grade}｜共 ${st.sessionCount} 場｜累計 ${st.totalQuestions} 題｜平均正確率 ${st.avgAcc === null ? '—' : `${st.avgAcc}%`}`;

    // Aggregate weak words
    const wordCounts = {};
    (stu.sessions || []).forEach(s => {
      (s.wrongWords || []).forEach(w => {
        const k = `${w.word}（${w.wordZh}）`;
        wordCounts[k] = (wordCounts[k] || 0) + 1;
      });
    });
    const topWeak = Object.entries(wordCounts).sort((a, b) => b[1] - a[1]).slice(0, 12);
    $('#detailWeakWords').innerHTML = topWeak.length > 0
      ? `<h4>高頻常錯單字（依錯誤次數）</h4><div class="weak-word-list">${topWeak.map(([w, cnt]) => `<span class="weak-chip">${escapeHtml(w)} ×${cnt}</span>`).join('')}</div>`
      : `<h4>高頻常錯單字</h4><p class="muted-text">目前沒有錯誤單字紀錄。</p>`;

    // Recent sessions
    const sessions = stu.sessions || [];
    $('#detailSessions').innerHTML = sessions.length > 0
      ? `<h4>最近練習紀錄（${sessions.length} 場）</h4>` + sessions.slice(0, 20).map(s => `
        <div class="session-mini-row">
          <div>
            <strong>${escapeHtml(s.grade)}｜範圍 ${escapeHtml(s.range)}${s.isRetryWrong ? '（錯題重練）' : ''}</strong>
            <div class="session-mini-meta">${escapeHtml(s.date)}・${s.correct}/${s.total} 題</div>
          </div>
          <span class="acc-pill ${s.accuracy >= 85 ? 'good' : s.accuracy >= 70 ? 'mid' : 'low'}">${s.accuracy}%</span>
        </div>
      `).join('')
      : `<h4>練習紀錄</h4><p class="muted-text">尚未有完成場次。</p>`;

    $('#studentDetailModal').hidden = false;
  }

  function closeStudentDetailModal() {
    $('#studentDetailModal').hidden = true;
  }

  function exportStudentsCsv() {
    const students = Object.values(getStudentsStore());
    if (students.length === 0) {
      showToast('目前沒有可匯出的學生紀錄');
      return;
    }
    const header = ['年級', '班級', '座號', '姓名', '練習場次', '累計題數', '平均正確率(%)', '熟練題數', '待加強題數', '最近練習'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = students.map(stu => {
      const st = computeStudentSummary(stu);
      return [
        GRADE_LABELS[stu.grade] || stu.grade,
        stu.className,
        stu.seat || '',
        stu.name,
        st.sessionCount,
        st.totalQuestions,
        st.avgAcc === null ? '' : st.avgAcc,
        st.masteredCount,
        st.weakCount,
        st.lastDate
      ].map(esc).join(',');
    });
    const csv = '\uFEFF' + [header.map(esc).join(','), ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `英語認證班級報表_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出 CSV 班級報表');
  }

  function exportStudentsJson() {
    const store = getStudentsStore();
    if (Object.keys(store).length === 0) {
      showToast('目前沒有可備份的學生紀錄');
      return;
    }
    const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), students: store }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `英語認證學生備份_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已下載 JSON 備份檔');
  }

  function importStudentsJson(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const incoming = parsed.students || parsed;
        if (!incoming || typeof incoming !== 'object') throw new Error('格式錯誤');
        const store = getStudentsStore();
        let merged = 0;
        Object.entries(incoming).forEach(([id, stu]) => {
          if (!stu || !stu.name || !stu.className) return;
          if (!store[id]) {
            store[id] = stu;
          } else {
            // Merge sessions deduplicating by ts + total + score
            const existingKeys = new Set((store[id].sessions || []).map(s => `${s.ts}|${s.total}|${s.score}`));
            const added = (stu.sessions || []).filter(s => !existingKeys.has(`${s.ts}|${s.total}|${s.score}`));
            store[id].sessions = [...added, ...(store[id].sessions || [])]
              .sort((a, b) => (b.ts || 0) - (a.ts || 0))
              .slice(0, 100);
            // Merge SRS keeping most recent lastSeen
            const mergedSrs = { ...(store[id].srs || {}) };
            Object.entries(stu.srs || {}).forEach(([k, v]) => {
              if (!mergedSrs[k] || (v.lastSeen || 0) > (mergedSrs[k].lastSeen || 0)) {
                mergedSrs[k] = v;
              }
            });
            store[id].srs = mergedSrs;
          }
          merged++;
        });
        saveStudentsStore(store);
        renderTeacherDashboard();
        showToast(`已成功匯入並合併 ${merged} 位學生資料`);
      } catch {
        showToast('匯入失敗：JSON 檔案格式不正確', true);
      }
    };
    reader.readAsText(file, 'utf-8');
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
    $('#brandHomeBtn').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        clearGameTimer();
        switchView('setup');
      }
    });

    $('#toggleSoundBtn').addEventListener('click', (e) => {
      state.soundEnabled = !state.soundEnabled;
      const btn = e.currentTarget;
      btn.classList.toggle('active', state.soundEnabled);
      btn.setAttribute('aria-pressed', String(state.soundEnabled));
      const label = btn.querySelector('span');
      if (label) label.textContent = state.soundEnabled ? '音效' : '靜音';
      showToast(state.soundEnabled ? '已開啟答題音效' : '已關閉答題音效');
    });

    $('#toggleAutoSpeakBtn').addEventListener('click', (e) => {
      state.autoSpeak = !state.autoSpeak;
      const btn = e.currentTarget;
      btn.classList.toggle('active', state.autoSpeak);
      btn.setAttribute('aria-pressed', String(state.autoSpeak));
      const label = btn.querySelector('span');
      if (label) label.textContent = state.autoSpeak ? '自動發音' : '手動發音';
      showToast(state.autoSpeak ? '已開啟自動發音' : '已切換為手動發音');
    });

    // Grade multi-select
    $$('#gradeSelector .grade-card').forEach(card => {
      card.addEventListener('click', () => {
        const g = card.dataset.grade;
        const idx = state.config.grades.indexOf(g);
        if (idx >= 0) {
          if (state.config.grades.length > 1) {
            state.config.grades.splice(idx, 1);
          } else {
            showToast('至少需保留一個年級');
          }
        } else {
          state.config.grades.push(g);
        }
        $$('#gradeSelector .grade-card').forEach(c => {
          const isActive = state.config.grades.includes(c.dataset.grade);
          c.classList.toggle('active', isActive);
          c.setAttribute('aria-pressed', String(isActive));
        });
        updateSetupUI();
      });
    });

    // Range inputs & chips
    $('#rangeStart').addEventListener('input', updateSetupUI);
    $('#rangeEnd').addEventListener('input', updateSetupUI);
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
      speakText(state.game.questions[state.game.index].speakText, SPEAK_RATE_NORMAL);
    });
    $('#speakSlowBtn').addEventListener('click', () => {
      if (!state.game) return;
      speakText(state.game.questions[state.game.index].speakText, SPEAK_RATE_SLOW);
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
      while (state.game.hintLevel < q.targetWord.length) {
        const ch = q.targetWord[state.game.hintLevel];
        state.game.hintLevel++;
        if (/[a-zA-Z]/.test(ch)) break;
      }
      renderSpellingMask();
    });

    // Live Typing Mode controls
    $('#typingInput').addEventListener('input', handleTypingInput);
    $('#typingDisplay').addEventListener('click', () => {
      if (state.game && !state.game.answered) $('#typingInput').focus();
    });

    // Sentence Scramble Mode controls
    $('#scrambleSubmitBtn').addEventListener('click', handleScrambleSubmit);
    $('#scrambleHintBtn').addEventListener('click', handleScrambleHint);
    $('#scrambleClearBtn').addEventListener('click', () => {
      if (!state.game || state.game.answered) return;
      const q = state.game.questions[state.game.index];
      state.game.scramblePlaced = [];
      renderScrambleUI(q);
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

    // Keyboard shortcuts (1-4 for options, Enter/Space for next, Esc for modal)
    document.addEventListener('keydown', (e) => {
      if (!$('#confirmModal').hidden && e.key === 'Escape') {
        closeConfirmModal();
        return;
      }
      if (!$('#loginModal').hidden && e.key === 'Escape') {
        closeLoginModal();
        return;
      }
      if (!$('#studentDetailModal').hidden && e.key === 'Escape') {
        closeStudentDetailModal();
        return;
      }
      if (!$('#teacherAuthModal').hidden && e.key === 'Escape') {
        closeTeacherAuthModal();
        return;
      }
      if (!$('#view-game').classList.contains('active') || !state.game) return;
      const g = state.game;
      const q = g.questions[g.index];
      const activeEl = document.activeElement;
      if (activeEl && activeEl.tagName === 'INPUT' && !activeEl.disabled) return;

      if (!g.answered && q.direction !== 'spelling' && q.direction !== 'typing' && q.direction !== 'scramble' && q.direction !== 'stage') {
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
      if (wrongEntries.length > 0) startGame(wrongEntries, { isRetryWrong: true });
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
    $('#expStart').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      state.explorer.start = Number.isNaN(val) ? 0 : clamp(val, 0, 200);
      renderExplorer();
    });
    $('#expEnd').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      state.explorer.end = Number.isNaN(val) ? 200 : clamp(val, 0, 200);
      renderExplorer();
    });
    $('#expStart').addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      state.explorer.start = Number.isNaN(val) ? 0 : clamp(val, 0, 200);
      e.target.value = state.explorer.start;
      renderExplorer();
    });
    $('#expEnd').addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      state.explorer.end = Number.isNaN(val) ? 200 : clamp(val, 0, 200);
      e.target.value = state.explorer.end;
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

    // Leaderboard clear (inline confirm modal)
    $('#clearLeaderboardBtn').addEventListener('click', () => {
      if (getLeaderboard().length === 0) {
        showToast('目前沒有可清除的紀錄');
        return;
      }
      openConfirmModal(
        '確定清除榮譽榜紀錄？',
        '此動作會移除此瀏覽器儲存的所有單人競賽成績，且無法復原。',
        () => {
          localStorage.removeItem(LEADERBOARD_KEY);
          renderLeaderboard();
          showToast('已清除所有本機榮譽榜紀錄');
        }
      );
    });
    $('#confirmCancelBtn').addEventListener('click', closeConfirmModal);
    $('#confirmOkBtn').addEventListener('click', () => {
      const cb = confirmCallback;
      closeConfirmModal();
      if (typeof cb === 'function') cb();
    });
    $('#confirmModal').addEventListener('click', (e) => {
      if (e.target === $('#confirmModal')) closeConfirmModal();
    });

    // Student Login Modal bindings
    $('#studentLoginBtn').addEventListener('click', openLoginModal);
    $('#loginCloseBtn').addEventListener('click', closeLoginModal);
    $('#loginCancelBtn').addEventListener('click', closeLoginModal);
    $('#loginModal').addEventListener('click', (e) => {
      if (e.target === $('#loginModal')) closeLoginModal();
    });
    $$('#loginGradeSelector .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#loginGradeSelector .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.loginGrade = btn.dataset.grade;
      });
    });
    $('#loginForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const ok = loginStudent(
        state.loginGrade,
        $('#loginClassInput').value,
        $('#loginSeatInput').value,
        $('#loginNameInput').value
      );
      if (ok) closeLoginModal();
    });
    $('#logoutStudentBtn').addEventListener('click', () => {
      logoutStudent();
      closeLoginModal();
    });

    // Teacher Dashboard bindings
    $$('#teacherGradeTabs .grade-tab-card').forEach(btn => {
      btn.addEventListener('click', () => {
        state.teacher.grade = btn.dataset.grade;
        state.teacher.className = 'all';
        renderTeacherDashboard();
      });
    });
    $$('#teacherGradeFilter .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#teacherGradeFilter .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.teacher.grade = btn.dataset.grade;
        state.teacher.className = 'all';
        renderTeacherDashboard();
      });
    });

    // Student Progress View bindings
    $('#progressLoginBtn').addEventListener('click', openLoginModal);
    $('#progSwitchBtn').addEventListener('click', openLoginModal);
    $('#progSyncBtn').addEventListener('click', async () => {
      if (!state.cloudUrl) {
        showToast('尚未設定雲端同步網址，目前顯示本機紀錄');
        return;
      }
      await cloudFetchAll(false);
      renderProgressView();
    });
    $('#progPracticeWeakBtn').addEventListener('click', () => {
      const stu = getCurrentStudent();
      if (!stu) return;
      const weak = getStudentWeakEntries(stu).slice(0, 20);
      if (weak.length === 0) {
        showToast('目前沒有待加強單字');
        return;
      }
      state.config.gameMode = 'solo';
      startGame(weak, { isRetryWrong: true });
    });

    // Cross-Tablet Online PK bindings
    $$('#pkGradeSelector .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#pkGradeSelector .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.pk.grade = btn.dataset.grade;
      });
    });
    $$('#pkContentSelector .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#pkContentSelector .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.pk.contentType = btn.dataset.type;
      });
    });
    $('#pkCreateRoomBtn').addEventListener('click', createPkRoom);
    $('#pkJoinRoomBtn').addEventListener('click', joinPkRoom);
    $('#pkStartBattleBtn').addEventListener('click', hostStartPkBattle);
    $('#pkLeaveRoomBtn').addEventListener('click', leavePkRoom);
    $('#pkCopyLinkBtn').addEventListener('click', async () => {
      if (!state.pk.code) return;
      const base = `${window.location.origin}${window.location.pathname}`;
      const inviteUrl = `${base}?pk=${encodeURIComponent(state.pk.code)}${state.cloudUrl ? `&sync=${encodeURIComponent(state.cloudUrl)}` : ''}`;
      try {
        await navigator.clipboard.writeText(inviteUrl);
        showToast(`已複製房間 #${state.pk.code} 邀請連結！`);
      } catch {
        showToast('複製失敗，請直接告知對手房號：' + state.pk.code);
      }
    });
    $('#teacherClassFilter').addEventListener('change', (e) => {
      state.teacher.className = e.target.value;
      renderTeacherDashboard();
    });
    $('#teacherSearch').addEventListener('input', (e) => {
      state.teacher.search = e.target.value;
      renderTeacherDashboard();
    });
    $('#exportCsvBtn').addEventListener('click', exportStudentsCsv);
    $('#exportJsonBtn').addEventListener('click', exportStudentsJson);
    $('#importJsonInput').addEventListener('change', (e) => {
      importStudentsJson(e.target.files[0]);
      e.target.value = '';
    });
    $('#detailCloseBtn').addEventListener('click', closeStudentDetailModal);
    $('#studentDetailModal').addEventListener('click', (e) => {
      if (e.target === $('#studentDetailModal')) closeStudentDetailModal();
    });

    // Teacher Password Gate bindings
    $('#teacherAuthForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = ($('#teacherPwdInput').value || '').trim();
      if (input === TEACHER_PASSCODE) {
        try { sessionStorage.setItem(TEACHER_UNLOCK_KEY, '1'); } catch {}
        closeTeacherAuthModal();
        switchView('teacher');
        showToast('已解鎖教師後台');
      } else {
        $('#teacherPwdError').hidden = false;
        $('#teacherPwdInput').select();
      }
    });
    $('#teacherAuthCancelBtn').addEventListener('click', closeTeacherAuthModal);
    $('#teacherAuthModal').addEventListener('click', (e) => {
      if (e.target === $('#teacherAuthModal')) closeTeacherAuthModal();
    });
    $('#lockTeacherBtn').addEventListener('click', () => {
      try { sessionStorage.removeItem(TEACHER_UNLOCK_KEY); } catch {}
      stopCloudAutoRefresh();
      switchView('setup');
      showToast('已鎖定教師後台');
    });

    // Cloud Sync bindings
    $('#cloudSaveBtn').addEventListener('click', async () => {
      const url = ($('#cloudUrlInput').value || '').trim();
      if (!isValidCloudUrl(url)) {
        showToast('請貼上正確的 Google Apps Script 網址（https://script.google.com/macros/s/.../exec）', true);
        return;
      }
      updateCloudStatusUI('syncing', '測試連線中...');
      try {
        const ok = await cloudPing(url);
        if (!ok) throw new Error('ping_failed');
        state.cloudUrl = url;
        localStorage.setItem(CLOUD_URL_KEY, url);
        updateCloudStatusUI('online', '雲端已連線');
        showToast('雲端連線成功，正在同步全班成績');
        await cloudFetchAll(true);
      } catch {
        updateCloudStatusUI('error', '連線失敗');
        showToast('連線失敗：請確認 Apps Script 部署權限已設為「所有人」', true);
      }
    });
    $('#cloudRefreshBtn').addEventListener('click', () => cloudFetchAll(false));
    $('#cloudClearBtn').addEventListener('click', () => {
      stopCloudAutoRefresh();
      state.cloudUrl = '';
      localStorage.removeItem(CLOUD_URL_KEY);
      $('#cloudAutoRefreshChk').checked = false;
      $('#cloudUrlInput').value = '';
      updateCloudStatusUI('offline');
      showToast('已中斷雲端同步，切換為僅本機模式');
    });
    $('#cloudAutoRefreshChk').addEventListener('change', (e) => {
      if (e.target.checked) {
        startCloudAutoRefresh();
        showToast('已開啟每 30 秒自動更新全班成績');
      } else {
        stopCloudAutoRefresh();
        showToast('已關閉自動更新');
      }
    });
    $('#copyStudentLinkBtn').addEventListener('click', async () => {
      if (!state.cloudUrl) return;
      const base = `${window.location.origin}${window.location.pathname}`;
      const shareUrl = `${base}?sync=${encodeURIComponent(state.cloudUrl)}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('已複製學生專用連結！貼到 LINE 或 Classroom 即可自動連線');
      } catch {
        showToast('複製失敗，請手動分享網址');
      }
    });
  }

  // Init
  initCloudUrl();
  const savedStudentId = localStorage.getItem(CURRENT_STUDENT_KEY);
  if (savedStudentId && getStudentsStore()[savedStudentId]) {
    state.currentStudentId = savedStudentId;
  }
  bindEvents();
  updateStudentPillUI();
  updateSetupUI();

  // Auto-open PK room join when opening an invite link (?pk=XXXX)
  try {
    const pkParam = new URLSearchParams(window.location.search).get('pk');
    if (pkParam && /^\d{4}$/.test(pkParam)) {
      $('#pkJoinCodeInput').value = pkParam;
      switchView('pk');
    }
  } catch {}
})();
