// 우리 반 마니또 — 웹앱
// 선생님: 구글 로그인 → 내 반 만들기·관리
// 학생: 입장 코드 → 이름 + 비밀번호 → 내 마니또, 오늘의 미션, 이번 주 미션
import { firebaseConfig } from './firebase-config.js';
const appUrl = () => location.origin + location.pathname.replace(/index.html$/, '');

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const app = document.getElementById('app');

const DEFAULT_DAILY = [
  '자리 주변 청소 도와주기', '칭찬하는 말 하기(장점)', '짧은 편지 쓰기', '응원의 한 마디 건네기',
  '명언이나 좋은 말 적어 주기(포스트잇)', '좋은 노래 추천해 주기(포스트잇)', '1인 1역 도와주기',
  '마주치면 웃어 주기', '어제 무슨 일 했는지 물어보기', '주제 대화 나누기(좋아하는 영화, 음식, 아이돌 등)',
  '놀이 시간에 양보하기', '감사 인사하기', '책상 닦아 주기', '웃게 해 주기', '호응해 주기',
  '쉬는 시간에 같이 놀자고 말하기', '준비물 챙겨 주거나 빌려주기', '친구 이름으로 삼행시 지어 주기(포스트잇)',
  '하이파이브 하기', '친구의 이야기 끝까지 들어 주기',
];
const DEFAULT_WEEKLY = [
  '아침에 이름 부르며 반갑게 인사하기', '점심시간 같이 보내기', '바르고 고운 말 사용하기',
  '복주머니 접어 주기', '사진 같이 찍기(핸드폰이 없으면 선생님께 부탁)',
];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외
const STU_KEY = 'mn-student';
const SCHOOL_KEY = 'mn-school';
const LAST_ROOM = 'mn-last-room'; // 이 기기에서 마지막으로 들어간 반 (탭을 그냥 닫았을 때 접속 기록 정리용) // 선생님 기기에 학교 이름 기억 (다음 반 만들 때 미리 채움)

let A, F, auth, db; // Firebase 모듈과 인스턴스
let revealTimer = null;
let revealFails = 0, revealLock = 0; // 마니또 보기 비밀번호 틀린 횟수
let stampFlash = null;
let mnTimer = null;
// 선생님 칭찬 스티커 4종: 마니또 역할을 꾸준히 해낸 친구를 칭찬해요
const STICKERS = [
  { id: 'effort', label: '꾸준한 마니또', desc: '매일 빠짐없이 마니또를 챙겼어요', img: 'rimi' },
  { id: 'mission', label: '미션 완수', desc: '마니또 미션을 끝까지 해냈어요', img: 'friends' },
  { id: 'heart', label: '다정한 마니또', desc: '따뜻한 마음으로 마니또를 도왔어요', img: 'oli' },
  { id: 'best', label: '최고의 마니또', desc: '모두가 본받고 싶은 마니또예요', img: 'bani' },
];
const STICKER = Object.fromEntries(STICKERS.map(s => [s.id, s]));
const stickerHtml = (kind, size = '') => {
  const s = STICKER[kind];
  return s ? `<span class="sticker ${kind} ${size}"><img src="img/${s.img}.webp" alt=""></span>` : '';
}; // 선생님 화면: 마니또 이름 다시 가리기
// 선생님 화면에서 마니또 이름은 평소에 ●●●로 가려 둠 ("마니또 보기"를 누르면 보임)
// 가려진 이름(●●●)은 선생님이 하나씩 눌러서 볼 수도 있어요
const mnSpan = v => `<button type="button" class="mn-mask pin-hidden" data-mn="${esc(v)}" aria-pressed="false" title="눌러서 보기 / 다시 가리기">●●●</button>`;
const setMask = (el, on) => { el.textContent = on ? el.dataset.mn : '●●●'; el.classList.toggle('pin-hidden', !on); el.setAttribute('aria-pressed', String(on)); };
function applyMn() {
  const on = document.getElementById('showMn')?.getAttribute('aria-pressed') === 'true';
  document.querySelectorAll('[data-mn]').forEach(el => setMask(el, on));
}
document.addEventListener('click', e => {
  const el = e.target.closest && e.target.closest('.mn-mask');
  if (el) setMask(el, el.getAttribute('aria-pressed') !== 'true');
}); // 방금 도장을 받은 날짜 (쾅! 효과)
const CHALLENGE_DAYS = [10, 15, 20];
const challengeOf = room => (CHALLENGE_DAYS.includes(room.challengeDays) ? room.challengeDays : 10);
let chatOff = null; // 열려 있는 메시지 실시간 연결 끊기
function stopChat() { if (chatOff) { chatOff(); chatOff = null; } }
const atMs = d => { const a = d.data({ serverTimestamps: 'estimate' }).at; return a ? a.toMillis() : Date.now(); };
const hm = ms => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
// 메시지방 두 개: target = 내가 챙기는 친구와, santa = 나를 챙겨 주는 마니또와
const CHAT = {
  target: { owner: ctx => ctx.stu.manito, mine: 'fromSanta', title: '내가 챙기는 친구에게', other: '친구', me: '나 (마니또)',
    hint: '친구에게는 내 이름 대신 <b>"너의 마니또"</b>로만 보여요. 말투로 들키지 않게 조심해요 🤫' },
  santa: { owner: ctx => ctx.name, mine: 'toSanta', title: '나를 챙겨 주는 마니또에게', other: '🎁 나의 마니또', me: '나',
    hint: '내 마니또가 누군지는 여기서도 보이지 않아요. 고마운 마음을 전해 봐요.' },
};
const chatCol = (ctx, mode) => F.collection(db, 'rooms', ctx.code, 'students', CHAT[mode].owner(ctx), 'chat');
let failCount = 0, lockUntil = 0;

/* ───────── 공통 도우미 ───────── */
// 저장한 내용을 이미 가진 자료에 합쳐요 (다시 불러오지 않으려고)
function mergeDeep(t, p) {
  for (const [k, v] of Object.entries(p)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && !v.toMillis) { t[k] = mergeDeep(t[k] && typeof t[k] === 'object' ? t[k] : {}, v); }
    else t[k] = v;
  }
  return t;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayKST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const md = d => { const p = String(d).split('-'); return p.length === 3 ? `${+p[1]}월 ${+p[2]}일` : d; };
const $ = id => document.getElementById(id);
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2000); }
function errText(e) {
  const c = e && e.code || '';
  if (c.includes('permission-denied')) return '권한이 없어요. 다시 로그인해 주세요.';
  if (c.includes('unavailable') || c.includes('network')) return '인터넷 연결을 확인해 주세요.';
  if (c.includes('popup-closed')) return '로그인 창이 닫혔어요. 다시 눌러 주세요.';
  if (c.includes('popup-blocked')) return '팝업이 막혔어요. 주소창 오른쪽의 팝업 차단 아이콘에서 허용해 주세요.';
  return (e && e.message) || String(e);
}
function setWide(on) { app.classList.toggle('wide', !!on); }
function randomCode() { let s = ''; const a = new Uint32Array(6); crypto.getRandomValues(a); a.forEach(n => { s += CODE_CHARS[n % CODE_CHARS.length]; }); return s; }
function weakPin(p) {
  const d = p.split('').map(Number);
  if (new Set(d).size <= 2) return true;
  const step = d.slice(1).map((x, i) => x - d[i]);
  if (step.every(x => x === 1) || step.every(x => x === -1)) return true;
  if (['2580', '1470', '3690', '1004', '1225', '1231'].includes(p)) return true;
  if (/^(19|20)\d\d$/.test(p)) return true;
  if (/^(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(p)) return true;
  return false;
}
function newPin(used) {
  const a = new Uint32Array(1);
  let p;
  do { crypto.getRandomValues(a); p = String(1000 + (a[0] % 9000)); } while (used.has(p) || weakPin(p));
  used.add(p);
  return p;
}
function cleanName(n) { return String(n).replace(/[\/\\]/g, '').trim(); }
const CH = (n, cls = '') => `<img class="char ${cls}" src="img/${n}.webp" alt="">`;
const LOADING = '<div class="center"><img src="img/bandi.webp" alt="">불러오는 중…</div>';
const RULES = [
  ['나를 밝히지 않아요.', '들키지 않는 게 포인트!'],
  ['정해진 미션을 해결하며 친구를 슬며시 도와줘요.', ''],
  ['돈이나 비싼 선물은 주지 않아요.', '마음을 담은 편지가 최고예요.'],
  ['다른 친구의 마니또를 알게 되어도 비밀을 꼭 지켜요.', ''],
];
const rulesHtml = () => `<div class="rules"><b>마니또 규칙</b><ol>
  ${RULES.map(([a, b]) => `<li>${a}${b ? ` ${b}` : ''}</li>`).join('')}</ol></div>`;

/* ───────── 입장 화면 (스플래시) ───────── */
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
function hideSplash() {
  const sp = $('splash');
  if (!sp || sp.classList.contains('out')) return;
  sp.classList.add('out');
  setTimeout(() => sp.remove(), 500);
  document.removeEventListener('keydown', hideSplash);
}
function startSplash() {
  const sp = $('splash');
  if (!sp) return;
  sp.onclick = hideSplash;                       // 눌러서 건너뛰기
  document.addEventListener('keydown', hideSplash); // 아무 키나 눌러도 건너뛰기
  setTimeout(hideSplash, REDUCE ? 700 : 2900);
}

/* ───────── 마니또 규칙 팝업 (오늘 더 이상 보지 않기) ───────── */
const RULES_KEY = 'mn-rules-hidden-day';
function showRulesPopup(after) {
  let hiddenDay = '';
  try { hiddenDay = localStorage.getItem(RULES_KEY) || ''; } catch (e) { /* 저장 못 해도 괜찮음 */ }
  if (hiddenDay === todayKST()) { if (after) after(); return; }
  const back = document.activeElement;
  const el = document.createElement('div');
  el.className = 'modal';
  el.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="rulesTitle">
      ${CH('rimi', 'wiggle')}
      <span class="tag">시작하기 전에 꼭!</span>
      <h2 class="modal-title" id="rulesTitle">마니또 규칙</h2>
      <ol class="big-rules">${RULES.map(([a, b], i) => `<li style="--i:${i}"><b>${i + 1}</b><span>${a}${b ? `<small>${b}</small>` : ''}</span></li>`).join('')}</ol>
      <div class="modal-actions">
        <button class="primary" id="rulesOk">알겠어요!</button>
        <button class="ghost small" id="rulesHide">오늘 더 이상 보지 않기</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  const ok = el.querySelector('#rulesOk'), hide = el.querySelector('#rulesHide');
  const close = hideToday => {
    if (hideToday) { try { localStorage.setItem(RULES_KEY, todayKST()); } catch (e) { /* 무시 */ } }
    document.removeEventListener('keydown', onKey);
    el.classList.add('out');                 // 아래로 쑥 내려가며 닫힘
    setTimeout(() => { el.remove(); if (after) after(); else if (back && back.focus) back.focus(); }, REDUCE ? 0 : 450);
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(false); }
    if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? hide : ok).focus(); } // 팝업 안에서만 이동
  };
  document.addEventListener('keydown', onKey);
  ok.onclick = () => close(false);
  hide.onclick = () => close(true);
  ok.focus();
}

/* ───────── 시작 ───────── */
async function boot() {
  startSplash();
  if (!firebaseConfig.projectId) {
    app.innerHTML = '<div class="msg">아직 Firebase 설정이 비어 있어요. firebase-config.js에 프로젝트 설정 값을 넣어 주세요.</div>';
    return;
  }
  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js'),
    ]);
    A = authMod; F = fsMod;
    const fb = appMod.initializeApp(firebaseConfig);
    auth = A.getAuth(fb);
    db = F.getFirestore(fb);
  } catch (e) {
    app.innerHTML = `<div class="msg">프로그램을 불러오지 못했어요. 인터넷 연결을 확인하고 새로 고침해 주세요.<br><small>${esc(errText(e))}</small></div>`;
    return;
  }
  const user = await new Promise(res => { const off = A.onAuthStateChanged(auth, u => { off(); res(u); }); });
  if (user && !user.isAnonymous) return teacherHome();
  const saved = JSON.parse(sessionStorage.getItem(STU_KEY) || 'null');
  if (user && user.isAnonymous && saved) {
    try {
      const s = await F.getDoc(F.doc(db, 'rooms', saved.code, 'sessions', user.uid));
      if (s.exists() && s.data().name === saved.name) return studentLoad(saved.code, saved.name);
    } catch (e) { /* 아래 첫 화면으로 */ }
  }
  // [나가기]를 누르지 않고 탭을 닫았던 경우: 앞 친구의 접속 기록을 지워서 다음 사람이 볼 수 없게 해요
  const last = localStorage.getItem(LAST_ROOM);
  if (user && user.isAnonymous && last && !saved) {
    localStorage.removeItem(LAST_ROOM);
    F.deleteDoc(F.doc(db, 'rooms', last, 'sessions', user.uid)).catch(() => {});
  }
  home();
}

function home() {
  setWide(false);
  app.innerHTML = `
    <div class="hero"><img src="img/friends.webp" alt="반이, 올이, 림이"><h1 style="justify-content:center;font-size:2rem">우리 반 마니또</h1>
      <p>몰래 챙기고, 따뜻하게 응원해요</p></div>
    <div class="big-choice">
      <button class="primary" id="goStudent"><img src="img/oli.webp" alt=""><span>학생으로 들어가기<small>선생님이 알려 준 입장 코드가 필요해요</small></span></button>
      <button class="ghost" id="goTeacher"><img class="pixel" src="img/bandi.webp" alt=""><span>선생님 로그인<small>구글 계정으로 내 반을 만들고 관리해요</small></span></button>
    </div>
    <footer class="credit">이동섭 제작</footer>`;
  $('goStudent').onclick = () => { studentCode(); showRulesPopup(() => $('code') && $('code').focus()); };
  $('goTeacher').onclick = () => teacherLogin();
}

