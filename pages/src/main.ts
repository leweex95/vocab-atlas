import "./style.css";
import { darkTheme, recentWords, themePreference, THEME_KEY, type PracticeUpdate, type Theme } from "./experience";
import { appendVoiceSettings } from "./speech";
import { AtlasMap, b2AndBelowUnmastered, filterEntries } from "./map";
import { AtlasApi, type ProgressResponse, type UserSettings } from "./api";
import { appendSettingsForm, SAMPLING_MODES } from "./settings";
import { canonicalProgress, coveragePercent } from "./stats";
import { appendAiTranslation, appendPronunciations, appendSenseTranslations, appendWordMetadata, renderDailyCard } from "./daily";
import { renderPractice } from "./practice";
import { acknowledgeLocalDaily, exportLocal, localDaily, localDate, localProgress, localTimezone, resetLocal, saveLocalTimezone } from "./localStore";
import type { LanguagePack, PackEntry, PackIndexItem, PackManifest, ProgressStatus } from "./types";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("Application root is missing");
const appRoot = root;
const api = new AtlasApi();

const statusLabels: Record<ProgressStatus, string> = {
  unassessed: "Unassessed",
  exposed: "Exposed",
  partial: "Partial",
  mastered: "Mastered",
  needs_practice: "Needs practice",
};
const languageFlags: Record<string, string> = { en: "🇬🇧", ru: "🇷🇺" };
const activeLanguageStorageKey = "vocab-atlas:language";
let packIndex: PackIndexItem[] = [];
let pack: LanguagePack;
let atlas: AtlasMap;
let statuses: ReadonlyMap<string, ProgressStatus> = new Map();
let progressData: ProgressResponse | undefined;
let progressMessage = "";
let languageSwitchGeneration = 0;
let theme: Theme = "dark";
try { theme = themePreference(localStorage.getItem(THEME_KEY)); } catch { /* unavailable */ }
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme(): void {
  const dark = darkTheme(theme, systemTheme.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", dark ? "#111821" : "#f3f2ec");
  atlas?.setTheme(dark);
}
applyTheme();
systemTheme.addEventListener("change", applyTheme);

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}`);
  return response.json() as Promise<T>;
}

async function readPackAsset<T>(manifest: PackManifest, packRoot: string, name: string): Promise<T> {
  const asset = manifest.assets[name];
  if (!asset || asset.path.includes("..") || asset.path.startsWith("/") || !/^[0-9a-f]{64}$/.test(asset.sha256)) {
    throw new Error(`Invalid ${name} asset metadata`);
  }
  const assetUrl = new URL(asset.path, packRoot);
  if (assetUrl.origin !== new URL(packRoot).origin || !assetUrl.pathname.startsWith(new URL(packRoot).pathname)) {
    throw new Error(`Invalid ${name} asset path`);
  }
  const response = await fetch(assetUrl);
  if (!response.ok) throw new Error(`Could not load ${name}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.buffer as ArrayBuffer));
  const actual = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actual !== asset.sha256) throw new Error(`Checksum mismatch for ${name}`);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

async function loadPack(item: PackIndexItem): Promise<LanguagePack> {
  const manifestUrl = new URL(`${import.meta.env.BASE_URL}packs/${item.manifest}`, location.href).toString();
  const manifest = await fetchJson<PackManifest>(manifestUrl);
  if (manifest.schema_version !== 1 || manifest.language_id !== item.language_id) throw new Error("Unsupported or mismatched language pack");
  const packRoot = manifestUrl.slice(0, manifestUrl.lastIndexOf("/") + 1);
  const [entries, clusters] = await Promise.all([
    readPackAsset<PackEntry[]>(manifest, packRoot, "entries"),
    readPackAsset<LanguagePack["clusters"]>(manifest, packRoot, "clusters"),
  ]);
  if (entries.length !== manifest.entry_count) throw new Error("Pack entry count does not match its manifest");
  const aliases = Object.fromEntries(entries.filter((entry) => entry.canonical_id).map((entry) => [entry.id, entry.canonical_id!]));
  const canonicalEntries = entries.filter((entry) => !entry.canonical_id);
  const canonicalIds = new Set(canonicalEntries.map((entry) => entry.id));
  if (Object.values(aliases).some((id) => !canonicalIds.has(id))) throw new Error("Invalid canonical word reference");
  return { manifest, entries: canonicalEntries, clusters, aliases };
}

