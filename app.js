// Torjman web app. No build step, no server: it talks straight to the translation services.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const LANGS = {
    dr: { tag: "DAR", rtl: true, name: "Moroccan Arabic (Darija)", speak: "ar-MA" },
    ar: { tag: "AR", rtl: true, name: "Modern Standard Arabic", speak: "ar" },
    fr: { tag: "FR", rtl: false, name: "French", speak: "fr" },
    en: { tag: "EN", rtl: false, name: "English", speak: "en" },
    es: { tag: "ES", rtl: false, name: "Spanish", speak: "es" }
  };
  const CLAUDE_MODEL = "claude-haiku-5-5";

  // ---- settings (kept on this device only) ----
  const store = {
    get(k, d) { try { const v = localStorage.getItem("torjman." + k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem("torjman." + k, JSON.stringify(v)); } catch (_) {} }
  };
  const cfg = { lang: store.get("lang", "dr"), key: store.get("key", ""), autoSelect: store.get("autoSelect", true) };
  $("lang").value = cfg.lang;
  $("opt-select").checked = cfg.autoSelect;

  // ---- engines ----
  const cache = new Map();

  async function viaClaude(text, target) {
    const name = LANGS[target].name;
    const single = text.trim().split(/\s+/).length === 1;
    const prompt =
      "You are the translation engine of Torjman, an app that translates song lyrics, subtitles and messages. " +
      "Translate the text between the markers into " + name + ". Detect the source language yourself. Keep tone and meaning, translate idioms naturally, add no explanation. " +
      (target === "dr" ? 'Write the Darija in Arabic script, and also give "latin": the same text in Latin letters the way Moroccans text it (3 for ع, 7 for ح, 9 for ق). ' : "") +
      (single ? 'Also give "alternatives": up to 4 other common meanings. ' : "") +
      'Reply with JSON only: {"translation": string, "from": string (ISO 639-1 code)' + (target === "dr" ? ', "latin": string' : "") + (single ? ', "alternatives": string[]' : "") + "}.\n<<<\n" + text + "\n>>>";
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": cfg.key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 800, messages: [{ role: "user", content: prompt }] })
    });
    if (res.status === 401 || res.status === 403) { const e = new Error("Your Claude API key was rejected."); e.keyProblem = true; throw e; }
    if (!res.ok) throw new Error("Claude error " + res.status);
    const data = await res.json();
    const raw = (data.content && data.content[0] && data.content[0].text) || "";
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("Claude answered in an unexpected format.");
    const out = JSON.parse(m[0]);
    if (!out.translation) throw new Error("Claude returned no translation.");
    return { t: String(out.translation), latin: out.latin ? String(out.latin) : "", from: out.from ? String(out.from) : "", alts: Array.isArray(out.alternatives) ? out.alternatives.slice(0, 4).map(String) : [], engine: "Claude" };
  }

  async function viaGoogle(text, target) {
    const tl = target === "dr" ? "ar" : target;
    const url = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&dt=bd&sl=auto&tl=" + tl + "&q=" + encodeURIComponent(text);
    const res = await fetch(url);
    if (!res.ok) throw new Error("Google " + res.status);
    const d = await res.json();
    const t = (d[0] || []).map((x) => x[0]).join("");
    const alts = [];
    if (Array.isArray(d[1])) for (const e of d[1]) for (const w of e[1] || []) if (!alts.includes(w) && w !== t) alts.push(w);
    return { t, latin: "", from: d[2] || "", alts: alts.slice(0, 5), engine: "Google" };
  }

  async function viaMyMemory(text, target) {
    const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(text) + "&langpair=Autodetect|" + (target === "dr" ? "ar" : target);
    const res = await fetch(url);
    if (!res.ok) throw new Error("MyMemory " + res.status);
    const d = await res.json();
    const t = d && d.responseData && d.responseData.translatedText;
    if (!t) throw new Error("No translation returned");
    return { t, latin: "", from: "", alts: [], engine: "MyMemory" };
  }

  async function freeEngine(text, target) {
    try { return await viaGoogle(text, target); } catch (_) { return await viaMyMemory(text, target); }
  }

  async function translate(text, target) {
    const key = (cfg.key ? "c" : "g") + "|" + target + "|" + text;
    if (cache.has(key)) return cache.get(key);
    let r;
    if (cfg.key) {
      try { r = await viaClaude(text, target); }
      catch (e) {
        if (target === "dr") throw e;
        r = await freeEngine(text, target);
        if (e.keyProblem) r.note = e.message + " Used Google instead.";
      }
    } else {
      if (target === "dr") { const e = new Error("Darija needs a Claude API key. Open Settings (the gear) and add one."); e.needKey = true; throw e; }
      r = await freeEngine(text, target);
    }
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    cache.set(key, r);
    return r;
  }

  // ---- sheet ----
  const sheet = $("sheet");
  let current = null, reqId = 0;

  async function show(text, lineEl) {
    text = text.replace(/\s+/g, " ").trim();
    if (!text) return;
    const id = ++reqId;
    const L = LANGS[cfg.lang];
    document.querySelectorAll(".line.active").forEach((x) => x.classList.remove("active"));
    if (lineEl) lineEl.classList.add("active");
    $("sheet-orig").textContent = text;
    const out = $("sheet-out");
    out.className = "out"; out.textContent = "Translating…";
    out.dir = "auto";
    $("sheet-latin").textContent = ""; $("sheet-alts").textContent = ""; $("sheet-note").textContent = "";
    $("sheet-langs").textContent = "→ " + L.tag;
    sheet.hidden = false;
    try {
      const r = await translate(text, cfg.lang);
      if (id !== reqId) return;
      current = r;
      out.className = "out" + (L.rtl ? " rtl" : "");
      out.textContent = r.t;
      $("sheet-latin").textContent = r.latin || "";
      $("sheet-langs").textContent = (r.from ? r.from + " " : "") + "→ " + L.tag + " · " + r.engine;
      r.alts.forEach((a) => { const s = document.createElement("span"); s.textContent = a; $("sheet-alts").appendChild(s); });
      $("sheet-note").textContent = r.note || "";
    } catch (e) {
      if (id !== reqId) return;
      current = null;
      out.className = "out";
      out.textContent = "Could not translate. " + (e && e.message ? e.message : "Check your connection.");
      if (e && e.needKey) $("sheet-note").textContent = "Tip: pick Arabic or French to translate without a key.";
    }
  }
  function closeSheet() { sheet.hidden = true; reqId++; document.querySelectorAll(".line.active").forEach((x) => x.classList.remove("active")); }
  $("sheet-close").addEventListener("click", closeSheet);
  $("copy").addEventListener("click", async (e) => {
    if (!current) return;
    try { await navigator.clipboard.writeText(current.t); e.target.textContent = "Copied"; } catch (_) { e.target.textContent = "Hold to copy"; }
    setTimeout(() => (e.target.textContent = "Copy"), 1200);
  });
  $("speak").addEventListener("click", () => {
    if (!current || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(current.t);
    u.lang = LANGS[cfg.lang].speak;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  });

  // ---- reader ----
  const reader = $("reader");
  function build() {
    reader.textContent = "";
    const rows = [];
    $("src").value.split("\n").forEach((row) => {
      row = row.trim();
      if (!row) return;
      if (row.length > 160) (row.match(/[^.!?؟]+[.!?؟]*/g) || [row]).forEach((p) => p.trim() && rows.push(p.trim()));
      else rows.push(row);
    });
    rows.slice(0, 80).forEach((r) => {
      const d = document.createElement("div");
      d.className = "line"; d.textContent = r.slice(0, 300);
      reader.appendChild(d);
    });
    if (!rows.length) { const p = document.createElement("div"); p.className = "line"; p.textContent = "Nothing here yet. Paste some text above."; reader.appendChild(p); }
  }
  reader.addEventListener("click", (e) => {
    const sel = getSelection();
    if (sel && sel.toString().trim()) return; // selection flow handles it
    const line = e.target.closest && e.target.closest(".line");
    if (line) show(line.textContent, line);
  });

  // Select text (hold a word, drag handles) and it translates by itself.
  let selTimer;
  document.addEventListener("selectionchange", () => {
    if (!cfg.autoSelect) return;
    clearTimeout(selTimer);
    selTimer = setTimeout(() => {
      const sel = getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      const anchor = sel.anchorNode && (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode);
      if (!anchor || !reader.contains(anchor)) return;
      const text = sel.toString();
      if (text.trim().length > 1 || /^\S+$/.test(text.trim())) show(text, null);
    }, 700);
  });

  $("go").addEventListener("click", build);
  $("clear").addEventListener("click", () => { $("src").value = ""; build(); closeSheet(); $("src").focus(); });
  $("paste").addEventListener("click", async () => {
    try { const t = await navigator.clipboard.readText(); if (t) { $("src").value = t; build(); } }
    catch (_) { $("src").focus(); $("paste").textContent = "Long-press the box, then Paste"; setTimeout(() => ($("paste").textContent = "Paste"), 2500); }
  });
  $("lang").addEventListener("change", () => {
    cfg.lang = $("lang").value; store.set("lang", cfg.lang);
    const a = document.querySelector(".line.active");
    if (!sheet.hidden && current !== undefined) { const t = $("sheet-orig").textContent; if (t) show(t, a); }
  });

  // ---- settings dialog ----
  const dlg = $("settings");
  $("open-settings").addEventListener("click", () => { $("key").value = cfg.key; $("opt-select").checked = cfg.autoSelect; dlg.showModal(); });
  dlg.addEventListener("close", () => {
    if (dlg.returnValue !== "save") return;
    cfg.key = $("key").value.trim(); cfg.autoSelect = $("opt-select").checked;
    store.set("key", cfg.key); store.set("autoSelect", cfg.autoSelect);
  });

  // ---- install hint + offline shell ----
  if (navigator.standalone || matchMedia("(display-mode: standalone)").matches) $("install").classList.add("hidden");
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

  build();
})();
