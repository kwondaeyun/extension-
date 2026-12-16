const groqInput = document.getElementById("groqKey");
const geminiInput = document.getElementById("geminiKey");
const notice = document.getElementById("notice");
const subtitleList = document.getElementById("subtitleList");
const summaryList = document.getElementById("summaryList");
const statusBadge = document.getElementById("statusBadge");
let subtitles = [];
let summaries = [];
let editingSubtitleId = null;
let editingSummaryId = null;
let panelFontSize = 14;
const DEFAULT_BACKGROUND_COLOR = "rgba(15, 18, 24, 0.82)";
const DEFAULT_TEXT_COLOR = "#ffffff";
const BACKGROUND_COLORS = {
  default: DEFAULT_BACKGROUND_COLOR,
  black: "#000000",
  navy: "#101a33",
  white: "rgba(255, 255, 255, 0.82)",
  gray: "rgba(128, 128, 128, 0.82)",
};
const TEXT_COLORS = {
  default: DEFAULT_TEXT_COLOR,
  yellow: "#ffff00",
  sky: "#7dd3fc",
  lime: "#a3e635",
  black: "#000000",
};
const sidepanelPort = chrome.runtime.connect({ name: "sidepanel" });
sidepanelPort.onMessage.addListener((message) => {
  if (message?.type === "CLOSE_PANEL") window.close();
  if (message?.type === "OVERLAY_CLOSED_BY_USER") {
    document.getElementById("showOverlay").checked = false;
  }
  if (message?.type === "OVERLAY_SETTINGS_UPDATED") {
    syncOverlayControls(message.preferences, message.defaultColors);
  }
});

document.addEventListener("DOMContentLoaded", initialize);
document.getElementById("reloadExtension").addEventListener("click", () => {
  chrome.runtime.reload();
});

async function initialize() {
  try {
    const stored = await chrome.storage.local.get([
      "groqApiKey",
      "geminiApiKey",
      "subtitles",
      "summary",
      "summaries",
      "showOverlay",
      "panelFontSize",
      "overlayPreferences",
      "overlayColorsDefault",
      "groqKey",
      "geminiKey",
      "hasOpenedBefore",
    ]);
    groqInput.value = stored.groqApiKey || stored.groqKey || "";
    geminiInput.value = stored.geminiApiKey || stored.geminiKey || "";
    const hasSavedKeys = Boolean(
      groqInput.value.trim() || geminiInput.value.trim(),
    );
    const settingsBody = document.getElementById("settingsBody");
    const settingsToggle = document.getElementById("settingsToggle");
    const showSettings = stored.hasOpenedBefore !== true && !hasSavedKeys;
    settingsBody.hidden = !showSettings;
    settingsToggle.textContent = showSettings ? "접기" : "펼치기";
    settingsToggle.setAttribute("aria-expanded", String(showSettings));
    await chrome.storage.local.set({ hasOpenedBefore: true });
    const showOverlay = stored.showOverlay !== false;
    document.getElementById("showOverlay").checked = showOverlay;
    const savedPreferences =
      stored.overlayPreferences && typeof stored.overlayPreferences === "object"
        ? stored.overlayPreferences
        : {};
    const overlayColorsDefault = stored.overlayColorsDefault !== false;
    const overlayPreferences = {
      ...savedPreferences,
      backgroundColor: overlayColorsDefault
        ? DEFAULT_BACKGROUND_COLOR
        : Object.values(BACKGROUND_COLORS).includes(
              savedPreferences.backgroundColor,
            )
          ? savedPreferences.backgroundColor
          : DEFAULT_BACKGROUND_COLOR,
      textColor: overlayColorsDefault
        ? DEFAULT_TEXT_COLOR
        : Object.values(TEXT_COLORS).includes(savedPreferences.textColor)
          ? savedPreferences.textColor
          : DEFAULT_TEXT_COLOR,
      fontSize: Number.isFinite(savedPreferences.fontSize)
        ? Math.min(32, Math.max(14, savedPreferences.fontSize))
        : 20,
    };
    syncOverlayControls(overlayPreferences, overlayColorsDefault);
    await chrome.storage.local.set({
      showOverlay,
      overlayPreferences,
      overlayColorsDefault,
    });
    const storedSubtitles = Array.isArray(stored.subtitles)
      ? stored.subtitles
      : [];
    subtitles = storedSubtitles.filter(
      (item) => !(typeof item?.id === "string" && item.id.startsWith("demo-")),
    );
    if (subtitles.length !== storedSubtitles.length) {
      await chrome.storage.local.set({ subtitles });
    }
    summaries = Array.isArray(stored.summaries)
      ? stored.summaries
          .filter((item) => item && typeof item.text === "string")
          .map((item, index) => ({
            id:
              typeof item.id === "string"
                ? item.id
                : `summary-${Date.now()}-${index}`,
            title:
              typeof item.title === "string" && item.title
                ? item.title
                : `요약 · ${formatSummaryClock(item.createdAt || Date.now())}`,
            text: item.text,
            createdAt: item.createdAt || Date.now(),
            expanded: Boolean(item.expanded),
          }))
          .sort((a, b) => getTimestamp(b.createdAt) - getTimestamp(a.createdAt))
      : [];
    if (summaries.length) {
      await chrome.storage.local.set({ summaries });
    }
    if (!summaries.length && typeof stored.summary === "string" && stored.summary) {
      summaries = [
        {
          id: createSummaryId(),
          title: `전체 요약 · ${formatSummaryClock(Date.now())}`,
          text: stored.summary,
          createdAt: Date.now(),
          expanded: true,
        },
      ];
      await chrome.storage.local.set({ summaries });
      await chrome.storage.local.remove("summary");
    }
    setPanelFontSize(stored.panelFontSize, false);
    renderSubtitles();
    renderSummaries();
  } catch (error) {
    showNotice(`저장된 설정을 불러오지 못했습니다: ${error.message}`, "error");
  }
}

