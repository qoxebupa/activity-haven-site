/* Activity Haven – group sign-up sheet (Stage 1)
 * Adds a "Sign-up sheet" button to a program's Details page when that program
 * is listed in the private "AH Groups" Sheet. All data lives in that Sheet;
 * this file only shows it.
 *
 * ONE-TIME SETTING: paste the Web app URL from Google Apps Script between the quotes.
 */
window.AH_GROUPS_URL = window.AH_GROUPS_URL || 'https://script.google.com/macros/s/AKfycbzh__2VUUrjlY5QL8RXRWplfpDLWjhKP5Sf46ctTmE4sbV6VgOJI9Lllvtut_zZfume9Q/exec';

(function () {
  const URL_ = () => window.AH_GROUPS_URL;
  const STORE = 'ahMemberKeys';

  /* ---------- styles ---------- */
  const css = `
  .gs-wrap{margin-top:26px;border-top:1px solid var(--teal-pale,#E4EFEC);padding-top:22px}
  .gs-btn{font:inherit;font-weight:700;font-size:1.02rem;border:0;border-radius:12px;padding:13px 22px;cursor:pointer;margin:6px 8px 6px 0}
  .gs-main{background:var(--teal-deep,#1E5F5B);color:#fff}
  .gs-main:hover{background:var(--teal-mid,#2F8C82)}
  .gs-alt{background:var(--coral,#D6604A);color:#fff}
  .gs-plain{background:#ECE9E1;color:var(--charcoal,#2B2B26)}
  .gs-panel{margin-top:16px;background:#fff;border:2px solid var(--teal-pale,#E4EFEC);border-radius:14px;padding:22px 24px}
  .gs-panel h2{font-size:1.3rem;color:var(--teal-deep,#1E5F5B);margin:0 0 10px}
  .gs-row{display:flex;gap:6px 22px;flex-wrap:wrap;font-size:1rem;margin-bottom:12px}
  .gs-row b{display:block;font-size:.74rem;text-transform:uppercase;letter-spacing:.06em;color:var(--charcoal-soft,#55524A)}
  .gs-list{margin:6px 0 16px;padding:0;list-style:none;border-top:1px solid #eee}
  .gs-list li{padding:7px 4px;border-bottom:1px solid #eee}
  .gs-list li.gs-empty{color:var(--charcoal-soft,#55524A);font-style:italic}
  .gs-panel label{display:block;font-weight:600;margin:10px 0 4px}
  .gs-panel input[type=text],.gs-panel input[type=email]{font:inherit;width:100%;max-width:420px;padding:11px 13px;border:2px solid #cfd8d5;border-radius:10px}
  .gs-panel input:focus{outline:3px solid var(--gold,#E3A23B);border-color:transparent}
  .gs-consent{display:flex;gap:10px;align-items:flex-start;font-weight:400 !important;font-size:.95rem;max-width:560px}
  .gs-consent input{width:22px;height:22px;margin-top:3px;flex-shrink:0}
  .gs-msg{margin-top:14px;padding:12px 14px;border-radius:10px;font-size:1rem}
  .gs-msg.ok{background:#E4EFEC;color:#1E5F5B}.gs-msg.err{background:#F3E4E0;color:#B84D39}
  .gs-small{font-size:.9rem;color:var(--charcoal-soft,#55524A)}
  .gs-link{background:none;border:0;padding:0;font:inherit;color:var(--teal-deep,#1E5F5B);text-decoration:underline;cursor:pointer}
  .gs-hp{position:absolute;left:-9999px}
  .gs-done{display:inline-block;font-weight:700;font-size:1.02rem;color:var(--teal-deep,#1E5F5B);background:var(--teal-pale,#E4EFEC);border-radius:12px;padding:13px 18px;margin:6px 8px 6px 0}
  `;
  function addCss() {
    if (document.getElementById('gs-css')) return;
    const s = document.createElement('style'); s.id = 'gs-css'; s.textContent = css; document.head.appendChild(s);
  }

  /* ---------- helpers ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function keys() { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } }
  function saveKey(group, k) { try { const o = keys(); if (k) o[group] = k; else delete o[group]; localStorage.setItem(STORE, JSON.stringify(o)); } catch (e) {} }
  function pendingKey() { try { return sessionStorage.getItem('ahPendingMember') || ''; } catch (e) { return ''; } }

  async function getInfo(match, memberKey) {
    const q = new URLSearchParams({ day: match.day, program: match.program });
    if (memberKey) q.set('member', memberKey);
    const r = await fetch(URL_() + '?' + q.toString());
    return r.json();
  }
  async function post(body) {
    const r = await fetch(URL_(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    return r.json();
  }
  function nowText() {
    return new Date().toLocaleString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  /* ---------- main ---------- */
  async function init(match, container) {
    if (!URL_() || /PASTE_/.test(URL_())) return;              // not set up yet: show nothing
    const card = container.querySelector('.detail-card') || container;

    // A member link (?member=...) arrives from the welcome email: remember it on this device.
    const params = new URLSearchParams(location.search);
    const fromLink = params.get('member');
    if (fromLink) {
      try { sessionStorage.setItem('ahPendingMember', fromLink); } catch (e) {}
      params.delete('member');
      history.replaceState(null, '', location.pathname + '?' + params.toString());
    }

    let info;
    try {
      // We don't know the group name until we ask, so try any key we hold.
      const held = fromLink || pendingKey() || Object.values(keys())[0] || '';
      info = await getInfo(match, held);
      if (info.group) {
        const k = fromLink || pendingKey() || keys()[info.group.name] || '';
        if (k !== held) info = await getInfo(match, k);
        if (info.member) saveKey(info.group.name, k);
        else if (info.memberInvalid) saveKey(info.group.name, null);
        try { sessionStorage.removeItem('ahPendingMember'); } catch (e) {}
      }
    } catch (e) { console.warn('Sign-up sheet unavailable', e); return; }
    if (!info || !info.group) return;

    addCss();
    const wrap = document.createElement('div');
    wrap.className = 'gs-wrap';
    card.appendChild(wrap);
    const state = { info, match, memberKey: keys()[info.group.name] || '' };
    renderButtons(wrap, state);
    if (fromLink && info.member) {
      openActions(wrap, state, `Welcome, ${info.member.name}! This device will now recognise you.`);
    }
  }

  function renderButtons(wrap, st) {
    const g = st.info.group;
    wrap.innerHTML = `
      <button class="gs-btn gs-main" data-a="sheet">${esc(g.buttonText)}</button>
      ${st.info.member ? `<button class="gs-btn gs-alt" data-a="actions">Actions ▾</button>` : ''}
      <div class="gs-area"></div>`;
    wrap.querySelector('[data-a=sheet]').onclick = () => openSheet(wrap, st);
    const a = wrap.querySelector('[data-a=actions]');
    if (a) a.onclick = () => {
      // Second press closes the panel, so the button never seems to do nothing
      const open = wrap.querySelector('.gs-area [data-a=leave]');
      if (open) wrap.querySelector('.gs-area').innerHTML = '';
      else openActions(wrap, st);
    };
  }

  function header(st) {
    const g = st.info.group, names = st.info.names || [];
    return `
      <h2>${esc(g.name)}</h2>
      <div class="gs-row">
        <div><b>Event date</b>${esc(g.eventLabel)}</div>
        <div><b>Today</b><span class="gs-now">${esc(nowText())}</span></div>
      </div>
      <div class="gs-small">Already signed up (${names.length}):</div>
      <ul class="gs-list">${names.length ? names.map(n => `<li>${esc(n)}</li>`).join('') : '<li class="gs-empty">No one yet – be the first!</li>'}</ul>`;
  }

  function startClock(area) {
    const el = area.querySelector('.gs-now');
    if (!el) return;
    const t = setInterval(() => { if (!document.body.contains(el)) return clearInterval(t); el.textContent = nowText(); }, 30000);
  }

  function show(area, ok, text) {
    const m = area.querySelector('.gs-msg');
    m.className = 'gs-msg ' + (ok ? 'ok' : 'err');
    m.innerHTML = esc(text);
    m.hidden = false;
  }

  /* ---------- the sign-up sheet ---------- */
  function openSheet(wrap, st) {
    const area = wrap.querySelector('.gs-area');
    area.innerHTML = `
      <div class="gs-panel">
        ${header(st)}
        <label for="gs-name">Your name or initials</label>
        <input type="text" id="gs-name" maxlength="40" autocomplete="name" placeholder="e.g. Pat M.">
        <input type="text" class="gs-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        <div class="gs-join" hidden>
          <label for="gs-email">Your email address (never revealed)</label>
          <input type="email" id="gs-email" autocomplete="email" placeholder="you@example.com">
          <label class="gs-consent"><input type="checkbox" id="gs-consent">
            <span>I agree that ${esc(st.info.group.name)} and Activity Haven may email me about this group, and that messages I send to the group will be shared with its members. I can leave anytime.</span></label>
          <p class="gs-small">The group leader or moderator will review your request, and you'll get an email either way.</p>
        </div>
        <div style="margin-top:14px">
          <button class="gs-btn gs-main" data-a="once">Just this one event</button>
          ${(st.info.names || []).length ? '<button class="gs-btn gs-alt" data-a="off">Changed my mind</button>' : ''}
          <button class="gs-btn gs-alt" data-a="join">Save and become a free group member</button>
          <button class="gs-btn gs-plain" data-a="cancel">Cancel</button>
        </div>
        <p class="gs-small" style="margin-top:10px">Already a member on another device? <button class="gs-link" data-a="link">Email me my link</button></p>
        <div class="gs-msg" hidden></div>
      </div>`;
    startClock(area);
    const $ = s => area.querySelector(s);
    const hp = () => $('.gs-hp').value;
    const busy = on => area.querySelectorAll('button').forEach(b => b.disabled = on);

    $('[data-a=cancel]').onclick = () => { area.innerHTML = ''; };

    $('[data-a=once]').onclick = async () => {
      const name = $('#gs-name').value.trim();
      if (!name) return show(area, false, 'Please enter your name or initials.');
      busy(true);
      try {
        const r = await post({ action: 'signup', day: st.match.day, program: st.match.program, name, website: hp() });
        if (r.ok && r.names) { st.info.names = r.names; openSheet(wrap, st); show(wrap.querySelector('.gs-area'), true, r.msg); return; }
        show(area, r.ok, r.msg);
      } catch (e) { show(area, false, 'Sorry, we could not reach the sign-up sheet. Please try again.'); }
      busy(false);
    };

    const offBtn = $('[data-a=off]');
    if (offBtn) offBtn.onclick = async () => {
      const name = $('#gs-name').value.trim();
      if (!name) { $('#gs-name').focus(); return show(area, false, 'Type your name or initials exactly as on the list, then press "Changed my mind" again.'); }
      busy(true);
      try {
        const r = await post({ action: 'unsignup', day: st.match.day, program: st.match.program, name, website: hp() });
        if (r.ok && r.names) { st.info.names = r.names; openSheet(wrap, st); show(wrap.querySelector('.gs-area'), true, r.msg); return; }
        show(area, r.ok, r.msg);
      } catch (e) { show(area, false, 'Sorry, please try again.'); }
      busy(false);
    };

    $('[data-a=join]').onclick = async () => {
      const join = $('.gs-join');
      if (join.hidden) { join.hidden = false; $('[data-a=join]').textContent = 'Send my membership request'; $('#gs-email').focus(); return; }
      const name = $('#gs-name').value.trim(), email = $('#gs-email').value.trim(), consent = $('#gs-consent').checked;
      if (!name) return show(area, false, 'Please enter your name or initials.');
      if (!email) return show(area, false, 'Please enter your email address.');
      if (!consent) return show(area, false, 'Please tick the box to agree to group emails.');
      busy(true);
      try {
        const r = await post({ action: 'join', day: st.match.day, program: st.match.program, name, email, consent, website: hp() });
        if (r.ok && r.names) { st.info.names = r.names; openSheet(wrap, st); show(wrap.querySelector('.gs-area'), true, r.msg); return; }
        show(area, r.ok, r.msg);
      } catch (e) { show(area, false, 'Sorry, we could not send your request. Please try again.'); }
      busy(false);
    };

    $('[data-a=link]').onclick = async () => {
      const join = $('.gs-join');
      join.hidden = false;
      const email = $('#gs-email').value.trim();
      if (!email) { $('#gs-email').focus(); return show(area, false, 'Type your email address above, then press "Email me my link" again.'); }
      busy(true);
      try {
        const r = await post({ action: 'sendLink', day: st.match.day, program: st.match.program, email, website: hp() });
        show(area, r.ok, r.msg);
      } catch (e) { show(area, false, 'Sorry, please try again.'); }
      busy(false);
    };

    $('#gs-name').focus();
  }

  /* ---------- the member Actions menu ---------- */
  function openActions(wrap, st, welcome) {
    const area = wrap.querySelector('.gs-area');
    const m = st.info.member;
    area.innerHTML = `
      <div class="gs-panel">
        ${header(st)}
        <p>Signed in as <b>${esc(m.name)}</b>.</p>
        ${m.signedUp
          ? `<span class="gs-done">✓ Signed up</span><button class="gs-btn gs-alt" data-a="undo">Changed my mind</button>`
          : `<button class="gs-btn gs-main" data-a="me">Just sign up for ${esc(st.info.group.eventLabel.split(',')[0])}</button>`}
        <button class="gs-btn gs-plain" data-a="leave">Delete my membership</button>
        <button class="gs-btn gs-plain" data-a="close">Close</button>
        <div class="gs-msg" hidden></div>
      </div>`;
    startClock(area);
    if (welcome) show(area, true, welcome);
    const $ = s => area.querySelector(s);
    $('[data-a=close]').onclick = () => { area.innerHTML = ''; };

    const meBtn = $('[data-a=me]');
    if (meBtn) meBtn.onclick = async () => {
      meBtn.disabled = true;
      try {
        const r = await post({ action: 'memberSignup', memberKey: st.memberKey });
        if (r.ok) { st.info.names = r.names; m.signedUp = true; openActions(wrap, st); show(wrap.querySelector('.gs-area'), true, r.msg); return; }
        show(area, false, r.msg);
      } catch (e) { show(area, false, 'Sorry, please try again.'); }
      meBtn.disabled = false;
    };

    const undoBtn = $('[data-a=undo]');
    if (undoBtn) undoBtn.onclick = async () => {
      undoBtn.disabled = true;
      try {
        const r = await post({ action: 'memberUnsignup', memberKey: st.memberKey });
        if (r.ok) { st.info.names = r.names; m.signedUp = false; openActions(wrap, st); show(wrap.querySelector('.gs-area'), true, r.msg); return; }
        show(area, false, r.msg);
      } catch (e) { show(area, false, 'Sorry, please try again.'); }
      undoBtn.disabled = false;
    };

    $('[data-a=leave]').onclick = async () => {
      const b = $('[data-a=leave]');
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to confirm – this removes your email'; b.className = 'gs-btn gs-alt'; return; }
      b.disabled = true;
      try {
        const r = await post({ action: 'leave', memberKey: st.memberKey });
        if (r.ok) { saveKey(st.info.group.name, null); st.memberKey = ''; delete st.info.member; renderButtons(wrap, st); }
        const area2 = wrap.querySelector('.gs-area');
        area2.innerHTML = '<div class="gs-panel"><div class="gs-msg"></div></div>';
        show(area2, r.ok, r.msg);
      } catch (e) { show(area, false, 'Sorry, please try again.'); b.disabled = false; }
    };
  }

  window.ahGroupSignup = { init };
})();
