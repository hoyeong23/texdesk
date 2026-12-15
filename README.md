# TeXDesk

Overleaf처럼 쓰는 브라우저용 LaTeX 편집기입니다. 화면은 GitHub Pages에서, 계정과 논문은 Supabase(무료 요금제)에 저장됩니다.

**우리 연구실용으로 따로 쓰고 싶다면** → [내 TeXDesk 만들기](#내-texdesk-만들기). 템플릿으로 복사해서 자기 Supabase에 연결하면 됩니다.

- **브라우저 안에서 컴파일** — TeX Live 2026(pdfLaTeX · XeLaTeX · LuaLaTeX · BibTeX · Biber)이 WebAssembly로 실행됩니다. 설치할 것이 없습니다.
- **회원과 프로젝트** — 이메일과 비밀번호로 가입하고, 자기 프로젝트를 만들고, 다른 회원을 초대합니다. 초대받지 않은 사람은 볼 수 없습니다.
- **함께 편집** — 입력을 멈추면 바로 저장되고, 다른 멤버의 수정은 몇 초 안에 화면에 반영됩니다. 서로 다른 줄의 수정은 자동으로 합쳐집니다.
- **변경 기록** — 파일별 이전 버전을 보고 되돌릴 수 있습니다.
- **메모** — 글자를 선택해 메모를 남기고, 답글을 달고, 해결됨으로 표시합니다. 왼쪽 메모 패널에서는 메모가 해당 줄 옆에 나란히 놓여 글과 함께 스크롤됩니다.
- **채팅** — 같은 프로젝트의 멤버끼리 편집 화면 안에서 대화합니다.
- **목차와 레이아웃** — 열린 파일의 `\section` 목차로 바로 이동하고, 편집기만 · PDF만 · 나란히 보기 · 집중 모드를 고릅니다.
- **접속자 표시** — 지금 같은 프로젝트를 보고 있는 멤버와 그 사람의 커서 위치가 보입니다.
- **미리보기** — 편집기에서 수식, 표, 그림 명령 위에 마우스를 올리면 렌더링된 모습이 뜹니다.
- **PDF에서 원본으로** — PDF를 더블클릭(또는 Ctrl+클릭)하면 편집기가 그 부분의 원본 줄로 이동합니다.
- **PDF 글자 선택** — 미리보기의 글자를 끌어서 선택하고 복사할 수 있습니다.
- **편집기 색 테마** — TextMate, Eclipse, Dracula, Monokai, Solarized, Tomorrow Night 등 40여 가지 색 조합을 고를 수 있습니다.
- **로컬 폴더와 동기화** — 프로젝트를 내 컴퓨터 폴더로 받아 Claude Code 같은 로컬 도구로 고치고 다시 올릴 수 있습니다(API 키 불필요).
- **AI 수정** — 자기 Claude API 키를 연결하면 Claude가 LaTeX 수정안을 냅니다. 바뀌기 전과 후를 비교해 보고, 고른 것만 파일에 적용합니다.

## 쓰는 법

### 가입

1. 사이트를 열고 회원가입을 합니다. **가장 먼저 가입한 사람이 관리자**가 됩니다.
2. 관리자는 오른쪽 위 자기 이름을 눌러 **가입 코드**를 정합니다. 이 코드를 아는 사람만 가입할 수 있습니다. 비워 두면 새 가입이 막힙니다.
3. 연구실 인원에게 사이트 주소와 가입 코드를 알려 줍니다.

비밀번호를 잊었을 때 메일로 재설정하는 기능은 없습니다(무료 요금제는 메일 발송이 제한됩니다). 관리자가 Supabase 대시보드 → Authentication → Users에서 해당 계정을 지우면 같은 이메일로 다시 가입할 수 있습니다. 그 사람이 주인인 프로젝트는 지우기 전에 ZIP으로 내려받아 두세요.

### 프로젝트와 초대

- **새 프로젝트**를 누르면 기본 논문 템플릿으로 시작합니다. 기존 파일은 파일 목록에 끌어다 놓으면 올라갑니다.
- 편집 화면의 **공유** 버튼에서 다른 회원의 이메일을 넣어 초대합니다. 권한은 "편집 가능"과 "읽기 전용" 두 가지입니다.
- 초대, 권한 변경, 내보내기, 프로젝트 삭제는 프로젝트 주인만 할 수 있습니다. 멤버는 스스로 나갈 수 있습니다.

### 메모, 채팅, 접속자

- 편집기에서 글자를 선택하면 옆에 **메모 남기기** 버튼이 뜹니다(`Ctrl+Alt+M`). 메모가 달린 글자는 노란색으로 표시되고, 누르면 메모와 답글이 보입니다.
- 화면 맨 왼쪽 줄의 **말풍선 버튼(메모)**을 누르면 메모 패널이 열립니다. **현재 파일** 탭에서는 열려 있는 파일의 메모가 각자 달린 줄과 같은 높이에 놓이고, 편집기를 스크롤하면 함께 움직입니다. 메모를 누르면 그 자리에서 펼쳐져 답글을 달거나 해결됨으로 표시할 수 있고, 편집기는 그 줄로 이동합니다. 메모가 한곳에 몰려 있으면 펼친 메모가 제 줄에 맞고 나머지가 위아래로 비켜 섭니다.
- 메모 패널의 **전체 보기** 탭은 프로젝트의 모든 메모를 파일별로 보여 줍니다(해결된 메모는 체크하면 보입니다). 항목을 누르면 그 위치로 이동합니다.
- 맨 왼쪽 줄의 **말풍선 두 개 버튼(채팅)**을 누르면 채팅 패널이 열립니다. `Enter`로 보내고 `Shift+Enter`로 줄을 바꿉니다. 패널을 닫아 둔 동안 온 메시지 수는 버튼에 숫자로 표시됩니다. 새 메시지는 2~3초 안에 도착하고, 프로젝트마다 최근 2000개까지 보관됩니다. 읽기 전용 멤버도 쓸 수 있습니다.
- 채팅 패널 위쪽의 **휴지통 버튼**은 프로젝트 주인에게만 보이고, 그 프로젝트의 채팅 내역을 모두 지웁니다. 누르면 정말 지울지 한 번 더 묻습니다. 지운 내역은 모든 멤버의 화면에서 사라지고 되돌릴 수 없습니다.
- 메모는 읽기 전용 멤버도 남길 수 있습니다. 해결 표시는 작성자와 편집 가능한 멤버가, 삭제는 작성자와 프로젝트 주인이 할 수 있습니다.
- 메모는 선택한 글자를 기억해 두었다가 그 글자를 찾아 표시합니다. 메모가 달린 글자를 편집기에서 고치면 메모도 따라갑니다. 글자를 통째로 지우면 메모는 목록에만 "원문이 바뀜"으로 남습니다.
- 다른 멤버가 같은 프로젝트를 열고 있으면 위쪽에 이름 첫 글자가 든 동그라미가 뜨고, 편집기에는 그 사람의 커서와 선택 영역이 색으로 표시됩니다. 동그라미를 누르면 그 사람이 보고 있는 곳으로 이동합니다. 위치는 2~3초마다 갱신됩니다.

### 미리보기, PDF에서 원본으로, 색 테마, 레이아웃

- **수식**: `$...$`, `\[...\]`, `equation`·`align` 같은 환경 위에 마우스를 올리면 렌더링된 수식이 뜹니다. 프로젝트 안의 `\newcommand` 정의도 반영합니다. TeX을 돌리는 것이 아니라 KaTeX로 그리므로, 일부 패키지 명령은 표현되지 않을 수 있습니다(그 경우 미리보기 아래에 알려 줍니다).
- **표**: `tabular` 안에 마우스를 올리면 표 모양이 뜹니다. 줄, 정렬, `\multicolumn`, `\multirow`를 반영한 대략적인 모습입니다.
- **그림**: `\includegraphics{...}` 위에 마우스를 올리면 그림이 뜹니다(PNG, JPG, PDF 첫 쪽 등). `\graphicspath`도 따릅니다.
- 미리보기는 설정(오른쪽 위 ≡)의 **수식·표·그림 미리보기**에서 끌 수 있습니다.
- **PDF → 원본**: 컴파일한 뒤 PDF의 글자를 더블클릭하거나 Ctrl+클릭하면 편집기가 해당 파일의 그 줄을 열고 잠깐 강조합니다. 클릭한 단어가 그 줄에 있으면 단어를 선택합니다. 컴파일 후에 원본을 고쳤다면 줄이 조금 어긋날 수 있으니 다시 컴파일하세요.
- **PDF 글자 선택**: 미리보기 위에서 마우스를 끌면 글자가 선택되고, `Ctrl+C`로 복사됩니다. 여러 줄이나 여러 쪽에 걸쳐서도 됩니다. 수식과 표는 글자 순서가 어긋나게 복사될 수 있고, 그림 안의 글자는 선택되지 않습니다. 더블클릭은 그대로 원본 줄로 이동하는 데 쓰입니다.
- **편집기 색**: 설정의 **편집기 색**에서 고릅니다. 편집기 영역만 바뀌고 나머지 화면은 밝게/어둡게 테마를 따릅니다. 밝은 색 17가지와 어두운 색 25가지가 있고, 명령·인수·수식이 뚜렷이 구분되는 **TextMate**(파란 명령, 청록 인수)도 여기에 있습니다.
- **목차**: 파일 목록 아래에 열린 파일의 `\part`~`\subparagraph` 제목이 단계별로 들여써져 나옵니다. 제목을 누르면 그 줄로 이동하고, 커서가 있는 절이 강조됩니다. 파일 목록과의 경계선을 끌어 높이를 바꾸고, "목차" 글자를 눌러 접습니다.
- **레이아웃**: 위쪽 **레이아웃** 버튼에서 "나란히 보기", "편집기만", "PDF만"을 고릅니다. "PDF를 새 탭에서 열기"는 방금 컴파일한 PDF를 브라우저의 새 탭으로 엽니다(다시 컴파일해도 그 탭은 바뀌지 않습니다). "집중 모드"(`Ctrl+Alt+F`)는 위쪽 줄과 왼쪽 패널을 숨기고 글과 미리보기만 남깁니다. 왼쪽 아래의 "집중 모드 끝내기"나 같은 단축키로 돌아옵니다.

### AI에게 수정 맡기기

- 위쪽 **AI** 버튼이나 미리보기 칸의 **AI** 탭(`Ctrl+Alt+A`)을 엽니다. 처음에는 Claude API 키를 묻습니다. [Claude Console](https://platform.claude.com/keys/api-keys)에서 만든 키(`sk-ant-…`)를 붙여 넣으면 됩니다.
- **Claude 구독(Pro·Max)이나 Claude Code 로그인으로는 연결할 수 없습니다.** Anthropic 정책상 다른 앱에서 구독 로그인을 쓸 수 없어서 API 키만 받습니다. 요금은 쓴 만큼 그 Console 계정에 청구되고 구독 요금과는 별개입니다.
- 키는 그 브라우저에만 저장됩니다("이 브라우저에 기억하기"를 끄면 탭을 닫을 때 지워집니다). TeXDesk의 데이터베이스나 다른 멤버에게 전달되지 않고, 요청은 브라우저에서 Anthropic으로 바로 갑니다.
- 요청할 때마다 **열려 있는 파일의 내용과 프로젝트의 파일 이름 목록**이 Anthropic으로 전송됩니다. "다른 .tex 파일도 함께 보내기"를 켜면 그 파일들도, "컴파일 메시지 첨부"를 켜면 오류·경고 목록도 함께 갑니다.
- 편집기에서 일부를 선택하고 요청하면 그 부분만, 선택 없이 요청하면 열려 있는 파일 전체가 대상입니다. 무엇이 대상인지는 입력창 위에 표시됩니다.
- Claude가 낸 수정안은 하나씩 카드로 뜹니다. 바뀌기 전과 후가 단어 단위로 비교되고, **적용**을 누른 것만 파일에 들어갑니다. **건너뛰기**와 **남은 N개 모두 적용**도 있습니다. 카드의 "수정 N · M줄"을 누르면 편집기가 그 자리를 보여 줍니다.
- 적용한 수정은 편집기에서 `Ctrl+Z`로 되돌립니다(모두 적용한 것은 한 번에 되돌아갑니다). 수정안이 떠 있는 동안 그 부분을 직접 고치면 카드가 "원문이 바뀌어 적용할 수 없습니다"로 바뀝니다.
- 읽기 전용 멤버는 수정안을 볼 수만 있고 적용할 수 없습니다.
- 모델(Opus · Sonnet · Haiku)은 탭 위쪽에서 고릅니다. 입력창 아래에 이 대화에서 쓴 토큰 수와 대략의 금액이 나옵니다. 실제 청구액은 Claude Console에서 확인하세요.
- Claude는 컴파일을 하거나 PDF·그림을 볼 수 없습니다. 수정이 맞는지는 적용한 뒤 컴파일해서 확인하세요.

### 내 컴퓨터의 Claude로 고치기 (동기화 도구)

사이트의 AI 탭은 API 키가 필요합니다. 키 없이 **Claude 구독(Pro·Max·Team)** 으로 고치고 싶다면, 프로젝트를 내 컴퓨터 폴더로 받아 Claude Code(터미널이나 Claude 데스크톱 앱)로 고친 뒤 다시 올리면 됩니다. [`tools/texdesk_sync.py`](tools/texdesk_sync.py) 파일 하나가 그 일을 합니다. Python 3과 git만 있으면 되고 따로 설치할 것은 없습니다.

```sh
python texdesk_sync.py login https://hoyeong23.github.io/texdesk/   # 한 번만. 이메일과 비밀번호를 묻습니다
python texdesk_sync.py projects                                     # 내 프로젝트 목록
python texdesk_sync.py pull "프로젝트 이름" paper                   # paper 폴더로 받기

cd paper          # 이 폴더를 Claude Code로 열고 "서론을 다듬어줘"처럼 요청합니다
python ../texdesk_sync.py status    # 무엇이 바뀌었는지
python ../texdesk_sync.py push      # 고친 파일 올리기
python ../texdesk_sync.py pull      # 다른 멤버가 저장한 내용 받기
```

- 주소에는 자기 연구실 TeXDesk 사이트 주소를 넣습니다. 로그인은 사이트와 같은 계정입니다.
- 비밀번호는 이 프로그램에 직접 입력하며 저장되지 않습니다. 컴퓨터에는 로그인 세션만 `~/.texdesk/sessions.json`에 남고, `logout`으로 지웁니다.
- `push`는 먼저 다른 멤버의 저장을 받아 합친 다음 올립니다. 서로 다른 줄의 수정은 자동으로 합쳐지고, 같은 줄을 고쳤으면 올리지 않고 멈춥니다. 파일 안의 `% <<<<<<<` 표시를 정리한 뒤 다시 `push` 하세요.
- 올린 내용은 사이트의 **변경 기록**에 남으므로 되돌릴 수 있습니다. 사이트를 열어 둔 멤버 화면에도 몇 초 안에 반영됩니다.
- 로컬에서 컴파일하며 생긴 파일(`.aux`, `.log`, `main.tex` 옆의 `main.pdf` 등)과 `CLAUDE.md`, 점(`.`)으로 시작하는 파일은 올리지 않습니다.
- 프로젝트 파일의 절반 넘게 지워지는 `push`는 실수일 수 있어 막습니다. 정말 지우려면 `push --allow-delete`.
- 읽기 전용 멤버는 받기만 할 수 있습니다.
- Claude Code에게 "고친 뒤 `python ../texdesk_sync.py push`까지 실행해줘"라고 하면 올리는 것까지 맡길 수 있습니다.

### 단축키

| 동작 | 방법 |
| --- | --- |
| 컴파일 | `Ctrl+Enter` 또는 컴파일 버튼 |
| 저장 + 컴파일 | `Ctrl+S` (자동 저장이 켜져 있으면 저장은 알아서 됩니다) |
| 굵게 / 기울임 | `Ctrl+B` / `Ctrl+I` |
| 찾기 / 바꾸기 | `Ctrl+F` |
| 메모 남기기 | 글자 선택 후 `Ctrl+Alt+M` |
| AI에게 수정 요청 | `Ctrl+Alt+A` (일부를 선택하고 누르면 그 부분이 대상) |
| PDF에서 원본 줄로 이동 | PDF 더블클릭 또는 `Ctrl+클릭` |
| PDF 글자 선택 / 복사 | PDF 위에서 끌기, `Ctrl+C` |
| PDF 크기 | 미리보기 위쪽의 ↔(너비 맞춤) · ↕(높이 맞춤) · 돋보기, 또는 배율 글자를 눌러 선택 |
| 자동완성 | `\` 입력, `\cite{` · `\ref{` · `\includegraphics{` 안에서는 프로젝트의 키·라벨·파일 |
| 그림 올리기 | 파일 목록에 끌어다 놓기 또는 올리기 버튼 |
| 왼쪽 패널 고르기 / 닫기 | 맨 왼쪽 줄의 버튼(파일 · 메모 · 채팅)으로 고르고, 켜진 버튼을 다시 누르거나 패널 위쪽의 창 모양 버튼을 누르면 닫힙니다 (이 브라우저에 기억됩니다) |
| 집중 모드 | `Ctrl+Alt+F` 또는 레이아웃 → 집중 모드 |
| 컴파일러 선택 | 컴파일 버튼 옆 ▾, 또는 메인 파일 첫머리에 `% !TEX program = xelatex` |
| 메인 파일 지정 | 파일의 ⋯ 메뉴 → 메인 파일로 지정 (기본: `\documentclass`가 있는 최상위 `.tex`) |

## 알아 둘 점

- **동시 편집은 "몇 초 단위" 동기화입니다.** 글자 하나하나가 실시간으로 보이지는 않고, 저장(입력을 멈춘 뒤 약 1.5초) 후 다른 멤버 화면에 반영됩니다.
- **같은 줄을 두 사람이 동시에 고치면** 두 버전이 모두 남고 `% <<<<<<<` / `% =======` / `% >>>>>>>` 주석으로 표시됩니다. 주석이라 컴파일은 계속 됩니다. 하나를 골라 정리하세요.
- **첫 실행 시 TeX 엔진을 내려받습니다.** 약 125 MB이고, `booktabs`·`tikz` 등 흔한 패키지를 쓰면 약 200 MB짜리 묶음으로 바뀝니다. 한 번 받으면 브라우저에 캐시됩니다.
- **저널 클래스·한글 등 묶음에 없는 패키지**(IEEEtran, revtex, elsarticle, kotex …)는 TeXlyre 프로젝트가 운영하는 공개 서버 `texlive2026.texlyre.org`에서 필요한 파일만 받아옵니다. 요청하는 **파일 이름**만 전송되며 논문 내용은 전송되지 않습니다. 설정에서 끌 수 있고, 끈 경우에는 `.cls`/`.sty` 파일을 프로젝트에 직접 넣으면 됩니다.
- 첫 오류에서 컴파일이 멈춥니다(`-halt-on-error`). 로그 탭에서 오류를 누르면 해당 줄로 이동합니다.
- `minted`처럼 외부 프로그램을 실행해야 하는 패키지(shell escape)는 지원하지 않습니다.
- **무료 요금제 한도**는 프로젝트 전체가 함께 씁니다: 글과 기록 500 MB, 그림 1 GB. 변경 기록은 파일당 최근 150개까지 남습니다. 파일 하나는 50 MB까지입니다.
- **남은 용량**은 관리자가 오른쪽 위 자기 이름을 누르면 보입니다(데이터베이스와 파일 저장소 각각).
- **무료 요금제는 자동 백업이 없습니다.** 중요한 논문은 내려받기 → ZIP으로 가끔 받아 두세요.
- **Supabase는 일주일간 사용이 없으면 프로젝트를 일시정지합니다.** `.github/workflows/keepalive.yml`이 주 2회 접속해서 이를 막습니다. 그래도 정지됐다면 Supabase 대시보드에서 Restore를 누르면 됩니다.

## 내 TeXDesk 만들기

무료 Supabase 하나를 여러 연구실이 같이 쓰면 금방 용량이 찹니다. 이 저장소는 템플릿이라, 누구나 **자기 GitHub와 자기 Supabase로 따로** 띄울 수 있습니다. 비용은 들지 않고 코드를 고칠 필요도 없습니다. 약 10분 걸립니다.

**1. 저장소 복사** — 이 저장소 위쪽의 **Use this template → Create a new repository**를 누릅니다. 공개(Public)로 만드세요. 무료 계정의 GitHub Pages는 공개 저장소에서만 됩니다.

**2. Supabase 프로젝트 만들기** — [supabase.com](https://supabase.com)에 가입하고 New project를 만듭니다(무료 요금제, 지역은 Seoul 권장).

**3. 데이터베이스 준비** — Supabase 대시보드 → **SQL Editor**에서
1. [`supabase/schema.sql`](supabase/schema.sql) 내용을 전부 붙여 넣고 Run,
2. 이어서 [`supabase/live.sql`](supabase/live.sql)(메모, 채팅, 접속자 표시)도 같은 방법으로 Run 합니다. 예전에 설치한 곳에서 채팅과 채팅 내역 지우기를 쓰려면 이 파일을 한 번 더 Run 하면 됩니다(여러 번 실행해도 안전합니다).

둘 다 여러 번 실행해도 안전합니다.

**4. 이메일 확인 끄기** — Authentication → Sign In / Providers → User Signups에서 **Confirm email**을 끕니다.

**5. 키 두 개 복사** — Supabase 왼쪽 아래 톱니바퀴(Project Settings)에서
- **API Keys** → Publishable key의 **`sb_publishable_...`** 값 (예전 화면에서는 `anon` `public` 키)
- **Data API** → **API URL** (`https://xxxx.supabase.co/rest/v1/`. 끝의 `/rest/v1/`은 붙은 채로 넣어도 됩니다)

를 복사합니다. 둘 다 공개되어도 되는 값입니다. **`service_role` / secret 키는 어디에도 넣지 마세요.**

**6. GitHub에 키 넣기** — 1번에서 만든 내 저장소 → Settings → Secrets and variables → Actions → **Variables** 탭 → New repository variable로 두 개를 만듭니다.

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | API URL (Project URL) |
| `SUPABASE_KEY` | publishable 키 |

(Secrets가 아니라 **Variables** 탭입니다.)

**7. 배포 켜기** — Settings → Pages → Source를 **GitHub Actions**로 바꿉니다. 그다음 Actions 탭 → **Deploy to GitHub Pages** → Run workflow를 누릅니다(저장소를 만들 때 자동으로 돈 첫 배포는 이 설정 전이라 실패해 있을 수 있는데, 무시해도 됩니다). 2~3분 뒤 `https://<내 아이디>.github.io/<저장소 이름>/`에서 열립니다.

**8. 첫 가입** — 사이트에서 가장 먼저 가입한 사람이 관리자가 됩니다. 위의 [가입](#가입) 순서대로 가입 코드를 정하고 사람들을 부르면 됩니다.

이후 `main`에 push할 때마다 자동으로 다시 배포됩니다. 일주일 넘게 안 써도 Supabase가 멈추지 않도록 keepalive 워크플로가 같은 변수를 써서 주 2회 접속합니다.

> 원본 저장소의 개선 사항을 받아 오려면, 내 저장소에서 원본을 remote로 추가해 병합하면 됩니다: `git remote add upstream https://github.com/hoyeong23/texdesk.git` → `git pull upstream main`. 데이터베이스가 바뀐 경우에는 `schema.sql`·`live.sql`을 SQL Editor에서 다시 실행하세요.

TeX 엔진(약 520 MB 압축 파일)은 git에 넣지 않고 배포 워크플로가 내려받습니다.

### 보안 구조

표에는 행 수준 보안(RLS)이 켜져 있고 정책이 하나도 없어서, 브라우저가 표를 직접 읽거나 쓸 수 없습니다. 모든 접근은 `schema.sql`의 `tex_*` 함수를 거치며, 각 함수가 호출한 사람(`auth.uid()`)과 그 사람의 프로젝트 권한을 확인합니다. 그림은 Storage의 비공개 버킷에 `<프로젝트 id>/<내용 해시>` 이름으로 들어가고, 프로젝트 멤버만 읽을 수 있습니다.

### 로컬에서 실행

```sh
# TeX 엔진 받기 (한 번만)
curl -L -o engine.tar.gz https://github.com/TeXlyre/texlyre-busytex/releases/download/assets-v1.4.1/busytex-assets.tar.gz
tar -xzf engine.tar.gz -C vendor && rm engine.tar.gz

python -m http.server 8173
# http://localhost:8173 을 엽니다
```

로컬에서 실제 Supabase에 붙이려면 `config.js`에 URL과 publishable 키를 적으면 됩니다. 이 변경은 커밋하지 마세요(`git update-index --skip-worktree config.js`로 git이 무시하게 할 수 있습니다).

실제 Supabase 대신 로컬 가짜 서버로 시험하려면:

```sh
cd build && npm install && cd ..
node tests/mock_supabase.mjs 8175                  # schema.sql과 live.sql을 메모리 안의 Postgres에서 그대로 실행합니다
node tests/schema_test.mjs http://localhost:8175   # 권한 규칙 검사 (가짜 서버 전용, 데이터를 지우고 시작합니다)
python tests/sync_test.py http://localhost:8175    # 동기화 도구 검사 (가짜 서버 전용, 데이터를 지우고 시작합니다)
```

그리고 `http://localhost:8173`의 브라우저 콘솔에서 `localStorage.setItem('texdesk.backend', JSON.stringify({url: 'http://localhost:8175'}))`를 실행하면 로컬에서 띄운 편집기가 가짜 서버를 씁니다. 이 설정은 localhost에서 열었을 때만 적용됩니다.

AI 탭을 Claude API 없이(요금 없이) 시험하려면 `node tests/mock_anthropic.mjs 8176`을 띄우고, 브라우저 콘솔에서 `localStorage.setItem('texdesk.ai.baseUrl', JSON.stringify('http://localhost:8176'))`를 실행한 뒤, 그 파일 위쪽에 적힌 `TEST_KEY`(지어낸 값)로 연결합니다. 요청 글에 넣는 단어에 따라 답이 달라집니다(파일 머리말 참고). 이 설정도 localhost에서 열었을 때만 적용됩니다.

`node tests/devserver.mjs 8180`은 이 폴더를 그대로 서비스하면서 여기에 없는 파일(TeX 엔진)을 공개 사이트에서 가져오므로, 엔진을 따로 받지 않고 `http://localhost:8180/#/local`에서 바로 시험할 수 있습니다.

편집기 라이브러리(`lib/`)를 다시 묶으려면: `cd build && npm install && npm run build`

## 구성

```
index.html, css/        화면
config.js               Supabase 프로젝트 주소와 공개 키 (저장소에서는 비워 두고, 배포 때 저장소 변수로 채움)
supabase/schema.sql     데이터베이스 표, 권한 검사 함수, 그림 저장소 규칙
supabase/live.sql       메모, 채팅, 접속자 위치 (schema.sql 다음에 실행)
src/main.js             라우팅, 로그인·회원가입, 프로젝트 목록
src/workspace.js        편집 화면 (왼쪽 패널, 목차, 레이아웃, 미리보기, 공유·기록·설정 대화상자)
src/project.js          파일 상태와 동기화 (받기 · diff3 병합 · 저장)
src/store.js            브라우저 저장소 (파일 캐시, 체험 프로젝트, 지난 PDF, 받아온 TeX 패키지)
src/backend.js          Supabase 호출 (계정, 프로젝트, 멤버, 파일, 기록, 메모)
src/live.js             메모(리뷰 패널 포함)와 접속자 표시
src/chat.js             멤버 채팅
src/account.js          계정 대화상자, 오류 문구
src/compiler.js         TeX 엔진 호출, 받아온 패키지 기억, 로그 해석
src/editor.js           CodeMirror 6 편집기, LaTeX 자동완성
src/pdfview.js          PDF.js 미리보기 (끌어서 선택하는 글자 층 포함)
src/preview.js          수식·표·그림 마우스 오버 미리보기
src/synctex.js          PDF 위치를 원본 줄로 바꾸는 SyncTeX 해석
src/ai.js               Claude API 호출 (키 보관, 요청·스트리밍, 수정안을 파일에서 찾기, 대화 상태)
src/aipanel.js          AI 탭 (키 연결, 대화, 수정안 카드)
lib/                    묶어 둔 서드파티 라이브러리 (CodeMirror, PDF.js, KaTeX, node-diff3, fflate, supabase-js, Claude SDK)
vendor/texlyre-busytex  TeX 엔진 JS 래퍼
tools/texdesk_sync.py   프로젝트를 로컬 폴더와 맞추는 명령줄 도구 (받기 · 병합 · 올리기)
tests/                  로컬 가짜 서버(Supabase, Claude API), 개발용 서버, 권한 규칙 검사
```

## 라이선스

AGPL-3.0-or-later. TeX 엔진으로 [TeXlyre BusyTeX](https://github.com/TeXlyre/texlyre-busytex)(AGPL-3.0)를 사용하며, 이는 [BusyTeX](https://github.com/busytex/busytex)(MIT)에서 파생되었습니다.
함께 묶인 라이브러리: CodeMirror(MIT), PDF.js(Apache-2.0), KaTeX(MIT, 글꼴은 SIL OFL 1.1), node-diff3(MIT), fflate(MIT), supabase-js(MIT), Claude SDK(`@anthropic-ai/sdk`, Apache-2.0).