document.getElementById("settingsToggle").addEventListener("click", (event) => {
  const body = document.getElementById("settingsBody");
  body.hidden = !body.hidden;
  event.currentTarget.textContent = body.hidden ? "펼치기" : "접기";
  event.currentTarget.setAttribute("aria-expanded", String(!body.hidden));
});

document.getElementById("saveKeys").addEventListener("click", async () => {
  try {
    await chrome.storage.local.set({
      groqApiKey: groqInput.value.trim(),
      geminiApiKey: geminiInput.value.trim(),
    });
    showNotice("API 키를 이 브라우저에 저장했습니다.", "success");
  } catch (error) {
    showNotice(`API 키 저장 실패: ${error.message}`, "error");
  }
});

document.getElementById("startButton").addEventListener("click", async () => {
  if (!groqInput.value.trim() || !geminiInput.value.trim()) {
    showNotice(
      "실시간 자막을 시작하려면 Groq와 Gemini API 키를 입력하고 저장해 주세요.",
      "error",
    );
    return;
  }
  try {
    await saveKeysSilently();
    setCaptureState(true, "오디오 캡처 중...");
    const response = await chrome.runtime.sendMessage({
      type: "START_CAPTURE",
      keys: { groq: groqInput.value.trim(), gemini: geminiInput.value.trim() },
      showOverlay: document.getElementById("showOverlay").checked,
    });
    if (!response?.ok) {
      setCaptureState(false, "오류");
      showNotice(response?.error || "캡처 시작에 실패했습니다.", "error");
      return;
    }
  } catch (error) {
    setCaptureState(false, "오류");
    showNotice(`캡처 시작 실패: ${error.message}`, "error");
  }
});

