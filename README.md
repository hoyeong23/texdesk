# TeXDesk

GitHub 저장소를 그대로 쓰는 브라우저용 LaTeX 편집기입니다. 서버 없이 GitHub Pages 위에서 동작합니다.

- **브라우저 안에서 컴파일** — TeX Live 2026(pdfLaTeX · XeLaTeX · LuaLaTeX · BibTeX · Biber)이 WebAssembly로 실행됩니다. 논문은 어디에도 업로드되지 않습니다.
- **GitHub가 저장소** — 편집 내용은 몇 초 뒤 자동으로 커밋됩니다. 모든 버전이 GitHub 기록에 남습니다.
- **링크로 공동 작업** — 초대 링크를 받은 공저자는 계정이나 토큰 없이 바로 편집합니다. 공저자의 커밋은 5초 간격으로 확인해 화면에 반영합니다. 서로 다른 줄의 수정은 자동으로 합쳐집니다.

## 논문 프로젝트 시작하기

1. GitHub에서 **비공개(Private)** 저장소를 하나 만듭니다. (논문 1편 = 저장소 1개)
2. 이 사이트를 열고 GitHub 토큰으로 연결한 뒤, 저장소를 선택합니다. 빈 저장소라면 기본 템플릿을 넣어 줍니다.
3. `공유` 버튼에서 **초대 링크**를 만들어 공저자에게 보냅니다.

### 초대 링크 (공저자는 계정·토큰이 필요 없습니다)

저장소 주인이 **그 저장소 하나에만** 쓸 수 있는 토큰을 만들어 `공유` 창에 붙여 넣으면, 토큰이 담긴 링크가 만들어집니다.
공저자는 링크를 열고 이름만 입력하면 바로 편집할 수 있습니다. GitHub 계정도, 저장소 초대도 필요 없습니다.

- 토큰 만들기: GitHub → Settings → Developer settings → Fine-grained tokens → Repository access에서 **Only select repositories**로 논문 저장소만 선택 → Permissions → **Contents: Read and write**. (`공유` 창의 "토큰 만들기" 링크가 이 화면을 채워서 열어 줍니다.)
- **링크가 곧 열쇠입니다.** 링크를 가진 사람은 누구나 그 저장소를 읽고 고칠 수 있습니다. 다른 저장소에는 접근할 수 없습니다.
- 비밀번호를 정하면 토큰이 암호화되어 링크에 담기고, 링크와 비밀번호가 둘 다 있어야 열립니다. 비밀번호는 링크와 다른 경로로 전달하세요.
- 링크를 무효로 하려면 GitHub에서 그 토큰을 삭제하면 됩니다. 토큰이 만료되면 새 토큰으로 링크를 다시 만듭니다.
- 커밋은 토큰 주인의 계정으로 올라가지만, 작성자(author)에는 공저자가 입력한 이름이 기록됩니다.
- 계정의 모든 저장소에 접근할 수 있는 classic 토큰(`ghp_…`)은 초대 링크에 넣을 수 없도록 막아 두었습니다.

토큰은 주소의 `#` 뒷부분에 들어가므로 서버로 전송되지 않고, 열린 뒤에는 주소창에서 지워져 브라우저의 localStorage에만 남습니다.

### 토큰

사이트가 GitHub API를 호출하려면 개인 접근 토큰이 필요합니다. 토큰은 **브라우저의 localStorage에만** 저장되고 `api.github.com`으로만 전송됩니다.

| 누구 | 토큰 종류 | 권한 |
| --- | --- | --- |
| 저장소 주인 | Fine-grained token (권장) | 해당 저장소만 선택 → Contents: Read and write |
| 초대 링크로 들어온 공저자 | 필요 없음 | — |
| 자기 계정으로 작업하려는 공저자(Collaborator) | Classic token | `repo` |

> GitHub의 fine-grained 토큰은 다른 사람 소유의 개인 저장소에는 쓸 수 없어서, 자기 계정으로 작업하려는 공저자는 classic 토큰을 써야 합니다.

### 자기 계정으로 작업하는 공저자 초대 (선택)

커밋이 공저자 본인 계정으로 남기를 원하면, 저장소 → Settings → Collaborators 에서 공저자의 GitHub 아이디를 초대합니다. 공저자가 초대를 수락한 뒤 일반 공유 링크를 열고 자기 토큰으로 연결하면 됩니다.

## 사용법

