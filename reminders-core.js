/* reminders-core.js
   محرك التذكيرات المشترك لموقع مواقيت الصلاة.
   أي صفحة بتحمّل الملف ده بتفضل شغّالة التايمر: التوست + تنبيه النظام بيطلعوا
   طول ما فيه تاب واحد من الموقع مفتوح.
   الصفحات اللي فيها <div id="reminders"></div> بتاخد كمان فورم الإضافة وقايمة التذكيرات. */
(function () {
  "use strict";
  if (window.MTQReminders) return;

  var KEY = "mtq.reminders.v1";
  var CLAIM = "mtq.claim.";
  var TAB = "t" + Math.random().toString(36).slice(2, 9);
  var MAX_TOASTS = 3;
  var TOAST_MS = 10 * 60 * 1000;
  var SNOOZE_MS = 10 * 60 * 1000;
  var CLAIM_WAIT = 150;     /* مدة الانتظار قبل تأكيد إن التاب ده هو اللي هيطلّع التنبيه */
  var CLAIM_STALE = 10000;  /* كلام تاب تاني أقدم من كده = مهجور */

  var AR = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  var reminders = [];
  var ui = null;
  var toasts = null;

  function ar(n) { return String(n).replace(/[0-9]/g, function (d) { return AR[+d]; }); }
  function pad(n) { return n < 10 ? "0" + n : String(n); }

  /* ---------- التخزين ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (r) {
        return r && typeof r.id === "string" && typeof r.at === "number" && r.at > 0;
      });
    } catch (e) { return []; }
  }

  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
  }

  function removeOne(id) {
    reminders = load().filter(function (r) { return r.id !== id; });
    save(reminders);
    if (ui) render();
  }

  function readClaim(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var c = JSON.parse(raw);
      if (!c || typeof c.tab !== "string" || typeof c.ts !== "number") return null;
      if (Date.now() - c.ts > CLAIM_STALE) return null;
      return c;
    } catch (e) { return null; }
  }

  function writeClaim(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  function dropClaim(key) {
    try { localStorage.removeItem(key); } catch (e) {}
  }

  function purgeClaims() {
    try {
      var dead = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(CLAIM) !== 0) continue;
        var c = null;
        try { c = JSON.parse(localStorage.getItem(k)); } catch (e) { c = null; }
        if (!c || typeof c.ts !== "number" || Date.now() - c.ts > 3600000) dead.push(k);
      }
      dead.forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
    } catch (e) {}
  }

  /* ---------- تنسيق الوقت ---------- */
  function clockText(ts) {
    var d = new Date(ts), h = d.getHours(), m = d.getMinutes();
    var suffix = h < 12 ? "ص" : "م";
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return ar(h12) + ":" + ar(pad(m)) + " " + suffix;
  }

  function dayText(ts) {
    var d = new Date(ts), now = new Date();
    var a = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var diff = Math.round((a - b) / 86400000);
    if (diff === 0) return "النهاردة";
    if (diff === 1) return "بكرة";
    if (diff === -1) return "امبارح";
    return d.toLocaleDateString("ar-EG", { day: "numeric", month: "long" });
  }

  function countdownText(ms) {
    if (ms <= 0) return "دلوقتي";
    var totalMin = Math.floor(ms / 60000);
    if (totalMin < 1) return "أقل من دقيقة";
    if (totalMin < 60) return "باقي " + ar(totalMin) + " د";
    var hours = Math.floor(totalMin / 60), mins = totalMin % 60;
    if (mins >= 50) { hours += 1; mins = 0; }
    if (hours < 24) {
      var tail = mins ? " و" + ar(mins) + " د" : "";
      if (hours === 1) return "باقي ساعة" + tail;
      if (hours === 2) return "باقي ساعتين" + tail;
      if (hours <= 10) return "باقي " + ar(hours) + " ساعات" + tail;
      return "باقي " + ar(hours) + " ساعة" + tail;
    }
    var days = Math.round(hours / 24);
    if (days <= 1) return "بكرة " + clockText(Date.now() + ms);
    if (days === 2) return "بعد يومين";
    if (days <= 10) return "باقي " + ar(days) + " أيام";
    return "باقي " + ar(days) + " يوم";
  }

  function uid() { return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function initial(name) { var s = String(name || "").trim(); return s ? s.charAt(0) : "؟"; }

  function telHref(phone) {
    var raw = String(phone || "").trim();
    var plus = raw.charAt(0) === "+";
    return "tel:" + (plus ? "+" : "") + raw.replace(/[^\d]/g, "");
  }

  function displayPhone(phone) {
    return String(phone || "").trim().replace(/[0-9]/g, function (d) { return AR[+d]; });
  }

  function notifySupported() { return typeof window.Notification === "function"; }

  /* ---------- الستايل ---------- */
  var CSS = [
    ".mtq{--m-txt:#e9effc;--m-dim:#93a4c4;--m-dim2:#6c7fa3;--m-panel:#0e1828;--m-card:#111c30;",
    "--m-line:#22314d;--m-acc:#3ddba4;--m-soft:rgba(61,219,164,.14);--m-err:#ff8a8a}",
    'html[data-theme="light"] .mtq{--m-txt:#0c1a2f;--m-dim:#5a6f8f;--m-dim2:#7b8ca8;--m-panel:#fff;',
    "--m-card:#fff;--m-line:#d5dfee;--m-acc:#0b8a63;--m-soft:rgba(11,138,99,.12);--m-err:#c0392b}",
    ".mtq *{box-sizing:border-box}",
    ".mtq-in{max-width:520px;margin:22px auto 0;color:var(--m-txt);font-size:15px;line-height:1.6}",
    ".mtq-h{display:flex;align-items:center;justify-content:space-between;margin:0 2px 12px}",
    ".mtq-h h2{font-size:14px;font-weight:800;margin:0;color:var(--m-txt)}",
    ".mtq-card{background:var(--m-panel);border:1px solid var(--m-line);border-radius:18px;padding:2px 16px;margin-bottom:16px}",
    ".mtq-f{padding:13px 0}.mtq-f+.mtq-f{border-top:1px solid var(--m-line)}",
    ".mtq-f label{display:block;font-size:11.5px;color:var(--m-dim);margin-bottom:6px}",
    ".mtq-f input{width:100%;border:0;background:transparent;color:var(--m-txt);font-family:inherit;",
    "font-size:16.5px;font-weight:500;height:26px;padding:0;outline:none}",
    ".mtq-f input::placeholder{color:var(--m-dim2);font-weight:400}",
    ".mtq-f.errline label{color:var(--m-err)}",
    ".mtq-chipslabel{font-size:11.5px;color:var(--m-dim);margin:0 4px 10px}",
    ".mtq-chips{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}",
    ".mtq-chip{height:42px;border-radius:13px;display:flex;align-items:center;justify-content:center;gap:6px;",
    "font-family:inherit;font-size:12.5px;color:var(--m-dim);border:1px solid var(--m-line);",
    "background:transparent;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s}",
    ".mtq-chip.sel{color:var(--m-txt);background:var(--m-soft);border-color:var(--m-acc)}",
    ".mtq-custom{margin-bottom:14px}",
    ".mtq-custom input{width:100%;height:46px;border-radius:13px;padding:0 14px;background:var(--m-card);",
    "border:1px solid var(--m-line);color:var(--m-txt);font-family:inherit;font-size:14.5px;color-scheme:dark;outline:none}",
    ".mtq-err{color:var(--m-err);font-size:12.5px;margin:0 4px 12px}",
    ".mtq-cta{width:100%;height:52px;border:0;border-radius:15px;cursor:pointer;display:flex;align-items:center;",
    "justify-content:center;gap:8px;background:var(--m-acc);color:#04121a;font-family:inherit;font-size:15.5px;",
    "font-weight:700;margin-bottom:22px;transition:filter .15s}",
    ".mtq-cta:hover{filter:brightness(1.08)}.mtq-cta:active{transform:scale(.99)}",
    ".mtq-sect{display:flex;align-items:center;justify-content:space-between;margin:0 2px 10px}",
    ".mtq-sect h3{font-size:13px;font-weight:700;margin:0;color:var(--m-txt)}",
    ".mtq-count{font-size:11px;color:var(--m-dim);background:var(--m-soft);border-radius:7px;padding:1px 8px}",
    ".mtq-rows{display:flex;flex-direction:column;gap:8px}",
    ".mtq-row{background:var(--m-card);border:1px solid var(--m-line);border-radius:15px;padding:11px 12px;",
    "display:grid;grid-template-columns:36px minmax(0,1fr) auto;gap:9px 10px;align-items:center}",
    ".mtq-row.soon{border-color:var(--m-acc)}",
    ".mtq-av{grid-column:1;grid-row:1;width:36px;height:36px;border-radius:11px;display:flex;align-items:center;",
    "justify-content:center;font-size:14px;font-weight:700;color:var(--m-acc);background:var(--m-soft)}",
    ".mtq-meta{grid-column:2;grid-row:1;min-width:0}",
    ".mtq-nm{font-size:13.5px;font-weight:700;color:var(--m-txt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".mtq-foot{grid-column:1 / -1;grid-row:2;display:flex;align-items:center;gap:8px;min-width:0}",
    ".mtq-sub{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--m-dim);text-decoration:none}",
    ".mtq-sub .sep{width:3px;height:3px;border-radius:50%;background:var(--m-dim2);flex:0 0 auto}",
    ".mtq-pill{grid-column:3;grid-row:1;font-size:11px;font-weight:700;padding:4px 9px;border-radius:9px;",
    "white-space:nowrap;color:var(--m-acc);background:var(--m-soft)}",
    ".mtq-pill.mut{color:var(--m-dim);background:transparent;border:1px solid var(--m-line)}",
    ".mtq-cancel{height:30px;padding:0 11px;flex:0 0 auto;border-radius:9px;cursor:pointer;margin-inline-start:auto;",
    "border:1px solid var(--m-line);background:transparent;color:var(--m-dim);font-family:inherit;",
    "font-size:11.5px;font-weight:700}",
    ".mtq-cancel:hover{color:var(--m-err);border-color:var(--m-err)}",
    ".mtq-empty{text-align:center;color:var(--m-dim2);font-size:12.5px;border:1px dashed var(--m-line);",
    "border-radius:15px;padding:22px 16px}",
    ".mtq-note{margin:18px 2px 0;font-size:11.5px;line-height:1.9;color:var(--m-dim2)}",
    ".mtq-note b{color:var(--m-dim);font-weight:700}",
    ".mtq-perm{display:flex;align-items:center;gap:10px;margin:14px 2px 0;font-size:11.5px;color:var(--m-dim2)}",
    ".mtq-perm button{border:1px solid var(--m-acc);background:var(--m-soft);color:var(--m-acc);",
    "font-family:inherit;font-size:11.5px;font-weight:700;border-radius:9px;padding:6px 12px;cursor:pointer;white-space:nowrap}",
    ".mtq-perm button:disabled{opacity:.55;cursor:default}",
    ".mtq-digits{direction:ltr;unicode-bidi:bidi-override;font-variant-numeric:tabular-nums}",
    ".mtq-toasts{position:fixed;left:16px;bottom:16px;z-index:2147483000;display:flex;flex-direction:column-reverse;",
    "gap:10px;width:min(424px,calc(100vw - 32px));padding-bottom:env(safe-area-inset-bottom);pointer-events:none}",
    ".mtq-toast{pointer-events:auto;position:relative;width:100%;padding:16px 18px 15px;border-radius:16px;",
    "background:linear-gradient(180deg,rgba(30,33,42,.96) 0%,rgba(24,27,34,.96) 100%);",
    "border:1px solid rgba(255,255,255,.085);color:#f4f6fa;font-family:inherit;font-size:15px;line-height:1.6;",
    "box-shadow:0 28px 64px rgba(0,0,0,.6),0 2px 10px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.05);",
    "-webkit-backdrop-filter:blur(30px) saturate(160%);backdrop-filter:blur(30px) saturate(160%);",
    "animation:mtqIn .42s cubic-bezier(.16,.9,.3,1) both}",
    ".mtq-toast.out{animation:mtqOut .28s ease-in both}",
    "@keyframes mtqIn{from{opacity:0;transform:translateX(-118%) scale(.97)}to{opacity:1;transform:translateX(0) scale(1)}}",
    "@keyframes mtqOut{from{opacity:1;transform:translateX(0)}to{opacity:0;transform:translateX(-118%)}}",
    ".mtq-thead{display:flex;align-items:center;gap:8px;margin-bottom:10px}",
    ".mtq-icon{width:21px;height:21px;border-radius:6px;flex:0 0 auto;display:flex;align-items:center;",
    "justify-content:center;background:#4f46e5}",
    ".mtq-app{font-size:11.5px;color:#98a0b3;font-weight:500}",
    ".mtq-now{font-size:11px;color:#6c7484;margin-inline-start:auto}",
    ".mtq-x{width:20px;height:20px;flex:0 0 auto;border:0;background:transparent;cursor:pointer;color:#6c7484;",
    "display:flex;align-items:center;justify-content:center;padding:0;border-radius:6px}",
    ".mtq-x:hover{color:#c3c9d6;background:rgba(255,255,255,.06)}",
    ".mtq-title{font-size:15.5px;font-weight:700;color:#f4f6fa;margin-bottom:4px}",
    ".mtq-body{font-size:12.5px;color:#a6adbc;line-height:1.75;margin-bottom:14px;display:flex;",
    "align-items:center;gap:7px;flex-wrap:wrap}",
    ".mtq-body .dot{width:3px;height:3px;border-radius:50%;background:#5b6373;flex:0 0 auto}",
    ".mtq-actions{display:flex;gap:8px}",
    ".mtq-call,.mtq-snooze{height:32px;border-radius:8px;display:flex;align-items:center;gap:6px;",
    "font-family:inherit;font-size:12.5px;cursor:pointer;text-decoration:none}",
    ".mtq-call{padding:0 18px;font-weight:700;color:#fff;border:0;background:#4f46e5}",
    ".mtq-snooze{padding:0 15px;font-weight:500;color:#c3c9d6;background:rgba(255,255,255,.045);",
    "border:1px solid rgba(255,255,255,.1)}",
    "@media (max-width:400px){.mtq-toasts{left:12px;right:12px;bottom:12px;width:auto}}",
    "@media (prefers-reduced-motion:reduce){.mtq-toast{animation:none}.mtq-toast.out{animation:none;opacity:0}}"
  ].join("\n");

  function injectCss() {
    if (document.getElementById("mtqStyles")) return;
    var s = document.createElement("style");
    s.id = "mtqStyles";
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  function toastLayer() {
    if (toasts && toasts.parentNode) return toasts;
    toasts = document.getElementById("mtqToasts");
    if (!toasts) {
      toasts = document.createElement("div");
      toasts.id = "mtqToasts";
      toasts.className = "mtq-toasts mtq";
      toasts.setAttribute("aria-live", "polite");
      (document.body || document.documentElement).appendChild(toasts);
    }
    return toasts;
  }

  /* ---------- واجهة الإضافة والإلغاء ---------- */
  var MARKUP = [
    '<div class="mtq-in">',
    '<div class="mtq-h"><h2>تذكير عميل</h2><span class="mtq-count mtq-digits" id="mtqCount">٠</span></div>',
    '<form class="mtq-card" id="mtqForm" novalidate autocomplete="off">',
    '<div class="mtq-f" id="mtqFName"><label for="mtqName">اسم العميل</label>',
    '<input id="mtqName" type="text" placeholder="مثال: أحمد سيد" autocomplete="off"></div>',
    '<div class="mtq-f" id="mtqFPhone"><label for="mtqPhone">رقم الموبايل</label>',
    '<input id="mtqPhone" class="mtq-digits" type="tel" inputmode="tel" placeholder="010 2345 6789" autocomplete="off"></div>',
    '</form>',
    '<div class="mtq-chipslabel">التذكير بعد</div>',
    '<div class="mtq-chips" id="mtqChips" role="group" aria-label="مدة التذكير">',
    '<button type="button" class="mtq-chip sel" data-delay="30">بعد ٣٠ دقيقة</button>',
    '<button type="button" class="mtq-chip" data-delay="60">بعد ساعة</button>',
    '<button type="button" class="mtq-chip" data-delay="tomorrow">بكرة الصبح</button>',
    '<button type="button" class="mtq-chip" data-delay="custom">وقت مخصص</button>',
    '</div>',
    '<div class="mtq-custom" id="mtqCustom" hidden>',
    '<input type="datetime-local" id="mtqAt" aria-label="وقت التذكير"></div>',
    '<p class="mtq-err" id="mtqErr" hidden></p>',
    '<button type="button" class="mtq-cta" id="mtqAdd">أضف التذكير</button>',
    '<div class="mtq-sect"><h3>التذكيرات القادمة</h3></div>',
    '<div class="mtq-rows" id="mtqRows"></div>',
    '<div class="mtq-empty" id="mtqEmpty">مفيش تذكيرات لسه. ضيف أول عميل من فوق.</div>',
    '<div class="mtq-perm" id="mtqPerm" hidden><button type="button" id="mtqPermBtn">فعّل تنبيهات النظام</button>',
    '<span id="mtqPermTxt">علشان يوصلك تنبيه برضه لو التاب في الخلفية.</span></div>',
    '<p class="mtq-note"><b>مهم:</b> التذكيرات بتشتغل طول ما أي صفحة من الموقع مفتوحة في تاب. ',
    'لو قفلت كل التابات، مفيش تنبيه هيجيلك.</p>',
    '</div>'
  ].join("");

  var delay = "30";

  function defaultCustomValue() {
    var d = new Date(Date.now() + 60 * 60000);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function targetTime() {
    var now = Date.now();
    if (delay === "30") return now + 30 * 60000;
    if (delay === "60") return now + 60 * 60000;
    if (delay === "tomorrow") {
      var t = new Date();
      t.setDate(t.getDate() + 1);
      t.setHours(9, 0, 0, 0);
      return t.getTime();
    }
    if (delay === "custom") {
      var v = ui.at.value;
      if (!v) return null;
      var ts = new Date(v).getTime();
      return isNaN(ts) ? null : ts;
    }
    return now + 30 * 60000;
  }

  function hideErr() {
    ui.err.hidden = true;
    ui.fName.classList.remove("errline");
    ui.fPhone.classList.remove("errline");
  }

  function showErr(msg) {
    ui.err.textContent = msg;
    ui.err.hidden = false;
  }

  function mount() {
    var root = document.getElementById("reminders");
    if (!root || root.getAttribute("data-mtq") === "on") return ui;
    root.setAttribute("data-mtq", "on");
    root.className = (root.className ? root.className + " " : "") + "mtq";
    root.innerHTML = MARKUP;

    ui = {
      root: root,
      form: document.getElementById("mtqForm"),
      name: document.getElementById("mtqName"),
      phone: document.getElementById("mtqPhone"),
      fName: document.getElementById("mtqFName"),
      fPhone: document.getElementById("mtqFPhone"),
      chips: document.getElementById("mtqChips"),
      custom: document.getElementById("mtqCustom"),
      at: document.getElementById("mtqAt"),
      err: document.getElementById("mtqErr"),
      add: document.getElementById("mtqAdd"),
      rows: document.getElementById("mtqRows"),
      empty: document.getElementById("mtqEmpty"),
      count: document.getElementById("mtqCount"),
      perm: document.getElementById("mtqPerm"),
      permBtn: document.getElementById("mtqPermBtn"),
      permTxt: document.getElementById("mtqPermTxt")
    };

    ui.at.min = defaultCustomValue();
    ui.at.value = defaultCustomValue();

    ui.form.addEventListener("submit", function (ev) { ev.preventDefault(); });

    ui.chips.addEventListener("click", function (ev) {
      var chip = ev.target.closest ? ev.target.closest(".mtq-chip") : null;
      if (!chip) return;
      delay = chip.getAttribute("data-delay");
      Array.prototype.forEach.call(ui.chips.querySelectorAll(".mtq-chip"), function (c) {
        c.classList.toggle("sel", c === chip);
      });
      var custom = delay === "custom";
      ui.custom.hidden = !custom;
      if (custom) {
        if (!ui.at.value) ui.at.value = defaultCustomValue();
        ui.at.focus();
        if (ui.at.showPicker) { try { ui.at.showPicker(); } catch (e) {} }
      }
      hideErr();
    });

    ui.add.addEventListener("click", function () {
      var name = ui.name.value.trim();
      var phone = ui.phone.value.trim();
      hideErr();
      if (!name) {
        ui.fName.classList.add("errline");
        showErr("اكتب اسم العميل.");
        ui.name.focus();
        return;
      }
      if (!phone || phone.replace(/[^\d]/g, "").length < 6) {
        ui.fPhone.classList.add("errline");
        showErr("اكتب رقم موبايل صحيح.");
        ui.phone.focus();
        return;
      }
      var at = targetTime();
      if (!at) { showErr("اختار وقت التذكير."); return; }
      if (at <= Date.now()) { showErr("الوقت ده عدّى. اختار وقت جاي."); return; }

      reminders = load();
      reminders.push({ id: uid(), name: name, phone: phone, at: at, createdAt: Date.now() });
      save(reminders);
      render();
      ui.name.value = "";
      ui.phone.value = "";
      ui.name.focus();
      askPermission();
    });

    ui.permBtn.addEventListener("click", function () {
      if (!notifySupported() || Notification.permission === "denied") { syncPerm(); return; }
      try {
        var p = Notification.requestPermission();
        if (p && typeof p.then === "function") { p.then(syncPerm); } else { setTimeout(syncPerm, 300); }
      } catch (e) {}
    });

    syncPerm();
    return ui;
  }

  function render() {
    if (!ui) return;
    reminders = reminders.slice().sort(function (a, b) { return a.at - b.at; });
    ui.rows.innerHTML = "";
    reminders.forEach(function (r) {
      var row = document.createElement("div");
      row.className = "mtq-row";
      row.setAttribute("data-id", r.id);

      var av = document.createElement("div");
      av.className = "mtq-av";
      av.textContent = initial(r.name);

      var meta = document.createElement("div");
      meta.className = "mtq-meta";
      var nm = document.createElement("div");
      nm.className = "mtq-nm";
      nm.textContent = r.name;
      nm.title = r.name;
      meta.appendChild(nm);

      var pill = document.createElement("span");
      pill.className = "mtq-pill";
      pill.setAttribute("data-pill", r.id);
      pill.textContent = countdownText(r.at - Date.now());

      var foot = document.createElement("div");
      foot.className = "mtq-foot";

      var sub = document.createElement("a");
      sub.className = "mtq-sub";
      sub.href = telHref(r.phone);
      sub.setAttribute("aria-label", "اتصل بـ " + r.name);
      var num = document.createElement("span");
      num.className = "mtq-digits";
      num.textContent = displayPhone(r.phone);
      var sep = document.createElement("span");
      sep.className = "sep";
      var due = document.createElement("span");
      due.textContent = dayText(r.at) + " " + clockText(r.at);
      sub.appendChild(num);
      sub.appendChild(sep);
      sub.appendChild(due);

      var cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "mtq-cancel";
      cancel.textContent = "إلغاء";
      cancel.setAttribute("aria-label", "إلغاء تذكير " + r.name);
      cancel.addEventListener("click", function () { removeOne(r.id); });

      foot.appendChild(sub);
      foot.appendChild(cancel);

      row.appendChild(av);
      row.appendChild(meta);
      row.appendChild(pill);
      row.appendChild(foot);
      ui.rows.appendChild(row);
    });
    ui.count.textContent = ar(reminders.length);
    ui.empty.hidden = reminders.length > 0;
    tickPills();
  }

  function tickPills() {
    if (!ui) return;
    Array.prototype.forEach.call(ui.rows.querySelectorAll("[data-pill]"), function (pill) {
      var id = pill.getAttribute("data-pill"), r = null;
      for (var i = 0; i < reminders.length; i++) {
        if (reminders[i].id === id) { r = reminders[i]; break; }
      }
      if (!r) return;
      var left = r.at - Date.now();
      pill.textContent = countdownText(left);
      var soon = left <= 5 * 60000;
      pill.classList.toggle("mut", !soon);
      var row = pill.parentNode;
      if (row) row.classList.toggle("soon", soon);
    });
  }

  function syncPerm() {
    if (!ui) return;
    if (!notifySupported()) { ui.perm.hidden = true; return; }
    if (Notification.permission === "granted") { ui.perm.hidden = true; return; }
    ui.perm.hidden = false;
    if (Notification.permission === "denied") {
      ui.permBtn.disabled = true;
      ui.permBtn.textContent = "التنبيهات مقفولة";
      ui.permTxt.textContent = "المتصفح رافض تنبيهات النظام. فعّلها من إعدادات الموقع في المتصفح.";
    } else {
      ui.permBtn.disabled = false;
      ui.permBtn.textContent = "فعّل تنبيهات النظام";
      ui.permTxt.textContent = "علشان يوصلك تنبيه برضه لو التاب في الخلفية.";
    }
  }

  function askPermission() {
    if (!notifySupported()) return;
    if (Notification.permission === "default") {
      try {
        var p = Notification.requestPermission();
        if (p && typeof p.then === "function") { p.then(syncPerm); } else { syncPerm(); }
      } catch (e) {}
    } else { syncPerm(); }
  }

  /* ---------- المحرك ---------- */
  var busy = false;

  function claimAndFire(r, deferred) {
    var key = CLAIM + r.id;
    var other = readClaim(key);
    if (other && other.tab !== TAB) return;   /* تاب تاني بيطلّع التنبيه ده */
    /* تاب في الخلفية يستنى شوية، عشان التاب اللي قدام المستخدم ياخد التنبيه */
    if (!deferred && document.hidden) {
      setTimeout(function () { claimAndFire(r, true); }, 1500);
      return;
    }
    writeClaim(key, { tab: TAB, ts: Date.now() });
    setTimeout(function () {
      var now = readClaim(key);
      if (!now || now.tab !== TAB) return;    /* خسرنا التذكير لتاب تاني */
      var list = load();
      var still = null;
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === r.id) { still = list[i]; break; }
      }
      dropClaim(key);
      if (!still) return;                     /* اتنفّذ خلاص في تاب تاني */
      removeOne(r.id);
      fire(still);
    }, CLAIM_WAIT);
  }

  function tick() {
    if (busy) return;
    busy = true;
    try {
      var now = Date.now();
      var due = reminders.filter(function (r) { return r.at <= now; });
      if (due.length) {
        due.forEach(claimAndFire);
      }
      tickPills();
    } finally {
      busy = false;
    }
  }

  function fire(r) {
    showToast(r);
    systemNotify(r);
  }

  function systemNotify(r) {
    if (!notifySupported() || Notification.permission !== "granted") return;
    try {
      var n = new Notification("كلم العميل — " + r.name, {
        body: displayPhone(r.phone),
        tag: "mtq-reminder-" + r.id,
        silent: true,
        requireInteraction: true,
        dir: "rtl",
        lang: "ar",
        icon: "data:image/svg+xml," + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="24" fill="#4f46e5"/>' +
          '<path d="M48 20a16 16 0 0 0-16 16v12l-5 9h42l-5-9V36a16 16 0 0 0-16-16z" fill="#fff"/></svg>'
        )
      });
      n.onclick = function () { try { window.focus(); } catch (e) {} n.close(); };
      setTimeout(function () { try { n.close(); } catch (e) {} }, 30 * 60000);
    } catch (e) {}
  }

  function showToast(r) {
    var box = toastLayer();
    while (box.children.length >= MAX_TOASTS) box.removeChild(box.firstChild);

    var toast = document.createElement("div");
    toast.className = "mtq-toast";
    toast.setAttribute("role", "alert");

    var head = document.createElement("div");
    head.className = "mtq-thead";
    head.innerHTML =
      '<div class="mtq-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" ' +
      'stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 ' +
      '2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 ' +
      '2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg></div>' +
      '<span class="mtq-app">تذكير عميل</span><span class="mtq-now">الآن</span>';

    var close = document.createElement("button");
    close.type = "button";
    close.className = "mtq-x";
    close.setAttribute("aria-label", "اقفل التنبيه");
    close.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    close.addEventListener("click", function () { dismiss(toast); });
    head.appendChild(close);

    var title = document.createElement("div");
    title.className = "mtq-title";
    title.textContent = "كلم العميل";

    var body = document.createElement("div");
    body.className = "mtq-body";
    var nameSpan = document.createElement("span");
    nameSpan.textContent = r.name;
    var dot = document.createElement("span");
    dot.className = "dot";
    var numSpan = document.createElement("span");
    numSpan.className = "mtq-digits";
    numSpan.textContent = displayPhone(r.phone);
    body.appendChild(nameSpan);
    body.appendChild(dot);
    body.appendChild(numSpan);

    var actions = document.createElement("div");
    actions.className = "mtq-actions";

    var call = document.createElement("a");
    call.className = "mtq-call";
    call.href = telHref(r.phone);
    call.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" ' +
      'stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 ' +
      '4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 ' +
      '2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg><span>اتصل</span>';
    call.addEventListener("click", function () { dismiss(toast); });

    var snooze = document.createElement("button");
    snooze.type = "button";
    snooze.className = "mtq-snooze";
    snooze.textContent = "بعد ١٠ دقايق";
    snooze.addEventListener("click", function () {
      var list = load();
      list.push({ id: uid(), name: r.name, phone: r.phone, at: Date.now() + SNOOZE_MS, createdAt: Date.now() });
      save(list);
      reminders = list;
      render();
      dismiss(toast);
    });

    actions.appendChild(call);
    actions.appendChild(snooze);

    toast.appendChild(head);
    toast.appendChild(title);
    toast.appendChild(body);
    toast.appendChild(actions);
    box.appendChild(toast);
    toast._timer = setTimeout(function () { dismiss(toast); }, TOAST_MS);
  }

  function dismiss(toast) {
    if (!toast || toast._gone) return;
    toast._gone = true;
    if (toast._timer) clearTimeout(toast._timer);
    toast.classList.add("out");
    setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 300);
  }

  /* ---------- الإقلاع ---------- */
  function sync() {
    reminders = load();
    if (ui) render();
  }

  function boot() {
    injectCss();
    toastLayer();
    mount();
    reminders = load();
    purgeClaims();
    render();
    tick();
    setInterval(tick, 1000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) tick(); });
    window.addEventListener("focus", tick);
    window.addEventListener("storage", function (ev) {
      if (!ev.key || ev.key === KEY) sync();
    });
    window.addEventListener("pageshow", sync);
  }

  window.MTQReminders = {
    KEY: KEY,
    list: function () { return load(); },
    add: function (name, phone, at) {
      var list = load();
      list.push({ id: uid(), name: name, phone: phone, at: at, createdAt: Date.now() });
      save(list);
      reminders = list;
      render();
    },
    refresh: sync,
    tick: tick
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
