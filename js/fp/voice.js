/* global Dune2 */
/** Radio chatter and vehicle callouts for the first-person view. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const LINES = {
    enter: ['Commander on board. Systems online.', 'Welcome aboard, Commander. We are ready to roll.'],
    follow: ['Copy that, moving with you.', 'Right behind you, Commander.', 'On your six.', 'Forming up on you.'],
    attack: ['Engaging target!', 'Target acquired, opening fire!', 'Firing on your mark!', 'Lighting them up!'],
    ground: ['Suppressing that position!', 'Laying down fire!', 'Pouring it on!'],
    hold: ['Holding position.', 'Digging in here.', 'Standing fast.'],
    none: ['No friendly units in range.'],
    contact: ['Contact! Hostiles ahead!', 'Enemy spotted!', 'We have company!'],
    hit: ['We are taking fire!', 'Incoming!', 'They have us zeroed!'],
    lowHp: ['Hull integrity critical!', 'We cannot take much more of this!'],
    kill: ['Target destroyed!', 'Scratch one!', 'Got them!', 'Hostile down!'],
    reload: ['Reloading.', 'Gun cycling.'],
    recharge: ['Shells recharging.', 'Capacitors charging.'],
    unarmed: ['This vehicle carries no weapons.'],
    storm: ['Sandstorm incoming. Visibility will drop.', 'Warning: a sandstorm is approaching.'],
    stormEnd: ['The sandstorm has passed.'],
    worm: ['Wormsign! Get to the rock!', 'Sandworm! Move, move!'],
    underAttack: ['Commander, our forces are under attack.'],
    lost: ['We lost a unit!', 'Man down!'],
    takeoff: ['Ornithopter airborne. Beginning reconnaissance.', 'Wings out. Let us see what they are hiding.'],
    recon: ['Enemy forces spotted below.', 'Marking hostile positions.', 'I have eyes on the enemy.'],
  };

  /** The same callouts in other languages, line for line with LINES. */
  const TRANSLATIONS = {
    zh: {
      enter: ['指挥官已就位，系统上线。', '欢迎上车，指挥官。随时可以出发。'],
      follow: ['收到，跟你一起行动。', '就在你身后，指挥官。', '掩护你的后方。', '向你靠拢集结。'],
      attack: ['接敌开火！', '目标锁定，开火！', '向你标记的目标开火！', '狠狠地打！'],
      ground: ['火力压制那个位置！', '全力开火！', '猛烈射击！'],
      hold: ['坚守阵地。', '就地设防。', '原地待命。'],
      none: ['范围内没有友军单位。'],
      contact: ['发现敌军！敌人在前方！', '发现敌人！', '有客人来了！'],
      hit: ['我们遭到攻击！', '小心炮火！', '他们瞄准我们了！'],
      lowHp: ['车体严重受损！', '我们撑不了多久了！'],
      kill: ['目标已摧毁！', '干掉一个！', '打中了！', '敌人倒下了！'],
      reload: ['正在装填。', '火炮复位中。'],
      recharge: ['弹药补给中。', '电容充电中。'],
      unarmed: ['这辆车没有武器。'],
      storm: ['沙尘暴来袭，能见度将下降。', '警告：沙尘暴正在逼近。'],
      stormEnd: ['沙尘暴已经过去。'],
      worm: ['沙虫迹象！快去岩石区！', '沙虫！快走，快走！'],
      underAttack: ['指挥官，我军遭到攻击。'],
      lost: ['我们损失了一个单位！', '有人倒下了！'],
      takeoff: ['扑翼机已升空，开始侦察。', '机翼展开。看看他们藏着什么。'],
      recon: ['下方发现敌军。', '正在标记敌人位置。', '我看到敌人了。'],
    },
    mr: {
      enter: ['कमांडर वाहनात आहेत. सर्व यंत्रणा सुरू.', 'स्वागत आहे, कमांडर. आम्ही निघायला तयार आहोत.'],
      follow: ['समजलं, तुमच्यासोबत येतोय.', 'अगदी तुमच्या मागे, कमांडर.', 'मागून आम्ही सांभाळतो.', 'तुमच्याभोवती जमा होतोय.'],
      attack: ['निशाण्यावर हल्ला!', 'निशाणा साधला, गोळीबार सुरू!', 'तुमच्या खुणेवर गोळीबार!', 'त्यांची धूळधाण उडवा!'],
      ground: ['त्या जागेवर मारा करा!', 'गोळीबार सुरू ठेवा!', 'जोरात मारा करा!'],
      hold: ['इथेच ठाम आहोत.', 'इथेच ठाण मांडतोय.', 'जागेवर पक्के आहोत.'],
      none: ['जवळपास आपली कोणतीही तुकडी नाही.'],
      contact: ['सावधान! समोर शत्रू आहे!', 'शत्रू दिसला!', 'पाहुणे आलेत!'],
      hit: ['आपल्यावर गोळीबार होतोय!', 'हल्ला होतोय!', 'त्यांनी आपल्यावर नेम धरलाय!'],
      lowHp: ['वाहनाची अवस्था गंभीर आहे!', 'आता फार वेळ टिकाव लागणार नाही!'],
      kill: ['लक्ष्य नष्ट झालं!', 'एक कमी झाला!', 'संपवला!', 'शत्रू पडला!'],
      reload: ['दारूगोळा भरत आहे.', 'तोफ तयार होत आहे.'],
      recharge: ['तोफेचे गोळे भरले जात आहेत.', 'बॅटरी चार्ज होत आहे.'],
      unarmed: ['या वाहनावर शस्त्रं नाहीत.'],
      storm: ['वाळूचं वादळ येतंय. पुढचं कमी दिसेल.', 'इशारा: वाळूचं वादळ जवळ येत आहे.'],
      stormEnd: ['वाळूचं वादळ ओसरलं.'],
      worm: ['वाळूच्या किड्याची चाहूल! खडकावर चला!', 'वाळूचा किडा! पळा, पळा!'],
      underAttack: ['कमांडर, आपल्या सैन्यावर हल्ला होत आहे.'],
      lost: ['आपली एक तुकडी गेली!', 'आपला माणूस पडला!'],
      takeoff: ['विमान हवेत आहे. टेहळणी सुरू.', 'पंख पसरले. बघूया ते काय लपवतायत.'],
      recon: ['खाली शत्रूचं सैन्य दिसतंय.', 'शत्रूच्या जागा नोंदवतोय.', 'मला शत्रू दिसतोय.'],
    },
    hi: {
      enter: ['कमांडर गाड़ी में हैं। सभी सिस्टम चालू।', 'स्वागत है, कमांडर। हम चलने को तैयार हैं।'],
      follow: ['समझ गए, आपके साथ चल रहे हैं।', 'ठीक आपके पीछे, कमांडर।', 'पीछे से हम संभालेंगे।', 'आपके आसपास इकट्ठा हो रहे हैं।'],
      attack: ['निशाने पर हमला!', 'निशाना लगा, फायर!', 'आपके इशारे पर फायर!', 'इनकी धज्जियाँ उड़ा दो!'],
      ground: ['उस जगह पर गोलीबारी करो!', 'फायर जारी रखो!', 'ज़ोरदार फायर करो!'],
      hold: ['यहीं डटे हैं।', 'यहीं मोर्चा संभाल रहे हैं।', 'अपनी जगह पर अडिग हैं।'],
      none: ['आसपास हमारी कोई टुकड़ी नहीं है।'],
      contact: ['सावधान! सामने दुश्मन है!', 'दुश्मन दिख गया!', 'मेहमान आ गए!'],
      hit: ['हम पर गोलीबारी हो रही है!', 'हमला हो रहा है!', 'उन्होंने हम पर निशाना साध लिया है!'],
      lowHp: ['गाड़ी की हालत गंभीर है!', 'अब ज़्यादा देर नहीं टिक पाएँगे!'],
      kill: ['निशाना तबाह!', 'एक और ख़त्म!', 'मार गिराया!', 'दुश्मन ढेर!'],
      reload: ['गोला बारूद भरा जा रहा है।', 'तोप तैयार हो रही है।'],
      recharge: ['तोप के गोले भरे जा रहे हैं।', 'बैटरी चार्ज हो रही है।'],
      unarmed: ['इस गाड़ी में कोई हथियार नहीं है।'],
      storm: ['रेत का तूफ़ान आ रहा है। आगे कम दिखेगा।', 'चेतावनी: रेत का तूफ़ान क़रीब आ रहा है।'],
      stormEnd: ['रेत का तूफ़ान गुज़र गया।'],
      worm: ['रेत के कीड़े की आहट! चट्टान पर चलो!', 'रेत का कीड़ा! भागो, भागो!'],
      underAttack: ['कमांडर, हमारी सेना पर हमला हो रहा है।'],
      lost: ['हमारी एक टुकड़ी गई!', 'हमारा जवान गिर गया!'],
      takeoff: ['विमान हवा में है। टोह लेना शुरू।', 'पंख खुल गए। देखते हैं ये क्या छिपा रहे हैं।'],
      recon: ['नीचे दुश्मन की सेना दिख रही है।', 'दुश्मन की जगहें चिह्नित कर रहे हैं।', 'मुझे दुश्मन दिख रहा है।'],
    },
  };

  /**
   * Each announcement uses the next language in turn. `sec` is speaking time per character.
   * Without a Marathi voice, a Hindi one reads the same script.
   */
  const LANGS = [
    { id: 'en', tag: 'en-US', match: /^en/i, sec: 0.065 },
    { id: 'zh', tag: 'zh-CN', match: /^(zh|cmn)(?:[-_](?:hans|cn|tw|sg)\b|$)/i, sec: 0.22 },
    { id: 'mr', tag: 'mr-IN', match: /^mr/i, sec: 0.08, fallback: 'hi' },
    { id: 'hi', tag: 'hi-IN', match: /^hi/i, sec: 0.075 },
  ];
  const linesFor = (lang) => TRANSLATIONS[lang] || LINES;

  const COOLDOWN = { contact: 20, hit: 8, lowHp: 15, kill: 4, reload: 6, recharge: 6, worm: 20, underAttack: 20, lost: 12, unarmed: 4, recon: 10 };
  const SYSTEM = new Set(['enter', 'none', 'reload', 'recharge', 'unarmed', 'lowHp', 'underAttack', 'takeoff', 'storm', 'stormEnd']);
  const CALLSIGNS = ['Sierra', 'Viper', 'Hawk', 'Dagger', 'Nomad', 'Falcon'];

  let voices = {};
  let turn = 0;
  let enabled = true;
  let active = false;
  let busyUntil = 0;
  const last = {};
  let onLine = null;

  function synth() {
    return global.speechSynthesis || null;
  }

  function pickVoices() {
    const s = synth();
    if (!s) return;
    const list = s.getVoices();
    const bad = /bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|fred|junior|ralph|kathy|grandma|grandpa/i;
    const pref = /google|natural|premium|enhanced|daniel|aaron|alex|samantha|evan|nathan|reed|rocko|eddy|flo|sandy|shelley|microsoft/i;
    voices = {};
    for (const L of LANGS) {
      const good = list.filter((v) => L.match.test(v.lang) && !bad.test(v.name));
      // Chinese puts natural and mainland Mandarin voices first.
      const rank = L.id === 'zh'
        ? (v) => (/cn|hans/i.test(v.lang) ? 2 : 0) + (/^(eddy|flo|reed|rocko|sandy|shelley)/i.test(v.name) ? 0 : 4)
        : (v) => (pref.test(v.name) ? 1 : 0);
      good.sort((a, b) => rank(b) - rank(a) || pref.test(b.name) - pref.test(a.name));
      const best = L.id === 'zh' ? good.filter((v) => rank(v) === rank(good[0])) : good;
      voices[L.id] = best.slice(0, 6);
    }
  }

  /** Hindi voices stumble on letters only Marathi uses. */
  const forHindiVoice = (text) => text.replace(/ळ/g, 'ल').replace(/ॲ/g, 'ऐ').replace(/ऱ/g, 'र');

  if (synth()) {
    pickVoices();
    if (synth().addEventListener) synth().addEventListener('voiceschanged', pickVoices);
  }

  D.FPVoice = {
    LINES,
    TRANSLATIONS,
    LANGS,

    start(cb) {
      active = true;
      onLine = cb;
      busyUntil = 0;
      for (const k in last) delete last[k];
      pickVoices();
    },

    stop() {
      active = false;
      if (synth()) synth().cancel();
    },

    toggle() {
      enabled = !enabled;
      if (!enabled && synth()) synth().cancel();
      return enabled;
    },

    /** Speak a callout. Urgent lines interrupt; others wait their turn or drop. */
    say(kind, urgent) {
      if (!active || !enabled || !LINES[kind]) return false;
      const now = performance.now() / 1000;
      const cd = COOLDOWN[kind] || 0;
      if (last[kind] && now - last[kind] < cd) return false;
      if (!urgent && now < busyUntil) return false;
      last[kind] = now;
      const i = Math.floor(Math.random() * LINES[kind].length);
      const L = LANGS[turn];
      turn = (turn + 1) % LANGS.length;
      const text = linesFor(L.id)[kind][i];
      const sys = SYSTEM.has(kind);
      const sign = Math.floor(Math.random() * CALLSIGNS.length);
      const who = sys ? 'SYSTEMS' : CALLSIGNS[sign].toUpperCase();
      busyUntil = now + 0.6 + text.length * L.sec;
      if (onLine) onLine(who, text, L.tag);
      if (D.FPAudio && D.FPAudio.squelch) D.FPAudio.squelch();
      const s = synth();
      if (!s || !global.SpeechSynthesisUtterance) return true;
      if (urgent) s.cancel();
      let pool = voices[L.id] || [];
      const borrowed = !pool.length && L.fallback && (voices[L.fallback] || []).length > 0;
      if (borrowed) pool = voices[L.fallback];
      const u = new SpeechSynthesisUtterance(borrowed ? forHindiVoice(text) : text);
      if (pool.length) u.voice = pool[sys || pool.length === 1 ? 0 : 1 + (sign % (pool.length - 1))];
      u.lang = (u.voice && u.voice.lang) || L.tag;
      const pace = L.id === 'en' ? 0.1 : 0;
      u.rate = (sys ? 0.95 : 1.05) + pace;
      u.pitch = sys ? 0.9 : 0.8 + Math.random() * 0.3;
      u.volume = 0.9;
      u.onend = () => {
        if (active && D.FPAudio && D.FPAudio.squelch) D.FPAudio.squelch(true);
      };
      s.speak(u);
      return true;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
