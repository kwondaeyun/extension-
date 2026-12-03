const groqInput = document.getElementById("groqKey");
const geminiInput = document.getElementById("geminiKey");
const notice = document.getElementById("notice");
const subtitleList = document.getElementById("subtitleList");
const emptyState = document.getElementById("emptyState");
const summaryOutput = document.getElementById("summaryOutput");
const statusBadge = document.getElementById("statusBadge");
let subtitles = [];
let currentSummary = "";
let demoTimers = [];
let demoTabId;

document.addEventListener("DOMContentLoaded", initialize);

async function initialize() {
  try {
    const stored = await chrome.storage.local.get(["groqApiKey", "geminiApiKey", "subtitles", "summary", "showOverlay"]);
    groqInput.value = stored.groqApiKey || "";
    geminiInput.value = stored.geminiApiKey || "";
    document.getElementById("showOverlay").checked = stored.showOverlay !== false;
    subtitles = Array.isArray(stored.subtitles) ? stored.subtitles : [];
    currentSummary = stored.summary || "";
    renderSubtitles();
    if (currentSummary) showSummary(currentSummary);
  } catch (error) {
    showNotice(`저장된 설정을 불러오지 못했습니다: ${error.message}`, "error");
  }
}

document.getElementById("settingsToggle").addEventListener("click", event => {
  const body = document.getElementById("settingsBody");
  body.hidden = !body.hidden;
  event.currentTarget.textContent = body.hidden ? "펼치기" : "접기";
  event.currentTarget.setAttribute("aria-expanded", String(!body.hidden));
});

document.getElementById("saveKeys").addEventListener("click", async () => {
  try {
    await chrome.storage.local.set({
      groqApiKey: groqInput.value.trim(),
      geminiApiKey: geminiInput.value.trim()
    });
    showNotice("API 키를 이 브라우저에 저장했습니다.", "success");
  } catch (error) {
    showNotice(`API 키 저장 실패: ${error.message}`, "error");
  }
});

document.getElementById("startButton").addEventListener("click", async () => {
  if (!groqInput.value.trim() || !geminiInput.value.trim()) {
    showNotice("실시간 자막을 시작하려면 Groq와 Gemini API 키를 입력하고 저장해 주세요.", "error");
    return;
  }
  try {
    await saveKeysSilently();
    showNotice("현재 탭의 오디오에 연결하고 있습니다...");
    const response = await chrome.runtime.sendMessage({
      type: "START_CAPTURE",
      keys: { groq: groqInput.value.trim(), gemini: geminiInput.value.trim() },
      showOverlay: document.getElementById("showOverlay").checked
    });
    if (!response?.ok) {
      showNotice(response?.error || "캡처 시작에 실패했습니다.", "error");
      return;
    }
    setCaptureState(true);
    showNotice("자막 수신을 시작했습니다.", "success");
  } catch (error) {
    showNotice(`캡처 시작 실패: ${error.message}`, "error");
  }
});

document.getElementById("stopButton").addEventListener("click", async () => {
  clearDemoTimers();
  try {
    const response = await chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
    if (!response?.ok) showNotice(response?.error || "중지 요청에 실패했습니다.", "error");
  } catch (error) {
    showNotice(`중지 요청 실패: ${error.message}`, "error");
  }
});

document.getElementById("demoButton").addEventListener("click", async () => {
  clearDemoTimers();
  let overlay;
  try {
    overlay = await chrome.runtime.sendMessage({
      type: "DEMO_OVERLAY",
      showOverlay: document.getElementById("showOverlay").checked
    });
  } catch (error) {
    showNotice(`데모 시작 실패: ${error.message}`, "error");
    return;
  }
  const overlayError = overlay?.ok ? "" : overlay?.error || "이 페이지에서는 오버레이를 표시할 수 없습니다.";
  demoTabId = overlay?.tabId;
  setCaptureState(true);
  showNotice(
    overlayError ? `데모는 계속하지만 페이지 오버레이를 표시할 수 없습니다: ${overlayError}` : "API 키 없이 데모 자막을 표시합니다.",
    overlayError ? "error" : "success"
  );

  const samples = [
    ["The key to understanding this system is how its parts work together.", "이 시스템을 이해하는 핵심은 각 부분이 어떻게 함께 작동하는지에 있습니다."],
    ["We tested the results across several different conditions.", "여러 가지 조건에서 결과를 테스트했습니다."],
    ["The main takeaway is to keep the process simple and reliable.", "가장 중요한 결론은 과정을 단순하고 안정적으로 유지하는 것입니다."]
  ];
  samples.forEach((sample, index) => {
    demoTimers.push(setTimeout(() => {
      chrome.runtime.sendMessage({ type: "DEMO_SUBTITLE", subtitle: {
        id: `demo-${Date.now()}-${index}`,
        time: new Date().toISOString(),
        originalText: sample[0],
        translatedText: sample[1]
      }, tabId: demoTabId }).catch(error => showNotice(`데모 자막 저장 실패: ${error.message}`, "error"));
      if (index === samples.length - 1) {
        setCaptureState(false);
        chrome.runtime.sendMessage({ type: "DEMO_FINISHED", tabId: demoTabId }).catch(() => {});
        showNotice(
          overlayError ? "데모가 끝났습니다. 기록은 패널에서 확인할 수 있습니다." : "데모가 끝났습니다. 기록과 페이지 오버레이를 확인해 보세요.",
          overlayError ? "error" : "success"
        );
      }
    }, index * 1900));
  });
});

