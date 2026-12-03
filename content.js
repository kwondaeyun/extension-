// 현재 웹페이지 위에 상태와 최근 자막을 작게 표시합니다.
(() => {
  const ROOT_ID = "live-voice-subtitler-overlay";
  if (document.getElementById(ROOT_ID)) return;

  const root = document.createElement("div");
  root.id = ROOT_ID;
  root.style.cssText = "all:initial;position:fixed;right:18px;bottom:18px;z-index:2147483647;font:13px/1.45 system-ui,sans-serif;color:#f8fafc;";
  const shadow = root.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      .box{max-width:340px;padding:10px 13px;border:1px solid #ffffff24;border-radius:12px;background:#111827ed;box-shadow:0 8px 28px #0005;backdrop-filter:blur(8px)}
      .state{display:flex;align-items:center;gap:7px;color:#a7f3d0;font-weight:650}
      .dot{width:7px;height:7px;border-radius:50%;background:#34d399}
      .preview{margin-top:5px;color:#e5e7eb;overflow-wrap:anywhere}
      .off .state{color:#cbd5e1}.off .dot{background:#94a3b8}
    </style>
    <div class="box off" role="status" aria-live="polite">
      <div class="state"><span class="dot"></span><span class="label">자막 대기 중</span></div>
      <div class="preview">사이드 패널에서 자막 또는 데모를 시작하세요.</div>
    </div>`;
  document.documentElement.appendChild(root);

  const box = shadow.querySelector(".box");
  const label = shadow.querySelector(".label");
  const preview = shadow.querySelector(".preview");
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === "OVERLAY_VISIBILITY") {
      root.style.display = message.visible ? "block" : "none";
    } else if (message?.type === "CAPTURE_STATE") {
      box.classList.toggle("off", !message.active);
      label.textContent = message.active ? "실시간 자막 수신 중" : "자막 대기 중";
    } else if (message?.type === "SUBTITLE_ADDED") {
      const line = message.subtitle.translatedText || message.subtitle.originalText;
      preview.textContent = line || "자막을 인식했습니다.";
    } else if (message?.type === "CAPTURE_STOPPED") {
      box.classList.add("off");
      label.textContent = "자막 대기 중";
    }
  });
})();
