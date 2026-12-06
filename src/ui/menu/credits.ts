// Credits page data, transcribed from ASSET_LEDGER.md (every third-party asset that ships, with
// its licence). Keep in step with the ledger: a new CC-BY, ODbL or OFL row adds an entry here.

export interface CreditGroup { heading: string; items: { what: string; who: string; licence: string; url?: string }[] }

export const CREDITS: readonly CreditGroup[] = [
  {
    heading: '실험대 소품 (Sketchfab, Blender에서 재질 재작업)',
    items: [
      { what: '책상 램프', who: 'KaramellGlass', licence: 'CC BY 4.0', url: 'sketchfab.com/3d-models/desk-lamp-7377ec591df04445a1aae370017aaa13' },
      { what: '커피 머그', who: 'The Lister', licence: 'CC BY 4.0', url: 'sketchfab.com/3d-models/coffee-mug-6c95897de04143aeb5c75b7630707d27' },
      { what: 'Beakers', who: 'cesar.seidel', licence: 'CC BY 4.0', url: 'sketchfab.com/3d-models/beakers-b63ae471653f41e4b327cdcc796fc20c' },
    ],
  },
  {
    heading: '지도 데이터',
    items: [
      { what: '철도 노선, 역, 호수', who: '(c) OpenStreetMap contributors', licence: 'ODbL 1.0', url: 'openstreetmap.org/copyright' },
      { what: '해안선과 육지', who: 'Natural Earth', licence: '퍼블릭 도메인', url: 'naturalearthdata.com' },
      { what: '마을 이름과 위치 (도쿄 매칭, 지도 실험실 마을)', who: 'GeoNames', licence: 'CC BY 4.0', url: 'geonames.org' },
      { what: '지도 실험실의 육지, 호수, 도로, 윤곽선', who: 'Natural Earth', licence: '퍼블릭 도메인', url: 'naturalearthdata.com' },
      { what: '지도 실험실 고도', who: 'AWS Terrain Tiles (Mapzen; sources include SRTM, GMTED2010 and ETOPO1)', licence: '공개 데이터, 저작자 표시', url: 'registry.opendata.aws/terrain-tiles' },
    ],
  },
  {
    heading: '소리와 음성',
    items: [
      { what: '음악, 실험실 환경음, 효과음, PI의 음성 메모', who: 'ElevenLabs 음악, 소리, 음성 디자인 모델. PI는 새로 설계한 음성입니다', licence: '이 게임을 위해 생성' },
      { what: '점균의 소리 (젤이 갈라지는 소리, 흐름이 부푸는 소리, 수축하며 바스락거리는 소리)', who: 'Web Audio API로 브라우저에서 실시간 합성', licence: 'Original' },
    ],
  },
  {
    heading: 'Type',
    items: [
      { what: 'Literata', who: 'TypeTogether for Google Fonts', licence: 'SIL 오픈 폰트 라이선스 1.1', url: 'github.com/googlefonts/literata' },
      { what: 'IBM Plex Mono', who: 'IBM', licence: 'SIL 오픈 폰트 라이선스 1.1', url: 'github.com/IBM/plex' },
    ],
  },
  {
    heading: '과학',
    items: [
      { what: '미로 풀이', who: 'Nakagaki, Yamada and Toth, Nature 407:470 (2000)', licence: 'Cited' },
      { what: '도쿄 철도망', who: 'Tero et al., Science 327:439 (2010)', licence: 'Cited' },
    ],
  },
  {
    heading: 'Software',
    items: [
      { what: 'three.js', who: 'three.js authors', licence: 'MIT' },
      { what: 'Preact와 Preact Signals', who: 'Preact team', licence: 'MIT' },
      { what: 'Delaunator', who: 'Mapbox', licence: 'ISC' },
      { what: 'Mediabunny (MP4 타임랩스)', who: 'Vanilagy', licence: 'MPL 2.0' },
      { what: 'gifenc (GIF time-lapses)', who: 'Matt DesLauriers', licence: 'MIT' },
      { what: 'fflate (saves and snapshots)', who: 'Arjun Barrett', licence: 'MIT' },
      { what: '서체의 Fontsource 패키지', who: 'Fontsource 기여자', licence: 'MIT' },
    ],
  },
];