/* ═════════════ 학생 ═════════════ */

async function ensureAnon() {
  if (auth.currentUser && auth.currentUser.isAnonymous) return auth.currentUser;
  if (auth.currentUser) await A.signOut(auth); // 이 기기에 선생님 계정이 로그인돼 있으면 먼저 나감
  // 방문증(익명 계정)은 기기마다 한 번만 받아서 계속 써요. 학교 인터넷 하나에서 1시간에 100장까지만 받을 수 있어서예요.
  // 누가 쓰는지는 "접속 기록"으로 정해지고, 나가기를 누르면 그 기록을 지워요.
  await A.setPersistence(auth, A.browserLocalPersistence);
  return (await A.signInAnonymously(auth)).user;
}

function studentCode(message) {
  setWide(false);
  app.innerHTML = `
    <header><h1>우리 반 마니또</h1><button class="ghost small" id="back">처음으로</button></header>
    <div class="card has-char lime">${CH('bani', 'wiggle')}
      <span class="tag lime">1단계 · 우리 반 입장</span>
      <p style="margin:4px 0 16px;font-weight:700;font-size:1.1rem">선생님이 알려 준 입장 코드를 넣어요.</p>
      <div id="err">${message ? `<div class="msg">${esc(message)}</div>` : ''}</div>
      <form id="f"><div class="field"><label for="code">입장 코드 (6자리)</label>
        <input type="text" id="code" class="code-input" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div>
        <button class="primary" id="btn">입장하기</button></form>
    </div>`;
  $('back').onclick = home;
  $('code').focus();
  $('f').onsubmit = async ev => {
    ev.preventDefault();
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 6) { $('err').innerHTML = '<div class="msg">입장 코드 6자리를 넣어 주세요.</div>'; return; }
    $('btn').disabled = true; $('btn').textContent = '확인하는 중…';
    try {
      await ensureAnon();
      const r = await F.getDoc(F.doc(db, 'rooms', code));
      if (!r.exists()) throw new Error('없는 입장 코드예요. 다시 확인해 주세요.');
      studentLogin(code, r.data());
    } catch (e) {
      $('btn').disabled = false; $('btn').textContent = '입장하기';
      $('err').innerHTML = `<div class="msg">${esc(errText(e))}</div>`;
    }
  };
}

function studentLogin(code, room, message) {
  const names = room.students || [];
  if (!names.length) { studentCode('선생님이 아직 학생 명단을 넣지 않았어요.'); return; }
  app.innerHTML = `
    <header><h1>${esc(room.name || '우리 반 마니또')}</h1><button class="ghost small" id="back">다른 반</button></header>
    <div class="card has-char coral">${CH('oli', 'wiggle')}
      <span class="tag">2단계 · 나 확인</span>
      <p style="margin:4px 0 16px;font-weight:700;font-size:1.1rem">이름을 고르고 쪽지의 비밀번호를 넣어요.</p>
      <div id="err">${message ? `<div class="msg">${esc(message)}</div>` : ''}</div>
      <form id="f">
        <div class="field"><label for="nm">내 이름</label><select id="nm" required><option value="">골라 주세요</option>
          ${names.map(n => `<option>${esc(n)}</option>`).join('')}</select></div>
        <div class="field"><label for="pin">비밀번호 (숫자 4자리)</label>
          <input type="password" id="pin" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" required></div>
        <button class="primary" id="btn">들어가기</button>
      </form>
      <p class="hint" style="margin:12px 0 0">🔒 비밀번호는 다른 친구에게 보여 주지 마세요.</p>
    </div>`;
  $('back').onclick = () => studentCode();
  $('f').onsubmit = async ev => {
    ev.preventDefault();
    const name = $('nm').value, pin = $('pin').value.trim();
    if (!name || !/^\d{4}$/.test(pin)) { $('err').innerHTML = '<div class="msg">이름을 고르고 비밀번호 4자리를 넣어 주세요.</div>'; return; }
    if (Date.now() < lockUntil) { $('err').innerHTML = `<div class="msg">잠시 뒤에 다시 해 주세요. (${Math.ceil((lockUntil - Date.now()) / 1000)}초)</div>`; return; }
    $('btn').disabled = true; $('btn').textContent = '확인하는 중…';
    try {
      const user = await ensureAnon();
      const ref = F.doc(db, 'rooms', code, 'sessions', user.uid);
      await F.deleteDoc(ref).catch(() => {}); // 이 기기의 예전 접속 기록 정리
      await F.setDoc(ref, { name, pin, at: F.serverTimestamp() }); // 비밀번호가 틀리면 서버가 거절
      failCount = 0;
      sessionStorage.setItem(STU_KEY, JSON.stringify({ code, name }));
      localStorage.setItem(LAST_ROOM, code);
      studentLoad(code, name);
    } catch (e) {
      $('btn').disabled = false; $('btn').textContent = '들어가기';
      $('pin').value = ''; $('pin').focus();
      if (String(e.code || '').includes('permission-denied')) {
        failCount++;
        if (failCount >= 5) { lockUntil = Date.now() + 60000; failCount = 0; }
        $('err').innerHTML = '<div class="msg">이름이나 비밀번호가 맞지 않아요.</div>';
      } else {
        $('err').innerHTML = `<div class="msg">${esc(errText(e))}</div>`;
      }
    }
  };
}

async function studentLoad(code, name) {
  stopChat();
  setWide(false);
  app.innerHTML = LOADING;
  try {
    const [r, s] = await Promise.all([
      F.getDoc(F.doc(db, 'rooms', code)),
      F.getDoc(F.doc(db, 'rooms', code, 'students', name)),
    ]);
    if (!r.exists()) throw new Error('반을 찾지 못했어요.');
    const ctx = { code, name, room: r.data(), stu: s.exists() ? s.data() : {} };
    if (!ctx.stu.manito) return ctx.room.assignMode === 'teacher' ? studentWait(ctx) : studentRegister(ctx);
    // 선생님이 보낸 메시지(반 전체 + 나에게)와 칭찬 스티커
    const opt = p => p.then(x => x.docs).catch(() => []);
    const [notices, mine, stks] = await Promise.all([
      opt(F.getDocs(F.collection(db, 'rooms', code, 'notices'))),
      opt(F.getDocs(F.collection(db, 'rooms', code, 'students', name, 'teacherMsgs'))),
      opt(F.getDocs(F.collection(db, 'rooms', code, 'students', name, 'stickers'))),
    ]);
    ctx.tmsgs = [...notices.map(d => ({ all: true, ms: atMs(d), ...d.data() })), ...mine.map(d => ({ all: false, ms: atMs(d), ...d.data() }))]
      .sort((a, b) => b.ms - a.ms);
    ctx.stickers = stks.map(d => ({ ms: atMs(d), ...d.data() })).filter(x => STICKER[x.kind]).sort((a, b) => a.ms - b.ms);
    studentMain(ctx);
  } catch (e) {
    // 선생님이 비밀번호를 바꿨거나 학생을 지웠으면 여기로 옴
    sessionStorage.removeItem(STU_KEY);
    studentCode(String(e.code || '').includes('permission-denied') ? '다시 로그인해 주세요.' : errText(e));
  }
}

async function studentLogout(code) {
  clearTimeout(revealTimer);
  stopChat();
  // 접속 기록만 지워요. 방문증은 이 기기에 남겨 두고 다음 친구가 다시 써요 (다음 친구는 자기 비밀번호로 새로 들어와야 해요)
  try { if (auth.currentUser) await F.deleteDoc(F.doc(db, 'rooms', code, 'sessions', auth.currentUser.uid)); } catch (e) { /* 무시 */ }
  sessionStorage.removeItem(STU_KEY);
  localStorage.removeItem(LAST_ROOM);
  home();
  toast('나갔어요. 다음 친구에게 넘겨줘도 돼요');
}

const roomHead = room => `<div>${room.school ? `<div class="sub school-line">🏫 ${esc(room.school)}</div>` : ''}<h1>${esc(room.name || '우리 반 마니또')}</h1></div>`;

// 선생님이 아직 짝을 보내지 않았을 때
function studentWait(ctx) {
  app.innerHTML = `
    <header>${roomHead(ctx.room)}<button class="ghost small" id="out">나가기</button></header>
    <div class="card has-char sun wait-card">${CH('rimi', 'wiggle')}
      <span class="tag sun">⏳ 조금만 기다려요</span>
      <p class="wait-title">선생님이 마니또 짝을<br>정하고 있어요</p>
      <p class="hint">짝이 정해지면 여기에서 <b>내가 몰래 챙길 친구</b>를 확인할 수 있어요.</p>
      <button class="primary" id="again">🔄 다시 확인하기</button>
    </div>${rulesHtml()}`;
  $('out').onclick = () => studentLogout(ctx.code);
  $('again').onclick = () => studentLoad(ctx.code, ctx.name);
}

function studentRegister(ctx) {
  const others = (ctx.room.students || []).filter(n => n !== ctx.name);
  app.innerHTML = `
    <header>${roomHead(ctx.room)}<button class="ghost small" id="out">나가기</button></header>
    <div class="card has-char sun">${CH('rimi', 'wiggle')}
      <span class="tag sun">처음 한 번만</span>
      <p style="margin:4px 0 16px;font-weight:700;font-size:1.1rem">${esc(ctx.name)}, 제비뽑기로 뽑은 친구를 골라 주세요.</p>
      <div id="err"></div>
      <form id="f">
        <div class="field"><label for="mn">내가 몰래 챙길 친구 (내 마니또)</label><select id="mn" required><option value="">골라 주세요</option>
          ${others.map(n => `<option>${esc(n)}</option>`).join('')}</select></div>
        <p class="hint">🔒 나와 선생님만 볼 수 있어요. 한 번 저장하면 바꿀 수 없으니, 잘못 골랐으면 선생님께 말씀해 주세요.</p>
        <button class="primary" id="btn">저장하기</button>
      </form>
    </div>${rulesHtml()}`;
  $('out').onclick = () => studentLogout(ctx.code);
  let armed = false;
  $('mn').onchange = () => { armed = false; $('btn').textContent = '저장하기'; };
  $('f').onsubmit = async ev => {
    ev.preventDefault();
    const m = $('mn').value;
    if (!m) { $('err').innerHTML = '<div class="msg">친구를 골라 주세요.</div>'; return; }
    if (!armed) { armed = true; $('err').innerHTML = ''; $('btn').textContent = `"${m}" 맞나요? 한 번 더 누르면 저장돼요`; return; }
    $('btn').disabled = true; $('btn').textContent = '저장하는 중…';
    try {
      await F.setDoc(F.doc(db, 'rooms', ctx.code, 'students', ctx.name), { manito: m, registeredAt: F.serverTimestamp() }, { merge: true });
      toast('등록했어요! 들키지 않게 조심해요 🤫');
      studentLoad(ctx.code, ctx.name);
    } catch (e) {
      armed = false; $('btn').disabled = false; $('btn').textContent = '저장하기';
      $('err').innerHTML = `<div class="msg">${esc(errText(e))}</div>`;
    }
  };
}

// 📢 선생님 메시지 카드 (새 메시지는 NEW)
function teacherMsgCard(ctx) {
  const list = ctx.tmsgs || [];
  if (!list.length) return '';
  const seen = (ctx.stu.seen || {}).teacher || 0;
  const items = list.map((m, i) => `<li class="${m.ms > seen ? 'new' : ''}"${i >= 3 ? ' hidden' : ''}>
      <div class="tm-head">${m.ms > seen ? '<b class="new-badge">NEW</b>' : ''}<span class="sub">${m.all ? '반 전체' : '나에게'} · ${esc(hm(m.ms))}</span></div>
      <div class="tm-text">${esc(m.text)}</div></li>`).join('');
  return `<div class="card has-char">${CH('bandi', 'pixel')}<span class="tag navy">📢 선생님 메시지</span>
    <ul class="tmsgs">${items}</ul>
    ${list.length > 3 ? `<button class="ghost small" id="tmMore">지난 메시지 모두 보기 (${list.length - 3})</button>` : ''}</div>`;
}

// 🌟 칭찬 스티커판
function stickerBoard(ctx) {
  const list = ctx.stickers || [];
  return `<div class="card coral"><div class="row" style="justify-content:space-between;margin-bottom:10px">
      <span class="tag navy" style="margin:0">🌟 선생님 칭찬 스티커</span><span class="stat"><b class="big-count">${list.length}</b>개</span></div>
    ${list.length ? `<ul class="sticker-board">${list.map(s => `<li title="${esc(s.text || '')}">${stickerHtml(s.kind)}<span class="lbl">${esc(STICKER[s.kind].label)}</span><span class="when">${esc(hm(s.ms).split(' ').slice(0, 2).join(' '))}</span></li>`).join('')}</ul>`
      : '<p class="hint" style="margin:0">내 마니또를 꾸준히 챙기면 선생님이 칭찬 스티커를 주실 거예요!</p>'}
  </div>`;
}

// 본 것 표시 저장 + 새 스티커가 있으면 축하 팝업
function markTeacherSeen(ctx) {
  const seen = ctx.stu.seen || {};
  const patch = {};
  const lastMsg = Math.max(0, ...(ctx.tmsgs || []).map(m => m.ms));
  if (lastMsg > (seen.teacher || 0)) patch.teacher = lastMsg;
  const fresh = (ctx.stickers || []).filter(s => s.ms > (seen.sticker || 0));
  if (fresh.length) patch.sticker = Math.max(...fresh.map(s => s.ms));
  const asg = ctx.stu.assignedAt && ctx.stu.assignedAt.toMillis ? ctx.stu.assignedAt.toMillis() : 0;
  const newPair = asg > (seen.manito || 0);
  if (newPair) patch.manito = asg;
  if (!Object.keys(patch).length) return;
  ctx.stu.seen = { ...seen, ...patch };
  F.setDoc(F.doc(db, 'rooms', ctx.code, 'students', ctx.name), { seen: patch }, { merge: true }).catch(() => {});
  const stk = () => { if (fresh.length) stickerPopup(fresh); };
  if (newPair) manitoPopup(stk); else stk();
}

