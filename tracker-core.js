(function () {
  const SDK_BASE = window.__QuizTrackerBase || 'https://mathteacher1618.github.io/quiz-sdk';

  // 解析網址參數：支援 ?mode=school (相容 school_0) 以及 ?mode=school_0 至 ?mode=school_1023
  function resolveSchoolKey() {
    const mode = (new URLSearchParams(window.location.search).get('mode') || '').trim();
    if (mode === 'school') return 'school_0';
    const match = /^school_(\d+)$/.exec(mode);
    if (!match) return null;
    const num = Number(match[1]);
    if (num >= 0 && num <= 1023) return `school_${num}`;
    return null;
  }

  const schoolKey = resolveSchoolKey();
  const isSchoolMode = Boolean(schoolKey);

  let firebaseConfig = null; // { schoolName, projectId, apiKey }
  let baseUrl = '';
  let configPromise = null;

  let config = { containerId: 'quiz-submit-box', quizId: '', quizTitle: '' };
  let startTime = null;
  let endTime = null;
  let sessionId = null;
  let hasSubmitted = false;
  let recordMap = new Map(); // 以 qNo 去重，確保每題只記錄一次
  let verifiedStudent = null;
  let uiReady = false;

  function generateSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `sess_${window.crypto.randomUUID()}`;
    }
    return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function normalizeLevel(raw) {
    if (raw === undefined || raw === null || raw === '') return 'none';
    const s = String(raw).trim().toLowerCase();
    if (['easy', 'basic', '1', '初階', '基礎', '簡單', '低階'].includes(s)) return 'easy';
    if (['medium', 'med', 'mid', '2', '中階', '標準', '一般'].includes(s)) return 'medium';
    if (['hard', 'high', 'star', 'special', 'challenge', '3', '高階', '星級', '特階', '挑戰'].includes(s)) return 'hard';
    return 'none';
  }

  function getSessionStorageKey(sid) {
    return `qt_submitted_${schoolKey}_${sid}`;
  }

  function markSessionSubmitted(sid, studentInfo) {
    hasSubmitted = true;
    try {
      sessionStorage.setItem(getSessionStorageKey(sid), JSON.stringify(studentInfo || {}));
    } catch (_) {}
  }

  function isSessionSubmitted(sid) {
    if (!sid) return false;
    try {
      return Boolean(sessionStorage.getItem(getSessionStorageKey(sid)));
    } catch (_) {
      return false;
    }
  }

  async function loadSchoolConfig() {
    if (!isSchoolMode) return null;
    if (configPromise) return configPromise;

    configPromise = (async () => {
      // 每分鐘更新一次快取參數，確保新學校設定檔快速生效
      const cacheBust = Math.floor(Date.now() / 60000);
      const res = await fetch(`${SDK_BASE}/schools/${schoolKey}.json?t=${cacheBust}`);
      if (!res.ok) throw new Error(`找不到學校設定檔 (${schoolKey})`);
      const data = await res.json();
      if (!data.projectId || !data.apiKey) throw new Error('學校設定檔缺少必要欄位');
      firebaseConfig = data;
      baseUrl = `https://firestore.googleapis.com/v1/projects/${data.projectId}/databases/(default)/documents`;
      return data;
    })();

    return configPromise;
  }

  function ensureSession() {
    if (!sessionId) {
      sessionId = generateSessionId();
    }
    if (!startTime) {
      startTime = Date.now();
    }
  }

  function renderUI() {
    const container = document.getElementById(config.containerId);
    if (!container) return;

    const schoolLabel = firebaseConfig?.schoolName
      ? `<span style="font-size:0.85em; font-weight:normal; color:#475569; margin-left:8px;">(${firebaseConfig.schoolName})</span>`
      : '';

    container.innerHTML = `
      <div id="qt-wrapper" style="margin-top:20px; padding:20px; border:2px solid #e2e8f0; border-radius:12px; background:#f8fafc; font-family:system-ui,sans-serif; text-align:left;">
        <h3 style="margin:0 0 12px 0; color:#1e293b;">📝 提交校內答題紀錄${schoolLabel}</h3>

        <div id="qt-form-area">
          <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
            <label>班別：
              <select id="qt-class" style="padding:6px 10px; border-radius:6px; border:1px solid #cbd5e1;">
                <option value="">載入班別中...</option>
              </select>
            </label>
            <label>學號：
              <input type="number" id="qt-no" min="1" max="60" placeholder="例如：1" style="width:85px; padding:6px 10px; border-radius:6px; border:1px solid #cbd5e1;">
            </label>
            <button type="button" id="qt-verify-btn" style="padding:7px 14px; background:#2563eb; color:#fff; border:none; border-radius:6px; cursor:pointer;">核對姓名</button>
          </div>

          <div id="qt-confirm-box" style="display:none; margin-top:14px; padding:12px; background:#ecfdf5; border:1px solid #10b981; border-radius:8px;">
            <p style="margin:0 0 10px 0;">請核對你的姓名：<strong id="qt-student-name" style="font-size:1.2em; color:#047857;"></strong></p>
            <p style="margin:0 0 10px 0; font-size:0.88em; color:#065f46;">⚠️ 提示：每份作答報告只能提交一次，提交後將無法更改姓名或再次傳送。</p>
            <button type="button" id="qt-submit-btn" style="padding:8px 16px; background:#059669; color:#fff; border:none; border-radius:6px; cursor:pointer;">姓名無誤，傳送成績</button>
          </div>
        </div>

        <div id="qt-locked-banner" style="display:none; padding:12px 14px; background:#ecfdf5; border:1px solid #10b981; border-radius:8px; color:#065f46; line-height:1.6;"></div>
        <p id="qt-status" style="margin:10px 0 0 0; font-weight:bold;"></p>
      </div>
    `;

    uiReady = true;
    bindEvents();
  }

  function showLockedState(messageHtml) {
    const formArea = document.getElementById('qt-form-area');
    const lockedBanner = document.getElementById('qt-locked-banner');
    const status = document.getElementById('qt-status');
    if (formArea) formArea.style.display = 'none';
    if (lockedBanner) {
      lockedBanner.innerHTML = messageHtml;
      lockedBanner.style.display = 'block';
    }
    if (status) status.textContent = '';
  }

  function resetUIForNewSession() {
    const formArea = document.getElementById('qt-form-area');
    const lockedBanner = document.getElementById('qt-locked-banner');
    const confirmBox = document.getElementById('qt-confirm-box');
    const status = document.getElementById('qt-status');
    const submitBtn = document.getElementById('qt-submit-btn');
    const verifyBtn = document.getElementById('qt-verify-btn');
    const classSel = document.getElementById('qt-class');
    const noInput = document.getElementById('qt-no');

    if (formArea) formArea.style.display = 'block';
    if (lockedBanner) lockedBanner.style.display = 'none';
    if (confirmBox) confirmBox.style.display = 'none';
    if (status) status.textContent = '';
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = '姓名無誤，傳送成績';
    }
    if (verifyBtn) verifyBtn.disabled = false;
    if (classSel) classSel.disabled = false;
    if (noInput) noInput.disabled = false;
  }

  async function loadClasses() {
    const select = document.getElementById('qt-class');
    if (!select || !baseUrl) return;
    try {
      const res = await fetch(`${baseUrl}/meta/classes?key=${firebaseConfig.apiKey}`);
      if (!res.ok) throw new Error('Load failed');
      const data = await res.json();
      const values = data.fields?.list?.arrayValue?.values || [];
      const classes = values.map(v => v.stringValue).filter(Boolean);

      select.innerHTML = '<option value="">請選擇班別</option>' +
        classes.map(c => `<option value="${c}">${c}</option>`).join('');
    } catch {
      select.innerHTML = '<option value="">尚未匯入班別名單</option>';
    }
  }

  function computeStats() {
    const list = Array.from(recordMap.values());
    const stats = {
      correctCount: 0,
      totalQuestions: list.length,
      easyCorrect: 0,
      easyTotal: 0,
      mediumCorrect: 0,
      mediumTotal: 0,
      hardCorrect: 0,
      hardTotal: 0
    };

    for (const r of list) {
      if (r.isCorrect) stats.correctCount++;
      if (r.level === 'easy') {
        stats.easyTotal++;
        if (r.isCorrect) stats.easyCorrect++;
      } else if (r.level === 'medium') {
        stats.mediumTotal++;
        if (r.isCorrect) stats.mediumCorrect++;
      } else if (r.level === 'hard') {
        stats.hardTotal++;
        if (r.isCorrect) stats.hardCorrect++;
      }
    }
    return stats;
  }

  function bindEvents() {
    const verifyBtn = document.getElementById('qt-verify-btn');
    const submitBtn = document.getElementById('qt-submit-btn');
    const classSel = document.getElementById('qt-class');
    const noInput = document.getElementById('qt-no');

    // 修改班別或學號時，清除先前的核對狀態
    const clearVerify = () => {
      verifiedStudent = null;
      const confirmBox = document.getElementById('qt-confirm-box');
      if (confirmBox) confirmBox.style.display = 'none';
    };
    classSel?.addEventListener('change', clearVerify);
    noInput?.addEventListener('input', clearVerify);

    verifyBtn?.addEventListener('click', async () => {
      if (hasSubmitted || isSessionSubmitted(sessionId)) {
        showLockedState('✅ 這份作答報告已經提交過，無法再次核對或提交。如需重新提交，請點擊「我想再試」重新作答。');
        return;
      }

      const className = classSel.value;
      const rawNo = noInput.value.trim();
      const status = document.getElementById('qt-status');
      const confirmBox = document.getElementById('qt-confirm-box');

      if (!className || !rawNo) {
        status.style.color = '#dc2626';
        status.textContent = '請先選擇班別並輸入學號。';
        return;
      }

      const normalizedNo = String(Number.isNaN(Number(rawNo)) ? rawNo : Number(rawNo));
      const docId = `${className}_${normalizedNo}`;

      status.style.color = '#475569';
      status.textContent = '正在核對名單...';
      confirmBox.style.display = 'none';
      verifiedStudent = null;

      try {
        const res = await fetch(`${baseUrl}/students/${encodeURIComponent(docId)}?key=${firebaseConfig.apiKey}`);
        if (res.status === 404) {
          status.style.color = '#dc2626';
          status.textContent = '找不到此學號，請檢查班別與學號是否正確。';
          return;
        }
        if (!res.ok) throw new Error('Lookup error');

        const data = await res.json();
        const name = data.fields?.name?.stringValue;

        if (name) {
          verifiedStudent = { className, studentNo: normalizedNo, studentName: name };
          document.getElementById('qt-student-name').textContent = name;
          confirmBox.style.display = 'block';
          status.textContent = '';
        } else {
          status.style.color = '#dc2626';
          status.textContent = '找不到對應姓名，請聯絡老師。';
        }
      } catch {
        status.style.color = '#dc2626';
        status.textContent = '連線失敗，請檢查網絡後再試。';
      }
    });

    submitBtn?.addEventListener('click', async () => {
      if (!verifiedStudent) return;
      ensureSession();

      if (hasSubmitted || isSessionSubmitted(sessionId)) {
        showLockedState('✅ 這份作答報告已經提交過，不能重複提交。請點擊「我想再試」重新作答。');
        return;
      }

      const status = document.getElementById('qt-status');
      const stats = computeStats();
      if (stats.totalQuestions === 0) {
        status.style.color = '#dc2626';
        status.textContent = '尚未偵測到作答題目，請先完成練習後再提交。';
        return;
      }

      // 立即鎖定所有控制項，防止連點或中途竄改
      submitBtn.disabled = true;
      verifyBtn.disabled = true;
      classSel.disabled = true;
      noInput.disabled = true;
      submitBtn.textContent = '傳送中...';

      const finishTs = endTime || Date.now();
      const durationSeconds = startTime ? Math.max(0, Math.round((finishTs - startTime) / 1000)) : 0;

      const payload = {
        fields: {
          created_at: { timestampValue: new Date().toISOString() },
          quiz_id: { stringValue: String(config.quizId || '') },
          quiz_title: { stringValue: String(config.quizTitle || '') },
          class_name: { stringValue: verifiedStudent.className },
          student_no: { stringValue: verifiedStudent.studentNo },
          student_name: { stringValue: verifiedStudent.studentName },
          correct_count: { integerValue: String(stats.correctCount) },
          total_questions: { integerValue: String(stats.totalQuestions) },
          easy_correct: { integerValue: String(stats.easyCorrect) },
          easy_total: { integerValue: String(stats.easyTotal) },
          medium_correct: { integerValue: String(stats.mediumCorrect) },
          medium_total: { integerValue: String(stats.mediumTotal) },
          hard_correct: { integerValue: String(stats.hardCorrect) },
          hard_total: { integerValue: String(stats.hardTotal) },
          duration_seconds: { integerValue: String(durationSeconds) }
        }
      };

      try {
        // 關鍵：指定 documentId=sessionId，若重複送出 Firestore 會直接回傳 409/403
        const url = `${baseUrl}/quiz_records?documentId=${encodeURIComponent(sessionId)}&key=${firebaseConfig.apiKey}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (res.status === 409 || res.status === 403) {
          markSessionSubmitted(sessionId, verifiedStudent);
          showLockedState('⚠️ 這份作答報告已經提交過，系統已阻止重複提交。如需再次提交，請點擊「我想再試」重新作答。');
          return;
        }

        if (!res.ok) throw new Error('Submit failed');

        markSessionSubmitted(sessionId, verifiedStudent);
        showLockedState(
          `✅ <strong>成績已成功傳送！</strong><br>` +
          `學生：${verifiedStudent.className} (${verifiedStudent.studentNo}) ${verifiedStudent.studentName}<br>` +
          `<span style="font-size:0.88em;">此報告已鎖定，不能重複提交或改以他人名義提交。如需再交，請重新練習。</span>`
        );
      } catch {
        status.style.color = '#dc2626';
        status.textContent = '❌ 傳送失敗，請檢查網絡後再試一次。';
        submitBtn.disabled = false;
        verifyBtn.disabled = false;
        classSel.disabled = false;
        noInput.disabled = false;
        submitBtn.textContent = '姓名無誤，傳送成績';
      }
    });
  }

  async function init(options) {
    try {
      config = { ...config, ...(options || {}) };
      if (!isSchoolMode) return;

      await loadSchoolConfig();
      renderUI();
      await loadClasses();
    } catch (err) {
      const container = document.getElementById(config.containerId);
      if (container) {
        container.innerHTML = `<div style="margin-top:16px; padding:12px; background:#fef2f2; border:1px solid #fecaca; border-radius:8px; color:#991b1b; font-size:14px;">⚠️ 校內成績系統載入失敗：${err.message}</div>`;
      }
      console.error('[QuizTracker] init error:', err);
    }
  }

  function start(customStartTs) {
    try {
      if (!isSchoolMode) return;
      startTime = customStartTs || Date.now();
      endTime = null;
      sessionId = generateSessionId();
      hasSubmitted = false;
      recordMap.clear();
      verifiedStudent = null;
      if (uiReady) resetUIForNewSession();
    } catch (e) {
      console.error('[QuizTracker] start error:', e);
    }
  }

  // 同時支援：
  // 1) 新版 5 參數: record(qNo, questionText, userAns, isCorrect, level)
  // 2) 舊版 4 參數: record(qNo, questionText, userAns, isCorrect)
  // 3) 物件參數:    record({ qNo, isCorrect, level })
  function record(arg1, arg2, arg3, arg4, arg5) {
    try {
      if (!isSchoolMode) return;
      ensureSession();

      let qNo, isCorrect, levelRaw;
      if (arg1 && typeof arg1 === 'object') {
        qNo = arg1.qNo ?? (recordMap.size + 1);
        isCorrect = Boolean(arg1.isCorrect);
        levelRaw = arg1.level ?? arg1.difficulty ?? '';
      } else {
        qNo = arg1;
        isCorrect = Boolean(arg4);
        levelRaw = arg5;
      }

      const key = String(qNo);
      // 同一題號只記第一次作答，避免重複累計
      if (recordMap.has(key)) return;

      recordMap.set(key, {
        qNo: key,
        isCorrect,
        level: normalizeLevel(levelRaw)
      });
    } catch (e) {
      console.error('[QuizTracker] record error:', e);
    }
  }

  // 選用：在顯示報告 (showReport) 時呼叫，精準鎖定完成用時（不計入填寫學號的時間）
  function finish(customEndTs) {
    try {
      if (!isSchoolMode) return;
      if (!endTime) endTime = customEndTs || Date.now();
    } catch (e) {
      console.error('[QuizTracker] finish error:', e);
    }
  }

  const realAPI = { init, start, record, finish };
  window.QuizTracker = realAPI;

  // 依序回放載入前暫存的呼叫
  const pending = window.__QuizTrackerQueue || [];
  for (const item of pending) {
    if (item.method === 'start') realAPI.start(item.ts);
    else if (item.method === 'finish') realAPI.finish(item.ts);
    else if (typeof realAPI[item.method] === 'function') realAPI[item.method](...item.args);
  }
  window.__QuizTrackerQueue = [];
})();