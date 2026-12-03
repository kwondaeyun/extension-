// 탭 오디오를 계속 재생하면서 짧은 청크를 음성 인식 API로 전달합니다.
let mediaStream;
let audioContext;
let recorder;
let analyser;
let monitorTimer;
let rotateTimer;
let tabId;
let apiKeys;
let speechDetected = false;
let isStarting = false;
let captureActive = false;
let processingQueue = Promise.resolve();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target !== "offscreen") return false;

  if (message.type === "START_CAPTURE") {
    startCapture(message.streamId, message.keys, message.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === "STOP_CAPTURE") {
    stopCapture();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

async function startCapture(streamId, keys, requestedTabId) {
  if (isStarting || captureActive) {
    throw new Error("이미 자막 캡처가 실행 중입니다.");
  }
  if (!keys?.groq || !keys?.gemini) {
    throw new Error("Groq와 Gemini API 키를 저장한 뒤 자막을 시작해 주세요.");
  }

  isStarting = true;
  apiKeys = keys;
  tabId = requestedTabId;
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
      video: false
    });

    audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(mediaStream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    analyser.connect(audioContext.destination);
    if (audioContext.state === "suspended") await audioContext.resume();

    captureActive = true;
    startRecorderChunk();
    monitorTimer = setInterval(checkForSpeech, 150);
    rotateTimer = setInterval(() => {
      if (recorder?.state === "recording") recorder.stop();
    }, 2500);
  } catch (error) {
    captureActive = false;
    await releaseAudio();
    throw new Error(error.message || "탭 오디오에 접근하지 못했습니다.");
  } finally {
    isStarting = false;
  }
}

function startRecorderChunk() {
  if (!captureActive || !mediaStream) return;
  recorder = new MediaRecorder(mediaStream);
  recorder.addEventListener("dataavailable", event => {
    const hadSpeech = speechDetected;
    speechDetected = false;
    processingQueue = processingQueue.then(() => handleAudioChunk(event, hadSpeech)).catch(error => {
      chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: error.message || "오디오 청크 처리에 실패했습니다." }).catch(() => {});
    });
  });
  recorder.addEventListener("error", event => {
    chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: event.error?.message || "오디오 녹음 중 오류가 발생했습니다." }).catch(() => {});
    stopCapture();
  });
  recorder.addEventListener("stop", () => {
    if (captureActive) {
      startRecorderChunk();
    } else {
      processingQueue.finally(async () => {
        await releaseAudio();
        recorder = undefined;
        chrome.runtime.sendMessage({ type: "CAPTURE_STOPPED" }).catch(() => {});
      });
    }
  }, { once: true });
  recorder.start();
}

function checkForSpeech() {
  if (!analyser) return;
  const samples = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(samples);
  let energy = 0;
  for (const sample of samples) {
    const normalized = (sample - 128) / 128;
    energy += normalized * normalized;
  }
  const rms = Math.sqrt(energy / samples.length);
  if (rms > 0.018) speechDetected = true;
}

async function handleAudioChunk(event, hadSpeech) {
  const audioBlob = event.data;
  if (!audioBlob?.size) return;
  if (!hadSpeech) return;

  try {
    const originalText = await transcribeAudio(audioBlob);
    if (!originalText.trim()) return;
    let translatedText = "";
    try {
      translatedText = await translateText(originalText);
    } catch (error) {
      chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: `번역 실패: ${error.message}` }).catch(() => {});
    }

    chrome.runtime.sendMessage({
      type: "SUBTITLE_RESULT",
      tabId,
      subtitle: {
        id: crypto.randomUUID(),
        time: new Date().toISOString(),
        originalText,
        translatedText
      }
    }).catch(() => {});
  } catch (error) {
    chrome.runtime.sendMessage({ type: "CAPTURE_ERROR", error: `음성 인식 실패: ${error.message}` }).catch(() => {});
  }
}

async function transcribeAudio(blob) {
  const form = new FormData();
  form.append("file", blob, "audio.webm");
  form.append("model", "whisper-large-v3-turbo");
  const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKeys.groq}` },
    body: form
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || `Groq 요청 오류 (${response.status})`);
  return result.text || "";
}

async function translateText(text) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKeys.gemini)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `다음 음성 인식 결과를 자연스러운 한국어로 번역하세요. 번역문만 출력하세요.\n\n${text}` }] }]
      })
    }
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || `Gemini 요청 오류 (${response.status})`);
  const translated = result.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
  if (!translated) throw new Error("번역 결과가 비어 있습니다.");
  return translated;
}

function stopCapture() {
  if (!captureActive && !isStarting) return;
  captureActive = false;
  if (rotateTimer) clearInterval(rotateTimer);
  rotateTimer = undefined;
  if (recorder?.state === "recording") {
    recorder.stop();
  } else {
    processingQueue.finally(async () => {
      await releaseAudio();
      recorder = undefined;
      chrome.runtime.sendMessage({ type: "CAPTURE_STOPPED" }).catch(() => {});
    });
  }
}

async function releaseAudio() {
  if (monitorTimer) clearInterval(monitorTimer);
  if (rotateTimer) clearInterval(rotateTimer);
  monitorTimer = undefined;
  rotateTimer = undefined;
  analyser = undefined;
  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = undefined;
  }
  if (audioContext && audioContext.state !== "closed") {
    await audioContext.close();
  }
  audioContext = undefined;
  apiKeys = undefined;
}
