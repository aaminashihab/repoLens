// ─── RepoLens Frontend — TypeScript ───────────────────────────────────────────
// Compiled to static/app.js by tsc. No framework, no runtime dependencies.
// Backend API (unchanged): GET /health, GET /indexes, POST /index-repository,
// GET|DELETE /index-repository/{id}, POST /verify.
//
// All server-provided text is inserted with textContent / Text nodes.
// innerHTML is never used with server data.

// Optional syntax highlighter (CDN). The UI works fully without it.
declare const hljs: {
  highlightElement(el: Element): void;
  getLanguage(lang: string): unknown;
} | undefined;

// ─── Small DOM helpers ────────────────────────────────────────────────────────

type Child = Node | string | null | undefined | false;
type Props = Record<string, string | boolean | undefined>;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === "class") node.className = value as string;
    else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child) node.append(child); // strings become Text nodes, never parsed as HTML
  }
  return node;
}

function $<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id) as T | null;
  if (!node) throw new Error(`Element #${id} not found`);
  return node;
}

type Shape = [string, Record<string, string>];
const ICONS: Record<string, Shape[]> = {
  "circle-check": [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M8 12.5l2.7 2.7L16 9.8" }]],
  "circle-x":     [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6" }]],
  "circle-help":  [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M9.8 9.6a2.3 2.3 0 014.4.8c0 1.5-2.2 1.9-2.2 3.3M12 16.8h.01" }]],
  alert:          [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M12 7.5v5.5M12 16.5h.01" }]],
  check:          [["path", { d: "M5 12.5l4.5 4.5L19 7.5" }]],
  x:              [["path", { d: "M6 6l12 12M18 6L6 18" }]],
  chevron:        [["path", { d: "M9 6l6 6-6 6" }]],
  copy:           [["rect", { x: "9", y: "9", width: "11", height: "11", rx: "2" }], ["path", { d: "M5 15V6a2 2 0 012-2h9" }]],
  trash:          [["path", { d: "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3" }]],
  sun:            [["circle", { cx: "12", cy: "12", r: "4" }], ["path", { d: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" }]],
  moon:           [["path", { d: "M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" }]],
};

function icon(name: string, size = 16): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const [tag, attrs] of ICONS[name] ?? []) {
    const shape = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, v);
    svg.appendChild(shape);
  }
  return svg;
}

// ─── Storage (guarded: storage can throw in private / locked-down modes) ──────

const store = {
  get(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  },
  remove(key: string): void {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  },
};

const API_KEY_STORAGE = "repolens_api_key";
const THEME_STORAGE = "repolens_theme";

// ─── Theme ────────────────────────────────────────────────────────────────────
// Applied immediately (the script is loaded in <head>) to avoid a flash.

type Theme = "light" | "dark";

function storedTheme(): Theme | null {
  const v = store.get(THEME_STORAGE);
  return v === "light" || v === "dark" ? v : null;
}

function effectiveTheme(): Theme {
  return storedTheme() ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

function applyTheme(): void {
  const t = storedTheme();
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

function renderThemeButton(): void {
  const btn = document.getElementById("theme-btn");
  if (!btn) return;
  const next: Theme = effectiveTheme() === "dark" ? "light" : "dark";
  btn.setAttribute("aria-label", `Switch to ${next} theme`);
  btn.title = `Switch to ${next} theme`;
  btn.replaceChildren(icon(next === "light" ? "sun" : "moon", 16));
}

applyTheme();

// ─── State ────────────────────────────────────────────────────────────────────

let currentIndexId: string | null = null;
let currentRepoLabel = "";
let isVerifying = false;
let claimCounter = 0;
let lastFocusBeforeDrawer: HTMLElement | null = null;

// ─── API client ───────────────────────────────────────────────────────────────

async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers as HeadersInit | undefined);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const apiKey = store.get(API_KEY_STORAGE);
  if (apiKey && !headers.has("X-API-Key")) {
    headers.set("X-API-Key", apiKey);
  }
  return fetch(path, { ...options, headers });
}

// ─── Feedback: toasts + screen-reader announcements ───────────────────────────

function showToast(message: string, type: "success" | "error" | "info" = "info"): void {
  const region = document.getElementById("toasts");
  if (!region) return;
  while (region.children.length >= 3) region.firstElementChild?.remove();
  const toast = h("div", { class: `toast toast--${type}` }, message);
  region.appendChild(toast);
  setTimeout(() => toast.remove(), type === "error" ? 6000 : 3500);
}

function announce(message: string): void {
  const node = document.getElementById("announcer");
  if (!node) return;
  node.textContent = "";
  requestAnimationFrame(() => { node.textContent = message; });
}

// ─── Health ───────────────────────────────────────────────────────────────────

let healthChecked = false;

async function checkHealth(): Promise<void> {
  const dot = document.getElementById("health-dot");
  const label = document.getElementById("health-label");

  const setState = (state: "checking" | "ok" | "error") => {
    if (dot) dot.className = `dot dot--${state}`;
    if (label) label.textContent = state === "ok" ? "connected" : state === "error" ? "offline" : "checking";
  };

  // Only show "checking" the first time, so periodic polls don't flicker or re-announce.
  if (!healthChecked) setState("checking");
  try {
    const res = await fetch("/health");
    const data: HealthResponse = await res.json();
    setState(data.status === "ok" ? "ok" : "error");
  } catch {
    setState("error");
  } finally {
    healthChecked = true;
  }
}

// ─── Repository list ──────────────────────────────────────────────────────────

function shortRepoName(url: string): string {
  let name = url || "Unknown";
  try {
    const parts = new URL(name).pathname.split("/").filter(Boolean);
    if (parts.length >= 2) name = `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
  } catch { /* not a URL: keep as is */ }
  return name;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function setListNote(listEl: HTMLElement, text: string, error = false): void {
  listEl.replaceChildren(h("li", { class: `repo-note${error ? " repo-note--error" : ""}` }, text));
}

async function loadIndexes(): Promise<void> {
  const listEl = document.getElementById("indexes-list");
  if (!listEl) return;

  setListNote(listEl, "Loading…");

  try {
    const res = await apiFetch("/indexes");
    if (res.status === 401) {
      setListNote(listEl, "Authentication required. Add an API key in Settings.", true);
      return;
    }
    if (!res.ok) {
      setListNote(listEl, `Failed to load repositories (${res.status}).`, true);
      return;
    }

    const data: IndexEntry[] = await res.json();
    if (data.length === 0) {
      setListNote(listEl, "No repositories indexed yet.");
      return;
    }
    listEl.replaceChildren(...data.map(buildRepoRow));
  } catch (err) {
    setListNote(listEl, `Error: ${err instanceof Error ? err.message : "Unknown error"}`, true);
  }
}

function buildRepoRow(idx: IndexEntry): HTMLElement {
  const chunkCount = idx.vector_count || 0;
  const isEmpty = chunkCount === 0;
  const name = shortRepoName(idx.repo_url);
  const created = idx.created_at
    ? new Date(idx.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "N/A";

  const classes = ["repo-row"];
  if (idx.index_id === currentIndexId) classes.push("repo-row--active");
  if (isEmpty) classes.push("repo-row--empty");

  const select = h("button", { type: "button", class: "repo-select" },
    h("span", { class: "repo-name", title: idx.repo_url || "" }, name),
    h("span", { class: "repo-meta" }, `${isEmpty ? "Empty (0 chunks)" : plural(chunkCount, "chunk", "chunks")} · ${created}`),
  );
  if (idx.index_id === currentIndexId) select.setAttribute("aria-current", "true");
  select.addEventListener("click", () => setActiveIndex(idx.index_id, idx.repo_url, chunkCount));

  const del = h("button", { type: "button", class: "icon-btn repo-delete", "aria-label": `Delete ${name}`, title: "Delete" }, icon("trash", 14));
  del.addEventListener("click", () => openDeleteDialog(idx.index_id, name, del));

  const row = h("li", { class: classes.join(" "), "data-index-id": idx.index_id }, select, del);
  return row;
}

function refreshActiveRows(): void {
  document.querySelectorAll<HTMLElement>("#indexes-list .repo-row").forEach(row => {
    const active = row.dataset.indexId === currentIndexId;
    row.classList.toggle("repo-row--active", active);
    const btn = row.querySelector(".repo-select");
    if (active) btn?.setAttribute("aria-current", "true");
    else btn?.removeAttribute("aria-current");
  });
}

function renderTopbar(chunkCount: number | null): void {
  const nameEl = $("current-repo-name");
  const countEl = $("chunk-count");
  if (currentIndexId) {
    nameEl.textContent = currentRepoLabel;
    nameEl.classList.remove("topbar__name--none");
  } else {
    nameEl.textContent = "None selected";
    nameEl.classList.add("topbar__name--none");
  }
  if (currentIndexId && chunkCount !== null) {
    countEl.textContent = plural(chunkCount, "chunk", "chunks");
    countEl.hidden = false;
  } else {
    countEl.hidden = true;
  }
}

function updateComposer(): void {
  const input = $<HTMLTextAreaElement>("chat-input");
  const send = $<HTMLButtonElement>("send-btn");
  const ready = currentIndexId !== null;
  input.disabled = !ready;
  input.placeholder = ready ? "Enter a specific, testable claim about this code" : "Select a repository to verify claims";
  send.disabled = !ready || isVerifying;
  updateClearButton();
}

function setActiveIndex(indexId: string, repoUrl: string, chunkCount: number): void {
  if (chunkCount === 0) {
    showToast("This index is empty (0 chunks) and can't be used. Delete it and index the repository again.", "error");
    return;
  }

  currentIndexId = indexId;
  currentRepoLabel = shortRepoName(repoUrl);
  refreshActiveRows();
  renderTopbar(chunkCount);
  updateComposer();
  closeDrawer(false);
  announce(`Repository selected: ${currentRepoLabel}, ${plural(chunkCount, "chunk", "chunks")}.`);
  showToast(`Selected ${currentRepoLabel}`, "info");
}

// ─── Delete (native <dialog>) ─────────────────────────────────────────────────

let deleteTarget: { id: string; trigger: HTMLElement } | null = null;

function openDeleteDialog(indexId: string, name: string, trigger: HTMLElement): void {
  const dialog = document.getElementById("confirm-dialog") as HTMLDialogElement | null;
  if (!dialog || typeof dialog.showModal !== "function") {
    if (confirm(`Delete ${name}? This cannot be undone.`)) void doDelete(indexId);
    return;
  }
  deleteTarget = { id: indexId, trigger };
  $("dialog-title").textContent = `Delete ${name}?`;
  $("dialog-body").textContent = "The index and all of its data will be permanently removed. This cannot be undone.";
  dialog.returnValue = "";
  dialog.showModal();
  $("dialog-cancel").focus(); // safe default
}

async function doDelete(indexId: string): Promise<void> {
  try {
    const res = await apiFetch(`/index-repository/${indexId}`, { method: "DELETE" });
    if (res.ok) {
      if (currentIndexId === indexId) {
        currentIndexId = null;
        currentRepoLabel = "";
        renderTopbar(null);
        updateComposer();
      }
      await loadIndexes();
      showToast("Repository index deleted", "info");
    } else {
      const err = await res.json();
      showToast("Delete failed: " + (err.detail || "Unknown error"), "error");
    }
  } catch {
    showToast("Error deleting index", "error");
  }
}

// ─── Indexing ─────────────────────────────────────────────────────────────────

function setIndexingState(processing: boolean, message: string, isError = false): void {
  const btn = document.getElementById("index-btn") as HTMLButtonElement | null;
  const input = document.getElementById("repo-url") as HTMLInputElement | null;
  const statusEl = document.getElementById("index-status");
  const spinner = document.getElementById("index-spinner");
  const statusText = document.getElementById("index-status-text");

  if (btn) btn.disabled = processing;
  if (input) input.disabled = processing;

  if (statusEl) {
    statusEl.className = `index-status${isError ? " index-status--error" : processing ? "" : " index-status--done"}`;
    statusEl.hidden = !message;
  }
  if (spinner) spinner.hidden = !processing;
  if (statusText) {
    if (statusText.textContent !== message && message) announce(message);
    statusText.textContent = message;
  }
}

async function pollStatus(indexId: string, repoUrl: string, retries = 0): Promise<void> {
  const MAX_RETRIES = 5;
  try {
    const res = await apiFetch(`/index-repository/${indexId}`);

    if (res.status === 401) {
      setIndexingState(false, "Authentication required: missing or invalid API key", true);
      showToast("Authentication required. Check the API key in Settings.", "error");
      return;
    }

    if (res.status === 404) {
      if (retries < MAX_RETRIES) {
        setTimeout(() => pollStatus(indexId, repoUrl, retries + 1), 2000);
        return;
      }
      setIndexingState(false, "Indexing job not found", true);
      showToast("Indexing job not found", "error");
      return;
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const errMsg = errData.detail || errData.message || `Server error (${res.status})`;
      if (retries < MAX_RETRIES) {
        setTimeout(() => pollStatus(indexId, repoUrl, retries + 1), 3000);
        return;
      }
      setIndexingState(false, `Error polling status: ${errMsg}`, true);
      showToast("Error polling indexing status", "error");
      return;
    }

    const data: IndexJobStatus = await res.json();

    if (data.status === "processing") {
      setIndexingState(true, "Indexing…");
      setTimeout(() => pollStatus(indexId, repoUrl, 0), 2500);
    } else if (data.status === "completed") {
      setIndexingState(false, "Indexing complete.");
      showToast("Repository indexed", "success");
      await loadIndexes();
      // Auto-select the new index once the list is loaded.
      const listRes = await apiFetch("/indexes");
      const allIndexes: IndexEntry[] = listRes.ok ? await listRes.json() : [];
      const entry = allIndexes.find(i => i.index_id === indexId);
      if (entry) setActiveIndex(indexId, repoUrl, entry.vector_count);
    } else if (data.status === "failed") {
      const errorDetail = data.error || "Unknown error during indexing";
      setIndexingState(false, `Failed: ${errorDetail}`, true);
      showToast(`Indexing failed: ${errorDetail}`, "error");
    } else {
      if (retries < MAX_RETRIES) {
        setTimeout(() => pollStatus(indexId, repoUrl, retries + 1), 2500);
      } else {
        setIndexingState(false, "Received an invalid status response from the server", true);
      }
    }
  } catch (err) {
    if (retries < MAX_RETRIES) {
      // Retry transient network errors.
      setTimeout(() => pollStatus(indexId, repoUrl, retries + 1), 3000);
    } else {
      const errMsg = err instanceof Error ? err.message : "Network disconnected";
      setIndexingState(false, `Polling failed: ${errMsg}`, true);
      showToast("Network error while polling status", "error");
    }
  }
}

async function startIndexing(): Promise<void> {
  const repoInput = $<HTMLInputElement>("repo-url");
  const url = repoInput.value.trim();
  if (!url) {
    showToast("Enter a GitHub repository URL", "error");
    repoInput.focus();
    return;
  }

  setIndexingState(true, "Starting…");
  try {
    const res = await apiFetch("/index-repository", {
      method: "POST",
      body: JSON.stringify({ repo_url: url }),
    });
    const data: IndexStartResponse = await res.json();
    if (!res.ok) {
      // FastAPI 422: detail is an array of {loc, msg, type}; slowapi 429 uses `error`.
      const rawDetail = (data as unknown as { detail?: unknown; error?: string }).detail
        || (data as unknown as { error?: string }).error;
      const msg = Array.isArray(rawDetail)
        ? (rawDetail as { msg: string }[]).map(d => d.msg).join(" | ")
        : (rawDetail as string | undefined) || "Failed to start indexing";
      throw new Error(msg);
    }
    void pollStatus(data.index_id, url);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    setIndexingState(false, msg, true);
    showToast(msg, "error");
  }
}

// ─── Claim entries ────────────────────────────────────────────────────────────

const EXAMPLE_CLAIMS = [
  "The auth middleware validates API keys on every protected route",
  "Database queries use parameterised statements to prevent SQL injection",
  "The rate limiter tracks requests per IP using an in-memory store",
  "All secrets are loaded from environment variables, not hardcoded",
];

function claimsEl(): HTMLElement { return $("claims"); }

function updateEmptyState(): void {
  $("empty-state").hidden = claimsEl().children.length > 0;
  updateClearButton();
}

function updateClearButton(): void {
  const clear = document.getElementById("clear-btn") as HTMLButtonElement | null;
  if (clear) clear.disabled = claimsEl().children.length === 0 || isVerifying;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

interface ClaimEntry { li: HTMLElement; head: HTMLElement; body: HTMLElement; }

function createClaimEntry(claim: string): ClaimEntry {
  claimCounter += 1;
  const time = new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const head = h("div", { class: "claim__head" },
    h("span", { class: "claim__num", "aria-hidden": "true" }, pad2(claimCounter)),
    h("h2", { class: "claim__text" }, claim),
    h("p", { class: "claim__meta" }, `${currentRepoLabel} · ${time}`),
  );
  const body = h("div", { class: "claim__body" });
  const li = h("li", { class: "claim" }, head, body);
  claimsEl().appendChild(li);
  updateEmptyState();
  li.scrollIntoView({ block: "start" });
  return { li, head, body };
}

function setPending(body: HTMLElement): () => void {
  const elapsed = h("span", { class: "elapsed", "aria-hidden": "true" }, "0s");
  body.replaceChildren(h("div", { class: "claim__pending" },
    h("span", { class: "spinner", "aria-hidden": "true" }),
    h("span", {}, "Verifying claim…"),
    elapsed,
  ));
  const started = Date.now();
  const timer = window.setInterval(() => {
    elapsed.textContent = `${Math.floor((Date.now() - started) / 1000)}s`;
  }, 1000);
  return () => window.clearInterval(timer);
}

function listBlock(items: string[]): HTMLElement {
  return h("ul", { class: "plain-list" }, ...items.map(t => h("li", {}, t)));
}

function guideColumn(title: string, items: string[]): HTMLElement {
  return h("div", { class: "guide__col" }, h("p", { class: "label" }, title), listBlock(items));
}

function renderInvalidClaim(body: HTMLElement): void {
  body.replaceChildren(h("div", { class: "notice notice--invalid", role: "alert" },
    h("span", { class: "notice__icon" }, icon("alert", 18)),
    h("div", { class: "notice__body" },
      h("p", { class: "notice__title" }, "This is not a verifiable claim"),
      h("p", { class: "notice__text" }, "RepoLens checks specific, testable statements about code. It does not explain code or answer open questions. Write the claim as a statement, not a question."),
      h("div", { class: "guide" },
        guideColumn("Verifiable", [
          "The rate limiter uses an in-memory store to track request counts",
          "JWT tokens are validated on every authenticated route",
          "Database queries are protected against SQL injection",
        ]),
        guideColumn("Not supported", [
          "Explaining code (“What does this function do?”)",
          "Summarising the codebase",
          "Open-ended questions (“How does X work?”)",
        ]),
      ),
    ),
  ));
}

function renderErrorNotice(body: HTMLElement, title: string, message: string): void {
  body.replaceChildren(h("div", { class: "notice notice--error", role: "alert" },
    h("span", { class: "notice__icon" }, icon("alert", 18)),
    h("div", { class: "notice__body" },
      h("p", { class: "notice__title" }, title),
      h("p", { class: "notice__text" }, message),
    ),
  ));
}

// ─── Report rendering ─────────────────────────────────────────────────────────

const VERDICTS: Record<string, { cls: string; label: string; icon: string }> = {
  "Likely True":  { cls: "verdict--true",      label: "Likely True",  icon: "circle-check" },
  "Likely False": { cls: "verdict--false",     label: "Likely False", icon: "circle-x" },
  "Uncertain":    { cls: "verdict--uncertain", label: "Uncertain",    icon: "circle-help" },
};

function verdictFor(report: VerificationReport): { cls: string; label: string; icon: string } {
  return VERDICTS[report.verification_status] ?? VERDICTS["Uncertain"];
}

function confidenceOf(report: VerificationReport): number {
  const n = Number(report.confidence_score);
  return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(100, n))) : 0;
}

function reportSection(title: string, count: number | null, kind = "", iconName = ""): { root: HTMLElement; content: HTMLElement } {
  const titleEl = h("h3", { class: `section__title${kind ? ` section__title--${kind}` : ""}` },
    iconName ? icon(iconName, 14) : null,
    h("span", {}, title),
    count !== null ? h("span", { class: "section__count" }, `(${count})`) : null,
  );
  const content = h("div", { class: "section__content" });
  return { root: h("section", { class: "section" }, titleEl, content), content };
}

const LANG_BY_EXT: Record<string, string> = {
  py: "python", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  ts: "typescript", tsx: "typescript", json: "json", yml: "yaml", yaml: "yaml",
  sh: "bash", bash: "bash", go: "go", rs: "rust", java: "java", rb: "ruby",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", cs: "csharp", php: "php",
  kt: "kotlin", swift: "swift", sql: "sql", html: "xml", xml: "xml", css: "css",
  md: "markdown", toml: "ini", ini: "ini",
};

function langFromPath(path: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(path);
  return m ? (LANG_BY_EXT[m[1].toLowerCase()] ?? "") : "";
}

function startLine(range: string): number | null {
  const m = /\d+/.exec(range || "");
  return m ? parseInt(m[0], 10) : null;
}

function buildCode(snippet: string, path: string, range: string): HTMLElement {
  const text = (snippet || "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const lines = text.split("\n");
  const first = startLine(range);
  const lang = langFromPath(path);

  const code = h("code", {}, text);
  const pre = h("pre", { class: "code__pre" }, code);

  if (lang && typeof hljs !== "undefined" && hljs && hljs.getLanguage(lang)) {
    code.className = `language-${lang}`;
    try { hljs.highlightElement(code); } catch { /* fall back to plain text */ }
  }

  const wrap = h("div", {
    class: `code${first === null ? " code--plain" : ""}`,
    tabindex: "0",
    role: "region",
    "aria-label": `Code from ${path}`,
  });
  if (first !== null) {
    wrap.append(h("pre", { class: "code__gutter", "aria-hidden": "true" }, lines.map((_, i) => String(first + i)).join("\n")));
  }
  wrap.append(pre);
  return wrap;
}

function buildEvidence(item: EvidenceItem, open: boolean): HTMLElement {
  const summary = h("summary", {},
    h("span", { class: "evidence__chev" }, icon("chevron", 14)),
    h("span", { class: "evidence__path", title: item.file_path }, item.file_path),
    item.line_range ? h("span", { class: "evidence__range" }, item.line_range) : null,
    item.symbol_name ? h("span", { class: "evidence__symbol", title: item.symbol_name }, item.symbol_name) : null,
  );
  const details = h("details", { class: "evidence" }, summary,
    item.relevance ? h("p", { class: "evidence__why" }, item.relevance) : null,
    buildCode(item.snippet, item.file_path, item.line_range),
  );
  if (open) details.open = true;
  return details;
}

function sentenceCase(s: string): string {
  const t = s.replace(/[_-]+/g, " ").trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Unverified";
}

function renderReport(report: VerificationReport, entry: ClaimEntry, repoLabel: string): void {
  const v = verdictFor(report);
  const score = confidenceOf(report);
  const filled = Math.round(score / 10);

  const meter = h("div", {
    class: "meter", role: "meter", "aria-label": "Confidence",
    "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(score),
    "aria-valuetext": `${score} percent`,
  });
  for (let i = 0; i < 10; i++) meter.append(h("span", { class: `meter__seg${i < filled ? " meter__seg--on" : ""}` }));

  const verdict = h("div", { class: `verdict ${v.cls}` },
    h("div", { class: "verdict__word" }, icon(v.icon, 20), h("span", {}, v.label)),
    h("div", { class: "verdict__score" }, `${score}%`, h("small", {}, "confidence")),
    meter,
  );

  const parts: HTMLElement[] = [verdict];

  const hyps = report.atomic_hypotheses ?? [];
  if (hyps.length > 0) {
    const s = reportSection("Checked hypotheses", hyps.length);
    s.content.append(h("ul", { class: "hyps" }, ...hyps.map(hy => {
      const ok = hy.status === "VERIFIED";
      return h("li", {},
        h("span", { class: "hyp__id" }, hy.hypothesis_id || ""),
        h("span", { class: "hyp__text" }, hy.statement),
        h("span", { class: `hyp__status hyp__status--${ok ? "ok" : "no"}` },
          icon(ok ? "check" : "circle-help", 13), ok ? "Verified" : sentenceCase(hy.status || "")),
      );
    })));
    parts.push(s.root);
  }

  const supporting = report.supporting_evidence ?? [];
  if (supporting.length > 0) {
    const s = reportSection("Supporting evidence", supporting.length, "true", "check");
    supporting.forEach((e, i) => s.content.append(buildEvidence(e, i === 0)));
    parts.push(s.root);
  }

  const contradicting = report.contradicting_evidence ?? [];
  if (contradicting.length > 0) {
    const s = reportSection("Contradicting evidence", contradicting.length, "false", "x");
    contradicting.forEach((e, i) => s.content.append(buildEvidence(e, i === 0)));
    parts.push(s.root);
  }

  const risks = report.potential_risks ?? [];
  if (risks.length > 0) {
    const s = reportSection("Risks", risks.length);
    s.content.append(listBlock(risks));
    parts.push(s.root);
  }

  const unknowns = report.missing_information ?? [];
  if (unknowns.length > 0) {
    const s = reportSection("Unknowns", unknowns.length);
    s.content.append(listBlock(unknowns));
    parts.push(s.root);
  }

  const tests = report.recommended_tests ?? [];
  if (tests.length > 0) {
    const s = reportSection("Recommended tests", tests.length);
    s.content.append(h("ul", { class: "plain-list" }, ...tests.map(t =>
      h("li", {}, h("span", { class: "test-type" }, t.test_type), t.description))));
    parts.push(s.root);
  }

  // Copy as Markdown, placed in the entry header.
  const label = h("span", {}, "Copy as Markdown");
  const copyBtn = h("button", { type: "button", class: "btn claim__copy" }, icon("copy", 14), label);
  copyBtn.addEventListener("click", async () => {
    const ok = await copyText(reportToMarkdown(report, entry.li.querySelector(".claim__num")?.textContent ?? "", repoLabel));
    label.textContent = ok ? "Copied" : "Copy failed";
    showToast(ok ? "Report copied as Markdown" : "Could not copy to the clipboard", ok ? "success" : "error");
    window.setTimeout(() => { label.textContent = "Copy as Markdown"; }, 2000);
  });
  entry.head.append(copyBtn);

  entry.body.replaceChildren(...parts);
  announce(`Verdict: ${v.label}, ${score} percent confidence.`);
}

// ─── Markdown export ──────────────────────────────────────────────────────────

function fence(code: string, lang: string): string {
  let n = 3;
  const runs = code.match(/`{3,}/g);
  if (runs) n = Math.max(3, ...runs.map(r => r.length + 1));
  const f = "`".repeat(n);
  return `${f}${lang}\n${code}\n${f}`;
}

function evidenceMarkdown(items: EvidenceItem[]): string {
  return items.map((e, i) => {
    const loc = [`\`${e.file_path}\``, e.line_range ? `lines ${e.line_range}` : "", e.symbol_name ? `\`${e.symbol_name}\`` : ""]
      .filter(Boolean).join(" · ");
    const code = (e.snippet || "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    return `${i + 1}. ${loc}\n${e.relevance ? `   ${e.relevance.replace(/\n+/g, " ")}\n` : ""}\n${fence(code, langFromPath(e.file_path))}`;
  }).join("\n\n");
}

function reportToMarkdown(report: VerificationReport, num: string, repoLabel: string): string {
  const v = verdictFor(report);
  const out: string[] = [];
  out.push(`## Claim ${num ? num + ": " : ""}${report.claim.replace(/\s+/g, " ").trim()}`);
  out.push(`- **Verdict:** ${v.label}\n- **Confidence:** ${confidenceOf(report)}%${repoLabel ? `\n- **Repository:** ${repoLabel}` : ""}`);

  const hyps = report.atomic_hypotheses ?? [];
  if (hyps.length) {
    out.push(`### Checked hypotheses\n` + hyps.map(x =>
      `- [${x.status === "VERIFIED" ? "x" : " "}] ${x.hypothesis_id ? x.hypothesis_id + ": " : ""}${x.statement} (${x.status === "VERIFIED" ? "Verified" : sentenceCase(x.status || "")})`).join("\n"));
  }
  const sup = report.supporting_evidence ?? [];
  if (sup.length) out.push(`### Supporting evidence\n${evidenceMarkdown(sup)}`);
  const con = report.contradicting_evidence ?? [];
  if (con.length) out.push(`### Contradicting evidence\n${evidenceMarkdown(con)}`);
  const risks = report.potential_risks ?? [];
  if (risks.length) out.push(`### Risks\n` + risks.map(r => `- ${r}`).join("\n"));
  const unknowns = report.missing_information ?? [];
  if (unknowns.length) out.push(`### Unknowns\n` + unknowns.map(r => `- ${r}`).join("\n"));
  const tests = report.recommended_tests ?? [];
  if (tests.length) out.push(`### Recommended tests\n` + tests.map(t => `- **${t.test_type}:** ${t.description}`).join("\n"));
  return out.join("\n\n") + "\n";
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  const ta = h("textarea", { "aria-hidden": "true", tabindex: "-1" });
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

// ─── Verification flow ────────────────────────────────────────────────────────

async function handleVerification(claim: string): Promise<void> {
  if (!currentIndexId || isVerifying) return;
  isVerifying = true;
  updateComposer();

  const repoLabel = currentRepoLabel;
  const entry = createClaimEntry(claim);
  const stopTimer = setPending(entry.body);
  announce("Verifying claim.");

  try {
    const res = await apiFetch("/verify", {
      method: "POST",
      body: JSON.stringify({ index_id: currentIndexId, claim }),
    });

    const data = await res.json();

    if (res.status === 422) {
      const detail = data.detail;
      const isClaimError = Array.isArray(detail) && detail.some((d: { loc?: string[] }) => d.loc?.includes("claim"));
      if (isClaimError) {
        renderInvalidClaim(entry.body);
        announce("This is not a verifiable claim.");
      } else {
        const msg = Array.isArray(detail) ? detail.map((d: { msg: string }) => d.msg).join(" | ") : String(detail);
        renderErrorNotice(entry.body, "Validation error", msg);
      }
      return;
    }

    if (!res.ok) {
      throw new Error(data.detail || "Verification failed");
    }

    renderReport(data as VerificationReport, entry, repoLabel);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    renderErrorNotice(entry.body, "Verification failed", msg);
    showToast("Verification failed", "error");
  } finally {
    stopTimer();
    isVerifying = false;
    updateComposer();
    const active = document.activeElement;
    if (!active || active === document.body) $("chat-input").focus();
  }
}

// ─── Composer ─────────────────────────────────────────────────────────────────

function autosize(): void {
  const ta = $<HTMLTextAreaElement>("chat-input");
  ta.style.height = "auto";
  ta.style.height = `${ta.scrollHeight + (ta.offsetHeight - ta.clientHeight)}px`;
}

function setupComposer(): void {
  const form = $<HTMLFormElement>("chat-form");
  const input = $<HTMLTextAreaElement>("chat-input");

  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const claim = input.value.trim();
    if (!claim || !currentIndexId) return;
    if (isVerifying) {
      showToast("Wait for the current verification to finish.", "info");
      return;
    }
    input.value = "";
    autosize();
    void handleVerification(claim);
  });

  const examples = $("examples");
  EXAMPLE_CLAIMS.forEach(text => {
    const btn = h("button", { type: "button", class: "example-btn" }, text);
    btn.addEventListener("click", () => {
      if (input.disabled) {
        showToast("Select a repository first.", "info");
        return;
      }
      input.value = text;
      autosize();
      input.focus();
    });
    examples.appendChild(h("li", {}, btn));
  });
}

// ─── Drawer (small screens) ───────────────────────────────────────────────────

const narrow = window.matchMedia("(max-width: 820px)");

function isDrawerOpen(): boolean {
  return document.getElementById("sidebar")?.classList.contains("is-open") ?? false;
}

function openDrawer(): void {
  const sidebar = $("sidebar");
  lastFocusBeforeDrawer = document.activeElement as HTMLElement | null;
  sidebar.classList.add("is-open");
  const scrim = $("scrim");
  scrim.hidden = false;
  scrim.classList.add("is-open");
  $("menu-btn").setAttribute("aria-expanded", "true");
  document.querySelector(".workspace")?.setAttribute("inert", "");
  $("sidebar-close").focus();
}

function closeDrawer(restoreFocus = true): void {
  if (!isDrawerOpen()) return;
  $("sidebar").classList.remove("is-open");
  const scrim = $("scrim");
  scrim.classList.remove("is-open");
  scrim.hidden = true;
  $("menu-btn").setAttribute("aria-expanded", "false");
  document.querySelector(".workspace")?.removeAttribute("inert");
  if (restoreFocus) (lastFocusBeforeDrawer ?? $("menu-btn")).focus();
}

function trapDrawerFocus(e: KeyboardEvent): void {
  if (e.key !== "Tab" || !isDrawerOpen() || !narrow.matches) return;
  const focusable = Array.from($("sidebar").querySelectorAll<HTMLElement>(
    "a[href], button:not(:disabled), input:not(:disabled), summary, [tabindex]:not([tabindex='-1'])",
  )).filter(n => n.offsetParent !== null);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  // Theme
  renderThemeButton();
  $("theme-btn").addEventListener("click", () => {
    const next: Theme = effectiveTheme() === "dark" ? "light" : "dark";
    store.set(THEME_STORAGE, next);
    applyTheme();
    renderThemeButton();
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderThemeButton);

  // API key
  const apiKeyInput = $<HTMLInputElement>("api-key-input");
  apiKeyInput.value = store.get(API_KEY_STORAGE) || "";
  apiKeyInput.addEventListener("change", () => {
    const val = apiKeyInput.value.trim();
    if (val) {
      store.set(API_KEY_STORAGE, val);
      showToast("API key saved", "success");
    } else {
      store.remove(API_KEY_STORAGE);
      showToast("API key removed", "info");
    }
  });

  // Add repository
  $<HTMLFormElement>("add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void startIndexing();
  });

  // Composer + examples
  setupComposer();
  updateComposer();
  renderTopbar(null);

  // Clear
  $("clear-btn").addEventListener("click", () => {
    claimsEl().replaceChildren();
    claimCounter = 0;
    updateEmptyState();
    announce("Claims cleared.");
  });

  // Delete dialog
  const dialog = $<HTMLDialogElement>("confirm-dialog");
  $("dialog-cancel").addEventListener("click", () => dialog.close("cancel"));
  $("dialog-confirm").addEventListener("click", () => dialog.close("confirm"));
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close("cancel"); });
  dialog.addEventListener("close", () => {
    const target = deleteTarget;
    deleteTarget = null;
    if (!target) return;
    if (dialog.returnValue === "confirm") {
      void doDelete(target.id).then(() => {
        ($("indexes-list").querySelector<HTMLElement>(".repo-select") ?? $("repo-url")).focus();
      });
    } else if (document.contains(target.trigger)) {
      target.trigger.focus();
    }
  });

  // Drawer
  $("menu-btn").addEventListener("click", openDrawer);
  $("sidebar-close").addEventListener("click", () => closeDrawer());
  $("scrim").addEventListener("click", () => closeDrawer());
  narrow.addEventListener("change", () => { if (!narrow.matches) closeDrawer(false); });
  document.addEventListener("keydown", trapDrawerFocus);

  // Keyboard shortcuts
  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      const input = $<HTMLTextAreaElement>("chat-input");
      if (!input.disabled) input.focus();
      else showToast("Select a repository to start verifying.", "info");
    }
    if (e.key === "Escape") {
      if (isDrawerOpen()) { closeDrawer(); return; }
      const input = document.getElementById("chat-input");
      if (input === document.activeElement) input?.blur();
    }
  });

  // Health + repositories
  void checkHealth();
  setInterval(() => void checkHealth(), 30_000);
  void loadIndexes();
  updateEmptyState();
});