document.getElementById("stopButton").addEventListener("click", async () => {
  try {
    const response = await chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
    if (!response?.ok)
      showNotice(response?.error || "중지 요청에 실패했습니다.", "error");
  } catch (error) {
    showNotice(`중지 요청 실패: ${error.message}`, "error");
  }
});

document.getElementById("showOriginal").addEventListener("change", (event) => {
  subtitleList.classList.toggle("show-original", event.target.checked);
  if (editingSubtitleId !== null) renderSubtitles();
});

document
  .getElementById("panelFontDecrease")
  .addEventListener("click", () => changePanelFontSize(-1));
document
  .getElementById("panelFontIncrease")
  .addEventListener("click", () => changePanelFontSize(1));

document
  .getElementById("showOverlay")
  .addEventListener("change", async (event) => {
    try {
      await chrome.storage.local.set({ showOverlay: event.target.checked });
      const response = await chrome.runtime.sendMessage({
        type: "SET_OVERLAY_VISIBILITY",
        visible: event.target.checked,
      });
      if (!response?.ok) {
        throw new Error(response?.error || "자막 창 표시 상태를 적용하지 못했습니다.");
      }
    } catch (error) {
      showNotice(`오버레이 설정 적용 실패: ${error.message}`, "error");
    }
  });

document
  .getElementById("overlayBackgroundColor")
  .addEventListener("change", (event) => {
    document.getElementById("overlayDefaultColors").checked = false;
    updateOverlaySettings(
      { backgroundColor: BACKGROUND_COLORS[event.target.value] },
      false,
    );
  });
document
  .getElementById("overlayTextColor")
  .addEventListener("change", (event) => {
    document.getElementById("overlayDefaultColors").checked = false;
    updateOverlaySettings({ textColor: TEXT_COLORS[event.target.value] }, false);
  });
document
  .getElementById("overlayDefaultColors")
  .addEventListener("change", (event) => {
    const useDefaults = event.target.checked;
    updateOverlaySettings(
      useDefaults
        ? {
            backgroundColor: DEFAULT_BACKGROUND_COLOR,
            textColor: DEFAULT_TEXT_COLOR,
          }
        : {},
      useDefaults,
    );
  });

document
  .getElementById("summaryAllButton")
  .addEventListener("click", () => summarizeConversation("all"));
document
  .getElementById("summaryRangeButton")
  .addEventListener("click", () => summarizeConversation("range"));
document.getElementById("clearSummaryRange").addEventListener("click", () => {
  document.getElementById("summaryStart").value = "";
  document.getElementById("summaryEnd").value = "";
});
document
  .getElementById("exportTxt")
  .addEventListener("click", () => downloadTranscript("txt"));
document
  .getElementById("exportMd")
  .addEventListener("click", () => downloadTranscript("md"));
document.getElementById("copyButton").addEventListener("click", copyTranscript);

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "SUBTITLE_ADDED") {
    const translatedText =
      typeof message.subtitle?.translatedText === "string"
        ? message.subtitle.translatedText.trim()
        : "";
    if (
      translatedText &&
      translatedText !== "번역 결과를 확인할 수 없습니다."
    ) {
      showNotice("");
    }
    addSubtitle(message.subtitle);
  }
  if (message?.type === "OVERLAY_CLOSED_BY_USER") {
    document.getElementById("showOverlay").checked = false;
  }
  if (message?.type === "CAPTURE_STATUS") {
    setCaptureStatus(message.status, message.status !== "오류");
  }
  if (message?.type === "CAPTURE_ERROR") {
    setCaptureStatus("오류", false);
    showNotice(message.error || "캡처 중 오류가 발생했습니다.", "error");
  }
  if (message?.type === "CAPTURE_STOPPED") {
    setCaptureState(false, "대기 중");
    showNotice("자막 캡처를 중지했습니다.");
  }
});

async function saveKeysSilently() {
  await chrome.storage.local.set({
    groqApiKey: groqInput.value.trim(),
    geminiApiKey: geminiInput.value.trim(),
  });
}