async function refreshProgress(): Promise<void> {
  const currentPack = pack;
  statuses = new Map();
  progressData = undefined;
  if (!api.configured) {
    try {
      progressData = localProgress(pack, localStorage);
      statuses = new Map(progressData.progress.map((record) => [record.entry_id, record.status]));
      progressMessage = "Progress is stored in this browser only.";
    } catch (error) {
      progressMessage = error instanceof Error ? error.message : "Local progress is unavailable.";
    }
    return;
  }
  try {
    const result = canonicalProgress(currentPack, await api.progress(currentPack.manifest.language_id));
    if (pack !== currentPack) return;
    const validIds = new Set(pack.entries.map((entry) => entry.id));
    const validStatuses = new Set(Object.keys(statusLabels));
    statuses = new Map(result.progress
      .filter((record) => validIds.has(record.entry_id) && validStatuses.has(record.status))
      .map((record) => [record.entry_id, record.status]));
    progressData = result;
    progressMessage = "";
  } catch (error) {
    if (pack === currentPack) progressMessage = error instanceof Error ? error.message : "Private progress is unavailable.";
  }
}

function openPanel(title: string): HTMLElement | null {
  const panel = document.querySelector<HTMLElement>("#word-detail");
  if (!panel) return null;
  panel.dispatchEvent(new Event("panelclose"));
  panel.replaceChildren();
  panel.classList.toggle("practice-panel", title === "Practice");
  const close = document.createElement("button");
  close.className = "close-detail";
  close.type = "button";
  close.setAttribute("aria-label", "Close panel");
  close.textContent = "×";
  close.onclick = () => { panel.dispatchEvent(new Event("panelclose")); panel.classList.remove("open"); };
  const heading = document.createElement("h2");
  heading.textContent = title;
  panel.append(close, heading);
  panel.classList.add("open");
  if (window.matchMedia("(max-width: 700px)").matches) {
    requestAnimationFrame(() => panel.scrollIntoView({ block: "start" }));
  }
  return panel;
}

function renderDetails(entry: PackEntry): void {
  const panel = openPanel(entry.lemma);
  if (!panel) return;
  const metadata = document.createElement("p");
  metadata.className = "detail-meta";
  metadata.textContent = `${entry.id} · ${statusLabels[statuses.get(entry.id) ?? "unassessed"]}`;
  panel.append(metadata);
  appendWordMetadata(panel, entry);
  appendPronunciations(panel, entry, pack);
  for (const sense of entry.senses) {
    const section = document.createElement("section");
    const pos = document.createElement("p");
    pos.className = "part-of-speech";
    pos.textContent = sense.pos;
    const definition = document.createElement("p");
    definition.textContent = sense.definition;
    section.append(pos, definition);
    appendSenseTranslations(section, sense.translations, sense.translation_sources);
    for (const example of sense.examples) {
      const sample = document.createElement("blockquote");
      sample.textContent = example;
      section.append(sample);
    }
    panel.append(section);
  }
  const forms = document.createElement("p");
  forms.className = "detail-meta";
  forms.textContent = entry.forms.length ? `Forms: ${entry.forms.join(", ")}` : "No forms recorded";
  panel.append(forms);
  appendAiTranslation(panel, entry, pack.manifest.language_id, api);
  const selectedPack = pack;
  const neighborsButton = document.createElement("button");
  neighborsButton.type = "button";
  neighborsButton.className = "voice-button";
  neighborsButton.textContent = "Show nearest embedding neighbors";
  const neighborsList = document.createElement("div");
  neighborsList.className = "search-results";
  panel.append(neighborsButton, neighborsList);
  neighborsButton.onclick = async () => {
    neighborsButton.disabled = true;
    neighborsButton.textContent = "Loading neighbors...";
    try {
      if (!selectedPack.neighbors) {
        const item = packIndex.find((candidate) => candidate.language_id === selectedPack.manifest.language_id);
        if (!item) throw new Error("Language pack is not installed");
        const manifestUrl = new URL(`${import.meta.env.BASE_URL}packs/${item.manifest}`, location.href).toString();
        const packRoot = manifestUrl.slice(0, manifestUrl.lastIndexOf("/") + 1);
        selectedPack.neighbors = await readPackAsset(selectedPack.manifest, packRoot, "neighbors");
      }
      if (!panel.contains(neighborsButton)) return;
      const byId = new Map(selectedPack.entries.map((candidate) => [candidate.id, candidate]));
      const displayed = new Set([entry.id]);
      for (const id of selectedPack.neighbors?.[entry.id] ?? []) {
        const canonicalId = selectedPack.aliases?.[id] ?? id;
        const neighbor = byId.get(canonicalId);
        if (!neighbor || displayed.has(canonicalId)) continue;
        displayed.add(canonicalId);
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = neighbor.lemma;
        button.onclick = () => renderDetails(neighbor);
        neighborsList.append(button);
      }
      neighborsButton.textContent = "Nearest embedding neighbors";
    } catch {
      neighborsButton.textContent = "Could not load neighbors; retry";
      neighborsButton.disabled = false;
    }
  };
}

