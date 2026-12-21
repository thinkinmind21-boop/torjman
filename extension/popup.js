const DEFAULTS = { target: "ar", selectMode: "button", dblclick: true, altclick: true, clickMode: false };
const $ = (id) => document.getElementById(id);
const fields = ["target", "selectMode", "dblclick", "altclick", "clickMode"];

chrome.storage.sync.get(DEFAULTS, (v) => {
  for (const f of fields) {
    const el = $(f);
    if (el.type === "checkbox") el.checked = !!v[f]; else el.value = v[f];
  }
});

for (const f of fields) {
  $(f).addEventListener("change", (e) => {
    const el = e.target;
    chrome.storage.sync.set({ [f]: el.type === "checkbox" ? el.checked : el.value });
    if (f === "target") runQuick();
  });
}

// Keep the switch in sync when the Alt+Shift+T shortcut or Esc changes click mode.
chrome.storage.onChanged.addListener((c) => { if (c.clickMode) $("clickMode").checked = !!c.clickMode.newValue; });

// Claude API key (kept in storage.local, never synced)
function showKeyState(has) {
  const st = $("keystate");
  st.textContent = has ? "· on" : "· off";
  st.className = has ? "on" : "off";
  $("savekey").textContent = has ? "Remove" : "Save";
  $("claudeKey").value = has ? "" : $("claudeKey").value;
  $("claudeKey").placeholder = has ? "Key saved. Remove to change it." : "sk-ant-...";
  $("claudeKey").disabled = has;
}
chrome.storage.local.get({ claudeKey: "" }, (v) => showKeyState(!!v.claudeKey));
$("savekey").addEventListener("click", () => {
  chrome.storage.local.get({ claudeKey: "" }, (v) => {
    if (v.claudeKey) { chrome.storage.local.remove("claudeKey", () => { showKeyState(false); runQuick(); }); return; }
    const k = $("claudeKey").value.trim();
    if (!k) return;
    chrome.storage.local.set({ claudeKey: k }, () => { showKeyState(true); runQuick(); });
  });
});

let timer;
function runQuick() {
  clearTimeout(timer);
  const text = $("q").value.trim();
  if (!text) { $("qout").textContent = ""; $("qlatin").textContent = ""; return; }
  timer = setTimeout(async () => {
    $("qout").textContent = "…";
    const res = await chrome.runtime.sendMessage({ type: "translate", text, target: $("target").value });
    $("qout").textContent = res && res.ok ? res.text : "Could not translate. " + ((res && res.error) || "");
    $("qlatin").textContent = res && res.ok && res.latin ? res.latin : "";
  }, 350);
}
$("q").addEventListener("input", runQuick);
