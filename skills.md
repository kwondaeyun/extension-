# Skills & Reusable Workflows

## Skill 1: 오디오 스트림 캡처 및 원본 사운드 유지 패턴

- `chrome.tabCapture.getMediaStreamId()`로 발급받은 `streamId`를 `offscreen.js`로 전달한다.
- `navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } })`로 스트림을 획득한다.
- 캡처 시 탭 소리가 음소거되는 현상을 막기 위해 반드시 `const audioCtx = new AudioContext(); const source = audioCtx.createMediaStreamSource(stream); source.connect(audioCtx.destination);` 코드를 연결한다.

## Skill 2: 실시간 자막 데이터 렌더링 & 원문 토글

- 새 자막이 도착할 때마다 `chrome.storage.local`의 `subtitles` 배열에 추가하고 `chrome.runtime.sendMessage`로 `sidepanel.js`와 `content.js`에 브로드캐스트한다.
- `sidepanel.js`에서는 `isShowOriginal` 상태 변수(boolean)에 따라 각 자막 카드 하단에 원문 영역(`display: block / none`)을 즉시 전환한다.

## Skill 3: 수동 요약 프롬프트 규격

- 사용자가 `[요약하기]` 버튼을 누르면 누적된 `translatedText` 전체를 합쳐 AI API로 전송한다.
- 프롬프트 지시: "다음은 방송/강의의 전체 대화 자막입니다. 불필요한 인사말은 제외하되, 핵심 주제, 주요 근거, 중요한 수치나 결론은 하나도 누락하지 말고 항목별로 명확하게 한국어로 요약해 주세요."
