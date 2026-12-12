# 인수인계: AI 수정 패널 (`ai-panel` 브랜치)

다른 컴퓨터에서 하던 작업을 이어받는 메모입니다. 2026-12-13 새벽 기준입니다. 작업 규칙은 [CLAUDE.md](CLAUDE.md)에 있습니다. 이 작업을 `main`에 합치면 이 파일은 지우고, CLAUDE.md의 "합쳐지기 전까지 그 브랜치에만 있습니다" 문단도 지웁니다.

## 주인의 요청

> 저기에 개인 클로드 code 계정 연동해서 latex 수정해주는 기능도 추가해줘.

("저기"는 TeXDesk 사이트입니다.)

## 정해진 것

Claude 구독이나 Claude Code 로그인은 붙일 수 없습니다. Anthropic 정책이 다른 앱에서 claude.ai 로그인을 제공하거나 구독 자격으로 요청을 보내는 것을 금지합니다(https://code.claude.com/docs/en/legal-and-compliance). 그래서 **각자 Claude Console에서 만든 API 키를 자기 브라우저에 넣는 방식**으로 만들었습니다. 주인에게는 이미 이렇게 진행한다고 알렸고, 끝날 때 다시 분명히 설명해야 합니다(아래 "끝나면 주인에게 알릴 것").

## 만든 것 (이 브랜치에 커밋됨)

| 파일 | 내용 |
| --- | --- |
| `src/ai.js` | 화면 없는 로직. 키 보관(`texdesk.ai.key`, 기억하기를 끄면 sessionStorage)과 형식 검사, 시스템 프롬프트, `propose_edits` 도구, 요청·스트리밍(`ask`), 수정안을 파일에서 찾기(`locate`), 대화 상태(`Conversation`), 오류를 문구 키로 바꾸기 |
| `src/aipanel.js` | 미리보기 칸의 AI 탭. 키 연결 화면, 대화 목록, 수정안 카드(단어 단위 비교, 적용·건너뛰기·모두 적용), 입력창(선택 영역 표시, 다른 .tex 파일 포함, 컴파일 메시지 첨부, 빠른 요청 4개), 사용량 표시 |
| `src/editor.js` | `applyChanges`(한 번의 Ctrl+Z로 되돌려짐), `selectRange`, `Ctrl+Alt+A` |
| `src/workspace.js` | 위쪽 AI 버튼, AI 탭, `openAi()`와 패널에 넘기는 훅들, 컴파일 뒤 AI 탭에서 다른 탭으로 넘어가지 않게 함 |
| `src/i18n.js`, `css/app.css`, `src/util.js` | `ai…` 문구(한/영), `.ai-*` 스타일, 아이콘 `spark`·`key` |
| `build/anthropic-entry.js`, `build/package.json`, `lib/anthropic.mjs` | `@anthropic-ai/sdk` 1.20.0을 브라우저용으로 묶음(약 440 KB, AI 탭을 처음 열 때만 불러옴) |
| `tests/mock_anthropic.mjs` | 가짜 Claude API. 요청 형식을 검사하고 SSE로 답함 |

### 동작 요약

- 요청마다 프로젝트 파일 목록(첫 요청), 열린 파일 전체(처음) 또는 바뀐 부분만(`<file_update>`), 선택 영역, 선택 시 컴파일 메시지를 보냅니다.
- Claude는 `propose_edits {path, edits: [{old_text, new_text, note}]}`로 수정안을 냅니다. `old_text`가 파일에 정확히 한 번 있어야 하며, 못 찾으면 공백·줄바꿈 차이만 허용해 다시 찾습니다. 그래도 안 맞으면 `is_error` 결과를 돌려보내 최대 2번 다시 받습니다.
- 사용자가 적용을 누른 수정만 파일에 들어갑니다. 적용·거절 여부는 다음 요청의 `tool_result`로 Claude에게 전달됩니다.
- 대화 상태는 요청이 성공했을 때만 바뀝니다(중지, 오류, 거절 시 그대로).
- Opus·Sonnet은 서버 쪽 대체 모델 베타를 켭니다. 그 베타 때문에 400이 나면 베타 없이 한 번 더 보냅니다.

## 확인한 것

로컬(`#/local` 체험 프로젝트 + 가짜 Claude API)에서만 확인했습니다.

- AI 탭과 연결 화면이 뜬다. 콘솔 오류 없음.
- 키 검사: 빈 값, 형식 틀림, 구독 토큰(`sk-ant-oat…`), Admin 키가 각각 맞는 문구로 거절된다.
- 틀린 키는 가짜 서버의 401을 받아 읽을 수 있는 문구로 표시된다. 요청은 `localhost:8176`으로만 나갔다.
- 가짜 키로 연결되고(기억하기를 끄면 sessionStorage에만 저장), 첫 요청이 가짜 서버에 도착한다.
- 베타 때문에 400이 났을 때 베타 없이 다시 보내는 경로가 동작한다.
- 실제 API의 CORS 사전 요청은 SDK가 보내는 헤더(`authorization` 포함)를 모두 허용한다(`curl -X OPTIONS`로 확인).

## 아직 확인하지 못한 것 (남은 일)

가짜 서버가 `anthropic-version` 값을 잘못 검사해 첫 요청을 거절한 데서 멈췄습니다. 가짜 서버는 고쳤지만 그 뒤로 다시 돌려 보지 않았습니다. **수정안이 화면에 뜨는 것부터 아직 한 번도 보지 못했습니다.**

1. 기본 흐름: 요청 → 수정안 카드 2개 → 비교 표시 → 적용 → 편집기 내용이 바뀌고 저장됨 → Ctrl+Z로 되돌아감 → 건너뛰기/다시 보기 → 모두 적용.
2. 편집기에서 일부를 선택하고 요청하면 그 줄 범위가 표시되고 선택 영역만 고치는지.
3. 두 번째 요청에 `tool_result`(적용/거절 결과)와 `<file_update>`가 들어가는지 — `GET http://localhost:8176/__test/log`로 확인.
4. 요청 글에 단어를 넣어 보는 경우들: `QUESTION`(글만), `WRONG`(안 맞는 수정 → 자동 재요청), `LOOSE`(줄바꿈이 다른 수정), `REFUSE`(거절 안내), `FALLBACK`(대체 모델 안내, 앞쪽 수정안은 버려짐), `TRUNC`(잘린 도구 호출), `BETA400`, `SLOW`(중지 버튼).
5. 수정안이 떠 있는 동안 편집기에서 그 부분을 직접 고치면 카드가 "원문이 바뀌어 적용할 수 없습니다"로 바뀌는지.
6. 읽기 전용 멤버일 때 적용 버튼이 막히는지(가짜 Supabase 필요).
7. 화면: 미리보기 칸이 좁을 때 머리줄이 넘치지 않는지(고쳤지만 다시 보지 않음), 어두운 테마, AI 탭에서 엔진 내려받기 알림이 가려지는지, 영어 화면.
8. README에 추가: "쓰는 법"에 AI 수정 절, 단축키 표에 `Ctrl+Alt+A`, "구성"에 `src/ai.js`·`src/aipanel.js`, `lib/` 목록과 라이선스 절에 Claude SDK(Apache-2.0).
9. `main`에 합치고 배포한 뒤 공개 사이트에서: AI 탭이 뜨는지, 연결 화면 문구, 지어낸 틀린 키를 넣었을 때 실제 API의 401이 읽을 수 있는 문구로 나오는지(요금 없음).

**실제 Claude API로 수정안을 받는 것은 시험하지 못합니다.** 키가 없고, Claude가 실제 키를 입력하면 안 됩니다. 주인이 자기 키로 직접 해 봐야 하며, 끝날 때 "가짜 서버로만 시험했다"고 분명히 말합니다.

## 시험하는 법

```sh
cd build && npm install && cd ..
node tests/devserver.mjs 8180
node tests/mock_anthropic.mjs 8176
```

`http://localhost:8180/#/local`을 열고 콘솔에서 한 번:

```js
localStorage.setItem('texdesk.ai.baseUrl', JSON.stringify('http://localhost:8176'))
```

AI 탭 → 키 칸에 `tests/mock_anthropic.mjs`의 `TEST_KEY` 값을 넣고 연결. 그 뒤 요청을 보내면 가짜 서버가 답합니다. 이 SDK는 키를 `x-api-key`가 아니라 `Authorization: Bearer`로 보내고 `anthropic-version: 2026-10-21`을 씁니다(가짜 서버가 처음에 이 둘 때문에 거절했습니다).

## 끝나면 주인에게 알릴 것

- Claude Code·구독 로그인은 Anthropic 정책상 다른 웹 앱에 붙일 수 없어서, 각자의 Claude Console API 키로 연결하게 만들었다.
- 요금은 쓴 만큼 Console 계정에 청구되고 구독과 별개다. Max·Team 요금제는 매달 API 크레딧을 받을 수 있다(https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers).
- 키는 그 브라우저에만 저장되고, 요청할 때 열린 파일 내용이 Anthropic으로 전송된다.
- 키는 주인이 https://platform.claude.com/keys/api-keys 에서 직접 만들어 패널에 직접 넣는다. 채팅으로 받지 않는다.
- 무엇을 시험했고(가짜 서버) 무엇을 못 했는지(실제 호출).