// 선생님이 마니또 짝을 보내 줬을 때 (이름은 여기서 보여 주지 않고, "나만 보기"에서 비밀번호로 확인)
function manitoPopup(after) {
  const back = document.activeElement;
  const el = document.createElement('div');
  el.className = 'modal';
  el.innerHTML = `
    <div class="modal-card mn-pop" role="dialog" aria-modal="true" aria-labelledby="mpTitle">
      <div class="confetti" aria-hidden="true">${Array.from({ length: 14 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
      <div class="mp-box" aria-hidden="true"><img src="img/friends.webp" alt=""><span class="mp-q">?</span></div>
      <span class="tag sun">🎁 도착했어요!</span>
      <h2 class="modal-title" id="mpTitle">내 마니또가 정해졌어요!</h2>
      <p class="mp-text">누구인지는 <b>🔒 나만 보기</b>에서<br>비밀번호를 넣으면 볼 수 있어요.<br>옆 친구가 보지 않게 조심해요 🤫</p>
      <button class="primary" id="mpOk">확인하러 가기</button>
    </div>`;
  document.body.appendChild(el);
  const ok = el.querySelector('#mpOk');
  const onKey = e => { if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); if (e.key === 'Escape') close(false); } };
  const close = go => {
    document.removeEventListener('keydown', onKey);
    el.classList.add('out');
    setTimeout(() => {
      el.remove();
      const rv = $('reveal');
      if (go && rv) { rv.scrollIntoView({ block: 'center' }); rv.click(); } else if (back && back.focus) back.focus();
      if (after) after();
    }, REDUCE ? 0 : 450);
  };
  document.addEventListener('keydown', onKey);
  ok.onclick = () => close(true);
  ok.focus();
}

function stickerPopup(fresh) {
  const back = document.activeElement;
  const el = document.createElement('div');
  el.className = 'modal';
  const last = fresh[fresh.length - 1];
  el.innerHTML = `
    <div class="modal-card sticker-pop" role="dialog" aria-modal="true" aria-labelledby="spTitle">
      <div class="confetti" aria-hidden="true">${Array.from({ length: 14 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
      <span class="tag sun">🌟 축하해요!</span>
      <h2 class="modal-title" id="spTitle">선생님이 칭찬 스티커를 주셨어요!</h2>
      <div class="sp-stickers">${fresh.slice(-4).map((s, i) => `<div style="--i:${i}">${stickerHtml(s.kind, 'xl')}<b>${esc(STICKER[s.kind].label)}</b><small>${esc(STICKER[s.kind].desc)}</small></div>`).join('')}</div>
      ${last.text ? `<p class="sp-note">“${esc(last.text)}”<br><span class="sub">— 선생님</span></p>` : ''}
      <button class="primary" id="spOk">고맙습니다!</button>
    </div>`;
  document.body.appendChild(el);
  const ok = el.querySelector('#spOk');
  const close = () => {
    document.removeEventListener('keydown', onKey);
    el.classList.add('out');
    setTimeout(() => { el.remove(); if (back && back.focus) back.focus(); }, REDUCE ? 0 : 450);
  };
  const onKey = e => { if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); if (e.key === 'Escape') close(); } };
  document.addEventListener('keydown', onKey);
  ok.onclick = close;
  ok.focus();
}

// 마니또 도장판: 미션을 완료한 날마다 캐릭터 도장이 하나씩 찍혀요
function stampBoard(room, hist) {
  const N = challengeOf(room);
  const done = hist.filter(d => d.done);
  const count = Math.min(done.length, N);
  const chars = ['bani', 'oli', 'rimi'];
  const cells = Array.from({ length: N }, (_, i) => {
    const d = done[i];
    if (!d) return `<li class="stamp"><span class="num">${i + 1}</span></li>`;
    const rot = ((i * 37) % 25) - 12;
    const pop = d.date === stampFlash ? ' pop' : '';
    return `<li class="stamp on${pop}" style="--r:${rot}deg" aria-label="${i + 1}번째 도장, ${esc(md(d.date))}">
      <span class="ink"><img src="img/${chars[i % 3]}.webp" alt=""></span><span class="when">${esc(d.date.slice(5).replace("-", "/").replace(/^0/, "").replace("/0", "/"))}</span></li>`;
  }).join('');
  stampFlash = null;
  const clear = count >= N;
  return `<div class="card stamp-card${clear ? ' clear' : ''}">
    <div class="row" style="justify-content:space-between;margin-bottom:10px">
      <span class="tag" style="margin:0">🏅 마니또 도장판 · 도전 ${N}일</span>
      <span class="stat"><b class="big-count">${count}</b> / ${N}</span></div>
    <div class="stamp-bar" aria-hidden="true"><span style="width:${Math.round(count / N * 100)}%"></span></div>
    <ol class="stamps">${cells}</ol>
    <p class="hint" style="margin:10px 0 0">${clear ? '🎉 <b>도전 성공!</b> 정말 멋진 마니또예요!' : `오늘의 미션을 완료하면 도장이 쾅! 찍혀요. ${N - count}개 남았어요.`}</p>
  </div>`;
}

function studentMain(ctx) {
  const { room, stu } = ctx;
  const days = stu.days || {};
  const today = todayKST();
  const hist = Object.keys(days).sort().map(d => ({ date: d, ...days[d] }));
  const t = days[today];
  const dayNo = t ? hist.length : hist.length + 1;
  const doneCount = hist.filter(d => d.done).length;
  const weekly = room.weekly || '';
  const weeklyDone = !!(stu.weeklyDone || {})[weekly];
  const past = hist.filter(d => d.date !== today).reverse();
  const check = (id, done, text) => `<label class="check${done ? ' done' : ''}" for="${id}"><input type="checkbox" id="${id}"${done ? ' checked' : ''}><span>${esc(text)}</span></label>`;

  app.innerHTML = `
    <header>${roomHead(room)}
      <div class="head-right"><span class="day-badge">${dayNo}일차</span><button class="ghost small" id="out">나가기</button></div></header>
    ${teacherMsgCard(ctx)}
    <div class="card has-char">${CH('didi', 'pixel wiggle')}<span class="tag navy">🔒 나만 보기</span>
      <div class="secret"><div><div class="hint" style="margin:0">${esc(ctx.name)}의 마니또</div>
        <div class="secret-name hidden" id="sn" aria-live="polite">●●●</div></div>
        <button class="ghost" id="reveal" aria-pressed="false">눌러서 보기</button></div>
      <form id="pinForm" class="pin-check" hidden>
        <label for="pinChk">🔑 내 비밀번호 4자리를 넣으면 보여요</label>
        <div class="row"><input type="password" id="pinChk" class="grow" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off">
          <button class="primary small" style="width:auto" id="pinOk">확인</button><button type="button" class="ghost small" id="pinCancel">취소</button></div>
        <div id="pinErr" aria-live="polite"></div>
      </form></div>
    <div class="card has-char coral">${CH('oli')}<span class="tag navy">💌 비밀 메시지</span>
      <div class="chat-btns">
        <button class="ghost" id="chatTarget">🎁 내가 챙기는 친구에게<span class="badge" id="bd-target" hidden></span></button>
        <button class="ghost" id="chatSanta">💌 나를 챙겨 주는 마니또에게<span class="badge" id="bd-santa" hidden></span></button>
      </div></div>
    <div class="card has-char lime">${CH('bani')}<span class="tag lime">이번 주 미션 · 모두 함께</span>
      <div class="mission">${esc(weekly || '선생님이 곧 알려 줄 거예요')}</div>
      ${weekly ? check('wk', weeklyDone, weeklyDone ? '이번 주 미션 완료!' : '이번 주 미션을 해냈으면 체크해요') : ''}</div>
    <div class="card has-char sun" id="dailyCard">${CH('rimi', 'wiggle')}<span class="tag sun">오늘의 미션 · ${esc(md(today))}</span>
      ${t ? `<div class="mission" id="tm" aria-live="polite">${esc(t.mission)}</div>${t.done ? '' : t.rerolled ? '<p class="hint reroll-used">🎲 오늘은 다시 뽑기를 이미 썼어요.</p>' : '<button class="ghost small reroll" id="reroll" title="하루에 한 번만 다른 미션으로 바꿀 수 있어요">🎲 한 번 더 뽑기 <span class="sub">(하루 1번)</span></button>'}${check('td', t.done, t.done ? '완료했어요!' : '오늘 미션을 했으면 체크해요')}`
          : `<p class="hint">하루에 한 번, 오늘 할 미션을 뽑아요.</p><div class="mission" id="tm" aria-live="polite">?</div><button class="primary" id="draw">🎲 오늘의 미션 뽑기</button>`}</div>
    ${stampBoard(room, hist)}
    ${stickerBoard(ctx)}
    <div class="card"><div class="row" style="justify-content:space-between;margin-bottom:6px">
        <span class="tag navy" style="margin:0">지난 미션</span><span class="stat">완료 ${doneCount} / ${hist.length}</span></div>
      ${past.length ? `<ul class="history">${past.map(d => `<li class="${d.done ? 'done' : ''}"><label><input type="checkbox" data-date="${esc(d.date)}"${d.done ? ' checked' : ''}><span class="d">${esc(md(d.date))}</span><span class="m">${esc(d.mission)}</span></label></li>`).join('')}</ul>`
                    : '<p class="hint" style="margin:0">아직 지난 미션이 없어요.</p>'}</div>
    ${rulesHtml()}`;

  const ref = F.doc(db, 'rooms', ctx.code, 'students', ctx.name);
  $('out').onclick = () => studentLogout(ctx.code);
  $('chatTarget').onclick = () => studentChat(ctx, 'target');
  $('chatSanta').onclick = () => studentChat(ctx, 'santa');
  showUnread(ctx);
  if ($('tmMore')) $('tmMore').onclick = () => { document.querySelectorAll('.tmsgs li[hidden]').forEach(li => { li.hidden = false; }); $('tmMore').remove(); };
  markTeacherSeen(ctx);

  // 내 마니또 보기: 비밀번호를 한 번 더 확인해야 보여요 (옆 친구가 몰래 못 보게)
  const sn = $('sn'), rv = $('reveal'), pf = $('pinForm'), pc = $('pinChk');
  const hide = () => { sn.textContent = '●●●'; sn.classList.add('hidden'); rv.textContent = '눌러서 보기'; rv.setAttribute('aria-pressed', 'false'); };
  const closePin = () => { pf.hidden = true; pc.value = ''; $('pinErr').innerHTML = ''; rv.hidden = false; };
  rv.onclick = () => {
    clearTimeout(revealTimer);
    if (rv.getAttribute('aria-pressed') === 'true') return hide();
    pf.hidden = false; rv.hidden = true; pc.focus();
  };
  $('pinCancel').onclick = () => { closePin(); rv.focus(); };
  pc.onkeydown = e => { if (e.key === 'Escape') { closePin(); rv.focus(); } };
  pf.onsubmit = async ev => {
    ev.preventDefault();
    const err = $('pinErr');
    if (Date.now() < revealLock) { err.innerHTML = `<div class="msg">잠시 뒤에 다시 해 주세요. (${Math.ceil((revealLock - Date.now()) / 1000)}초)</div>`; return; }
    const pin = pc.value.trim();
    if (!/^\d{4}$/.test(pin)) { err.innerHTML = '<div class="msg">숫자 4자리를 넣어 주세요.</div>'; pc.focus(); return; }
    $('pinOk').disabled = true;
    let ok = false;
    if (!auth.currentUser) { err.innerHTML = '<div class="msg">다시 로그인해 주세요.</div>'; $('pinOk').disabled = false; return; }
    try { // 이 기기 접속 기록에 저장된 비밀번호와 비교 (서버에서 확인)
      const s = await F.getDoc(F.doc(db, 'rooms', ctx.code, 'sessions', auth.currentUser.uid));
      ok = s.exists() && s.data().pin === pin;
    } catch (e) { err.innerHTML = `<div class="msg">${esc(errText(e))}</div>`; $('pinOk').disabled = false; return; }
    $('pinOk').disabled = false;
    if (!ok) {
      revealFails++;
      if (revealFails >= 3) { revealLock = Date.now() + 30000; revealFails = 0; }
      pc.value = ''; pc.focus();
      pf.classList.remove('shake'); void pf.offsetWidth; pf.classList.add('shake');
      err.innerHTML = '<div class="msg">비밀번호가 맞지 않아요.</div>';
      return;
    }
    revealFails = 0;
    closePin();
    sn.textContent = stu.manito; sn.classList.remove('hidden');
    rv.textContent = '가리기'; rv.setAttribute('aria-pressed', 'true'); rv.focus();
    revealTimer = setTimeout(hide, 5000);
  };

  const save = async (patch, okText, box) => {
    if (box) box.disabled = true;
    try {
      await F.setDoc(ref, patch, { merge: true });
      if (okText) toast(okText);
      mergeDeep(ctx.stu, patch);
      studentMain(ctx);
    } catch (e) {
      if (box) { box.checked = !box.checked; box.disabled = false; }
      toast(errText(e));
    }
  };
  if ($('wk')) $('wk').onchange = e => save({ weeklyDone: { [weekly]: e.target.checked } }, e.target.checked ? '이번 주 미션 완료! 🎉' : '', e.target);
  if ($('td')) $('td').onchange = e => { if (e.target.checked) stampFlash = today; save({ days: { [today]: { done: e.target.checked } } }, e.target.checked ? '오늘 미션 완료! 도장 쾅! 🏅' : '', e.target); };
  document.querySelectorAll('.history input').forEach(box => {
    box.onchange = () => {
      if (box.checked) stampFlash = box.dataset.date;
      save({ days: { [box.dataset.date]: { done: box.checked } } }, box.checked ? '체크했어요. 도장 쾅! 🏅' : '체크를 풀었어요', box);
    };
  });

  // 오늘의 미션 뽑기 / 한 번 더 뽑기(하루 1번, 지금 미션과 다른 것으로)
  const drawMission = async (reroll) => {
    const btn = $(reroll ? 'reroll' : 'draw'), el = $('tm');
    if (reroll && !confirm('오늘의 미션을 다른 미션으로 바꿀까요?\n다시 뽑기는 하루에 한 번만 할 수 있어요.')) return;
    const label = btn.innerHTML;
    btn.disabled = true; btn.textContent = '두근두근…'; $('dailyCard').classList.add('drawing');
    const all = (room.missions && room.missions.length) ? room.missions : DEFAULT_DAILY;
    const used = new Set(hist.map(d => d.mission));
    let pool = all.filter(m => !used.has(m));
    if (!pool.length) pool = all.filter(m => !(reroll && t && m === t.mission));
    if (!pool.length) pool = all;
    const pick = pool[crypto.getRandomValues(new Uint32Array(1))[0] % pool.length];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let i = 0;
    const tick = reduce ? null : setInterval(() => { el.textContent = all[i++ % all.length]; }, 80);
    const started = Date.now();
    try {
      const patch = { days: { [today]: { mission: pick, done: false, ...(reroll ? { rerolled: true } : {}) } } };
      await F.setDoc(ref, patch, { merge: true });
      setTimeout(() => { clearInterval(tick); toast(reroll ? '새 미션으로 바꿨어요!' : '오늘의 미션이 정해졌어요!'); mergeDeep(ctx.stu, patch); studentMain(ctx); },
        Math.max(0, (reduce ? 0 : 1400) - (Date.now() - started)));
    } catch (e) {
      clearInterval(tick); $('dailyCard').classList.remove('drawing'); el.textContent = reroll ? t.mission : '?'; btn.disabled = false; btn.innerHTML = label;
      toast(errText(e));
    }
  };
  if ($('draw')) $('draw').onclick = () => drawMission(false);
  if ($('reroll')) $('reroll').onclick = () => drawMission(true);
}

