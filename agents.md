# Agents Rules & Architecture Guidelines

## 1. 기술 스택 및 표준

- **Manifest Version:** 반드시 Chrome Extension **Manifest V3** 표준을 준수한다.
- **언어:** 순수 Vanilla JavaScript (ES6+), HTML5, CSS3를 사용한다. (별도 빌드 도구 없이 크롬에서 즉시 로드 가능해야 함)

## 2. 아키텍처 역할 분리

- `manifest.json`: `tabCapture`, `offscreen`, `sidePanel`, `storage`, `activeTab`, `scripting` 권한 및 외부 API `host_permissions` 명시.
- `background.js`: 확장 프로그램 아이콘 클릭 시 사이드 패널 오픈, `offscreen` 문서 생성/종료 제어, 메시지 라우팅 담당.
- `offscreen.html` / `offscreen.js`: `tabCapture` 스트림 수신, 원본 오디오 스피커 연결(`AudioContext`), 2~3초 단위 오디오 청크 녹음(`MediaRecorder`), STT 및 번역 API 호출 담당.
- `sidepanel.html` / `sidepanel.js`: API 키 설정, 자막 시작/중지 제어, 실시간 자막 리스트 렌더링, `[원문 보기]` 토글, 수동 `[요약하기]` 실행, 파일 다운로드 UI 담당.
- `content.js`: 현재 웹페이지 DOM에 미니 자막 미리보기 오버레이 바를 삽입하고 표시/숨김을 제어하는 브라우저 조작 담당.

## 3. 데이터 무결성 원칙

- 모든 자막 항목은 `{ id, time, originalText, translatedText }` 구조로 저장하며, 번역 후에도 `originalText` 필드를 절대 덮어쓰거나 삭제하지 않는다.
- 요약 기능은 자동 실행을 금지하며, 반드시 사용자의 명시적 버튼 클릭 이벤트로만 호출한다.
