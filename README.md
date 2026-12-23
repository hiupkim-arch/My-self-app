# 범용 웹소설 번역기 v2.0 (Android)

일본어 웹소설을 **앱 안에서 바로 열고 번역**하는 범용 안드로이드 앱입니다.
특정 작품에 고정된 리더가 아니라, 어떤 웹소설 사이트든 앱 내 브라우저로 열어
**「이 페이지 번역」** 한 번으로 제목과 본문을 추출해 한국어로 번역합니다.
붙여넣기 번역, 여러 작품의 용어집 팩 관리, 번역 보관함까지 한 앱에 담았습니다.

- **다운로드 (APK)**: https://github.com/hiupkim-arch/My-self-app/releases/download/v2.0/novel-translator-v2.0.apk
- **Release 페이지**: https://github.com/hiupkim-arch/My-self-app/releases/tag/v2.0

## 주요 기능

### 1. 앱 내 브라우저 (범용)
- 하멜른(`h.syosetu.org`) · 소설가가 되자(`syosetu.com` / `ncode.syosetu.com`) · 카쿠요무(`kakuyomu.jp`) 빠른 링크와 주소창. 어떤 URL이든 열 수 있습니다.
- 실제 Chromium WebView를 사용해 **기기의 IP로 접속**하므로 Cloudflare 확인·연령 확인·로그인을 브라우저 안에서 직접 통과할 수 있습니다. 쿠키·로그인 상태가 유지됩니다.
- **✦ 이 페이지 번역** — `#honbun`(하멜른), `#novel_honbun`/`.p-novel__text`(소설가가 되자), `.widget-episodeBody`(카쿠요무) 등 주요 본문 선택자와 텍스트 밀도 폴백으로 회차 제목과 본문을 추출한 뒤 자동 번역합니다.

### 2. 붙여넣기 번역 & 리더
- 일본어 원문을 붙여넣거나(또는 브라우저에서 추출한 원문을) 바로 번역. 제목도 자동 번역합니다.
- **원문 보기 / 번역 보기** 원탭 전환, **복사** 버튼.
- 테마 **화이트 / 세피아(기본) / 다크**, 글꼴 **명조 / 고딕**, 글자 크기 **14~30px**.
- **용어 하이라이트 ON/OFF** — 번역문의 용어집 표기에 밑줄이 생기고, 누르면 일본어 원문·한국어 표기·분류·다른 표기·설명을 보여 주는 바텀 시트가 열립니다.

### 3. 두 가지 번역 엔진
- **무료 기본 번역 (API 키 불필요)** — Google 번역 공개 주소(`translate.googleapis.com/translate_a/single?client=gtx&sl=ja&tl=ko&dt=t`)를 기본으로, 차단 시 `clients5.google.com/translate_a/t?client=dict-chrome-ex`로 자동 폴백합니다. 긴 회차는 문단·문장 경계로 약 1,500자씩 안전하게 분할 번역합니다.
  - **용어집 마스킹**: 원문의 용어집 표기를 최장 일치 우선으로 `[[G001]]` 같은 토큰으로 치환해 번역한 뒤, 나무위키 한국어 표기로 정확히 복원합니다. 기계 번역이 고유명사를 망가뜨리지 않습니다.
- **선택형 LLM 고품질 번역 (API 키 입력 시)** — 설정에서 **Gemini** (`gemini-2.5-flash` 기본, 모델명 편집 가능) 또는 **OpenAI** (`gpt-4o-mini` 기본, 모델명 편집 가능)를 선택합니다. 원문에 실제로 등장한 용어집 항목만 시스템 프롬프트에 넣어 자연스러운 한국어 소설 문체로 번역합니다.
  - API 키는 기기 `localStorage`에만 저장되며, 번역할 때 해당 API로만 전송됩니다. 하드코딩되거나 다른 서버로 업로드되지 않습니다.