/* ───────── 학생: 비밀 메시지 ───────── */

// 메인 화면의 "새 메시지" 숫자
// 마지막으로 본 뒤에 온 메시지만 불러와서 세요 (대화 전체를 매번 불러오지 않게).
// 한 번 센 숫자는 기억해 두고, 메시지 화면에 다녀왔을 때만 다시 세요.
async function showUnread(ctx) {
  if (!ctx.unread) {
    ctx.unread = {};
    for (const mode of ['target', 'santa']) {
      try {
        const seen = (ctx.stu.seen || {})[mode] || 0;
        const q = F.query(chatCol(ctx, mode), F.where('at', '>', F.Timestamp.fromMillis(seen)));
        const snap = await F.getDocs(q);
        ctx.unread[mode] = snap.docs.filter(d => d.data().dir !== CHAT[mode].mine).length;
      } catch (e) { ctx.unread[mode] = 0; /* 숫자는 못 보여도 괜찮음 */ }
    }
  }
  for (const mode of ['target', 'santa']) {
    const el = $('bd-' + mode), n = ctx.unread[mode];
    if (el && n) { el.textContent = `새 메시지 ${n}`; el.hidden = false; }
  }
}

// 캐릭터 이모티콘: 누르면 바로 보내져요 (id는 보안 규칙의 목록과 같아야 해요)
const EMOS = [
  { id: 'thanks', img: 'rimi', text: '고마워!' },
  { id: 'cheer', img: 'oli', text: '힘내!' },
  { id: 'best', img: 'bani', text: '최고야!' },
  { id: 'play', img: 'friends', text: '같이 놀자!' },
  { id: 'secret', img: 'didi', text: '비밀이야!', pixel: true },
  { id: 'hi', img: 'bandi', text: '반가워!', pixel: true },
];
const EMO = Object.fromEntries(EMOS.map(e => [e.id, e]));
// 비밀 메시지는 하루에 3번까지 (두 방을 합쳐서). 숫자를 바꾸면 보안 규칙의 3도 같이 바꿔야 해요.
const MSG_LIMIT = 3;
const kstDay = () => Math.floor((Date.now() + 9 * 3600e3) / 864e5); // 한국 날짜 번호
const msgUsed = stu => (stu.msgDay === kstDay() ? stu.msgCount || 0 : 0);
// 받은 메시지에 남기는 반응 (id는 보안 규칙의 목록과 같아야 해요)
const REACTS = [
  { id: 'love', icon: '💖', text: '고마워' },
  { id: 'like', icon: '👍', text: '좋아' },
  { id: 'fun', icon: '😆', text: '웃겨' },
  { id: 'moved', icon: '🥹', text: '감동' },
];
const REACT = Object.fromEntries(REACTS.map(r => [r.id, r]));
// 글에 넣는 그림 문자
const EMOJI = ['😊', '😄', '😆', '🥰', '😍', '🤗', '🥹', '😮', '🤫', '😎', '👍', '👏', '🙌', '💪', '🙏', '✌️', '✨', '🌟', '🎉', '🎁', '💌', '💖', '🧡', '💛', '💚', '💙', '🍀', '🌈', '☀️', '🍫'];
const emoHtml = id => {
  const e = EMO[id];
  return e ? `<div class="emo-msg"><img class="${e.pixel ? 'pixel' : ''}" src="img/${e.img}.webp" alt=""><span>${esc(e.text)}</span></div>` : '';
};

function studentChat(ctx, mode) {
  stopChat();
  const c = CHAT[mode];
  app.innerHTML = `
    <header><h1><img src="img/oli.webp" alt="">${c.title}</h1><button class="ghost small" id="back">← 돌아가기</button></header>
    <div class="card">
      <p class="hint">${c.hint}</p>
      <div class="chat" id="list" aria-live="polite"><p class="hint" style="margin:0">불러오는 중…</p></div>
      <p class="msg-left" id="msgLeft" aria-live="polite"></p>
      <form id="f">
        <textarea id="txt" maxlength="200" placeholder="따뜻한 말을 적어 봐요" style="min-height:90px"></textarea>
        <div class="emo-panel" id="emoPanel" hidden>
          <div class="emo-title">캐릭터 이모티콘 <span class="sub">누르면 바로 보내져요</span></div>
          <div class="emo-chars">${EMOS.map(e => `<button type="button" class="emo-char" data-emo="${e.id}" aria-label="${esc(e.text)} 이모티콘 보내기">
            <img class="${e.pixel ? 'pixel' : ''}" src="img/${e.img}.webp" alt=""><span>${esc(e.text)}</span></button>`).join('')}</div>
          <div class="emo-title">그림 문자 <span class="sub">누르면 글에 들어가요</span></div>
          <div class="emo-grid">${EMOJI.map(e => `<button type="button" class="emo-one" data-emoji="${e}" aria-label="${e} 넣기">${e}</button>`).join('')}</div>
        </div>
        <div class="row" style="justify-content:space-between;margin-top:8px">
          <div class="row"><button type="button" class="ghost small" id="emoBtn" aria-expanded="false" aria-controls="emoPanel">😊 이모티콘</button>
            <span class="stat" id="cnt">0 / 200</span></div>
          <button class="primary" style="width:auto" id="send">보내기</button></div>
      </form>
      <p class="hint" style="margin:10px 0 0">👀 선생님도 메시지를 볼 수 있어요. 고운 말만 써요.</p>
    </div>`;
  $('back').onclick = () => { stopChat(); ctx.unread = null; studentMain(ctx); };
  const txt = $('txt'), panel = $('emoPanel'), emoBtn = $('emoBtn');
  const count = () => { $('cnt').textContent = `${txt.value.length} / 200`; };
  txt.oninput = count;
  txt.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('f').requestSubmit(); };
  txt.focus();

  // 이모티콘 창 열고 닫기
  const setPanel = open => { panel.hidden = !open; emoBtn.setAttribute('aria-expanded', String(open)); };
  emoBtn.onclick = () => { setPanel(panel.hidden); if (!panel.hidden) panel.querySelector('button').focus(); };
  panel.onkeydown = e => { if (e.key === 'Escape') { setPanel(false); emoBtn.focus(); } };
  panel.querySelectorAll('[data-emoji]').forEach(b => {
    b.onclick = () => {
      const e = b.dataset.emoji, s = txt.selectionStart ?? txt.value.length, t = txt.selectionEnd ?? s;
      if (txt.value.length + e.length > 200) return toast('200자까지 쓸 수 있어요');
      txt.value = txt.value.slice(0, s) + e + txt.value.slice(t);
      txt.selectionStart = txt.selectionEnd = s + e.length;
      count();
    };
  });

  const col = chatCol(ctx, mode);
  // 오늘 남은 횟수 보여 주기. 다 쓰면 보내기를 막아요 (반응 남기기는 계속 돼요)
  const meRef = F.doc(db, 'rooms', ctx.code, 'students', ctx.name);
  const showLeft = () => {
    const left = Math.max(0, MSG_LIMIT - msgUsed(ctx.stu));
    const box = $('msgLeft');
    if (!box) return;
    box.classList.toggle('none', !left);
    box.innerHTML = left ? `✉️ 오늘 보낼 수 있는 메시지 <b>${left}번</b> 남았어요 <span class="sub">(하루 ${MSG_LIMIT}번)</span>`
      : '🌙 오늘 보낼 메시지를 다 썼어요. 내일 또 보내요! <span class="sub">(받은 메시지에 반응은 남길 수 있어요)</span>';
    [txt, $('send'), emoBtn].forEach(el => { el.disabled = !left; });
    if (!left) setPanel(false);
  };
  const send = async (data, btn) => {
    if (btn) btn.disabled = true;
    try {
      // 다른 기기에서 보냈을 수도 있으니 내 기록을 한 번 새로 확인해요
      const me = await F.getDoc(meRef);
      if (me.exists()) Object.assign(ctx.stu, { msgDay: me.data().msgDay, msgCount: me.data().msgCount });
      const used = msgUsed(ctx.stu);
      if (used >= MSG_LIMIT) { toast('오늘은 메시지를 다 보냈어요'); return false; }
      const day = kstDay();
      const b = F.writeBatch(db);
      b.set(F.doc(col), { dir: c.mine, at: F.serverTimestamp(), ...data });
      b.set(meRef, { msgDay: day, msgCount: used + 1 }, { merge: true }); // 보안 규칙이 이 숫자를 함께 확인해요
      await b.commit();
      Object.assign(ctx.stu, { msgDay: day, msgCount: used + 1 });
      const left = MSG_LIMIT - used - 1;
      toast(left ? `보냈어요 💌 오늘 ${left}번 남았어요` : '보냈어요 💌 오늘 메시지는 여기까지!');
      return true;
    } catch (e) {
      toast(String(e.code || '').includes('permission-denied') ? '오늘은 메시지를 더 보낼 수 없어요' : errText(e));
      return false;
    } finally { if (btn) btn.disabled = false; showLeft(); }
  };
  showLeft();
  panel.querySelectorAll('[data-emo]').forEach(b => {
    b.onclick = async () => { if (await send({ text: '', emo: b.dataset.emo }, b)) { setPanel(false); emoBtn.focus(); } };
  });

  let pendingRead = [];
  let shown = -1, refs = {};
  // 반응 누르기: 같은 반응을 한 번 더 누르면 지워져요
  $('list').onclick = async e => {
    const b = e.target.closest('[data-rx]');
    if (!b || !(b.dataset.id in refs)) return;
    const on = b.getAttribute('aria-pressed') === 'true';
    b.closest('.react-pick').querySelectorAll('[data-rx]').forEach(x => x.setAttribute('aria-pressed', String(!on && x === b)));
    try {
      await F.updateDoc(refs[b.dataset.id], { react: on ? F.deleteField() : b.dataset.rx });
      if (!on) toast(`${REACT[b.dataset.rx].icon} 반응을 남겼어요`);
    } catch (err) { toast(errText(err)); }
  };
  const markRead = () => {
    if (!pendingRead.length || document.visibilityState !== 'visible') return;
    const b = F.writeBatch(db);
    pendingRead.forEach(r => b.update(r, { readAt: F.serverTimestamp() }));
    pendingRead = [];
    b.commit().catch(() => {});
  };
  document.addEventListener('visibilitychange', markRead);
  const off = F.onSnapshot(F.query(col, F.orderBy('at'), F.limitToLast(50)), snap => {
    const list = $('list');
    if (!list) return;
    if (!snap.size) { list.innerHTML = '<p class="hint" style="margin:0">아직 메시지가 없어요. 먼저 보내 볼까요?</p>'; return; }
    let lastIn = 0;
    const unread = [];
    // 반응을 누르느라 위로 올려 둔 경우에는 그 자리를 지켜요
    const prevTop = list.scrollTop, atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60, grew = snap.size !== shown;
    shown = snap.size;
    refs = {};
    list.innerHTML = snap.docs.map(d => {
      const m = d.data({ serverTimestamps: 'estimate' }), ms = atMs(d), mine = m.dir === c.mine;
      refs[d.id] = d.ref;
      if (!mine) { lastIn = Math.max(lastIn, ms); if (!m.readAt) unread.push(d.ref); }
      const r = REACT[m.react];
      const read = mine ? `<div class="read${m.readAt ? ' on' : ''}">${m.readAt ? `✓ 읽음 · ${esc(hm(m.readAt.toMillis()))}` : '아직 안 읽음'}</div>` : '';
      const got = mine && r ? `<div class="react-got" title="${c.other === '친구' ? '친구' : '마니또'}가 남긴 반응">${r.icon} ${esc(r.text)}</div>` : '';
      const pick = mine ? '' : `<div class="react-pick" role="group" aria-label="반응 남기기">${REACTS.map(x => `<button type="button" class="rx" data-rx="${x.id}" data-id="${esc(d.id)}" aria-pressed="${m.react === x.id}" title="${esc(x.text)}">${x.icon}<span>${esc(x.text)}</span></button>`).join('')}</div>`;
      return `<div class="bubble ${mine ? 'me' : 'them'}${m.emo && !m.text ? ' emo-only' : ''}"><div class="who">${mine ? c.me : c.other} · ${esc(hm(ms))}</div>${emoHtml(m.emo)}${m.text ? `<div class="txt">${esc(m.text)}</div>` : ''}${read}${got}</div>${pick}`;
    }).join('');
    list.scrollTop = atBottom || grew ? list.scrollHeight : prevTop;
    // 받은 메시지에 "읽음" 표시 (보낸 친구 화면에 ✓ 읽음이 떠요). 화면을 보고 있을 때만.
    pendingRead = unread;
    markRead();
    // 메인 화면의 "새 메시지" 숫자를 없애려고 내 기록에도 저장
    const seen = (ctx.stu.seen || {})[mode] || 0;
    if (lastIn > seen) {
      ctx.stu.seen = { ...(ctx.stu.seen || {}), [mode]: lastIn };
      F.setDoc(F.doc(db, 'rooms', ctx.code, 'students', ctx.name), { seen: { [mode]: lastIn } }, { merge: true }).catch(() => {});
    }
  }, e => { const list = $('list'); if (list) list.innerHTML = `<div class="msg">${esc(errText(e))}</div>`; });
  chatOff = () => { off(); document.removeEventListener('visibilitychange', markRead); };

  $('f').onsubmit = async ev => {
    ev.preventDefault();
    const text = txt.value.trim();
    if (!text) { toast('메시지를 적거나 이모티콘을 골라 주세요'); return txt.focus(); }
    if (await send({ text }, $('send'))) { txt.value = ''; count(); setPanel(false); }
    txt.focus();
  };
}