function renderStats(): void {
  const panel = openPanel("Learning stats");
  if (!panel) return;
  const message = document.createElement("p");
  message.className = "panel-feedback";
  message.textContent = progressData ? (api.configured ? "Evidence-backed counts for this pack." : progressMessage) : progressMessage;
  panel.append(message);
  if (!progressData) return;
  const items = [
    ["Demonstrated mastery", `${progressData.counts.mastered} / ${progressData.counts.pack_size}`],
    ["Assessed coverage", `${coveragePercent(progressData)}%`],
    ["Entries assessed", String(progressData.counts.assessed)],
    ["Words exposed", String(progressData.progress.filter((record) => record.exposure_count > 0).length)],
    ["Active observations", String(progressData.progress.reduce((sum, record) => sum + record.correct_active_count, 0))],
    ["Receptive observations", String(progressData.progress.reduce((sum, record) => sum + record.correct_passive_count, 0))],
  ];
  for (const [label, value] of items) {
    const section = document.createElement("section");
    const name = document.createElement("p");
    name.className = "part-of-speech";
    name.textContent = label;
    const count = document.createElement("p");
    count.textContent = value;
    section.append(name, count);
    panel.append(section);
  }
}

function renderPracticePanel(): void {
  const panel = openPanel("Practice");
  if (!panel) return;
  const selectedPack = pack;
  let closed = false;
  const showRecent = (update: PracticeUpdate, before = statuses) => {
    if (closed || pack !== selectedPack) return;
    const recent = recentWords(update, before, statuses, pack.aliases);
    atlas.setRecent(recent);
    const count = document.querySelector<HTMLElement>("#recent-count");
    if (count) count.textContent = recent.size ? `${recent.size} recent words · ${[...recent.values()].filter(v => v === "mastered").length} newly mastered` : "";
  };
  panel.addEventListener("panelclose", () => { closed = true; }, { once: true });
  renderPractice(panel, api, pack.manifest.language_id, pack.manifest.default_locale, async (update) => {
    const before = statuses;
    showRecent({ detected: update.detected });
    await refreshProgress();
    if (closed || pack !== selectedPack) return;
    updateMap();
    showRecent(update, before);
  }, pack, showRecent);
}

