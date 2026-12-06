# CHIP-1

[English](./README.md) | **한국어**

**CHIP-1**은 키보드만으로 악보를 손으로 적듯 작곡하는 8비트 칩튠 TUI DAW입니다. [`vercel-labs/tui`](https://github.com/vercel-labs/tui)로 만들었고, [`tetorica-fm2612`](https://www.npmjs.com/package/tetorica-fm2612)(WASM)에 들어 있는 실제 오픈소스 하드웨어 사운드 칩 에뮬레이터로 소리를 냅니다.

## 실제 오픈소스 하드웨어 사운드 칩

사운드 엔진 6종을 재생 중에도 바꿀 수 있습니다 (`Ctrl+I`):

| 칩 | 오픈소스 코어 | 음색 |
| --- | --- | --- |
| **NES 2A03 APU** | JSNES WASM (`Apache-2.0`) | 패미컴/NES 그대로의 펄스 2채널 (`$4001=$08` 저음역 지원) + 4비트 삼각파 + LFSR 노이즈 |
| **Game Boy DMG APU** | MAME WASM (`BSD-3-Clause`) | 펄스 2채널 + 4비트 웨이브 RAM 베이스 + LFSR 노이즈 |
| **Yamaha YM2413 OPLL** | `ymfm` WASM (`BSD-3-Clause`) | MSX / 마스터 시스템 / 패미컴 VRC7의 2-OP FM (ROM 음색 15종 + 리듬 드럼) |
| **Commodore 64 SID 6581** | `chips/m6581` WASM (`zlib`) | 3보이스 펄스/톱니/삼각파 + 레조넌스 아날로그 로우패스 필터 |
| **Sega Genesis YM2612** | `ymfm` WASM (`BSD-3-Clause`) | 메가 드라이브 4-OP FM (`fm-lead`, `fm-bass`, `fm-electric-piano`, `four-op-brass`) |
| **CHIP-1 내장 DSP** | 순수 TypeScript (`AGPL-3.0`) | 외부 의존성 없는 PolyBLEP & LFSR 하이브리드 신스 |

## 손으로 쓰는 2-패스 악보 (`음정 모드` → `박자 모드`)

콧노래를 흥얼거리거나 종이에 적어 두듯 멜로디를 씁니다. **상대 계이름 숫자(`1–7`)**, **쉼표 `0`**, **왼손 홈 키 박자(`q a s d f`)**, 그리고 음정을 먼저 쓰고 박자를 나중에 찍는 **2-패스 편집기**를 씁니다.

- **`1 2 3 4 5 6 7`**: 상대 계이름 (도 레 미 파 솔 라 시). `8/9`는 쓰지 않고, **`0`**은 쉼표입니다.
- **`Shift + 1..7` (`! @ # $ % ^ &`)**: 올림 (`♯`, 예: `Shift+4` = `4♯`).
- **`Option + 1..7` (`alt+1..7` 또는 macOS의 `¡ ™ £ ¢ ∞ § ¶`)**: 내림 (`♭`, 예: `Option+6` = `6♭`).
- **앞 음과의 방향 (`올라감 / 내려감 / 같음`)**:
  - 기본: 가장 가까운 음으로 갑니다 (±6반음 이내).
  - **`↑` (또는 `w`)**: 다음 음이 **↗ 올라감**. 예: `5` → `↑` → `3`이면 한 옥타브 위 미로 갑니다 (`G5 → E6`).
  - **`↓` (또는 `x`)**: 다음 음이 **↘ 내려감**. 예: `3` → `↓` → `5`이면 아래 솔로 내려갑니다 (`E5 → G4`).
  - **`=` (또는 `e`)**: 다음 음이 **＝ 같음**.
  - **`Shift+↑` (`W`) / `Shift+↓` (`X`) / `Shift+E`**: 방금 쓴 음의 방향을 고칩니다.
- **왼손 박자 키 (`q a s d f`)**:
  - **`f`** = 4박 (◉), **`d`** = 2박 (○), **`s`** = 1박 (♩), **`a`** = 반 박 (♪), **`q`** = 1/4박 (♬).
  - **점음표 (`×1.5`)**: **`Option + f/d/s/a/q`** 또는 **`Shift + F/D/S/A/Q`** (또는 **`.`**).
- **`B`: 2-패스 박자 모드 (`음정 모드` ↔ `박자 모드`)**:
  1. 음정 모드에서 음과 쉼표를 빠르게 칩니다 (예: `17654321`, `12305`).
  2. **`B`**를 누르면 1번 음으로 돌아가서 박자를 찍을 수 있습니다 (`s`, `Option+a`, `q`, `Shift+S`, `d`…). 음과 쉼표가 패턴 경계를 넘어 알아서 다시 배치되고(`P1 → P2 → …`), 곡 전체 재생 모드로 바뀝니다.
- **이동, 조옮김, 편집**:
  - **마우스 휠 / 트랙패드 스크롤** (또는 `PageUp`/`PageDown`, 오른쪽 끝 `▲`/`▼`): 피아노 롤에 보이는 옥타브를 부드럽게 넘깁니다.
  - **`Option+↑` / `Option+↓`** (또는 상단 바의 `[-] KEY [+]`): 곡 전체를 바로 전조합니다.
  - **`T`**: 붙임줄 (앞 음 늘이기) · **`Backspace`**: 마지막 음 지우기 · **`Z`/`C`**: 기준 옥타브 내리기/올리기.
  - **드럼 펜 (`CH4`)**: `1`–`7` 또는 `K`ick, `S`nare, `C`lap, `T`om, `H`iHat, `O`penH, `L`aser, `X`Crash (`Shift+글자`는 같은 스텝에 겹쳐 쌓기).
  - **`Ctrl+M`**: MML 악보 편집기 · **`V`**: PEN ↔ GRID 모드 전환 · **`Ctrl+C` / `Ctrl+X` / `Ctrl+Q` / `[×]`**: 종료.

## 저장, 안전장치, 제한

- **저장하지 않은 변경 사항을 말없이 버리지 않습니다**: 저장하지 않고 종료하거나 다른 곡을 열려고 하면 *저장*, *저장 안 함*, *취소* 중에서 고르라고 묻습니다. 이 창에서 `Ctrl+C`를 한 번 더 누르면 강제로 종료하되, 먼저 `songs/<제목>-recovered.chip.json` 복구본을 남깁니다.
- **`Ctrl+S`**는 `songs/<제목>.chip.json`에 저장합니다 (한글 같은 유니코드 제목도 그대로 씁니다). 곡을 불러온 파일이 있으면 그 파일에 다시 저장하고, *다른* 곡의 파일은 덮어쓰지 않습니다. 이름이 겹치면 `<제목>-2.chip.json`처럼 비어 있는 이름을 고릅니다. 저장은 원자적(atomic)으로 이루어져 중간에 실패해도 파일이 깨지지 않습니다. WAV / 웹 악보 내보내기는 같은 제목으로 전에 내보낸 파일을 바꿔 쓰고, 상태줄에 그렇게 했다고 알려 줍니다.
- **곡 파일은 신뢰할 수 없는 입력으로 다룹니다**: `.chip.json`을 불러올 때 모든 값을 검사하고 허용 범위로 맞춥니다. 모르는 칩이나 스케일, 범위를 벗어난 음, 너무 큰 파일, 제어 문자와 양방향(bidi) 문자는 거부하거나 지웁니다.
- **패턴은 최대 16개**: 음정 모드는 `P16` 끝에서 멈춥니다 (덮어쓰려면 커서를 옮기거나 `Backspace`로 지우세요). 박자 모드는 음이 `P16` 밖으로 밀려나는 박자 찍기를 받아들이지 않고, 음을 지우지도 않습니다.
- **MML 편집기** (`Ctrl+M`)는 단음 마디를 잃는 것 없이 그대로 옮깁니다. 길이가 특이한 음이나 마디를 넘는 음은 `c4&c16`처럼 붙임줄로 적습니다. 고치지 않고 Enter만 누르면 마디는 그대로입니다.
- **하드웨어 패닝**: Game Boy와 YM2612는 채널 팬 값이 ±0.5를 넘으면 실제 칩처럼 왼쪽이나 오른쪽으로 완전히 보냅니다. NES, SID, YM2413은 원래 모노 칩이라 팬은 하이브리드 드럼 레이어에만 적용됩니다.

## 빠른 시작

**Node.js 24 이상**이 필요합니다.

```bash
npm install
npm run build:audio   # macOS용 저지연 CoreAudio 스트리머 컴파일 (생략하면 처음 실행할 때 자동으로 빌드)
npm start
```

오디오는 macOS의 내장 CoreAudio 스트리머, `ffplay`, `aplay`(Linux) 순서로 시도합니다. 셋 다 없으면 소리 없이 화면 재생만 이어 갑니다.

### CLI 옵션

```bash
node src/index.ts                             # Overworld Quest (NES 2A03)로 시작
node src/index.ts --preset c64                # overworld | lullaby | neon | boss | c64 | blank
node src/index.ts --chip ym2413               # nes | gameboy | ym2413 | sid | ym2612 | dsp
node src/index.ts --export-wav out.wav            # 곡을 실제 칩으로 렌더링해 WAV로 저장하고 종료
node src/index.ts --export-score out.html         # VexFlow 인터랙티브 웹 악보 내보내기 (HTML + 칩 오디오 포함, 오프라인, 엄격한 CSP)
node src/index.ts --export-score out.html --theme neon --no-audio
node src/index.ts --headless                      # 시스템 오디오 없이 화면만 사용
node src/index.ts --lang ko                       # 한국어 화면으로 시작
node src/index.ts --help --lang ko                # CLI 도움말을 한국어로 보기
```

### 화면 언어

**CHIP-1** 옆의 `[EN]`이나 `[KO]`를 클릭하거나 **F5**를 누른 뒤 **English** 또는 **한국어**를 선택하세요. 화면 언어는 바로 바뀌지만 선택은 저장하지 않습니다. 시작 언어는 실행할 때 `--lang en|ko`로 지정할 수 있으며, 옵션이 없으면 영어로 시작합니다.

CLI 도움말, 터미널 작곡 화면, 단축키 안내, 저장 확인창에 적용됩니다. 다른 일부 화면은 아직 영어로 표시합니다. 곡 파일과 내보낸 웹 악보는 바뀌지 않습니다.

## 테스트

```bash
npm test
npm run typecheck
npm run build        # dist/ 컴파일 (`chip-1` 실행 파일과 `npm pack`이 사용)
```

## 라이선스

CHIP-1은 **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** 으로 배포합니다. 전문은 [LICENSE](./LICENSE)를 참고하세요.

- **여러분이 만든 음악은 온전히 여러분의 것입니다**: CHIP-1으로 만든 곡(`.chip.json`), MML 악보, 내보낸 `.wav` 오디오에는 AGPL이 적용되지 **않습니다**. 아티스트, 뮤지션, 유튜버, 인디 게임 개발자 모두 출처 표기나 로열티 없이 개인 작업과 상업 프로젝트에 자유롭게 쓸 수 있습니다.
- **상업 / 듀얼 라이선스**: AGPL-3.0의 소스 공개 의무 없이 CHIP-1을 비공개 상용 애플리케이션이나 독점 웹 서비스(SaaS)에 넣거나, 고치거나, 호스팅하려면 저작자에게 연락해 상업 라이선스를 협의하세요.
- **서드파티 구성 요소**: CHIP-1은 허용적 라이선스의 오픈소스 패키지를 사용합니다 (`tui`는 `Apache-2.0`, `vexflow`는 `MIT`, `tetorica-fm2612` 런타임과 그 안의 `ymfm`, MAME Game Boy, JSNES, `chips/m6581` 코어는 `BSD-3-Clause`, `Apache-2.0`, `zlib`).