/* ═════════════ 선생님 ═════════════ */

async function teacherLogin() {
  try {
    if (auth.currentUser && auth.currentUser.isAnonymous) await A.signOut(auth);
    await A.setPersistence(auth, A.browserLocalPersistence);
    await A.signInWithPopup(auth, new A.GoogleAuthProvider());
    teacherHome();
  } catch (e) {
    toast(errText(e));
  }
}

async function teacherHome() {
  setWide(false);
  const u = auth.currentUser;
  app.innerHTML = LOADING;
  let rooms = [];
  try {
    const q = F.query(F.collection(db, 'rooms'), F.where('ownerUid', '==', u.uid));
    rooms = (await F.getDocs(q)).docs.map(d => ({ code: d.id, ...d.data() }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'));
  } catch (e) {
    app.innerHTML = `<div class="msg">${esc(errText(e))}</div>`;
    return;
  }
  app.innerHTML = `
    <header><div><h1><img class="pixel" src="img/bandi.webp" alt="">선생님 화면</h1><div class="sub">${esc(u.email || '')}</div></div>
      <button class="ghost small" id="out">로그아웃</button></header>
    <div class="card has-char">${CH('friends')}<h2>내 반</h2>
      ${rooms.length ? `<div class="room-list">${rooms.map(r => `<button class="room-item" data-code="${esc(r.code)}"><span>${r.school ? `<span class="sub">${esc(r.school)}</span><br>` : ''}<b>${esc(r.name)}</b><br><span class="sub">학생 ${(r.students || []).length}명</span></span><span class="sub">입장 코드 ${esc(r.code)} ›</span></button>`).join('')}</div>`
                     : '<p class="hint" style="margin:0">아직 만든 반이 없어요. 아래에서 만들어 주세요.</p>'}
    </div>
    <div class="card lime"><h2>새 반 만들기</h2>
      <form id="f">
        <div class="field"><label for="sc">🏫 학교 이름</label><input type="text" id="sc" maxlength="40" placeholder="예: 사우초등학교" value="${esc(localStorage.getItem(SCHOOL_KEY) || '')}"></div>
        <div class="field"><label for="rn">반 이름</label><input type="text" id="rn" maxlength="40" placeholder="예: 4학년 1반" required></div>
        <button class="primary" id="btn">만들기</button></form>
      <p class="hint" style="margin:10px 0 0">만들면 학생 입장 코드가 자동으로 생겨요. 학교 이름은 다음에 반을 만들 때도 미리 채워져요.</p>
    </div>`;
  $('out').onclick = async () => { await A.signOut(auth); home(); };
  document.querySelectorAll('.room-item').forEach(b => { b.onclick = () => teacherRoom(b.dataset.code); });
  $('f').onsubmit = async ev => {
    ev.preventDefault();
    const name = $('rn').value.trim();
    const school = $('sc').value.trim();
    if (!name) return;
    localStorage.setItem(SCHOOL_KEY, school);
    $('btn').disabled = true;
    try {
      let code;
      for (let i = 0; i < 5; i++) {
        code = randomCode();
        if (!(await F.getDoc(F.doc(db, 'rooms', code))).exists()) break;
      }
      await F.setDoc(F.doc(db, 'rooms', code), {
        name, school, assignMode: 'teacher', ownerUid: u.uid, students: [], missions: DEFAULT_DAILY, weekly: DEFAULT_WEEKLY[0], createdAt: F.serverTimestamp(),
      });
      toast(`"${name}"을(를) 만들었어요`);
      teacherRoom(code);
    } catch (e) {
      $('btn').disabled = false;
      toast(errText(e));
    }
  };
}

/* ───────── 비밀번호 PDF 내려받기 ─────────
   외부 프로그램 없이 브라우저 캔버스로 A4 쪽을 그린 뒤, 그 그림들을 PDF 파일 하나로 묶어요.
   비밀번호는 선생님 컴퓨터 밖으로 나가지 않아요. */
const PDF_W = 1240, PDF_H = 1754; // A4 (약 150dpi)
const pdfFont = (px, fam = 'Jua') => `${px}px "${fam}", "Malgun Gothic", sans-serif`;
function pdfPage() {
  const c = document.createElement('canvas');
  c.width = PDF_W; c.height = PDF_H;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, PDF_W, PDF_H);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  return [c, g];
}
// 칸보다 글이 길면 글씨를 줄여서 맞춰요
function pdfText(g, text, x, y, px, maxW, fam, color = '#161616') {
  let p = px;
  g.font = pdfFont(p, fam);
  while (g.measureText(text).width > maxW && p > 12) { p -= 2; g.font = pdfFont(p, fam); }
  g.fillStyle = color;
  g.fillText(text, x, y);
}
function pdfImg(src) {
  return new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
}

async function pinPdfPages({ title, code, names, secrets }) {
  // 구글 글꼴은 글자를 나눠서 받아요: PDF에 쓸 글자를 미리 모두 받아 둬야 다른 글꼴로 섞이지 않아요
  const chars = [...new Set([title, code, ...names, ...Object.values(secrets), '0123456789-/ ·—!',
    '마니또 비밀번호 명단 입장 코드 선생님 보관용 학생에게 보여 주지 마세요 번호 이름 나의 다른 친구에게 절대'].join(''))].join('');
  await Promise.all([document.fonts.load(pdfFont(40), chars), document.fonts.load(pdfFont(40, 'Black Han Sans'), chars)]).catch(() => {});
  const rimi = await pdfImg('img/rimi.webp');
  const pages = [];
  const pinOf = n => secrets[n] || '----';

  // ① 선생님 보관용 명단 (한 쪽에 2줄 × 22명)
  const PER_COL = 22, PER_PAGE = PER_COL * 2, ROW = 62, TOP = 260;
  const cols = [{ x: 90, w: 500 }, { x: 650, w: 500 }];
  const total = Math.max(1, Math.ceil(names.length / PER_PAGE));
  for (let p = 0; p < total; p++) {
    const [c, g] = pdfPage();
    pdfText(g, `${title} 마니또 비밀번호 명단`, PDF_W / 2, 110, 56, PDF_W - 160, 'Black Han Sans');
    pdfText(g, `입장 코드 ${code}  ·  선생님 보관용 — 학생에게 보여 주지 마세요`, PDF_W / 2, 178, 28, PDF_W - 160, 'Jua', '#a4243f');
    const chunk = names.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
    cols.forEach((col, ci) => {
      const list = chunk.slice(ci * PER_COL, (ci + 1) * PER_COL);
      if (!list.length) return;
      const cx = [col.x + 50, col.x + 230, col.x + 420]; // 번호, 이름, 비밀번호 칸 가운데
      g.fillStyle = '#fff3b8'; g.fillRect(col.x, TOP, col.w, ROW);
      g.strokeStyle = '#161616'; g.lineWidth = 3; g.strokeRect(col.x, TOP, col.w, ROW * (list.length + 1));
      ['번호', '이름', '비밀번호'].forEach((h, k) => pdfText(g, h, cx[k], TOP + ROW / 2, 28, 160, 'Jua'));
      list.forEach((n, r) => {
        const y = TOP + ROW * (r + 1);
        g.strokeStyle = '#cfc6b4'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(col.x, y); g.lineTo(col.x + col.w, y); g.stroke();
        pdfText(g, String(p * PER_PAGE + ci * PER_COL + r + 1), cx[0], y + ROW / 2, 26, 80, 'Jua', '#6b6455');
        pdfText(g, n, cx[1], y + ROW / 2, 32, 200, 'Jua');
        pdfText(g, pinOf(n), cx[2], y + ROW / 2, 36, 140, 'Black Han Sans');
      });
    });
    pdfText(g, `${p + 1} / ${total}`, PDF_W / 2, PDF_H - 50, 22, 300, 'Jua', '#8a8270');
    pages.push(c);
  }

  // ② 오려서 나눠 주는 쪽지 (한 쪽에 3칸 × 4줄 = 12명)
  const M = 70, SW = (PDF_W - M * 2) / 3, SH = (PDF_H - M * 2) / 4;
  for (let s = 0; s < names.length; s += 12) {
    const [c, g] = pdfPage();
    names.slice(s, s + 12).forEach((n, k) => {
      const x = M + (k % 3) * SW, y = M + Math.floor(k / 3) * SH, mx = x + SW / 2;
      g.setLineDash([14, 10]); g.strokeStyle = '#9a9a9a'; g.lineWidth = 2; g.strokeRect(x, y, SW, SH); g.setLineDash([]);
      if (rimi) { const ih = 74, iw = ih * rimi.width / rimi.height; g.drawImage(rimi, mx - iw / 2, y + 30, iw, ih); }
      pdfText(g, `${title} 마니또`, mx, y + 136, 28, SW - 40, 'Jua');
      pdfText(g, n, mx, y + 196, 56, SW - 40, 'Black Han Sans');
      pdfText(g, `입장 코드 ${code} · 나의 비밀번호`, mx, y + 254, 24, SW - 30, 'Jua', '#555');
      pdfText(g, pinOf(n).split('').join(' '), mx, y + 316, 80, SW - 40, 'Black Han Sans');
      pdfText(g, '다른 친구에게 절대 보여 주지 마세요!', mx, y + 372, 22, SW - 30, 'Jua', '#a4243f');
    });
    pages.push(c);
  }
  return pages;
}

// 캔버스 그림(JPEG)들을 한 쪽씩 담은 PDF 파일 만들기
async function canvasesToPdf(canvases) {
  const imgs = [];
  for (const c of canvases) {
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    imgs.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height });
  }
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const add = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (num, body) => { offs[num] = len; add(`${num} 0 obj\n`); body(); add('\nendobj\n'); };
  const W = 595.28, H = 841.89; // A4 (pt)
  add('%PDF-1.4\n'); add(new Uint8Array([37, 226, 227, 207, 211, 10]));
  obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => add(`<< /Type /Pages /Count ${imgs.length} /Kids [${imgs.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`));
  imgs.forEach((im, i) => {
    const p = 3 + 3 * i, draw = `q ${W} 0 0 ${H} 0 0 cm /Im${i} Do Q`;
    obj(p, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im${i} ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`));
    obj(p + 1, () => { add(`<< /Length ${draw.length} >>\nstream\n`); add(draw); add('\nendstream'); });
    obj(p + 2, () => {
      add(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
      add(im.bytes); add('\nendstream');
    });
  });
  const count = 3 + 3 * imgs.length, xref = len;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let k = 1; k < count; k++) add(`${String(offs[k]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

async function downloadPinPdf(info) {
  const blob = await canvasesToPdf(await pinPdfPages(info));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${info.title} 마니또 비밀번호.pdf`.replace(/[\\/:*?"<>|]/g, '');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* ───────── 마니또 짝 정하기 (선생님) ─────────
   짝 = { 챙기는 학생: 챙김 받는 친구 }. 모두가 한 명을 챙기고, 한 명에게 챙김을 받아야 해요. */
function shuffle(arr) {
  const a = [...arr];
  const r = new Uint32Array(a.length);
  crypto.getRandomValues(r);
  for (let i = a.length - 1; i > 0; i--) { const j = r[i] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// 한 줄로 이어지는 원(나윤→도헌→지민→…→나윤): 자기 자신도, 서로 챙기는 짝도 생기지 않아요 (3명 이상일 때)
function drawCycle(names) {
  const p = shuffle(names);
  return Object.fromEntries(p.map((n, i) => [n, p[(i + 1) % p.length]]));
}
// 선생님이 정한 짝은 그대로 두고, 빈 칸만 무작위로 채워요
function fillRest(names, pairs) {
  const out = {};
  names.forEach(n => { if (pairs[n] && pairs[n] !== n && names.includes(pairs[n])) out[n] = pairs[n]; });
  const givers = names.filter(n => !out[n]);
  const taken = new Set(Object.values(out));
  if (taken.size !== Object.keys(out).length) return null; // 같은 친구가 두 번 골라져 있음
  const recv = names.filter(n => !taken.has(n));
  for (let t = 0; t < 300; t++) {
    const r = shuffle(recv);
    if (givers.every((g, i) => g !== r[i])) { givers.forEach((g, i) => { out[g] = r[i]; }); return out; }
  }
  // 남은 한 명이 자기 자신만 남은 경우: 다른 학생과 짝을 바꿔요
  const x = givers[0], y = shuffle(names.filter(n => n !== x && out[n]))[0];
  if (!y) return null;
  out[x] = out[y]; out[y] = x;
  return out;
}
function checkPairs(names, pairs) {
  const empty = names.filter(n => !pairs[n]);
  if (empty.length) return `아직 짝이 없는 학생: ${empty.join(', ')}`;
  if (names.some(n => pairs[n] === n)) return '자기 자신을 고른 학생이 있어요.';
  const cnt = {};
  names.forEach(n => { cnt[pairs[n]] = (cnt[pairs[n]] || 0) + 1; });
  const dup = Object.keys(cnt).filter(k => cnt[k] > 1);
  if (dup.length) return `두 명 이상이 같은 친구를 골랐어요: ${dup.join(', ')}`;
  return '';
}

function setupDraw({ code, names, students, roomRef, reload }) {
  const body = $('drawBody'), sendBox = $('drawSendBox');
  const current = Object.fromEntries(names.map(n => [n, (students[n] || {}).manito || '']));
  const hadPairs = names.some(n => current[n]);
  let mode = 'rand';
  let pairs = {};            // 아직 보내지 않은 새 짝
  let ready = false;

  const resultTable = () => `<div class="table-wrap"><table class="pair-table">
      <thead><tr><th>챙기는 학생</th><th></th><th>챙김 받는 친구 (마니또)</th></tr></thead>
      <tbody>${names.map(n => `<tr><td><b>${esc(n)}</b></td><td aria-hidden="true">→</td><td>${mnSpan(pairs[n])}</td></tr>`).join('')}</tbody></table></div>
    <p class="hint" style="margin:8px 0 0">결과는 아이들이 보지 않게 가려져 있어요. <b>●●●</b>을 누르면 그 이름이 보이고, 한 번 더 누르면 다시 가려져요.</p>`;

  const renderSend = () => {
    const err = ready && Object.values(pairs).some(Boolean) ? checkPairs(names, pairs) : '';
    sendBox.innerHTML = ready && !checkPairs(names, pairs) ? `
      <div class="send-box">
        ${hadPairs ? `<label class="check"><input type="checkbox" id="wipeChat" checked><span>예전 짝끼리 주고받은 비밀 메시지 지우기 <span class="sub">(새 마니또가 볼 수 없게)</span></span></label>` : ''}
        <button class="primary" id="drawSend">📨 학생들에게 보내기 (${names.length}명)</button>
      </div>` : (err ? `<div class="msg">${esc(err)}</div>` : '');
    if ($('drawSend')) $('drawSend').onclick = send;
    applyMn();
  };

  const renderRand = () => {
    body.innerHTML = `
      <div class="draw-stage" id="stage">
        <div class="draw-chips" id="chips" aria-hidden="true">${names.map((n, i) => `<span class="chip" style="--i:${i}">${esc(n)}</span>`).join('')}</div>
        <p class="hint" style="margin:0" id="drawMsg">${names.length < 2 ? '학생이 2명 이상이어야 뽑을 수 있어요.' : '버튼을 누르면 이름표를 섞어서 짝을 정해요. 서로가 서로의 마니또가 되는 짝은 생기지 않아요.'}</p>
        <button class="primary" id="doDraw"${names.length < 2 ? ' disabled' : ''}>🎲 ${ready ? '다시 뽑기' : '마니또 뽑기 시작'}</button>
      </div>
      <div id="drawResult">${ready ? resultTable() : ''}</div>`;
    $('doDraw').onclick = runDraw;
    renderSend();
  };

  const runDraw = () => {
    const btn = $('doDraw'), chips = $('chips'), stage = $('stage');
    btn.disabled = true;
    $('drawResult').innerHTML = '';
    ready = false; renderSend();
    stage.classList.add('spinning');
    $('drawMsg').textContent = '이름표를 섞고 있어요…';
    let k = 0;
    const steps = REDUCE ? 1 : 14;
    const tick = () => {
      // 이름표 순서를 계속 바꿔 섞는 모습
      chips.innerHTML = shuffle(names).map((n, i) => `<span class="chip" style="--i:${i}">${esc(n)}</span>`).join('');
      if (++k < steps) return setTimeout(tick, 110 + k * 12);
      pairs = drawCycle(names);
      ready = true;
      stage.classList.remove('spinning'); stage.classList.add('done');
      setTimeout(() => stage.classList.remove('done'), 900);
      $('drawMsg').innerHTML = `✨ <b>${names.length}명</b>의 짝이 모두 정해졌어요! 마음에 들면 아래에서 보내 주세요.`;
      btn.disabled = false; btn.textContent = '🎲 다시 뽑기';
      $('drawResult').innerHTML = resultTable();
      renderSend();
    };
    tick();
  };

  const renderHand = () => {
    const err = checkPairs(names, pairs);
    body.innerHTML = `
      <p class="hint">학생마다 챙길 친구를 골라 주세요. 일부만 고르고 <b>빈 칸 무작위로 채우기</b>를 눌러도 돼요.
        <br>⚠️ 고르는 동안에는 이름이 보이니, TV 화면 공유는 잠시 꺼 주세요.</p>
      <div class="table-wrap"><table class="pair-table hand">
        <thead><tr><th>챙기는 학생</th><th></th><th>챙김 받는 친구</th></tr></thead>
        <tbody>${names.map(n => {
          const cnt = names.filter(m => pairs[m] && pairs[m] === pairs[n]).length;
          return `<tr${cnt > 1 ? ' class="bad"' : ''}><td><b>${esc(n)}</b></td><td aria-hidden="true">→</td>
            <td><select data-giver="${esc(n)}" aria-label="${esc(n)}이(가) 챙길 친구"><option value="">— 골라 주세요 —</option>
              ${names.filter(m => m !== n).map(m => `<option${pairs[n] === m ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>
              ${cnt > 1 ? '<span class="warn">겹쳐요</span>' : ''}</td></tr>`;
        }).join('')}</tbody></table></div>
      <div class="row" style="margin-top:10px">
        <button class="ghost small" id="fillRest">🎲 빈 칸 무작위로 채우기</button>
        <button class="ghost small" id="clearAll">모두 비우기</button>
        ${hadPairs ? '<button class="ghost small" id="loadCur">지금 짝 불러오기</button>' : ''}</div>
      <p class="hint" style="margin:8px 0 0">${err ? '' : '✅ 모든 학생의 짝이 정해졌어요.'}</p>`;
    ready = true;
    body.querySelectorAll('[data-giver]').forEach(sel => {
      sel.onchange = () => { pairs[sel.dataset.giver] = sel.value; renderHand(); body.querySelector(`[data-giver="${CSS.escape(sel.dataset.giver)}"]`)?.focus(); };
    });
    $('fillRest').onclick = () => {
      const r = fillRest(names, pairs);
      if (!r) return toast('겹치는 짝을 먼저 고쳐 주세요');
      pairs = r; renderHand(); toast('빈 칸을 채웠어요');
    };
    $('clearAll').onclick = () => { pairs = {}; renderHand(); };
    if ($('loadCur')) $('loadCur').onclick = () => { pairs = { ...current }; renderHand(); };
    renderSend();
  };

  const send = async () => {
    const err = checkPairs(names, pairs);
    if (err) return toast(err);
    const wipe = !!$('wipeChat')?.checked;
    const changed = names.filter(n => current[n] && current[n] !== pairs[n]).length;
    if (!confirm(`${names.length}명에게 마니또 짝을 보낼까요?\n${changed ? `지금 마니또가 있는 학생 ${changed}명도 새 짝으로 바뀌어요.\n` : ''}${wipe ? '예전 비밀 메시지는 지워지고 되돌릴 수 없어요.\n' : ''}학생은 다음에 들어올 때 "나만 보기"에서 확인해요.`)) return;
    $('drawSend').disabled = true; $('drawSend').textContent = '보내는 중…';
    try {
      if (wipe) {
        const snaps = await Promise.all(names.map(n => F.getDocs(F.collection(db, 'rooms', code, 'students', n, 'chat'))));
        const refs = snaps.flatMap(s => s.docs.map(d => d.ref));
        for (let i = 0; i < refs.length; i += 400) {
          const b = F.writeBatch(db);
          refs.slice(i, i + 400).forEach(r => b.delete(r));
          await b.commit();
        }
      }
      const batch = F.writeBatch(db);
      names.forEach(n => batch.set(F.doc(db, 'rooms', code, 'students', n), { manito: pairs[n], assignedAt: F.serverTimestamp() }, { merge: true }));
      batch.update(roomRef, { assignMode: 'teacher' });
      await batch.commit();
      toast(`${names.length}명에게 마니또를 보냈어요 📨`);
      reload();
    } catch (e) {
      toast(errText(e));
      if ($('drawSend')) { $('drawSend').disabled = false; $('drawSend').textContent = '📨 학생들에게 보내기'; }
    }
  };

  document.querySelectorAll('#drawCard .mode').forEach(b => {
    b.onclick = () => {
      if (b.dataset.mode === mode) return;
      mode = b.dataset.mode;
      document.querySelectorAll('#drawCard .mode').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      if (mode === 'hand') { if (!ready) pairs = {}; renderHand(); }
      else { ready = ready && !checkPairs(names, pairs); renderRand(); }
    };
  });
  renderRand();
}

async function teacherRoom(code) {
  setWide(true);
  document.body.style.overflow = '';
  app.innerHTML = LOADING;
  let room, secrets = {}, students = {};
  const stickerCount = {};
  try {
    const roomRef = F.doc(db, 'rooms', code);
    const [r, sec, stu] = await Promise.all([
      F.getDoc(roomRef),
      F.getDocs(F.collection(db, 'rooms', code, 'secrets')),
      F.getDocs(F.collection(db, 'rooms', code, 'students')),
    ]);
    room = r.data();
    sec.forEach(d => { secrets[d.id] = d.data().pin; });
    stu.forEach(d => { students[d.id] = d.data(); });
    // 학생별 칭찬 스티커 개수
    // 스티커를 하나하나 불러오지 않고 개수만 세요 (읽기 횟수 절약)
    const stk = await Promise.all((room.students || []).map(n => F.getCountFromServer(F.collection(db, 'rooms', code, 'students', n, 'stickers')).then(c => c.data().count).catch(() => 0)));
    stk.forEach((c, i) => { stickerCount[room.students[i]] = c; });
  } catch (e) {
    app.innerHTML = `<div class="msg">${esc(errText(e))}</div>`;
    return;
  }
  const names = room.students || [];
  const today = todayKST();
  const weekly = room.weekly || '';
  const regCount = names.filter(n => students[n] && students[n].manito).length;
  const todayDone = names.filter(n => ((students[n] || {}).days || {})[today]?.done).length;
  const weekDone = names.filter(n => ((students[n] || {}).weeklyDone || {})[weekly]).length;
  const N = challengeOf(room);

  const rowHtml = n => {
    const s = students[n] || {};
    const days = s.days || {};
    const keys = Object.keys(days);
    const done = keys.filter(k => days[k].done).length;
    const t = days[today];
    return `<tr>
      <td><b>${esc(n)}</b></td>
      <td class="pin"><span class="pin-hidden" data-pin="${esc(secrets[n] || '')}">●●●●</span></td>
      <td>${s.manito ? mnSpan(s.manito) : '<span class="no">미등록</span>'}</td>
      <td>${t ? `${t.done ? '<span class="ok">✓</span> ' : ''}${esc(t.mission)}` : '<span class="no">아직 안 뽑음</span>'}</td>
      <td>${done >= N ? '🏅 ' : ''}${Math.min(done, N)} / ${N}</td>
      <td>${(s.weeklyDone || {})[weekly] ? '<span class="ok">✓</span>' : '<span class="no">–</span>'}</td>
      <td>${stickerCount[n] ? `🌟 ${stickerCount[n]}` : '<span class="no">–</span>'}</td>
      <td><div class="actions">
        <button class="ghost small praise" data-praise="${esc(n)}" title="이 학생에게 칭찬 스티커나 메시지를 보내요">🌟 칭찬</button>
        <button class="ghost small" data-act="reset" data-name="${esc(n)}" title="이 학생의 마니또 짝을 지워요">마니또 초기화</button>
        <button class="ghost small" data-act="pin" data-name="${esc(n)}" title="새 비밀번호를 만들어요. 그 학생은 다시 로그인해야 해요">새 비밀번호</button>
        <button class="danger small" data-act="del" data-name="${esc(n)}">삭제</button></div></td></tr>`;
  };

  app.innerHTML = `
    <header><div>${room.school ? `<div class="sub school-line">🏫 ${esc(room.school)}</div>` : ''}<h1><img class="pixel" src="img/bandi.webp" alt="">${esc(room.name)}</h1><div class="sub">학생 ${names.length}명 · 마니또 등록 ${regCount}명 · 오늘 미션 완료 ${todayDone}명 · 이번 주 미션 완료 ${weekDone}명</div></div>
      <div class="head-right"><button class="primary small" id="openDraw" aria-haspopup="dialog">🎲 마니또 짝 정하기</button><button class="ghost small" id="reload">새로 고침</button><button class="ghost small" id="back">내 반 목록</button></div></header>

    <div class="grid2">
      <div class="card"><h2>학생 입장 코드</h2>
        <div class="code-big" id="code">${esc(code)}</div>
        <p class="hint" style="margin:6px 0 10px">학생 주소: <b>${esc(appUrl())}</b> → 학생으로 들어가기 → 이 코드</p>
        <div class="row"><button class="ghost small" id="copyCode">코드 복사</button><button class="ghost small" id="copyUrl">주소 복사</button></div>
      </div>
      <div class="card"><h2>이번 주 미션 (모든 학생에게 똑같이 보여요)</h2>
        <div class="field" style="margin-bottom:10px"><select id="wkSel">
          ${DEFAULT_WEEKLY.map(w => `<option${w === weekly ? ' selected' : ''}>${esc(w)}</option>`).join('')}
          <option value="__custom"${DEFAULT_WEEKLY.includes(weekly) ? '' : ' selected'}>직접 쓰기…</option></select></div>
        <div class="row"><input type="text" id="wkTxt" class="grow" value="${esc(weekly)}"><button class="primary small" style="width:auto" id="wkSave">바꾸기</button></div>
      </div>
    </div>

    <div class="card"><h2>🏫 학교 · 반 정보</h2>
      <form id="infoForm" class="info-form">
        <div class="field"><label for="scIn">학교 이름</label><input type="text" id="scIn" maxlength="40" placeholder="예: 사우초등학교" value="${esc(room.school || '')}"></div>
        <div class="field"><label for="rnIn">반 이름</label><input type="text" id="rnIn" maxlength="40" required value="${esc(room.name || '')}"></div>
        <button class="primary small" id="infoSave">저장</button></form>
      <p class="hint" style="margin:0">학생 화면 맨 위와 비밀번호 쪽지에 함께 나와요.</p>
    </div>

    <div class="card"><div class="row" style="justify-content:space-between">
        <div><h2 style="margin:0">🏅 도전 기간</h2><p class="hint" style="margin:2px 0 0">학생 화면의 마니또 도장판 칸 수가 바뀌어요. (미션 기록은 그대로)</p></div>
        <div class="row" role="group" aria-label="도전 기간">${CHALLENGE_DAYS.map(d => `<button class="ghost small seg" data-days="${d}" aria-pressed="${d === N}">${d}일</button>`).join('')}</div></div>
    </div>

    <div class="card"><div class="row" style="justify-content:space-between;margin-bottom:8px">
        <h2 style="margin:0">학생 현황</h2>
        <div class="row"><button class="ghost small" id="showMn" aria-pressed="false" title="TV에 띄울 때 아이들이 보지 않게 평소에는 가려져 있어요">마니또 보기</button>
          <button class="ghost small" id="showPins" aria-pressed="false">비밀번호 보기</button>
          <button class="ghost small" id="print">비밀번호 쪽지 인쇄</button>
          <button class="ghost small" id="pinPdf" title="선생님 보관용 명단과 오려서 나눠 줄 쪽지가 담긴 PDF 파일을 내려받아요">📄 비밀번호 PDF</button></div></div>
      ${names.length ? `<div class="table-wrap"><table>
        <thead><tr><th>이름</th><th>비밀번호</th><th>마니또</th><th>오늘의 미션 (${esc(md(today))})</th><th>도장</th><th>이번 주</th><th>칭찬</th><th>관리</th></tr></thead>
        <tbody>${names.map(rowHtml).join('')}</tbody></table></div>`
                     : '<p class="hint" style="margin:0">아직 학생이 없어요. 아래에서 명단을 넣어 주세요.</p>'}
    </div>

    <div class="modal draw-modal" id="drawModal" hidden>
     <div class="modal-card draw-panel" id="drawCard" role="dialog" aria-modal="true" aria-labelledby="drawTitle">${CH('bani')}
      <div class="row draw-head"><h2 id="drawTitle" style="margin:0">🎲 마니또 짝 정하기</h2>
        <button class="ghost small" id="closeDraw" aria-label="닫기">✕ 닫기</button></div>
      <p class="hint">모든 학생이 친구 한 명을 몰래 챙기고, 또 한 명에게 챙김을 받아요.
        짝을 정한 다음 <b>학생들에게 보내기</b>를 눌러야 학생 화면에 나타나요.</p>
      <div class="row mode-tabs" role="group" aria-label="짝 정하는 방법">
        <button class="ghost small seg mode" data-mode="rand" aria-pressed="true">🎲 무작위 뽑기</button>
        <button class="ghost small seg mode" data-mode="hand" aria-pressed="false">✋ 선생님이 직접 짝 짓기</button>
      </div>
      <div id="drawBody"></div>
      <div id="drawSendBox"></div>
     </div>
    </div>

    <div class="card has-char sun" id="sendCard">${CH('rimi', 'wiggle')}<h2>📢 메시지 · 🌟 칭찬 스티커</h2>
      <p class="hint">반 전체나 한 학생에게 보낼 수 있어요. 스티커를 고르면 학생 화면에 축하 팝업과 함께 스티커가 붙어요.</p>
      <div class="field"><label for="toSel">받는 사람</label><select id="toSel">
        <option value="__all">📢 반 전체 (${names.length}명)</option>${names.map(n => `<option>${esc(n)}</option>`).join('')}</select></div>
      <div class="field"><label id="stkLabel">칭찬 스티커 <span class="sub">(고르지 않으면 메시지만 가요)</span></label>
        <div class="sticker-pick" role="radiogroup" aria-labelledby="stkLabel">
          <label class="sp-opt"><input type="radio" name="stk" value="" checked><span class="sticker none">✉️</span><span>메시지만</span></label>
          ${STICKERS.map(s => `<label class="sp-opt"><input type="radio" name="stk" value="${s.id}">${stickerHtml(s.id)}<span>${s.label}<small>${s.desc}</small></span></label>`).join('')}
        </div></div>
      <div class="field"><label for="tmTxt">메시지</label>
        <textarea id="tmTxt" maxlength="300" placeholder="예: 열흘 동안 매일 마니또를 챙긴 모습, 정말 멋졌어요!" style="min-height:90px"></textarea></div>
      <button class="primary" id="tmSend">보내기</button>
      <div class="row" style="justify-content:space-between;margin:18px 0 8px"><b>보낸 기록</b><button class="ghost small" id="tmLoad">보낸 기록 불러오기</button></div>
      <div id="tmBox"></div>
    </div>

    <div class="card" id="msgCard"><div class="row" style="justify-content:space-between;margin-bottom:8px">
        <h2 style="margin:0">💌 비밀 메시지 기록</h2>
        <div class="row"><select id="msgWho" aria-label="학생별로 보기" style="width:auto">
            <option value="">👥 모든 학생</option>${names.map(n => `<option>${esc(n)}</option>`).join('')}</select>
          <button class="ghost small" id="msgLoad">메시지 불러오기</button></div></div>
      <div id="msgBox"><p class="hint" style="margin:0">학생들이 주고받은 메시지를 볼 수 있어요. 학생을 고르면 그 학생이 <b>보낸 메시지와 받은 메시지</b>만 모아 보여 줘요.
        학생 화면에는 보낸 마니또 이름이 보이지 않아요.</p></div>
    </div>

    <div class="grid2">
      <div class="card"><h2>학생 추가</h2>
        <p class="hint">한 줄에 한 명씩 이름을 넣으면 비밀번호가 자동으로 만들어져요.<br>이미 나눠 준 비밀번호가 있으면 <b>이름 [띄어쓰기] 비밀번호</b>로 넣어요. (예: 김나윤 9763)</p>
        <textarea id="addTxt" placeholder="김나윤&#10;김도헌&#10;또는&#10;김나윤 9763"></textarea>
        <div style="height:10px"></div><button class="primary" id="addBtn">명단에 추가</button>
      </div>
      <div class="card"><h2>일일 미션 (학생이 하루에 하나씩 뽑아요)</h2>
        <p class="hint">한 줄에 미션 하나. 이미 뽑은 미션은 다시 나오지 않아요.</p>
        <textarea id="msTxt" style="min-height:240px">${esc((room.missions || DEFAULT_DAILY).join('\n'))}</textarea>
        <div style="height:10px"></div><button class="primary" id="msBtn">미션 저장</button>
      </div>
    </div>`;

  const roomRef = F.doc(db, 'rooms', code);
  const reload = () => teacherRoom(code);
  $('reload').onclick = reload;
  $('back').onclick = teacherHome;
  $('copyCode').onclick = () => navigator.clipboard.writeText(code).then(() => toast('입장 코드를 복사했어요'));
  $('copyUrl').onclick = () => navigator.clipboard.writeText(appUrl()).then(() => toast('학생 주소를 복사했어요'));

  $('wkSel').onchange = () => { if ($('wkSel').value !== '__custom') $('wkTxt').value = $('wkSel').value; $('wkTxt').focus(); };
  $('wkSave').onclick = async () => {
    const w = $('wkTxt').value.trim();
    if (!w) return toast('미션을 적어 주세요');
    try { await F.updateDoc(roomRef, { weekly: w }); toast('이번 주 미션을 바꿨어요'); reload(); } catch (e) { toast(errText(e)); }
  };

  $('msBtn').onclick = async () => {
    const list = $('msTxt').value.split('\n').map(s => s.trim()).filter(Boolean);
    if (!list.length) return toast('미션을 한 개 이상 적어 주세요');
    try { await F.updateDoc(roomRef, { missions: list }); toast(`미션 ${list.length}개를 저장했어요`); } catch (e) { toast(errText(e)); }
  };

  const santaOf = b => names.filter(n => (students[n] || {}).manito === b).join(', ');
  let allMsgs = null; // 한 번 불러오면 학생을 바꿔 골라도 다시 불러오지 않아요
  const who = n => (n ? mnSpan(n) : '<span class="no">(마니또 없음)</span>');
  const msgRow = (m, me) => {
    const sn = santaOf(m.owner);
    // fromSanta: 마니또 → 방 주인 / toSanta: 방 주인 → 마니또
    const from = m.dir === 'fromSanta' ? sn : m.owner, to = m.dir === 'fromSanta' ? m.owner : sn;
    const show = n => (n === me ? `<b>${esc(n)}</b>` : !me && n === m.owner ? esc(n) : who(n));
    const pair = m.dir === 'fromSanta' ? `${show(from)} <span class="sub">(마니또)</span> → ${show(to)}` : `${show(from)} → ${show(to)} <span class="sub">(마니또)</span>`;
    const isSent = m.dir === 'fromSanta' ? m.owner !== me : m.owner === me;
    const kind = me ? `<td>${isSent ? '<span class="io out">📤 보냄</span>' : '<span class="io in">📥 받음</span>'}</td>` : '';
    return `<tr>${kind}<td>${esc(hm(m.ms))}</td><td>${pair}</td><td style="white-space:normal;min-width:220px">${m.emo && EMO[m.emo] ? `<span class="emo-tag"><img class="${EMO[m.emo].pixel ? 'pixel' : ''}" src="img/${EMO[m.emo].img}.webp" alt="">${esc(EMO[m.emo].text)}</span> ` : ''}${esc(m.text)}</td>
      <td>${m.readAt ? '<span class="ok">✓ 읽음</span>' : '<span class="no">안 읽음</span>'}${REACT[m.react] ? `<br><span class="react-tag">${REACT[m.react].icon} ${esc(REACT[m.react].text)}</span>` : ''}</td>
      <td><button class="danger small" data-msg="${esc(m.owner)}/${esc(m.id)}">지우기</button></td></tr>`;
  };
  const msgTable = (list, me) => `<div class="table-wrap"><table>
      <thead><tr>${me ? '<th>구분</th>' : ''}<th>시간</th><th>보낸 사람 → 받는 사람</th><th>내용</th><th>읽음 · 반응</th><th></th></tr></thead>
      <tbody>${list.map(m => msgRow(m, me)).join('')}</tbody></table></div>`;
  const renderMsgs = () => {
    const box = $('msgBox'), me = $('msgWho').value;
    if (!allMsgs) return;
    if (!me) {
      box.innerHTML = allMsgs.length ? msgTable(allMsgs, '') : '<p class="hint" style="margin:0">아직 메시지가 없어요.</p>';
    } else {
      const target = (students[me] || {}).manito || '';
      // ① 내가 챙기는 친구와 나눈 메시지 = 그 친구(target) 방  ② 나를 챙기는 마니또와 나눈 메시지 = 내(me) 방
      const withTarget = target ? allMsgs.filter(m => m.owner === target) : [];
      const withSanta = allMsgs.filter(m => m.owner === me);
      const sent = withTarget.filter(m => m.dir === 'fromSanta').length + withSanta.filter(m => m.dir === 'toSanta').length;
      const got = withTarget.length + withSanta.length - sent;
      box.innerHTML = `
        <div class="msg-sum"><b>${esc(me)}</b> · 📤 보낸 메시지 <b>${sent}</b>개 · 📥 받은 메시지 <b>${got}</b>개</div>
        <h3 class="msg-h">🎁 ${esc(me)}이(가) 챙기는 친구 ${target ? who(target) : ''}와 나눈 메시지</h3>
        ${withTarget.length ? msgTable(withTarget, me) : `<p class="hint">${target ? '아직 주고받은 메시지가 없어요.' : '아직 마니또 짝이 없어요.'}</p>`}
        <h3 class="msg-h">💌 ${esc(me)}을(를) 챙겨 주는 마니또 ${who(santaOf(me))}와 나눈 메시지</h3>
        ${withSanta.length ? msgTable(withSanta, me) : '<p class="hint">아직 주고받은 메시지가 없어요.</p>'}`;
    }
    applyMn();
    box.querySelectorAll('[data-msg]').forEach(b => {
      b.onclick = async () => {
        if (!confirm('이 메시지를 지울까요? 학생 화면에서도 사라지고 되돌릴 수 없어요.')) return;
        const [owner, id] = b.dataset.msg.split('/');
        try { await F.deleteDoc(F.doc(db, 'rooms', code, 'students', owner, 'chat', id)); toast('메시지를 지웠어요'); loadMsgs(); }
        catch (e) { toast(errText(e)); }
      };
    });
  };
  const loadMsgs = async () => {
    const box = $('msgBox');
    $('msgLoad').disabled = true; box.innerHTML = '<p class="hint" style="margin:0">불러오는 중…</p>';
    try {
      const all = [];
      const snaps = await Promise.all(names.map(n => F.getDocs(F.collection(db, 'rooms', code, 'students', n, 'chat'))));
      snaps.forEach((snap, i) => snap.forEach(d => all.push({ owner: names[i], id: d.id, ms: atMs(d), ...d.data() })));
      allMsgs = all.sort((a, b) => b.ms - a.ms);
      renderMsgs();
    } catch (e) { box.innerHTML = `<div class="msg">${esc(errText(e))}</div>`; }
    $('msgLoad').disabled = false; $('msgLoad').textContent = '다시 불러오기';
  };
  $('msgLoad').onclick = loadMsgs;
  $('msgWho').onchange = () => (allMsgs ? renderMsgs() : loadMsgs());

  // ── 선생님 메시지 · 칭찬 스티커 보내기 ──
  document.querySelectorAll('[data-praise]').forEach(b => {
    b.onclick = () => {
      $('toSel').value = b.dataset.praise;
      $('sendCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      const first = document.querySelector('input[name="stk"][value="effort"]');
      if (first) { first.checked = true; first.focus({ preventScroll: true }); }
    };
  });
  $('tmSend').onclick = async () => {
    const to = $('toSel').value;
    const kind = (document.querySelector('input[name="stk"]:checked') || {}).value || '';
    const text = $('tmTxt').value.trim();
    if (!kind && !text) return toast('메시지를 쓰거나 스티커를 골라 주세요');
    const all = to === '__all';
    const targets = all ? names : [to];
    if (!targets.length) return toast('학생이 없어요');
    const who = all ? `반 전체 ${targets.length}명` : `${to}`;
    const what = kind ? `"${STICKER[kind].label}" 스티커` : '메시지';
    if (!confirm(`${who}에게 ${what}를 보낼까요?`)) return;
    $('tmSend').disabled = true;
    try {
      if (kind) {
        const batch = F.writeBatch(db);
        targets.forEach(n => batch.set(F.doc(F.collection(db, 'rooms', code, 'students', n, 'stickers')), { kind, text, at: F.serverTimestamp() }));
        await batch.commit();
      } else if (all) {
        await F.addDoc(F.collection(db, 'rooms', code, 'notices'), { text, at: F.serverTimestamp() });
      } else {
        await F.addDoc(F.collection(db, 'rooms', code, 'students', to, 'teacherMsgs'), { text, at: F.serverTimestamp() });
      }
      toast(`${who}에게 ${what}를 보냈어요 ${kind ? '🌟' : '📢'}`);
      reload();
    } catch (e) { toast(errText(e)); $('tmSend').disabled = false; }
  };
  const loadSent = async () => {
    const box = $('tmBox');
    $('tmLoad').disabled = true; box.innerHTML = '<p class="hint" style="margin:0">불러오는 중…</p>';
    try {
      const rows = [];
      const notices = await F.getDocs(F.collection(db, 'rooms', code, 'notices'));
      notices.forEach(d => rows.push({ path: ['notices', d.id], to: '📢 반 전체', ms: atMs(d), ...d.data() }));
      const per = await Promise.all(names.map(n => Promise.all([
        F.getDocs(F.collection(db, 'rooms', code, 'students', n, 'teacherMsgs')),
        F.getDocs(F.collection(db, 'rooms', code, 'students', n, 'stickers')),
      ])));
      per.forEach(([msgs, stks], i) => {
        const n = names[i];
        msgs.forEach(d => rows.push({ path: ['students', n, 'teacherMsgs', d.id], to: n, ms: atMs(d), ...d.data() }));
        stks.forEach(d => rows.push({ path: ['students', n, 'stickers', d.id], to: n, ms: atMs(d), ...d.data() }));
      });
      rows.sort((a, b) => b.ms - a.ms);
      box.innerHTML = rows.length ? `<div class="table-wrap"><table>
        <thead><tr><th>시간</th><th>받는 사람</th><th>스티커</th><th>메시지</th><th></th></tr></thead>
        <tbody>${rows.map(r => `<tr><td>${esc(hm(r.ms))}</td><td>${esc(r.to)}</td>
          <td>${r.kind && STICKER[r.kind] ? `${stickerHtml(r.kind, 'xs')} ${esc(STICKER[r.kind].label)}` : '<span class="no">–</span>'}</td>
          <td style="white-space:normal;min-width:200px">${esc(r.text || '')}</td>
          <td><button class="danger small" data-tm="${esc(r.path.join('/'))}">지우기</button></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="hint" style="margin:0">아직 보낸 메시지나 스티커가 없어요.</p>';
      box.querySelectorAll('[data-tm]').forEach(b => {
        b.onclick = async () => {
          if (!confirm('지울까요? 학생 화면에서도 사라지고 되돌릴 수 없어요.')) return;
          try { await F.deleteDoc(F.doc(db, 'rooms', code, ...b.dataset.tm.split('/'))); toast('지웠어요'); loadSent(); }
          catch (e) { toast(errText(e)); }
        };
      });
    } catch (e) { box.innerHTML = `<div class="msg">${esc(errText(e))}</div>`; }
    $('tmLoad').disabled = false; $('tmLoad').textContent = '다시 불러오기';
  };
  $('tmLoad').onclick = loadSent;

  $('infoForm').onsubmit = async ev => {
    ev.preventDefault();
    const name = $('rnIn').value.trim(), school = $('scIn').value.trim();
    if (!name) return toast('반 이름을 적어 주세요');
    $('infoSave').disabled = true;
    try { await F.updateDoc(roomRef, { name, school }); if (school) localStorage.setItem(SCHOOL_KEY, school); toast('학교 · 반 정보를 저장했어요'); reload(); }
    catch (e) { $('infoSave').disabled = false; toast(errText(e)); }
  };

  setupDraw({ code, names, students, roomRef, reload });
  // 마니또 짝 정하기 창: 머리글 버튼으로 열고, ✕ · Esc · 바깥 누르기로 닫아요
  const drawModal = $('drawModal');
  const closeDraw = () => {
    if (drawModal.hidden) return;
    drawModal.hidden = true; document.body.style.overflow = '';
    document.removeEventListener('keydown', drawKey);
    $('openDraw').focus();
  };
  const drawKey = e => { if (e.key === 'Escape') closeDraw(); };
  $('openDraw').onclick = () => {
    drawModal.hidden = false; document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', drawKey);
    $('closeDraw').focus();
  };
  $('closeDraw').onclick = closeDraw;
  drawModal.onclick = e => { if (e.target === drawModal) closeDraw(); };

  document.querySelectorAll('[data-days]').forEach(b => {
    b.onclick = async () => {
      const d = Number(b.dataset.days);
      if (d === N) return;
      try { await F.updateDoc(roomRef, { challengeDays: d }); toast(`도전 기간을 ${d}일로 바꿨어요`); reload(); } catch (e) { toast(errText(e)); }
    };
  });

  // 마니또 이름: 평소에는 ●●●로 가려 둠 (TV에 띄워도 안전하게). [마니또 보기]로 모두, ●●●를 눌러 하나씩 볼 수 있어요
  const mnBtn = $('showMn');
  const setMn = on => {
    clearTimeout(mnTimer);
    if (mnBtn) { mnBtn.setAttribute('aria-pressed', String(on)); mnBtn.textContent = on ? '마니또 가리기' : '마니또 보기'; }
    applyMn();
  };
  if (mnBtn) mnBtn.onclick = () => setMn(mnBtn.getAttribute('aria-pressed') !== 'true');

  const pinBtn = $('showPins');
  pinBtn.onclick = () => {
    const on = pinBtn.getAttribute('aria-pressed') !== 'true';
    pinBtn.setAttribute('aria-pressed', String(on));
    pinBtn.textContent = on ? '비밀번호 가리기' : '비밀번호 보기';
    document.querySelectorAll('[data-pin]').forEach(el => {
      el.textContent = on ? (el.dataset.pin || '없음') : '●●●●';
      el.classList.toggle('pin-hidden', !on);
    });
  };

  $('pinPdf').onclick = async () => {
    if (!names.length) return toast('학생이 없어요');
    if (!confirm('학생 비밀번호가 담긴 PDF 파일을 내려받을까요?\n선생님 보관용 명단과 오려서 나눠 줄 쪽지가 들어 있어요.\n학생이나 다른 사람에게 파일을 보내지 말고, 다 쓰면 지워 주세요.')) return;
    const b = $('pinPdf');
    b.disabled = true; b.textContent = 'PDF 만드는 중…';
    try {
      await downloadPinPdf({ title: [room.school, room.name].filter(Boolean).join(' '), code, names, secrets });
      toast('PDF를 내려받았어요. 다운로드 폴더를 확인해 주세요 📄');
    } catch (e) { toast('PDF를 만들지 못했어요. 다시 해 주세요'); }
    b.disabled = false; b.textContent = '📄 비밀번호 PDF';
  };

  $('print').onclick = async () => {
    if (!names.length) return toast('학생이 없어요');
    $('print').innerHTML = names.map(n => `<div class="slip"><img src="img/rimi.webp" alt=""><div class="t">🤫 ${esc([room.school, room.name].filter(Boolean).join(' '))} 마니또</div><div class="n">${esc(n)}</div>
      <div class="c">입장 코드 <b>${esc(code)}</b> · 나의 비밀번호</div><div class="p">${esc(secrets[n] || '----')}</div>
      <div class="w">다른 친구에게 절대 보여 주지 마세요!</div></div>`).join('');
    await Promise.all([...$('print').querySelectorAll('img')].map(i => i.decode().catch(() => {})));
    window.print();
  };

  $('addBtn').onclick = async () => {
    const lines = $('addTxt').value.split('\n').map(s => s.trim()).filter(Boolean);
    if (!lines.length) return toast('이름을 넣어 주세요');
    const used = new Set(Object.values(secrets));
    const batch = F.writeBatch(db);
    const added = [];
    let updated = 0;
    for (const line of lines) {
      const m = line.match(/^(.+?)[\s,]+(\d{4})$/);
      const name = cleanName(m ? m[1] : line);
      if (!name || name === '.' || name === '..') continue;
      const given = m ? m[2] : null;
      if (given && Object.entries(secrets).some(([k, v]) => v === given && k !== name)) {
        return toast(`${given}은(는) 다른 학생이 쓰고 있어요. 다른 번호를 써 주세요`);
      }
      if (names.includes(name) || added.includes(name)) {
        if (given && secrets[name] !== given) { batch.set(F.doc(db, 'rooms', code, 'secrets', name), { pin: given }); used.add(given); updated++; }
        continue;
      }
      const pin = given || newPin(used);
      used.add(pin);
      batch.set(F.doc(db, 'rooms', code, 'secrets', name), { pin });
      added.push(name);
    }
    if (added.length) batch.update(roomRef, { students: F.arrayUnion(...added) });
    if (!added.length && !updated) return toast('새로 추가할 학생이 없어요');
    $('addBtn').disabled = true;
    try { await batch.commit(); toast(`${added.length}명 추가${updated ? `, ${updated}명 비밀번호 변경` : ''}`); reload(); }
    catch (e) { $('addBtn').disabled = false; toast(errText(e)); }
  };

  document.querySelectorAll('[data-act]').forEach(b => {
    b.onclick = async () => {
      const n = b.dataset.name, act = b.dataset.act;
      try {
        if (act === 'reset') {
          if (!confirm(`${n} 학생의 마니또 등록을 지울까요?\n${room.assignMode === 'teacher' ? '위쪽 [🎲 마니또 짝 정하기] 버튼에서 새 짝을 정해 보내 주세요.' : '학생이 다음에 들어오면 마니또를 다시 골라요.'} (미션 기록은 남아요)`)) return;
          await F.setDoc(F.doc(db, 'rooms', code, 'students', n), { manito: null }, { merge: true });
          toast('마니또 등록을 지웠어요');
        } else if (act === 'pin') {
          if (!confirm(`${n} 학생의 비밀번호를 새로 만들까요?\n지금 접속해 있는 기기에서는 로그아웃돼요.`)) return;
          const pin = newPin(new Set(Object.values(secrets)));
          await F.setDoc(F.doc(db, 'rooms', code, 'secrets', n), { pin });
          toast(`${n}의 새 비밀번호: ${pin}`);
        } else if (act === 'del') {
          if (!confirm(`${n} 학생을 명단에서 지울까요?\n이 학생의 마니또, 미션 기록, 받은 메시지도 함께 지워지고, 되돌릴 수 없어요.`)) return;
          const batch = F.writeBatch(db);
          for (const sub of ['chat', 'teacherMsgs', 'stickers']) {
            (await F.getDocs(F.collection(db, 'rooms', code, 'students', n, sub))).forEach(d => batch.delete(d.ref));
          }
          batch.delete(F.doc(db, 'rooms', code, 'secrets', n));
          batch.delete(F.doc(db, 'rooms', code, 'students', n));
          batch.update(roomRef, { students: F.arrayRemove(n) });
          await batch.commit();
          toast(`${n} 학생을 지웠어요`);
        }
        reload();
      } catch (e) { toast(errText(e)); }
    };
  });
}

boot();
