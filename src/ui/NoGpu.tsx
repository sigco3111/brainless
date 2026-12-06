// "WebGPU not available" (M8 S4, STUDIO_PIPELINE 6.5): a notebook page over the dimmed bench with a
// short plain explanation, the browsers that run the game, and the trailer slot. Until the trailer
// exists the slot shows our poster plate; when assets/art/trailer.mp4 lands it plays there instead.
// Force it with ?nogpu=1.
import './loading.css';
import { Label, PaperCard, Stamp, Tape } from './kit/kit.tsx';

const POSTER = new URL('../../assets/art/poster-1280.jpg', import.meta.url).href;
const TRAILER = Object.values(import.meta.glob<string>('../../assets/art/trailer.mp4', { query: '?url', import: 'default', eager: true }))[0] ?? null;

export function NoGpu() {
  return (
    <div class="bl-ld" style={{ '--p': '0.55' }} data-page="nogpu">
      <div class="bl-ld-plate" />
      <div class="bl-ld-glow" />
      <div class="bl-nogpu">
        <PaperCard index class="bl-nogpu-card">
          <Tape x="44%" y="-0.7rem" angle={-3} />
          <div class="bl-ld-kicker"><Label>연구 노트: 문에 붙은 쪽지</Label><Stamp ink angle={-7}>WebGPU 필요</Stamp></div>
          <h1>BRAINLESS</h1>
          <h2>이 브라우저에서는 점균을 키울 수 없습니다.</h2>
          <p>BRAINLESS는 WebGPU라는 웹 기능을 이용해 살아 있는 세포의 수백만 조각을 그래픽 카드에서 시뮬레이션합니다. 이 브라우저나 기기는 WebGPU를 지원하지 않아 여기서는 접시를 준비할 수 없습니다.</p>
          <ul class="bl-nogpu-list">
            <li><b>Chrome 또는 Edge</b><span>버전 113 이상, Windows, macOS, ChromeOS</span></li>
            <li><b>Android의 Chrome</b><span>버전 121 이상, 대부분의 최신 휴대폰</span></li>
            <li><b>Safari</b><span>버전 26 이상, macOS, iPhone, iPad</span></li>
            <li><b>Firefox</b><span>버전 141 이상, Windows</span></li>
          </ul>
          <p>이미 위 브라우저를 쓰고 있다면 그래픽 드라이버가 차단되었거나 오래되었을 수 있습니다. 드라이버를 업데이트하거나 브라우저 설정에서 하드웨어 가속을 켜면 대개 해결됩니다.</p>
          <p class="bl-nogpu-foot">전용 그래픽 카드가 있는 데스크톱이나 노트북에서 접시가 가장 잘 보입니다.</p>
        </PaperCard>
        <div class="bl-nogpu-media">
          <div class="bl-nogpu-frame" data-slot="trailer">
            {TRAILER
              ? <video src={TRAILER} poster={POSTER} controls muted playsInline preload="metadata" />
              : <img src={POSTER} alt="게임 속 한천 위에 퍼진 노란 점균 네트워크." />}
          </div>
          <div class="bl-nogpu-cap">{TRAILER ? '게임 화면으로 만든 트레일러.' : '게임의 한 장면: 실험대에서 하룻밤을 보낸 배양체.'}</div>
        </div>
      </div>
    </div>
  );
}
