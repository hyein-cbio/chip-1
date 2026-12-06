import type { Messages } from "./en.ts";

export const ko = {
  cli: {
    help: `CHIP-1 — 손으로 악보를 쓰는 칩튠 터미널 DAW (vercel-labs/tui + tetorica-fm2612 WASM)

사용법:
  chip-1 [song.chip.json] [옵션]

옵션:
  --lang <en|ko>         화면과 도움말 언어 (기본값: en)
  --preset <id>          프리셋으로 시작: overworld | lullaby | neon | boss | c64 | blank
  --chip <id>            사운드 칩 지정: nes | gameboy | ym2413 | sid | ym2612 | dsp
  --export-wav <path>    곡을 칩으로 렌더링해 .wav로 저장하고 종료
  --export-score <path>  인터랙티브 VexFlow 웹 악보(.html)를 저장하고 종료
  --theme <paper|neon>   웹 악보 테마 (기본값: paper)
  --no-audio             웹 악보에 WAV 오디오를 넣지 않음
  --headless             시스템 오디오 없이 화면만 사용
  -h, --help             이 도움말 표시`,
    invalidLanguage: "--lang에는 en 또는 ko를 지정하세요.",
  },
  language: {
    title: "언어",
    hint: "클릭 또는 Enter로 선택 · Esc 취소",
    changed: "이번 실행의 언어를 바꿨습니다.",
  },
  footer: {
    pen: "Space 재생 · 1–7 음 / 0 쉼표 · B 박자 · Ctrl+C 종료",
    rhythm: "Space 재생 · qasdf 박자 · ←→ 이동 · B 음정 · Ctrl+C 종료",
    grid: "Space 재생 · Enter 음 입력 · V 음정 · B 박자 · Ctrl+C 종료",
  },
  ribbon: {
    modes: { pen: "✎ 음정", rhythm: "♫ 박자", grid: "⊞ 피아노 롤" },
    relation: { auto: "· 기본", up: "↗ 올라감", down: "↘ 내려감", same: "= 같음" },
    hints: {
      pen: "1–7 음 / 0 쉼표 · ↑↓= 관계 · B 박자 · T 붙임줄",
      rhythm: "←→ 이동 · 0 쉼표 삽입 · Home 첫음 · Bksp 이전 · B 음정",
      grid: "화살표 + Enter · V 음정 · B 박자",
    },
    drumPen: "드럼: 1–7 또는 K S C T H O L X · Shift 겹치기 · 0 쉼표 · Bksp 지우기",
    drumGrid: "피아노 롤: 화살표 + Enter/클릭 · W 드럼 키트 · Ctrl+R 그루브 · V 드럼 입력",
    dotted: "⇧/⌥:점",
  },
  unsaved: {
    title: "저장하지 않은 변경 사항",
    heading: (title) => `저장하지 않은 곡: “${title}”`,
    quit: { save: "저장하고 종료", discard: "저장하지 않고 종료" },
    open: { save: "저장하고 열기", discard: "저장하지 않고 열기" },
    cancel: "취소",
    hint: "Enter 확인 · Esc 취소",
    recoveryHint: "Ctrl+C 강제 종료(복구본 저장)",
  },
  help: {
    title: "CHIP-1 악보와 사운드 칩 단축키",
    composing: "음정 모드와 박자 모드",
    controls: "사운드 칩과 DAW 조작",
    pitchRhythm: "음정 모드와 박자 모드 전환",
    degrees: "상대음 입력. 마디가 차면 다음 마디로 이동",
    accidentals: "올림음 / 내림음 (예: ⇧4는 ♯4, ⌥6은 ♭6)",
    durations: "음 길이: 4박, 2박, 1박, ½박, ¼박",
    dotted: "점음표(×1.5). . 키로 점 붙이기/떼기",
    stamp: "박자 모드에서 음 길이를 바꾸고 다음 음으로 이동",
    direction: "다음 음: 올라감 / 내려감 / 같음",
    reviseDirection: "방금 입력한 음의 관계 수정",
    restTie: "쉼표 입력 / 붙임줄로 음 이어 늘리기",
    octave: "첫 음의 옥타브 내리기 / 올리기",
    erase: "지우고 되감기. 박자 모드에서는 이전 음으로 이동",
    playback: "재생 / 일시정지",
    language: "화면 언어 변경",
    grid: "음정 모드와 피아노 롤 전환",
    channel: "채널 선택 (리드/화음/베이스/드럼)",
    chip: "사운드 칩 선택 (NES/GB/FM/SID)",
    patch: "음색 패치 변경. Ctrl+D로 펄스 듀티 변경",
    muteSolo: "채널 음소거 / 솔로",
    transpose: "조성을 반음 단위로 전조",
    scale: "조성과 스케일 선택 / 스케일 고정 전환",
    pattern: "이전 / 다음 패턴 · 재생 모드 전환",
    newPattern: "빈 패턴 추가",
    orderNavigation: "곡 재생 순서에서 이전 / 다음 항목으로 이동",
    openEditRiff: "곡 열기 / MML 편집 / 리프 만들기",
    saveExportQuit: "JSON 저장 / WAV 내보내기 / 종료",
    example: "따라 하기: 17654321 → B → s A q S a s s d → Space",
    hint: "Esc 닫기 · ↑/↓ 스크롤",
  },
  status: {
    pitchReady: "✎ 음정 모드: 1–7 음 · 0 쉼표 · B 박자",
    gridReady: "⊞ 피아노 롤: 화살표 + Enter · 1–4 채널 선택",
    rhythmReady: (index, total, item) =>
      `♫ 박자 모드 (#${index}/${total} · ${item}): q/a/s/d/f (⇧/⌥ 점음표)`,
    rhythmNeedsNotes: "음정 모드에서 1–7로 음을 입력한 뒤 B를 눌러 박자 모드로 들어가세요.",
    rhythmHint: "♫ q/a/s/d/f로 박자를 찍거나 B를 눌러 음정 모드로 돌아가세요.",
    drumsHint: "드럼은 1–7 또는 K S C T H O L X로 입력합니다. 0은 쉼표입니다.",
    penFull: (max) => `마지막 패턴(P${max})이 가득 찼습니다. 커서를 옮기거나 Backspace로 지우세요.`,
    penAdvance: (pattern) => ` → ${pattern} (B: 박자 모드)`,
    penEnd: (max) => ` · P${max} 끝 (최대 ${max}개 패턴)`,
    patternLimit: (max) => `패턴이 가득 찼습니다(최대 ${max}개).`,
    createdPattern: (id) => `${id} 패턴을 만들었습니다.`,
    orderLimit: (max) => `곡 재생 순서가 가득 찼습니다(최대 ${max}칸).`,
    orderIncomplete: "편집한 음표는 그대로 있습니다. 곡 재생 순서가 가득 차 일부 패턴을 추가하지 못했습니다.",
    nextRelation: (relation) => `다음 음 관계 → ${relation}`,
    revisedRelation: (relation, degree, pitch) => `✎ 관계 수정 (${relation}) → ${degree} (${pitch})`,
    duration: (label) => `박자 → ${label}`,
    steps: (symbol, count) => `${symbol} (${count}스텝)`,
    dotted: (symbol, count) => `점음표 전환 → ${symbol} (${count}스텝)`,
    beatLength: (symbol, beats, dotted) => `${symbol} ${dotted ? "점음표 " : ""}${beats}박`,
    minimumDuration: (length) => `박자 → ${length} (최소 1스텝)`,
    tieNeedsNote: "음을 먼저 입력한 뒤 T로 붙임줄을 적용하세요.",
    tieAtEnd: "이미 마디 끝까지 이어진 음입니다.",
    tied: (pitch, symbol, steps) => `✎ 붙임줄 → ${pitch} (${symbol}, ${steps}스텝)`,
    erased: (pitch, step) => `✎ ${pitch} 지움 → ${step}번 스텝`,
    transposed: (delta, key) => `${delta}반음 전조 → ${key}`,
    rest: "쉼표(0)",
    rhythmOverflow: (detail) => `♫ 적용하지 못했습니다: ${detail}`,
    nothingToStamp: "편집할 음이나 쉼표가 없습니다.",
    rhythmDone: (total, item, duration) =>
      `♫ 마지막 #${total}/${total} (${item} → ${duration}) 완료. Space로 재생하세요.`,
    rhythmStamped: (index, total, item, duration, next, nextItem, pattern) =>
      `♫ #${index}/${total} ${item} → ${duration} · 다음 #${next} ${nextItem} (${pattern})`,
    relationReset: "음 관계를 초기화했습니다. Ctrl+C 또는 [×]로 종료할 수 있습니다.",
    quitHint: "Ctrl+C, Ctrl+X 또는 [×]로 종료할 수 있습니다.",
    firstRhythmItem: "♫ 첫 항목(#1)으로 이동",
    lastRhythmItem: (total) => `♫ 마지막 항목(#${total})으로 이동`,
    previousRhythmItem: (index, total, item) => `♫ 이전 항목 #${index}/${total} (${item}) 다시 찍기`,
    insertedRhythmRest: (steps) => `♫ 쉼표(0) 삽입 (+${steps}스텝)`,
    drumRest: (step) => `✎ 드럼 쉼표(0) → ${step}번 스텝`,
    penRest: (duration, pattern, step) => `✎ 쉼표(0) (${duration}) → ${pattern}의 ${step}번 스텝`,
    penOctave: (octave, pitch) => `✎ 기준 옥타브 → Oct ${octave} (1 = ${pitch})`,
    saved: (filename) => `저장 완료: ${filename}`,
    saveFailed: (detail) => `저장하지 못했습니다: ${detail}`,
    loaded: (title) => `“${title}” 곡을 열었습니다. Space로 재생하세요.`,
    audition: (channel, pitch, adjustment) => `${channel} 미리 듣기: ${pitch}${adjustment}`,
    placed: (pitch, step, adjustment) => `${step}번 스텝에 ${pitch} 입력${adjustment}`,
    foldedPitch: (chip, pitch) => ` (${chip} 음역에 맞춰 ${pitch}로 보정)`,
  },
} satisfies Messages;