function syncOverlayControls(preferences, defaultColors) {
  if (!preferences) return;
  const backgroundSelect = document.getElementById("overlayBackgroundColor");
  const textSelect = document.getElementById("overlayTextColor");
  backgroundSelect.value =
    Object.keys(BACKGROUND_COLORS).find(
      (key) => BACKGROUND_COLORS[key] === preferences.backgroundColor,
    ) || "default";
  textSelect.value =
    Object.keys(TEXT_COLORS).find(
      (key) => TEXT_COLORS[key] === preferences.textColor,
    ) || "default";
  if (typeof defaultColors === "boolean") {
    document.getElementById("overlayDefaultColors").checked = defaultColors;
  }
}

async function updateOverlaySettings(changes, defaultColors) {
  try {
    const stored = await chrome.storage.local.get("overlayPreferences");
    const current =
      stored.overlayPreferences && typeof stored.overlayPreferences === "object"
        ? stored.overlayPreferences
        : {};
    const preferences = {
      ...current,
      backgroundColor: Object.values(BACKGROUND_COLORS).includes(
        changes.backgroundColor,
      )
        ? changes.backgroundColor
        : current.backgroundColor || DEFAULT_BACKGROUND_COLOR,
      textColor: Object.values(TEXT_COLORS).includes(changes.textColor)
        ? changes.textColor
        : current.textColor || DEFAULT_TEXT_COLOR,
    };
    await chrome.storage.local.set({
      overlayPreferences: preferences,
      overlayColorsDefault: defaultColors,
    });
    const response = await chrome.runtime.sendMessage({
      type: "SET_OVERLAY_SETTINGS",
      preferences,
      defaultColors,
    });
    if (!response?.ok) {
      throw new Error(response?.error || "자막 창 설정을 적용하지 못했습니다.");
    }
    syncOverlayControls(preferences, defaultColors);
  } catch (error) {
    showNotice(`자막 창 설정 적용 실패: ${error.message}`, "error");
  }
}

function addSubtitle(subtitle) {
  if (!subtitle || subtitles.some((item) => item.id === subtitle.id)) return;
  subtitles.push(subtitle);
  renderSubtitles();
}

function renderSubtitles() {
  const showOriginal = document.getElementById("showOriginal").checked;
  subtitleList.replaceChildren();
  subtitleList.classList.toggle("show-original", showOriginal);
  document.getElementById("subtitleCount").textContent = String(
    subtitles.length,
  );
  const newestFirst = [...subtitles].sort(
    (a, b) => getTimestamp(b.time) - getTimestamp(a.time),
  );
  for (const subtitle of newestFirst) {
    const card = document.createElement("article");
    card.className = "subtitle";
    const header = document.createElement("div");
    header.className = "subtitle-header";
    const time = document.createElement("div");
    time.className = "subtitle-time";
    time.textContent = formatSubtitleTime(subtitle);
    const actions = document.createElement("div");
    actions.className = "subtitle-actions";
    const editButton = createSmallButton("✎", "edit-subtitle", "수정");
    editButton.addEventListener("click", () => {
      editingSubtitleId =
        editingSubtitleId === subtitle.id ? null : subtitle.id;
      renderSubtitles();
    });
    const deleteButton = createSmallButton("✕", "delete-subtitle", "삭제");
    deleteButton.addEventListener("click", () => deleteSubtitle(subtitle.id));
    actions.append(editButton, deleteButton);
    header.append(time, actions);

    if (editingSubtitleId === subtitle.id) {
      const editor = document.createElement("div");
      editor.className = "subtitle-editor";
      const translatedInput = document.createElement("textarea");
      translatedInput.className = "subtitle-edit-input";
      translatedInput.setAttribute("aria-label", "번역문 수정");
      translatedInput.value = subtitle.translatedText || "";
      editor.appendChild(translatedInput);

      let originalInput;
      if (showOriginal) {
        originalInput = document.createElement("textarea");
        originalInput.className = "subtitle-edit-input original-edit-input";
        originalInput.setAttribute("aria-label", "원문 수정");
        originalInput.value = subtitle.originalText || "";
        editor.appendChild(originalInput);
      }

      const editorActions = document.createElement("div");
      editorActions.className = "subtitle-editor-actions";
      const saveButton = createSmallButton("✓", "save-subtitle", "저장");
      saveButton.addEventListener("click", () =>
        updateSubtitle(subtitle.id, {
          translatedText: translatedInput.value.trim(),
          ...(originalInput ? { originalText: originalInput.value.trim() } : {}),
        }),
      );
      const cancelButton = createSmallButton("✕", "cancel-subtitle", "취소");
      cancelButton.addEventListener("click", () => {
        editingSubtitleId = null;
        renderSubtitles();
      });
      editorActions.append(saveButton, cancelButton);
      editor.appendChild(editorActions);
      card.append(header, editor);
    } else {
      const translated = document.createElement("div");
      translated.className = "translated";
      translated.textContent =
        subtitle.translatedText || "번역 결과를 확인할 수 없습니다.";
      const original = document.createElement("div");
      original.className = "original";
      original.textContent = subtitle.originalText || "";
      card.append(header, translated, original);
    }
    subtitleList.appendChild(card);
  }
}

