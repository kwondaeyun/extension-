// 확장 프로그램의 캡처 수명 주기와 페이지/사이드 패널 간 메시지를 관리합니다.
let subtitleWriteQueue = Promise.resolve();

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

async function ensureOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL("offscreen.html")]
  });
  if (contexts.length === 0) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA"],
      justification: "현재 탭 오디오를 녹음하고 자막용 청크로 처리합니다."
    });
  }
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || typeof tab.id !== "number") {
    throw new Error("오디오를 캡처할 활성 탭을 찾을 수 없습니다.");
  }
  return tab;
}

async function injectOverlay(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "START_CAPTURE") {
    (async () => {
      try {
        const tab = await getActiveTab();
        await injectOverlay(tab.id);
        const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
        await ensureOffscreenDocument();
        await chrome.tabs.sendMessage(tab.id, { type: "OVERLAY_VISIBILITY", visible: message.showOverlay !== false });
        const result = await chrome.runtime.sendMessage({
          target: "offscreen",
          type: "START_CAPTURE",
          streamId,
          tabId: tab.id,
          keys: message.keys
        });
        if (!result || !result.ok) throw new Error(result?.error || "오디오 캡처를 시작하지 못했습니다.");
        await chrome.tabs.sendMessage(tab.id, { type: "CAPTURE_STATE", active: true });
        sendResponse({ ok: true, tabId: tab.id });
      } catch (error) {
        sendResponse({ ok: false, error: error.message || "캡처 시작에 실패했습니다." });
      }
    })();
    return true;
  }

  if (message.type === "STOP_CAPTURE") {
    chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_CAPTURE" })
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "DEMO_OVERLAY") {
    (async () => {
      try {
        const tab = await getActiveTab();
        await injectOverlay(tab.id);
        await chrome.tabs.sendMessage(tab.id, { type: "OVERLAY_VISIBILITY", visible: message.showOverlay !== false });
        await chrome.tabs.sendMessage(tab.id, { type: "CAPTURE_STATE", active: true });
        sendResponse({ ok: true, tabId: tab.id });
      } catch (error) {
        sendResponse({ ok: false, error: error.message || "페이지 오버레이를 표시하지 못했습니다." });
      }
    })();
    return true;
  }

  if (message.type === "SUBTITLE_RESULT") {
    (async () => {
      const subtitle = message.subtitle;
      if (!subtitle || !subtitle.id) return;
      await storeAndBroadcastSubtitle(subtitle, message.tabId);
    })().catch(error => {
      chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: `자막 저장 실패: ${error.message}` }).catch(() => {});
    });
    return false;
  }

  if (message.type === "DEMO_SUBTITLE") {
    (async () => {
      const tab = typeof message.tabId === "number" ? { id: message.tabId } : await getActiveTab();
      await storeAndBroadcastSubtitle(message.subtitle, tab.id);
    })().catch(error => {
      chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: error.message }).catch(() => {});
    });
    return false;
  }

  if (message.type === "DEMO_FINISHED") {
    const tabId = message.tabId;
    if (typeof tabId === "number") {
      chrome.tabs.sendMessage(tabId, { type: "CAPTURE_STATE", active: false }).catch(() => {});
    }
    return false;
  }

  if (message.type === "SET_OVERLAY_VISIBILITY") {
    (async () => {
      const tab = await getActiveTab();
      await injectOverlay(tab.id);
      await chrome.tabs.sendMessage(tab.id, { type: "OVERLAY_VISIBILITY", visible: message.visible === true });
    })().catch(error => {
      chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: error.message || "오버레이 설정을 적용하지 못했습니다." }).catch(() => {});
    });
    return false;
  }

  if (message.type === "CAPTURE_ERROR") {
    chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: message.error }).catch(() => {});
    return false;
  }

  if (message.type === "CAPTURE_STOPPED") {
    chrome.runtime.sendMessage({ type: "CAPTURE_STOPPED" }).catch(() => {});
    return false;
  }

  return false;
});

async function storeAndBroadcastSubtitle(subtitle, tabId) {
  const write = subtitleWriteQueue.then(async () => {
    const { subtitles = [] } = await chrome.storage.local.get("subtitles");
    if (subtitles.some(item => item.id === subtitle.id)) return;
    await chrome.storage.local.set({ subtitles: [...subtitles, subtitle] });
    chrome.runtime.sendMessage({ type: "SUBTITLE_ADDED", subtitle }).catch(() => {});
    if (typeof tabId === "number") {
      chrome.tabs.sendMessage(tabId, { type: "SUBTITLE_ADDED", subtitle }).catch(() => {});
    }
  });
  subtitleWriteQueue = write.catch(() => {});
  return write;
}
