// 확장 프로그램의 캡처 수명 주기와 페이지/사이드 패널 간 메시지를 관리합니다.
let subtitleWriteQueue = Promise.resolve();
let pendingCapture;
let authorizedTabId;
let activeCaptureTabId;
let activeCaptureId;
let lastCaptureTabId;
let actionClickSequence = 0;
let captureGeneration = 0;
let sidepanelPort;
const ACTION_PERMISSION_NOTICE =
  "유튜브 영상 탭에서 브라우저 우측 상단의 확장 프로그램 아이콘을 먼저 클릭해 주세요.";
const DEFAULT_BACKGROUND_COLOR = "rgba(15, 18, 24, 0.85)";
const DEFAULT_TEXT_COLOR = "#ffffff";
const DEFAULT_OVERLAY_PREFERENCES = {
  fontSize: 20,
  backgroundColor: DEFAULT_BACKGROUND_COLOR,
  textColor: DEFAULT_TEXT_COLOR,
};
const ALLOWED_BACKGROUND_COLORS = new Set([
  DEFAULT_BACKGROUND_COLOR,
  "#000000",
  "#101a33",
  "rgba(255, 255, 255, 0.82)",
  "rgba(128, 128, 128, 0.82)",
]);
const ALLOWED_TEXT_COLORS = new Set([
  DEFAULT_TEXT_COLOR,
  "#ffff00",
  "#7dd3fc",
  "#a3e635",
  "#000000",
]);

function normalizeOverlayPreferences(
  current = {},
  updates = {},
  useDefaults = false,
) {
  const preferences = {
    ...DEFAULT_OVERLAY_PREFERENCES,
    ...current,
    ...updates,
  };
  if (!ALLOWED_BACKGROUND_COLORS.has(preferences.backgroundColor)) {
    preferences.backgroundColor = DEFAULT_BACKGROUND_COLOR;
  }
  if (!ALLOWED_TEXT_COLORS.has(preferences.textColor)) {
    preferences.textColor = DEFAULT_TEXT_COLOR;
  }
  if (useDefaults) {
    preferences.backgroundColor = DEFAULT_BACKGROUND_COLOR;
    preferences.textColor = DEFAULT_TEXT_COLOR;
  }
  preferences.fontSize = Number.isFinite(preferences.fontSize)
    ? Math.min(32, Math.max(14, preferences.fontSize))
    : 20;
  return preferences;
}

async function getStoredOverlaySettings() {
  const stored = await chrome.storage.local.get([
    "showOverlay",
    "overlayPreferences",
    "overlayColorsDefault",
  ]);
  const defaultColors = stored.overlayColorsDefault !== false;
  return {
    visible: stored.showOverlay !== false,
    defaultColors,
    preferences: normalizeOverlayPreferences(
      stored.overlayPreferences || {},
      {},
      defaultColors,
    ),
  };
}

async function getOverlayTargetTabId() {
  if (Number.isInteger(activeCaptureTabId)) return activeCaptureTabId;
  if (Number.isInteger(authorizedTabId)) return authorizedTabId;
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
    url: ["http://*/*", "https://*/*"],
  });
  return Number.isInteger(tab?.id) ? tab.id : undefined;
}

async function refreshOverlay(tabId) {
  const settings = await getStoredOverlaySettings();
  await updateOverlay(tabId, {
    type: "OVERLAY_SETTINGS",
    ...settings,
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: false })
    .catch((error) =>
      console.error("사이드 패널 동작 설정에 실패했습니다:", error),
    );
});

chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: false })
    .catch((error) =>
      console.error("사이드 패널 동작 설정에 실패했습니다:", error),
    );
});

