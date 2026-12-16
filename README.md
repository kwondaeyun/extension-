# Live Voice Subtitler

Chrome Manifest V3 확장 프로그램입니다. 현재 브라우저 탭의 오디오를 캡처해 음성 인식 및 한국어 번역 자막을 사이드 패널과 페이지 오버레이에 표시합니다. 빌드 도구나 패키지 설치 없이 실행할 수 있습니다.

## 설치

1. Chrome에서 `chrome://extensions`를 엽니다.
2. **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램 로드**를 선택하고 이 `live-voice-subtitler` 폴더를 지정합니다.
4. 확장 프로그램 아이콘을 눌러 사이드 패널을 엽니다.

## 실시간 자막 사용

1. Groq API 키와 Gemini API 키를 입력하고 **API 키 저장**을 누릅니다.
2. 자막을 표시할 웹 탭을 재생 중인 상태에서 **자막 시작**을 누릅니다.
3. 탭 캡처 권한을 허용합니다. 탭 오디오는 계속 재생되며, 음성이 감지된 청크만 인식 요청에 사용됩니다.
4. **중지**를 누르면 캡처가 종료됩니다.

Groq의 `whisper-large-v3-turbo`가 음성을 텍스트로 인식하고, Gemini `gemini-3.5-flash-lite`가 자막을 번역합니다. **요약하기**는 사용자가 직접 누를 때만 저장된 번역 자막을 Gemini로 보내 요약합니다. 네트워크/API 오류는 패널에 표시됩니다.

## API 키 없이 시험

**데모 테스트** 버튼은 실제 탭 오디오나 API 키 없이 샘플 원문/번역 자막을 기록하고, 현재 웹페이지의 상태 뱃지와 미리보기 오버레이를 시험합니다. 데모 자막은 실제 음성 인식 결과가 아닙니다.

## 자막, 내보내기, 개인정보

- 각 항목은 `{ id, time, originalText, translatedText }`로 `chrome.storage.local`에 저장됩니다.
- **원문 보기** 또는 자막 카드를 눌러 원문을 확인할 수 있습니다. 번역이 실패해도 인식된 원문은 보존됩니다.
- TXT 또는 Markdown 다운로드, 전체 스크립트 클립보기가 제공됩니다. 요약은 생성 후 함께 내보냅니다.
- API 키와 기록은 이 브라우저의 확장 프로그램 로컬 저장소에 저장됩니다. 실시간 사용 시 오디오 청크가 Groq로, 인식된 텍스트가 Gemini로 전송됩니다. 키를 공유된 브라우저에 저장하지 말고, 사용 후 필요하면 브라우저 확장 프로그램 데이터에서 삭제하세요.

## 사용되는 Chrome/API 기능

- `chrome.tabCapture`: 활성 탭 오디오 캡처
- `chrome.offscreen`: 서비스 워커와 분리된 오디오 처리
- `chrome.sidePanel`: 설정, 실시간 자막, 수동 요약 및 내보내기 UI
- `chrome.storage.local`: API 키, 자막, 요약 저장
- `chrome.scripting` 및 `content.js`: 페이지 내 미니 자막 오버레이
- Groq Audio Transcriptions API 및 Google Gemini `generateContent` API

일부 브라우저 내부 페이지, Chrome 웹 스토어 및 보호된 콘텐츠 페이지에서는 Chrome 정책상 캡처 또는 스크립트 삽입이 제한될 수 있습니다.
