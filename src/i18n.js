// Interface text in Korean and English. `t('key', {name: value})` fills {name} placeholders.

const STRINGS = {
  // general
  ok: ['확인', 'OK'],
  cancel: ['취소', 'Cancel'],
  close: ['닫기', 'Close'],
  create: ['만들기', 'Create'],
  open: ['열기', 'Open'],
  retry: ['다시 시도', 'Try again'],
  loading: ['불러오는 중…', 'Loading…'],
  more: ['더 보기', 'More actions'],
  logout: ['로그아웃', 'Sign out'],
  allProjects: ['프로젝트 목록', 'All projects'],

  // top bar
  compile: ['컴파일', 'Compile'],
  compiling: ['컴파일 중…', 'Compiling…'],
  compileOptions: ['컴파일 옵션', 'Compile options'],
  share: ['공유', 'Share'],
  history: ['기록', 'History'],
  download: ['내려받기', 'Download'],
  settings: ['설정', 'Settings'],
  demoProject: ['체험 프로젝트', 'Demo project'],
  readOnly: ['읽기 전용', 'Read only'],

  // save status
  statusSynced: ['GitHub에 저장됨', 'Saved to GitHub'],
  statusLocal: ['이 브라우저에 저장됨', 'Saved in this browser'],
  statusDirty: ['저장 안 된 변경사항', 'Unsaved changes'],
  statusSaving: ['저장 중…', 'Saving…'],
  statusPulling: ['변경사항 받는 중…', 'Receiving changes…'],
  statusError: ['저장 실패 · 눌러서 다시 시도', 'Save failed · click to retry'],
  statusOffline: ['오프라인 · 연결되면 저장', 'Offline · will save when online'],
  saveNow: ['지금 저장', 'Save now'],
  saveFailed: ['저장하지 못했습니다', 'Could not save'],

  // files
  files: ['파일', 'Files'],
  newFile: ['새 파일', 'New file'],
  newFileHere: ['이 폴더에 새 파일', 'New file here'],
  upload: ['파일 올리기', 'Upload files'],
  uploadHere: ['이 폴더에 올리기', 'Upload here'],
  rename: ['이름 바꾸기', 'Rename'],
  delete: ['삭제', 'Delete'],
  deleteFolder: ['폴더 삭제', 'Delete folder'],
  setMain: ['메인 파일로 지정', 'Set as main file'],
  mainFile: ['메인 파일', 'Main file'],
  downloadFile: ['이 파일 내려받기', 'Download this file'],
  noFiles: ['파일이 없습니다.', 'No files yet.'],
  noFileOpen: ['왼쪽에서 파일을 선택하세요.', 'Select a file on the left.'],
  fileNameLabel: ['파일 경로 (폴더는 / 로 구분)', 'File path (use / for folders)'],
  invalidName: ['사용할 수 없는 이름입니다.', 'That name cannot be used.'],
  nameTaken: ['같은 이름의 파일이 이미 있습니다.', 'A file with that name already exists.'],
  deleteConfirm: ['"{name}"을(를) 삭제할까요? ({count}개 파일) GitHub 기록에서는 복구할 수 있습니다.', 'Delete "{name}"? ({count} file(s)) It can be restored from the GitHub history.'],
  overwriteConfirm: ['"{name}" 파일이 이미 있습니다. 덮어쓸까요?', '"{name}" already exists. Replace it?'],
  overwrite: ['덮어쓰기', 'Replace'],
  uploaded: ['파일 {count}개를 올렸습니다.', 'Uploaded {count} file(s).'],
  tooLarge: ['"{name}"은(는) 50MB를 넘어 올릴 수 없습니다.', '"{name}" is larger than 50 MB and was skipped.'],
  fileSkipped: ['파일이 너무 커서 불러오지 않았습니다.', 'This file is too large and was not loaded.'],

  // preview and log
  log: ['로그', 'Log'],
  previewEmpty: ['컴파일하면 여기에 PDF가 표시됩니다.', 'The PDF appears here after you compile.'],
  zoomIn: ['확대', 'Zoom in'],
  zoomOut: ['축소', 'Zoom out'],
  engineLoading: ['TeX 엔진을 준비하는 중입니다. 처음 한 번만 내려받습니다.', 'Preparing the TeX engine. This download happens only once.'],
  noMainFile: ['컴파일할 .tex 파일이 없습니다.', 'There is no .tex file to compile.'],
  logSuccess: ['컴파일 성공', 'Compiled successfully'],
  logErrors: ['오류 {count}개', '{count} error(s)'],
  logWarnings: ['경고 {count}개', '{count} warning(s)'],
  severity_error: ['오류', 'Error'],
  severity_warning: ['경고', 'Warning'],
  severity_info: ['참고', 'Note'],
  rawLog: ['전체 로그 보기', 'Full log'],
  autoCompile: ['입력을 멈추면 자동 컴파일', 'Compile automatically when typing stops'],
  downloadPdf: ['PDF 내려받기', 'Download PDF'],
  downloadZip: ['소스 전체 (.zip)', 'Source files (.zip)'],
  compileFirst: ['먼저 컴파일해 주세요.', 'Compile first.'],

  // collaboration
  coauthor: ['공저자', 'A co-author'],
  remoteApplied: ['{author}님의 변경사항을 반영했습니다. (파일 {count}개)', 'Applied changes from {author} ({count} file(s)).'],
  conflictNotice: ['같은 부분을 동시에 수정한 곳이 {count}군데 있습니다. "% <<<<<<<" 표시를 찾아 정리해 주세요.', '{count} place(s) were edited by two people at once. Look for "% <<<<<<<" and tidy up.'],
  conflictMine: ['내 수정', 'my edit'],
  conflictTheirs: ['공저자 수정', "co-author's edit"],

  // share dialog
  shareTitle: ['공저자와 공유', 'Share with co-authors'],
  copyLink: ['링크 복사', 'Copy link'],
  linkCopied: ['링크를 복사했습니다.', 'Link copied.'],
  shareStep1: ['GitHub 저장소에 공저자를 Collaborator로 초대합니다.', 'Invite your co-author to the GitHub repository as a collaborator.'],
  shareInvite: ['초대 페이지 열기', 'Open the invite page'],
  shareStep2: ['위 링크를 공저자에게 보냅니다.', 'Send them the link above.'],
  shareStep3: ['공저자는 링크를 열고 자신의 GitHub 토큰을 한 번만 입력하면 됩니다.', 'They open the link and enter their own GitHub token once.'],
  shareToken: ['토큰 만들기', 'Create a token'],
  sharePrivateNote: ['비공개 저장소입니다. 초대받은 사람만 논문을 볼 수 있습니다.', 'This repository is private. Only invited people can see the paper.'],
  sharePublicNote: ['공개 저장소입니다. 누구나 논문 소스를 볼 수 있으니, 미공개 논문이라면 저장소를 비공개로 바꾸세요.', 'This repository is public: anyone can read the source. Make it private for unpublished work.'],
  noHistory: ['아직 기록이 없습니다.', 'No history yet.'],

  // invite links
  inviteTitle: ['초대 링크 (공저자는 GitHub 계정이 없어도 됩니다)', 'Invite link (co-authors need no GitHub account)'],
  inviteIntro: ['이 저장소에만 쓸 수 있는 토큰을 링크에 담아 보냅니다. 공저자는 링크를 열기만 하면 바로 편집할 수 있습니다.', 'The link carries a token that works for this repository only. Co-authors just open it and start editing.'],
  inviteStep1: ['이 저장소 전용 토큰을 만듭니다:', 'Create a token for this repository only:'],
  inviteTokenCreate: ['토큰 만들기', 'Create token'],
  inviteStep1Detail: ['Repository access → "Only select repositories" → {repo} 선택, Permissions → Contents → "Read and write"', 'Repository access → "Only select repositories" → pick {repo}; Permissions → Contents → "Read and write"'],
  inviteStep2: ['만든 토큰을 붙여 넣고 링크를 만듭니다. 비밀번호를 정하면 링크와 비밀번호가 모두 있어야 열립니다.', 'Paste the token and create the link. With a password, both the link and the password are needed.'],
  inviteTokenLabel: ['저장소 전용 토큰', 'Repository token'],
  invitePasswordOptional: ['비밀번호 (선택)', 'Password (optional)'],
  inviteCreate: ['초대 링크 만들기', 'Create invite link'],
  inviteReady: ['초대 링크가 준비됐습니다. 공저자에게 보내세요.', 'The invite link is ready. Send it to your co-authors.'],
  inviteReadyPassword: ['초대 링크가 준비됐습니다. 링크와 비밀번호를 따로 전달하세요.', 'The invite link is ready. Send the link and the password separately.'],
  inviteClassicRefused: ['일반(classic) 토큰은 계정의 모든 저장소에 접근할 수 있어 초대 링크에 쓸 수 없습니다. 위 링크로 저장소 전용 토큰을 만들어 주세요.', 'Classic tokens reach every repository in your account and cannot be used in an invite link. Create a repository token with the link above.'],
  inviteNoWrite: ['이 토큰으로는 저장소에 쓸 수 없습니다. Contents 권한이 "Read and write"인지 확인해 주세요.', 'This token cannot write to the repository. Check that Contents is set to "Read and write".'],
  inviteWarning: ['링크를 가진 사람은 누구나 이 저장소를 읽고 고칠 수 있습니다. 링크를 무효로 하려면 GitHub에서 토큰을 삭제하세요.', 'Anyone with the link can read and edit this repository. To cancel the link, delete the token on GitHub.'],
  inviteManage: ['토큰 관리', 'Manage tokens'],
  shareAccountTitle: ['GitHub 계정이 있는 공저자를 저장소에 직접 초대하기', 'Invite co-authors who have a GitHub account directly'],
  invitePasswordTitle: ['비밀번호가 필요합니다', 'Password required'],
  invitePasswordText: ['{repo} 초대 링크는 비밀번호로 보호되어 있습니다.', 'The invite link for {repo} is protected by a password.'],
  invitePassword: ['비밀번호', 'Password'],
  invitePasswordWrong: ['비밀번호가 맞지 않습니다.', 'That password is not correct.'],
  guestNameTitle: ['이름을 알려 주세요', 'What is your name?'],
  guestNameText: ['변경 기록에 누가 수정했는지 표시하는 데 쓰입니다.', 'It is shown in the history next to the changes you make.'],
  guestNameLabel: ['이름', 'Name'],
  guestNamePlaceholder: ['예: 홍길동', 'e.g. Jane Doe'],
  start: ['시작', 'Start'],
  invitedProjects: ['초대받은 프로젝트', 'Projects you were invited to'],
  guest: ['초대 링크', 'Invite link'],
  changeName: ['이름 바꾸기', 'Change name'],
  leaveProject: ['이 프로젝트에서 나가기', 'Leave this project'],
  errInvite: ['초대 링크가 만료되었거나 취소되었습니다. 저장소 주인에게 새 링크를 요청해 주세요.', 'This invite link has expired or was cancelled. Ask the owner for a new one.'],

  // settings
  settingsProject: ['프로젝트', 'Project'],
  settingsEditor: ['편집기', 'Editor'],
  compiler: ['컴파일러', 'Compiler'],
  autoSave: ['자동 저장', 'Save automatically'],
  autoSaveNote: ['입력을 멈추면 몇 초 뒤 GitHub에 커밋합니다.', 'Commits to GitHub a few seconds after you stop typing.'],
  remotePackages: ['없는 패키지 자동으로 받기', 'Fetch missing packages automatically'],
  remotePackagesNote: ['저널 클래스 등 기본 묶음에 없는 파일을 {host}에서 받습니다. 요청한 파일 이름만 전송되고 논문 내용은 전송되지 않습니다.', 'Files outside the built-in bundle (journal classes etc.) come from {host}. Only the requested file names are sent, never your paper.'],
  wordWrap: ['자동 줄바꿈', 'Wrap long lines'],
  fontSize: ['글자 크기', 'Font size'],
  theme: ['테마', 'Theme'],
  themeAuto: ['시스템 설정 따름', 'Match system'],
  themeLight: ['밝게', 'Light'],
  themeDark: ['어둡게', 'Dark'],
  language: ['언어', 'Language'],
  account: ['계정', 'Account'],

  // home
  heroTitle: ['GitHub 저장소에서 바로 쓰는 LaTeX 편집기', 'A LaTeX editor that lives in your GitHub repository'],
  heroLead: ['브라우저에서 편집하고 컴파일합니다. 변경사항은 GitHub에 자동 저장되고, 공저자의 수정은 몇 초 안에 화면에 반영됩니다.', 'Edit and compile in the browser. Changes are saved to GitHub automatically, and your co-authors’ edits show up within seconds.'],
  connectTitle: ['GitHub 연결', 'Connect GitHub'],
  connectTitleRepo: ['{repo} 열기', 'Open {repo}'],
  connectStep1: ['GitHub에서 접근 토큰을 만듭니다:', 'Create an access token on GitHub:'],
  tokenClassic: ['일반 토큰 (repo 권한)', 'Classic token (repo scope)'],
  tokenFine: ['저장소 한정 토큰 (본인 저장소용)', 'Fine-grained token (your own repositories)'],
  connectStep2: ['만든 토큰을 아래에 붙여 넣습니다.', 'Paste the token below.'],
  tokenLabel: ['GitHub 토큰', 'GitHub token'],
  tokenEmpty: ['토큰을 입력해 주세요.', 'Enter a token.'],
  connect: ['연결', 'Connect'],
  tokenNote: ['토큰은 이 브라우저에만 저장되며 api.github.com 으로만 전송됩니다.', 'The token is stored only in this browser and is sent only to api.github.com.'],
  tryTitle: ['먼저 써 보기', 'Try it first'],
  tryText: ['로그인 없이 예제 논문으로 편집과 컴파일을 체험합니다. 내용은 이 브라우저에만 저장됩니다.', 'Edit and compile a sample paper without signing in. It is stored only in this browser.'],
  tryButton: ['체험 프로젝트 열기', 'Open the demo project'],
  howTitle: ['이렇게 동작합니다', 'How it works'],
  how1Title: ['브라우저 안에서 컴파일', 'Compiles in the browser'],
  how1Text: ['TeX Live 2026 (pdfLaTeX · XeLaTeX · LuaLaTeX · BibTeX)이 WebAssembly로 실행됩니다. 서버가 없고, 논문은 어디에도 업로드되지 않습니다.', 'TeX Live 2026 (pdfLaTeX, XeLaTeX, LuaLaTeX, BibTeX) runs as WebAssembly. No server, and your paper is not uploaded anywhere.'],
  how2Title: ['GitHub가 저장소', 'GitHub is the storage'],
  how2Text: ['편집 내용은 저장소에 커밋으로 쌓여 언제든 이전 버전으로 돌아갈 수 있습니다.', 'Edits become commits in your repository, so every earlier version is recoverable.'],
  how3Title: ['링크로 공동 작업', 'Collaborate by link'],
  how3Text: ['프로젝트 링크를 보내면 공저자가 같은 화면에서 함께 편집합니다. 서로 다른 줄의 수정은 자동으로 합쳐집니다.', 'Send the project link and co-authors edit alongside you. Edits to different lines merge automatically.'],

  projectsTitle: ['내 저장소', 'Your repositories'],
  loadingRepos: ['저장소 목록을 불러오는 중…', 'Loading repositories…'],
  searchRepos: ['저장소 검색', 'Search repositories'],
  noRepos: ['표시할 저장소가 없습니다.', 'No repositories to show.'],
  private: ['비공개', 'Private'],
  public: ['공개', 'Public'],
  openByName: ['주소로 열기', 'Open by name'],
  invalidRepo: ['owner/repository 형식으로 입력해 주세요.', 'Use the form owner/repository.'],
  newProjectTitle: ['새 논문 시작', 'Start a new paper'],
  newProjectText: ['GitHub에서 비공개 저장소를 만든 뒤 여기서 열면 기본 템플릿을 넣어 드립니다.', 'Create a private repository on GitHub, then open it here to get a starter template.'],
  newProjectButton: ['GitHub에서 저장소 만들기', 'Create a repository on GitHub'],
  openingRepo: ['{repo} 여는 중…', 'Opening {repo}…'],
  downloadingFiles: ['파일 받는 중… {done} / {total}', 'Downloading files… {done} / {total}'],
  emptyRepoTitle: ['빈 저장소입니다', 'This repository is empty'],
  emptyRepoText: ['{repo}에 아직 파일이 없습니다. 기본 논문 템플릿으로 시작할까요?', '{repo} has no files yet. Start from a paper template?'],
  emptyRepoButton: ['템플릿으로 시작', 'Start from the template'],

  // errors
  errTitle: ['열 수 없습니다', 'Could not open'],
  errNetwork: ['네트워크에 연결할 수 없습니다.', 'Cannot reach the network.'],
  errToken: ['토큰이 올바르지 않거나 만료되었습니다. 다시 연결해 주세요.', 'The token is invalid or expired. Please connect again.'],
  errRateLimit: ['GitHub 요청 한도를 넘었습니다. 잠시 뒤 다시 시도해 주세요.', 'GitHub rate limit reached. Try again shortly.'],
  errForbidden: ['이 작업을 할 권한이 없습니다. 토큰 권한과 저장소 초대 수락 여부를 확인해 주세요.', 'Not allowed. Check the token’s permissions and that you accepted the repository invitation.'],
  errNotFound: ['저장소를 찾을 수 없습니다.', 'Repository not found.'],
  errNotFoundHint: ['비공개 저장소라면 초대를 수락했는지, 토큰에 repo 권한이 있는지 확인해 주세요.', 'For a private repository, check that you accepted the invitation and that the token has the repo scope.'],
};

let language = null;

export function getLanguage() {
  if (!language) {
    let saved = null;
    try { saved = localStorage.getItem('texdesk.lang'); } catch { /* blocked storage */ }
    language = saved === 'ko' || saved === 'en' ? saved : (navigator.language || 'en').toLowerCase().startsWith('ko') ? 'ko' : 'en';
    document.documentElement.lang = language;
  }
  return language;
}

export function setLanguage(next) {
  language = next === 'ko' ? 'ko' : 'en';
  try { localStorage.setItem('texdesk.lang', language); } catch { /* blocked storage */ }
  document.documentElement.lang = language;
}

export function t(key, values = {}) {
  const entry = STRINGS[key];
  if (!entry) return key;
  const text = entry[getLanguage() === 'ko' ? 0 : 1];
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
}
