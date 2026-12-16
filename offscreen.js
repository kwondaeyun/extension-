// 탭 오디오를 계속 재생하면서 짧은 청크를 음성 인식 API로 전달합니다.
let mediaStream;
let audioContext;
let activeSegment;
let recorderStopping = false;
let analyser;
let monitorTimer;
let tabId;
let apiKeys;
let captureId;
let isStarting = false;
let captureActive = false;
let stopRequested = false;
let startSettledPromise;
let stopInProgress;
let audioSamples;
let lastVADSampleAt = 0;
let pendingSpeechDetected = false;
let pendingSpeechDurationMs = 0;
let pendingLastVoiceAt = 0;
let recentTranslations = [];
let processingQueue = Promise.resolve();
let lastTranscriptionStartedAt = 0;
const AUDIO_MONITOR_INTERVAL_MS = 50;
const SILENCE_RMS_THRESHOLD = 0.01;
const GROQ_MIN_REQUEST_INTERVAL_MS = 3100;
const MIN_SPEECH_DURATION_MS = 1000;
const VAD_SILENCE_DURATION_MS = 400;
const MAX_SEGMENT_DURATION_MS = 4500;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target !== "offscreen") return false;

  if (message.type === "START_CAPTURE") {
    startCapture(
      message.streamId,
      message.keys,
      message.tabId,
      message.captureId,
    )
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === "STOP_CAPTURE") {
    stopCapture()
      .then(() => sendResponse({ ok: true }))
      .catch((error) =>
        sendResponse({ ok: false, error: error.message || "캡처 중지에 실패했습니다." }),
      );
    return true;
  }
  return false;
});

async function startCapture(streamId, keys, requestedTabId, requestedCaptureId) {
  if (stopInProgress) await stopInProgress;
  if (isStarting || captureActive) {
    throw new Error("이미 자막 캡처가 실행 중입니다.");
  }
  if (!keys?.groq || !keys?.gemini) {
    throw new Error("Groq와 Gemini API 키를 저장한 뒤 자막을 시작해 주세요.");
  }

  isStarting = true;
  let resolveStartSettled;
  startSettledPromise = new Promise((resolve) => {
    resolveStartSettled = resolve;
  });
  stopRequested = false;
  apiKeys = keys;
  tabId = requestedTabId;
  captureId = requestedCaptureId;
  recentTranslations = [];
  resetVADState();
  sendCaptureStatus("오디오 캡처 중...");
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId },
      },
      video: false,
    });
    if (stopRequested) throw new Error("오디오 캡처 시작이 취소되었습니다.");

    audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(mediaStream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    audioSamples = new Float32Array(analyser.fftSize);
    source.connect(analyser);
    analyser.connect(audioContext.destination);
    if (audioContext.state === "suspended") await audioContext.resume();
    if (stopRequested) throw new Error("오디오 캡처 시작이 취소되었습니다.");

    captureActive = true;
    sendCaptureStatus("자막 수신 중...");
    monitorTimer = setInterval(sampleAudioLevel, AUDIO_MONITOR_INTERVAL_MS);
  } catch (error) {
    captureActive = false;
    await releaseAudio();
    if (captureId === requestedCaptureId) captureId = undefined;
    throw new Error(error.message || "탭 오디오에 접근하지 못했습니다.");
  } finally {
    isStarting = false;
    resolveStartSettled();
    startSettledPromise = undefined;
  }
}

function resetVADState() {
  activeSegment = undefined;
  recorderStopping = false;
  lastVADSampleAt = 0;
  pendingSpeechDetected = false;
  pendingSpeechDurationMs = 0;
  pendingLastVoiceAt = 0;
}

