// Errands on the phone: the list, the new-errand sheet, and alerts. These run
// in the cloud, so they work with the PC off.
window.ButlerErrands = ({ api, $, listen }) => {
  let list = [];
  let open = null; // errand shown in the sheet
  let synced = false;

  const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const DOT = { active: 'working', replied: 'asking', stopped: '', draft: '' };

  function sub(e) {
    if (e.status === 'replied') return `Replied ${when(e.reply.at)}`;
    if (e.status === 'draft') return 'Draft, not sent';
    const n = e.sends.length;
    const base = `${n} sent to ${e.to}`;
    if (e.error) return `${base}. ${e.error}`;
    if (e.status === 'stopped') return `Stopped. ${base}`;
    return `${base}, every ${e.everyHours} h`;
  }

  function render() {
    const rows = $('errands');
    rows.replaceChildren();
    for (const e of list) {
      const el = document.createElement('div');
      el.className = 'row';
      el.innerHTML = '<span class="dot"></span><div class="main"><div class="t"></div><div class="s"></div></div><span class="chev">›</span>';
      el.firstChild.className = `dot ${DOT[e.status] || ''}`;
      el.querySelector('.t').textContent = e.label || e.subject || 'Errand';
      el.querySelector('.s').textContent = sub(e);
      el.onclick = () => show(e);
      rows.appendChild(el);
    }
    const add = document.createElement('div');
    add.className = 'row add';
    add.innerHTML = '<div class="main"><div class="t">New errand</div></div>';
    add.onclick = () => show(null);
    rows.appendChild(add);
  }

  async function refresh() {
    try {
      const r = await api('/api/errands');
      list = r.errands;
      render();
      alertsButton(r.vapidKey);
      if (open) { const fresh = list.find((e) => e.id === open.id); if (fresh) fill(fresh); }
    } catch { /* the main poll already shows a relay problem */ }
  }

  // ── the sheet: ask, then review, then start ─────────────────────────────
  const F = ['to', 'subject', 'body', 'everyHours'];
  function fill(e) {
    open = e;
    $('er-title').textContent = e ? e.label || 'Errand' : 'New errand';
    $('er-ask').hidden = !!e;
    $('er-edit').hidden = !e;
    $('er-error').textContent = e && e.error ? e.error : '';
    if (!e) return;
    for (const f of F) $(`er-${f}`).value = e[f] ?? '';
    const r = $('er-reply');
    r.hidden = !e.reply;
    if (e.reply) r.textContent = `${e.reply.from}, ${when(e.reply.at)}\n\n${e.reply.text || e.reply.subject}`;
    $('er-sent').textContent = e.sends.length ? `Sent ${e.sends.length}: ${e.sends.map((s) => when(s.at)).join(', ')}` : '';
    const btn = (id, on) => { $(id).hidden = !on; };
    btn('er-start', e.status === 'draft');
    btn('er-stop', e.status === 'active');
    btn('er-resume', e.status === 'stopped' || e.status === 'replied');
  }

  function show(e) {
    $('er-text').value = '';
    fill(e);
    $('errand').showModal();
  }

  const fields = () => Object.fromEntries(F.map((f) => [f, $(`er-${f}`).value]));

  async function run(action, extra = {}, button) {
    $('er-error').textContent = '';
    if (button) button.disabled = true;
    try {
      const { errand } = await api('/api/errands', { action, id: open && open.id, ...extra });
      if (errand) fill(errand); else $('errand').close();
      refresh();
    } catch (err) {
      $('er-error').textContent = err.message;
    } finally {
      if (button) button.disabled = false;
    }
  }

  $('er-draft').onclick = () => {
    const text = $('er-text').value.trim();
    if (text) run('draft', { text }, $('er-draft'));
  };
  $('er-start').onclick = async () => { await run('save', { fields: fields() }); run('start', {}, $('er-start')); };
  $('er-save').onclick = () => run('save', { fields: fields() }, $('er-save'));
  $('er-stop').onclick = () => run('stop', {}, $('er-stop'));
  $('er-resume').onclick = () => run('resume', {}, $('er-resume'));
  $('er-delete').onclick = () => run('delete', {}, $('er-delete'));
  $('er-close').onclick = () => { $('errand').close(); open = null; };

  // Tap the mic to talk, tap again to stop; the words land in the box.
  let stop = null;
  $('er-mic').onclick = async () => {
    if (stop) { stop(); stop = null; $('er-mic').classList.remove('live'); return; }
    $('er-mic').classList.add('live');
    stop = await listen((text) => {
      $('er-mic').classList.remove('live');
      stop = null;
      $('er-text').value = [$('er-text').value.trim(), text].filter(Boolean).join(' ');
    });
  };

  // ── alerts: web push, which iOS allows only from the home-screen app ────
  function alertsButton(vapidKey) {
    const b = $('btn-alerts');
    const can = vapidKey && 'serviceWorker' in navigator && 'PushManager' in window && window.Notification;
    b.hidden = !can || Notification.permission === 'granted';
    b.onclick = async () => {
      try {
        if ((await Notification.requestPermission()) !== 'granted') return;
        const reg = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey });
        await api('/api/push', { subscription: subscription.toJSON() });
        b.hidden = true;
      } catch (err) { $('er-list-error').textContent = `Alerts: ${err.message}`; }
    };
    // Keep the subscription fresh on devices that already said yes.
    if (can && Notification.permission === 'granted' && !synced) {
      synced = true;
      navigator.serviceWorker.register('/sw.js').then(async (reg) => {
        const s = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey });
        await api('/api/push', { subscription: s.toJSON() });
      }).catch(() => {});
    }
  }

  return { refresh };
};