document.getElementById("showOriginal").addEventListener("change", event => {
  subtitleList.classList.toggle("show-original", event.target.checked);
});

document.getElementById("showOverlay").addEventListener("change", async event => {
  try {
    await chrome.storage.local.set({ showOverlay: event.target.checked });
    await chrome.runtime.sendMessage({ type: "SET_OVERLAY_VISIBILITY", visible: event.target.checked });
  } catch (error) {
    showNotice(`오버레이 설정 적용 실패: ${error.message}`, "error");
  }
});

document.getElementById("summaryButton").addEventListener("click", summarizeConversation);
document.getElementById("exportTxt").addEventListener("click", () => downloadTranscript("txt"));
document.getElementById("exportMd").addEventListener("click", () => downloadTranscript("md"));
document.getElementById("copyButton").addEventListener("click", copyTranscript);

chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "SUBTITLE_ADDED") addSubtitle(message.subtitle);
  if (message?.type === "CAPTURE_ERROR") showNotice(message.error || "캡처 중 오류가 발생했습니다.", "error");
  if (message?.type === "CAPTURE_STOPPED") {
    setCaptureState(false);
    showNotice("자막 캡처를 중지했습니다.");
  }
});

async function saveKeysSilently() {
  await chrome.storage.local.set({
    groqApiKey: groqInput.value.trim(),
    geminiApiKey: geminiInput.value.trim()
  });
}

function addSubtitle(subtitle) {
  if (!subtitle || subtitles.some(item => item.id === subtitle.id)) return;
  subtitles.push(subtitle);
  renderSubtitles();
}

function renderSubtitles() {
  const showOriginal = document.getElementById("showOriginal").checked;
  subtitleList.replaceChildren();
  subtitleList.classList.toggle("show-original", showOriginal);
  document.getElementById("subtitleCount").textContent = String(subtitles.length);
  if (!subtitles.length) {
    subtitleList.appendChild(emptyState);
    return;
  }
  for (const subtitle of subtitles) {
    const card = document.createElement("article");
    card.className = "subtitle";
    const time = document.createElement("div");
    time.className = "subtitle-time";
    time.textContent = formatTime(subtitle.time);
    const translated = document.createElement("div");
    translated.className = "translated";
    translated.textContent = subtitle.translatedText || "번역 결과를 확인할 수 없습니다.";
    const original = document.createElement("div");
    original.className = "original";
    original.textContent = subtitle.originalText || "";
    card.append(time, translated, original);
    card.addEventListener("click", () => {
      document.getElementById("showOriginal").checked = true;
      subtitleList.classList.add("show-original");
    });
    subtitleList.appendChild(card);
  }
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function setCaptureState(active) {
  document.getElementById("startButton").disabled = active;
  document.getElementById("stopButton").disabled = !active;
  statusBadge.textContent = active ? "수신 중" : "대기 중";
  statusBadge.classList.toggle("active", active);
}

function showNotice(message, kind = "") {
  notice.textContent = message;
  notice.className = `notice ${kind}`;
}

function clearDemoTimers() {
  demoTimers.forEach(timer => clearTimeout(timer));
  demoTimers = [];
}

async function summarizeConversation() {
  if (!subtitles.length) {
    showNotice("요약할 자막이 없습니다. 먼저 자막을 수집해 주세요.", "error");
    return;
  }
  const apiKey = geminiInput.value.trim();
  if (!apiKey) {
    showNotice("요약하려면 Gemini API 키를 입력하고 저장해 주세요. 데모 자막은 내보내기와 복사를 이용할 수 있습니다.", "error");
    return;
  }
  const button = document.getElementById("summaryButton");
  button.disabled = true;
  button.textContent = "요약 생성 중...";
  try {
    const transcript = subtitles.map(item => item.translatedText || item.originalText).filter(Boolean).join("\n");
    const prompt = `다음은 방송/강의의 전체 대화 자막입니다. 불필요한 인사말은 제외하되, 핵심 주제, 주요 근거, 중요한 수치나 결론은 하나도 누락하지 말고 항목별로 명확하게 한국어로 요약해 주세요.\n\n${transcript}`;
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      }
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error?.message || `Gemini 요청 오류 (${response.status})`);
    const summary = result.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
    if (!summary) throw new Error("요약 결과가 비어 있습니다.");
    currentSummary = summary;
    await chrome.storage.local.set({ summary });
    showSummary(summary);
    showNotice("전체 대화 요약을 저장했습니다.", "success");
  } catch (error) {
    showNotice(`요약 실패: ${error.message}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = "✦ 전체 대화 요약하기";
  }
}

function showSummary(text) {
  summaryOutput.textContent = text;
  summaryOutput.hidden = false;
}

function buildTranscript() {
  const lines = ["Live Voice Subtitler - 대화 기록", ""];
  subtitles.forEach(item => {
    lines.push(`[${formatTime(item.time)}]`);
    lines.push(`원문: ${item.originalText || ""}`);
    lines.push(`번역: ${item.translatedText || ""}`, "");
  });
  if (currentSummary) lines.push("요약", currentSummary);
  return lines.join("\n");
}

function downloadTranscript(extension) {
  const content = extension === "md"
    ? `# 대화 기록\n\n${subtitles.map(item => `### ${formatTime(item.time)}\n\n- 원문: ${item.originalText || ""}\n- 번역: ${item.translatedText || ""}`).join("\n\n")}${currentSummary ? `\n\n# 요약\n\n${currentSummary}` : ""}`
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
