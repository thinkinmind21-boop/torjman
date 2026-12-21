// Torjman background service worker: translation requests, context menu, shortcut.

const cache = new Map();

async function googleTranslate(text, target, source) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&dt=bd" +
    "&sl=" + encodeURIComponent(source) +
    "&tl=" + encodeURIComponent(target) +
    "&q=" + encodeURIComponent(text);
  const res = await fetch(url);
  if (!res.ok) throw new Error("google " + res.status);
  const data = await res.json();
  const translated = (data[0] || []).map((s) => s[0]).join("");
  // Dictionary alternatives, only returned for single words.
  const alts = [];
  if (Array.isArray(data[1])) {
    for (const entry of data[1]) {
      for (const w of entry[1] || []) if (!alts.includes(w) && w !== translated) alts.push(w);
    }
  }
  return { text: translated, from: data[2] || source, alts: alts.slice(0, 6) };
}

async function myMemoryTranslate(text, target, source) {
  const pair = (source === "auto" ? "Autodetect" : source) + "|" + target;
  const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(text) + "&langpair=" + encodeURIComponent(pair);
  const res = await fetch(url);
  if (!res.ok) throw new Error("mymemory " + res.status);
  const data = await res.json();
  const out = data && data.responseData && data.responseData.translatedText;
  if (!out) throw new Error("mymemory empty");
  return { text: out, from: source === "auto" ? "" : source, alts: [] };
}

// ---- Claude engine (optional, needs the user's own API key; unlocks Darija) ----
const CLAUDE_MODEL = "claude-haiku-5-5";
const LANG_NAMES = {
  dr: "Moroccan Arabic (Darija)", ar: "Modern Standard Arabic", fr: "French", en: "English", es: "Spanish",
  de: "German", it: "Italian", pt: "Portuguese", tr: "Turkish", nl: "Dutch", ru: "Russian", ja: "Japanese", ko: "Korean", "zh-CN": "Simplified Chinese"
};

async function claudeTranslate(text, target, apiKey) {
  const name = LANG_NAMES[target] || target;
  const single = text.trim().split(/\s+/).length === 1;
  const prompt =
    "You are the translation engine of Torjman, a browser tool that translates song lyrics, subtitles, comments and web text. " +
    "Translate the text between the markers into " + name + ". Detect the source language yourself. Keep tone and meaning, translate idioms naturally, add no explanation. " +
    (target === "dr" ? 'Write the Darija in Arabic script, and also give "latin": the same text in Latin letters the way Moroccans text it (3 for ع, 7 for ح, 9 for ق). ' : "") +
    (single ? 'Also give "alternatives": up to 4 other common meanings. ' : "") +
    'Reply with JSON only: {"translation": string, "from": string (ISO 639-1 code)' + (target === "dr" ? ', "latin": string' : "") + (single ? ', "alternatives": string[]' : "") + "}.\n<<<\n" + text + "\n>>>";
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 800, messages: [{ role: "user", content: prompt }] })
  });
  if (res.status === 401 || res.status === 403) { const e = new Error("Your Claude API key was rejected."); e.keyProblem = true; throw e; }
  if (!res.ok) throw new Error("Claude " + res.status);
  const data = await res.json();
  const raw = (data.content && data.content[0] && data.content[0].text) || "";
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("Claude answered in an unexpected format.");
  const out = JSON.parse(m[0]);
  if (!out.translation) throw new Error("Claude returned no translation.");
  return {
    text: String(out.translation), latin: out.latin ? String(out.latin) : "", from: out.from ? String(out.from) : "",
    alts: Array.isArray(out.alternatives) ? out.alternatives.slice(0, 4).map(String) : [], engine: "claude"
  };
}

async function translate(text, target, source = "auto") {
  const { claudeKey } = await chrome.storage.local.get({ claudeKey: "" });
  const key = (claudeKey ? "c" : "g") + "|" + source + ">" + target + ":" + text;
  if (cache.has(key)) return cache.get(key);
  let result;
  if (claudeKey) {
    try {
      result = await claudeTranslate(text, target, claudeKey);
    } catch (e) {
      if (target === "dr") throw e; // Google cannot do Darija
      result = await googleFallback(text, target, source);
      if (e.keyProblem) result.note = e.message + " Used Google instead.";
    }
  } else {
    if (target === "dr") throw new Error("Darija needs a Claude API key. Add one in the Torjman popup.");
    result = await googleFallback(text, target, source);
  }
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  cache.set(key, result);
  return result;
}

async function googleFallback(text, target, source) {
  let r;
  try { r = await googleTranslate(text, target, source); }
  catch (e) { r = await myMemoryTranslate(text, target, source); }
  r.engine = "google";
  return r;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "translate") {
    translate(String(msg.text).slice(0, 2000), msg.target, msg.source || "auto")
      .then((r) => sendResponse({ ok: true, ...r }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true; // async response
  }
});

// Right-click menu on selected text.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "torjman-selection",
    title: "Translate with Torjman",
    contexts: ["selection"]
  });
  chrome.storage.sync.get({ target: "ar" }, (v) => chrome.storage.sync.set(v));
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "torjman-selection" || !tab) return;
  chrome.tabs.sendMessage(
    tab.id,
    { type: "show-selection", text: info.selectionText },
    { frameId: info.frameId || 0 }
  ).catch(() => {});
});

// Keyboard shortcut: toggle click mode.
chrome.commands.onCommand.addListener((cmd) => {
  if (cmd !== "toggle-click-mode") return;
  chrome.storage.sync.get({ clickMode: false }, (v) => chrome.storage.sync.set({ clickMode: !v.clickMode }));
});
