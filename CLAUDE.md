# TeXDesk — Claude용 작업 안내

이 저장소에서 일하는 Claude가 먼저 읽는 문서입니다. 사용법과 설치 방법은 [README.md](README.md)에 있고, 여기에는 README에 없는 작업 규칙만 적습니다.

**진행 중이던 작업이 있으면 그 브랜치의 `HANDOFF.md`부터 읽으세요.** 다른 컴퓨터나 다른 세션에서 하던 일을 이어받는 메모입니다. `git branch -r`로 `main` 외의 브랜치를 확인하고, 있으면 그 브랜치를 받아 `HANDOFF.md`를 엽니다. 작업이 끝나 `main`에 합치면 `HANDOFF.md`는 지웁니다.

## 무엇인가

Overleaf처럼 쓰는 브라우저용 LaTeX 편집기입니다. 빌드 단계가 없는 정적 ES 모듈 앱이고(프레임워크 없음), 계정·프로젝트·파일은 Supabase에 둡니다.

- 저장소: `hoyeong23/texdesk` (공개, AGPL-3.0-or-later)
- 사이트: https://hoyeong23.github.io/texdesk/ — `main`에 push하면 GitHub Actions(`.github/workflows/pages.yml`)가 배포합니다. 다른 브랜치는 배포되지 않습니다.
- `config.js`는 git에서 비어 있습니다. 배포 워크플로가 저장소 변수 `SUPABASE_URL`, `SUPABASE_KEY`로 채웁니다. 값을 커밋하지 마세요.
- TeX 엔진(WebAssembly, 약 520 MB)은 git에 없고 배포 때 내려받습니다.
- 파일별 역할은 README의 "구성" 절에 있습니다.

## 주인과 일하는 방식

- 답은 한국어로 합니다.
- 프로그램 설치는 알아서 하고, **로그인·회원가입·새 저장소 만들기**가 필요하면 주인에게 말합니다. 그 부분은 주인이 직접 합니다.
- 주인이 화면을 계속 보고 있지 않을 때가 많습니다. 무엇을 눌러야 하는지 말할 때는 정확한 메뉴 경로나 링크를 줍니다.
- 배포한 뒤에는 공개 사이트에서 실제로 확인하고, 확인한 것과 확인하지 못한 것을 구분해 알립니다.

## 하지 말아야 할 것

- Supabase의 `service_role`(secret) 키나 DB 비밀번호를 묻거나 다루지 않습니다. 데이터베이스 변경이 필요하면 `supabase/*.sql`을 고치고, 주인이 Supabase 대시보드의 SQL Editor에서 직접 실행합니다.
- 실제 비밀번호, 실제 API 키, 토큰을 입력하거나 채팅으로 받지 않습니다. 시험은 localhost에서 가짜 서버와 가짜 값으로만 합니다.
- 실제 데이터베이스에 있는 주인의 프로젝트(논문)는 묻지 않고 덮어쓰거나 지우지 않습니다.
- 주인에게 요금이 청구되는 실제 Claude API 호출은 먼저 허락을 받습니다.

## 로컬에서 실행

```sh
cd build && npm install && cd ..        # 한 번만 (가짜 서버와 라이브러리 묶기에 필요)
node tests/devserver.mjs 8180           # http://localhost:8180
```

`tests/devserver.mjs`는 이 폴더를 그대로 서비스하고, 여기에 없는 파일(TeX 엔진)은 공개 사이트에서 가져옵니다. 엔진을 따로 받을 필요가 없습니다.

- **로그인 없이 보기**: `http://localhost:8180/#/local` — 브라우저에만 저장되는 체험 프로젝트입니다. 편집기, 컴파일, AI 패널 시험은 이것으로 충분합니다.
- **계정·공유·메모까지 시험**: `node tests/mock_supabase.mjs 8175`를 띄우고 브라우저 콘솔에서
  `localStorage.setItem('texdesk.backend', JSON.stringify({url: 'http://localhost:8175'}))`
  권한 규칙 검사는 `node tests/schema_test.mjs http://localhost:8175` (가짜 서버 전용, 데이터를 지우고 시작).
- **Claude API 없이 AI 패널 시험**: `node tests/mock_anthropic.mjs 8176`을 띄우고 브라우저 콘솔에서
  `localStorage.setItem('texdesk.ai.baseUrl', JSON.stringify('http://localhost:8176'))`
  연결할 때는 그 파일 위쪽의 `TEST_KEY`(지어낸 값)를 씁니다. 요청 글에 넣는 단어에 따라 답이 달라집니다(파일 머리말 참고).