function setPanelFontSize(value, persist) {
  const parsed = Number(value);
  panelFontSize = Number.isFinite(parsed)
    ? Math.min(18, Math.max(12, Math.round(parsed)))
    : 14;
  document.documentElement.style.setProperty(
    "--base-font-size",
    `${panelFontSize}px`,
  );
  document.getElementById("panelFontDecrease").disabled = panelFontSize <= 12;
  document.getElementById("panelFontIncrease").disabled = panelFontSize >= 18;
  if (persist) {
    chrome.storage.local
      .set({ panelFontSize })
      .catch((error) =>
        showNotice(`전체 글씨 크기 저장 실패: ${error.message}`, "error"),
      );
  }
}

function changePanelFontSize(delta) {
  const nextSize = Math.min(18, Math.max(12, panelFontSize + delta));
  if (nextSize !== panelFontSize) setPanelFontSize(nextSize, true);
}

function getTimestamp(value) {
  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function createSmallButton(label, className, title) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `subtitle-action ${className}`;
  button.textContent = label;
  button.title = title;
  button.setAttribute("aria-label", title);
  return button;
}

async function updateSubtitle(id, changes) {
  try {
    const stored = await chrome.storage.local.get("subtitles");
    const latest = Array.isArray(stored.subtitles) ? stored.subtitles : [];
    const index = latest.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("수정할 자막을 찾을 수 없습니다.");
    latest[index] = { ...latest[index], ...changes };
    await chrome.storage.local.set({ subtitles: latest });
    subtitles = latest;
    editingSubtitleId = null;
    renderSubtitles();
  } catch (error) {
    showNotice(`자막 수정 실패: ${error.message}`, "error");
  }
}

async function deleteSubtitle(id) {
  try {
    const stored = await chrome.storage.local.get("subtitles");
    const latest = Array.isArray(stored.subtitles) ? stored.subtitles : [];
    const filtered = latest.filter((item) => item.id !== id);
    if (filtered.length === latest.length) {
      throw new Error("삭제할 자막을 찾을 수 없습니다.");
    }
    await chrome.storage.local.set({ subtitles: filtered });
    subtitles = filtered;
    if (editingSubtitleId === id) editingSubtitleId = null;
    renderSubtitles();
  } catch (error) {
    showNotice(`자막 삭제 실패: ${error.message}`, "error");
  }
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
}

function formatVideoTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainder = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(remainder)}`
    : `${pad(minutes)}:${pad(remainder)}`;
}

function formatSubtitleTime(subtitle) {
  const recordingTime = formatTime(subtitle.time);
  const videoTime = formatVideoTime(subtitle.videoSeconds);
  return videoTime ? `${recordingTime} · 영상 ${videoTime}` : recordingTime;
}

function parseVideoTime(value) {
  const trimmed =
    typeof value === "string"
      ? value.replace(/\s+/g, "").replace(/^[~〜～]+|[~〜～]+$/g, "")
      : "";
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  if (
    (parts.length !== 2 && parts.length !== 3) ||
    parts.some((part) => !/^\d+$/.test(part))
  ) {
    throw new Error("시간은 분:초 또는 시:분:초 형식으로 입력해 주세요.");
  }
  const numbers = parts.map(Number);
  if (numbers.some((part) => !Number.isSafeInteger(part))) {
    throw new Error("시간은 숫자로 입력해 주세요.");
  }
  const seconds = numbers[numbers.length - 1];
  const minutes = numbers.length === 2 ? numbers[0] : numbers[1];
  const hours = numbers.length === 3 ? numbers[0] : 0;
  if (seconds > 59 || (numbers.length === 3 && minutes > 59)) {
    throw new Error("초와 분은 59 이하로 입력해 주세요.");
  }
  return hours * 3600 + minutes * 60 + seconds;
}

function setCaptureState(active, status) {
  document.getElementById("startButton").disabled = active;
  document.getElementById("stopButton").disabled = !active;
  if (status) setCaptureStatus(status, active);
}

function setCaptureStatus(status, active = true) {
  if (!status) return;
  statusBadge.textContent = status;
  statusBadge.classList.toggle("active", active);
}

function showNotice(message, kind = "") {
  notice.textContent = message;
  notice.className = `notice ${kind}`;
}

async function summarizeConversation(mode) {
  const isRangeSelected = mode === "range";
  let startSeconds = null;
  let endSeconds = null;
  if (isRangeSelected) {
    try {
      startSeconds = parseVideoTime(
        document.getElementById("summaryStart").value,
      );
      endSeconds = parseVideoTime(
        document.getElementById("summaryEnd").value,
      );
    } catch (error) {
      showNotice(error.message, "error");
      return;
    }
    if (startSeconds === null && endSeconds === null) {
      showNotice(
        "요약할 시작 시간 또는 종료 시간을 입력해 주세요. (예: 03:30)",
        "error",
      );
      return;
    }
    if (
      startSeconds !== null &&
      endSeconds !== null &&
      startSeconds > endSeconds
    ) {
      showNotice("시작 시간이 종료 시간보다 클 수 없습니다.", "error");
      return;
    }
  }

  const apiKey = geminiInput.value.trim();
  if (!apiKey) {
    showNotice("요약하려면 Gemini API 키를 입력하고 저장해 주세요.", "error");
    return;
  }

  const buttons = [
    document.getElementById("summaryAllButton"),
    document.getElementById("summaryRangeButton"),
  ];
  buttons.forEach((button) => {
    button.disabled = true;
    button.textContent = "요약 생성 중...";
  });
  try {
    let selectedSubtitles = chronologicalSubtitles();
    if (isRangeSelected) {
      selectedSubtitles = selectedSubtitles.filter(
        (item) =>
          typeof item.videoSeconds === "number" &&
          Number.isFinite(item.videoSeconds) &&
          (startSeconds === null || item.videoSeconds >= startSeconds) &&
          (endSeconds === null || item.videoSeconds <= endSeconds),
      );
      if (!selectedSubtitles.length) {
        showNotice("해당 구간에 기록된 영상 자막이 없습니다.", "error");
        return;
      }
    } else if (!selectedSubtitles.length) {
      showNotice("요약할 자막이 없습니다. 먼저 자막을 수집해 주세요.", "error");
      return;
    }

    const transcript = selectedSubtitles
      .map((item) => item.translatedText || item.originalText)
      .filter(Boolean)
      .join("\n");
    if (!transcript) {
      showNotice("요약할 자막 내용이 없습니다.", "error");
      return;
    }
    const prompt = `${isRangeSelected ? "다음은 지정된 영상 구간의 대화 자막입니다." : "다음은 방송/강의의 전체 대화 자막입니다."} 핵심 주제와 중요한 근거, 수치, 결론을 한국어로 요약해 주세요.\n\n${transcript}`;
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      },
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        result.error?.message || `Gemini 요청 오류 (${response.status})`,
      );
    const summary = result.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("")
      .trim();
    if (!summary) throw new Error("요약 결과가 비어 있습니다.");
    const now = Date.now();
    const range = isRangeSelected
      ? ` (${startSeconds === null ? "시작" : formatVideoTime(startSeconds)}~${endSeconds === null ? "끝" : formatVideoTime(endSeconds)})`
      : "";
    const newSummary = {
      id: createSummaryId(),
      title: `${isRangeSelected ? "구간 요약" : "전체 요약"}${range} · ${formatSummaryClock(now)}`,
      text: summary,
      createdAt: now,
      expanded: true,
    };
    const updatedSummaries = [newSummary, ...summaries];
    await chrome.storage.local.set({ summaries: updatedSummaries });
    summaries = updatedSummaries;
    renderSummaries();
    showNotice(
      isRangeSelected
        ? "선택한 영상 구간 요약을 기록에 추가했습니다."
        : "전체 대화 요약을 기록에 추가했습니다.",
      "success",
    );
  } catch (error) {
    showNotice(`요약 실패: ${error.message}`, "error");
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
      button.textContent =
        button.id === "summaryAllButton" ? "전체 요약" : "구간 요약";
    });
  }
}

function buildTranscript() {
  const lines = ["Live Voice Subtitler - 대화 기록", ""];
  chronologicalSubtitles().forEach((item) => {
    lines.push(`[${formatSubtitleTime(item)}]`);
    lines.push(`원문: ${item.originalText || ""}`);
    lines.push(`번역: ${item.translatedText || ""}`, "");
  });
  if (summaries.length) {
    lines.push("요약 기록");
    for (const summary of summaries) {
      lines.push("", summary.title, summary.text);
    }
  }
  return lines.join("\n");
}

function renderSummaries() {
  summaryList.replaceChildren();
  if (!summaries.length) {
    const empty = document.createElement("div");
    empty.className = "summary-empty";
    empty.textContent = "아직 저장된 요약이 없습니다.";
    summaryList.appendChild(empty);
    return;
  }

  const newestFirst = [...summaries].sort(
    (a, b) => getTimestamp(b.createdAt) - getTimestamp(a.createdAt),
  );
  for (const summary of newestFirst) {
    const card = document.createElement("article");
    card.className = "summary-item";
    const header = document.createElement("div");
    header.className = "summary-item-header";
    const title = document.createElement("div");
    title.className = "summary-title";
    title.textContent = summary.title;
    const actions = document.createElement("div");
    actions.className = "summary-actions";

    if (editingSummaryId === summary.id) {
      const saveButton = createSummaryButton("✓", "save-summary", "저장");
      saveButton.addEventListener("click", () =>
        updateSummary(summary.id, editor.value),
      );
      const cancelButton = createSummaryButton("✕", "cancel-summary", "취소");
      cancelButton.addEventListener("click", () => {
        editingSummaryId = null;
        renderSummaries();
      });
      actions.append(saveButton, cancelButton);
      header.append(title, actions);

      const editor = document.createElement("textarea");
      editor.className = "summary-edit-input";
      editor.setAttribute("aria-label", "요약 내용 수정");
      editor.value = summary.text;
      const editorWrap = document.createElement("div");
      editorWrap.className = "summary-editor";
      editorWrap.appendChild(editor);
      card.append(header, editorWrap);
      summaryList.appendChild(card);
      continue;
    }

    const expandButton = createSummaryButton(
      summary.expanded ? "▾" : "▸",
      "toggle-summary",
      "접기/펼치기",
    );
    expandButton.setAttribute("aria-expanded", String(summary.expanded));
    expandButton.addEventListener("click", () =>
      toggleSummary(summary.id),
    );
    const editButton = createSummaryButton("✎", "edit-summary", "수정");
    editButton.addEventListener("click", () => {
      editingSummaryId = summary.id;
      renderSummaries();
    });
    const deleteButton = createSummaryButton(
      "✕",
      "delete-summary",
      "삭제",
    );
    deleteButton.addEventListener("click", () => deleteSummary(summary.id));
    actions.append(expandButton, editButton, deleteButton);
    header.append(title, actions);
    card.appendChild(header);

    if (summary.expanded) {
      const body = document.createElement("div");
      body.className = "summary-body";
      body.textContent = summary.text;
      card.appendChild(body);
    }
    summaryList.appendChild(card);
  }
}

function createSummaryButton(icon, className, title) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `summary-action ${className}`;
  button.textContent = icon;
  button.title = title;
  button.setAttribute("aria-label", title);
  return button;
}

async function toggleSummary(id) {
  await persistSummaries(summaries.map((item) =>
    item.id === id ? { ...item, expanded: !item.expanded } : item,
  ), "요약 표시 상태 저장 실패");
}

async function updateSummary(id, text) {
  const trimmed = text.trim();
  if (!trimmed) {
    showNotice("요약 내용은 비워 둘 수 없습니다.", "error");
    return;
  }
  const updatedSummaries = summaries.map((item) =>
    item.id === id ? { ...item, text: trimmed } : item,
  );
  const previousEditingId = editingSummaryId;
  editingSummaryId = null;
  if (!(await persistSummaries(updatedSummaries, "요약 수정 실패"))) {
    editingSummaryId = previousEditingId;
    renderSummaries();
  }
}

async function deleteSummary(id) {
  const updatedSummaries = summaries.filter((item) => item.id !== id);
  const previousEditingId = editingSummaryId;
  if (editingSummaryId === id) editingSummaryId = null;
  if (!(await persistSummaries(updatedSummaries, "요약 삭제 실패"))) {
    editingSummaryId = previousEditingId;
    renderSummaries();
  }
}

async function persistSummaries(updatedSummaries, errorPrefix) {
  try {
    await chrome.storage.local.set({ summaries: updatedSummaries });
    summaries = updatedSummaries;
    renderSummaries();
    return true;
  } catch (error) {
    showNotice(`${errorPrefix}: ${error.message}`, "error");
    return false;
  }
}

function createSummaryId() {
  return `summary-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatSummaryClock(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function chronologicalSubtitles() {
  return [...subtitles].sort(
    (a, b) => getTimestamp(a.time) - getTimestamp(b.time),
  );
}

function downloadTranscript(extension) {
  const content =
    extension === "md"
      ? `# 대화 기록\n\n${chronologicalSubtitles().map((item) => `### ${formatSubtitleTime(item)}\n\n- 원문: ${item.originalText || ""}\n- 번역: ${item.translatedText || ""}`).join("\n\n")}${summaries.length ? `\n\n# 요약 기록\n\n${[...summaries].sort((a, b) => getTimestamp(a.createdAt) - getTimestamp(b.createdAt)).map((item) => `## ${item.title}\n\n${item.text}`).join("\n\n")}` : ""}`
      : buildTranscript();
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `live-voice-subtitles-${new Date().toISOString().slice(0, 10)}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyTranscript() {
  try {
    await navigator.clipboard.writeText(buildTranscript());
    showNotice("전체 스크립트를 클립보드에 복사했습니다.", "success");
  } catch (error) {
    showNotice(`복사 실패: ${error.message}`, "error");
  }
}
