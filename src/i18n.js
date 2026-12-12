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
  statusSynced: ['저장됨', 'Saved'],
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
  fitWidth: ['너비 맞춤', 'Fit width'],
  fitHeight: ['높이 맞춤', 'Fit height'],
  zoomMenu: ['확대 비율', 'Zoom level'],

  usageTitle: ['사용량 (무료 요금제 한도 기준)', 'Usage (against the free plan limits)'],
  usageDatabase: ['데이터베이스 (글, 변경 기록, 메모)', 'Database (text, history, comments)'],
  usageStorage: ['파일 저장소 (그림 등)', 'File storage (figures etc.)'],
  usageOf: ['{used} / {limit} · 남은 용량 {left}', '{used} of {limit} · {left} left'],
  usageNote: ['프로젝트 {projects}개 · 회원 {members}명. 데이터베이스 수치에는 Supabase가 기본으로 쓰는 공간이 포함됩니다. 그중 현재 글 {text}, 변경 기록 {history}.', '{projects} projects · {members} members. The database figure includes what Supabase itself uses. Of it, current text is {text} and history {history}.'],

  // ---- comments and presence
  comments: ['메모', 'Comments'],
  addComment: ['메모 남기기', 'Add comment'],
  commentPlaceholder: ['선택한 부분에 남길 메모', 'Comment on the selected text'],
  commentPost: ['등록', 'Post'],
  reply: ['답글', 'Reply'],
  replyPlaceholder: ['답글 쓰기', 'Write a reply'],
  resolve: ['해결됨으로 표시', 'Resolve'],
  reopen: ['다시 열기', 'Reopen'],
  resolvedBy: ['{name} 님이 해결함', 'Resolved by {name}'],
  commentDeleteConfirm: ['이 메모를 삭제할까요? 답글이 있으면 함께 지워집니다.', 'Delete this comment? Its replies are deleted too.'],
  commentSelectFirst: ['메모를 남길 부분을 먼저 선택하세요.', 'Select the text to comment on first.'],
  commentsEmpty: ['메모가 없습니다. 편집기에서 글자를 선택한 뒤 "메모 남기기"를 누르거나 Ctrl+Alt+M을 누르세요.', 'No comments. Select text in the editor, then choose "Add comment" or press Ctrl+Alt+M.'],
  showResolved: ['해결된 메모도 보기', 'Show resolved comments'],
  commentDetached: ['원문이 바뀜', 'Text changed'],
  commentDetachedNote: ['메모가 달렸던 글자가 바뀌어서 위치를 표시할 수 없습니다.', 'The commented text has changed, so its place cannot be shown.'],
  commentReplies: ['답글 {count}개', '{count} replies'],
  commentResolved: ['해결됨', 'Resolved'],
  commentAdded: ['메모를 남겼습니다.', 'Comment added.'],
  liveMissing: ['메모와 접속자 표시를 쓰려면 데이터베이스 업데이트(live.sql)가 필요합니다. 관리자에게 알려 주세요.', 'Comments and presence need a database update (live.sql). Please tell the administrator.'],
  errBadComment: ['메모가 비어 있거나 너무 깁니다 (4000자까지).', 'The comment is empty or too long (4000 characters at most).'],
  errCommentGone: ['이 메모는 이미 삭제되었습니다.', 'This comment has been deleted.'],
  errTooManyComments: ['메모가 너무 많습니다. 해결된 메모를 지워 주세요.', 'Too many comments. Please delete resolved ones.'],
  peerViewing: ['{name} · {file} 보는 중 (누르면 그 위치로 이동)', '{name} · viewing {file} (click to go there)'],
  peerHere: ['{name} · 접속 중', '{name} · here'],
  peersHere: ['지금 함께 보는 사람', 'Here now'],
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

  // members dialog
  shareTitle: ['멤버와 공유', 'Members and sharing'],
  copyLink: ['링크 복사', 'Copy link'],
  linkCopied: ['링크를 복사했습니다.', 'Link copied.'],
  shareLinkNote: ['이 링크는 위 멤버만 열 수 있습니다. 다른 사람이 열면 로그인 화면이나 권한 없음 안내가 보입니다.', 'Only the members above can open this link. Anyone else sees the sign-in screen or a no-access notice.'],
  inviteTitle: ['멤버 초대', 'Invite a member'],
  inviteEmail: ['초대할 회원의 이메일', "Member's email"],
  inviteButton: ['초대', 'Invite'],
  inviteDone: ['{name}님을 초대했습니다.', '{name} now has access.'],
  inviteNote: ['TeXDesk에 가입한 회원만 초대할 수 있습니다. 아직 가입하지 않았다면 가입 코드를 알려 주고 먼저 가입하게 해 주세요.', 'Only people who have signed up can be invited. If they have not, give them the sign-up code first.'],
  membersTitle: ['멤버 ({count}명)', 'Members ({count})'],
  roleOwner: ['주인', 'Owner'],
  roleEditor: ['편집 가능', 'Can edit'],
  roleViewer: ['읽기 전용', 'Read only'],
  removeMember: ['내보내기', 'Remove'],
  removeMemberConfirm: ['{name}님을 이 프로젝트에서 내보낼까요?', 'Remove {name} from this project?'],
  leaveProject: ['프로젝트에서 나가기', 'Leave project'],
  leaveProjectConfirm: ['"{name}" 프로젝트에서 나갈까요? 다시 들어오려면 주인이 초대해야 합니다.', 'Leave "{name}"? The owner would have to invite you again.'],
  you: ['나', 'you'],
  accessLost: ['이 프로젝트에 더 이상 접근할 수 없습니다.', 'You no longer have access to this project.'],

  // history
  noHistory: ['아직 기록이 없습니다.', 'No history yet.'],
  historyAdd: ['추가', 'Added'],
  historyUpdate: ['수정', 'Edited'],
  historyDelete: ['삭제', 'Deleted'],
  historyView: ['보기', 'View'],
  historyRestore: ['이 버전으로 되돌리기', 'Restore this version'],
  historyRestored: ['{path}을(를) 되돌렸습니다.', 'Restored {path}.'],
  historyBack: ['목록으로', 'Back to list'],
  historyBinary: ['글이 아닌 파일이라 내용을 미리 볼 수 없습니다.', 'This is not a text file, so there is no preview.'],
  historyNote: ['한 사람이 같은 파일을 이어서 고치면 10분 단위로 한 줄로 묶입니다.', 'Consecutive edits by one person to a file are grouped into ten-minute entries.'],

  // settings
  settingsProject: ['프로젝트', 'Project'],
  settingsEditor: ['편집기', 'Editor'],
  compiler: ['컴파일러', 'Compiler'],
  autoSave: ['자동 저장', 'Save automatically'],
  autoSaveNote: ['입력을 멈추면 바로 서버에 저장합니다.', 'Saves to the server as soon as you pause typing.'],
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
  heroTitle: ['함께 쓰는 LaTeX 편집기', 'A LaTeX editor for writing together'],
  heroLead: ['브라우저에서 편집하고 컴파일합니다. 변경사항은 자동으로 저장되고, 초대한 멤버와 같은 논문을 함께 고칩니다.', 'Edit and compile in the browser. Changes are saved automatically and shared with the members you invite.'],
  signInTitle: ['로그인', 'Sign in'],
  signUpTitle: ['회원가입', 'Create an account'],
  signIn: ['로그인', 'Sign in'],
  signUp: ['가입하기', 'Sign up'],
  email: ['이메일', 'Email'],
  password: ['비밀번호', 'Password'],
  passwordNew: ['비밀번호 (8자 이상)', 'Password (8 or more characters)'],
  newPassword: ['새 비밀번호 (8자 이상)', 'New password (8 or more characters)'],
  changePassword: ['비밀번호 바꾸기', 'Change password'],
  passwordChanged: ['비밀번호를 바꿨습니다.', 'Password changed.'],
  displayName: ['이름', 'Name'],
  namePlaceholder: ['예: 홍길동', 'e.g. Jane Doe'],
  signupCode: ['가입 코드', 'Sign-up code'],
  signupCodeHelp: ['가입 코드는 관리자에게 받으세요.', 'Ask the administrator for the sign-up code.'],
  signupClosed: ['지금은 가입이 닫혀 있습니다. 관리자가 가입 코드를 정해야 가입할 수 있습니다.', 'Sign-up is closed until the administrator sets a sign-up code.'],
  signupCodeNote: ['이 코드를 아는 사람만 가입할 수 있습니다. 비워 두면 새로 가입할 수 없습니다.', 'Only people who know this code can sign up. Leave it empty to close sign-up.'],
  firstUserNote: ['첫 가입자는 관리자가 됩니다. 가입 후 계정 메뉴에서 가입 코드를 정해 다른 사람에게 알려 주세요.', 'The first account becomes the administrator. Afterwards, set a sign-up code in the account menu and share it.'],
  haveAccount: ['이미 계정이 있습니다 · 로그인', 'I already have an account · Sign in'],
  noAccount: ['계정이 없습니다 · 회원가입', 'I do not have an account · Sign up'],
  admin: ['관리자', 'Administrator'],
  adminTitle: ['관리자 설정', 'Administration'],
  adminUsers: ['가입한 회원 ({count}명)', 'Registered members ({count})'],
  save: ['저장', 'Save'],
  saved: ['저장했습니다.', 'Saved.'],
  accountSettings: ['계정 설정', 'Account settings'],
  tryButton: ['가입 없이 체험하기', 'Try it without an account'],
  howTitle: ['이렇게 동작합니다', 'How it works'],
  how1Title: ['브라우저 안에서 컴파일', 'Compiles in the browser'],
  how1Text: ['TeX Live 2026 (pdfLaTeX · XeLaTeX · LuaLaTeX · BibTeX)이 WebAssembly로 실행됩니다. 설치할 것이 없습니다.', 'TeX Live 2026 (pdfLaTeX · XeLaTeX · LuaLaTeX · BibTeX) runs as WebAssembly. Nothing to install.'],
  how2Title: ['자동 저장과 변경 기록', 'Automatic saving and history'],
  how2Text: ['입력을 멈추면 바로 저장되고, 이전 버전은 기록에서 되돌릴 수 있습니다.', 'Your work is saved as you pause typing, and earlier versions can be restored from the history.'],
  how3Title: ['멤버 초대', 'Invite members'],
  how3Text: ['프로젝트마다 멤버를 초대해 함께 편집합니다. 초대받지 않은 사람은 볼 수 없습니다.', 'Invite members to each project and edit together. Nobody else can see it.'],
  notConfiguredTitle: ['서버가 아직 연결되지 않았습니다', 'The server is not connected yet'],
  notConfiguredText: ['config.js에 Supabase 프로젝트 주소와 공개 키를 넣어야 합니다.', 'Put the Supabase project URL and publishable key in config.js.'],

  projectsTitle: ['내 프로젝트', 'Your projects'],
  loadingProjects: ['프로젝트 목록을 불러오는 중…', 'Loading projects…'],
  searchProjects: ['프로젝트 검색', 'Search projects'],
  noProjects: ['아직 프로젝트가 없습니다. 새 프로젝트를 만들어 보세요.', 'No projects yet. Create your first one.'],
  noMatch: ['검색 결과가 없습니다.', 'Nothing matches.'],
  newProject: ['새 프로젝트', 'New project'],
  projectName: ['프로젝트 이름', 'Project name'],
  projectNamePlaceholder: ['예: ICML 2027 논문', 'e.g. ICML 2027 paper'],
  projectMenu: ['{name} 메뉴', 'Actions for {name}'],
  memberCount: ['{count}명', '{count} members'],
  deleteProject: ['프로젝트 삭제', 'Delete project'],
  deleteProjectConfirm: ['"{name}" 프로젝트와 모든 파일·기록을 삭제합니다. 되돌릴 수 없습니다.', 'This deletes "{name}" with all its files and history. It cannot be undone.'],
  openingProject: ['프로젝트 여는 중…', 'Opening project…'],
  downloadingFiles: ['파일 받는 중… {done} / {total}', 'Downloading files… {done} / {total}'],

  // errors
  errTitle: ['열 수 없습니다', 'Could not open'],
  errNetwork: ['네트워크에 연결할 수 없습니다.', 'Cannot reach the network.'],
  errSignedOut: ['로그인이 만료되었습니다. 다시 로그인해 주세요.', 'Your session has ended. Please sign in again.'],
  errNoAccess: ['이 프로젝트를 볼 권한이 없습니다. 프로젝트 주인에게 초대를 요청해 주세요.', 'You do not have access to this project. Ask its owner to invite you.'],
  errReadOnly: ['읽기 전용 멤버라 저장할 수 없습니다.', 'You have read-only access and cannot save.'],
  errOwnerOnly: ['이 작업은 권한이 있는 사람만 할 수 있습니다.', 'You do not have permission to do this.'],
  errUserNotFound: ['그 이메일로 가입한 회원이 없습니다. 먼저 가입하도록 안내해 주세요.', 'Nobody has signed up with that email. Ask them to sign up first.'],
  errIsOwner: ['프로젝트 주인은 이 작업의 대상이 될 수 없습니다.', 'This cannot be done to the owner of the project.'],
  errTooLarge: ['파일이 너무 큽니다.', 'The file is too large.'],
  errSignupCode: ['가입 코드가 맞지 않거나 가입이 닫혀 있습니다.', 'The sign-up code is wrong, or sign-up is closed.'],
  errBadLogin: ['이메일 또는 비밀번호가 맞지 않습니다.', 'The email or password is not correct.'],
  errEmailTaken: ['이미 가입된 이메일입니다. 로그인해 주세요.', 'That email is already registered. Sign in instead.'],
  errWeakPassword: ['비밀번호는 8자 이상이어야 합니다.', 'The password needs at least 8 characters.'],
  errSamePassword: ['지금 쓰는 비밀번호와 다른 비밀번호를 입력해 주세요.', 'Choose a password different from the current one.'],
  errConfirmEmail: ['이메일 확인이 필요합니다. 메일의 확인 링크를 누른 뒤 로그인해 주세요.', 'Please confirm your email with the link we sent, then sign in.'],
  errBadEmail: ['이메일 주소를 확인해 주세요.', 'Check the email address.'],
  errRateLimit: ['요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.', 'Too many requests. Try again in a moment.'],
  invalidPath: ['파일 이름에 쓸 수 없는 문자가 있습니다.', 'The file name contains characters that are not allowed.'],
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
