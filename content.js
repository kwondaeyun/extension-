// Displays translated captions and keeps overlay settings across page navigation.
(() => {
  const ROOT_ID = "live-voice-subtitler-overlay";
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

  try {
    if (document.getElementById(ROOT_ID)) return;

    const root = document.createElement("div");
    root.id = ROOT_ID;
    root.style.cssText =
      "all:initial;position:fixed;display:none;bottom:48px;left:50%;transform:translateX(-50%);width:min(860px,90vw);height:80px;min-width:260px;min-height:64px;max-width:100vw;max-height:100vh;overflow:visible;z-index:2147483647;box-sizing:border-box;font-family:Pretendard,-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;";
    const shadow = root.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host{all:initial;font-family:Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}
        *{box-sizing:border-box}
        .box{position:relative;width:100%;height:100%;min-height:64px;padding:15px 18px 12px;border:1px solid transparent;border-radius:14px;background:${DEFAULT_BACKGROUND_COLOR};box-shadow:0 3px 18px rgba(0,0,0,.32);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);color:${DEFAULT_TEXT_COLOR};text-align:center;display:flex;align-items:center;justify-content:center;pointer-events:auto;transition:border-color .18s ease}
        .box:hover{border-color:rgba(255,255,255,.16)}
        .preview{width:100%;font:20px/1.5 Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:${DEFAULT_TEXT_COLOR};text-shadow:0 2px 5px rgba(0,0,0,.88);overflow-wrap:anywhere;white-space:pre-wrap}
        .toolbar{position:absolute;top:0;left:0;right:0;min-height:34px;display:flex;align-items:center;gap:4px;padding:3px 6px;border-radius:13px 13px 0 0;background:linear-gradient(rgba(0,0,0,.32),transparent);z-index:2;opacity:0;pointer-events:none;transition:opacity .18s ease}
        .box:hover .toolbar{opacity:1;pointer-events:auto}
        .drag-handle{height:28px;min-width:12px;flex:1;cursor:move;touch-action:none}
        .drag-handle:active{cursor:grabbing}
        .controls{display:flex;align-items:center;justify-content:flex-end;gap:4px}
        .control{min-width:27px;height:25px;padding:0 6px;border:1px solid #ffffff50;border-radius:7px;background:#10141ccc;color:#fff;font:12px/1 Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;cursor:pointer}
        .control:hover{background:#374151}
        .resize-handle{position:absolute;z-index:4;touch-action:none;opacity:0;transition:opacity .18s ease}
        .box:hover .resize-handle{opacity:1}
        .resize-n,.resize-s{left:10px;right:10px;height:8px;cursor:ns-resize}
        .resize-n{top:-4px}.resize-s{bottom:-4px}
        .resize-e,.resize-w{top:10px;bottom:10px;width:8px;cursor:ew-resize}
        .resize-e{right:-4px}.resize-w{left:-4px}
        .resize-nw,.resize-ne,.resize-sw,.resize-se{width:13px;height:13px}
        .resize-nw{top:-4px;left:-4px;cursor:nwse-resize}
        .resize-se{right:-4px;bottom:-4px;cursor:nwse-resize}
        .resize-ne{top:-4px;right:-4px;cursor:nesw-resize}
        .resize-sw{bottom:-4px;left:-4px;cursor:nesw-resize}
        .box:hover .resize-n,.box:hover .resize-s{background:linear-gradient(transparent 3px,rgba(255,255,255,.32) 3px,rgba(255,255,255,.32) 5px,transparent 5px)}
        .box:hover .resize-e,.box:hover .resize-w{background:linear-gradient(90deg,transparent 3px,rgba(255,255,255,.32) 3px,rgba(255,255,255,.32) 5px,transparent 5px)}
        .box:hover .resize-nw,.box:hover .resize-ne,.box:hover .resize-sw,.box:hover .resize-se{border:1px solid rgba(255,255,255,.42);border-radius:3px}
        @media (hover:none){.toolbar,.resize-handle{opacity:1}.toolbar{pointer-events:auto}}
      </style>
      <div class="box" role="status" aria-live="polite">
        <div class="preview"></div>
        <div class="toolbar">
          <div class="drag-handle" title="드래그하여 자막 창 이동" aria-label="자막 창 이동"></div>
          <div class="controls">
            <button class="control smaller" type="button" title="글자 작게" aria-label="글자 작게">가-</button>
            <button class="control larger" type="button" title="글자 크게" aria-label="글자 크게">가+</button>
            <button class="control hide" type="button" title="자막 창 숨기기" aria-label="자막 창 숨기기">✕</button>
          </div>
        </div>
        <div class="resize-handle resize-n" data-edges="n"></div>
        <div class="resize-handle resize-s" data-edges="s"></div>
        <div class="resize-handle resize-e" data-edges="e"></div>
        <div class="resize-handle resize-w" data-edges="w"></div>
        <div class="resize-handle resize-nw" data-edges="nw"></div>
        <div class="resize-handle resize-ne" data-edges="ne"></div>
        <div class="resize-handle resize-sw" data-edges="sw"></div>
        <div class="resize-handle resize-se" data-edges="se"></div>
      </div>`;
    const pageRoot = document.documentElement || document.body;
    if (!pageRoot) throw new Error("페이지 문서에 자막 창을 삽입할 위치가 없습니다.");
    pageRoot.appendChild(root);

    const box = shadow.querySelector(".box");
    const preview = shadow.querySelector(".preview");
    const dragHandle = shadow.querySelector(".drag-handle");
    const preferences = {
      width: 860,
      height: 80,
      fontSize: 20,
      backgroundColor: DEFAULT_BACKGROUND_COLOR,
      textColor: DEFAULT_TEXT_COLOR,
    };
    let overlayEnabled = true;
    let allowEmptyWindow = true;
    let dismissed = false;
    let settingsLoaded = false;
    let customPosition = false;
    let customSize = false;
    let defaultColors = true;
    let saveTimer;
    let pointerState;

    function showIfAvailable() {
      const hasCaption = Boolean(preview.textContent.trim());
      root.style.display =
        overlayEnabled &&
        !dismissed &&
        (hasCaption || allowEmptyWindow)
          ? "block"
          : "none";
    }

    function setColorStyles() {
      box.style.backgroundColor = preferences.backgroundColor;
      box.style.color = preferences.textColor;
      preview.style.color = preferences.textColor;
      preview.style.textShadow =
        preferences.textColor === "#000000"
          ? "0 1px 2px rgba(255,255,255,.55)"
          : "0 2px 4px rgba(0,0,0,.9)";
    }

    function applyPreferences(nextPreferences = {}) {
      if (Number.isFinite(nextPreferences.width)) {
        preferences.width = Math.max(
          260,
          Math.min(window.innerWidth, nextPreferences.width),
        );
        root.style.width = `${preferences.width}px`;
        customSize = true;
      }
      if (Number.isFinite(nextPreferences.height)) {
        preferences.height = Math.max(
          64,
          Math.min(window.innerHeight, nextPreferences.height),
        );
        root.style.height = `${preferences.height}px`;
        customSize = true;
      }
      if (
        Number.isFinite(nextPreferences.left) &&
        Number.isFinite(nextPreferences.top)
      ) {
        const width = preferences.width;
        const height = preferences.height;
        root.style.left = `${Math.max(
          0,
          Math.min(window.innerWidth - width, nextPreferences.left),
        )}px`;
        root.style.top = `${Math.max(
          0,
          Math.min(window.innerHeight - height, nextPreferences.top),
        )}px`;
        root.style.bottom = "auto";
        root.style.transform = "none";
        customPosition = true;
      }
      if (Number.isFinite(nextPreferences.fontSize)) {
        preferences.fontSize = Math.min(32, Math.max(14, nextPreferences.fontSize));
        preview.style.fontSize = `${preferences.fontSize}px`;
      }
      if (Object.values(BACKGROUND_COLORS).includes(nextPreferences.backgroundColor)) {
        preferences.backgroundColor = nextPreferences.backgroundColor;
      }
      if (Object.values(TEXT_COLORS).includes(nextPreferences.textColor)) {
        preferences.textColor = nextPreferences.textColor;
      }
      setColorStyles();
    }

    function getLatestStoredSubtitle(subtitles) {
      if (!Array.isArray(subtitles)) return "";
      const latest = subtitles
        .filter(
          (subtitle) =>
            typeof subtitle?.translatedText === "string" &&
            subtitle.translatedText.trim(),
        )
        .sort(
          (a, b) =>
            new Date(b.time).getTime() - new Date(a.time).getTime(),
        )[0];
      return latest?.translatedText?.trim() || "";
    }

    async function reloadStoredSettings() {
      const stored = await chrome.storage.local.get([
        "showOverlay",
        "overlayPreferences",
        "overlayColorsDefault",
        "subtitles",
      ]);
      overlayEnabled = stored.showOverlay !== false;
      defaultColors = stored.overlayColorsDefault !== false;
      const saved = stored.overlayPreferences || {};
      if (defaultColors) {
        saved.backgroundColor = DEFAULT_BACKGROUND_COLOR;
        saved.textColor = DEFAULT_TEXT_COLOR;
      }
      applyPreferences({
        ...saved,
        backgroundColor: saved.backgroundColor || DEFAULT_BACKGROUND_COLOR,
        textColor: saved.textColor || DEFAULT_TEXT_COLOR,
      });
      preview.textContent = getLatestStoredSubtitle(stored.subtitles);
      allowEmptyWindow = overlayEnabled;
      dismissed = false;
      settingsLoaded = true;
      showIfAvailable();

      const normalizedPreferences = {
        ...saved,
        fontSize: preferences.fontSize,
        backgroundColor: preferences.backgroundColor,
        textColor: preferences.textColor,
      };
      if (customSize) {
        normalizedPreferences.width = preferences.width;
        normalizedPreferences.height = preferences.height;
      }
      if (customPosition) {
        const bounds = root.getBoundingClientRect();
        normalizedPreferences.left = Math.round(bounds.left);
        normalizedPreferences.top = Math.round(bounds.top);
      }
      await chrome.storage.local.set({
        showOverlay: overlayEnabled,
        overlayPreferences: normalizedPreferences,
        overlayColorsDefault: defaultColors,
      });
    }

    function scheduleSave() {
      if (!settingsLoaded) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        const bounds = root.getBoundingClientRect();
        preferences.width = Math.round(bounds.width);
        preferences.height = Math.round(bounds.height);
        const stored = await chrome.storage.local.get("overlayPreferences");
        const savedPreferences = {
          ...(stored.overlayPreferences || {}),
          fontSize: preferences.fontSize,
          backgroundColor: preferences.backgroundColor,
          textColor: preferences.textColor,
        };
        if (customSize) {
          savedPreferences.width = preferences.width;
          savedPreferences.height = preferences.height;
        }
        if (customPosition) {
          savedPreferences.left = Math.round(bounds.left);
          savedPreferences.top = Math.round(bounds.top);
        }
        try {
          await chrome.storage.local.set({
            overlayPreferences: savedPreferences,
            overlayColorsDefault: defaultColors,
          });
        } catch (error) {
          console.warn("자막 창 설정을 저장하지 못했습니다:", error);
        }
      }, 180);
    }

    function setFrameFromBounds(bounds) {
      root.style.left = `${bounds.left}px`;
      root.style.top = `${bounds.top}px`;
      root.style.bottom = "auto";
      root.style.transform = "none";
      root.style.width = `${bounds.width}px`;
      root.style.height = `${bounds.height}px`;
      customPosition = true;
      customSize = true;
    }

    async function resetOverlayFrame(event) {
      event.preventDefault();
      root.style.left = "50%";
      root.style.top = "auto";
      root.style.bottom = "48px";
      root.style.transform = "translateX(-50%)";
      root.style.width = "min(860px, 90vw)";
      root.style.height = "80px";
      preferences.width = Math.min(860, window.innerWidth * 0.9);
      preferences.height = 80;
      customPosition = false;
      customSize = false;
      try {
        const stored = await chrome.storage.local.get("overlayPreferences");
        const savedPreferences = { ...(stored.overlayPreferences || {}) };
        delete savedPreferences.left;
        delete savedPreferences.top;
        delete savedPreferences.width;
        delete savedPreferences.height;
        await chrome.storage.local.set({ overlayPreferences: savedPreferences });
      } catch (error) {
        console.warn("자막 창 기본 크기와 위치를 저장하지 못했습니다:", error);
      }
    }

    function startPointerOperation(event, operation, edges = "") {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = root.getBoundingClientRect();
      setFrameFromBounds(bounds);
      pointerState = {
        pointerId: event.pointerId,
        operation,
        edges,
        startX: event.clientX,
        startY: event.clientY,
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height,
        right: bounds.right,
        bottom: bounds.bottom,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    }

    function updatePointerOperation(event) {
      if (!pointerState || event.pointerId !== pointerState.pointerId) return;
      const dx = event.clientX - pointerState.startX;
      const dy = event.clientY - pointerState.startY;
      if (pointerState.operation === "move") {
        const left = Math.max(
          0,
          Math.min(
            window.innerWidth - pointerState.width,
            pointerState.left + dx,
          ),
        );
        const top = Math.max(
          0,
          Math.min(
            window.innerHeight - pointerState.height,
            pointerState.top + dy,
          ),
        );
        root.style.left = `${left}px`;
        root.style.top = `${top}px`;
        return;
      }

      const edges = pointerState.edges;
      let left = pointerState.left;
      let top = pointerState.top;
      let width = pointerState.width;
      let height = pointerState.height;
      if (edges.includes("w")) {
        left = Math.max(
          0,
          Math.min(pointerState.right - 260, pointerState.left + dx),
        );
        width = pointerState.right - left;
      } else if (edges.includes("e")) {
        width = Math.max(
          260,
          Math.min(window.innerWidth - pointerState.left, pointerState.width + dx),
        );
      }
      if (edges.includes("n")) {
        top = Math.max(
          0,
          Math.min(pointerState.bottom - 64, pointerState.top + dy),
        );
        height = pointerState.bottom - top;
      } else if (edges.includes("s")) {
        height = Math.max(
          64,
          Math.min(window.innerHeight - pointerState.top, pointerState.height + dy),
        );
      }
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.width = `${width}px`;
      root.style.height = `${height}px`;
    }

    function finishPointerOperation(event) {
      if (!pointerState || event.pointerId !== pointerState.pointerId) return;
      pointerState = undefined;
      scheduleSave();
    }

    shadow.querySelector(".smaller").addEventListener("click", () => {
      preferences.fontSize = Math.max(14, preferences.fontSize - 2);
      preview.style.fontSize = `${preferences.fontSize}px`;
      scheduleSave();
    });
    shadow.querySelector(".larger").addEventListener("click", () => {
      preferences.fontSize = Math.min(32, preferences.fontSize + 2);
      preview.style.fontSize = `${preferences.fontSize}px`;
      scheduleSave();
    });
    shadow.querySelector(".hide").addEventListener("click", () => {
      dismissed = true;
      overlayEnabled = false;
      allowEmptyWindow = false;
      root.style.display = "none";
      chrome.runtime
        .sendMessage({ type: "OVERLAY_CLOSED_BY_USER" })
        .catch((error) =>
          console.warn("자막 창 닫기 상태를 전달하지 못했습니다:", error),
        );
    });
    preview.addEventListener("dblclick", resetOverlayFrame);

    dragHandle.addEventListener("pointerdown", (event) =>
      startPointerOperation(event, "move"),
    );
    dragHandle.addEventListener("pointermove", updatePointerOperation);
    dragHandle.addEventListener("pointerup", finishPointerOperation);
    dragHandle.addEventListener("pointercancel", finishPointerOperation);
    shadow.querySelectorAll(".resize-handle").forEach((handle) => {
      handle.addEventListener("pointerdown", (event) =>
        startPointerOperation(event, "resize", handle.dataset.edges),
      );
      handle.addEventListener("pointermove", updatePointerOperation);
      handle.addEventListener("pointerup", finishPointerOperation);
      handle.addEventListener("pointercancel", finishPointerOperation);
    });

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message?.type === "GET_VIDEO_TIME") {
        const video = document.querySelector("video");
        sendResponse({
          currentTime:
            video && Number.isFinite(video.currentTime)
              ? video.currentTime
              : null,
        });
        return false;
      }

      if (message?.type === "OVERLAY_SETTINGS") {
        if (typeof message.visible === "boolean") {
          overlayEnabled = message.visible;
          allowEmptyWindow = message.visible;
          if (message.visible) dismissed = false;
        }
        if (message.preferences) applyPreferences(message.preferences);
        if (typeof message.defaultColors === "boolean") {
          defaultColors = message.defaultColors;
        }
        reloadStoredSettings().catch((error) =>
          console.warn("자막 창 설정을 다시 불러오지 못했습니다:", error),
        );
      } else if (message?.type === "OVERLAY_VISIBILITY") {
        overlayEnabled = Boolean(message.visible);
        allowEmptyWindow = overlayEnabled;
        if (overlayEnabled) dismissed = false;
        showIfAvailable();
      } else if (message?.type === "OVERLAY_CLOSED_BY_USER") {
        overlayEnabled = false;
        allowEmptyWindow = false;
        dismissed = true;
        root.style.display = "none";
      } else if (
        message?.type === "PANEL_CLOSED" ||
        message?.type === "CAPTURE_STOPPED"
      ) {
        allowEmptyWindow = false;
        root.style.display = "none";
        preview.textContent = "";
      } else if (
        message?.type === "SUBTITLE_ADDED" &&
        typeof message.subtitle?.translatedText === "string" &&
        message.subtitle.translatedText.trim()
      ) {
        preview.textContent = message.subtitle.translatedText.trim();
        dismissed = false;
        showIfAvailable();
      }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (
        areaName === "local" &&
        (changes.showOverlay ||
          changes.overlayPreferences ||
          changes.overlayColorsDefault ||
          changes.subtitles)
      ) {
        reloadStoredSettings().catch((error) =>
          console.warn("저장된 자막 창 설정을 적용하지 못했습니다:", error),
        );
      }
    });

    window.addEventListener("pageshow", () => {
      reloadStoredSettings().catch((error) =>
        console.warn("페이지 복귀 시 자막 창 설정을 불러오지 못했습니다:", error),
      );
    });
    window.addEventListener("popstate", () => {
      reloadStoredSettings().catch((error) =>
        console.warn("페이지 이동 후 자막 창 설정을 불러오지 못했습니다:", error),
      );
    });
    window.addEventListener("hashchange", () => {
      reloadStoredSettings().catch((error) =>
        console.warn("페이지 이동 후 자막 창 설정을 불러오지 못했습니다:", error),
      );
    });
    document.addEventListener("yt-navigate-finish", () => {
      reloadStoredSettings().catch((error) =>
        console.warn("YouTube 페이지 이동 후 자막 창 설정을 불러오지 못했습니다:", error),
      );
    });

    reloadStoredSettings().catch((error) =>
      console.warn("자막 창 설정을 불러오지 못했습니다:", error),
    );
  } catch (error) {
    console.warn("자막 창 삽입 실패:", error);
  }
})();