chrome.action.onClicked.addListener((tab) => {
  if (sidepanelPort) {
    try {
      sidepanelPort.postMessage({ type: "CLOSE_PANEL" });
      return;
    } catch (error) {
      console.warn("열린 사이드 패널에 닫기 요청을 보내지 못했습니다:", error);
      sidepanelPort = undefined;
    }
  }

  const panelOpening = chrome.sidePanel.open({ windowId: tab.windowId });
  const sequence = ++actionClickSequence;
  pendingCapture = undefined;

  if (Number.isInteger(tab.id) && /^https?:\/\//i.test(tab.url || "")) {
    authorizedTabId = tab.id;
    chrome.tabCapture
      .getMediaStreamId({
        targetTabId: tab.id,
      })
      .then((streamId) => {
        if (sequence === actionClickSequence) {
          pendingCapture = { streamId, tabId: tab.id };
        }
      })
      .catch((error) => {
        console.error("탭 오디오 권한을 준비하지 못했습니다:", error);
      });
  } else {
    authorizedTabId = undefined;
  }

  panelOpening.catch((error) =>
    console.error("사이드 패널을 열지 못했습니다:", error),
  );
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "sidepanel") return;
  sidepanelPort = port;
  port.onDisconnect.addListener(stopCaptureForPanelClose);
  port.onDisconnect.addListener(() => {
    if (sidepanelPort === port) sidepanelPort = undefined;
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (
    changeInfo.status !== "complete" ||
    !/^https?:\/\//i.test(tab.url || "") ||
    (tabId !== activeCaptureTabId && tabId !== authorizedTabId)
  ) {
    return;
  }
  refreshOverlay(tabId).catch((error) =>
    console.error("페이지 이동 후 자막 창을 복원하지 못했습니다:", error),
  );
});

function stopCaptureForPanelClose() {
  const tabId = Number.isInteger(activeCaptureTabId)
    ? activeCaptureTabId
    : lastCaptureTabId;
  captureGeneration += 1;
  actionClickSequence += 1;
  pendingCapture = undefined;
  authorizedTabId = undefined;

  if (Number.isInteger(activeCaptureTabId)) {
    activeCaptureTabId = undefined;
    activeCaptureId = undefined;
    chrome.runtime
      .sendMessage({ target: "offscreen", type: "STOP_CAPTURE" })
      .catch((error) =>
        console.error("패널 종료 시 오디오 캡처를 중지하지 못했습니다:", error),
      );
  }
  if (Number.isInteger(tabId)) {
    updateOverlay(tabId, { type: "PANEL_CLOSED" });
  }
}

async function ensureOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL("offscreen.html")],
  });
  if (contexts.length === 0) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA"],
      justification: "현재 탭 오디오를 녹음하고 자막용 청크로 처리합니다.",
    });
  }
}

