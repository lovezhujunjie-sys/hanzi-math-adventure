/* ══════════════════════════════════════════════════════════════
   汉字数学大冒险 · 主逻辑
   数据层（进度/星星/打卡）和界面层都在这里，通过 localStorage 持久化。
   ══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ─────────── 常量 ─────────── */
  const LS = 'hm_state_v1';
  const KIDS = {
    da: { id: 'da', name: '大宝', av: '🧒', tag: '小学二年级', lv: 'da' },
    er: { id: 'er', name: '二宝',   av: '👶', tag: '幼儿园小班', lv: 'er' }
  };
  const STUDY_SCREENS = ['screen-learn', 'screen-quiz', 'screen-timed', 'screen-mul', 'screen-trace'];

  /* ─────────── 状态 ─────────── */
  function blankProfile() {
    return {
      stars: 0, totalPlays: 0, perfectCount: 0, mulPassed: 0, hanziLearned: 0,
      days: {},                    // 'YYYY-MM-DD' → 学习秒数
      lastDay: '',
      levelStars: {},              // 关卡id → 历史最高星
      hanziSeen: {},               // 认过的字
      mulDone: {},                 // 点过的乘法口诀 key
      traced: {},                  // 写过的字（描红写满一格才算）→ {字:1}
      traceStars: 0,               // 已经因写字发出去的星星数，防重复发
      wrong: [],                   // 错题本 [{q,a,why,t}]
      stats: {},                   // 关卡id → {right,total}
      gamePlayedSec: 0,            // 今日已玩（秒），跨天清零
      gameDay: '',                 // gamePlayedSec 属于哪天
      gate: null,                  // 游戏乐园的门（每天重新挣）：{day, levels, keys, unlocked}
    };
  }
  /* 游戏时间的家长档位（可在家长设置里改，存进 S.gameCfg）
     🔴 2026-09-20 老曾拍板：**不再「学习赚时间」，进去就能玩**。
        起因是他报「游戏乐园不能玩」——查下来二宝账户的余额永远是 0:00，
        因为门槛是「学满 15 分钟才奖励 10 分钟」，而小班孩子很难坐够 15 分钟。
        而且打地鼠本身就在数数/认字/口算，把它锁起来逻辑不通。
        防沉迷改由「每日上限」这一道硬顶负责（原来那套 mode/tier/reward 已删）。 */
	  const DEFAULT_GAME_CFG = {
	    dailyCapMin: 30,     // 每天最多玩多少分钟（防沉迷硬顶）
	    sessionMin: 10,      // 单次进入最长玩多少分钟
	    unlockMin: 21,       // ① 每天有效学习满 21 分钟 → 游戏乐园开门（老曾 2026-09-20 拍板）
	    unlockLvDa: 2,       // ② 或者今天闯过 2 关（大宝）
	    unlockLvEr: 1        //    或者今天闯过 1 关（小班孩子也可以通过闯关解锁）
	  };
  function blankState() {
    return { cur: null, goal: 20, rate: 1, gameCfg: Object.assign({}, DEFAULT_GAME_CFG), opts: {}, profiles: { da: blankProfile(), er: blankProfile() } };
  }
  let S = blankState();
  let readOnly = false, lastSaved = null;
  function staleProgress() {
    readOnly = true;
    saveWarning('另一个页面更新了进度。这里已暂停保存，请刷新后再练习。');
  }
  window.addEventListener('storage', e => {
    if ((e.key === LS || e.key === null) && !readOnly && curScreen !== 'screen-kid') {
      try { if (localStorage.getItem(LS) !== lastSaved) staleProgress(); } catch (_) {}
    }
  });
  function saveWarning(msg) {
    const box = document.getElementById('save-warning');
    box.textContent = msg;
    box.classList.toggle('hide', !msg);
  }
  function load() {
    try {
      const text = localStorage.getItem(LS);
      if (text === null) { S = blankState(); lastSaved = null; return; }
      const raw = JSON.parse(text);
      const isObject = x => x && typeof x === 'object' && !Array.isArray(x);
      if (!isObject(raw) || !isObject(raw.profiles)) throw Error('无法读取档案');
      const next = Object.assign(blankState(), raw, {
        profiles: {}, gameCfg: Object.assign({}, DEFAULT_GAME_CFG, raw.gameCfg || {})
      });
      if (next.cur !== 'da' && next.cur !== 'er') next.cur = null;
      for (const id of ['da', 'er']) {
        const stored = raw.profiles[id];
        if (stored !== undefined && !isObject(stored)) throw Error('无法读取档案');
        const profile = Object.assign(blankProfile(), stored);
        if (!Array.isArray(profile.wrong) || !profile.wrong.every(isObject) ||
            !['days','levelStars','stats','mulDone','traced','hanziSeen'].every(k => isObject(profile[k]))) {
          throw Error('档案格式异常');
        }
        next.profiles[id] = profile;
      }
      S = next; lastSaved = text;
    } catch (e) {
      readOnly = true;
      saveWarning('暂时读不到进度，已保留原存档。本次练习不会保存，请让家长检查浏览器存储。');
    }
  }
  function save() {
    if (readOnly) return;
    try {
      if (localStorage.getItem(LS) !== lastSaved) { staleProgress(); return; }
      const text = JSON.stringify(S);
      if (text !== lastSaved) { localStorage.setItem(LS, text); lastSaved = text; }
      if (!document.getElementById('save-warning').classList.contains('hide')) saveWarning('');
    } catch (e) {
      saveWarning('进度还没存好。请让家长检查浏览器的存储空间，先别关闭页面。');
    }
  }
  const ME = () => S.profiles[S.cur] || blankProfile();
  const KID = () => KIDS[S.cur] || KIDS.da;

  /* ─────────── 日期 / 打卡 ─────────── */
  const dayKey = (d) => { const x = d || new Date(); return x.getFullYear() + '-' + String(x.getMonth()+1).padStart(2,'0') + '-' + String(x.getDate()).padStart(2,'0'); };
  function todaySec() { return ME().days[dayKey()] || 0; }
  function touchDay() {
    const p = ME(), k = dayKey();
    if (p.lastDay !== k) { p.lastDay = k; save(); }
  }
  function streak() {
    const p = ME(); let n = 0; const d = new Date();
    for (let i = 0; i < 400; i++) {
      const k = dayKey(d);
      if ((p.days[k] || 0) >= 60) { n++; d.setDate(d.getDate() - 1); }
      else if (i === 0) { d.setDate(d.getDate() - 1); }     // 今天还没学，不算断
      else break;
    }
    return n;
  }
  function addSec(n) {
    const p = ME(), k = dayKey();
    p.days[k] = (p.days[k] || 0) + n;
    p.lastDay = k;
    save();
    gateCheck();          // 学够 21 分钟那一刻要当场撒花开门（老曾要的"兑换感"）
  }

  /* ─────────── 游戏时长（每天上限 + 单次上限，玩时每秒扣减） ─────────── */
  const gameCfg = () => S.gameCfg || DEFAULT_GAME_CFG;
  /* 游戏里的小偏好（现在用它存贪吃蛇速度）：跟进度一起进 localStorage。
     🔴 老存档里没有 S.opts 这个字段，读的时候必须兜底，不能假定它存在。
     opt(k) 读、opt(k, v) 写（写会立刻存档）。 */
  function gameOpt(k, v) {
    if (!S.opts) S.opts = {};
    if (v === undefined) return S.opts[k];
    S.opts[k] = v; save();
    return v;
  }

  /* ═══════════ 游戏乐园的门（2026-09-20 老曾拍板）═══════════
     规则：**每天都要重新挣一次**，两条路任选一条达成即开门，当天有效：
       ① 今天有效学习 ≥ unlockMin 分钟（就是首页「今日 N 分钟」同一份计数：
          只算学习界面 + 页面在前台 + 2 分钟内有操作，挂机不算）；
       ② 或者今天闯过 unlockLvDa / unlockLvEr 个关卡（正确率 ≥60% 才有星，同一关重刷只算一次）。
     老曾原话：「每天点进去之后要连续学习21分钟之后才能进入游戏乐园板块,
               如果用户直接点击游戏乐园板块提示先学习21分钟,或者在闯关游戏里面获得一定的闯关才能进入游戏乐园」。
     「连续」按**累计**实现（中间离开学习屏不打断）—— 这条口径跟他确认过。

     🔴 三条不许动的规矩（都是拿今天上午那次故障换来的，见 SKILL.md 与交接文档）：
       一、**不做倒计时余额**。余额会归零、还在界面上看不出来（二宝那次就是：卡片点得动，
           进去就被踢回）。这里只有「开没开」，开了当天一直有效，玩到一半不会被锁回去。
       二、**两个孩子分开算**：哥哥学满不给弟弟开门（各自存各自的 gate）。
       三、**门槛必须够得着**：二宝默认只要 1 关，家长页能改。 */
  const gateCfgMin = () => gameCfg().unlockMin || DEFAULT_GAME_CFG.unlockMin;
  const gateLvNeed = () => {
    const c = gameCfg();
    return S.cur === 'er' ? (c.unlockLvEr || DEFAULT_GAME_CFG.unlockLvEr)
                          : (c.unlockLvDa || DEFAULT_GAME_CFG.unlockLvDa);
  };
  function gateState() {                        // 今天的这一份（跨天自动重置）
    const p = ME(), k = dayKey();
    if (!p.gate || p.gate.day !== k) p.gate = { day: k, levels: 0, keys: {}, unlocked: false };
    if (!p.gate.keys) p.gate.keys = {};
    return p.gate;
  }
  function gateInfo() {
    const g = gateState(), need = gateCfgMin() * 60, have = todaySec();
    const lvNeed = gateLvNeed(), lvHave = Object.keys(g.keys).length;
    const byTime = have >= need, byLv = lvHave >= lvNeed;
    const open = !!(g.unlocked || byTime || byLv);
    return {
      open: open, unlocked: !!g.unlocked, byTime: byTime, byLv: byLv,
      have: have, need: need, minsLeft: Math.max(0, Math.ceil((need - have) / 60)),
      lvHave: lvHave, lvNeed: lvNeed, lvLeft: Math.max(0, lvNeed - lvHave),
      mins: gateCfgMin()
    };
  }
  function gateLockLine(gi) {
    return '🔒 再学 ' + gi.minsLeft + ' 分钟，或者今天再闯 ' + gi.lvLeft + ' 关';
  }
  /* 闯过一关（调用方只在正确率 ≥60%、也就是拿到星时喊）。
     同一关重刷只算一次 —— 否则孩子把同一关刷两遍就开门了。 */
  function gateLevelDone(key) {
    const g = gateState();
    const kk = key || ('once' + Date.now());
    if (g.keys[kk]) return;
    g.keys[kk] = 1;
    save();
    gateCheck();
  }
  /* 达成的**那一刻**给一次反馈（撒花 + 提示），并把首页卡片刷成已开门 */
  let GATE_MEMO = null;
  function gateCheck() {
    const info = gateInfo();
    const was = GATE_MEMO;
    /* 🔴 先把账记上再庆祝：庆祝里可能要 goHome() 重画首页，而 goHome() 又会调回 gateCheck() ——
       后记的话第二次进来 GATE_MEMO 还是 false，就会无限递归把页面卡死（2026-09-20 踩到）。 */
    GATE_MEMO = info.open;
    if (info.open && was === false) {
      confetti(18); sfx.ok();
      toast('🎉 游戏乐园开门啦！');
      if (curScreen === 'screen-home') goHome();
    }
    return info;
  }
  /* 家长页的「今天直接放行」：只给当前这个孩子、只给今天 */
  function gateForceOpen() {
    const g = gateState();
    g.unlocked = true;
    save();
    gateCheck();
  }
  function hideGatePop() {
    const el = document.getElementById('gate-pop');
    if (el) el.classList.add('hide');
  }
  function gatePrompt(gi) {
    const pop = document.getElementById('gate-pop');
    if (!pop) return;
    document.getElementById('gate-ds').innerHTML =
      '先学习 <b>' + gi.mins + ' 分钟</b>，或者今天闯过 <b>' + gi.lvNeed + '</b> 关，就能进去玩。<br>' +
      '<span class="gate-now">今天已经学了 <b>' + Math.floor(gi.have / 60) + '</b> 分钟 · 闯过 <b>' + gi.lvHave + '</b> 关</span>';
    pop.classList.remove('hide');
    sfx.no();
  }
  function gameDayRoll() {                 // 跨天把「今日已玩」清零
    const p = ME(), k = dayKey();
    if (p.gameDay !== k) { p.gameDay = k; p.gamePlayedSec = 0; save(); }
  }
  function gameRemainSec() {               // 今天还能玩几秒 = 每日上限 − 今天已玩
    gameDayRoll();
    const p = ME(), cap = gameCfg().dailyCapMin * 60;
    return Math.max(0, cap - (p.gamePlayedSec || 0));
  }
  function spendGameSec(n) {               // 记当日已玩（上限到了就由 gameRemainSec 归零）
    gameDayRoll();
    const p = ME();
    p.gamePlayedSec = (p.gamePlayedSec || 0) + n;
    save();
  }

  /* ─────────── 声音 ─────────── */
  let VOICE = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices() || [];
    const zh = vs.filter(v => /zh|cmn|Chinese/i.test(v.lang + ' ' + v.name));
    if (!zh.length) return;
    const best = ['Tingting', '婷婷', 'Ting-Ting', 'Xiaoxiao', '晓晓', 'Meijia', 'Sinji', 'Yaoyao']
      .map(n => zh.find(v => v.name.includes(n))).find(Boolean);
    VOICE = best || zh.find(v => /zh[-_]CN/i.test(v.lang)) || zh[0];
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function speak(text, rate) {
    if (!text || !('speechSynthesis' in window)) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(String(text));
      u.lang = 'zh-CN'; if (VOICE) u.voice = VOICE;
      u.rate = rate || S.rate || 1;
      u.pitch = 1.05;
      speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* 音效：Web Audio 现场合成，零文件 */
  let AC = null;
  function ac() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } return AC; }
  function beep(freq, dur, type, vol, delay) {
    const c = ac(); if (!c) return;
    const t0 = c.currentTime + (delay || 0);
    const o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol || 0.16, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + dur + 0.02);
  }
  const sfx = {
    ok()  { beep(880, 0.12, 'sine', 0.14); beep(1320, 0.16, 'sine', 0.12, 0.09); },
    no()  { beep(240, 0.18, 'sawtooth', 0.10); beep(180, 0.22, 'sawtooth', 0.09, 0.1); },
    tap() { beep(660, 0.05, 'square', 0.05); },
    win() { [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.22, 'sine', 0.13, i * 0.11)); }
  };

  /* ─────────── 撒花 / 提示 ─────────── */
  function confetti(n) {
    const box = document.getElementById('confetti');
    if (!box) return;
    const emo = ['🎉','⭐','✨','🌟','🎊','💛','🏆'];
    for (let i = 0; i < (n || 14); i++) {
      const s = document.createElement('span');
      s.className = 'cf';
      s.textContent = emo[Math.floor(Math.random() * emo.length)];
      s.style.left = Math.random() * 100 + '%';
      s.style.animationDuration = (1.6 + Math.random() * 1.2) + 's';
      s.style.animationDelay = (Math.random() * 0.3) + 's';
      s.style.fontSize = (16 + Math.random() * 18) + 'px';
      box.appendChild(s);
      setTimeout(() => s.remove(), 3200);
    }
  }
  let toastT = null;
  function toast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1600);
  }
  function combo(n) {
    if (n < 2) return;
    const c = document.getElementById('combo');
    if (!c) return;
    c.textContent = n >= 5 ? '🔥 连对 ' + n + ' 题！' : '👍 连对 ' + n + ' 题';
    c.classList.remove('on'); void c.offsetWidth; c.classList.add('on');
  }

  /* ─────────── 屏幕切换 ─────────── */
  let curScreen = 'screen-kid';
  /* 点字注音的开机冷静期从这一刻起算（见 bindPyTap ①）。
     🔴 取 load 而不是脚本执行时刻：浏览器补发那次点击是在**加载完成之后**，
        而慢网下「加载完成」离脚本执行可能差出一两秒——从脚本执行起算会漏挡。 */
  let BOOT_AT = Date.now();
  window.addEventListener('load', () => { BOOT_AT = Date.now(); });
  function showScreen(id) {
    // 离开时撤销这一轮的自动翻题和连读，尤其不能替新切换的孩子答题或发星。
    if (curScreen === 'screen-quiz' && id !== curScreen && Q) clearTimeout(Q.advance);
    if (curScreen === 'screen-mul' && id !== curScreen) stopReciting();
    if (curScreen === 'screen-timed' && id !== curScreen && T) clearInterval(T.timer);
    document.querySelectorAll('.screen').forEach(el => el.classList.toggle('on', el.id === id));
    curScreen = id;
    window.scrollTo(0, 0);
    pyHide();          /* 切屏必须收掉注音气泡——它是 fixed 定位的，不收就会漂在新屏幕上 */
    hideGatePop();     /* 同上：锁门提示也是浮层，跨屏不收会漂到别的屏上 */
    setPageLock(id === 'screen-trace');   /* 写一写整页锁死，离屏立刻解锁 */
  }

  /* ═══════════ 写一写：整页锁死 ═══════════
     老曾 2026-09-20 的原话：「我进入写一写页面，整个就完全锁定不能动，有一锁，
     这样页面不动才能保证我能正常书写」。

     为什么非锁不可：孩子用手指竖直往下写时，iOS Safari 会把这串触摸当成**翻页/回弹手势**，
     页面跟着手指动，竖向笔迹就被整页滚动抢走——横着写没事（页面横着不会滚），
     症状正是「一写竖笔顺就写不了」。
     🔴 光靠 CSS `overflow:hidden` 挡不住 iOS 的橡皮筋回弹和「overscroll」，
        所以再加一道运行时的总闸：锁着的时候，屏幕上任何**单指**滑动都不产生位移
        （双指留给缩放，不抢）。 */
  let pageLocked = false;
  function setPageLock(on) {
    pageLocked = !!on;
    document.documentElement.classList.toggle('lock-scroll', pageLocked);
    if (pageLocked) { try { window.scrollTo(0, 0); } catch (e) {} }
  }
  document.addEventListener('touchmove', e => {
    if (!pageLocked) return;
    if (e.touches && e.touches.length > 1) return;      // 双指缩放还给他
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  let lastAct = Date.now();
  document.addEventListener('pointerdown', () => { lastAct = Date.now(); }, true);

  /* 打卡计时：只在学习界面、页面可见、且 2 分钟内有操作时才算 */
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (STUDY_SCREENS.indexOf(curScreen) < 0) return;
    if (Date.now() - lastAct > 120000) return;
    addSec(5);
  }, 5000);

  /* ═══════════ 选小朋友 ═══════════ */
  function renderKids() {
    const box = document.getElementById('kid-grid');
    box.innerHTML = '';
    Object.values(KIDS).forEach(k => {
      const p = S.profiles[k.id];
      const st = p.stars;
      const el = document.createElement('button');
      el.className = 'kid-card ' + k.id;
      el.innerHTML = '<div class="kid-avatar">' + k.av + '</div>' +
        '<div class="kid-name">' + k.name + '</div>' +
        '<div class="kid-tag">' + k.tag + '</div>' +
        '<div class="kid-tag" style="margin-top:8px;color:var(--brand);font-weight:700">⭐ ' + st + '</div>';
      el.onclick = () => {
        // 另一页可能刚写入了另一个孩子的练习，选人前先读最新档案。
        if (!readOnly) {
          try { if (localStorage.getItem(LS) !== lastSaved) load(); }
          catch (_) { staleProgress(); }
        }
        S.cur = k.id; save(); sfx.tap(); goHome();
      };
      box.appendChild(el);
    });
  }

  /* ═══════════ 首页 ═══════════ */
  const qiCount = () => Object.values(HANZI_QI).reduce((a, g) => a + g.words.length, 0);
  const HOME_MODS = {
    da: [
      /* 关卡数现算，别写死——加了关卡忘了改文案，首页就会说假话 */
      { goto: 'math',   wide: true, ico: '🚀', tt: '数学闯关',
        ds: LEVELS.da.math.length + ' 个关卡，答对拿星星', color: 'blue' },
      { goto: 'timed',  ico: '⏱️', tt: '限时口算', ds: '60 秒，看能答对几题' },
      { goto: 'mul',    ico: '🔢', tt: '乘法口诀', ds: '点一句听一句' },
      { goto: 'hanzi',  ico: '🔤', tt: '认汉字', ds: '二年级字库 · 拼音组词' },
      { goto: 'trace',  ico: '✍️', tt: '写一写', ds: '手指描红练笔画' },
      { goto: 'games',  ico: '🎮', tt: '游戏乐园', ds: '五款小游戏 · 边玩边学', color: 'pink' },
      { goto: 'stars',  ico: '🏆', tt: '星星奖章', ds: '错题本 · 学习报告' }
    ],
    er: [
      { goto: 'hanzi',  wide: true, ico: '🔤', tt: '认字卡',
        ds: qiCount() + ' 个字，每个都配图配声音', color: 'orange' },
      { goto: 'math',   ico: '🚀', tt: '数学游戏', ds: '数一数 · 比多少 · 找规律' },
      { goto: 'mul',    ico: '🔢', tt: '数到十', ds: '一、二、三…十' },
      { goto: 'trace',  ico: '✍️', tt: '描一描', ds: '用手指写大字' },
      { goto: 'games',  ico: '🎮', tt: '游戏乐园', ds: '五款小游戏 · 边玩边学', color: 'pink' },
      { goto: 'stars',  ico: '🏆', tt: '我的星星', ds: '错题本 · 学习报告' }
    ]
  };
  // 每个孩子自己的下一步。先复习没答对的，再根据今天已过的关卡推荐数学和认字。
  function renderMission(p, pending) {
    const task = document.getElementById('home-task');
    const offer = (icon, hint, name, fn) => {
      document.getElementById('task-icon').textContent = icon;
      document.getElementById('task-kicker').textContent = hint;
      document.getElementById('task-title').textContent = name;
      task.onclick = () => { sfx.tap(); fn(); };
    };
    if (pending.length) {
      const batch = pending.slice(0, 5);
      return offer('🎯', '还有 ' + pending.length + ' 道待复习', '再练 ' + batch.length + ' 道题',
        () => startReview(batch, goHome));
    }
    const done = gateState().keys, levels = LEVELS[S.cur].math;
    const mathDone = levels.some(m => done[m.id]);
    const readDone = Object.keys(done).some(k => k.startsWith('hanzi_quiz#'));
    if (mathDone && !readDone) {
      return offer('📚', '换换脑筋 · 10 题', '认字闯关', () => startHanziQuiz(hanziPool(), null, goHome));
    }
    const level = levels.filter(m => !done[m.id]).sort((a, b) =>
      (p.levelStars[a.id] || 0) - (p.levelStars[b.id] || 0))[0] || levels[0];
    offer(level.icon, '今天练一练 · ' + level.n + ' 题', level.name, () => startMath(level, goHome));
  }
  const studyTime = sec => sec < 60 && sec > 0 ? sec + ' 秒' : Math.floor(sec / 60) + ' 分钟';
  function goHome() {
    if (!S.cur) { showScreen('screen-kid'); return; }
    const k = KID(), p = ME();
    document.getElementById('home-av').textContent = k.av;
    document.getElementById('home-name').textContent = k.name;
    const sec = todaySec();
    document.getElementById('home-sub').textContent = sec >= S.goal * 60
      ? '今日目标达成啦！' : '今日目标 ' + S.goal + ' 分钟';
    const short = sec > 0 && sec < 60;
    document.getElementById('st-min').innerHTML = (short ? sec : Math.floor(sec / 60)) +
      '<span class="u">' + (short ? '秒' : '分') + '</span>';
    document.getElementById('st-star').textContent = p.stars;
    document.getElementById('st-streak').innerHTML = streak() + '<span class="u">天</span>';

    const pending = reviewable(p.wrong).filter(w => !w.reviewed);
    const grid = document.getElementById('home-mods');
    grid.innerHTML = '';
    const gi = gateCheck();                       // 顺手把"刚打开门"那一刻的撒花补上
    (HOME_MODS[S.cur] || []).forEach(m => {
      const isGames = m.goto === 'games';
      const locked = isGames && !gi.open;
      const el = document.createElement('button');
      el.className = 'mod' + (m.wide ? ' wide' : '') + (locked ? ' gate-locked' : '') + (isGames && gi.open ? ' gate-open' : '');
      const ds = isGames ? (locked ? gateLockLine(gi) : (gi.unlocked || gi.byLv || gi.byTime ? '🎉 今天已经开门了 · 五款小游戏' : m.ds)) : m.ds;
      el.innerHTML = '<div class="ico">' + (locked ? '🔒' : m.ico) + '</div>' +
        '<div class="' + (m.wide ? 'txt' : '') + '"><div class="tt">' + m.tt + '</div><div class="ds">' + ds + '</div></div>';
      el.onclick = () => {
        sfx.tap();
        if (locked) { gatePrompt(gi); return; }    // 老曾要的：直接点就提示"先学习 21 分钟"
        route(m.goto);
      };
      if (m.goto === 'stars' && pending.length) {
        el.classList.add('review-link');
        el.setAttribute('aria-describedby', 'task-kicker');
        grid.prepend(el);
      } else grid.appendChild(el);
    });

    renderMission(p, pending);
    const td = document.getElementById('home-today');
    const rows = Object.keys(p.days).filter(d => p.days[d] > 0).sort().slice(-7).reverse()
      .map(d => '<div class="list-row"><span class="k">' + esc(d) + '</span><span class="v">' +
        studyTime(p.days[d]) + '</span></div>');
    td.innerHTML = rows.length ? rows.join('') : '<div class="empty-tip">还没开始，随便挑一个玩吧 👆</div>';
    showScreen('screen-home');
  }

  function route(g) {
    if (g === 'math')  return openMathMap();
    if (g === 'hanzi') return openHanziMap();
    if (g === 'timed') return openTimedMenu();
    if (g === 'mul')   return openMul();
    if (g === 'trace') return openTrace();
    if (g === 'games') return openGames();
    if (g === 'stars') return openStars();
  }

  /* ═══════════ 关卡地图 / 主题选择 ═══════════ */
  let MAP_CTX = null;   // {kind:'math'|'hanzi', ...}
  function openMathMap() {
    const lv = LEVELS[S.cur];
    MAP_CTX = { kind: 'math', lv };
    document.getElementById('map-title').textContent = '🚀 数学闯关';
    const p = ME();
    const total = lv.math.length;
    const got = lv.math.filter(m => (p.levelStars[m.id] || 0) > 0).length;
    document.getElementById('map-star').textContent = '⭐ ' + p.stars;
    document.getElementById('map-sub').textContent = '已通关 ' + got + ' / ' + total +
      ' 关。每关 3 星，全对才能拿满 ⭐⭐⭐。点哪个都可以，没有锁。';
    document.getElementById('map-foot').textContent = '答错的题会自动进错题本，回家可以复习';
    const grid = document.getElementById('map-grid');
    grid.innerHTML = '';
    lv.math.forEach(m => {
      const st = p.levelStars[m.id] || 0;
      const el = document.createElement('div');
      el.className = 'map-item' + (st > 0 ? ' done' : '');
      el.innerHTML = '<div class="mi-ico">' + m.icon + '</div><div class="mi-name">' + m.name + '</div>' +
        '<div class="mi-desc">' + m.desc + '</div>' +
        '<div class="mi-stars">' + [1,2,3].map(i => i <= st ? '⭐' : '<span class="off">⭐</span>').join('') + '</div>';
      el.onclick = () => { sfx.tap(); startMath(m); };
      grid.appendChild(el);
    });
    showScreen('screen-map');
  }

  /* ═══════════ 认汉字：两套数据，统一成一种「字表」 ═══════════
     二宝 HANZI_QI = { 主题: {icon, words:[{z,py,pic,ci,ju}]} }
     大宝 HANZI_G2 = { books:[{short, units:[{u,name,theme,emoji,xie,shi}]}] }，xie/shi 是
                     [汉字,拼音,组词1,组词2] 的紧凑数组（1100 多个字，省字节）
     统一成：{ key, name, icon, sub, words:[{z,py,ci,pic,ju,book,unit,kind}] }
     🔴 只在 hanziGroups() 这一处转换——下游（地图/认字卡/闯关/描红）都吃同一种结构，
        免得四处各解各的、改一处漏三处。 */
  let G2_BOOK = 's1';                       // 大宝当前在看哪一册
  /* bookId 不传＝当前翻到的那一册。学习报告要跨册统计，就得能按 id 点名要哪一册
     （分组的 key 格式只在下面这一处拼，别在报告里照着拼一遍）。 */
  function hanziGroups(bookId) {
    if (S.cur === 'er') {
      return Object.keys(HANZI_QI).map(k => {
        const g = HANZI_QI[k];
        return { key: k, name: k, icon: g.icon || '📖', sub: '', words: g.words,
                 kind: 'theme', book: 'qi' };
      });
    }
    const b = HANZI_G2.books.find(x => x.id === (bookId || G2_BOOK)) || HANZI_G2.books[0];
    const out = [];
    for (const kind of ['xie', 'shi']) {
      for (const u of b.units) {
        const rows = u[kind];
        if (!rows || !rows.length) continue;
        out.push({
          key: b.id + '-' + kind + '-' + u.u,
          name: u.name,
          u: u.u,
          /* 🔴 单元卡上不重复写「要会写的字」——上面那行「✍️ 写字表」已经说过了，
             卡片上再写一遍就是三行废话。有主题名就显示主题名，没有就留空。 */
          icon: u.emoji || '',
          sub: u.theme || '',
          kind: kind,
          book: b.short,
          words: rows.map(r => ({ z: r[0], py: r[1], ci: [r[2], r[3]], book: b.short, unit: u.name, kind: kind }))
        });
      }
    }
    return out;
  }
  const allHanziGroups = () => S.cur === 'da'
    ? HANZI_G2.books.flatMap(b => hanziGroups(b.id)) : hanziGroups();
  const countHanzi = list => list.reduce((a, g) => a + g.words.length, 0);
  const hanziPool = () => (S.cur === 'er')
    ? Object.values(HANZI_QI).reduce((a, x) => a.concat(x.words), [])
    : HANZI_G2.pool();

  function openHanziMap() {
    MAP_CTX = { kind: 'hanzi' };
    const er = S.cur === 'er';
    const groups = hanziGroups();
    const all = hanziPool();
    document.getElementById('map-title').textContent = '🔤 认汉字';
    document.getElementById('map-star').textContent = '📖 ' + ME().hanziLearned;
    document.getElementById('map-sub').textContent = er
      ? '一共 ' + groups.length + ' 组、' + countHanzi(groups) + ' 个字，都是能看图联想的基础字。'
      : '部编版二年级上册 + 下册，' + all.length + ' 个不重复的生字。✍️是第一遍要会写的，👀是认得就行的。';
    document.getElementById('map-foot').textContent = '点一组进去，一个一个认，认完记得点 🔊 听一遍';
    const grid = document.getElementById('map-grid');
    grid.innerHTML = '';

    const testBtn = document.createElement('div');
    testBtn.className = 'map-item big';
    testBtn.innerHTML = '<div class="mi-ico">⚡</div><div style="flex:1"><div class="mi-name">认字闯关</div>' +
      '<div class="mi-desc">' + (er ? '看图选字 · 看拼音选字' : '看拼音选字 · 看字选拼音 · 看字选词') + '</div></div>';
    testBtn.onclick = () => { sfx.tap(); startHanziQuiz(all, null); };
    grid.appendChild(testBtn);

    if (!er) {
      /* 册切换：一次只显示一册，否则 16 个单元铺一屏太乱 */
      const bar = document.createElement('div');
      bar.style.cssText = 'grid-column:1/-1;display:flex;gap:8px;margin:2px 0 2px';
      HANZI_G2.books.forEach(b => {
        const c = document.createElement('button');
        c.className = 'chip' + (b.id === G2_BOOK ? ' on' : '');
        c.textContent = b.name;
        c.onclick = () => { sfx.tap(); G2_BOOK = b.id; openHanziMap(); };
        bar.appendChild(c);
      });
      grid.appendChild(bar);
    }

    let lastKind = null;
    groups.forEach(g => {
      if (!er && g.kind !== lastKind) {
        lastKind = g.kind;
        const h = document.createElement('div');
        h.className = 'sect-title';
        h.style.cssText = 'grid-column:1/-1;margin:14px 0 2px';
        h.innerHTML = g.kind === 'xie'
          ? '✍️ 写字表 <span class="hint">第一遍要会写的字</span>'
          : '👀 识字表 <span class="hint">认得出来就行</span>';
        grid.appendChild(h);
      }
      const n = g.words.length;
      const seen = g.words.filter(w => ME().hanziSeen[w.z]).length;
      const el = document.createElement('div');
      el.className = 'map-item' + (seen >= n ? ' done' : '');
      /* 有主题就显示主题 emoji，没有就用单元号——16 张卡片全顶一个 ✍️ 既认不出谁是谁，
         也白占一行高度。再露出 4 个样字，孩子一眼知道这单元学啥。 */
      const head = g.icon ? '<div class="mi-ico">' + g.icon + '</div>'
                          : '<div class="mi-num">' + (g.u || '') + '</div>';
      const sample = g.words.slice(0, 4).map(w => w.z).join(' ');
      el.innerHTML = head + '<div class="mi-name">' + g.name + '</div>' +
        '<div class="mi-desc">' + (g.sub ? g.sub + '<br>' : '') + n + ' 个字 · 认了 ' + seen + '</div>' +
        '<div class="mi-sample kai">' + sample + '</div>';
      el.onclick = () => { sfx.tap(); openLearn(g.key); };
      grid.appendChild(el);
    });
    showScreen('screen-map');
  }

  /* ═══════════ 认字卡（学习模式） ═══════════ */
  let LEARN = null;
  function openLearn(key, idx) {
    const g = hanziGroups().find(x => x.key === key);
    if (!g) return;
    LEARN = { g, key, list: g.words, i: idx || 0 };
    document.getElementById('learn-title').textContent = g.name + (g.book && g.book !== 'qi' ? '（' + g.book + '）' : '');
    renderLearn();
    showScreen('screen-learn');
  }
  function renderLearn() {
    const w = LEARN.list[LEARN.i];
    const pic = document.getElementById('learn-pic');
    pic.textContent = w.pic || '';
    document.getElementById('learn-hz').textContent = w.z;
    document.getElementById('learn-py').textContent = w.py;
    /* 组词做成能点的按钮：二年级的字大多没法配图，「词」就是它的场景，
       点一下就念出来，孩子听得到这个词怎么用。 */
    const info = document.getElementById('learn-info');
    info.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'ci-wrap';
    (w.ci || []).forEach(c => {
      const b = document.createElement('button');
      b.className = 'ci-chip';
      b.innerHTML = c + '<span class="sp">🔊</span>';
      b.onclick = () => speak(c);
      wrap.appendChild(b);
    });
    info.appendChild(wrap);
    const ju = document.getElementById('learn-ju');
    if (w.ju) { ju.innerHTML = w.ju; ju.classList.remove('hide'); }
    else if (w.book && w.book !== 'qi') {
      /* 没有例句就不编——编错了比不写更糟。改成告诉孩子在课本的哪儿 */
      ju.innerHTML = '📚 部编版二年级' + (w.book === '二上' ? '上册' : '下册') + ' · ' + w.unit +
        (w.kind === 'xie' ? ' · 写字表' : ' · 识字表');
      ju.classList.remove('hide');
    } else { ju.innerHTML = ''; ju.classList.add('hide'); }
    document.getElementById('learn-pos').textContent = (LEARN.i + 1) + ' / ' + LEARN.list.length;
    // 记录认过的字
    const p = ME();
    if (w.z && !p.hanziSeen[w.z]) {
      p.hanziSeen[w.z] = 1;
      p.hanziLearned = Object.keys(p.hanziSeen).length;
      save();
    }
    speak(w.z);
  }

  /* ═══════════ 通用闯关引擎 ═══════════ */
  let Q = null;
  function startQuiz(cfg) {
    // cfg: {title, n, make, key, backFn} 或 {title, list, key, backFn}（题目已经生成好）
    if (Q) clearTimeout(Q.advance);
    Q = { cfg, i: 0, right: 0, wrongs: [], combo: 0, list: [] };
    if (cfg.list) Q.list = cfg.list.slice();
    else for (let i = 0; i < cfg.n; i++) Q.list.push(cfg.make());
    document.getElementById('quiz-title').textContent = cfg.title;
    document.getElementById('quiz-result').classList.add('hide');
    document.getElementById('quiz-body').classList.remove('hide');
    showScreen('screen-quiz');
    renderQ();
  }
  function renderQ() {
    if (!Q) return;
    window.scrollTo(0, 0);
    if (Q.i >= Q.list.length) return showResult();
    document.getElementById('numpad').classList.remove('hide');
    document.getElementById('answer-ok').classList.remove('hide');
    const q = Q.list[Q.i];
    document.getElementById('quiz-count').textContent = (Q.i + 1) + '/' + Q.list.length;
    document.getElementById('quiz-bar').style.width = (Q.i / Q.list.length * 100) + '%';
    const big = document.getElementById('q-big'), em = document.getElementById('q-emoji'), sub = document.getElementById('q-sub');
    big.innerHTML = q.big || '';
    big.classList.toggle('hide', !q.big);
    big.classList.toggle('hz', !!q.bigHz);
    em.innerHTML = q.emoji || '';
    em.classList.toggle('hide', !q.emoji);
    sub.innerHTML = q.story ? '<b>' + (q.sub || '') + '</b><div style="margin-top:8px;font-size:17px;color:var(--ink)">' + q.story + '</div>' : (q.sub || '');
    document.getElementById('q-feedback').classList.add('hide');
    document.getElementById('q-feedback').innerHTML = '';
    document.getElementById('q-next').classList.add('hide');
    document.getElementById('q-next').onclick = null;

    const chBox = document.getElementById('q-choices');
    const ansBox = document.getElementById('q-answer-area');
    if (q.input) {
      chBox.innerHTML = ''; chBox.classList.add('hide');
      ansBox.classList.remove('hide');
      Q.typed = '';
      renderTyped();
      renderPad();
    } else {
      ansBox.classList.add('hide');
      chBox.classList.remove('hide');
      /* 3 个短符号（> < =）横排三列，别排成一竖列白白占掉半屏 */
      chBox.className = 'choices' +
        (q.choices.length <= 3 ? (q.choiceClass === 'sym' ? ' three' : ' one') : '');
      chBox.innerHTML = '';
      q.choices.forEach(c => {
        const b = document.createElement('button');
        b.className = 'choice' + (q.choiceClass ? ' ' + q.choiceClass : (isHanzi(c) ? ' hz' : ''));
        b.innerHTML = c;
        b.onclick = () => answer(c, b);
        chBox.appendChild(b);
      });
    }
    speakQ(q);
  }
  const isHanzi = s => /^[一-龥]$/.test(String(s).replace(/<[^>]+>/g, ''));
  function speakQ(q) {
    const t = q.say || String(q.big || '').replace(/<[^>]+>/g, '');
    if (t) speak(t);
  }
  function renderTyped() {
    const box = document.getElementById('answer-box');
    box.innerHTML = Q.typed ? Q.typed : '<span class="caret"></span>';
  }
  function renderPad() {
    const pad = document.getElementById('numpad');
    pad.innerHTML = '';
    /* 有余数的除法要写「5……2」，键盘上得给一个「……」键；
       普通口算不需要，就把这一格还给「⌫」（底下本来就有独立的「确定」按钮）。 */
    const sep = !!(Q.list[Q.i] && Q.list[Q.i].padSep);
    const keys = ['1','2','3','4','5','6','7','8','9',
                  sep ? '……' : '⌫', '0', sep ? '⌫' : '✓'];
    keys.forEach(k => {
      const b = document.createElement('button');
      b.textContent = k;
      if (k === '……') b.style.fontSize = '30px';   // 省略号本身小，不放大根本看不清
      b.onclick = () => {
        sfx.tap();
        if (Q.locked) return;
        if (k === '⌫') Q.typed = Q.typed.slice(0, Q.typed.endsWith('……') ? -2 : -1);
        else if (k === '✓') return answer(Q.typed);
        else if (k === '……') { if (Q.typed.indexOf('……') < 0) Q.typed += '……'; }
        else if (Q.typed.length < 6) Q.typed += k;
        renderTyped();
      };
      pad.appendChild(b);
    });
  }
  function answer(val, btn) {
    if (!Q || Q.locked || curScreen !== 'screen-quiz' || Q.i >= Q.list.length) return;
    const q = Q.list[Q.i];
    if (q.input && !val) { toast('先写上答案哦'); return; }
    Q.locked = true;
    if (q.input) {
      document.getElementById('numpad').classList.add('hide');
      document.getElementById('answer-ok').classList.add('hide');
    }
    const ok = String(val) === String(q.answer);
    const round = Q;
    const advance = () => {
      if (Q !== round || curScreen !== 'screen-quiz' || Q.list[Q.i] !== q) return;
      Q.locked = false; Q.i++; renderQ();
    };
    if (q._review) q._review.reviewed = ok;
    const fb = document.getElementById('q-feedback');
    if (ok) {
      Q.right++; Q.combo++;
      sfx.ok(); confetti(8); combo(Q.combo);
      if (btn) btn.classList.add('right');
      fb.className = 'feedback ok';
      fb.innerHTML = '✅ 答对啦！' + (q.why ? '<span class="why">' + q.why + '</span>' : '') + (q.whyHtml || '');
      fb.classList.remove('hide');
      record(q, true);
      Q.advance = setTimeout(advance, q.whyHtml ? 1900 : 1000);
    } else {
      Q.combo = 0;
      sfx.no();
      if (btn) btn.classList.add('wrong');
      document.querySelectorAll('#q-choices .choice').forEach(b => {
        if (b.textContent.trim() === String(q.answer).trim()) b.classList.add('right');
        else if (b !== btn) b.classList.add('dim');
      });
      fb.className = 'feedback no';
      fb.innerHTML = '再想想～ 正确答案是 <b>' + q.answer + '</b>' +
        (q.why ? '<span class="why">' + q.why + '</span>' : '') + (q.whyHtml || '') +
        revealHtml(q);
      fb.classList.remove('hide');
      bindReveal(fb);
      const entry = q._review || addWrong(q, val);
      Q.wrongs.push({ entry, q: wrongLabel(q), you: String(val), a: String(q.answer), why: q.why });
      record(q, false);
      const nx = document.getElementById('q-next');
      nx.classList.remove('hide');
      nx.textContent = Q.i === Q.list.length - 1 ? '看成绩 →' : '下一题 →';
      nx.onclick = () => { sfx.tap(); advance(); };
    }
    // 小屏上收起键盘后保证讲解和下一步看得见。下一题再回到题面。
    const bottom = ok ? fb : document.getElementById('q-next');
    if (bottom.getBoundingClientRect().bottom > window.innerHeight) {
      bottom.scrollIntoView({ block: 'nearest' });
      if (fb.getBoundingClientRect().top < 0) fb.scrollIntoView({ block: 'start' });
    }
  }
  /* 答错之后把这道题的每个选项念什么摊出来（点一下就念）。
     🔴 只在答错时出现：这时答案已经公布了，揭示不再算泄题；
        答对时也不揭示，是怕拖慢孩子连对时候的节奏。 */
  function revealHtml(q) {
    if (!q.reveal || !q.reveal.items || !q.reveal.items.length) return '';
    const cards = q.reveal.items.map(it =>
      '<button class="rv-card' + (it.ans ? ' ans' : '') + '" data-say="' + esc(it.t) + '">' +
      '<span class="' + (it.t.length > 1 ? 'w' : 'z') + '">' + it.t + '</span>' +
      (it.py ? '<span class="p">' + it.py + '</span>' : '') + '</button>').join('');
    return '<span class="rv"><span class="rv-t">这几个都念什么？点一下就念给你听 👇</span>' +
           '<span class="rv-row">' + cards + '</span></span>';
  }
  function bindReveal(root) {
    root.querySelectorAll('.rv-card').forEach(b => {
      b.onclick = () => { sfx.tap(); speak(b.getAttribute('data-say')); };
    });
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  function record(q, ok) {
    const p = ME(), key = q._key || 'misc';
    const s = p.stats[key] = p.stats[key] || { right: 0, total: 0 };
    s.total++; if (ok) { s.right++; }
    save();
  }
  /* 一份成绩统计压成一行「对/总 · xx%」；没练过就给句人话，别显示 0% 。 */
  function statLine(s, empty) {
    if (!s || !s.total) return empty;
    return s.right + ' / ' + s.total + ' 对 · ' + Math.round(s.right / s.total * 100) + '%';
  }
  /* 记一道错题。
     `src` 是「怎么把这题再出一道」的凭据，错题本靠它才能练（见 startReview）：
       · 汉字题：{k:'hanzi', z:'隔'} —— 能精确到那一个字，重出的是同一个字的新题
       · 数学题：{k:'math', id:'add100'} —— 数学题现场生成、不存题库，
                 所以重出的是**同一关的另一道题**，不是原题。界面上必须这么写。
       · 口诀抽背：{k:'mul'} */
  function addWrong(q, val) {
    const p = ME();
    p.wrong.unshift({ q: wrongLabel(q), you: String(val), a: String(q.answer), why: q.why || '',
                      src: q._src || null, t: Date.now() });
    if (p.wrong.length > 60) p.wrong.length = 60;
    return p.wrong[0];
  }
  /* 错题本上那行标题。
     🔴 以前只取 story/sub，而这两样常常**不带题目内容**：
        「哪个词里有这个字？」——哪个字？没写。「这个拼音是哪个字？」——哪个拼音？也没写。
        家长翻错题本看到一排没头没尾的句子，等于这本账白记。
        所以题面（大字 / 拼音 / 算式）要一起带上。 */
  function wrongLabel(q) {
    const strip = s => String(s == null ? '' : s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (q.drill) return strip(q.drill);
    const stem = strip(q.big);
    if (q._src && ['count', 'more'].includes(q._src.id)) return strip(q.emoji) + ' · ' + strip(q.sub);
    const body = strip(q.story || q.sub);
    if (!stem) return body.slice(0, 40);
    if (!body) return stem.slice(0, 40);
    return (stem + ' · ' + body).slice(0, 40);
  }
  // 只查来源，不在首页或报告里为几十条历史记录随机出题。
  function reviewable(items) {
    let letters;
    return items.filter(w => {
      const s = w.src;
      if (!s) return false;
      if (s.k === 'math') return LEVELS[S.cur].math.some(m => m.id === s.id);
      if (s.k === 'hanzi') {
        if (!letters) letters = new Set(hanziPool().map(x => x.z));
        return letters.has(s.z);
      }
      if (s.k === 'num') return S.cur === 'er' && Number.isInteger(s.n) && s.n >= 1 && s.n <= 10;
      return s.k === 'mul' && S.cur === 'da';
    });
  }
  const reviewGroup = (s, groups) => s.group && groups.find(g =>
    g.key === s.group && g.words.some(x => x.z === s.z));
  function startReview(items, backFn, focus) {
    let groups;
    const list = reviewable(items).map(w => {
      const s = w.src;
      let q;
      if (s.k === 'hanzi') {
        const pool = hanziPool();
        // 分组题保留原字表及其读音，老存档缺分组时仍进综合认字账。
        if (!groups) groups = allHanziGroups();
        const group = reviewGroup(s, groups);
        const word = (group ? group.words : pool).find(x => x.z === s.z);
        q = hanziQFactory(pool, group ? group.key : 'hanzi_quiz').one(word);
      } else if (s.k === 'math') {
        const m = LEVELS[S.cur].math.find(x => x.id === s.id);
        q = GEN[m.gen]();
        q._key = m.id;
      } else if (s.k === 'num') q = makeNumQuestion(s.n);
      else { q = GEN.mj(); q._key = 'mul_quiz'; }
      q._src = s;
      q._review = w; // 指向原记录，重复答错不复制，答对标记后保留历史
      return q;
    });
    if (!list.length) return toast('这些题暂时出不了');
    startQuiz({ title: focus ? focus.title : '🎯 再练错题', key: 'wrong_redo', list, backFn, focus });
  }
  function correctionHtml(w) {
    return '<div class="item"><b>' + esc(w.q) + '</b><br>' +
      '<span class="mistake">你的答案 ' + esc(w.you) + '</span>' +
      '<span class="correction">正确 ' + esc(w.a) + '</span>' +
      (w.why ? '<div class="review-note">' + esc(w.why) + '</div>' : '') + '</div>';
  }
  function showResult() {
    const cfg = Q.cfg, n = Q.list.length, right = Q.right;
    const pct = right / n;
    const stars = pct >= 1 ? 3 : pct >= 0.8 ? 2 : pct >= 0.6 ? 1 : 0;
    document.getElementById('quiz-body').classList.add('hide');
    document.getElementById('quiz-result').classList.remove('hide');
    document.getElementById('quiz-bar').style.width = '100%';
    document.getElementById('quiz-count').textContent = n + '/' + n;

    const p = ME();
    p.totalPlays++;
    if (right === n) p.perfectCount++;
    if (cfg.key) {
      const prev = p.levelStars[cfg.key] || 0;
      if (stars > prev) { p.stars += (stars - prev); p.levelStars[cfg.key] = stars; }
      /* 拿到星＝这关过了（≥60%）→ 记进"今天闯过几关"（游戏乐园的门走这条路）。
         · 固定关卡（数学关）按 key 去重：把同一关刷两遍不算两关。
         · 池子型（认字闯关，每轮 10 个随机字）算"一轮"，用 gateRound 标出来。 */
      if (stars >= 1) gateLevelDone(cfg.gateRound ? (cfg.key + '#' + Date.now()) : cfg.key);
    } else {
      p.stars += stars;
    }
    if (Q.mulKeys) { Q.mulKeys.forEach(k => { if (!p.mulDone[k]) { p.mulDone[k] = 1; } }); p.mulPassed = Object.keys(p.mulDone).length; }
    save();
    touchDay();

    const emo = stars === 3 ? '🏆' : stars === 2 ? '🎉' : stars === 1 ? '👍' : '💪';
    const ttl = stars === 3 ? '全对！太厉害了' : stars === 2 ? '很稳，就差一点' : stars === 1 ? '过关啦' : '再练一次会更好';
    document.getElementById('rs-emoji').textContent = emo;
    document.getElementById('rs-title').textContent = ttl;
    document.getElementById('rs-stars').innerHTML = [1,2,3].map(i => i <= stars ? '⭐' : '<span class="star-off">⭐</span>').join('');
    /* 🔴 「这一关历史最好：」后面一个星星都没有的那次，是第一次玩且没拿到星——
       光秃秃一个冒号看着像 App 坏了。没拿到星就直说，别留个空标签。 */
    const best = p.levelStars[cfg.key] || 0;
    document.getElementById('rs-detail').innerHTML = '答对 <b>' + right + '</b> / ' + n + ' 题' +
      (cfg.key ? '<br><span style="font-size:13px;color:var(--ink3)">' +
        (best > 0 ? '这一关历史最好：' + '⭐'.repeat(best) : '这一关还没拿到星星，再来一次就有了') +
        '</span>' : '');
    const progress = document.getElementById('rs-progress');
    progress.classList.toggle('hide', !cfg.focus);
    progress.onclick = null;
    if (cfg.focus) {
      const left = cfg.focus.items.filter(w => !w.reviewed).length;
      document.getElementById('rs-detail').textContent = '答对 ' + right + ' / ' + n + ' 题 · ' +
        (left ? '这组还剩 ' + left + ' 道' : '这组都答对啦！');
      progress.onclick = () => { sfx.tap(); cfg.backFn(); };
    }
    const batch = reviewable(Q.wrongs.map(w => w.entry));
    const review = document.getElementById('rs-review');
    review.classList.toggle('hide', !batch.length);
    document.getElementById('rs-note').classList.toggle('hide', !batch.length);
    document.getElementById('rs-note').textContent = '汉字和数字练原字，数学和口诀换同类题';
    review.textContent = '🎯 再练这 ' + batch.length + ' 道';
    review.onclick = () => { sfx.tap(); startReview(batch, cfg.backFn, cfg.focus); };
    document.getElementById('rs-wrong').classList.toggle('hide', !Q.wrongs.length);
    document.getElementById('rs-wrong-items').innerHTML = Q.wrongs.map(correctionHtml).join('');
    if (stars >= 2) { sfx.win(); confetti(30); } else if (stars >= 1) { sfx.ok(); confetti(10); }
  }

  /* ═══════════ 数学关卡 ═══════════ */
  function startMath(m, backFn) {
    startQuiz({
      title: m.icon + ' ' + m.name,
      n: m.n,
      key: m.id,
      backFn: backFn || openMathMap,
      /* _key＝成绩记到哪关；_src＝错题本要能按同一关重出题（数学不存题库，重出的是同类题） */
      make: () => { const q = GEN[m.gen](); q._key = m.id; q._src = { k: 'math', id: m.id }; return q; }
    });
  }
  function openTimedMenu() {
    MAP_CTX = { kind: 'timed' };
    document.getElementById('map-title').textContent = '⏱️ 限时口算';
    document.getElementById('map-star').textContent = '⏱️ 60秒';
    document.getElementById('map-sub').textContent = '60 秒内尽量多答对。答对越多星星越多，答错不扣分，放心冲。';
    document.getElementById('map-foot').textContent = 'iPad 上可以横过来，键盘更大';
    const grid = document.getElementById('map-grid');
    grid.innerHTML = '';
    TIMED_MODES[S.cur].forEach(m => {
      const el = document.createElement('div');
      el.className = 'map-item big';
      el.innerHTML = '<div class="mi-ico">⏱️</div><div style="flex:1"><div class="mi-name">' + m.name + '</div>' +
        '<div class="mi-desc">60 秒挑战</div></div>';
      el.onclick = () => { sfx.tap(); startTimed(m); };
      grid.appendChild(el);
    });
    showScreen('screen-map');
  }

  /* ═══════════ 限时口算 ═══════════ */
  let T = null;
  function startTimed(mode) {
    T = { mode, i: 0, right: 0, wrong: 0, typed: '', wrongs: [], t: 60 };
    showScreen('screen-timed');
    document.getElementById('timed-result').classList.add('hide');
    document.getElementById('timed-run').classList.remove('hide');
    document.getElementById('timed-right').textContent = '0';
    document.getElementById('timed-wrong').textContent = '0';
    nextTimed();
    clearInterval(T.timer);
    T.timer = setInterval(() => {
      T.t--;
      document.getElementById('timed-left').textContent = T.t;
      document.getElementById('timed-bar').style.width = (T.t / 60 * 100) + '%';
      if (T.t <= 0) endTimed();
    }, 1000);
    document.getElementById('timed-left').textContent = '60';
    document.getElementById('timed-bar').style.width = '100%';
  }
  function nextTimed() {
    const gen = pick(T.mode.gens);
    T.q = GEN[gen]();
    const level = LEVELS[S.cur].math.find(m => m.gen === gen);
    if (level) T.q._src = { k: 'math', id: level.id };
    T.typed = '';
    /* 🔴 限时口算是 60 秒速度赛，题面就该是一道**光溜溜的算式**，所以优先用生成器给的
       drill（'37 + 46 = ?'）。原来这里只认 sub/big，而 100 以内加减的 sub 是
       「一捆 10 根　一根 1　一共有多少根小棒？」——**题面上写着要看小棒，小棒却没渲染**，
       孩子根本没法答（小棒图在 emoji 里，这条路径从来没读过它）。
       关卡屏不受影响，图都在；只有限时屏吃 drill。 */
    const b = document.getElementById('timed-q');
    const face = T.q.drill || T.q.big || T.q.sub || '';
    b.innerHTML = face;
    b.style.fontSize = face.length > 16 ? '30px' : '';
    document.getElementById('timed-ans').innerHTML = '<span class="caret"></span>';
    const pad = document.getElementById('timed-pad');
    if (!pad.dataset.built) {
      pad.dataset.built = '1';
      ['1','2','3','4','5','6','7','8','9','⌫','0','✓'].forEach(k => {
        const b2 = document.createElement('button');
        b2.textContent = k;
        b2.onclick = () => {
          // 自动换题后挡住上一键的连点，题内仍可快速输入 11 等重复数字。
          if (!T.typed && k === T.lastDigit && performance.now() < T.repeatUntil) return;
          if (k === '⌫') T.typed = T.typed.slice(0, -1);
          else if (k === '✓') return checkTimed();
          else if (T.typed.length < 6) T.typed += k;
          document.getElementById('timed-ans').innerHTML = T.typed || '<span class="caret"></span>';
          // 限时模式：位数够了就自动判，省得每次都点确定
          if (T.typed.length >= String(T.q.answer).length) {
            T.lastDigit = k;
            T.repeatUntil = performance.now() + 180;
            checkTimed();
          }
        };
        pad.appendChild(b2);
      });
    }
  }
  function checkTimed() {
    if (!T || T.done || !T.typed) return;
    const ok = String(T.typed) === String(T.q.answer);
    if (ok) { T.right++; sfx.ok(); beep(1200, 0.08, 'sine', 0.1); }
    else {
      T.wrong++; sfx.no();
      T.wrongs.push(addWrong(T.q, T.typed));
      save();
    }
    document.getElementById('timed-right').textContent = T.right;
    document.getElementById('timed-wrong').textContent = T.wrong;
    nextTimed();
  }
  function endTimed() {
    clearInterval(T.timer);
    T.done = true;
    document.getElementById('timed-run').classList.add('hide');
    document.getElementById('timed-result').classList.remove('hide');
    document.getElementById('timed-score').textContent = T.right;
    document.getElementById('timed-final-right').textContent = T.right;
    const p = ME();
    const stars = T.right >= 25 ? 3 : T.right >= 15 ? 2 : T.right >= 8 ? 1 : 0;
    p.stars += stars; p.totalPlays++;
    if (T.wrong === 0 && T.right > 0) p.perfectCount++;
    const key = 'timed_' + T.mode.id;
    if (stars > (p.levelStars[key] || 0)) p.levelStars[key] = stars;
    save(); touchDay();
    if (stars >= 1) gateLevelDone(key + '#' + Date.now());   // 限时口算：一轮算一关（≥8 题）
    const wl = document.getElementById('timed-wrong-list');
    if (T.wrongs.length) {
      wl.classList.remove('hide');
      document.getElementById('timed-wrong-items').innerHTML = T.wrongs.slice(0, 12).map(correctionHtml).join('');
    } else wl.classList.add('hide');
    if (stars >= 2) { sfx.win(); confetti(30); } else { sfx.ok(); confetti(8); }
    document.getElementById('timed-left').textContent = '0';
  }

  /* ═══════════ 乘法口诀 ═══════════ */
  const MUL = { reciting: false, timer: null };
  function stopReciting() {
    clearTimeout(MUL.timer);
    MUL.reciting = false;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }
  function openMul() {
    document.getElementById('mul-quiz').textContent = S.cur === 'er' ? '⚡ 认数字' : '⚡ 抽背闯关';
    document.getElementById('mul-recite').textContent = S.cur === 'er' ? '🎤 数到十' : '🎤 从头背一遍';
    const box = document.getElementById('mul-table');
    box.innerHTML = '';
    if (S.cur === 'er') {
      // 二宝：数到十
      document.getElementById('mul-show').innerHTML = '一二三四五…';
      const CN = ['一','二','三','四','五','六','七','八','九','十'];
      CN.forEach((c, i) => {
        const el = document.createElement('div');
        el.className = 'mul-cell';
        el.innerHTML = '<span class="r">' + (i + 1) + '</span>' + c;
        el.onclick = () => { speak(c); speak(String(i + 1)); };
        box.appendChild(el);
      });
      document.getElementById('mul-title') || null;
      document.querySelector('#screen-mul .tb-title').textContent = '🔢 数到十';
      document.getElementById('mul-recite').onclick = () => reciteCount();
      document.getElementById('mul-quiz').onclick = () => { sfx.tap(); startNumQuiz(); };
      showScreen('screen-mul');
      return;
    }
    document.querySelector('#screen-mul .tb-title').textContent = '🔢 乘法口诀';
    MUL_KOUJUE.forEach((k, i) => {
      const el = document.createElement('div');
      el.className = 'mul-cell' + (ME().mulDone[k.a + 'x' + k.b] ? ' learned' : '');
      el.innerHTML = '<span class="r">' + k.a + '×' + k.b + '=' + k.p + '</span>' + k.txt;
      el.onclick = () => {
        document.getElementById('mul-show').innerHTML = k.txt.replace(String(k.p), '<span class="hl">' + k.p + '</span>');
        speak(k.txt);
        const p = ME();
        if (!p.mulDone[k.a + 'x' + k.b]) { p.mulDone[k.a + 'x' + k.b] = 1; p.mulPassed = Object.keys(p.mulDone).length; save(); }
        el.classList.add('learned');
      };
      box.appendChild(el);
    });
    document.getElementById('mul-recite').onclick = () => reciteMul();
    document.getElementById('mul-quiz').onclick = () => {
      startQuiz({
        title: '🔢 口诀抽背', n: 10, key: 'mul_quiz', backFn: () => openMul(),
        make: () => { const q = GEN.mj(); q._key = 'mul_quiz'; q._src = { k: 'mul' }; return q; }
      });
    };
    showScreen('screen-mul');
  }
  function reciteMul() {
    if (MUL.reciting) { stopReciting(); toast('停下来了'); return; }
    MUL.reciting = true;
    let i = 0;
    const step = () => {
      if (!MUL.reciting || i >= MUL_KOUJUE.length) { MUL.reciting = false; return; }
      const k = MUL_KOUJUE[i];
      document.getElementById('mul-show').innerHTML = k.txt.replace(String(k.p), '<span class="hl">' + k.p + '</span>');
      speak(k.txt);
      const cells = document.querySelectorAll('#mul-table .mul-cell');
      cells.forEach((c, ci) => c.style.outline = ci === i ? '3px solid var(--brand)' : '');
      i++;
      MUL.timer = setTimeout(step, 2100);
    };
    step();
  }
  function reciteCount() {
    const CN = ['一','二','三','四','五','六','七','八','九','十'];
    if (MUL.reciting) { stopReciting(); return; }
    MUL.reciting = true;
    let i = 0;
    const step = () => {
      if (!MUL.reciting || i >= 10) { MUL.reciting = false; return; }
      document.getElementById('mul-show').innerHTML = '<span class="hl">' + CN[i] + '</span>　' + (i + 1);
      speak(CN[i]); speak(String(i + 1));
      i++; MUL.timer = setTimeout(step, 2000);
    };
    step();
  }
  function makeNumQuestion(n) {
    const numeral = '一二三四五六七八九十'[n-1];
    return { big: '<span style="font-size:40px">' + numeral + '</span>', sub: '这个字是几？',
             ...options4(n, [n+1, n-1, n+2], 1, 10), choiceClass: 'txt',
             say: '这个字是几', why: numeral + ' 就是 ' + n,
             _key: 'num10', _src: { k: 'num', n } };
  }
  function startNumQuiz() {
    startQuiz({
      title: '⚡ 认数字', n: 8, key: 'num10', backFn: goHome,
      make: () => makeNumQuestion(ri(1, 10))
    });
  }

  /* ═══════════ 认字闯关 ═══════════ */
  /* ═══════════ 认字闯关 ═══════════
     🔴 干扰项有两条硬规矩，破了就出「两个正确答案」的烂题：
        ① 干扰字的拼音不能跟答案相同（她/它 都读 tā，同时出现就成了双黄蛋）
        ② 看字选拼音时，干扰拼音也必须两两不同
     🔴 故意不做「组词填空（古▢）」这类题——没法保证干扰字组不出真词（古书/古诗），
        会出歧义题。宁可少一种题型，也不给孩子出没有唯一答案的题。 */
  /* 出题器单独抽出来，是为了让自动化测试能直接跑几千道题查「有没有两个正确答案」
     （测试跑的就是线上这一份代码，不是另写一套判据） */
  /* 汉字出题工厂。key 是这批题成绩记到哪个账上（默认 hanzi_quiz）。
     🔴 返回的函数上挂一个 `.one(word)`：按**指定的字**出一道题。
        错题本重练要用它——不然「重练错题」只能重新随机抽字，练的不是孩子错的那个。 */
  function hanziQFactory(all, key) {
    const er = S.cur === 'er';
    const pool = all.length >= 8 ? all : all.concat(all, all);
    const k = key || 'hanzi_quiz';
    const one = w => {
        const others = shuffle(pool.filter(x => x.z !== w.z && x.py !== w.py)).slice(0, 3);
        /* 看字选拼音专用的干扰项：拼音必须两两不同，还得跟答案不同。
           🔴 这里踩过真坑——只保证「干扰字拼音≠答案拼音」不够，
              两个干扰字自己撞音（住 zhù / 助 zhù）会渲染出两个一模一样的按钮，
              孩子点哪个都对（或都错），这题就废了。 */
        const pyOthers = (() => {
          const seen = new Set([w.py]), out = [];
          for (const o of shuffle(pool.filter(x => x.z !== w.z))) {
            if (out.length >= 3) break;
            if (seen.has(o.py)) continue;
            seen.add(o.py); out.push(o);
          }
          return out;
        })();
        let type = er ? pick(w.pic ? ['pic', 'py'] : ['py'])
                      : pick(['py', 'zi', 'ci']);
        if (type === 'zi' && pyOthers.length < 3) type = 'ci';   // 同音字太多凑不齐 4 个读音，换题型
        /* 选项是「字」的题型，答错之后把每个字念什么摊开给孩子看。
           🔴 为什么必须由工厂算、不在渲染时算：答案那个字要用**课本给的读音** w.py，
              干扰字才用 PY_CHAR 默认音。PY_CHAR 是孤立单字的默认音，多音字可能跟这一课教的
              不一致（系 jì / xì 就真的差），把答案那份也交给 PY_CHAR 会当场自相矛盾。
              读音仍然只有一个真源（课本生字表 + build_pinyin.py），这里只是选对那一个。 */
        const charReveal = choices => ({
          items: choices.map(ch => ({
            t: ch, py: ch === w.z ? w.py : (PY_CHAR[ch] || ''), ans: ch === w.z
          }))
        });
        if (type === 'pic') {
          const chs = shuffle([w.z].concat(others.map(o => o.z)));
          return { big: '<span style="font-size:80px">' + w.pic + '</span>', sub: '这是哪个字？',
                   choices: chs, answer: w.z, reveal: charReveal(chs),
                   say: '这个图是哪个字', why: w.z + '（' + w.py + '）' + (w.ci ? '　组词：' + w.ci.join('、') : '') };
        }
        if (type === 'py') {
          const chs = shuffle([w.z].concat(others.map(o => o.z)));
          return { big: '<span style="font-size:44px;color:var(--brand)">' + w.py + '</span>',
                   sub: '这个拼音是哪个字？',
                   choices: chs, answer: w.z, reveal: charReveal(chs),
                   say: '这个拼音是哪个字', why: w.z + ' 读作 ' + w.py +
                   (w.ci ? '，组词：' + w.ci.join('、') : '') };
        }
        if (type === 'zi') {
          const pys = shuffle([w.py].concat(pyOthers.map(o => o.py)));
          return { big: '<span style="font-size:96px" class="kai">' + w.z + '</span>',
                   sub: '这个字读什么？', choices: pys, answer: w.py, choiceClass: 'txt',
                   say: '这个字读什么', why: w.z + ' 读作 ' + w.py +
                   (w.ci ? '，组词：' + w.ci.join('、') : '') };
        }
        // 看字选词：正确项必须含这个字，干扰项都不含（含了就也是对的）
        const rightWord = pick(w.ci || [w.z]);
        const notMine = c => c.indexOf(w.z) < 0 && c !== rightWord;
        const wordsOf = list => list.filter(x => x.z !== w.z && x.ci).map(x => pick(x.ci)).filter(notMine);
        let bads = shuffle([...new Set(wordsOf(all))]).slice(0, 3);
        /* 从认字卡点进来的闯关，手上只有一组字（30 来个），干扰词可能凑不满 3 个，
           这时从全库借——总比只给孩子 2 个选项强。 */
        if (bads.length < 3) {
          const extra = shuffle([...new Set(wordsOf(hanziPool()))]).filter(c => bads.indexOf(c) < 0);
          bads = bads.concat(extra).slice(0, 3);
        }
        const ws = shuffle([rightWord].concat(bads));
        return { big: '<span style="font-size:86px" class="kai">' + w.z + '</span>', sub: '哪个词里有这个字？',
                 choices: ws, answer: rightWord, choiceClass: 'txt',
                 /* 整词的拼音逐字取自 pyText（⇦ 点字注音那份取音实现，按词定音），
                    不在渲染层另算一遍。 */
                 reveal: { items: ws.map(c => ({
                   t: c, ans: c === rightWord, py: pyText(c).join(' ')
                 })) },
                 say: w.z + '，哪个词里有这个字',
                 why: '「' + rightWord + '」里面有「' + w.z + '」。' + w.z + ' 读作 ' + w.py + '。' };
    };
    /* 每道题都带上「成绩记哪本账」和「怎么重建」——
       没有这两样，错题本只能看不能练（汉字题也就进不了学习报告）。 */
    const tagged = (w, q) => {
      q._key = k;
      q._src = { k: 'hanzi', z: w.z };
      if (k !== 'hanzi_quiz') q._src.group = k;
      return q;
    };
    const f = () => { const w = pick(all); return tagged(w, one(w)); };
    f.one = w => tagged(w, one(w));
    return f;
  }
  /* all＝出题的字池；key＝这批成绩记到哪本账上（认字卡从某一组进来就记那一组，
     这样学习报告里能看出「哪个单元老错」）。 */
  function startHanziQuiz(all, key, backFn) {
    startQuiz({
      title: '⚡ 认字闯关', n: 10, key: key || 'hanzi_quiz',
      gateRound: true,                 // 每轮 10 个随机字：算"今天闯过一关"，不是同一关重刷
      backFn: backFn || openHanziMap,
      make: hanziQFactory(all, key)
    });
  }

  /* ═══════════ 描红 ═══════════ */
  let TRACE = null;
  function openTrace(startWord) {
    const pool = hanziPool();
    const w = (startWord && typeof startWord === 'object') ? startWord : pick(pool);
    TRACE = { pool, w };
    document.getElementById('trace-title').textContent = '✍️ 写「' + w.z + '」';
    document.getElementById('trace-py').textContent = w.py;
    document.getElementById('trace-stamp').classList.add('hide');
    renderTraceGot();
    showScreen('screen-trace');
    setupCanvas();
    speak(w.z);
  }
  const tracedCount = () => Object.keys(ME().traced || {}).length;
  function renderTraceGot() {
    document.getElementById('trace-got').textContent = '已经写过 ' + tracedCount() + ' 个字';
  }
  /* 写满一格之后给回执：盖章 + 念一遍 + 计数；每攒够 5 个字发 1 颗星。
     🔴 只判「有没有写」（笔画总长够不够），不判笔顺、不判像不像——
        笔顺数据要另接一套字库，离线单文件放不下，宁可不做也不做假的。
     记账和「看得见的庆祝」是两件事，别捆一起：
       · 记账（写过的字 / 星星）每写满一格都算一次，靠 isNew 防重复；
       · 章和彩带按时间**节流**——描红本来就是一个字反复写，
         不节流的话一笔到底会连盖好几个章，孩子只看见闪。
       一会儿要改的话记住：星是「写满 5 个不同的字」发的，跟盖了几次章无关。 */
  function markTraced() {
    const w = TRACE.w, p = ME();
    const isNew = !p.traced[w.z];
    if (isNew) p.traced[w.z] = 1;
    const n = tracedCount();
    const want = Math.floor(n / 5);           // 写满 5 个该发几颗
    const got = Math.max(0, want - p.traceStars);
    if (got) { p.stars += got; p.traceStars = want; }
    save();
    renderTraceGot();
    const now = Date.now();
    if (now - (TRACE.lastStamp || 0) > 1200) { // 章：1.2 秒内只盖一次
      TRACE.lastStamp = now;
      const st = document.getElementById('trace-stamp');
      st.textContent = got ? '⭐ 得到 ' + got + ' 颗星！' : '✅ 写完啦';
      st.classList.remove('hide');
      clearTimeout(markTraced._t);
      markTraced._t = setTimeout(() => st.classList.add('hide'), 1400);
      confetti(got ? 14 : 5);
    }
    sfx.ok();
    addSec(12);                                // 写字也算学习时间
    speak(w.z);
    if (isNew) toast('「' + w.z + '」记下了 · 共 ' + n + ' 个');
  }
  /* ═════ 描红的输入绑定（只在启动时挂一次）═════
     🔴 为什么不能用 cv.onpointerdown 那一套「只认 pointer」：
        手机/iPad 上手指竖直往下写时，iOS Safari 会把这串触摸当成**翻页/回弹手势**，
        竖向的笔迹被整页滚动抢走（横着写没事，因为页面横着不会滚），
        症状就是老曾说的「写竖笔顺写不了」。
        游戏乐园那块画布早就用 `touchmove {passive:false} + preventDefault` 拦过这个坑，
        描红这块当时漏了 —— 这里补上，而且**手指走 touch 那条独立的路**：
        pointer 事件在 iOS 上遇到滚动/多指会被 pointercancel 掐断，touch 事件不会。

     同一时刻只认先到的来源（src）：手指走了 touch，就不再理会 type=touch 的 pointer，
     否则同一根手指会被记两遍（笔画变粗、笔迹长度翻倍）。 */
  const TRACE_HAS_TOUCH = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  let TRACE_H = null;                       // 当前这一屏的笔迹处理函数，setupCanvas 每次换新
  (function bindTraceInput() {
    const cv = document.getElementById('trace-canvas');
    if (!cv) return;
    cv.addEventListener('touchstart', e => TRACE_H && TRACE_H.ts(e), { passive: true });
    /* 🔴 passive:false —— 就是这一条拦住 iOS 的竖向翻页手势 */
    cv.addEventListener('touchmove', e => TRACE_H && TRACE_H.tm(e), { passive: false });
    cv.addEventListener('touchend', e => TRACE_H && TRACE_H.te(e), { passive: true });
    cv.addEventListener('touchcancel', e => TRACE_H && TRACE_H.te(e), { passive: true });
    cv.addEventListener('pointerdown', e => TRACE_H && TRACE_H.pd(e));
    cv.addEventListener('pointermove', e => TRACE_H && TRACE_H.pm(e));
    cv.addEventListener('pointerup', e => TRACE_H && TRACE_H.pu(e));
    cv.addEventListener('pointercancel', e => TRACE_H && TRACE_H.pu(e));
  })();

  function setupCanvas() {
    const cv = document.getElementById('trace-canvas');
    const wrap = document.getElementById('trace-wrap');
    const dpr = window.devicePixelRatio || 1;
    /* 方框必须是正方形。以前拿 clientWidth 去当 height 就用，border-box 下内容区
       被两条边框各吃掉 3.5px，画布变成 287×280 —— 竖着略扁，字会变形。
       现在按「内容区是正方形」反推 wrapper 高度。 */
    const borderY = Math.max(0, wrap.offsetHeight - wrap.clientHeight) || 7;
    const borderX = Math.max(0, wrap.offsetWidth - wrap.clientWidth) || 7;
    /* 🔴 整页锁死以后，**必须保证一屏装得下**：装不下的话滚动被锁，
       「擦掉重写 / 换一个字」就被顶到屏幕外面，孩子根本点不到。
       所以在矮屏（手机带地址栏/工具栏时可视高度只有 500 出头）把田字格往下收，
       一直到「整个屏幕不用滚动」。宽屏/平板还是 294px 原尺寸。 */
    const fitBox = () => {
      let s = Math.min(294, Math.round(window.innerWidth) - 40);
      /* 设的是 border-box 的尺寸，所以要把两条边框加回去，内容区才正好是 s×s */
      const apply = n => {
        wrap.style.width = (n + borderX) + 'px';
        wrap.style.height = (n + borderY) + 'px';
      };
      apply(s);
      /* 🔴 判「装得下」不能看 documentElement.scrollHeight —— 锁屏之后
         html{overflow:hidden;height:100%} 把它**夹到视口高度**了，
         再高的内容它也只报「刚好等于视口」，于是循环一次都不会进（踩过，假通过）。
         这里直接量这一屏最后一个元素的下沿，跟视口高比。 */
      const lastBottom = () => {
        let b = 0;
        const cs = document.getElementById('screen-trace').children;
        for (let i = 0; i < cs.length; i++) {
          const r = cs[i].getBoundingClientRect();
          if (r.height > 0 && r.bottom > b) b = r.bottom;
        }
        return b;
      };
      let guard = 0;
      while (guard++ < 26 && s > 168 && lastBottom() > window.innerHeight + 1) {
        s -= 10; apply(s);
      }
      return Math.round(wrap.clientWidth) || s;
    };
    const size = fitBox();
    cv.style.width = size + 'px'; cv.style.height = size + 'px';
    cv.width = Math.round(size * dpr); cv.height = Math.round(size * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTraceBase(ctx, size);

    let drawing = false, src = null, ink = 0, last = null, tid = null;
    /* ═══ 「写完啦」到底按什么判：**按盖住了多少字形**，不按笔迹多长 ═══
       老曾 2026-09-20 两句话把这条逼出来了：
         · 先：「我只要写竖笔顺的时候手机就写不了」→ 上一版把门槛从 1.6 倍边长降到 0.6 倍，
              好让「一」「丨」这种单笔字描一遍也能算；
         · 再：「**整个笔画没有完全写完的时候不要出现写完啦的提示**」→ 长度门槛的毛病暴露了：
              「意」只写一笔、笔迹够长，也会盖「写完啦」——那个提示是假的，孩子会以为写完了。

       现在的判法（这也是描红 App 的通行做法）：
         ① 把要描的字在离屏画布上画一遍，取出**字形蒙版**，压成 GS×GS 的网格（只记有字迹的格）；
         ② 孩子每画一笔，就把笔尖经过的格子（按笔宽扩散一圈）标成"盖到了"；
         ③ 收笔时算覆盖率 = 盖到的格子 / 字形总格子，**≥ COVER_NEED 才算写完**；
         ④ 交一次账就把覆盖清零：下一遍要重新描满（否则盖章之后随便划一下就又盖）。
       好处：写一半 → 不盖；「一」「丨」完整描一遍 → 盖（它整个字就这一笔）；
            「三」只描一条 → 不盖（还有两条没写）。
       🔴 仍然**不判笔顺、不判像不像、不判好不好**——只看"字形有没有被走过一遍"。 */
    const GS = 24;                                   // 蒙版网格：24×24，一格约 12px
    const cellPx = size / GS;
    const mask = new Uint8Array(GS * GS);            // 1 = 这一格里有字迹
    const covered = new Uint8Array(GS * GS);         // 1 = 这一格被手指盖过
    (function buildMask() {
      const oc = document.createElement('canvas');
      oc.width = oc.height = size;
      const ox = oc.getContext('2d');
      ox.fillStyle = '#000';
      ox.textAlign = 'center'; ox.textBaseline = 'middle';
      ox.font = (size * 0.72) + 'px "Kaiti SC","STKaiti","KaiTi",serif';
      ox.fillText(TRACE.w.z, size / 2, size / 2 + size * 0.03);
      const d = ox.getImageData(0, 0, size, size).data;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (d[(y * size + x) * 4 + 3] > 60) mask[Math.floor(y / cellPx) * GS + Math.floor(x / cellPx)] = 1;
      }
    })();
    let maskTotal = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]) maskTotal++;
    const COVER_NEED = 0.72;                         // 盖到七成多就算写完（小孩描不到边）
    /* 把笔尖经过的地方标成"盖到了"。笔宽 12px ≈ 一格，所以往四周各扩一格。 */
    const markAt = (x, y) => {
      const cx = Math.floor(x / cellPx), cy = Math.floor(y / cellPx);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const gx = cx + i, gy = cy + j;
        if (gx >= 0 && gx < GS && gy >= 0 && gy < GS && mask[gy * GS + gx]) covered[gy * GS + gx] = 1;
      }
    };
    const markFrom = (a, b) => {                     // 沿着这一小段插值，别漏格
      if (!a) { markAt(b.x, b.y); return; }
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (cellPx * 0.5)));
      for (let i = 1; i <= n; i++) markAt(a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n);
    };
    const coverage = () => {
      if (!maskTotal) return 1;
      let n = 0;
      for (let i = 0; i < covered.length; i++) if (covered[i]) n++;
      return n / maskTotal;
    };
    const posOf = (x, y) => {
      const r = cv.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top };
    };
    const begin = p => { drawing = true; ctx.beginPath(); ctx.moveTo(p.x, p.y); last = p; markFrom(null, p); };
    const extend = p => {
      if (!drawing) return;
      ctx.strokeStyle = '#4d8df6'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.lineTo(p.x, p.y); ctx.stroke();
      if (last) ink += Math.hypot(p.x - last.x, p.y - last.y);
      markFrom(last, p);
      last = p;
    };
    const finish = () => {
      if (!drawing) return;
      drawing = false; src = null; last = null;
      if (coverage() >= COVER_NEED) {                // 盖满整个字形才算写完
        covered.fill(0); ink = 0;
        markTraced();
      }
    };
    const touchIn = (list, id) => {
      for (let i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
      return null;
    };
    TRACE_H = {
      /* 手指按下：认住这一根手指的 identifier。
         掌根/另一根手指先碰、后碰都不影响这一笔（多指时只有这根手指能改笔迹、能收笔）。 */
      ts(e) {
        if (drawing || tid !== null) return;
        const t = e.changedTouches[0]; if (!t) return;
        tid = t.identifier; src = 'touch';
        begin(posOf(t.clientX, t.clientY));
      },
      tm(e) {
        if (e.cancelable) e.preventDefault();          // 🔴 拦住竖向手势被当成翻页/回弹
        if (src !== 'touch' || tid === null) return;
        const t = touchIn(e.touches, tid); if (!t) return;
        extend(posOf(t.clientX, t.clientY));
      },
      te(e) {
        if (tid === null || !touchIn(e.changedTouches, tid)) return;   // 抬的是别的手指：这一笔还在写
        tid = null; finish();
      },
      /* 鼠标与触控笔走 pointer。手指不走这里（iOS 上会被 pointercancel 掐断）。 */
      pd(e) {
        if (e.pointerType === 'touch' && TRACE_HAS_TOUCH) return;
        if (drawing) { drawing = false; last = null; }  // 上一笔没收到抬手（极少见）：不卡死
        try { cv.setPointerCapture(e.pointerId); } catch (err) {}
        src = 'pointer'; begin(posOf(e.clientX, e.clientY));
      },
      pm(e) {
        if (src !== 'pointer' || (e.pointerType === 'touch' && TRACE_HAS_TOUCH)) return;
        extend(posOf(e.clientX, e.clientY));
      },
      pu(e) {
        if (src !== 'pointer' || (e.pointerType === 'touch' && TRACE_HAS_TOUCH)) return;
        finish();
      },
    };
    TRACE.reset = () => {
      ctx.clearRect(0, 0, size, size); drawTraceBase(ctx, size);
      ink = 0; drawing = false; last = null; src = null; tid = null;
      covered.fill(0);                              // 擦掉重写＝重新描一遍，覆盖清零
      TRACE.lastStamp = 0;                        // 擦掉重写＝重新给一次机会，章马上能再盖
      document.getElementById('trace-stamp').classList.add('hide');
    };
    /* 测试探针：当前覆盖率（只读，给"写一半不盖章"那条断言用） */
    TRACE.coverage = coverage;
  }
  function drawTraceBase(ctx, size) {
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.strokeStyle = '#ffd9bd'; ctx.lineWidth = 2; ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(size / 2, size * 0.06); ctx.lineTo(size / 2, size * 0.94);
    ctx.moveTo(size * 0.06, size / 2); ctx.lineTo(size * 0.94, size / 2);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.fillStyle = '#f0ece5';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = (size * 0.72) + 'px "Kaiti SC","STKaiti","KaiTi",serif';
    ctx.fillText(TRACE.w.z, size / 2, size / 2 + size * 0.03);
    ctx.restore();
  }

  /* ═══════════ 星星 / 报告 / 错题本 / 设置 ═══════════ */
  // 陪练只按错题来源分组，不靠正确率给孩子贴标签。题目仍由 startReview 生成。
  const COACH_HINTS = {
    count: '手指点一个，嘴里数一个。最后数到几？',
    more: '让左右两边的物品一一配对，哪边还有多的？',
    shape: '沿着图形走一圈，找找有几个角。再比一比边的长短。',
    pattern: '一起拍手念一遍，哪几个图案在重复？',
    add5: '两只手各伸出几个手指？合起来数一数。',
    add10: '摆两排小积木，合在一起，一边点一边数。',
    sub10: '拿几块积木摆一摆。拿走一些，还剩几块？',
    add100: '先加个位，满 10 根就捆成一捆。十位要加几？',
    sub100: '先看个位够不够减。不够时，拆一捆换成 10 根。',
    mul: '先看每组有几个，一共有几组？再说一句乘法口诀。',
    div: '分好后，数一数每盘有几个。再用乘法验算。',
    rem: '先数一数装满了几袋。剩下的还够再装一袋吗？',
    mix: '图里有几组，每组有几个？接下来是添上，还是拿走？',
    mj: '一起念一句口诀。再遮住一部分，让孩子补上。',
    cmpnum: '先比位数。位数一样，就从左往右比。都相同，填等号。',
    vert: '先把个位对齐，从右往左算。给进位或借位做个小记号。',
    unit: '先说说两个单位之间的关系，再想想换算后数字会变大还是变小。',
    word: '请孩子用自己的话讲一遍故事。题目问什么？给了哪些条件？',
    num: '读一读这个字，再用手指表示它是几。',
    hanzi: '和孩子一起读这个字，再用它说一个词。'
  };
  function renderCoach(ready, pending, hzGroups, preferred) {
    const card = document.getElementById('coach');
    const practice = document.getElementById('coach-practice');
    const picker = document.getElementById('coach-group');
    const start = document.getElementById('coach-start');
    picker.setAttribute('aria-describedby', 'coach-tip');
    picker.replaceChildren();
    picker.onchange = start.onclick = null;
    card.classList.toggle('hide', !ready.length);
    if (!ready.length) return;
    document.getElementById('coach-book').onclick = () => {
      const book = document.getElementById('wrongbook-card');
      book.focus({preventScroll: true});
      book.scrollIntoView({block: 'start'});
    };
    document.getElementById('coach-title').textContent = pending.length
      ? '陪' + KID().name + '练一练' : KID().name + '已完成复习 ✓';
    practice.classList.toggle('hide', !pending.length);
    if (!pending.length) return;
    const buckets = new Map();
    for (const w of pending) {
      const s = w.src;
      let key = s.k, hint = s.k, title;
      if (s.k === 'math') {
        const level = LEVELS[S.cur].math.find(m => m.id === s.id);
        key = 'math:' + level.id;
        hint = level.id;
        title = level.name;
      } else if (s.k === 'hanzi') {
        const g = reviewGroup(s, hzGroups);
        key = 'hanzi:' + (g ? g.key : 'all');
        title = !g ? '综合认字' : g.kind === 'theme' ? g.name
          : g.book + ' ' + g.name + (g.kind === 'xie' ? ' 写字' : ' 识字');
      } else if (s.k === 'mul') {
        title = '乘法表抽背';
        hint = 'mj';
      } else title = '认数字';
      if (!buckets.has(key)) buckets.set(key, { key, title, hint: COACH_HINTS[hint], items: [] });
      buckets.get(key).items.push(w);
    }
    // 数量相同时沿用错题本的新旧顺序。返回时若本组还有题，留在刚才选的一组。
    const groups = [...buckets.values()].sort((a, b) => b.items.length - a.items.length);
    groups.forEach(g => picker.add(new Option(g.title + ' · ' + g.items.length + ' 道', g.key)));
    picker.disabled = groups.length === 1;
    if (buckets.has(preferred)) picker.value = preferred;
    function select() {
      const g = buckets.get(picker.value);
      const batch = g.items.slice(0, 3);
      const kind = batch[0].src.k;
      document.getElementById('coach-tip').textContent = g.hint;
      start.textContent = kind === 'hanzi' || kind === 'num'
        ? (kind === 'hanzi' ? '再认汉字' : '再认数字') + ' · 练 ' + batch.length + ' 道 →'
        : '练 ' + batch.length + ' 道同类题 →';
      start.onclick = () => { sfx.tap(); startReview(batch, () => openStars(g.key), g); };
    }
    picker.onchange = select;
    select();
  }
  function openStars(preferred) {
    const p = ME();
    document.getElementById('achv-star').textContent = p.stars;
    const nextMedal = [20, 60, 150].find(n => n > p.stars);
    document.getElementById('achv-sub').textContent = nextMedal
      ? '再攒 ' + (nextMedal - p.stars) + ' 颗，就能拿到 ' + nextMedal + ' 星奖章' : '星星王！';
    const ag = document.getElementById('achv-grid');
    ag.innerHTML = '';
    ACHIEVEMENTS.forEach(a => {
      const unlocked = a.test(Object.assign({ streak: streak() }, p));
      const el = document.createElement('div');
      el.className = 'achv' + (unlocked ? '' : ' locked');
      el.innerHTML = '<div class="e">' + a.e + '</div><div class="t">' + a.t + '</div>';
      ag.appendChild(el);
    });

    // 学习报告
    const totalSec = Object.values(p.days).reduce((a, b) => a + b, 0);
    const days = Object.values(p.days).filter(s => s > 0).length;
    const lv = LEVELS[S.cur];
    const rows = [];
    rows.push(['今天学了', studyTime(todaySec())]);
    rows.push(['一共学了', studyTime(totalSec) + ' · ' + days + ' 天']);
    rows.push(['连续打卡', streak() + ' 天']);
    rows.push(['闯关次数', p.totalPlays + ' 次']);
    rows.push(['认过的字', p.hanziLearned + ' 个']);
    rows.push(['写过的字', tracedCount() + ' 个']);
    if (S.cur === 'da') rows.push(['点过的口诀', p.mulPassed + ' / 45 句']);
    /* 认字闯关以前**完全没进报告**：汉字题的 _key 没设，全落进 stats.misc，
       而报告只遍历数学关卡——孩子练了半屏汉字，家长这边一个数都看不见。 */
    const hzGroups = allHanziGroups();
    const hzTotal = ['hanzi_quiz', ...hzGroups.map(g => g.key)].reduce((sum, k) => {
      const stats = p.stats[k];
      if (stats) { sum.right += stats.right; sum.total += stats.total; }
      return sum;
    }, { right: 0, total: 0 });
    rows.push(['认字闯关', statLine(hzTotal, '还没练过')]);
    if (S.cur === 'er') rows.push(['认数字', statLine(p.stats.num10, '还没练过')]);
    else rows.push(['口诀抽背', statLine(p.stats.mul_quiz, '还没练过')]);
    const scored = lv.math.map(m => ({ m, s: p.stats[m.id] })).filter(x => x.s && x.s.total >= 3);
    const weak = scored.map(x => ({ n: x.m.name, r: x.s.right / x.s.total })).sort((a, b) => a.r - b.r);
    /* 汉字分组的正确率跟数学关卡并排（只列练过 3 题以上的组）。
       大宝每个单元名在上下册里重名（都是「第一单元」），所以前面要挂册名。 */
    const hzWeak = hzGroups
      .map(g => ({ n: (g.kind === 'theme' ? '' : g.book + ' ') + g.name + (g.kind === 'theme' ? '' : g.kind === 'xie' ? ' 写字' : ' 识字'), s: p.stats[g.key] }))
      .filter(x => x.s && x.s.total >= 3)
      .map(x => ({ n: x.n, r: x.s.right / x.s.total }))
      .sort((a, b) => a.r - b.r);
    const rateRow = (w, label) =>
      '<div class="list-row"><span class="k">' + label + w.n + '</span><span class="v" style="color:' +
      (w.r >= 0.8 ? 'var(--green)' : w.r >= 0.6 ? 'var(--brand)' : 'var(--red)') + '">' +
      Math.round(w.r * 100) + '%</span></div>';
    document.getElementById('report-card').innerHTML = rows.map(r =>
      '<div class="list-row"><span class="k">' + esc(r[0]) + '</span><span class="v">' + esc(r[1]) + '</span></div>').join('') +
      (weak.length ? '<div style="margin-top:12px;font-size:13px;color:var(--ink2)">各关正确率（低→高）：</div>' +
        weak.map(w => rateRow(w, '')).join('') : '') +
      (hzWeak.length ? '<div style="margin-top:12px;font-size:13px;color:var(--ink2)">认字按单元正确率（低→高）：</div>' +
        hzWeak.map(w => rateRow(w, '')).join('') : '');
    const wb = document.getElementById('wrongbook-card');
    const ready = reviewable(p.wrong);
    const pending = ready.filter(w => !w.reviewed);
    renderCoach(ready, pending, hzGroups, preferred);
    if (!p.wrong.length) {
      wb.innerHTML = '<div class="empty-tip">还没有错题，继续保持 👍</div>';
    } else {
      const batch = (pending.length ? pending : ready).slice(0, 10);
      const order = [...pending, ...ready.filter(w => w.reviewed), ...p.wrong.filter(w => !ready.includes(w))];
      wb.innerHTML = '<b>待复习 ' + pending.length + ' 道 · 重练答对 ' + (ready.length - pending.length) + ' 道</b>' +
        '<div class="btn-row">' +
          (batch.length ? '<button class="btn green sm" id="wb-redo">🎯 ' + (pending.length ? '再练这 ' : '巩固 ') + batch.length + ' 道</button>' : '') +
          '<button class="btn ghost sm" id="wb-clear">清空错题本</button></div>' +
        (batch.length ? '<div class="review-note">汉字和数字练原字，数学和口诀换同类题。答对后保留原记录。</div>' : '') +
        order.map(w => '<div class="list-row"><span class="k">' + esc(w.q) +
          '<br><span class="mistake">你的答案 ' + esc(w.you || '—') + '</span></span>' +
          '<span class="v">' + esc(w.a) + '<div class="review-note">' +
          (!ready.includes(w) ? '旧题仅供回看' : w.reviewed ? '✅ 已答对' : '待复习') + '</div></span></div>').join('');
      document.getElementById('wb-clear').onclick = () => {
        if (!confirm('确定清空「' + KID().name + '」的 ' + p.wrong.length + ' 道错题记录吗？学习成绩会保留。')) return;
        p.wrong = []; save(); openStars(); toast('错题本清空了');
      };
      const rd = document.getElementById('wb-redo');
      if (rd) rd.onclick = () => { sfx.tap(); startReview(batch, openStars); };
    }

    document.getElementById('set-goal').textContent = S.goal;
    document.getElementById('set-rate').textContent = S.rate < 1 ? '慢' : S.rate > 1 ? '快' : '正常';
    showScreen('screen-stars');
    if (pending.length) {
      const picker = document.getElementById('coach-group');
      (picker.disabled ? document.getElementById('coach-start') : picker).focus({preventScroll: true});
      document.getElementById('coach').scrollIntoView({block: 'nearest'});
    }
  }

  /* ═══════════ 游戏乐园（边玩边学 · 每日上限防沉迷） ═══════════ */
  function openGames() {
    if (!gateInfo().open) return goHome();
    const G = window.HMGames;
    if (!G) { toast('游戏还没加载好'); return; }
    const p = ME(); gameDayRoll();
    const remain = gameRemainSec(), cfg = gameCfg();
    const playedMin = Math.floor((p.gamePlayedSec || 0) / 60);
    document.getElementById('game-bank').innerHTML = G.fmt(remain) + '<span class="u">可玩</span>';
    document.getElementById('game-cap').textContent = playedMin > 0
      ? '今天已经玩了 ' + playedMin + ' 分钟，每天最多 ' + cfg.dailyCapMin + ' 分钟'
      : '每天最多玩 ' + cfg.dailyCapMin + ' 分钟，随时可以来玩';
    const grid = document.getElementById('games-grid');
    grid.innerHTML = '';
    G.GAMES.forEach(g => {
      const ok = g.kid.indexOf(S.cur) >= 0;
      const el = document.createElement('div');
      el.className = 'game-card' + (ok ? '' : ' off');
      el.innerHTML = '<div class="gc-ico">' + g.icon + '</div>' +
        '<div class="gc-name">' + g.name + '</div>' +
        '<div class="gc-desc">' + g.desc + '</div>' +
        '<div class="gc-tag">' + g.tag + '</div>';
      el.onclick = () => {
        sfx.tap();
        if (!ok) { toast('这个游戏适合' + (S.cur === 'er' ? '姐姐' : '弟弟') + '玩哦'); return; }
        G.launch(g.id);
      };
      grid.appendChild(el);
    });
    document.getElementById('games-parent').onclick = () => { sfx.tap(); openParent(); };
    showScreen('screen-games');
  }

  /* ─────────── 家长设置（算术验证进入 → 调档位） ─────────── */
  let PARENT_LOCK = null;
  let returnFromParent;
  function newParentQ() {
    const x = 3 + Math.floor(Math.random() * 7), y = 3 + Math.floor(Math.random() * 7);
    PARENT_LOCK = { ans: x + y, ok: (PARENT_LOCK && PARENT_LOCK.ok) || false };
    document.getElementById('parent-q').textContent = x + ' + ' + y + ' = ?';
    const inp = document.getElementById('parent-ans'); if (inp) inp.value = '';
    const err = document.getElementById('parent-err'); if (err) err.classList.add('hide');
  }
  function openParent() {
    returnFromParent = curScreen === 'screen-games' ? openGames : goHome;
    newParentQ();
    document.getElementById('parent-lock').classList.remove('hide');
    document.getElementById('parent-body').classList.add('hide');
    document.getElementById('parent-unlock').onclick = () => { sfx.tap(); parentUnlock(); };
    document.getElementById('parent-back').onclick = () => { sfx.tap(); returnFromParent(); };
    showScreen('screen-parent');
  }
  function parentUnlock() {
    const v = document.getElementById('parent-ans').valueAsNumber;
    if (v === PARENT_LOCK.ans) {
      PARENT_LOCK.ok = true; sfx.ok();
      document.getElementById('parent-lock').classList.add('hide');
      document.getElementById('parent-body').classList.remove('hide');
      renderParent();
    } else { sfx.no(); newParentQ(); document.getElementById('parent-err').classList.remove('hide'); }
  }
  function chips(name, opts, cur) {
    return '<div class="chips">' + opts.map(o =>
      '<button class="chip' + (String(o.v) === String(cur) ? ' on' : '') + '" data-cfg="' + name + '" data-v="' + o.v + '">' + o.t + '</button>').join('') + '</div>';
  }
  function sect(title, hint) {
    return '<div class="set-sect"><div class="set-sect-t">' + title + (hint ? ' <span class="hint">' + hint + '</span>' : '') + '</div>';
  }
  function renderParent() {
    const cfg = gameCfg();
    const body = document.getElementById('parent-body');
    body.innerHTML =
      sect('① 每天最多玩多久', '到点自动停') + chips('dailyCapMin', [15,20,30,45,60].map(v=>({v,t:v+' 分钟'})), cfg.dailyCapMin) + '</div>' +
      sect('② 单次最长', '一次进去最多玩多久，到点提醒休息') + chips('sessionMin', [5,10,15,20].map(v=>({v,t:v+' 分钟'})), cfg.sessionMin) + '</div>' +
      /* ③④⑤ 是 2026-09-20 老曾要的"先学习再玩"：门槛每天重算，这里只调数字 */
      sect('③ 每天累计学习', '学够时间或闯过指定的关卡，任选一种即可进入游戏乐园。') +
        chips('unlockMin', [15,21,30].map(v=>({v,t:v+' 分钟'})), cfg.unlockMin) + '</div>' +
      sect('④ 每天闯关目标', '同一数学关卡只算一次，认字闯关每轮算一关。') +
        '<div class="set-row"><span class="set-lb">🚀 大宝</span>' +
        chips('unlockLvDa', [1,2,3].map(v=>({v,t:v+' 关'})), cfg.unlockLvDa) + '</div>' +
        '<div class="set-row"><span class="set-lb">🐣 二宝</span>' +
        chips('unlockLvEr', [1,2,3].map(v=>({v,t:v+' 关'})), cfg.unlockLvEr) + '</div>' +
        '<p class="foot-note" style="margin-top:6px">两个孩子各算各的，每天重新开始。</p></div>' +
      sect('⑤ 今天直接开门', '只对当前孩子生效，游戏时长限制仍然有效。') +
        '<button class="btn primary" id="gate-open-now">给「' + KID().name + '」今天开一次门 🎮</button></div>' +
      '<div class="btn-row" style="margin-top:16px"><button class="btn primary" id="parent-done">✅ 保存并返回</button></div>';
    body.querySelectorAll('[data-cfg]').forEach(btn => {
      btn.onclick = () => {
        const k = btn.getAttribute('data-cfg');
        S.gameCfg[k] = parseInt(btn.getAttribute('data-v'), 10);
        save(); sfx.tap(); renderParent();
      };
    });
    const nowBtn = document.getElementById('gate-open-now');
    if (nowBtn) nowBtn.onclick = () => { gateForceOpen(); sfx.ok(); toast('今天给「' + KID().name + '」开门啦 🎮'); renderParent(); };
    document.getElementById('parent-done').onclick = () => { sfx.ok(); save(); returnFromParent(); };
  }

  /* ═══════════ 事件绑定 ═══════════ */
  function bind() {
    document.querySelectorAll('[data-back]').forEach(b => {
      b.onclick = () => {
        const t = b.getAttribute('data-back');
        if (t === 'screen-map' && MAP_CTX) { sfx.tap(); if (MAP_CTX.kind === 'hanzi') openHanziMap(); else openMathMap(); return; }
        sfx.tap(); goHome();
      };
    });
    document.getElementById('home-switch').onclick = () => { sfx.tap(); S.cur = null; save(); renderKids(); showScreen('screen-kid'); };
    /* 家长入口（首页）：游戏乐园锁着的时候这是唯一的门 —— 见 02_body.html 里的说明 */
    document.getElementById('home-parent').onclick = () => { sfx.tap(); openParent(); };
    /* 「还没开门」提示浮层：去学习 → 送到这个孩子的主学习模块 */
    document.getElementById('gate-go').onclick = () => {
      sfx.tap(); hideGatePop();
      route(S.cur === 'er' ? 'hanzi' : 'math');
    };
    document.getElementById('gate-cancel').onclick = () => { sfx.tap(); hideGatePop(); };
    document.getElementById('gate-pop').onclick = (e) => { if (e.target.id === 'gate-pop') hideGatePop(); };

    /* 认字卡 */
    document.getElementById('learn-prev').onclick = () => { if (LEARN) { sfx.tap(); LEARN.i = (LEARN.i - 1 + LEARN.list.length) % LEARN.list.length; renderLearn(); } };
    document.getElementById('learn-next').onclick = () => { if (LEARN) { sfx.tap(); LEARN.i = (LEARN.i + 1) % LEARN.list.length; renderLearn(); } };
    document.getElementById('learn-sound').onclick = () => { if (LEARN) speak(LEARN.list[LEARN.i].z); };
    document.getElementById('learn-trace').onclick = () => { if (LEARN) openTrace(LEARN.list[LEARN.i]); };
    /* 从认字卡点「认字闯关」：先考刚学的这一组，孩子刚看完就有反馈 */
    document.getElementById('learn-quiz').onclick = () => {
      sfx.tap();
      /* 一组不够 8 个字就退回全库出题，但成绩仍记在这一组头上——
         题目里有别的组的字是小事，账记混了才是大事。 */
      const list = (LEARN && LEARN.list && LEARN.list.length >= 8)
        ? LEARN.list : hanziPool();
      startHanziQuiz(list, (LEARN && LEARN.key) || null);
    };

    /* 闯关 */
    document.getElementById('quiz-back').onclick = () => { sfx.tap(); if (Q && Q.cfg.backFn) Q.cfg.backFn(); else goHome(); };
    document.getElementById('quiz-sound').onclick = () => { if (Q && Q.list[Q.i]) speakQ(Q.list[Q.i]); };
    document.getElementById('answer-ok').onclick = () => answer(Q && Q.typed);

    /* 结算 */
    document.getElementById('rs-home').onclick = () => { sfx.tap(); goHome(); };
    document.getElementById('rs-again').onclick = () => {
      sfx.tap();
      const cfg = Q.cfg;
      if (cfg.key === 'wrong_redo') return startReview(Q.list.map(q => q._review), cfg.backFn, cfg.focus);
      startQuiz(cfg);
    };

    /* 限时 */
    document.getElementById('timed-back').onclick = () => { sfx.tap(); clearInterval(T && T.timer); openTimedMenu(); };
    document.getElementById('timed-ok').onclick = () => checkTimed();
    document.getElementById('timed-home').onclick = () => { sfx.tap(); goHome(); };
    document.getElementById('timed-again').onclick = () => { sfx.tap(); startTimed(T.mode); };

    /* 乘法口诀 */
    document.getElementById('mul-sound').onclick = () => {
      const t = document.getElementById('mul-show').textContent;
      if (t) speak(t);
    };

    /* 描红 */
    document.getElementById('trace-clear').onclick = () => { if (TRACE && TRACE.reset) TRACE.reset(); };
    document.getElementById('trace-sound').onclick = () => { if (TRACE) speak(TRACE.w.z); };
    document.getElementById('trace-next').onclick = () => {
      if (!TRACE) return;
      let w = pick(TRACE.pool);
      let guard = 0;
      while (w.z === TRACE.w.z && guard++ < 20) w = pick(TRACE.pool);
      openTrace(w);
    };

    /* 设置 */
    document.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => {
      S.goal = Math.max(5, Math.min(120, S.goal + Number(b.getAttribute('data-goal'))));
      save(); document.getElementById('set-goal').textContent = S.goal;
    });
    document.querySelectorAll('[data-rate]').forEach(b => b.onclick = () => {
      S.rate = Number(b.getAttribute('data-rate'));
      save(); document.getElementById('set-rate').textContent = S.rate < 1 ? '慢' : S.rate > 1 ? '快' : '正常';
      toast('语速调好了，读一句听听');
    });
    document.getElementById('set-reset').onclick = () => {
      if (!confirm('确定清空「' + KID().name + '」的全部进度吗？（另一个小朋友不受影响）')) return;
      S.profiles[S.cur] = blankProfile(); save(); goHome(); toast('已经清空');
    };
  }

  /* ═══════════ 点字注音：不认识的字，点一下 ═══════════
     老曾 2026-09-18 要的：数学、语文里任何一个字，点一下就出拼音并念出来。

     🔴 读音只有一个真源：tools/build_pinyin.py 生成的 PY_CHAR / PY_SEG。
        这里**只负责取和画**，绝不在 JS 里另算一套读音判据（判据分叉吃过亏）。
        PY_CHAR 每个字都有兜底；PY_SEG 存「默认读音在该词里是错的」那些，按词定音。

     取音顺序：在**点中的那一块文字**里找盖住这个字的、最长的 PY_SEG 键；
               命中就用它的音，没命中就用 PY_CHAR。
               —— 「按词定音」能成立，全靠这个最长匹配：键是词，能匹配在长句里。 */
  const PY_SKIP = 'button,.choice,.ci-chip,.chip,.map-item,.numpad,input,textarea,select,a,' +
                  'canvas,.icon-btn,.switch,.py-pop,[data-goal],[data-rate],[data-back]';
  let PY_MAXLEN = 2;
  for (const k in PY_SEG) if (k.length > PY_MAXLEN) PY_MAXLEN = k.length;
  const PY_CJK = /[一-龥]/;
  let pyTimer = null;

  /* 在 text 里找盖住第 off 个字的**最长**的键。返回 {key, py, at} 或 null。 */
  function pyFindIn(text, off) {
    for (let L = Math.min(PY_MAXLEN, text.length); L >= 2; L--) {
      for (let st = Math.max(0, off - L + 1); st <= off && st + L <= text.length; st++) {
        if (off >= st + L) continue;
        const key = text.slice(st, st + L);
        if (PY_SEG[key]) {
          const py = PY_SEG[key].split(' ');
          if (py.length === key.length) return { key: key, py: PY_SEG[key], at: off - st };
        }
      }
    }
    return null;
  }
  /* 单字兜底读音。取音的顺序只有这一处写着：**先词表、后单字**。 */
  const pyChar = ch => PY_CHAR[ch] || '';
  /* 一句话里第 off 个字的读音。取音顺序只有这一处实现：**先词表、后单字**。
     🔴 点字注音的气泡、答错后的揭示条，都走这一份。踩过两次坑，都是「另写一遍顺序」：
        ① 揭示条一开始直接调 pyFindIn，而 pyFindIn **只匹配词表、不回落**，
           于是每个多字词的拼音全是空的（测试当场抓到）。
        ② 修①时写成 `pyFindIn(s,i).py` —— 那是**整段**的拼音，不是这一个字的，
           于是「意思」显示成 `yì si yì si`（长 2 的字配了 4 个音节，又是测试抓的）。
           pyFindIn 返回的 py 是整段串，必须用 at 切出自己那一节。 */
  function pyOne(s, off) {
    const hit = pyFindIn(s, off);
    return hit ? (hit.py.split(' ')[hit.at] || pyChar(s[off])) : pyChar(s[off]);
  }
  /* 一段文字逐字的读音 */
  function pyText(text) {
    const s = String(text);
    return s.split('').map((ch, i) => pyOne(s, i));
  }
  /* 文字节点 node 在祖先 root 里的字符偏移。PY_SEG 的键可能被 <b>/<span> 切开，
     所以要按祖先的全文算偏移，再到全文里匹配。 */
  function pyOffsetOf(root, node, off) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n = 0;
    while (w.nextNode()) {
      if (w.currentNode === node) return n + off;
      n += w.currentNode.nodeValue.length;
    }
    return -1;
  }
  /* 从「点了屏幕上的哪个点」推出「点到的是哪个字」，再取它的读音。 */
  function pyReadAt(x, y) {
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); }
    }
    if (!range) return null;
    const node = range.startContainer;
    if (!node || node.nodeType !== 3) return null;      // 点在元素缝里，不是字
    const txt = node.nodeValue;
    let off = Math.min(range.startOffset, txt.length - 1);
    if (off > 0 && !PY_CJK.test(txt[off]) && PY_CJK.test(txt[off - 1])) off--;  // 点在字的右半边
    const ch = txt[off];
    if (!ch || !PY_CJK.test(ch)) return null;           // 数字、标点、emoji：不管

    let hit = pyFindIn(txt, off), root = node.parentElement;
    if (!hit && root && root.parentElement) {           // 往上扩一层，救被标签切开的词
      const up = root.parentElement, o = pyOffsetOf(up, node, off);
      if (o >= 0) { const h2 = pyFindIn(up.textContent, o); if (h2) { hit = h2; root = up; } }
    }
    return {
      ch: ch, off: off, node: node, root: root,
      /* pyOne 走的正是「先词表、后单字」那一份；命中词时它按 hit.at 取这个字那一节，
         跟揭示条同一个来源，两条路不会各算一套。 */
      py: pyOne(txt, off),
      key: hit ? hit.key : '', keyPy: hit ? hit.py : ''
    };
  }
  /* 把这个字的位置交给屏幕：气泡就近弹出来 */
  function pyRectOf(node, off) {
    try {
      const r = document.createRange();
      r.setStart(node, off); r.setEnd(node, off + 1);
      return r.getBoundingClientRect();
    } catch (e) { return null; }
  }
  function pyShow(info, rect) {
    const pop = document.getElementById('py-pop');
    const py = info.py || pyChar(info.ch);              // pyReadAt 已经兜过一层，这里再兜是防手滑
    if (!py) return;                                    // 没数据就不弹，不猜
    /* 命中一个「词」时把孩子认得的那个词也写出来——光一个字的音容易记不住。
       太长的键（整句）不写，那是句子不是词。 */
    const isWord = info.key && info.key.length <= 6;
    pop.innerHTML =
      '<div class="pz kai">' + info.ch + '</div>' +
      '<div class="pp">' + py + '</div>' +
      (isWord ? '<div class="pw">' + info.key + ' <b>' + info.keyPy + '</b></div>' : '');
    pop.classList.add('on');
    const w = pop.offsetWidth, h = pop.offsetHeight;
    const cx = Math.min(Math.max(rect.left + rect.width / 2, w / 2 + 10), window.innerWidth - w / 2 - 10);
    const above = rect.top - h - 16 > 6;
    pop.classList.toggle('below', !above);
    pop.style.left = cx + 'px';
    /* 气泡一律按 translateY(-100%) 定位（见 CSS）：翻到下方＝top 再往下让一个气泡的高度。
       这样上下两态 transform 完全相同，切换时不会有动画滑过被点的字。 */
    pop.style.top = (above ? rect.top - 10 : rect.bottom + 10 + h) + 'px';
    /* 念出来。念**词**比念单字准：多音字单独念，朗读引擎自己也会猜错。
       整句的键就退回念这个字。 */
    speak(isWord ? info.key : info.ch, 0.85);
    clearTimeout(pyTimer);
    pyTimer = setTimeout(() => pop.classList.remove('on'), 7000);
  }
  /* 把气泡收掉：切屏时调（showScreen）。气泡是 fixed + 跨屏幕不消失的，
     不收的话孩子一看别的屏幕，那个字还漂在上面。 */
  function pyHide() {
    const pop = document.getElementById('py-pop');
    if (pop) { pop.classList.remove('on'); pop.innerHTML = ''; }
    clearTimeout(pyTimer);
  }

  function bindPyTap() {
    /* 🔴🔴 老曾 2026-09-20 报的「一点开 / 换人就冒出一个大字还自动朗读」，是**三个**独立缺口
       叠在一起。三道闸各自挡一种，别删其中任何一道：

       ① 开机冷静期（BOOT_GUARD）。从微信/桌面点链接打开本页时，浏览器会在加载完成后、
          于「原触摸坐标」补发一次点击（老曾 2026-09-18 报的「一打开就冒出个『星』字」）。
          旧代码只查「有没有配套的本页 pointerdown」——可 iOS 会把这次补发合成成完整的一套
          （pointerdown→pointerup→click 之间只隔几毫秒），所以那道闸挡不住它。
          开机 1.5 秒内人根本还没看清屏幕，一律不响应，这是唯一能可靠挡住补发点击的判据。

       ② 「按下时和点击时，还是同一块屏幕吗」。元素自己的 onclick 先跑、这里 document 上的
          listener 后跑 —— 点一张会切屏的东西（首页卡片、孩子卡）时，屏幕**已经切走了**，
          这里才拿着**旧坐标**去**新屏幕**上取字，取到的是屏幕上完全不相干的另一个字并朗读。
          2026-09-20 实测复现：点「游戏乐园」卡片 → 冒出「也」；点「数学游戏」→ 冒出「圆」；
          点「描一描」→ 冒出「用」（老曾截图里首页上那个「音」，就是这么漂上去的）。
          判据用「按下时的屏幕」而不是「目标的 DOM 归属」：切屏就等于这次点击不是冲着字来的。

       ③ 800ms 内本页真按下过（老代码那道，保留，挡的是别处来的合成 click）。 */
    let lastDown = 0, downScreen = curScreen;
    document.addEventListener('pointerdown', () => { lastDown = Date.now(); downScreen = curScreen; }, true);
    document.addEventListener('click', e => {
      if (Date.now() - BOOT_AT < 1500) return;                    // ① 开机冷静期
      if (Date.now() - lastDown > 800) return;                    // ③ 没有配套的本页按下 → 残留点击
      if (curScreen !== downScreen) return;                       // ② 按下之后屏幕切走了 → 不是点字
      if (curScreen === 'screen-play') return;                    // 玩游戏时不触发点字注音（地鼠头顶字会被误弹）
      if (!e.clientX && !e.clientY) return;                       // 键盘触发的假点击
      if (e.target.closest && e.target.closest(PY_SKIP)) return;  // 能点的东西有自己的活干
      const info = pyReadAt(e.clientX, e.clientY);
      if (!info) return;
      const rect = pyRectOf(info.node, info.off);
      if (rect) pyShow(info, rect);
    });
  }

  /* 桥：把 App 内部能力暴露给 07_games.js（游戏引擎在独立 IIFE，够不到这里的闭包） */
  window.HMBridge = {
    sfx, beep, speak, toast, confetti, showScreen,
    KID: () => KID(),
    hanziPool: () => hanziPool(),
    cfg: () => gameCfg(),
    opt: (k, v) => gameOpt(k, v),
    /* 一个字默认怎么念（游戏里要显示/朗读它自己的字时用）。走的是**同一份**拼音表，
       免得游戏里另抄一套读音——那就是判据分叉。 */
    hanziPy: (z) => (pyText(z) || [])[0] || '',
    /* 游戏里点一个字 → 弹**同一个**拼音气泡 + 朗读。
       🔴 游戏屏（screen-play）是全局点字注音**故意关掉**的地方（地鼠头顶、方块上的字会被误弹），
          所以游戏里要看拼音必须显式喊这一声；气泡长相和读音仍然走同一份实现，不另抄。
       pyOverride 用来给「数字」也配上读音（1 → yī），拼音表里只有汉字。 */
    pyTap: (z, el, pyOverride) => {
      const py = pyOverride || (pyText(z) || [])[0] || '';
      if (!py) return false;
      const node = (el && el.getBoundingClientRect) ? el : document.getElementById('play-stage');
      pyShow({ ch: z, py: py }, node.getBoundingClientRect());
      return true;
    },
    gameRemainSec: () => gameRemainSec(),
    spendGameSec: (n) => spendGameSec(n),
    openGames: () => openGames()
  };

  /* ═══════════ 启动 ═══════════ */
  load();
  bind();
  bindPyTap();
  renderKids();
  if (S.cur) goHome(); else showScreen('screen-kid');

  // 暴露给自动化测试用（只读，不改界面行为）
  window.__hm = {
    GEN, LEVELS, MUL_KOUJUE, HANZI_QI, HANZI_G2, hanziPool: () => hanziPool(),
    hanziGroups: () => hanziGroups(),
    hanziQFactory: (all) => hanziQFactory(all),
    state: () => S, blankProfile,
    quiz: () => Q, learn: () => LEARN, screen: () => curScreen,
    /* 描红的当前覆盖率（只读）：测试用它证明「写一半不盖章」不是靠猜 */
    traceCoverage: () => (TRACE && TRACE.coverage) ? TRACE.coverage() : 0,
    /* 游戏乐园的门：info/check 是只读探针；reset/forceOpen/addLevel 是**布置输入**的夹具
       （跟 _setCell 一样——摆好输入之后，"锁着能不能进""达标会不会开"仍然走真实逻辑）。 */
    gate: {
      info: () => gateInfo(),
      addLevel: (key) => { gateLevelDone(key); return gateInfo(); },
      forceOpen: () => { gateForceOpen(); return gateInfo(); },
      reset: (kidId) => {
        const p = S.profiles[kidId || S.cur] || ME();
        p.days = {}; p.gate = { day: '', levels: 0, keys: {}, unlocked: false };
        S.gameCfg = Object.assign({}, DEFAULT_GAME_CFG);      // 顺带把家长改过的档位复位
        save();
        if (S.cur) goHome();
        return gateInfo();
      },
      setStudySec: (sec, kidId) => {                          // 直接摆"今天已经学了 N 秒"
        const p = S.profiles[kidId || S.cur] || ME();
        p.days[dayKey()] = sec;
        save();
        if (S.cur) goHome();                                  // 卡片上的"还差几分钟"要跟着变
        return gateInfo();
      }
    },
    /* 点字注音的内部件：给浏览器测试直接驱动**线上这份**实现用。
       测试必须打真身，不许在测试里另抄一套匹配逻辑（那就是判据分叉）。 */
    py: { find: pyFindIn, read: pyReadAt, text: pyText, char: PY_CHAR, seg: PY_SEG, amb: PY_AMB, maxlen: PY_MAXLEN }
  };
})();