function startRecorderSegment(startedAt, initialSpeechDuration, lastVoiceAt) {
  if (!captureActive || !mediaStream || activeSegment || recorderStopping) return;

  const mediaRecorder = new MediaRecorder(mediaStream);
  let resolveStopped;
  const segment = {
    recorder: mediaRecorder,
    startedAt,
    speechDurationMs: initialSpeechDuration,
    lastVoiceAt,
    shouldTranscribe: false,
    stopped: new Promise((resolve) => {
      resolveStopped = resolve;
    }),
  };
  activeSegment = segment;
  mediaRecorder.addEventListener("dataavailable", (event) => {
    const shouldTranscribe = segment.shouldTranscribe;
    processingQueue = processingQueue
      .then(() => handleAudioChunk(event.data, shouldTranscribe))
      .catch((error) => {
        chrome.runtime
          .sendMessage({
            type: "CAPTURE_ERROR",
            error: error.message || "오디오 청크 처리에 실패했습니다.",
          })
          .catch(() => {});
      });
  });
  mediaRecorder.addEventListener("error", (event) => {
    chrome.runtime
      .sendMessage({
        type: "CAPTURE_ERROR",
        error: event.error?.message || "오디오 녹음 중 오류가 발생했습니다.",
      })
      .catch(() => {});
    stopCapture().catch((error) =>
      chrome.runtime
        .sendMessage({
          type: "CAPTURE_ERROR",
          error: error.message || "오디오 녹음을 중지하지 못했습니다.",
        })
        .catch(() => {}),
    );
  });
  mediaRecorder.addEventListener(
    "stop",
    () => {
      resolveStopped();
      if (activeSegment === segment) activeSegment = undefined;
      recorderStopping = false;
      if (captureActive && pendingSpeechDetected) {
        const duration = pendingSpeechDurationMs;
        const lastVoice = pendingLastVoiceAt;
        pendingSpeechDetected = false;
        pendingSpeechDurationMs = 0;
        pendingLastVoiceAt = 0;
        startRecorderSegment(Date.now(), duration, lastVoice);
      }
    },
    { once: true },
  );
  mediaRecorder.start();
}

function stopRecorderSegment(shouldTranscribe) {
  if (!activeSegment || recorderStopping) return;
  activeSegment.shouldTranscribe = shouldTranscribe;
  recorderStopping = true;
  activeSegment.recorder.stop();
}

function sampleAudioLevel() {
  if (!captureActive || !analyser || !audioSamples) return;

  const now = Date.now();
  const elapsed = lastVADSampleAt
    ? Math.min(now - lastVADSampleAt, AUDIO_MONITOR_INTERVAL_MS * 2)
    : AUDIO_MONITOR_INTERVAL_MS;
  lastVADSampleAt = now;

  analyser.getFloatTimeDomainData(audioSamples);
  let sumSquares = 0;
  for (const sample of audioSamples) sumSquares += sample * sample;
  const rms = Math.sqrt(sumSquares / audioSamples.length);

  if (rms >= SILENCE_RMS_THRESHOLD) {
    if (recorderStopping) {
      pendingSpeechDetected = true;
      pendingSpeechDurationMs += elapsed;
      pendingLastVoiceAt = now;
      return;
    }
    if (!activeSegment) {
      startRecorderSegment(now, elapsed, now);
      return;
    }
    activeSegment.speechDurationMs += elapsed;
    activeSegment.lastVoiceAt = now;
    if (now - activeSegment.startedAt >= MAX_SEGMENT_DURATION_MS) {
      stopRecorderSegment(
        activeSegment.speechDurationMs >= MIN_SPEECH_DURATION_MS,
      );
    }
    return;
  }

  if (!activeSegment || recorderStopping) return;
  const segmentDuration = now - activeSegment.startedAt;
  const silenceDuration = now - activeSegment.lastVoiceAt;
  if (
    segmentDuration >= MAX_SEGMENT_DURATION_MS ||
    silenceDuration >= VAD_SILENCE_DURATION_MS
  ) {
    stopRecorderSegment(
      activeSegment.speechDurationMs >= MIN_SPEECH_DURATION_MS,
    );
  }
}