async function updateOverlay(tabId, message) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"],
    });
    await chrome.tabs.sendMessage(tabId, message);
  } catch {}
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "START_CAPTURE") {
    const tabId = authorizedTabId;
    if (!Number.isInteger(tabId)) {
      sendResponse({ ok: false, error: ACTION_PERMISSION_NOTICE });
      return false;
    }

    const generation = ++captureGeneration;
    const actionSequence = ++actionClickSequence;
    let capture = pendingCapture?.tabId === tabId ? pendingCapture : undefined;
    pendingCapture = undefined;
    activeCaptureTabId = tabId;
    activeCaptureId = generation;
    lastCaptureTabId = tabId;

    (async () => {
      try {
        if (!capture) {
          const streamId = await chrome.tabCapture.getMediaStreamId({
            targetTabId: tabId,
          });
          capture = { streamId, tabId };
        }
        if (
          generation !== captureGeneration ||
          actionSequence !== actionClickSequence ||
          authorizedTabId !== tabId
        ) {
          throw new Error("사이드 패널이 닫혀 오디오 캡처가 취소되었습니다.");
        }

        const showOverlay = message.showOverlay !== false;
        await chrome.storage.local.set({ showOverlay });
        const overlaySettings = await getStoredOverlaySettings();
        await updateOverlay(capture.tabId, {
          type: "OVERLAY_SETTINGS",
          ...overlaySettings,
        });
        await ensureOffscreenDocument();
        if (
          generation !== captureGeneration ||
          actionSequence !== actionClickSequence ||
          authorizedTabId !== tabId
        ) {
          throw new Error("사이드 패널이 닫혀 오디오 캡처가 취소되었습니다.");
        }
        const result = await chrome.runtime.sendMessage({
          target: "offscreen",
          type: "START_CAPTURE",
          streamId: capture.streamId,
          tabId: capture.tabId,
          captureId: generation,
          keys: message.keys,
        });
        if (!result || !result.ok)
          throw new Error(
            result?.error || "오디오 캡처를 시작하지 못했습니다.",
          );
        if (
          generation !== captureGeneration ||
          actionSequence !== actionClickSequence ||
          authorizedTabId !== tabId
        ) {
          chrome.runtime
            .sendMessage({ target: "offscreen", type: "STOP_CAPTURE" })
            .catch((error) =>
              console.error("취소된 오디오 캡처를 중지하지 못했습니다:", error),
            );
          if (activeCaptureId === generation) {
            activeCaptureTabId = undefined;
            activeCaptureId = undefined;
          }
          updateOverlay(capture.tabId, { type: "PANEL_CLOSED" });
          sendResponse({
            ok: false,
            error: "사이드 패널이 닫혀 오디오 캡처가 취소되었습니다.",
          });
          return;
        }
        updateOverlay(capture.tabId, { type: "CAPTURE_STATE", active: true });
        sendResponse({ ok: true, tabId: capture.tabId });
      } catch (error) {
        if (activeCaptureId === generation) {
          activeCaptureTabId = undefined;
          activeCaptureId = undefined;
        }
        const messageText = error.message || "캡처 시작에 실패했습니다.";
        sendResponse({ ok: false, error: messageText });
      }
    })();
    return true;
  }

  if (message.type === "STOP_CAPTURE") {
    captureGeneration += 1;
    chrome.runtime
      .sendMessage({ target: "offscreen", type: "STOP_CAPTURE" })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "SUBTITLE_RESULT") {
    (async () => {
      const subtitle = message.subtitle;
      if (!subtitle || !subtitle.id) return;
      await storeAndBroadcastSubtitle(subtitle, message.tabId);
    })().catch((error) => {
      chrome.runtime
        .sendMessage({
          type: "CAPTURE_ERROR",
          error: `자막 저장 실패: ${error.message}`,
        })
        .catch(() => {});
    });
    return false;
  }

  if (message.type === "OVERLAY_CLOSED_BY_USER") {
    chrome.storage.local
      .set({ showOverlay: false })
      .then(() => {
        if (!sidepanelPort) return;
        try {
          sidepanelPort.postMessage({ type: "OVERLAY_CLOSED_BY_USER" });
        } catch (error) {
          console.warn(
            "사이드 패널에 오버레이 닫기 상태를 전달하지 못했습니다:",
            error,
          );
        }
      })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => {
        console.error("오버레이 닫기 상태를 저장하지 못했습니다:", error);
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  if (message.type === "SET_OVERLAY_VISIBILITY") {
    (async () => {
      try {
        const visible = message.visible === true;
        await chrome.storage.local.set({ showOverlay: visible });
        const targetTabId = await getOverlayTargetTabId();
        if (Number.isInteger(targetTabId)) {
          await refreshOverlay(targetTabId);
        }
        sendResponse({ ok: true });
      } catch (error) {
        console.error("오버레이 표시 상태를 적용하지 못했습니다:", error);
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (message.type === "SET_OVERLAY_SETTINGS") {
    (async () => {
      try {
        const stored = await chrome.storage.local.get([
          "showOverlay",
          "overlayPreferences",
          "overlayColorsDefault",
        ]);
        const defaultColors =
          typeof message.defaultColors === "boolean"
            ? message.defaultColors
            : stored.overlayColorsDefault !== false;
        const preferences = normalizeOverlayPreferences(
          stored.overlayPreferences || {},
          message.preferences || {},
          defaultColors,
        );
        await chrome.storage.local.set({
          showOverlay: stored.showOverlay !== false,
          overlayPreferences: preferences,
          overlayColorsDefault: defaultColors,
        });
        const targetTabId = await getOverlayTargetTabId();
        if (Number.isInteger(targetTabId)) {
          await updateOverlay(targetTabId, {
            type: "OVERLAY_SETTINGS",
            visible: stored.showOverlay !== false,
            preferences,
            defaultColors,
          });
        }
        if (sidepanelPort) {
          try {
            sidepanelPort.postMessage({
              type: "OVERLAY_SETTINGS_UPDATED",
              preferences,
              defaultColors,
            });
          } catch (error) {
            console.warn(
              "사이드 패널에 자막 창 설정을 전달하지 못했습니다:",
              error,
            );
          }
        }
        sendResponse({ ok: true });
      } catch (error) {
        console.error("자막 창 설정을 저장하지 못했습니다:", error);
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (message.type === "CAPTURE_ERROR") {
    chrome.runtime
      .sendMessage({ type: "CAPTURE_ERROR", error: message.error })
      .catch(() => {});
    return false;
  }

  if (message.type === "CAPTURE_STOPPED") {
    if (message.captureId === activeCaptureId) {
      activeCaptureTabId = undefined;
      activeCaptureId = undefined;
    }
    chrome.runtime.sendMessage({ type: "CAPTURE_STOPPED" }).catch(() => {});
    return false;
  }

  return false;
});

async function storeAndBroadcastSubtitle(subtitle, tabId) {
  const write = subtitleWriteQueue.then(async () => {
    const { subtitles = [] } = await chrome.storage.local.get("subtitles");
    if (subtitles.some((item) => item.id === subtitle.id)) return;
    subtitle.videoSeconds = await getVideoSeconds(tabId);
    await chrome.storage.local.set({ subtitles: [...subtitles, subtitle] });
    chrome.runtime
      .sendMessage({ type: "SUBTITLE_ADDED", subtitle })
      .catch(() => {});
    if (typeof tabId === "number") {
      try {
        await chrome.tabs.sendMessage(tabId, {
          type: "SUBTITLE_ADDED",
          subtitle,
        });
      } catch {}
    }
  });
  subtitleWriteQueue = write.catch(() => {});
  return write;
}

async function getVideoSeconds(tabId) {
  if (!Number.isInteger(tabId)) return null;
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: "GET_VIDEO_TIME",
    });
    return Number.isFinite(response?.currentTime) && response.currentTime >= 0
      ? response.currentTime
      : null;
  } catch {
    return null;
  }
}
