(function () {
  const FIREBASE_PROJECT_ID = 'sbcps-math-db';
  const FIREBASE_API_KEY = 'AIzaSyC-d8-p8D2m3opTP8zE-spbcP87QDLmzM8';

  const BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
  const isSchoolMode = new URLSearchParams(window.location.search).get('mode') === 'school';

  let config = { containerId: '', quizId: '', quizTitle: '' };
  let startTime = null;
  let records = [];
  let verifiedStudent = null;

  async function init(options) {
    config = { ...config, ...options };
    if (!isSchoolMode) return; // 公開版直接結束，不顯示表單也不連線

    const container = document.getElementById(config.containerId);
    if (!container) return;

    container.innerHTML = `
      <div style="margin-top:20px; padding:20px; border:2px solid #e2e8f0; border-radius:12px; background:#f8fafc; font-family:system-ui,sans-serif; text-align:left;">
        <h3 style="margin:0 0 12px 0; color:#1e293b;">📝 提交校內答題紀錄</h3>
        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
          <label>班別：
            <select id="qt-class" style="padding:6px 10px; border-radius:6px; border:1px solid #cbd5e1;">
              <option value="">載入班別中...</option>
            </select>
          </label>
          <label>學號：
            <input type="number" id="qt-no" min="1" max="60" placeholder="例如：1" style="width:80px; padding:6px 10px; border-radius:6px; border:1px solid #cbd5e1;">
          </label>
          <button type="button" id="qt-verify-btn" style="padding:7px 14px; background:#2563eb; color:#fff; border:none; border-radius:6px; cursor:pointer;">核對姓名</button>
        </div>

        <div id="qt-confirm-box" style="display:none; margin-top:14px; padding:12px; background:#ecfdf5; border:1px solid #10b981; border-radius:8px;">
          <p style="margin:0 0 10px 0;">請核對你的姓名：<strong id="qt-student-name" style="font-size:1.2em; color:#047857;"></strong></p>
          <button type="button" id="qt-submit-btn" style="padding:8px 16px; background:#059669; color:#fff; border:none; border-radius:6px; cursor:pointer;">姓名無誤，傳送成績</button>
        </div>
        <p id="qt-status" style="margin:10px 0 0 0; font-weight:bold;"></p>
      </div>
    `;

    bindEvents();
    await loadClasses();
  }

  async function loadClasses() {
    const select = document.getElementById('qt-class');
    try {
      const res = await fetch(`${BASE_URL}/meta/classes?key=${AIzaSyC-d8-p8D2m3opTP8zE-spbcP87QDLmzM8}`);
      if (!res.ok) throw new Error('Load failed');
      const data = await res.json();
      const values = data.fields?.list?.arrayValue?.values || [];
      const classes = values.map(v => v.stringValue);

      select.innerHTML = '<option value="">請選擇班別</option>' +
        classes.map(c => `<option value="${c}">${c}</option>`).join('');
    } catch {
      select.innerHTML = '<option value="">尚未匯入班別名單</option>';
    }
  }

  function bindEvents() {
    document.getElementById('qt-verify-btn').addEventListener('click', async () => {
      const className = document.getElementById('qt-class').value;
      const rawNo = document.getElementById('qt-no').value.trim();
      const status = document.getElementById('qt-status');
      const confirmBox = document.getElementById('qt-confirm-box');

      if (!className || !rawNo) {
        status.style.color = '#dc2626';
        status.textContent = '請先選擇班別並輸入學號。';
        return;
      }

      const normalizedNo = String(Number(rawNo));
      const docId = `${className}_${normalizedNo}`;

      status.style.color = '#475569';
      status.textContent = '正在核對名單...';
      confirmBox.style.display = 'none';
      verifiedStudent = null;

      try {
        const res = await fetch(`${BASE_URL}/students/${encodeURIComponent(docId)}?key=${AIzaSyC-d8-p8D2m3opTP8zE-spbcP87QDLmzM8}`);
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

    document.getElementById('qt-submit-btn').addEventListener('click', async () => {
      if (!verifiedStudent) return;
      const btn = document.getElementById('qt-submit-btn');
      const status = document.getElementById('qt-status');
      btn.disabled = true;
      btn.textContent = '傳送中...';

      const durationSeconds = startTime ? Math.round((Date.now() - startTime) / 1000) : 0;
      const correctCount = records.filter(r => r.isCorrect).length;
      const totalQuestions = records.length;
      const wrongQuestions = records.filter(r => !r.isCorrect).map(r => `第${r.qNo}題`).join(', ') || '全對';
      const details = records.map(r => `Q${r.qNo}[${r.question}]:答${r.userAns}(${r.isCorrect ? '✓' : '✗'})`).join(' | ');

      const payload = {
        fields: {
          created_at: { timestampValue: new Date().toISOString() },
          quiz_id: { stringValue: String(config.quizId) },
          quiz_title: { stringValue: String(config.quizTitle) },
          class_name: { stringValue: verifiedStudent.className },
          student_no: { stringValue: verifiedStudent.studentNo },
          student_name: { stringValue: verifiedStudent.studentName },
          correct_count: { integerValue: String(correctCount) },
          total_questions: { integerValue: String(totalQuestions) },
          duration_seconds: { integerValue: String(durationSeconds) },
          wrong_questions: { stringValue: wrongQuestions },
          details: { stringValue: details }
        }
      };

      try {
        const res = await fetch(`${BASE_URL}/quiz_records?key=${AIzaSyC-d8-p8D2m3opTP8zE-spbcP87QDLmzM8}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (!res.ok) throw new Error('Submit failed');

        status.style.color = '#047857';
        status.textContent = '✅ 成績已成功傳送！';
        btn.textContent = '已傳送';
      } catch {
        status.style.color = '#dc2626';
        status.textContent = '❌ 傳送失敗，請再試一次。';
        btn.disabled = false;
        btn.textContent = '姓名無誤，傳送成績';
      }
    });
  }

  window.QuizTracker = {
    init,
    start() {
      if (!isSchoolMode) return;
      startTime = Date.now();
      records = [];
      verifiedStudent = null;
      const box = document.getElementById('qt-confirm-box');
      const status = document.getElementById('qt-status');
      const btn = document.getElementById('qt-submit-btn');
      if (box) box.style.display = 'none';
      if (status) status.textContent = '';
      if (btn) { btn.disabled = false; btn.textContent = '姓名無誤，傳送成績'; }
    },
    record(qNo, questionText, userAns, isCorrect) {
      if (!isSchoolMode) return;
      records.push({ qNo, question: questionText, userAns, isCorrect });
    }
  };
})();