두 `localStorage` 설정은 페이지와 대상이 모두 localhost일 때만 적용됩니다. 공개 사이트는 무시합니다.

`lib/`의 서드파티 묶음은 커밋되어 있습니다. 의존성을 바꿨을 때만 `cd build && npm run build`로 다시 만듭니다.

## 코드 규칙

- DOM은 `src/util.js`의 `el()`, `icon()`, `ICONS`, `clear()`로 만듭니다. 설정은 `readSetting`/`writeSetting`(localStorage의 JSON).
- 대화상자·알림·메뉴는 `src/ui.js`의 `modal`, `toast`, `popupMenu`, `confirmDialog`, `promptDialog`.
- 화면 문구는 모두 `src/i18n.js`의 `STRINGS`에 `키: ['한국어', 'English']`로 넣고 `t('키', {값})`으로 씁니다. 두 언어를 항상 같이 넣습니다.
- 색과 간격은 `css/app.css`의 CSS 변수(`--surface`, `--border`, `--accent`, `--danger` 등)를 씁니다. 밝은/어두운 테마가 둘 다 맞아야 합니다.
- 주석은 영어로, 코드만 봐서는 알 수 없는 이유를 적습니다.
- Supabase 접근은 전부 `supabase/schema.sql`의 `tex_*` 함수를 거칩니다(표에는 RLS만 켜져 있고 정책이 없음). 브라우저가 표를 직접 읽지 않습니다.
- 기능을 더하면 README의 해당 절(쓰는 법, 단축키, 구성)도 함께 고칩니다.

## 커밋과 배포

- 커밋 메시지는 영어, 제목은 무엇이 달라졌는지 한 줄로. 끝에 `Co-Authored-By: <모델 이름> <noreply@anthropic.com>`.
- 끝나지 않은 작업은 별도 브랜치에 올립니다. `main`은 곧 공개 사이트입니다.
- `main`에 push한 뒤 `gh run watch`(또는 `gh run list --workflow pages.yml`)로 배포가 끝났는지 보고, 공개 사이트를 열어 확인합니다.
- 같은 저장소를 여러 세션이 고칩니다. 시작할 때 `git fetch` 후 `main`이 앞서 있으면 먼저 합칩니다.

## Claude API를 쓰는 기능(AI 패널)에서 지킬 것

AI 패널 파일(`src/ai.js`, `src/aipanel.js`, `lib/anthropic.mjs`, `tests/mock_anthropic.mjs`)은 `ai-panel` 브랜치가 `main`에 합쳐지기 전까지 그 브랜치에만 있습니다. 합친 뒤 이 문단은 지웁니다.

- Claude 구독(Pro·Max, Claude Code 로그인)은 Anthropic 정책상 다른 웹 앱에서 쓸 수 없습니다. 각자 Claude Console에서 만든 **API 키**로만 연결합니다. `sk-ant-oat…`(구독 토큰)과 `sk-ant-admin…` 키는 거절합니다.
- 키는 그 사람의 브라우저에만 둡니다. Supabase나 다른 서버로 보내지 않습니다.
- 공식 SDK(`@anthropic-ai/sdk`, `lib/anthropic.mjs`로 묶음)를 씁니다. 이 SDK는 API 키를 `Authorization: Bearer`로, 버전은 `anthropic-version: 2026-10-21`로 보냅니다. `temperature`·`top_p`·`top_k`는 보내면 400입니다.
- 기본 모델은 `claude-opus-5-5`. 사고는 `thinking: {type: 'adaptive'}`만(끄면 400), 깊이는 `output_config.effort`. `tool_choice`를 강제하면 400입니다.
- 응답의 `stop_reason`이 `refusal`·`max_tokens`인지 먼저 봅니다. Opus·Sonnet은 서버 쪽 대체 모델(`betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`)을 켜고, Haiku는 켜지 않습니다.
- 대화 기록은 덧붙이기만 합니다. 응답의 `content`(thinking 블록 포함)는 고치지 않고 그대로 되돌려 보냅니다.
- API 형식이 기억과 다를 수 있습니다. 고치기 전에 `build/node_modules/@anthropic-ai/sdk`의 타입 정의나 공식 문서로 확인합니다.
