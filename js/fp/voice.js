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
    worm: ['Wormsign! Get to the rock!', 'Sandworm! Move, move!'],
    underAttack: ['Commander, our forces are under attack.'],
    lost: ['We lost a unit!', 'Man down!'],
    takeoff: ['Ornithopter airborne. Beginning reconnaissance.', 'Wings out. Let us see what they are hiding.'],
    recon: ['Enemy forces spotted below.', 'Marking hostile positions.', 'I have eyes on the enemy.'],
  };

  const COOLDOWN = { contact: 20, hit: 8, lowHp: 15, kill: 4, reload: 6, recharge: 6, worm: 20, underAttack: 20, lost: 12, unarmed: 4, recon: 10 };
  const SYSTEM = new Set(['enter', 'none', 'reload', 'recharge', 'unarmed', 'lowHp', 'underAttack', 'takeoff']);
  const CALLSIGNS = ['Sierra', 'Viper', 'Hawk', 'Dagger', 'Nomad', 'Falcon'];

  let voices = [];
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
    const all = s.getVoices().filter((v) => /^en/i.test(v.lang));
    const bad = /bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|fred|junior|ralph|kathy|grandma|grandpa/i;
    const good = all.filter((v) => !bad.test(v.name));
    const pref = /google|natural|premium|enhanced|daniel|aaron|alex|samantha|evan|nathan|reed|rocko|eddy|flo|sandy|shelley|microsoft/i;
    good.sort((a, b) => (pref.test(b.name) ? 1 : 0) - (pref.test(a.name) ? 1 : 0));
    voices = good.slice(0, 6);
  }

  if (synth()) {
    pickVoices();
    if (synth().addEventListener) synth().addEventListener('voiceschanged', pickVoices);
  }

  D.FPVoice = {
    LINES,

    start(cb) {
      active = true;
      onLine = cb;
      busyUntil = 0;
      for (const k in last) delete last[k];
      if (!voices.length) pickVoices();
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
      const opts = LINES[kind];
      const text = opts[Math.floor(Math.random() * opts.length)];
      const sys = SYSTEM.has(kind);
      const who = sys ? 'SYSTEMS' : CALLSIGNS[Math.floor(Math.random() * CALLSIGNS.length)].toUpperCase();
      busyUntil = now + 0.6 + text.length * 0.065;
      if (onLine) onLine(who, text);
      if (D.FPAudio && D.FPAudio.squelch) D.FPAudio.squelch();
      const s = synth();
      if (!s || !global.SpeechSynthesisUtterance) return true;
      if (urgent) s.cancel();
      const u = new SpeechSynthesisUtterance(text);
      if (voices.length) {
        const idx = sys ? 0 : 1 + (CALLSIGNS.indexOf(who[0] + who.slice(1).toLowerCase()) % Math.max(1, voices.length - 1));
        u.voice = voices[Math.min(idx, voices.length - 1)];
      }
      u.lang = (u.voice && u.voice.lang) || 'en-US';
      u.rate = sys ? 1.05 : 1.15;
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