| 동작 | 방법 |
| --- | --- |
| 컴파일 | `Ctrl+Enter` 또는 컴파일 버튼 |
| 저장 + 컴파일 | `Ctrl+S` (자동 저장이 켜져 있으면 저장은 알아서 됩니다) |
| 굵게 / 기울임 | `Ctrl+B` / `Ctrl+I` |
| 찾기 / 바꾸기 | `Ctrl+F` |
| 자동완성 | `\` 입력, `\cite{` · `\ref{` · `\includegraphics{` 안에서는 프로젝트의 키·라벨·파일 |
| 그림 올리기 | 파일 목록에 끌어다 놓기 또는 올리기 버튼 |
| 컴파일러 선택 | 컴파일 버튼 옆 ▾, 또는 메인 파일 첫머리에 `% !TEX program = xelatex` |
| 메인 파일 지정 | 파일의 ⋯ 메뉴 → 메인 파일로 지정 (기본: `\documentclass`가 있는 최상위 `.tex`) |

## 알아 둘 점

- **동시 편집은 "몇 초 단위" 동기화입니다.** Overleaf처럼 글자 하나하나가 실시간으로 보이지는 않고, 저장(약 3초) + 확인(5초) 주기로 반영됩니다.
- **같은 줄을 두 사람이 동시에 고치면** 두 버전이 모두 남고 `% <<<<<<<` / `% =======` / `% >>>>>>>` 주석으로 표시됩니다. 주석이라 컴파일은 계속 됩니다. 하나를 골라 정리하세요.
- **첫 실행 시 TeX 엔진을 내려받습니다.** 약 125 MB이고, `booktabs`·`tikz` 등 흔한 패키지를 쓰면 약 200 MB짜리 묶음으로 바뀝니다. 한 번 받으면 브라우저에 캐시됩니다.
- **저널 클래스·한글 등 묶음에 없는 패키지**(IEEEtran, revtex, elsarticle, kotex …)는 TeXlyre 프로젝트가 운영하는 공개 서버 `texlive2026.texlyre.org`에서 필요한 파일만 받아옵니다. 요청하는 **파일 이름**만 전송되며 논문 내용은 전송되지 않습니다. 설정에서 끌 수 있고, 끈 경우에는 `.cls`/`.sty` 파일을 저장소에 직접 넣으면 됩니다.
- 첫 오류에서 컴파일이 멈춥니다(`-halt-on-error`). 로그 탭에서 오류를 누르면 해당 줄로 이동합니다.
- `minted`처럼 외부 프로그램을 실행해야 하는 패키지(shell escape)는 지원하지 않습니다.
- 자동 저장은 커밋을 자주 만듭니다. 깔끔한 기록이 필요하면 설정에서 자동 저장을 끄고 `Ctrl+S`로 저장하세요.

## 직접 배포하기

이 저장소를 fork(또는 복사)하고 Settings → Pages → Source를 **GitHub Actions**로 바꾸면 `main` 브랜치에 push할 때마다 배포됩니다.
TeX 엔진(약 520 MB 압축 파일)은 git에 넣지 않고 배포 워크플로가 내려받습니다.

### 로컬에서 실행

```sh
# TeX 엔진 받기 (한 번만)
curl -L -o engine.tar.gz https://github.com/TeXlyre/texlyre-busytex/releases/download/assets-v1.4.1/busytex-assets.tar.gz
tar -xzf engine.tar.gz -C vendor && rm engine.tar.gz

python -m http.server 8173
# http://localhost:8173 을 엽니다
```

GitHub 없이 동기화를 시험하려면 `python tests/mock_github.py`로 가짜 API 서버를 띄웁니다(사용법은 파일 머리말 참고).

편집기 라이브러리(`lib/`)를 다시 묶으려면: `cd build && npm install && npm run build`

## 구성

```
index.html, css/        화면
src/main.js             라우팅, GitHub 연결, 프로젝트 목록
src/workspace.js        편집 화면 (파일 트리, 미리보기, 대화상자)
src/project.js          파일 상태와 GitHub 동기화 (pull · diff3 병합 · commit)
src/github.js           GitHub REST API
src/compiler.js         TeX 엔진 호출, 로그 해석
src/editor.js           CodeMirror 6 편집기, LaTeX 자동완성
src/pdfview.js          PDF.js 미리보기
lib/                    묶어 둔 서드파티 라이브러리 (CodeMirror, PDF.js, node-diff3, fflate)
vendor/texlyre-busytex  TeX 엔진 JS 래퍼
```

## 라이선스

AGPL-3.0-or-later. TeX 엔진으로 [TeXlyre BusyTeX](https://github.com/TeXlyre/texlyre-busytex)(AGPL-3.0)를 사용하며, 이는 [BusyTeX](https://github.com/busytex/busytex)(MIT)에서 파생되었습니다.
함께 묶인 라이브러리: CodeMirror(MIT), PDF.js(Apache-2.0), node-diff3(MIT), fflate(MIT).