### 4. 범용 멀티팩 용어집 관리
- 기본 활성 팩: **무직전생 (나무위키 114)** — 나무위키 기준 검증 용어 114개(인물 39 · 지명 16 · 마술·검술 37 · 세력·설정 22)가 내장되어 있습니다.
- 다른 작품·팬덤용 **새 용어집 팩**을 여러 개 만들고, 팩별 **ON/OFF**(번역 적용 여부)를 전환합니다.
- 팩 안에서 용어 **추가 · 수정 · 삭제**, 검색, 분류 필터(`전체` / `인물` / `지명` / `마술·검술` / `세력·설정`).
- **JSON 가져오기 / 내보내기** — 파일 선택기(또는 클립보드 붙여넣기)로 가져오고, 파일 저장(또는 복사)으로 내보냅니다. 단일 팩·번들(`packs`)·`terms` 배열 형식을 지원합니다.

### 5. 번역 보관함
- 번역을 마치면 제목, 원문 주소, 사용 엔진, 시각과 함께 기기에 자동 저장(최대 100개)되어 오프라인에서도 다시 열 수 있습니다. 읽음 상태와 삭제를 지원합니다.

## 설치 방법
1. 폰 브라우저에서 위 APK 링크를 열어 `novel-translator-v2.0.apk`를 내려받습니다.
2. 알림 창에서 파일을 눌러 설치합니다. ("출처를 알 수 없는 앱 설치" 허용이 필요할 수 있습니다.)
3. 디버그 서명 APK이므로 Play Protect 경고가 나오면 **"무시하고 설치"**를 선택하세요.
4. 첫 실행 시 인터넷 권한은 자동 부여되며, 별도 로그인·권한 요청은 없습니다.

## 빌드
요구 환경: JDK 17, Android SDK(platform 34, build-tools 34.0.0), Gradle 8.7.

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk
gradle assembleDebug --no-daemon
# 결과물: app/build/outputs/apk/debug/app-debug.apk
```

- `local.properties`의 `sdk.dir`을 사용 환경에 맞게 지정하세요.
- 일부 환경에서는 `JAVA_TOOL_OPTIONS="-Duser.home=$HOME"`로 디버그 키스토어 경로(`~/.android/debug.keystore`)를 잡아 주어야 합니다.
- 패키지 `com.geunheon.noveltranslator`, `versionCode 2`, `versionName "2.0"`, `minSdk 26`, `targetSdk 34`.

### 테스트
```bash
python3 scripts/core_test.py        # 핵심 로직 92개 테스트 (quickjs)
python3 scripts/extractor_test.py   # 본문 추출기 11개 테스트 (DOM 목)
python3 scripts/live_translate_test.py  # 실제 Google Translate 엔드포인트 + 마스킹 스모크 테스트
```

## 앱 구조
```
app/src/main/
  AndroidManifest.xml                 # INTERNET 권한, usesCleartextTraffic(앱 내 브라우저용)
  java/com/geunheon/noveltranslator/
    MainActivity.kt                   # UI WebView + 브라우저 WebView + 네이티브 HTTP/클립보드/파일 선택 브리지
  assets/
    index.html / styles.css / app.js  # 4개 탭 UI, 번역·용어집·보관함·설정 로직
    extractor.js                      # 회차 본문 추출기 (주요 선택자 + 텍스트 밀도 폴백)
    browser-home.html                 # 브라우저 시작 페이지
    glossary.json / glossary-data.js  # 무직전생 나무위키 검증 용어 114개(기본 팩)
scripts/
  core_test.py / extractor_test.py / live_translate_test.py
```

## 참고
- 용어 표기는 나무위키 「무직전생 ~이세계에 갔으면 최선을 다한다~」 및 관련 문서를 기준으로 한 114개 용어입니다.
- 무료 Google 번역 공개 엔드포인트는 비공식 주소로, 네트워크·지역·요청량에 따라 일시적으로 차단될 수 있습니다. 이 경우 앱은 자동으로 대체 엔드포인트를 시도하며, 설정에서 Gemini/OpenAI API 키를 입력하면 더 안정적이고 자연스러운 번역을 사용할 수 있습니다.
- 이전 `v1.0`(무직전생 번역 리더) 릴리스·태그·소스는 모두 정리하고 v2.0으로 교체했습니다.