async function handleAudioChunk(audioBlob, shouldTranscribe) {
  if (!captureActive) return;
  if (!audioBlob?.size) return;
  if (!shouldTranscribe) return;

  try {
    sendCaptureStatus("음성 인식 중...");
    const originalText = await transcribeAudio(audioBlob);
    if (!captureActive) return;
    if (!originalText.trim()) {
      sendCaptureStatus("자막 수신 중...");
      return;
    }
    if (isLikelyHallucination(originalText)) {
      sendCaptureStatus("자막 수신 중...");
      return;
    }
    sendCaptureStatus("번역 중...");
    let translatedText = "";
    try {
      translatedText = await translateText(
        originalText,
        recentTranslations.slice(-2),
      );
    } catch (error) {
      chrome.runtime
        .sendMessage({
          type: "CAPTURE_ERROR",
          error: `번역 실패: ${error.message}`,
        })
        .catch(() => {});
    }

    chrome.runtime
      .sendMessage({
        type: "SUBTITLE_RESULT",
        tabId,
        subtitle: {
          id: crypto.randomUUID(),
          time: new Date().toISOString(),
          originalText,
          translatedText,
        },
      })
      .catch(() => {});
    if (translatedText) {
      recentTranslations.push(translatedText);
      recentTranslations = recentTranslations.slice(-2);
      sendCaptureStatus("번역 완료");
    }
  } catch (error) {
    sendCaptureStatus("오류");
    chrome.runtime
      .sendMessage({
        type: "CAPTURE_ERROR",
        error: `음성 인식 실패: ${error.message}`,
      })
      .catch(() => {});
  }
}

function isLikelyHallucination(text) {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[.!?…]+/g, "")
    .replace(/\s+/g, " ");
  return !normalized || ["oh", "thank you", "you"].includes(normalized);
}

function sendCaptureStatus(status) {
  chrome.runtime.sendMessage({ type: "CAPTURE_STATUS", status }).catch(() => {});
}

async function transcribeAudio(blob) {
  const waitTime = Math.max(
    0,
    lastTranscriptionStartedAt +
      GROQ_MIN_REQUEST_INTERVAL_MS -
      Date.now(),
  );
  if (waitTime > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitTime));
  }
  if (!captureActive) return "";
  lastTranscriptionStartedAt = Date.now();

  const form = new FormData();
  form.append("file", blob, "audio.webm");
  form.append("model", "whisper-large-v3-turbo");
  form.append("temperature", "0");
  const response = await fetch(
    "https://api.groq.com/openai/v1/audio/transcriptions",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKeys.groq}` },
      body: form,
    },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      result.error?.message || `Groq 요청 오류 (${response.status})`,
    );
  return result.text || "";
}

async function translateText(text, context = []) {
  const contextText = context.length ? `\nContext: ${context.join(" | ")}` : "";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKeys.gemini)}`;
  const request = () =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Translate to natural Korean. Output only the translation.${contextText}\nText: ${text}`,
              },
            ],
          },
        ],
      }),
    });
  let response = await request();
  if (response.status === 429 || response.status === 503) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    response = await request();
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      result.error?.message || `Gemini 요청 오류 (${response.status})`,
    );
  const translated = result.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("")
    .trim();
  if (!translated) throw new Error("번역 결과가 비어 있습니다.");
  return translated;
}

function stopCapture() {
  if (stopInProgress) return stopInProgress;
  if (!captureActive && !isStarting) return Promise.resolve();

  captureActive = false;
  if (isStarting) stopRequested = true;
  if (monitorTimer) clearInterval(monitorTimer);
  monitorTimer = undefined;
  pendingSpeechDetected = false;
  pendingSpeechDurationMs = 0;
  pendingLastVoiceAt = 0;
  stopInProgress = (async () => {
    const stoppedCaptureId = captureId;
    if (isStarting && startSettledPromise) await startSettledPromise;
    const segment = activeSegment;
    const stopped = segment?.stopped;
    if (segment?.recorder.state === "recording" && !recorderStopping) {
      stopRecorderSegment(
        segment.speechDurationMs >= MIN_SPEECH_DURATION_MS,
      );
    }
    if (stopped) {
      await stopped;
    }
    await releaseAudio();
    resetVADState();
    await processingQueue;
    if (captureId === stoppedCaptureId) captureId = undefined;
    chrome.runtime
      .sendMessage({ type: "CAPTURE_STOPPED", captureId: stoppedCaptureId })
      .catch(() => {});
  })().finally(() => {
    stopInProgress = undefined;
  });
  return stopInProgress;
}

async function releaseAudio() {
  if (monitorTimer) clearInterval(monitorTimer);
  monitorTimer = undefined;
  analyser = undefined;
  audioSamples = undefined;
  resetVADState();
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = undefined;
  }
  if (audioContext && audioContext.state !== "closed") {
    await audioContext.close();
  }
  audioContext = undefined;
  apiKeys = undefined;
}