async function renderSettings(): Promise<void> {
  const panel = openPanel("Settings");
  if (!panel) return;
  const appearance = document.createElement("label");
  appearance.className = "theme-setting";
  appearance.textContent = "Appearance";
  const selector = document.createElement("select");
  for (const value of ["dark", "light", "system"]) selector.add(new Option(value[0].toUpperCase() + value.slice(1), value));
  selector.value = theme;
  selector.onchange = () => { theme = themePreference(selector.value); try { localStorage.setItem(THEME_KEY, theme); } catch { /* unavailable */ } applyTheme(); };
  appearance.append(selector);
  panel.append(appearance);
  appendVoiceSettings(panel, [pack.manifest.default_locale, ...pack.manifest.pronunciation_variants.map(v => v.locale)]);
  const message = document.createElement("p");
  message.className = "panel-feedback";
  panel.append(message);
  let settings: UserSettings = { sampling_mode: "random", timezone: "Europe/Budapest", updated_at: null };
  if (api.configured) {
    try { settings = await api.settings(pack.manifest.language_id); }
    catch (error) { message.textContent = error instanceof Error ? error.message : "Settings are unavailable."; }
  } else {
    message.textContent = "Settings and progress are stored in this browser only. Local daily selection favors common ranked words.";
    try { settings.timezone = localTimezone(localStorage, pack.manifest.language_id); }
    catch (error) { message.textContent = error instanceof Error ? error.message : "Local settings are unavailable."; }
  }
  appendSettingsForm(panel, settings, false, async (value) => {
    if (api.configured) await api.saveSettings(pack.manifest.language_id, value);
    else saveLocalTimezone(localStorage, pack.manifest.language_id, value.timezone);
  }, api.configured ? SAMPLING_MODES : SAMPLING_MODES.filter((mode) => mode.value === "random"));
  const exportButton = document.createElement("button");
  exportButton.className = "reset-button panel-action";
  exportButton.textContent = "Export my data";
  exportButton.onclick = async () => {
    try {
      const data = api.configured ? await api.export(pack.manifest.language_id) : exportLocal(localStorage, pack.manifest.language_id);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `vocab-atlas-${pack.manifest.language_id}-export.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) { message.textContent = error instanceof Error ? error.message : "Export failed."; }
  };
  const resetButton = document.createElement("button");
  resetButton.className = "reset-button panel-action danger-action";
  resetButton.textContent = "Reset this language";
  resetButton.onclick = async () => {
    if (!window.confirm(`Permanently delete progress for ${pack.manifest.display_name}?`)) return;
    try {
      if (api.configured) await api.reset(pack.manifest.language_id);
      else resetLocal(localStorage, pack.manifest.language_id);
      await refreshProgress();
      updateMap();
      message.textContent = "Language progress was reset.";
    } catch (error) { message.textContent = error instanceof Error ? error.message : "Reset failed."; }
  };
  panel.append(exportButton, resetButton);
}

async function renderDaily(): Promise<void> {
  const panel = openPanel("Daily word");
  if (!panel) return;
  const heading = panel.querySelector("h2");
  const selectedPack = pack;
  try {
    const card = api.configured ? await api.daily(selectedPack.manifest.language_id) : localDaily(selectedPack, localStorage, localDate(new Date(), localTimezone(localStorage, selectedPack.manifest.language_id)));
    const originalEntryId = card.entry.id;
    const canonicalId = selectedPack.aliases?.[originalEntryId] ?? originalEntryId;
    card.entry = selectedPack.entries.find((entry) => entry.id === canonicalId) ?? card.entry;
    if (!selectedPack.entries.some((entry) => entry.id === card.entry.id)) throw new Error("Daily card is not part of this installed pack");
    if (!selectedPack.neighbors) {
      const item = packIndex.find((candidate) => candidate.language_id === selectedPack.manifest.language_id);
      if (!item) throw new Error("Daily pack is not installed");
      const manifestUrl = new URL(`${import.meta.env.BASE_URL}packs/${item.manifest}`, location.href).toString();
      const packRoot = manifestUrl.slice(0, manifestUrl.lastIndexOf("/") + 1);
      selectedPack.neighbors = await readPackAsset(selectedPack.manifest, packRoot, "neighbors");
    }
    if (!heading || !panel.contains(heading) || !panel.classList.contains("open") || pack.manifest !== selectedPack.manifest) return;
    renderDailyCard(panel, card, selectedPack, async () => {
      if (api.configured) await api.acknowledgeDaily(selectedPack.manifest.language_id, originalEntryId);
      else acknowledgeLocalDaily(localStorage, selectedPack.manifest.language_id, card.local_date, card.entry.id, new Date());
      await refreshProgress();
      updateMap();
    });
    appendAiTranslation(panel, card.entry, selectedPack.manifest.language_id, api);
  } catch (error) {
    if (!heading || !panel.contains(heading) || !panel.classList.contains("open")) return;
    const unavailable = document.createElement("p");
    unavailable.className = "panel-feedback";
    unavailable.textContent = error instanceof Error ? error.message : "Daily card is unavailable.";
    panel.append(unavailable);
  }
}

function updateMap(): void {
  if (!atlas) return;
  const query = document.querySelector<HTMLInputElement>("#search")?.value ?? "";
  const status = document.querySelector<HTMLSelectElement>("#status-filter")?.value ?? "all";
  const clusterId = document.querySelector<HTMLSelectElement>("#cluster-filter")?.value ?? "all";
  const levels = new Set([...document.querySelectorAll<HTMLInputElement>('[name="cefr-level"]:checked')].map((input) => input.value));
  const synthetic = pack.manifest.pack_version.includes("synthetic");
  const visible = filterEntries(pack.entries, query, status, clusterId, statuses, levels, synthetic);
  const visibleClusters = clusterId === "all" ? pack.clusters : pack.clusters.filter((cluster) => cluster.id === clusterId);
  const showLabels = document.querySelector<HTMLInputElement>("#show-labels")?.checked ?? false;
  atlas.setData(visible, statuses, visibleClusters, showLabels);
  const count = document.querySelector<HTMLElement>("#result-count");
  const classifiedTotal = pack.entries.filter((entry) => Boolean(entry.cefr_level)).length;
  if (count) count.textContent = synthetic ? `${visible.length} / ${pack.entries.length} synthetic demo entries` : `${visible.length.toLocaleString()} / ${classifiedTotal.toLocaleString()} CEFR words`;
  const levelCount = document.querySelector<HTMLElement>("#cefr-count");
  if (levelCount) {
    const classified = pack.entries.filter((entry) => entry.cefr_level).length;
    const estimated = pack.entries.filter((entry) => entry.cefr_basis === "estimated").length;
    const inherited = pack.entries.filter((entry) => entry.cefr_basis === "inherited").length;
    const unclassified = pack.entries.length - classified;
    levelCount.textContent = classified ? `B2 and below, not mastered: ${b2AndBelowUnmastered(visible, statuses).toLocaleString()} · Source: ${(classified - inherited - estimated).toLocaleString()} · Inherited: ${inherited.toLocaleString()} · Estimated: ${estimated.toLocaleString()} · Unclassified: ${unclassified.toLocaleString()}` : "CEFR data unavailable";
  }
  const searchResults = document.querySelector<HTMLElement>("#search-results");
  if (searchResults) {
    searchResults.replaceChildren();
    if (query.trim() && visible.length <= 20) {
      for (const entry of visible) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = entry.lemma;
        button.onclick = () => renderDetails(entry);
        searchResults.append(button);
      }
    }
  }
}

function setClusterOptions(clusters: LanguagePack["clusters"]): void {
  const select = document.querySelector<HTMLSelectElement>("#cluster-filter");
  if (!select) return;
  select.replaceChildren(new Option("All topics", "all"));
  for (const cluster of clusters) select.add(new Option(cluster.label, cluster.id));
}

async function initialize(): Promise<void> {
  const index = await fetchJson<{ packs: PackIndexItem[] }>(`${import.meta.env.BASE_URL}packs/index.json`);
  packIndex = index.packs.filter((item) => item.language_id !== "qaa");
  // Public preview deliberately contains only synthetic data until real packs are approved.
  if (!packIndex.length) packIndex = index.packs.filter((item) => item.language_id === "qaa");
  if (!packIndex.length) throw new Error("No language packs are installed");
  let savedLanguageId: string | null = null;
  try { savedLanguageId = localStorage.getItem(activeLanguageStorageKey); } catch { /* Storage can be disabled. */ }
  const initialPack = packIndex.find((item) => item.language_id === savedLanguageId) ?? packIndex[0];
  pack = await loadPack(initialPack);
  await refreshProgress();
  appRoot.innerHTML = `
    <header class="topbar"><a class="wordmark" href="#map">VOCAB <span>ATLAS</span></a><nav aria-label="Main navigation">
      <a class="active" href="#map">Map</a><a href="#practice">Practice</a><a href="#daily">Daily</a><a href="#stats">Stats</a><a href="#settings">Settings</a>
    </nav><span id="environment-tag" class="environment-tag"></span><div id="language-picker" class="language-picker">
      <button id="language-toggle" class="language-toggle" type="button" aria-haspopup="menu" aria-expanded="false"></button>
      <div id="language-menu" class="language-menu" role="menu" hidden></div>
      <span id="language-feedback" class="language-feedback" role="status" aria-live="polite"></span>
    </div></header>
    <section class="workspace" id="map">
      <aside class="rail">
        <div class="control-group"><label for="search">Find a word</label><input id="search" type="search" autocomplete="off" placeholder="Search lemmas" /><div id="search-results" class="search-results"></div></div>
        <div class="control-group"><label for="status-filter">Progress</label><select id="status-filter"><option value="all">All statuses</option>${Object.entries(statusLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div>
        <div class="control-group"><label for="cluster-filter">Topic</label><select id="cluster-filter"></select></div>
        <fieldset class="cefr-filter"><legend>CEFR level</legend>${["A1", "A2", "B1", "B2", "C1", "C2"].map((level) => `<label><input type="checkbox" name="cefr-level" value="${level}" checked /> ${level}</label>`).join("")}</fieldset>
        <p id="cefr-count" class="result-count"></p>
        <label class="check-control"><input id="show-labels" type="checkbox" /> Cluster labels</label>
        <div class="legend" aria-label="Progress legend">${Object.entries(statusLabels).map(([value, label]) => `<div><span class="swatch ${value}"></span>${label}</div>`).join("")}<div><span class="swatch recent-detected"></span>Recently detected (unverified)</div><div><span class="swatch recent-assessed"></span>Recently assessed</div><div><span class="swatch recent-mastered"></span>Newly mastered</div></div>
        <p id="recent-count" class="result-count" role="status"></p><p id="result-count" class="result-count"></p><button id="reset-view" class="reset-button" type="button">Reset map view</button>
      </aside>
      <section class="map-workspace" aria-label="Vocabulary map"><div class="map-heading"><div><p class="eyebrow">VOCABULARY FIELD</p><h1 id="pack-title"></h1></div><p class="map-instruction">Select a point to inspect its word</p></div><div id="atlas-canvas" class="atlas-canvas"></div><aside id="word-detail" class="word-detail" aria-live="polite"></aside></section>
    </section>`;
  const languagePicker = document.querySelector<HTMLElement>("#language-picker")!;
  const languageToggle = document.querySelector<HTMLButtonElement>("#language-toggle")!;
  const languageMenu = document.querySelector<HTMLElement>("#language-menu")!;
  const closeLanguageMenu = () => {
    languageMenu.hidden = true;
    languageToggle.setAttribute("aria-expanded", "false");
  };
  const updateLanguagePicker = () => {
    const active = packIndex.find((item) => item.language_id === pack.manifest.language_id);
    if (!active) return;
    const flag = document.createElement("span");
    flag.className = "language-flag";
    flag.setAttribute("aria-hidden", "true");
    flag.textContent = languageFlags[active.language_id] ?? "🌐";
    const code = document.createElement("span");
    code.className = "language-code";
    code.textContent = active.language_id.toUpperCase();
    languageToggle.replaceChildren(flag, code);
    languageToggle.setAttribute("aria-label", `Language: ${active.display_name}`);
    languageToggle.title = `Language: ${active.display_name}`;
    languageMenu.replaceChildren();
    for (const item of packIndex) {
      const option = document.createElement("button");
      option.className = "language-option";
      option.type = "button";
      option.setAttribute("role", "menuitemradio");
      option.setAttribute("aria-checked", String(item.language_id === active.language_id));
      const optionFlag = document.createElement("span");
      optionFlag.className = "language-flag";
      optionFlag.setAttribute("aria-hidden", "true");
      optionFlag.textContent = languageFlags[item.language_id] ?? "🌐";
      const optionName = document.createElement("span");
      optionName.textContent = item.display_name;
      option.append(optionFlag, optionName);
      option.onclick = () => { closeLanguageMenu(); void switchLanguage(item); };
      languageMenu.append(option);
    }
  };
  const resetMapFilters = () => {
    document.querySelector<HTMLInputElement>("#search")!.value = "";
    document.querySelector<HTMLSelectElement>("#status-filter")!.value = "all";
    document.querySelector<HTMLSelectElement>("#cluster-filter")!.value = "all";
    document.querySelector<HTMLInputElement>("#show-labels")!.checked = false;
    document.querySelectorAll<HTMLInputElement>('[name="cefr-level"]').forEach((input) => { input.checked = true; });
  };
  const switchLanguage = async (item: PackIndexItem) => {
    const generation = ++languageSwitchGeneration;
    languageToggle.disabled = true;
    const feedback = document.querySelector<HTMLElement>("#language-feedback")!;
    feedback.textContent = "";
    try {
      const nextPack = await loadPack(item);
      if (generation !== languageSwitchGeneration) return;
      pack = nextPack;
      const recentCount = document.querySelector<HTMLElement>("#recent-count");
      if (recentCount) recentCount.textContent = "";
      try { localStorage.setItem(activeLanguageStorageKey, item.language_id); } catch { /* Selection still applies for this session. */ }
      await refreshProgress();
      if (generation !== languageSwitchGeneration) return;
      resetMapFilters();
      document.querySelector<HTMLElement>("#pack-title")!.textContent = pack.manifest.display_name;
      document.querySelector<HTMLElement>("#environment-tag")!.textContent = pack.manifest.pack_version.includes("synthetic") ? "SYNTHETIC DATA" : "";
      setClusterOptions(pack.clusters);
      const panel = document.querySelector<HTMLElement>("#word-detail");
      panel?.dispatchEvent(new Event("panelclose"));
      panel?.classList.remove("open");
      atlas.setPack(pack);
      updateLanguagePicker();
      updateMap();
    } catch (error) {
      if (generation === languageSwitchGeneration) feedback.textContent = error instanceof Error ? error.message : "Could not load language pack";
    } finally {
      if (generation === languageSwitchGeneration) languageToggle.disabled = false;
    }
  };
  languageToggle.onclick = () => {
    languageMenu.hidden = !languageMenu.hidden;
    languageToggle.setAttribute("aria-expanded", String(!languageMenu.hidden));
  };
  document.addEventListener("click", (event) => {
    if (!languagePicker.contains(event.target as Node)) closeLanguageMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeLanguageMenu();
  });
  updateLanguagePicker();
  document.querySelector<HTMLElement>("#environment-tag")!.textContent = pack.manifest.pack_version.includes("synthetic") ? "SYNTHETIC DATA" : "";
  const canvas = document.querySelector<HTMLDivElement>("#atlas-canvas")!;
  atlas = new AtlasMap(canvas, pack, entry => {
    const panel = document.querySelector<HTMLElement>("#word-detail");
    if (panel?.classList.contains("practice-panel") && panel.classList.contains("open")) {
      const count = document.querySelector<HTMLElement>("#recent-count");
      if (count) count.textContent = `${entry.lemma} · ${statusLabels[statuses.get(entry.id) ?? "unassessed"]}`;
    } else renderDetails(entry);
  });
  applyTheme();
  setClusterOptions(pack.clusters);
  document.querySelector<HTMLInputElement>("#search")?.addEventListener("input", updateMap);
  document.querySelector<HTMLSelectElement>("#status-filter")?.addEventListener("change", updateMap);
  document.querySelector<HTMLSelectElement>("#cluster-filter")?.addEventListener("change", updateMap);
  document.querySelector<HTMLInputElement>("#show-labels")?.addEventListener("change", updateMap);
  document.querySelectorAll<HTMLInputElement>('[name="cefr-level"]').forEach((input) => input.addEventListener("change", updateMap));
  document.querySelector<HTMLButtonElement>("#reset-view")?.addEventListener("click", () => atlas.resetView(canvas));
  document.querySelectorAll<HTMLAnchorElement>("nav a").forEach((link) => {
    link.addEventListener("click", (event) => {
      if (link.hash === "#stats") { event.preventDefault(); renderStats(); }
      else if (link.hash === "#daily") { event.preventDefault(); void renderDaily(); }
      else if (link.hash === "#practice") { event.preventDefault(); renderPracticePanel(); }
      else if (link.hash === "#settings") { event.preventDefault(); void renderSettings(); }
      else if (link.hash === "#map") {
        const panel = document.querySelector<HTMLElement>("#word-detail");
        panel?.dispatchEvent(new Event("panelclose"));
        panel?.classList.remove("open");
      }
    });
  });
  document.querySelector<HTMLElement>("#pack-title")!.textContent = pack.manifest.display_name;
  updateMap();
}

void initialize().catch((error: unknown) => {
  appRoot.textContent = error instanceof Error ? error.message : "Could not load Vocab Atlas";
});
