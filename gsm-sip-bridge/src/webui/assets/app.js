// Management web UI (specs/122-management-webui). No framework, no build
// step. Every node is built with createElement/textContent: SMS bodies and
// caller IDs are attacker-controlled, so no HTML string ever reaches the DOM.
(function () {
  "use strict";

  var app = document.getElementById("app");

  // Theme: an explicit ?theme=dark|light from the embedding LuCI page wins;
  // otherwise a remembered choice, otherwise the system colour scheme.
  var THEME_KEY = "gsm-sip-bridge-theme";
  function initTheme() {
    var choice = null;
    try {
      var query = window.location.search.match(/[?&]theme=(dark|light)(?:&|$)/);
      if (query) {
        choice = query[1];
        window.localStorage.setItem(THEME_KEY, choice);
      } else {
        var stored = window.localStorage.getItem(THEME_KEY);
        if (stored === "dark" || stored === "light") choice = stored;
      }
    } catch (e) { /* storage or URL parsing may be blocked */ }
    if (choice) document.documentElement.setAttribute("data-theme", choice);
  }
  function toggleTheme() {
    var root = document.documentElement;
    var current = root.getAttribute("data-theme");
    if (!current) {
      current = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    var next = current === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try { window.localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
  }
  function themeToggle() {
    return el("button", {
      class: "btn link theme-toggle", type: "button", text: "Theme",
      title: "Switch light / dark appearance", "aria-label": "Switch light / dark appearance",
      onclick: toggleTheme
    });
  }
  initTheme();
  if (window.self !== window.top) document.documentElement.classList.add("embed");

  // ---------------------------------------------------------------- DOM --

  // el("div", {class: "x", onclick: fn, title: "t"}, child, "text", [more]...)
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === null || value === undefined || value === false) return;
        if (key.slice(0, 2) === "on" && typeof value === "function") {
          node.addEventListener(key.slice(2), value);
        } else if (key === "class") {
          node.className = value;
        } else if (key === "text") {
          node.textContent = value;
        } else {
          node.setAttribute(key, value === true ? "" : value);
        }
      });
    }
    for (var i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }

  function append(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) {
      child.forEach(function (c) { append(node, c); });
    } else if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  }

  // ---------------------------------------------------------------- API --

  function ApiError(status, body) {
    this.status = status;
    this.body = body;
  }

  function api(path) {
    return fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (response) {
        if (response.status === 401) {
          window.location.assign("/login");
          throw new ApiError(401, null);
        }
        return response.json().catch(function () { return null; }).then(function (body) {
          if (!response.ok) throw new ApiError(response.status, body);
          return body;
        });
      });
  }

  function query(params) {
    var parts = [];
    Object.keys(params).forEach(function (key) {
      var v = params[key];
      if (v !== "" && v !== null && v !== undefined) {
        parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(v));
      }
    });
    return parts.length ? "?" + parts.join("&") : "";
  }

  // ------------------------------------------------------------ formats --

  function pad(n) { return n < 10 ? "0" + n : String(n); }

  function fmtTime(iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  function fmtUnix(sec) {
    return sec ? fmtTime(new Date(sec * 1000).toISOString()) : "—";
  }

  function fmtDuration(total) {
    if (total === null || total === undefined || isNaN(total)) return "—";
    total = Math.max(0, Math.round(total));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    if (h > 0) return h + "h " + m + "m";
    if (m > 0) return m + "m " + s + "s";
    return s + "s";
  }

  function fmtNum(v, digits, unit) {
    if (v === null || v === undefined) return "—";
    return Number(v).toFixed(digits) + (unit || "");
  }

  function maskNumber(n) {
    if (!n) return "—";
    return n.length <= 4 ? n : "•••• " + n.slice(-4);
  }

  // -------------------------------------------------------------- pages --

  // A page is {title, mount(container) -> {refresh()}}. `refresh` is called
  // every 5s while the tab is visible.
  var pages = {};
  var current = null;
  var mainEl = null;
  var navEl = null;

  var NAV = [
    ["overview", "Overview"],
    ["calls", "Calls"],
    ["sms", "SMS"],
    ["events", "Events"],
    ["config", "Config"]
  ];

  function smsRouteTab() {
    var raw = (window.location.hash || "#/overview").replace(/^#\//, "").split("?")[0];
    if (raw === "sms-inbox" || raw === "sms/received") return "received";
    if (raw === "sms-outbox" || raw === "sms/sent") return "sent";
    return "all";
  }

  function route() {
    var name = (window.location.hash || "#/overview").replace(/^#\//, "").split("?")[0];
    if (name === "sms" || name === "sms/all" || name === "sms/received" || name === "sms/sent" ||
        name === "sms-inbox" || name === "sms-outbox") return "sms";
    return pages[name] ? name : "overview";
  }

  function show() {
    var name = route();
    Array.prototype.forEach.call(navEl.children, function (a) {
      if (a.getAttribute("data-page") === name) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    if (current && current.destroy) current.destroy();
    clear(mainEl);
    current = pages[name].mount(mainEl);
    if (current && current.refresh) current.refresh();
  }

  function tick() {
    if (document.visibilityState === "visible" && current && current.refresh) current.refresh();
  }

  function errorBanner(container, err) {
    clear(container);
    var text = "Could not load this page.";
    if (err && err.status === 503) text = "The message store is unavailable right now.";
    else if (err && err.status) text = "The server answered " + err.status + ".";
    container.appendChild(el("div", { class: "banner bad", text: text }));
  }

  function renderApp() {
    clear(app);
    navEl = el("nav", { class: "nav" });
    NAV.forEach(function (entry) {
      navEl.appendChild(el("a", { href: "#/" + entry[0], "data-page": entry[0], text: entry[1] }));
    });
    mainEl = el("main");
    app.appendChild(
      el("div", { class: "shell" },
        el("header", { class: "topbar" },
          el("span", { class: "brand" },
            el("span", { class: "brand-mark" },
              el("img", { class: "brand-logo", src: "/favicon.svg", alt: "", width: 24, height: 24 })),
            el("span", { class: "brand-text" },
              el("span", { class: "brand-name", text: "Bridge" }),
              el("span", { class: "brand-sub", text: "Calls & SMS" }))),
          navEl,
          themeToggle(),
          el("button", { class: "btn link logout", type: "button", text: "Log out", onclick: logout })),
        mainEl));
    window.addEventListener("hashchange", show);
    document.addEventListener("visibilitychange", tick);
    window.setInterval(tick, 5000);
    show();
  }

  function logout() {
    fetch("/api/logout", { method: "POST", credentials: "same-origin" }).then(function () {
      window.location.assign("/login");
    });
  }

  // -------------------------------------------------------------- login --

  function renderLogin() {
    var error = el("p", { class: "form-error", role: "alert" });
    var input = el("input", { type: "password", name: "password", autocomplete: "current-password", required: true, autofocus: true });
    var button = el("button", { class: "btn primary", type: "submit", text: "Sign in" });
    var form = el("form", { class: "login" },
      el("div", { class: "login-head" },
        el("span", { class: "login-mark" },
          el("img", { class: "login-logo", src: "/favicon.svg", alt: "", width: 30, height: 30 })),
        el("div", null,
          el("h1", { text: "Bridge" }),
          el("p", { class: "login-sub", text: "Calls & SMS" }))),
      el("label", { class: "field" },
        el("span", { class: "field-label", text: "Password" }),
        input),
      error,
      button);

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      error.textContent = "";
      button.disabled = true;
      fetch("/api/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: input.value })
      }).then(function (response) {
        if (response.status === 204) {
          window.location.assign("/");
          return null;
        }
        return response.json().catch(function () { return {}; }).then(function (body) {
          if (response.status === 429) {
            var wait = body && body.retry_after_seconds;
            var minutes = wait ? Math.ceil(wait / 60) : null;
            error.textContent = "Too many attempts. Try again" +
              (minutes ? " in about " + minutes + " minute" + (minutes === 1 ? "" : "s") : " later") + ".";
          } else if (response.status === 401) {
            error.textContent = "That password is not right.";
          } else {
            error.textContent = "Sign-in failed (" + response.status + ").";
          }
          button.disabled = false;
          return null;
        });
      }).catch(function () {
        error.textContent = "Could not reach the server.";
        button.disabled = false;
      });
    });

    clear(app).appendChild(form);
  }

  // ----------------------------------------------------------- pages go --
  // PAGES-BEGIN

  // ----------------------------------------------------------- overview --

  var REASONS = {
    stale: "Not reporting",
    unregistered: "Not registered",
    tunnel_down: "Tunnel down",
    child_sa_down: "IPsec SA down",
    pdn_down: "LTE data bearer down",
    gm_down: "Gm connection down",
    uplink_held: "Uplink outage",
    flapping: "Tunnel flapping",
    initializing: "Starting up",
    recovering: "Recovering",
    given_up: "Gave up"
  };

  var TRANSPORT = { cs: "GSM", vowifi: "VoWiFi", volte: "VoLTE" };

  function healthBadge(line) {
    var cls = { ok: "ok", degraded: "warn", down: "bad", stale: "stale" }[line.health] || "stale";
    var label = { ok: "Healthy", degraded: "Degraded", down: "Down", stale: "Stale" }[line.health] || line.health;
    return el("span", { class: "badge " + cls, text: label });
  }

  function chip(label, up) {
    if (up === null || up === undefined) return null;
    return el("span", { class: "chip " + (up ? "ok" : "bad"), text: label + (up ? " up" : " down") });
  }

  function signalBars(rssi) {
    var on = 0;
    if (rssi !== null && rssi !== undefined) {
      on = rssi >= -70 ? 4 : rssi >= -85 ? 3 : rssi >= -100 ? 2 : rssi >= -109 ? 1 : 0;
    }
    var cls = "bars" + (on <= 1 ? " poor" : on === 2 ? " weak" : "");
    var bars = el("span", { class: cls, "aria-hidden": "true" });
    for (var i = 1; i <= 4; i++) bars.appendChild(el("i", { class: i <= on ? "on" : "" }));
    return bars;
  }

  var SIGNAL_NOTES = {
    not_available_pcsc: "not available (card reader)",
    not_polled_yet: "not read yet",
    polling_disabled: "polling is off"
  };

  function signalRow(line) {
    var sig = line.signal;
    if (!sig || sig.rssi_dbm === null || sig.rssi_dbm === undefined) {
      var note = SIGNAL_NOTES[line.signal_note] || (sig ? "no reading" : "not read yet");
      return el("div", { class: "row" }, el("span", { class: "k", text: "Signal" }), el("span", { class: "muted", text: note }));
    }
    var lte = [];
    if (sig.rsrp_dbm !== null && sig.rsrp_dbm !== undefined) lte.push("RSRP " + sig.rsrp_dbm);
    if (sig.rsrq_db !== null && sig.rsrq_db !== undefined) lte.push("RSRQ " + sig.rsrq_db);
    if (sig.sinr_db !== null && sig.sinr_db !== undefined) lte.push("SINR " + sig.sinr_db);
    var main = el("span", null, signalBars(sig.rssi_dbm), sig.rssi_dbm + " dBm", sig.rat ? " · " + sig.rat : "");
    var rows = [el("div", { class: "row" }, el("span", { class: "k", text: "Signal" }), main)];
    if (lte.length) {
      var tail = line.transport === "vowifi" ? " · doesn't affect calls" : "";
      rows.push(el("div", { class: "row small " + (line.transport === "vowifi" ? "dim" : "") },
        el("span", { class: "k", text: "LTE quality" }),
        el("span", { text: lte.join(" · ") + tail })));
    }
    return rows;
  }

  function countdown(iso) {
    if (!iso) return "—";
    var left = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
    if (isNaN(left)) return "—";
    return left >= 0 ? "in " + fmtDuration(left) : "lapsed " + fmtDuration(-left) + " ago";
  }

  function sinceText(iso) {
    if (!iso) return "—";
    var ago = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    return isNaN(ago) ? "—" : fmtDuration(ago) + " ago";
  }

  // ------------------------------------------------------- send SMS --

  // Client-side estimate only, for the counter under the box: the agent
  // makes the real split (ims::sms_submit) and its answer says how many parts
  // it sent. Same rules: GSM 7-bit when every character has a GSM7 form
  // (extension characters take two septets), UCS-2 otherwise. And the same
  // split: each part is filled with whole characters, because an extension
  // character or a surrogate pair (an emoji) is never divided between two
  // parts, so a part can hold less than 153 septets or 67 units. Dividing the
  // total instead showed 153 `^` (306 septets) as 2 SMS where 3 are sent.
  var GSM7_BASIC = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
  var GSM7_EXTENSION = "^{}\\[~]|€";

  // Each character's width in GSM7 septets, or null when one has no GSM7 form.
  function gsm7Widths(text) {
    var widths = [];
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (GSM7_BASIC.indexOf(c) >= 0) {
        widths.push(1);
      } else if (GSM7_EXTENSION.indexOf(c) >= 0) {
        widths.push(2);
      } else {
        return null;
      }
    }
    return widths;
  }

  // Each character's width in UTF-16 code units, as UCS-2 sends them: two for
  // a surrogate pair.
  function ucs2Widths(text) {
    var widths = [];
    for (var i = 0; i < text.length; i++) {
      var high = text.charCodeAt(i);
      var low = text.charCodeAt(i + 1);
      if (high >= 0xD800 && high <= 0xDBFF && low >= 0xDC00 && low <= 0xDFFF) {
        widths.push(2);
        i++;
      } else {
        widths.push(1);
      }
    }
    return widths;
  }

  // The parts `widths` fill, `single` fitting one SMS and `concat` in each
  // part of a longer one, never splitting a character (sms_submit's
  // gsm7_chunks and ucs2_chunks).
  function smsSplit(widths, single, concat) {
    var size = 0;
    for (var i = 0; i < widths.length; i++) size += widths[i];
    var limit = size <= single ? single : concat;
    var parts = 1;
    var used = 0;
    for (var j = 0; j < widths.length; j++) {
      if (used + widths[j] > limit) {
        parts += 1;
        used = 0;
      }
      used += widths[j];
    }
    return { size: size, parts: parts };
  }

  function smsEstimate(text) {
    var widths = gsm7Widths(text);
    if (widths) {
      var gsm7 = smsSplit(widths, 160, 153);
      return { coding: "GSM 7-bit", size: gsm7.size, parts: gsm7.parts };
    }
    var ucs2 = smsSplit(ucs2Widths(text), 70, 67);
    return { coding: "UCS-2", size: ucs2.size, parts: ucs2.parts };
  }

  function postJson(path, body) {
    return fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body)
    }).then(function (response) {
      if (response.status === 401) {
        window.location.assign("/login");
        throw new ApiError(401, null);
      }
      return response.json().catch(function () { return null; }).then(function (data) {
        return { status: response.status, body: data };
      });
    });
  }

  // One form per line, kept in memory so a half-typed message and the last
  // result survive tab/page reloads. `bare` drops the inner heading and
  // card chrome when the form sits inside the SMS page's Send SMS section.
  function smsForm(line, forms, bare) {
    if (forms[line.id]) return forms[line.id];
    var to = el("input", { type: "tel", name: "to", placeholder: "Number, e.g. +919000000000",
      autocomplete: "off", required: true, "aria-label": "Recipient number" });
    var text = el("textarea", { name: "text", rows: "2", placeholder: "Message", required: true,
      "aria-label": "Message text" });
    var counter = el("span", { class: "muted small" });
    var button = el("button", { class: "btn primary small", type: "submit", text: "Send SMS" });
    var status = el("p", { class: "form-status small", role: "status" });

    function updateCounter() {
      if (!text.value) {
        counter.textContent = "";
        return;
      }
      var e = smsEstimate(text.value);
      counter.textContent = e.size + (e.coding === "UCS-2" ? " chars" : " septets") + " · " + e.coding +
        " · " + e.parts + " SMS";
    }
    text.addEventListener("input", updateCounter);

    var form = el("form", { class: "send-sms" + (bare ? " bare" : "") },
      bare ? null : el("div", { class: "k small", text: "Send SMS" }),
      to, text,
      el("div", { class: "send-row" }, counter, button),
      status);

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!to.value.trim() || !text.value) return;
      button.disabled = true;
      status.className = "form-status small";
      status.textContent = "Sending…";
      postJson("/api/lines/" + encodeURIComponent(line.id) + "/sms", { to: to.value.trim(), text: text.value })
        .then(function (r) {
          if (r.status === 202) {
            var parts = r.body && r.body.parts;
            status.className = "form-status small ok";
            status.textContent = "Queued as #" + (r.body && r.body.id) + ", " + parts + " SMS" +
              (parts === 1 ? "" : " parts") +
              ". The line keeps resending until the network confirms every part; the Sent tab shows how it ends.";
            text.value = "";
            updateCounter();
          } else {
            status.className = "form-status small bad";
            status.textContent = (r.body && r.body.detail) || ("Not sent (" + r.status + ").");
          }
        })
        .catch(function (err) {
          if (err instanceof ApiError) return;
          status.className = "form-status small bad";
          status.textContent = "Could not reach the server.";
        })
        .then(function () { button.disabled = false; });
    });

    forms[line.id] = form;
    return form;
  }

  function lineCard(line, revealed, rerender) {
    var number = line.msisdn;
    var shown = revealed[line.id] ? number : maskNumber(number);
    var numberEl = el("span", null, shown || "—");
    if (number) {
      numberEl.appendChild(el("button", {
        class: "btn link small", type: "button",
        text: revealed[line.id] ? "hide" : "show",
        onclick: function () { revealed[line.id] = !revealed[line.id]; rerender(); }
      }));
    }

    var chips = el("div", { class: "chips" },
      line.transport === "vowifi" ? [chip("Tunnel", line.tunnel_up), chip("IPsec", line.child_sa_up), chip("Gm", line.gm_connection_up),
        line.uplink ? el("span", { class: "chip " + (line.uplink === "up" ? "ok" : "warn"), text: "Uplink " + line.uplink.replace("_", " ") }) : null] : null,
      line.transport === "volte" ? [chip("LTE data", line.pdn_up), chip("Gm", line.gm_connection_up)] : null,
      line.network ? el("span", { class: "chip", text: line.network }) : null);

    var sub = [TRANSPORT[line.transport] || line.transport];
    if (line.carrier) sub.push(line.carrier);

    var body = [
      el("div", { class: "card-head" },
        el("div", null,
          el("div", { class: "card-title", text: line.id }),
          el("div", { class: "card-sub", text: sub.join(" · ") })),
        healthBadge(line))
    ];

    if (line.stale) {
      body.push(el("div", { class: "banner", text: "No report for " + fmtDuration(line.last_report_age_seconds) + ". The values below may be out of date." }));
    } else if (line.health_reasons && line.health_reasons.length) {
      body.push(el("div", { class: "banner" + (line.health === "down" ? " bad" : ""), text:
        line.health_reasons.map(function (r) { return REASONS[r] || r; }).join(" · ") }));
    }

    body.push(el("div", { class: "row" }, el("span", { class: "k", text: "Number" }), numberEl));
    if (line.did) {
      // The line's DID: the number the PBX sees on its calls, and the caller
      // ID that sends a PBX's dial-out through this line. Shown in full: it is
      // a routing label for the PBX, not the line's phone number.
      body.push(el("div", { class: "row", title: "Inbound calls reach the PBX on this DID; a dial-out with it as caller ID uses this line" },
        el("span", { class: "k", text: "DID" }),
        el("span", { text: line.did })));
    }
    body.push(
      el("div", { class: "row" }, el("span", { class: "k", text: "Registration" }),
        el("span", null, line.registration_state || "unknown")));
    if (line.expires_at) {
      body.push(el("div", { class: "row" }, el("span", { class: "k", text: "Renews" }),
        el("span", { "data-countdown": line.expires_at, text: countdown(line.expires_at) })));
    }
    if (line.registered_at) {
      body.push(el("div", { class: "row" }, el("span", { class: "k", text: "Registered" }), el("span", { text: sinceText(line.registered_at) })));
    }
    if (chips.childNodes.length) body.push(chips);
    body.push(signalRow(line));
    body.push(el("div", { class: "row" }, el("span", { class: "k", text: "Calls now" }),
      el("span", { text: String(line.active_call_count || 0) })));
    if (line.last_report_age_seconds !== null && line.last_report_age_seconds !== undefined) {
      body.push(el("div", { class: "row small muted" }, el("span", { class: "k", text: "Last report" }),
        el("span", { text: fmtDuration(line.last_report_age_seconds) + " ago" })));
    }
    return el("article", { class: "panel card health-" + line.health }, body);
  }

  function statBlock(label, value) {
    return el("div", { class: "stat" }, el("div", { class: "k", text: label }), el("div", { class: "v" }, value));
  }

  pages.overview = {
    mount: function (container) {
      var header = el("div", { class: "stats" });
      var alerts = el("div");
      var cards = el("div", { class: "cards" });
      var revealed = {};
      var last = null;

      container.appendChild(el("h1", { text: "Lines" }));
      container.appendChild(header);
      container.appendChild(alerts);
      container.appendChild(cards);

      function draw(data) {
        var b = data.bridge;
        clear(header);
        header.appendChild(statBlock("Uptime", b.uptime_seconds === null ? "—" : fmtDuration(b.uptime_seconds)));
        header.appendChild(statBlock("Version", b.version + (b.git_sha ? " (" + String(b.git_sha).slice(0, 7) + ")" : "")));
        header.appendChild(statBlock("PBX", b.pbx_registered === null
          ? el("span", { class: "muted", text: "n/a" })
          : el("span", { class: "badge " + (b.pbx_registered ? "ok" : "bad"), text: b.pbx_registered ? "registered" : "not registered" })));
        if (b.grafana_url) {
          header.appendChild(statBlock("History", el("a", { href: b.grafana_url, target: "_blank", rel: "noopener noreferrer", text: "Open Grafana" })));
        }

        clear(alerts);
        if (data.active_alerts.length) {
          var list = el("div", { class: "chips" });
          data.active_alerts.forEach(function (a) {
            list.appendChild(el("span", { class: "badge bad", text:
              a.category.replace(/_/g, " ") + (a.module_id ? " · " + a.module_id : "") + (a.since ? " · since " + fmtTime(a.since) : "") }));
          });
          alerts.appendChild(el("div", { class: "banner bad" }, "Active alerts", list));
        }

        clear(cards);
        if (!data.lines.length) {
          cards.appendChild(el("div", { class: "empty" }, "No lines yet. Cards appear once a modem or an agent reports in."));
        }
        data.lines.forEach(function (line) { cards.appendChild(lineCard(line, revealed, function () { draw(last); })); });
      }

      var timer = window.setInterval(function () {
        Array.prototype.forEach.call(container.querySelectorAll("[data-countdown]"), function (node) {
          node.textContent = countdown(node.getAttribute("data-countdown"));
        });
      }, 1000);

      return {
        refresh: function () {
          api("/api/overview").then(function (data) { last = data; draw(data); }).catch(function (err) {
            if (!last) errorBanner(cards, err);
          });
        },
        destroy: function () { window.clearInterval(timer); }
      };
    }
  };

  // ---------------------------------------------------------------- SMS --

  // A standalone 4-8 digit number, preferring one within 40 characters of a
  // word that usually introduces a code (research R10, FR-043).
  function findOtp(body) {
    var numbers = [];
    var re = /\b\d{4,8}\b/g;
    var m;
    while ((m = re.exec(body)) !== null) numbers.push({ value: m[0], at: m.index });
    if (!numbers.length) return null;
    var keywords = [];
    var kre = /otp|code|verification|password|pin/gi;
    while ((m = kre.exec(body)) !== null) keywords.push({ start: m.index, end: m.index + m[0].length });
    var best = null;
    numbers.forEach(function (n) {
      keywords.forEach(function (k) {
        var gap = n.at >= k.end ? n.at - k.end : k.start - (n.at + n.value.length);
        if (gap <= 40 && (best === null || gap < best.gap)) best = { value: n.value, gap: gap };
      });
    });
    if (best) return best.value;
    return numbers[0].value;
  }

  function copyCode(code, codeNode, button) {
    function selectText() {
      var range = document.createRange();
      range.selectNodeContents(codeNode);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Selected";
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(function () {
        button.textContent = "Copied";
        window.setTimeout(function () { button.textContent = "Copy code"; }, 1500);
      }, selectText);
    } else {
      selectText();
    }
  }

  var FORWARD = {
    sent: ["ok", "Forwarded"],
    failed: ["bad", "Forward failed"],
    pending: ["info", "Forwarding"],
    skipped: ["stale", "Not forwarded"],
    abandoned: ["bad", "Forward abandoned"]
  };

  function smsCard(m) {
    var fwd = FORWARD[m.forwarding_status] || ["stale", m.forwarding_status];
    var code = findOtp(m.body);
    var head = el("div", { class: "sms-head" },
      el("span", { class: "from", text: m.sender }),
      el("span", { text: "→ " + m.module_id }),
      el("span", { class: "chip", text: TRANSPORT[m.transport] || m.transport }),
      el("span", { text: fmtTime(m.received_at) }),
      el("span", { class: "badge " + fwd[0], text: fwd[1] }));
    var body = el("div", { class: "sms-body", text: m.body });
    var parts = [head, body];
    if (code) {
      var codeNode = el("code", { class: "mono", text: code });
      var button = el("button", { class: "btn small", type: "button", text: "Copy code" });
      button.addEventListener("click", function () { copyCode(code, codeNode, button); });
      parts.push(el("div", { class: "otp" }, el("span", { class: "muted small", text: "Code" }), codeNode, button));
    }
    return el("article", { class: "panel sms" + (m.forwarding_status === "failed" ? " failed" : "") }, parts);
  }

  // A page can empty out from under the reader (retention, a narrower
  // filter). Step back to the last page that exists instead of leaving them on
  // a blank one with no way to go back. True when the caller should reload.
  function pastTheEnd(state, data) {
    if (data.items.length || state.page <= 1 || !data.total) return false;
    state.page = Math.max(1, Math.ceil(data.total / data.per_page));
    return true;
  }

  function pager(info, goto) {
    var pagesTotal = Math.max(1, Math.ceil(info.total / info.per_page));
    return el("div", { class: "pager" },
      el("span", { text: info.total + " total · page " + info.page + " of " + pagesTotal }),
      el("button", { class: "btn", type: "button", text: "Previous", disabled: info.page <= 1 ? true : null,
        onclick: function () { goto(info.page - 1); } }),
      el("button", { class: "btn", type: "button", text: "Next", disabled: info.page >= pagesTotal ? true : null,
        onclick: function () { goto(info.page + 1); } }));
  }

  function lineSelect(onchange) {
    var select = el("select", { "aria-label": "Line" }, el("option", { value: "", text: "All lines" }));
    select.addEventListener("change", onchange);
    api("/api/overview").then(function (data) {
      data.lines.forEach(function (l) { select.appendChild(el("option", { value: l.id, text: l.id })); });
    }).catch(function () { /* the filter just stays at "All lines" */ });
    return select;
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      window.clearTimeout(t);
      t = window.setTimeout(fn, ms);
    };
  }

  // The one status the backend chose for a sent SMS (`status`): its send
  // status until a delivery report says more. Resent parts are not shown.
  var OUTBOX_STATUS = {
    queued: ["info", "Queued", "Waiting for its turn: the line sends at most 4 parts of all its messages at once."],
    sending: ["info", "Sending", "Some part is still being sent."],
    sent: ["ok", "Sent", "The service centre took every part."],
    failed: ["bad", "Not sent", "A part could not be sent."],
    in_delivery: ["info", "In delivery", "Some delivery reports have arrived; the others are still awaited."],
    delivered: ["ok", "Delivered", "Every part was reported delivered."],
    partially_delivered: ["warn", "Partially delivered", "Only some parts were reported delivered; the rest failed or were not reported in time."],
    undelivered: ["bad", "Undelivered", "No part was delivered."],
    unknown: ["stale", "Unknown", "No delivery report arrived in time."]
  };

  // The Discord notification of the delivery outcome, a post of its own
  // after the send notification's. It exists once the outcome settled, and
  // `pending` then means it is being posted.
  var REPORT_FORWARD = {
    sent: ["ok", "Report forwarded"],
    failed: ["bad", "Report forward failed"],
    pending: ["info", "Forwarding report"],
    skipped: ["stale", "Report not forwarded"],
    abandoned: ["bad", "Report forward abandoned"]
  };

  function statusBadge(m) {
    var d = OUTBOX_STATUS[m.status] || ["stale", m.status, ""];
    var text = d[1];
    if (m.status === "partially_delivered") text += " " + m.parts_delivered + "/" + m.parts_total;
    return el("span", { class: "badge " + d[0], text: text, title: d[2] });
  }

  function outboxCard(m) {
    var fwd = FORWARD[m.forwarding_status] || ["stale", m.forwarding_status];
    var head = el("div", { class: "sms-head" },
      el("span", { class: "from", text: m.destination }),
      el("span", { text: "← " + m.module_id }),
      el("span", { class: "chip", text: TRANSPORT[m.transport] || m.transport }),
      el("span", { text: fmtTime(m.created_at) }),
      statusBadge(m));
    // Only a message split into several parts shows its part count.
    if (m.parts_total > 1) {
      head.appendChild(el("span", { class: "parts", text: m.parts_sent + "/" + m.parts_total + " parts sent" }));
    }
    // The outcome is posted only once the last part is out, so a `pending`
    // notification of a message still queued or sending is not being
    // forwarded yet: it gets no badge until then.
    var unfinished = m.send_status === "queued" || m.send_status === "sending";
    if (!(unfinished && m.forwarding_status === "pending")) {
      head.appendChild(el("span", { class: "badge " + fwd[0], text: fwd[1] }));
    }
    // With SMS or the webhook off both notifications are skipped: one
    // "Not forwarded" says it.
    var notice = m.delivery_notice_status;
    if (notice && !(notice === "skipped" && m.forwarding_status === "skipped")) {
      var rep = REPORT_FORWARD[notice] || ["stale", notice];
      head.appendChild(el("span", { class: "badge " + rep[0], text: rep[1] }));
    }
    var parts = [head, el("div", { class: "sms-body", text: m.body })];
    if (m.send_status === "failed" && m.send_error) {
      parts.push(el("div", { class: "sms-error small", text: m.send_error }));
    }
    return el("article", { class: "panel sms" + (m.send_status === "failed" ? " failed" : "") }, parts);
  }

  var SMS_PAGE_SIZE = 20;
  var SMS_TABS = [["all", "All"], ["received", "Received"], ["sent", "Sent"]];

  function smsCountTile(label) {
    var todayVal = el("div", { class: "big", text: "—" });
    var weekVal = el("div", { class: "big", text: "—" });
    var note = el("div", { class: "split", text: "All lines" });
    return {
      node: el("div", { class: "panel tile" },
        el("div", { class: "k muted small", text: label }),
        el("div", { class: "sub-counts" },
          el("div", { class: "sub-count" }, el("span", { class: "sub-k", text: "Today" }), todayVal),
          el("div", { class: "sub-count" }, el("span", { class: "sub-k", text: "Week" }), weekVal)),
        note),
      todayVal: todayVal,
      weekVal: weekVal,
      note: note
    };
  }

  // A combined "All" page needs the newest `needed` rows from each list.
  // One request per list while that fits in the API's 200-row page cap;
  // deeper pages fetch enough 200-row pages from each side to cover it.
  function smsFetchPrefix(endpoint, filter, needed) {
    var perPage = needed <= 200 ? needed : 200;
    var pagesNeeded = perPage === 200 ? Math.ceil(needed / 200) : 1;
    var requests = [];
    for (var p = 1; p <= pagesNeeded; p++) {
      requests.push(api(endpoint + query({
        line: filter.line, q: filter.q, page: p, per_page: perPage
      })));
    }
    return Promise.all(requests).then(function (parts) {
      var items = [];
      parts.forEach(function (part) { items = items.concat(part.items); });
      return { items: items, total: parts[0] ? parts[0].total : 0 };
    });
  }

  pages.sms = {
    mount: function (container) {
      var state = { page: 1, tab: smsRouteTab() };
      var results = el("div");
      var summary = el("div", { class: "tiles sms-tiles" });
      var receivedTile = smsCountTile("Received");
      var sentTile = smsCountTile("Sent");
      summary.appendChild(receivedTile.node);
      summary.appendChild(sentTile.node);

      var tabs = el("div", { class: "sms-tabs", role: "tablist", "aria-label": "SMS sections" });
      var tabButtons = {};
      SMS_TABS.forEach(function (entry) {
        var button = el("button", {
          class: "tab", type: "button", role: "tab", "data-tab": entry[0], text: entry[1],
          onclick: function () {
            if (state.tab === entry[0]) return;
            state.tab = entry[0];
            state.page = 1;
            syncTabs();
            load();
          }
        });
        tabButtons[entry[0]] = button;
        tabs.appendChild(button);
      });

      function syncTabs() {
        SMS_TABS.forEach(function (entry) {
          tabButtons[entry[0]].setAttribute("aria-selected", entry[0] === state.tab ? "true" : "false");
        });
      }
      syncTabs();

      var line = lineSelect(function () { state.page = 1; loadCounts(); load(); });
      var search = el("input", { type: "search", placeholder: "Search sender, recipient or text", "aria-label": "Search SMS" });
      search.addEventListener("input", debounce(function () { state.page = 1; load(); }, 300));

      container.appendChild(el("h1", { text: "SMS" }));
      var compose = el("div", { class: "panel compose" });
      container.appendChild(el("div", { class: "sms-top" },
        el("div", { class: "sms-summary-col" }, summary),
        el("div", { class: "sms-compose-col" }, compose)));
      container.appendChild(tabs);
      container.appendChild(el("div", { class: "filters" }, line, search));
      container.appendChild(results);

      var countSeq = 0;
      function countWindows(answer, field) {
        var midnight = new Date();
        midnight.setHours(0, 0, 0, 0);
        var todayStart = midnight.getTime();
        var weekStart = Date.now() - 7 * 86400 * 1000;
        var todayCount = 0;
        var weekCount = 0;
        (answer.items || []).forEach(function (item) {
          var t = Date.parse(item[field]);
          if (isNaN(t)) return;
          if (t >= todayStart) todayCount += 1;
          if (t >= weekStart) weekCount += 1;
        });
        var more = answer.total > (answer.items ? answer.items.length : 0) ? "+" : "";
        return { today: todayCount + more, week: weekCount + more };
      }
      function loadCounts() {
        var mine = ++countSeq;
        var scope = line.value || "All lines";
        receivedTile.note.textContent = scope;
        sentTile.note.textContent = scope;
        Promise.all([
          api("/api/sms" + query({ line: line.value, per_page: 200 })),
          api("/api/sms/outbox" + query({ line: line.value, per_page: 200 }))
        ]).then(function (answers) {
          if (mine !== countSeq) return;
          var r = countWindows(answers[0], "received_at");
          var s = countWindows(answers[1], "created_at");
          receivedTile.todayVal.textContent = r.today;
          receivedTile.weekVal.textContent = r.week;
          sentTile.todayVal.textContent = s.today;
          sentTile.weekVal.textContent = s.week;
        }).catch(function () {
          if (mine !== countSeq) return;
          receivedTile.todayVal.textContent = "—";
          receivedTile.weekVal.textContent = "—";
          sentTile.todayVal.textContent = "—";
          sentTile.weekVal.textContent = "—";
        });
      }

      var composeLoaded = false;
      var composeSeq = 0;
      var forms = {};
      function loadCompose() {
        if (composeLoaded) return;
        var mine = ++composeSeq;
        api("/api/overview").then(function (data) {
          if (mine !== composeSeq) return;
          var enabled = !!(data.bridge && data.bridge.sms_enabled);
          var sendLines = data.lines.filter(function (l) {
            return l.transport === "vowifi" || l.transport === "volte";
          });
          clear(compose);
          if (!enabled) {
            composeLoaded = true;
            compose.appendChild(el("div", { class: "empty compact", text: "SMS is switched off on this bridge ([sms].enabled = false)." }));
            return;
          }
          if (!sendLines.length) {
            composeLoaded = true;
            compose.appendChild(el("div", { class: "empty compact", text: "No VoWiFi or VoLTE line is available to send SMS." }));
            return;
          }
          var byId = {};
          sendLines.forEach(function (l) { byId[l.id] = l; });
          var select = el("select", { "aria-label": "Send from line" },
            sendLines.map(function (l) {
              return el("option", { value: l.id, text: l.id + " · " + (TRANSPORT[l.transport] || l.transport) });
            }));
          var formSlot = el("div", { class: "compose-form" });
          function showLine(id) {
            var chosen = byId[id] || sendLines[0];
            clear(formSlot);
            formSlot.appendChild(smsForm(chosen, forms, true));
          }
          select.addEventListener("change", function () { showLine(select.value); });
          showLine(sendLines[0].id);
          compose.appendChild(el("div", { class: "compose-grid" },
            el("label", { class: "field" },
              el("span", { class: "field-label", text: "Send from" }),
              select),
            formSlot));
          composeLoaded = true;
        }).catch(function (err) {
          if (mine !== composeSeq) return;
          if (!compose.firstChild) errorBanner(compose, err);
        });
      }

      function renderEntries(entries, data) {
        clear(results);
        if (!entries.length) {
          results.appendChild(el("div", { class: "empty", text:
            line.value || search.value ? "No messages match." : "No messages yet." }));
          return;
        }
        var list = el("div", { class: "sms-list" });
        entries.forEach(function (entry) {
          list.appendChild(entry.kind === "sent" ? outboxCard(entry.row) : smsCard(entry.row));
        });
        results.appendChild(list);
        results.appendChild(pager(data, function (p) { state.page = p; load(); }));
      }

      var seq = 0;
      function load() {
        var mine = ++seq;
        if (state.tab === "received" || state.tab === "sent") {
          var received = state.tab === "received";
          var endpoint = received ? "/api/sms" : "/api/sms/outbox";
          api(endpoint + query({ line: line.value, q: search.value, page: state.page, per_page: SMS_PAGE_SIZE }))
            .then(function (data) {
              if (mine !== seq) return;
              if (pastTheEnd(state, data)) { load(); return; }
              renderEntries(data.items.map(function (row) {
                return { kind: received ? "received" : "sent", row: row };
              }), data);
            }).catch(function (err) { if (mine === seq) errorBanner(results, err); });
          return;
        }
        var needed = state.page * SMS_PAGE_SIZE;
        var filter = { line: line.value, q: search.value };
        Promise.all([
          smsFetchPrefix("/api/sms", filter, needed),
          smsFetchPrefix("/api/sms/outbox", filter, needed)
        ]).then(function (answers) {
          if (mine !== seq) return;
          var merged = [];
          answers[0].items.forEach(function (row) {
            merged.push({ kind: "received", at: row.received_at, id: row.id, row: row });
          });
          answers[1].items.forEach(function (row) {
            merged.push({ kind: "sent", at: row.created_at, id: row.id, row: row });
          });
          merged.sort(function (a, b) {
            var ta = Date.parse(a.at) || 0;
            var tb = Date.parse(b.at) || 0;
            if (tb !== ta) return tb - ta;
            if (a.kind !== b.kind) return a.kind === "sent" ? -1 : 1;
            return b.id - a.id;
          });
          var start = (state.page - 1) * SMS_PAGE_SIZE;
          var slice = merged.slice(start, start + SMS_PAGE_SIZE);
          var pageInfo = {
            items: slice,
            total: answers[0].total + answers[1].total,
            page: state.page,
            per_page: SMS_PAGE_SIZE
          };
          if (pastTheEnd(state, pageInfo)) { load(); return; }
          renderEntries(slice, pageInfo);
        }).catch(function (err) { if (mine === seq) errorBanner(results, err); });
      }

      return {
        refresh: function () {
          loadCounts();
          loadCompose();
          // Leave the list alone while it is being read or copied from.
          var selecting = window.getSelection && !window.getSelection().isCollapsed;
          if (state.page === 1 && !selecting && document.activeElement !== search) load();
          else if (!results.firstChild) load();
        }
      };
    }
  };

  // -------------------------------------------------------------- calls --

  var STATUS_BADGE = { answered: "ok", missed: "warn", failed: "bad" };

  function tile(title, counts) {
    return el("div", { class: "panel tile" },
      el("div", { class: "k muted small", text: title }),
      el("div", { class: "big", text: String(counts.answered + counts.missed + counts.failed) }),
      el("div", { class: "split", text:
        counts.answered + " answered · " + counts.missed + " missed · " + counts.failed + " failed" }),
      el("div", { class: "split", text: "Average answered: " + (counts.avg_answered_seconds === null ? "—" : fmtDuration(counts.avg_answered_seconds)) }));
  }

  function directionLine(label, w) {
    return el("div", { class: "split small muted" },
      label + ": " + w.today.answered + "/" + w.today.missed + "/" + w.today.failed + " today · " +
      w.last_7d.answered + "/" + w.last_7d.missed + "/" + w.last_7d.failed + " in 7 days");
  }

  function qualityText(c) {
    if (c.loss_percent === null && c.jitter_ms === null && c.rtt_ms === null) return "—";
    var parts = [];
    if (c.loss_percent !== null) parts.push("loss " + fmtNum(c.loss_percent, 1, "%"));
    if (c.jitter_ms !== null) parts.push("jitter " + fmtNum(c.jitter_ms, 0, " ms"));
    if (c.rtt_ms !== null) parts.push("rtt " + fmtNum(c.rtt_ms, 0, " ms"));
    return parts.join(" · ");
  }

  function dayBoundary(value, endOfDay) {
    if (!value) return "";
    var d = new Date(value + (endOfDay ? "T23:59:59" : "T00:00:00"));
    return isNaN(d.getTime()) ? "" : d.toISOString();
  }

  function inProgress(lines) {
    var rows = [];
    lines.forEach(function (line) {
      if (line.active_calls && line.active_calls.length) {
        line.active_calls.forEach(function (c) { rows.push({ line: line, call: c }); });
      } else if (line.active_call_count > 0) {
        rows.push({ line: line, call: null });
      }
    });
    var box = el("div", { class: "live-calls" });
    if (!rows.length) {
      box.appendChild(el("div", { class: "muted small", text: "No calls in progress." }));
      return box;
    }
    rows.forEach(function (r) {
      var c = r.call;
      box.appendChild(el("div", { class: "live-call" },
        el("div", { class: "row" }, el("span", { class: "k", text: "Line" }), el("span", { text: r.line.id })),
        el("div", { class: "row" }, el("span", { class: "k", text: "Direction" }), el("span", { text: c ? c.direction + (c.held ? " · held" : "") : "—" })),
        el("div", { class: "row" }, el("span", { class: "k", text: "Remote" }), el("span", { class: "mono", text: c ? c.remote : "details unavailable" })),
        el("div", { class: "row" }, el("span", { class: "k", text: "Running" }), el("span", { text: c ? fmtDuration(Date.now() / 1000 - c.started_at_unix) : "—" })),
        el("div", { class: "row" }, el("span", { class: "k", text: "Quality" }), el("span", { class: "small muted", text: c ? qualityText(c) : "unavailable" }))));
    });
    return box;
  }

  pages.calls = {
    mount: function (container) {
      var state = { page: 1 };
      var summary = el("div");
      var live = el("div");
      var results = el("div");
      var line = lineSelect(function () { state.page = 1; loadLog(); });
      function select(label, options, onchange) {
        var node = el("select", { "aria-label": label }, options.map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
        node.addEventListener("change", onchange);
        return node;
      }
      var direction = select("Direction", [["", "Any direction"], ["inbound", "Inbound"], ["outbound", "Outbound"], ["unknown", "Before direction was recorded"]], function () { state.page = 1; loadLog(); });
      var transport = select("Transport", [["", "Any transport"], ["cs", "GSM"], ["vowifi", "VoWiFi"], ["volte", "VoLTE"]], function () { state.page = 1; loadLog(); });
      var status = select("Status", [["", "Any status"], ["answered", "Answered"], ["missed", "Missed"], ["failed", "Failed"]], function () { state.page = 1; loadLog(); });
      var from = el("input", { type: "date", "aria-label": "From" });
      var to = el("input", { type: "date", "aria-label": "To" });
      from.addEventListener("change", function () { state.page = 1; loadLog(); });
      to.addEventListener("change", function () { state.page = 1; loadLog(); });

      container.appendChild(el("h1", { text: "Calls" }));
      container.appendChild(el("div", { class: "calls-top" },
        el("div", { class: "calls-summary-col" }, summary),
        el("div", { class: "calls-live-col" }, el("h2", { text: "In progress" }), live)));
      container.appendChild(el("h2", { text: "History" }));
      container.appendChild(el("div", { class: "filters calls-filters" },
        el("div", { class: "filters-row" }, line, direction, transport, status),
        el("div", { class: "filters-row" }, from, to)));
      container.appendChild(results);

      function dirTotal(w) {
        return w ? (w.answered + w.missed + w.failed) : 0;
      }

      function callTile(title, counts, inbound, outbound) {
        return el("div", { class: "panel tile" },
          el("div", { class: "k muted small", text: title }),
          el("div", { class: "sub-counts" },
            el("div", { class: "sub-count" }, el("span", { class: "sub-k", text: "Received" }), el("div", { class: "big", text: String(dirTotal(inbound)) })),
            el("div", { class: "sub-count" }, el("span", { class: "sub-k", text: "Dialled" }), el("div", { class: "big", text: String(dirTotal(outbound)) }))),
          el("div", { class: "split", text:
            counts.answered + " answered · " + counts.missed + " missed · " + counts.failed + " failed" }),
          el("div", { class: "split", text: "Average answered: " + (counts.avg_answered_seconds === null ? "—" : fmtDuration(counts.avg_answered_seconds)) }));
      }

      function loadSummary() {
        // "Today" is this browser's day, like every time the UI shows.
        var midnight = new Date();
        midnight.setHours(0, 0, 0, 0);
        api("/api/calls/summary?since=" + encodeURIComponent(midnight.toISOString())).then(function (s) {
          clear(summary);
          var today = callTile("Today", s.today, s.by_direction.inbound.today, s.by_direction.outbound.today);
          var week = callTile("Last 7 days", s.last_7d, s.by_direction.inbound.last_7d, s.by_direction.outbound.last_7d);
          summary.appendChild(el("div", { class: "tiles calls-tiles" }, today, week));
        }).catch(function (err) { errorBanner(summary, err); });
      }

      function loadLive() {
        api("/api/overview").then(function (data) { clear(live); live.appendChild(inProgress(data.lines)); })
          .catch(function () { /* the section keeps its last content */ });
      }

      var seq = 0;
      function loadLog() {
        var mine = ++seq;
        api("/api/calls" + query({
          line: line.value, direction: direction.value, transport: transport.value, status: status.value,
          from: dayBoundary(from.value, false), to: dayBoundary(to.value, true), page: state.page
        })).then(function (data) {
          if (mine !== seq) return;
          if (pastTheEnd(state, data)) { loadLog(); return; }
          clear(results);
          if (!data.items.length) {
            results.appendChild(el("div", { class: "empty", text: "No calls match." }));
            return;
          }
          var tbody = el("tbody");
          data.items.forEach(function (c) {
            tbody.appendChild(el("tr", null,
              el("td", { text: fmtTime(c.started_at) }),
              el("td", { text: c.module_id || "—" }),
              el("td", { text: c.direction === "outbound" ? "Out" : c.direction === "inbound" ? "In" : "—", title: c.direction === "unknown" ? "Recorded before call direction was tracked" : null }),
              el("td", { class: "mono", text: c.remote || "—" }),
              el("td", { text: c.status === "answered" ? fmtDuration(c.duration_seconds) : "—" }),
              el("td", null, el("span", { class: "badge " + (STATUS_BADGE[c.status] || "stale"), text: c.status })),
              el("td", { text: TRANSPORT[c.transport] || c.transport }),
              el("td", { class: "small muted", text: qualityText(c) })));
          });
          results.appendChild(el("div", { class: "table-wrap" }, el("table", null,
            el("thead", null, el("tr", null, ["Started", "Line", "Dir", "Remote", "Length", "Status", "Via", "Quality"].map(function (h) { return el("th", { text: h }); }))),
            tbody)));
          results.appendChild(pager(data, function (p) { state.page = p; loadLog(); }));
        }).catch(function (err) { if (mine === seq) errorBanner(results, err); });
      }

      return {
        refresh: function () {
          loadSummary();
          loadLive();
          if (state.page === 1 || !results.firstChild) loadLog();
        }
      };
    }
  };

  // ------------------------------------------------------------- events --

  var EVENT_KINDS = [
    ["", "All events"],
    ["alert_raised", "Alerts raised"],
    ["alert_resolved", "Alerts resolved"],
    ["tunnel_recovered", "Tunnel recoveries"],
    ["dead_peer_loss", "Dead-peer losses"],
    ["uplink_hold_started", "Uplink holds started"],
    ["uplink_hold_ended", "Uplink holds ended"],
    ["module_initialized", "Modules initialised"],
    ["module_init_failed", "Module init failures"],
    ["scheduled_restart", "Scheduled restarts"],
    ["sim_drop_recovery", "SIM-drop recoveries"]
  ];

  function eventTitle(kind) {
    var parts = kind.split(":");
    var what = parts[1] ? parts[1].replace(/_/g, " ") : "";
    if (parts[0] === "alert_raised") return "Alert: " + what;
    if (parts[0] === "alert_resolved") return "Resolved: " + what;
    var text = parts[0].replace(/_/g, " ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function eventItem(e) {
    var head = el("div", { class: "ev-head" },
      el("span", { class: "ev-kind", text: eventTitle(e.kind) }),
      e.module_id ? el("span", { class: "chip", text: e.module_id }) : null,
      el("span", { class: "muted small", text: fmtTime(e.at) }),
      e.duration_seconds !== null && e.duration_seconds !== undefined
        ? el("span", { class: "badge info", text: (e.kind.indexOf("alert_resolved") === 0 ? "lasted " : "") + fmtDuration(e.duration_seconds) })
        : null);
    return el("li", null, el("span", { class: "dot " + e.severity, title: e.severity }),
      el("div", null, head, e.detail ? el("div", { class: "ev-detail", text: e.detail }) : null));
  }

  function healthPanel(h) {
    function stat(label, value, bad) {
      return el("div", { class: "stat" }, el("div", { class: "k", text: label }),
        el("div", { class: "v" }, el("span", { class: bad ? "badge bad" : "", text: String(value) })));
    }
    return el("div", { class: "stats" },
      stat("Modules active", h.cs_enabled ? h.modules_active : "n/a", false),
      stat("Modules failed", h.cs_enabled ? h.modules_failed : "n/a", h.cs_enabled && h.modules_failed > 0),
      stat("Store queue", h.store_queue_depth, h.store_queue_depth > 100),
      stat("Dropped reports", h.observability_events_dropped, h.observability_events_dropped > 0));
  }

  pages.events = {
    mount: function (container) {
      var state = { page: 1 };
      var health = el("div");
      var results = el("div");
      var line = lineSelect(function () { state.page = 1; load(); });
      var kind = el("select", { "aria-label": "Kind" }, EVENT_KINDS.map(function (k) { return el("option", { value: k[0], text: k[1] }); }));
      kind.addEventListener("change", function () { state.page = 1; load(); });

      container.appendChild(el("h1", { text: "Events" }));
      container.appendChild(health);
      container.appendChild(el("div", { class: "filters" }, line, kind));
      container.appendChild(results);

      function loadHealth() {
        api("/api/health").then(function (h) { clear(health); health.appendChild(healthPanel(h)); })
          .catch(function () { /* the panel keeps its last content */ });
      }

      var seq = 0;
      function load() {
        var mine = ++seq;
        api("/api/events" + query({ line: line.value, kind: kind.value, page: state.page })).then(function (data) {
          if (mine !== seq) return;
          if (pastTheEnd(state, data)) { load(); return; }
          clear(results);
          if (!data.items.length) {
            results.appendChild(el("div", { class: "empty", text: "Nothing recorded yet." }));
            return;
          }
          var list = el("ul", { class: "timeline panel" });
          data.items.forEach(function (e) { list.appendChild(eventItem(e)); });
          results.appendChild(list);
          results.appendChild(pager(data, function (p) { state.page = p; load(); }));
        }).catch(function (err) { if (mine === seq) errorBanner(results, err); });
      }

      return {
        refresh: function () {
          loadHealth();
          if (state.page === 1 || !results.firstChild) load();
        }
      };
    }
  };

  // ------------------------------------------------------------- config --

  function isPlainObject(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function scalarText(v) {
    if (Array.isArray(v)) return "[" + v.map(scalarText).join(", ") + "]";
    if (v !== null && typeof v === "object") return JSON.stringify(v);
    return typeof v === "string" ? v : JSON.stringify(v);
  }

  var CFG_TONES = 6;

  function cfgIsTables(value) {
    return Array.isArray(value) && value.length > 0 && value.every(isPlainObject);
  }
  function cfgIsSecret(value) { return value === "[REDACTED]"; }
  function cfgIsEnv(value) { return typeof value === "string" && value.indexOf("env:") === 0; }
  function cfgHasSecret(value) {
    return Array.isArray(value) && value.some(cfgIsSecret);
  }

  function cfgCounts(table) {
    var counts = { rows: 0, nested: 0, redacted: 0 };
    Object.keys(table).forEach(function (key) {
      var value = table[key];
      if (isPlainObject(value)) {
        counts.nested += 1;
        var inner = cfgCounts(value);
        counts.rows += inner.rows;
        counts.nested += inner.nested;
        counts.redacted += inner.redacted;
      } else if (cfgIsTables(value)) {
        counts.nested += value.length;
        value.forEach(function (entry) {
          var sub = cfgCounts(entry);
          counts.rows += sub.rows;
          counts.nested += sub.nested;
          counts.redacted += sub.redacted;
        });
      } else {
        counts.rows += 1;
        if (cfgIsSecret(value)) counts.redacted += 1;
        else if (cfgHasSecret(value)) counts.redacted += value.filter(cfgIsSecret).length;
      }
    });
    return counts;
  }

  function cfgSummary(counts) {
    var parts = [counts.rows + (counts.rows === 1 ? " setting" : " settings")];
    if (counts.nested) parts.push(counts.nested + (counts.nested === 1 ? " group" : " groups"));
    if (counts.redacted) parts.push(counts.redacted + " redacted");
    return parts.join(" · ");
  }

  function cfgChip(value) {
    if (cfgIsSecret(value)) return el("span", { class: "cfg-chip secret", text: "•••••• [REDACTED]" });
    if (cfgIsEnv(value)) return el("span", { class: "cfg-chip ref", text: value });
    if (value !== null && typeof value === "object") return el("span", { class: "cfg-chip", text: JSON.stringify(value) });
    return el("span", { class: "cfg-chip", text: typeof value === "boolean" ? (value ? "true" : "false") : String(value) });
  }

  function cfgInput(value) {
    var text = scalarText(value);
    return el("input", {
      type: "text", class: "cfg-input", value: text, readonly: true,
      spellcheck: "false", "aria-label": "Read-only value", title: text
    });
  }

  // Values render as the controls an operator would edit if writes existed:
  // text boxes for scalars, switches for booleans, chips for lists. The bridge
  // only serves a startup snapshot and has no config write endpoint, so every
  // control is locked and shows the value actually loaded.
  function cfgValueNode(value) {
    if (Array.isArray(value) && !cfgIsTables(value)) {
      if (!value.length) return el("span", { class: "muted small", text: "(empty list)" });
      var chips = el("div", { class: "cfg-chips" });
      value.forEach(function (item) { chips.appendChild(cfgChip(item)); });
      return chips;
    }
    if (typeof value === "boolean") {
      return el("button", {
        type: "button", class: "cfg-switch" + (value ? " on" : ""), role: "switch",
        "aria-checked": value ? "true" : "false", disabled: true,
        title: "Read-only snapshot — reflects config.toml as loaded at startup"
      }, el("span", { class: "cfg-track", "aria-hidden": "true" }, el("span", { class: "cfg-thumb" })),
        el("span", { class: "cfg-switch-label", text: value ? "On" : "Off" }));
    }
    if (cfgIsSecret(value)) {
      return el("span", { class: "cfg-secret-pill", title: "Secret value redacted by the bridge" },
        el("span", { class: "cfg-dots", text: "••••••••" }),
        el("span", { class: "cfg-secret-tag", text: "[REDACTED]" }));
    }
    if (cfgIsEnv(value)) {
      return el("span", { class: "cfg-env" },
        el("span", { class: "cfg-env-tag", text: "ENV" }),
        el("code", { class: "cfg-env-name", text: value.slice(4) }),
        el("span", { class: "cfg-env-note", text: "from environment" }));
    }
    if (typeof value === "string" && value.length > 26) {
      return el("code", { class: "cfg-long-value", text: value, title: value });
    }
    return cfgInput(value);
  }

  function cfgKind(value) {
    if (cfgIsSecret(value)) return ["secret", "secret"];
    if (cfgIsEnv(value)) return ["ref", "env ref"];
    if (typeof value === "boolean") return ["bool", "toggle"];
    if (typeof value === "number") return ["num", "number"];
    if (Array.isArray(value)) return [cfgHasSecret(value) ? "secret" : "list", "list · " + value.length];
    if (value === null) return ["null", "null"];
    return ["text", "text"];
  }

  function cfgRow(key, value) {
    var kind = cfgKind(value);
    var tr = el("tr", { class: "cfg-row" },
      el("td", { class: "cfg-key" }, el("code", { text: key, title: key })),
      el("td", { class: "cfg-value" }, cfgValueNode(value)),
      el("td", { class: "cfg-meta-cell" }, el("span", { class: "cfg-tag " + kind[0], text: kind[1] })));
    tr.setAttribute("data-cfg-text", (key + " " + key.replace(/_/g, " ") + " " + scalarText(value)).toLowerCase());
    return tr;
  }

  // One table: scalar keys become rows, sub-tables and arrays of tables become
  // expanded sub-blocks underneath. Nothing is collapsed.
  function cfgTableView(table) {
    var block = el("div", { class: "cfg-table-block" });
    var scalarKeys = [];
    var nested = [];
    Object.keys(table).forEach(function (key) {
      var value = table[key];
      if (isPlainObject(value)) nested.push({ name: key, table: value });
      else if (cfgIsTables(value)) {
        value.forEach(function (entry, i) { nested.push({ name: key + " #" + (i + 1), table: entry }); });
      } else scalarKeys.push(key);
    });
    if (scalarKeys.length) {
      var tbody = el("tbody");
      scalarKeys.forEach(function (key) { tbody.appendChild(cfgRow(key, table[key])); });
      block.appendChild(el("div", { class: "cfg-table-wrap" },
        el("table", { class: "cfg-table" },
          el("thead", null, el("tr", null,
            el("th", { text: "Setting" }),
            el("th", { text: "Value" }),
            el("th", { class: "cfg-meta-cell", text: "Type" }))),
          tbody)));
    }
    if (nested.length) {
      var subs = el("div", { class: "cfg-subs" });
      nested.forEach(function (n) { subs.appendChild(cfgSubBlock(n.name, n.table)); });
      block.appendChild(subs);
    }
    return block;
  }

  function cfgSubBlock(name, table) {
    return el("div", { class: "cfg-sub" },
      el("div", { class: "cfg-subhead" },
        el("span", { class: "cfg-subname", text: name }),
        el("span", { class: "cfg-submeta", text: cfgSummary(cfgCounts(table)) })),
      cfgTableView(table));
  }

  function cfgCard(name, value, index) {
    var counts;
    var body;
    if (isPlainObject(value)) {
      counts = cfgCounts(value);
      body = cfgTableView(value);
    } else {
      counts = { rows: 0, nested: 0, redacted: 0 };
      body = el("div", { class: "cfg-subs top" });
      value.forEach(function (entry, i) {
        var sub = cfgCounts(entry);
        counts.rows += sub.rows;
        counts.nested += 1 + sub.nested;
        counts.redacted += sub.redacted;
        body.appendChild(cfgSubBlock(name + " #" + (i + 1), entry));
      });
    }
    var num = index + 1;
    return el("section", { class: "cfg-card cfg-c" + ((index % CFG_TONES) + 1) },
      el("header", { class: "cfg-card-head" },
        el("span", { class: "cfg-num", text: num < 10 ? "0" + num : String(num) }),
        el("span", { class: "cfg-head-text" },
          el("span", { class: "cfg-title", text: name }),
          el("span", { class: "cfg-subtitle", text: cfgSummary(counts) })),
        el("span", { class: "cfg-lock", text: "read-only" })),
      el("div", { class: "cfg-card-body" }, body));
  }

  function cfgApplyFilter(grid, noMatch, search, countLabel) {
    var q = search.value.trim().toLowerCase();
    var rows = grid.querySelectorAll(".cfg-row");
    var visibleRows = 0;
    Array.prototype.forEach.call(rows, function (row) {
      var hit = !q || (row.getAttribute("data-cfg-text") || "").indexOf(q) !== -1;
      row.classList.toggle("cfg-hidden", !hit);
      if (hit) visibleRows += 1;
    });
    // Hide empty blocks deepest-first so outer blocks still see live rows.
    var subs = Array.prototype.slice.call(grid.querySelectorAll(".cfg-sub")).reverse();
    subs.forEach(function (sub) {
      sub.classList.toggle("cfg-hidden", !sub.querySelector(".cfg-row:not(.cfg-hidden)"));
    });
    var wraps = Array.prototype.slice.call(grid.querySelectorAll(".cfg-table-wrap")).reverse();
    wraps.forEach(function (wrap) {
      wrap.classList.toggle("cfg-hidden", !wrap.querySelector(".cfg-row:not(.cfg-hidden)"));
    });
    var cards = grid.querySelectorAll(".cfg-card");
    var visibleCards = 0;
    Array.prototype.forEach.call(cards, function (card) {
      var hit = !!card.querySelector(".cfg-row:not(.cfg-hidden)");
      card.classList.toggle("cfg-hidden", !hit);
      if (hit) visibleCards += 1;
    });
    noMatch.classList.toggle("cfg-hidden", visibleCards > 0);
    countLabel.textContent = q
      ? "Showing " + visibleRows + " of " + rows.length + " settings"
      : rows.length + " settings in " + cards.length + " sections";
  }

  pages.config = {
    mount: function (container) {
      var body = el("div");
      container.appendChild(el("h1", { text: "Configuration" }));
      container.appendChild(body);
      api("/api/config").then(function (data) {
        var doc = (data && data.document) || {};
        var sections = [];
        var loose = {};
        Object.keys(doc).forEach(function (name) {
          var value = doc[name];
          if (isPlainObject(value) || cfgIsTables(value)) sections.push({ name: name, value: value });
          else loose[name] = value;
        });
        if (Object.keys(loose).length) sections.push({ name: "(top level)", value: loose });

        var totalRows = 0;
        sections.forEach(function (s) {
          if (isPlainObject(s.value)) totalRows += cfgCounts(s.value).rows;
          else s.value.forEach(function (entry) { totalRows += cfgCounts(entry).rows; });
        });

        body.appendChild(el("div", { class: "cfg-meta" },
          el("span", { class: "cfg-pill lock", text: "Read-only snapshot" }),
          el("span", { class: "cfg-pill" },
            el("span", { class: "cfg-pill-k", text: "Source" }),
            el("strong", { class: "mono", text: data.source || "—" })),
          el("span", { class: "cfg-pill" },
            el("span", { class: "cfg-pill-k", text: "Loaded" }),
            el("strong", { text: fmtTime(data.loaded_at) })),
          el("span", { class: "cfg-pill" },
            el("span", { class: "cfg-pill-k", text: "Sections" }),
            el("strong", { text: String(sections.length) })),
          el("span", { class: "cfg-pill" },
            el("span", { class: "cfg-pill-k", text: "Settings" }),
            el("strong", { text: String(totalRows) }))));

        body.appendChild(el("div", { class: "cfg-note" },
          el("span", { class: "cfg-note-mark", text: "i" }),
          el("span", { text: "Values reflect config.toml exactly as loaded at startup; later file edits are not shown here and secrets are redacted. Controls are locked read-only because the bridge serves a snapshot — edit config.toml on the router and restart gsm-sip-bridge to change them." })));

        var search = el("input", {
          type: "search", class: "cfg-search",
          placeholder: "Filter settings by name or value…",
          "aria-label": "Filter configuration settings"
        });
        var countLabel = el("span", { class: "cfg-count" });
        body.appendChild(el("div", { class: "cfg-toolbar" }, search, countLabel));

        var grid = el("div", { class: "cfg-grid" });
        sections.forEach(function (s, i) { grid.appendChild(cfgCard(s.name, s.value, i)); });
        var noMatch = el("div", { class: "empty cfg-empty cfg-hidden", text: "No configuration settings match your filter." });
        body.appendChild(grid);
        body.appendChild(noMatch);

        function apply() { cfgApplyFilter(grid, noMatch, search, countLabel); }
        search.addEventListener("input", debounce(apply, 100));
        apply();
      }).catch(function (err) { errorBanner(body, err); });
      return null;
    }
  };
  // PAGES-END

  // -------------------------------------------------------------- start --

  if (window.location.pathname === "/login") renderLogin();
  else renderApp();
})();
