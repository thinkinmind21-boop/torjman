// Torjman content script. Runs on every page (Spotify, YouTube, Deezer, any site).
//
// Ways to translate:
//   1. Double-click a word
//   2. Select text (floating "T" button, or automatic: your choice in the popup)
//   3. Alt + click on any sentence (works on lyrics, captions, comments)
//   4. Click mode (Alt+Shift+T): every plain click translates the sentence under the cursor
//   5. Right-click selected text > "Translate with Torjman"
(() => {
  if (window.__torjmanLoaded) return;
  window.__torjmanLoaded = true;

  const DEFAULTS = { target: "ar", selectMode: "button", dblclick: true, altclick: true, clickMode: false };
  let S = { ...DEFAULTS };
  chrome.storage.sync.get(DEFAULTS, (v) => { S = { ...DEFAULTS, ...v }; renderPill(); });
  chrome.storage.onChanged.addListener((changes) => {
    for (const k in changes) S[k] = changes[k].newValue;
    renderPill();
  });

  const RTL = ["ar", "dr", "fa", "he", "ur"];
  const LOGO = `<svg viewBox="0 0 128 128" width="18" height="18"><defs><linearGradient id="tj" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6D28D9"/><stop offset="1" stop-color="#F43F5E"/></linearGradient></defs><rect width="128" height="128" rx="30" fill="url(#tj)"/><path d="M32 26h64a12 12 0 0 1 12 12v38a12 12 0 0 1-12 12H72L52 108V88H32a12 12 0 0 1-12-12V38a12 12 0 0 1 12-12z" fill="#fff"/><path d="M43 40h42v10H69v28H59V50H43z" fill="#6D28D9"/></svg>`;

  // ---- UI inside a shadow root so page CSS can't touch it ----
  const host = document.createElement("div");
  host.id = "torjman-root";
  host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      .card { position: fixed; width: 320px; max-width: calc(100vw - 16px); background: #fff; color: #1b1630;
        border-radius: 14px; box-shadow: 0 10px 40px rgba(40,10,90,.35), 0 0 0 1px rgba(109,40,217,.15);
        font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; pointer-events: auto; overflow: hidden; }
      .card[hidden], .fab[hidden], .pill[hidden] { display: none; }
      .head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: linear-gradient(135deg,#f5f0ff,#fff0f3); border-bottom: 1px solid #eee7fb; }
      .brand { font-weight: 700; letter-spacing: .2px; color: #4c1d95; }
      .langs { margin-left: auto; font-size: 11px; color: #6b5f8a; text-transform: uppercase; }
      .x { all: unset; cursor: pointer; width: 22px; height: 22px; text-align: center; border-radius: 6px; color: #6b5f8a; font-size: 16px; line-height: 22px; }
      .x:hover { background: rgba(109,40,217,.1); }
      .body { padding: 10px 12px 12px; }
      .orig { font-size: 12px; color: #7a7094; max-height: 3.9em; overflow: hidden; margin-bottom: 6px; }
      .out { font-size: 17px; font-weight: 600; color: #1b1630; word-break: break-word; max-height: 40vh; overflow: auto; }
      .out.rtl { direction: rtl; text-align: right; font-size: 19px; }
      .out.loading { color: #9a8fb8; font-weight: 400; }
      .latin { font-size: 13px; color: #7a7094; margin-top: 2px; direction: ltr; text-align: left; }
      .note { font-size: 11.5px; color: #b45309; margin-top: 6px; }
      .alts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
      .alt { background: #f3edff; color: #4c1d95; border-radius: 999px; padding: 2px 9px; font-size: 12px; }
      .actions { display: flex; gap: 6px; margin-top: 10px; }
      .btn { all: unset; cursor: pointer; font-size: 12px; padding: 4px 10px; border-radius: 8px; background: #f3edff; color: #4c1d95; }
      .btn:hover { background: #e6dbff; }
      .fab { position: fixed; width: 30px; height: 30px; border-radius: 50%; pointer-events: auto; cursor: pointer;
        background: #fff; box-shadow: 0 4px 14px rgba(40,10,90,.4); display: grid; place-items: center; border: 0; padding: 0; }
      .fab:hover { transform: scale(1.1); }
      .pill { position: fixed; bottom: 18px; right: 18px; pointer-events: auto; background: #1b1630; color: #fff; border-radius: 999px;
        padding: 7px 14px 7px 10px; display: flex; align-items: center; gap: 8px; font: 12px system-ui, sans-serif; box-shadow: 0 6px 20px rgba(0,0,0,.35); }
      .pill b { color: #fda4af; }
    </style>
    <button class="fab" hidden title="Translate with Torjman">${LOGO.replace('width="18" height="18"', 'width="24" height="24"')}</button>
    <div class="card" hidden>
      <div class="head">${LOGO}<span class="brand">Torjman</span><span class="langs"></span><button class="x" title="Close">&times;</button></div>
      <div class="body">
        <div class="orig"></div>
        <div class="out"></div>
        <div class="latin"></div>
        <div class="alts"></div>
        <div class="note"></div>
        <div class="actions"><button class="btn copy">Copy</button><button class="btn speak">Listen</button></div>
      </div>
    </div>
    <div class="pill" hidden>${LOGO}<span>Click mode <b>ON</b> &middot; click any sentence &middot; Esc to stop</span></div>`;
  document.documentElement.appendChild(host);

  const $ = (s) => root.querySelector(s);
  const card = $(".card"), fab = $(".fab"), pill = $(".pill");
  let current = { text: "", translation: "" };
  let token = 0;
  let fabText = "";

  function renderPill() { pill.hidden = !S.clickMode; }
  const inOurs = (e) => e.composedPath && e.composedPath().includes(host);

  function place(el, rect, w, h, gap = 10) {
    let x = rect.left + rect.width / 2 - w / 2;
    let y = rect.bottom + gap;
    if (y + h > innerHeight - 8) y = Math.max(8, rect.top - h - gap);
    x = Math.max(8, Math.min(x, innerWidth - w - 8));
    el.style.left = x + "px";
    el.style.top = y + "px";
  }

  function hideAll() { card.hidden = true; fab.hidden = true; token++; }

  async function show(text, rect) {
    text = (text || "").replace(/\s+/g, " ").trim();
    if (!text) return;
    fab.hidden = true;
    const myToken = ++token;
    const out = $(".out");
    $(".orig").textContent = text;
    $(".alts").textContent = "";
    $(".latin").textContent = "";
    $(".note").textContent = "";
    out.className = "out loading";
    out.textContent = "Translating…";
    $(".langs").textContent = "→ " + S.target;
    card.hidden = false;
    place(card, rect, 320, 150);

    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: "translate", text, target: S.target });
    } catch (e) {
      res = { ok: false, error: "Torjman was updated. Reload this page." };
    }
    if (myToken !== token) return; // a newer request replaced this one
    if (!res || !res.ok) {
      out.className = "out loading";
      out.textContent = "Could not translate. " + ((res && res.error) || "");
      return;
    }
    current = { text, translation: res.text, from: res.from };
    out.className = "out" + (RTL.includes(S.target) ? " rtl" : "");
    out.textContent = res.text;
    $(".langs").textContent = (res.from ? res.from + " " : "") + "→ " + S.target + (res.engine === "claude" ? " · Claude" : "");
    $(".latin").textContent = res.latin || "";
    $(".note").textContent = res.note || "";
    const altsEl = $(".alts");
    (res.alts || []).forEach((a) => {
      const s = document.createElement("span");
      s.className = "alt"; s.textContent = a; altsEl.appendChild(s);
    });
    place(card, rect, 320, card.offsetHeight || 160);
  }

  // ---- helpers to read what is under the cursor ----
  function getSelectionInfo() {
    const ae = document.activeElement;
    if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) return null;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (!text || text.length > 1500) return null;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect.width && !rect.height) return null;
    return { text, rect };
  }

  function caretAt(x, y) {
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      return p ? { node: p.offsetNode, offset: p.offset } : null;
    }
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      return r ? { node: r.startContainer, offset: r.startOffset } : null;
    }
    return null;
  }

  function sentenceAt(x, y) {
    const rectOf = (el) => { const r = el.getBoundingClientRect(); return r; };
    const caret = caretAt(x, y);
    if (caret && caret.node && caret.node.nodeType === 3) {
      // make sure the click really landed on that text, not empty space near it
      const rng = document.createRange();
      rng.selectNodeContents(caret.node);
      const hit = [...rng.getClientRects()].some((r) => x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4);
      if (hit && caret.node.textContent.trim().length) {
        // climb out of inline wrappers so a styled lyric line is read as a whole
        let el = caret.node.parentElement;
        while (el && el.parentElement && getComputedStyle(el).display.startsWith("inline")) el = el.parentElement;
        const blockText = el ? el.innerText.replace(/\s+/g, " ").trim() : "";
        if (blockText && blockText.length <= 280) return { text: blockText, rect: rectOf(el) };
        // long paragraph: cut out the sentence around the click
        const full = caret.node.textContent;
        let start = 0, end = full.length;
        for (let i = caret.offset - 1; i >= 0; i--) if (/[.!?؟\n]/.test(full[i])) { start = i + 1; break; }
        for (let i = caret.offset; i < full.length; i++) if (/[.!?؟\n]/.test(full[i])) { end = i + 1; break; }
        const text = full.slice(start, end).replace(/\s+/g, " ").trim();
        if (text) {
          const r2 = document.createRange();
          r2.setStart(caret.node, start); r2.setEnd(caret.node, end);
          return { text, rect: r2.getBoundingClientRect() };
        }
      }
    }
    const el = document.elementFromPoint(x, y);
    if (el && !el.closest("input,textarea,select")) {
      const t = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (t && t.length <= 400) return { text: t, rect: rectOf(el) };
    }
    return null;
  }

  // ---- triggers ----
  document.addEventListener("mouseup", (e) => {
    if (inOurs(e) || e.altKey) return;
    setTimeout(() => {
      const info = getSelectionInfo();
      if (!info) { if (!card.matches(":hover")) fab.hidden = true; return; }
      if (S.selectMode === "auto") show(info.text, info.rect);
      else if (S.selectMode === "button") {
        fabText = info.text;
        fab.hidden = false;
        place(fab, info.rect, 30, 30, 6);
        fab._rect = info.rect;
      }
    }, 10);
  }, true);

  fab.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
  fab.addEventListener("click", () => show(fabText, fab._rect));

  document.addEventListener("dblclick", (e) => {
    if (inOurs(e) || !S.dblclick || S.selectMode === "auto") return;
    const info = getSelectionInfo();
    if (info) show(info.text, info.rect);
  }, true);

  // Alt+click, and click mode (plain click). Capture phase so we run before the page does.
  document.addEventListener("click", (e) => {
    if (inOurs(e)) return;
    const wanted = (e.altKey && S.altclick) || S.clickMode;
    if (!wanted || e.button !== 0) return;
    if (e.target.closest && e.target.closest("input,textarea,select,[contenteditable='true']")) return;
    const hit = sentenceAt(e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    show(hit.text, hit.rect);
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!card.hidden || !fab.hidden) hideAll();
    else if (S.clickMode) chrome.storage.sync.set({ clickMode: false });
  }, true);

  document.addEventListener("mousedown", (e) => {
    if (inOurs(e)) return;
    if (!card.hidden) { card.hidden = true; token++; }
  }, true);

  // ---- card buttons ----
  $(".x").addEventListener("click", hideAll);
  $(".copy").addEventListener("click", async (e) => {
    try { await navigator.clipboard.writeText(current.translation); e.target.textContent = "Copied"; }
    catch (_) { e.target.textContent = "Press Ctrl+C"; }
    setTimeout(() => (e.target.textContent = "Copy"), 1200);
  });
  $(".speak").addEventListener("click", () => {
    if (!current.translation) return;
    const u = new SpeechSynthesisUtterance(current.translation);
    u.lang = S.target === "dr" ? "ar-MA" : S.target;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });

  // Right-click menu relays here from the background script.
  let lastPoint = { x: innerWidth / 2, y: innerHeight / 3 };
  document.addEventListener("contextmenu", (e) => { lastPoint = { x: e.clientX, y: e.clientY }; }, true);
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "show-selection") {
      const info = getSelectionInfo();
      const rect = info ? info.rect : new DOMRect(lastPoint.x, lastPoint.y, 0, 0);
      card.style.pointerEvents = "auto";
      show(msg.text, rect);
    }
  });
})();
