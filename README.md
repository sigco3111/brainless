# BRAINLESS (한글화 포크)

> 이 저장소는 [Samizdat-Publications/brainless](https://github.com/Samizdat-Publications/brainless)를 한국어로 옮긴 비공식 포크입니다. 원작의 저작자는 Stewart Gregerson / Samizdat Publications이며, 원문 README는 [README.en.md](README.en.md)에 그대로 남겨 두었습니다.

**한국어판 플레이:** https://sigco3111.github.io/brainless/ (WebGPU를 지원하는 PC용 Chrome 또는 Edge 권장)
**원작 플레이:** https://brainless.stewartgregerson.workers.dev

*뇌가 없습니다. 그런데도 도쿄 철도망을 다시 설계했습니다.*

BRAINLESS는 웹에서 즐기는 점균(粘菌) 실험실 게임입니다. 밤의 대학 실험대 위 페트리 접시에서 살아 있는 *Physarum polycephalum*(황색망사점균)을 키우며, 이 뇌 없는 생물을 유명하게 만든 실제 실험들을 재현합니다. 미로 풀기, 도쿄 철도망 재설계, 지나온 곳 기억하기, 식단 균형 맞추기, 쓴 다리 무시하는 법 배우기, 갑작스러운 추위 예측하기. 모든 결과는 발표된 논문과 대조되고, 결과 플레이트에는 내 기록이 실제 연구 결과 옆에 나란히 표시됩니다.

## 게임 구성
- **실험:** 레벨 9개. 각각 실제 발표된 실험(Nakagaki 2000, Tero 2010, Reid 2012, Dussutour 2010, Boisseau 2016, Vogel and Dussutour 2016, Saigusa 2008, Latty and Beekman 2011)이며, 메달, 연구소장의 음성 메모, 내 결과와 논문을 비교한 저널 플레이트가 있습니다.
- **지도 실험실:** 지구상의 어느 지역이든 고릅니다. 마을은 귀리 조각이 되고, 바다와 산은 빛이 되며, 점균이 키운 네트워크를 실제 도로와 비교해 점수를 매깁니다. 포스터나 3D 프린트용 릴리프로 내보낼 수 있습니다.
- **점균을 이겨라:** 같은 마을들 위에 직접 네트워크를 그려 점균과 대결합니다.
- **블롭:** 나만의 반려 점균. 이름을 지어 주고 먹입니다. 방문하지 않는 동안에도 살아가고, 방치하면 휴면 껍질(균핵)로 마르지만 죽지는 않으며, 물 한 방울로 깨어납니다. 돌아오면 자리를 비운 사이의 타임랩스를 보여 줍니다.
- **샌드박스:** 모든 도구와 장난감 상자(레이저 포인터, 동전, 구슬, 설탕, 얼음, 스텐실, 관 속 흐름을 타는 식용 색소), 관 하나 속으로 들어가 세포질의 흐름을 보는 현미경, MP4/GIF 타임랩스 내보내기.

## 스크린샷

번역 환경(GPU 없는 헤드리스 브라우저)에서는 WebGPU 게임 화면을 직접 캡처할 수 없었습니다. 대신 WebGPU가 없을 때 나오는 한국어 안내 화면을 배포본에서 직접 캡처했고, 실제 게임 화면은 원작 README의 자료를 그대로 실었습니다.

**실제 캡처 (한국어판, WebGPU 미지원 환경의 안내 화면)**

![WebGPU 안내 화면](docs/screenshots/webgpu-notice-ko.png)

**원작 자료**

![점균이 귀리 조각 사이로 관 네트워크를 키우는 모습 (원작 자료)](docs/media/hero.gif)

![실험실 허브 릴 (원작 자료)](docs/media/hub-reel.jpg)

## 한글화 범위와 알려진 한계
- **번역한 것:** 메인 메뉴, 설정, 크레딧, HUD와 도구 설명, 실험 레벨 9개의 안내, 메달, 논문 요약, 결과 플레이트 문구, 지도 실험실 지역 설명, 블롭 화면, 로딩 문구.
- **그대로 둔 것:** 논문 인용(저자, 학술지), 파일 이름, 코드 내부 키, 라이선스 표기, 일부 문장 조각(문장이 여러 조각으로 나뉘어 조립되는 일부 힌트 문구).
- **미검증:** 이 게임은 WebGPU 전용이라 번역자의 환경(GPU 없는 헤드리스 브라우저)에서는 실제 플레이를 확인하지 못했습니다. 빌드와 타입 검사는 통과했고, WebGPU가 없을 때 나오는 안내 화면은 한국어로 확인할 수 있습니다. 게임 중 일부 화면에서 문구가 넘치거나 어색할 수 있습니다.
- 단위 테스트 중 영어 문구를 직접 비교하는 일부 테스트(레벨 문구, 판정 문구 등)는 번역 후 실패합니다. 게임 로직 테스트는 통과합니다.
- 캔버스로 그리는 플레이트와 포스터의 한글은 사용자의 기기 글꼴로 표시됩니다.

## 직접 실행하기
Node.js 22 이상이 필요합니다.
```bash
npm install
npm run dev      # http://127.0.0.1:5199/ 에서 개발 빌드
npm run build    # 릴리프 빌드 (dist/)
```
GitHub Pages 배포본은 `npx vite build --base=/brainless/`로 만든 `dist/`를 `gh-pages` 브랜치에 올린 것입니다.

## 원작 정보와 크레딧
- 원작: Samizdat Publications (Stewart Gregerson). 원본 저장소의 README는 코드가 MIT 라이선스라고 안내하지만 LICENSE 파일은 없습니다. 모든 에셋과 출처는 [ASSET_LEDGER.md](ASSET_LEDGER.md)에 있습니다.
- 책상 램프(KaramellGlass), 커피 머그(The Lister), 비커(cesar.seidel)는 Sketchfab의 CC BY 4.0 모델이며, 지도 데이터는 GeoNames(CC BY 4.0), Natural Earth(퍼블릭 도메인), OpenStreetMap 기여자(ODbL 1.0)입니다. 글꼴 Literata와 IBM Plex Mono는 SIL OFL 1.1입니다.
- 음성, 음악, 효과음은 원작자가 ElevenLabs로 만들었습니다.
- 한글화는 원문 의미를 유지하되 문장을 자연스럽게 다듬었습니다. 오역이나 어색한 표현은 이슈로 알려 주세요.
