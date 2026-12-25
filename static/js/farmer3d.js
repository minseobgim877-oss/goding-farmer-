/* ==========================================================================
   farmer3d.js — 《고딩 농부》 공식 3D 어린이 농부 캐릭터
   --------------------------------------------------------------------------
   · Three.js(로컬 vendor, ES module)로 밀짚모자·초록 멜빵 작업복·장갑·장화·
     작은 모종삽·어린 새싹·눈/입 리깅을 가진 캐릭터를 코드로 직접 만든다.
   · 9가지 동작: idle(대기) wave(손 흔들기) greet(인사) nod(고개 끄덕임)
     think(생각) explain(설명) point(가리키기) joy(기쁨) farewell(마무리 인사)
   · WebGL을 못 쓰는 저사양/학교 PC에서는 자동으로 2D SVG 농부(간단 모드)로
     전환된다. 두 모드 모두 같은 컨트롤 API를 제공한다.
   사용법:
     const farmer = await createFarmer(container);
     farmer.play('greet'); farmer.setSpeaking(true); farmer.pulseMouth(0.8);
   ========================================================================== */

export const FARMER_ACTIONS = ['idle', 'wave', 'greet', 'nod', 'think', 'explain', 'point', 'joy', 'farewell'];

export const ACTION_LABELS = {
  idle: '대기',
  wave: '손 흔들기',
  greet: '인사',
  nod: '고개 끄덕임',
  think: '생각',
  explain: '설명',
  point: '가리키기',
  joy: '기쁨',
  farewell: '마무리 인사',
};

// 기본 지속 시간(초). 0이면 다른 동작을 요청할 때까지 계속 반복
const ACTION_DURATION = {
  idle: 0,
  wave: 2.6,
  greet: 3.2,
  nod: 1.6,
  think: 0,
  explain: 0,
  point: 3.0,
  joy: 2.2,
  farewell: 3.0,
};

function prefersLite() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('lite') === '1') return true;
    if (sessionStorage.getItem('goding_farmer_lite') === '1') return true;
  } catch (_e) { /* ignore */ }
  return false;
}

function detectWebGL() {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    return !!ctx && !!window.WebGLRenderingContext;
  } catch (_e) {
    return false;
  }
}

/* ==========================================================================
   2D SVG 폴백 농부 (간단 모드)
   ========================================================================== */
function svgFarmerMarkup() {
  return `
<svg class="farmer-svg" viewBox="0 0 200 240" data-action="idle" role="img" aria-label="고딩 농부 캐릭터 (간단 2D 모드)">
  <ellipse cx="100" cy="227" rx="54" ry="8" fill="#1f5f3a" opacity="0.14"></ellipse>
  <g class="fs-root">
    <g class="fs-body">
      <rect x="79" y="194" width="17" height="28" rx="7" fill="#6b4a2b"></rect>
      <rect x="104" y="194" width="17" height="28" rx="7" fill="#6b4a2b"></rect>
      <rect x="81" y="166" width="16" height="36" rx="6" fill="#235f30"></rect>
      <rect x="103" y="166" width="16" height="36" rx="6" fill="#235f30"></rect>
      <rect x="74" y="110" width="52" height="64" rx="20" fill="#fbf3df"></rect>
      <rect x="78" y="138" width="44" height="42" rx="10" fill="#2f7d3f"></rect>
      <rect x="86" y="112" width="28" height="38" rx="8" fill="#2f7d3f"></rect>
      <rect x="83" y="110" width="7" height="28" rx="3.5" fill="#2f7d3f"></rect>
      <rect x="110" y="110" width="7" height="28" rx="3.5" fill="#2f7d3f"></rect>
      <circle cx="90" cy="145" r="3" fill="#f4c542"></circle>
      <circle cx="110" cy="145" r="3" fill="#f4c542"></circle>
      <g class="fs-arm-l">
        <rect x="61" y="114" width="14" height="38" rx="7" fill="#fbf3df"></rect>
        <circle cx="68" cy="154" r="9" fill="#e9d9a8"></circle>
        <g class="fs-sprout">
          <rect x="66" y="126" width="4" height="22" rx="2" fill="#4f9a3a" transform="rotate(-18 68 140)"></rect>
          <ellipse cx="58" cy="124" rx="10" ry="5" fill="#7dd35b" transform="rotate(-30 58 124)"></ellipse>
          <ellipse cx="75" cy="120" rx="10" ry="5" fill="#93d46f" transform="rotate(24 75 120)"></ellipse>
        </g>
      </g>
      <g class="fs-arm-r">
        <rect x="125" y="114" width="14" height="38" rx="7" fill="#fbf3df"></rect>
        <circle cx="132" cy="154" r="9" fill="#e9d9a8"></circle>
        <rect x="135" y="153" width="4" height="19" rx="2" fill="#8a5a2b" transform="rotate(18 137 162)"></rect>
        <path d="M140 171 q13 6 9 21 q-11 -2 -15 -13 z" fill="#b8c2c8" stroke="#8e9aa1" stroke-width="1.5"></path>
      </g>
      <g class="fs-head">
        <circle cx="100" cy="86" r="32" fill="#f6cfa8"></circle>
        <circle cx="67" cy="90" r="6" fill="#f6cfa8"></circle>
        <circle cx="133" cy="90" r="6" fill="#f6cfa8"></circle>
        <path d="M67 84 q4 -32 33 -32 q29 0 33 32 q-10 -18 -33 -18 q-23 0 -33 18z" fill="#5b3a1e"></path>
        <circle cx="71" cy="95" r="7" fill="#f29c9c" opacity="0.65"></circle>
        <circle cx="129" cy="95" r="7" fill="#f29c9c" opacity="0.65"></circle>
        <g class="fs-eye">
          <ellipse cx="88" cy="86" rx="6.5" ry="8" fill="#ffffff"></ellipse>
          <ellipse cx="112" cy="86" rx="6.5" ry="8" fill="#ffffff"></ellipse>
          <circle cx="89" cy="87" r="4" fill="#2a2118"></circle>
          <circle cx="113" cy="87" r="4" fill="#2a2118"></circle>
          <circle cx="90.5" cy="85" r="1.5" fill="#ffffff"></circle>
          <circle cx="114.5" cy="85" r="1.5" fill="#ffffff"></circle>
        </g>
        <path d="M82 75 q6 -4 12 -1" stroke="#5b3a1e" stroke-width="2.5" fill="none" stroke-linecap="round"></path>
        <path d="M106 74 q6 -3 12 1" stroke="#5b3a1e" stroke-width="2.5" fill="none" stroke-linecap="round"></path>
        <ellipse class="fs-mouth" cx="100" cy="102" rx="8" ry="1.8" fill="#7c2f2f"></ellipse>
        <ellipse cx="100" cy="60" rx="52" ry="11" fill="#e8c96b"></ellipse>
        <ellipse cx="100" cy="60" rx="52" ry="11" fill="none" stroke="#d3b04f" stroke-width="2"></ellipse>
        <path d="M76 60 q2 -27 24 -27 q22 0 24 27z" fill="#e8c96b"></path>
        <rect x="76" y="53" width="48" height="7" rx="3.5" fill="#2f7d3f"></rect>
        <circle cx="100" cy="33" r="5" fill="#7dd35b"></circle>
      </g>
    </g>
  </g>
</svg>`;
}

function createSvgFarmer(container, opts = {}) {
  container.innerHTML = svgFarmerMarkup();
  const svg = container.querySelector('svg.farmer-svg');
  const mouth = svg.querySelector('.fs-mouth');
  const note = document.createElement('span');
  note.className = 'farmer-fallback-note';
  note.textContent = '간단 모드(2D)';
  container.appendChild(note);

  let current = 'idle';
  let timer = null;
  let speaking = false;
  let pulse = 0;
  let mouthOpen = 0;
  let raf = 0;
  let destroyed = false;

  function setAction(name) {
    if (!FARMER_ACTIONS.includes(name)) name = 'idle';
    current = name;
    svg.setAttribute('data-action', name);
    if (timer) { clearTimeout(timer); timer = null; }
    const dur = (opts.durations && opts.durations[name]) ?? ACTION_DURATION[name];
    if (dur > 0) {
      timer = setTimeout(() => {
        if (destroyed) return;
        if (speaking && name !== 'explain') return;
        setAction(speaking ? 'explain' : 'idle');
      }, dur * 1000);
    }
  }

  function tick() {
    if (destroyed) return;
    if (speaking) {
      const t = performance.now() / 1000;
      const target = 0.5 + 0.35 * Math.sin(t * 15) + 0.18 * Math.sin(t * 9.1);
      mouthOpen += (Math.max(0, target) - mouthOpen) * 0.35;
    } else if (pulse > 0.02) {
      mouthOpen = Math.max(mouthOpen * 0.85, pulse);
      pulse *= 0.8;
    } else {
      mouthOpen += (0 - mouthOpen) * 0.25;
      if (mouthOpen < 0.02) {
        mouthOpen = 0;
        mouth.setAttribute('ry', '1.8');
        mouth.setAttribute('rx', '8');
        raf = 0;
        return;
      }
    }
    mouth.setAttribute('ry', String(1.8 + mouthOpen * 5.2));
    mouth.setAttribute('rx', String(8 + mouthOpen * 1.2));
    raf = requestAnimationFrame(tick);
  }

  function ensureTick() {
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function play(name = 'idle', options = {}) {
    if (options.duration !== undefined) {
      // 한 번만 바꾸고 싶을 때: 임시 타이머 등록
      setAction(name);
      if (timer) clearTimeout(timer);
      if (options.duration > 0) {
        timer = setTimeout(() => {
          if (destroyed) return;
          setAction(speaking ? 'explain' : 'idle');
        }, options.duration * 1000);
      }
      return;
    }
    setAction(name);
  }

  function setSpeaking(on) {
    speaking = !!on;
    if (speaking) {
      setAction('explain');
      ensureTick();
    } else {
      if (current === 'explain') setAction('idle');
      ensureTick();
    }
  }

  function pulseMouth(strength = 0.7) {
    pulse = Math.max(pulse, Math.min(1, Number(strength) || 0.7));
    ensureTick();
  }

  function dispose() {
    destroyed = true;
    if (timer) clearTimeout(timer);
    if (raf) cancelAnimationFrame(raf);
    container.innerHTML = '';
  }

  return { mode: 'svg', supported: true, play, setSpeaking, pulseMouth, dispose, get currentAction() { return current; } };
}

/* ==========================================================================
   Three.js 3D 농부
   ========================================================================== */
function createWebGLFarmer(THREE, container, opts = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);
  camera.position.set(0, 1.3, 4.95);
  camera.lookAt(0, 1.1, 0);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.touchAction = 'pan-y';
  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  // ---- 조명 ----
  const hemi = new THREE.HemisphereLight(0xffffff, 0x9ccf88, 1.05);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff6e0, 2.1);
  key.position.set(2.4, 4.2, 3.6);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xcfe8ff, 0.8);
  fill.position.set(-3, 2, 2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xd8ffc2, 0.6);
  rim.position.set(0, 2.5, -3);
  scene.add(rim);

  // ---- 재질 ----
  const M = (color, roughness = 0.72, metalness = 0.02, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const mats = {
    skin: M(0xf6cfa8, 0.68),
    skinDark: M(0xe7b58c, 0.7),
    cheek: M(0xf29c9c, 0.8),
    hair: M(0x5b3a1e, 0.85),
    straw: M(0xe8c96b, 0.78),
    strawDark: M(0xd3b04f, 0.8),
    green: M(0x2f7d3f, 0.72),
    greenDark: M(0x235f30, 0.75),
    cream: M(0xfbf3df, 0.82),
    glove: M(0xe9d9a8, 0.8),
    boot: M(0x6b4a2b, 0.7),
    sole: M(0x3f2c1a, 0.85),
    sprout: M(0x7dd35b, 0.7),
    sproutLight: M(0x93d46f, 0.7),
    stem: M(0x4f9a3a, 0.75),
    handle: M(0x8a5a2b, 0.75),
    metal: M(0xb8c2c8, 0.35, 0.55),
    white: M(0xffffff, 0.35),
    pupil: M(0x2a2118, 0.45),
    mouth: M(0x7c2f2f, 0.7),
    brown: M(0x6a4523, 0.8),
    button: M(0xf4c542, 0.5, 0.15),
    shadow: new THREE.MeshBasicMaterial({ color: 0x1f5f3a, transparent: true, opacity: 0.16, depthWrite: false }),
  };

  function add(parent, geo, mat, x = 0, y = 0, z = 0) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  const sphere = (r, w = 22, h = 16) => new THREE.SphereGeometry(r, w, h);
  const capsule = (r, length, cap = 5, radial = 16) => new THREE.CapsuleGeometry(r, length, cap, radial);
  const cyl = (rt, rb, h, seg = 20) => new THREE.CylinderGeometry(rt, rb, h, seg);
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  // ---- 캐릭터 계층 ----
  const root = new THREE.Group();
  scene.add(root);

  const shadow = add(scene, new THREE.CircleGeometry(0.62, 32), mats.shadow, 0, 0.005, 0);
  shadow.rotation.x = -Math.PI / 2;

  const body = new THREE.Group(); // 호흡·점프 스케일/이동
  root.add(body);

  // 장화
  const boots = new THREE.Group();
  body.add(boots);
  [-0.17, 0.17].forEach((x) => {
    add(boots, cyl(0.105, 0.115, 0.26, 16), mats.boot, x, 0.17, 0).scale.z = 1.15;
    const toe = add(boots, sphere(0.115, 16, 12), mats.boot, x, 0.085, 0.07);
    toe.scale.set(1.0, 0.62, 1.32);
    add(boots, cyl(0.12, 0.12, 0.045, 16), mats.sole, x, 0.024, 0.02).scale.z = 1.45;
  });

  // 멜빵 바지 다리
  [-0.17, 0.17].forEach((x) => {
    add(body, cyl(0.135, 0.15, 0.42, 18), mats.greenDark, x, 0.5, 0);
  });

  // 몸통(크림 셔츠) + 멜빵 작업복
  const torso = new THREE.Group();
  body.add(torso);
  add(torso, cyl(0.3, 0.34, 0.6, 24), mats.cream, 0, 1.02, 0).scale.z = 0.86;
  // 멜빵 하의 부분
  add(torso, cyl(0.345, 0.36, 0.28, 24), mats.green, 0, 0.76, 0);
  // 멜빵 앞판(가슴)
  const bib = add(torso, box(0.34, 0.3, 0.06), mats.green, 0, 1.08, 0.275);
  bib.geometry.translate(0, 0, 0);
  // 멜빵 끈 (어깨 위로)
  [-0.11, 0.11].forEach((x) => {
    const strap = add(torso, box(0.065, 0.34, 0.045), mats.green, x, 1.245, 0.235);
    strap.rotation.x = -0.32;
    const strapBack = add(torso, box(0.065, 0.3, 0.045), mats.green, x, 1.25, -0.24);
    strapBack.rotation.x = 0.3;
  });
  // 단추
  [-0.105, 0.105].forEach((x) => add(torso, sphere(0.032, 12, 10), mats.button, x, 1.17, 0.31));
  // 주머니
  add(torso, box(0.17, 0.11, 0.03), mats.greenDark, 0, 0.99, 0.315);

  // ---- 팔 (왼쪽: 새싹, 오른쪽: 모종삽) ----
  function buildArm(side) {
    const g = new THREE.Group(); // 어깨 피벗
    g.position.set(0.37 * side, 1.3, 0);
    const upper = add(g, capsule(0.1, 0.2, 4, 14), mats.cream, 0, -0.17, 0);
    upper.scale.set(1, 1, 0.95);
    const cuff = add(g, cyl(0.105, 0.11, 0.09, 16), mats.green, 0, -0.31, 0);
    const hand = add(g, sphere(0.11, 18, 14), mats.glove, 0, -0.42, 0);
    hand.scale.set(1, 1.05, 0.95);
    const thumb = add(g, sphere(0.045, 10, 8), mats.glove, -0.07 * side, -0.4, 0.07);
    thumb.scale.set(1, 1.2, 1);
    return g;
  }
  const armL = buildArm(-1);
  body.add(armL);
  const armR = buildArm(1);
  body.add(armR);

  // 왼손: 어린 새싹
  const sprout = new THREE.Group();
  sprout.position.set(-0.02, -0.52, 0.05);
  armL.add(sprout);
  add(sprout, cyl(0.018, 0.022, 0.24, 8), mats.stem, 0, -0.02, 0);
  const leafL = add(sprout, sphere(0.1, 14, 10), mats.sprout, -0.1, 0.1, 0);
  leafL.scale.set(1.2, 0.28, 0.62); leafL.rotation.z = 0.55;
  const leafR = add(sprout, sphere(0.1, 14, 10), mats.sproutLight, 0.1, 0.12, 0);
  leafR.scale.set(1.2, 0.28, 0.62); leafR.rotation.z = -0.5;
  const soil = add(sprout, sphere(0.06, 12, 10), mats.brown, 0, -0.16, 0);
  soil.scale.set(1, 0.7, 1);

  // 오른손: 작은 모종삽
  const trowel = new THREE.Group();
  trowel.position.set(0.02, -0.46, 0.04);
  trowel.rotation.set(0.35, 0, -0.28);
  armR.add(trowel);
  add(trowel, cyl(0.03, 0.036, 0.2, 10), mats.handle, 0, -0.02, 0);
  add(trowel, cyl(0.045, 0.05, 0.05, 10), mats.green, 0, -0.13, 0);
  const blade = add(trowel, box(0.13, 0.19, 0.025), mats.metal, 0, -0.26, 0);
  blade.scale.set(1, 1, 1);
  const bladeTip = add(trowel, cyl(0.0, 0.065, 0.1, 4), mats.metal, 0, -0.4, 0);
  bladeTip.rotation.y = Math.PI / 4; bladeTip.scale.z = 0.25;

  // ---- 목 / 머리 ----
  add(body, cyl(0.11, 0.13, 0.14, 16), mats.skinDark, 0, 1.44, 0);

  const head = new THREE.Group(); // 목 피벗
  head.position.set(0, 1.5, 0);
  body.add(head);

  const skull = add(head, sphere(0.36, 32, 24), mats.skin, 0, 0.3, 0);
  skull.scale.set(1.02, 1, 0.95);
  // 귀
  [-1, 1].forEach((s) => {
    const ear = add(head, sphere(0.075, 12, 10), mats.skin, 0.355 * s, 0.29, 0);
    ear.scale.set(0.55, 1, 0.8);
  });
  // 머리카락(뒤·옆)
  const hair = add(head, sphere(0.375, 24, 18), mats.hair, 0, 0.34, -0.045);
  hair.scale.set(1.02, 0.95, 0.95);
  // 앞머리 살짝
  const bang = add(head, sphere(0.16, 16, 12), mats.hair, -0.14, 0.5, 0.26);
  bang.scale.set(1.1, 0.5, 0.6); bang.rotation.z = 0.3;
  const bang2 = add(head, sphere(0.15, 16, 12), mats.hair, 0.14, 0.5, 0.26);
  bang2.scale.set(1.1, 0.48, 0.6); bang2.rotation.z = -0.3;

  // 볼
  [-1, 1].forEach((s) => {
    const cheek = add(head, sphere(0.075, 14, 10), mats.cheek, 0.235 * s, 0.2, 0.255);
    cheek.scale.set(1, 0.66, 0.3);
  });

  // 눈 (흰자 + 눈동자 + 하이라이트) — 눈 그룹을 scale.y로 깜빡임
  function buildEye(side) {
    const eye = new THREE.Group();
    eye.position.set(0.135 * side, 0.33, 0.29);
    const white = add(eye, sphere(0.082, 18, 14), mats.white, 0, 0, 0);
    white.scale.set(0.95, 1.15, 0.5);
    const pupil = add(eye, sphere(0.048, 14, 12), mats.pupil, 0, -0.005, 0.036);
    pupil.scale.set(1, 1.05, 0.5);
    const shine = add(eye, sphere(0.016, 8, 8), mats.white, 0.02, 0.025, 0.068);
    shine.material = new THREE.MeshBasicMaterial({ color: 0xffffff });
    head.add(eye);
    return { group: eye, pupil };
  }
  const eyeL = buildEye(-1);
  const eyeR = buildEye(1);

  // 눈썹
  [-1, 1].forEach((s) => {
    const brow = add(head, box(0.11, 0.026, 0.03), mats.hair, 0.135 * s, 0.455, 0.3);
    brow.rotation.z = -0.14 * s;
  });

  // 입 (립싱크: scale.y 조절)
  const mouth = add(head, sphere(0.08, 18, 12), mats.mouth, 0, 0.135, 0.325);
  mouth.scale.set(1.1, 0.22, 0.42);

  // 밀짚모자
  const hat = new THREE.Group();
  hat.position.set(0, 0.56, 0);
  hat.rotation.x = -0.08;
  head.add(hat);
  const brim = add(hat, cyl(0.62, 0.66, 0.05, 36), mats.straw, 0, 0.02, 0);
  brim.scale.z = 0.96;
  const brimEdge = add(hat, new THREE.TorusGeometry(0.635, 0.028, 10, 40), mats.strawDark, 0, 0.03, 0);
  brimEdge.rotation.x = Math.PI / 2; brimEdge.scale.y = 0.96;
  const crown = add(hat, cyl(0.26, 0.37, 0.3, 28), mats.straw, 0, 0.19, 0);
  add(hat, sphere(0.26, 20, 12), mats.straw, 0, 0.34, 0).scale.set(1, 0.42, 1);
  add(hat, cyl(0.345, 0.375, 0.075, 28), mats.green, 0, 0.08, 0);
  // 모자 위 작은 새싹 장식
  const hatLeaf = add(hat, sphere(0.06, 12, 8), mats.sprout, 0.22, 0.22, 0.12);
  hatLeaf.scale.set(1.3, 0.3, 0.7); hatLeaf.rotation.z = -0.5;

  // ---- 상태 ----
  let disposed = false;
  let currentName = 'idle';
  let actionStart = 0;
  let actionDuration = 0;
  let speaking = false;
  let mouthOpen = 0;
  let pulse = 0;
  let nextBlink = 2.5;
  let blinkStart = -10;
  let raf = 0;
  let visible = true;
  let pointerX = 0;
  let pointerTarget = 0;
  const clock = new THREE.Clock();
  const tmp = { t: 0 };

  const BASE = {
    armLz: -0.2, armLx: 0, armRz: 0.2, armRx: 0, headX: 0, headY: 0, headZ: 0,
    rootY: 0, rootYaw: 0, bodySy: 1, bodySx: 1, browY: 0,
  };

  function smooth(x) {
    const c = Math.max(0, Math.min(1, x));
    return c * c * (3 - 2 * c);
  }

  function poseFor(name, t, speakingNow) {
    const p = { ...BASE };
    switch (name) {
      case 'wave':
        p.armRz = 2.25 + Math.sin(t * 10) * 0.3;
        p.armRx = -0.18;
        p.headZ = 0.06 + Math.sin(t * 3) * 0.02;
        p.rootYaw = Math.sin(t * 2.6) * 0.05;
        break;
      case 'greet':
        p.armRz = 2.3 + Math.sin(t * 9.5) * 0.32;
        p.armRx = -0.16;
        p.headX = 0.1 * Math.max(0, Math.sin(t * 4.2));
        p.headZ = 0.05;
        p.rootY = Math.abs(Math.sin(t * 4.6)) * 0.07;
        p.rootYaw = Math.sin(t * 2.4) * 0.07;
        break;
      case 'nod':
        p.headX = 0.3 * Math.max(0, Math.sin(t * Math.PI * 3.0));
        p.bodySy = 1 - 0.02 * Math.abs(Math.sin(t * Math.PI * 3.0));
        break;
      case 'think':
        p.armLz = 2.45 + Math.sin(t * 1.4) * 0.05;
        p.armLx = -0.72;
        p.armRz = 0.34;
        p.armRx = -0.25;
        p.headZ = -0.15 + Math.sin(t * 1.2) * 0.03;
        p.headX = -0.08;
        p.headY = 0.1;
        p.rootYaw = 0.05;
        break;
      case 'explain':
        p.armRz = 1.05 + Math.sin(t * 3.3) * 0.34;
        p.armRx = -0.72 + Math.sin(t * 2.1) * 0.16;
        p.armLz = -1.0 - Math.sin(t * 3.3 + Math.PI) * 0.3;
        p.armLx = -0.58 + Math.sin(t * 2.1 + Math.PI) * 0.14;
        p.headX = Math.sin(t * 2.9) * 0.055;
        p.headZ = Math.sin(t * 1.7) * 0.05;
        p.rootY = Math.sin(t * 2.9) * 0.02;
        break;
      case 'point':
        p.armRz = 1.62;
        p.armRx = -1.2;
        p.headZ = -0.04;
        p.headY = 0.16;
        p.rootYaw = 0.14;
        break;
      case 'joy':
        p.armRz = 2.72 + Math.sin(t * 9) * 0.18;
        p.armRx = -0.12;
        p.armLz = -2.72 - Math.sin(t * 9) * 0.18;
        p.armLx = -0.12;
        p.rootY = Math.abs(Math.sin(t * 6.5)) * 0.17;
        p.bodySy = 1 + Math.sin(t * 13) * 0.025;
        p.bodySx = 1 - Math.sin(t * 13) * 0.015;
        p.headX = -0.1;
        p.headZ = Math.sin(t * 6.5) * 0.05;
        break;
      case 'farewell':
        p.armRz = 2.28 + Math.sin(t * 9) * 0.3;
        p.armRx = -0.15;
        p.headX = 0.2 * Math.max(0, Math.sin(t * 2.3));
        p.headZ = 0.05;
        p.rootYaw = Math.sin(t * 2.1) * 0.06;
        break;
      default:
        break;
    }
    if (speakingNow && name === 'idle') {
      p.armRz = 0.55 + Math.sin(t * 3.2) * 0.18;
      p.armRx = -0.35;
    }
    return p;
  }

  function play(name = 'idle', options = {}) {
    if (!FARMER_ACTIONS.includes(name)) name = 'idle';
    currentName = name;
    actionStart = tmp.t;
    actionDuration = options.duration !== undefined ? options.duration : ACTION_DURATION[name];
  }

  function setSpeaking(on) {
    speaking = !!on;
    if (speaking) {
      play('explain', { duration: 0 });
    } else if (currentName === 'explain') {
      play('idle');
    }
  }

  function pulseMouth(strength = 0.7) {
    pulse = Math.max(pulse, Math.min(1, Number(strength) || 0.7));
  }

  function resize() {
    const w = container.clientWidth || 320;
    const h = container.clientHeight || 300;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  if (ro) ro.observe(container);
  window.addEventListener('resize', resize);
  resize();

  function onPointerMove(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width) return;
    pointerTarget = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
  }
  function onPointerLeave() { pointerTarget = 0; }
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);

  let io = null;
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      visible = entries.some((en) => en.isIntersecting);
      if (visible) startLoop();
    }, { threshold: 0.05 });
    io.observe(container);
  }

  function startLoop() {
    if (raf || disposed) return;
    clock.getDelta();
    raf = requestAnimationFrame(frame);
  }

  function frame() {
    raf = 0;
    if (disposed) return;
    if (!visible || document.hidden) return; // 안 보이면 rAF를 멈춰 저사양 PC에서도 부담 없음
    const dt = Math.min(clock.getDelta(), 0.05);
    tmp.t += dt;
    const t = tmp.t;

    // --- 동작 가중치(부드러운 전환) ---
    const age = t - actionStart;
    let target = poseFor(currentName, age, speaking);
    let weight = 1;
    if (actionDuration > 0) {
      const remain = actionDuration - age;
      if (remain <= 0) {
        play(speaking ? 'explain' : 'idle');
        target = poseFor(currentName, 0, speaking);
        weight = 0;
      } else {
        weight = Math.min(1, age / 0.25, remain / 0.3);
      }
    } else {
      weight = Math.min(1, age / 0.25);
    }
    weight = smooth(weight);

    const idle = poseFor('idle', t, false);
    const idleBreath = Math.sin(t * 1.9);
    const pose = {};
    for (const k of Object.keys(BASE)) {
      pose[k] = idle[k] + (target[k] - idle[k]) * weight;
    }
    // 기본 대기 숨쉬기
    pose.rootY += idleBreath * 0.012 * (1 - weight * 0.5);
    pose.bodySy *= 1 + idleBreath * 0.012;
    pose.headX += Math.sin(t * 1.9) * 0.018;
    pose.headZ += Math.sin(t * 0.9) * 0.025;
    pose.armLz += Math.sin(t * 1.9) * 0.03;
    pose.armRz += -Math.sin(t * 1.9) * 0.03;
    pose.rootYaw += pointerX * 0.18;
    pose.headY += pointerX * 0.12;
    if (currentName === 'think' && weight > 0.5) pose.headX -= 0.05;

    // --- 적용 ---
    root.position.y = pose.rootY;
    root.rotation.y = pose.rootYaw;
    body.scale.set(pose.bodySx, pose.bodySy, pose.bodySx);
    head.rotation.set(pose.headX, pose.headY, pose.headZ);
    armL.rotation.set(pose.armLx, 0, pose.armLz);
    armR.rotation.set(pose.armRx, 0, pose.armRz);
    shadow.scale.setScalar(1 - Math.min(0.18, Math.max(0, pose.rootY) * 0.8));
    shadow.material.opacity = 0.16 - Math.min(0.08, Math.max(0, pose.rootY) * 0.35);

    // --- 눈 깜빡임 ---
    if (t * 1.0 > nextBlink) {
      blinkStart = t;
      nextBlink = t + 2.2 + Math.random() * 3.0;
    }
    const bAge = t - blinkStart;
    let eyeScale = 1;
    if (bAge >= 0 && bAge < 0.16) eyeScale = 0.12 + Math.abs(bAge - 0.08) / 0.08 * 0.88;
    eyeL.group.scale.y = eyeScale;
    eyeR.group.scale.y = eyeScale;
    // 생각할 때 눈동자 위로
    const lookUp = currentName === 'think' ? -0.022 * weight : 0;
    eyeL.pupil.position.y = -0.005 + lookUp;
    eyeR.pupil.position.y = -0.005 + lookUp;

    // --- 입모양 립싱크 ---
    if (speaking) {
      const talk = 0.5 + 0.34 * Math.sin(t * 15.5) + 0.18 * Math.sin(t * 9.2 + 1.3) + 0.1 * Math.sin(t * 23.1);
      mouthOpen += (Math.max(0.05, Math.min(1, talk)) - mouthOpen) * Math.min(1, dt * 16);
    } else if (pulse > 0.02) {
      mouthOpen = Math.max(mouthOpen * 0.86, pulse);
      pulse *= 0.8;
    } else {
      mouthOpen += (0 - mouthOpen) * Math.min(1, dt * 10);
    }
    // 생각 중에는 입을 오므리고, 기쁨/인사는 살짝 미소
    const smile = currentName === 'joy' || currentName === 'greet' || currentName === 'wave' ? 0.12 * weight : 0;
    mouth.scale.set(1.05 + mouthOpen * 0.25, 0.2 + mouthOpen * 1.15 + smile, 0.42);

    // --- 포인터 시선(부드럽게) ---
    pointerX += (pointerTarget - pointerX) * Math.min(1, dt * 5);

    // 카메라 미세한 흔들림
    camera.position.x = Math.sin(t * 0.45) * 0.1;
    camera.position.y = 1.3 + Math.sin(t * 0.6) * 0.025;
    camera.lookAt(0, 1.1, 0);

    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  function onVisibility() {
    if (!document.hidden && visible) startLoop();
  }
  document.addEventListener('visibilitychange', onVisibility);

  function onContextLost(e) {
    e.preventDefault();
    if (disposed) return;
    try {
      cleanup();
      const replacement = createSvgFarmer(container, opts);
      if (typeof opts.onContextLost === 'function') opts.onContextLost(replacement);
    } catch (_err) { /* ignore */ }
  }
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);

  function cleanup() {
    disposed = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (ro) ro.disconnect();
    if (io) io.disconnect();
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', onVisibility);
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
    renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
    renderer.dispose();
    container.innerHTML = '';
  }

  // 첫 렌더는 즉시 한 번(로딩 직후 빈 화면 방지)
  renderer.render(scene, camera);
  startLoop();

  return {
    mode: 'webgl',
    supported: true,
    play,
    setSpeaking,
    pulseMouth,
    dispose: cleanup,
    get currentAction() { return currentName; },
  };
}

/* ==========================================================================
   공개 팩토리 — WebGL 가능하면 3D, 아니면 2D SVG
   ========================================================================== */
export async function createFarmer(container, opts = {}) {
  if (!container) throw new Error('farmer container is required');
  const forceFallback = opts.forceFallback || prefersLite();
  if (!forceFallback && detectWebGL()) {
    try {
      const THREE = await import('../vendor/three.module.min.js');
      let impl = createWebGLFarmer(THREE, container, {
        ...opts,
        onContextLost: (replacement) => { impl = replacement; },
      });
      // 외부에서는 proxy 하나만 들고, WebGL 컨텍스트를 잃으면 자동으로 SVG 구현으로 넘어간다.
      return {
        get mode() { return impl.mode; },
        get currentAction() { return impl.currentAction; },
        play: (...a) => impl.play(...a),
        setSpeaking: (...a) => impl.setSpeaking(...a),
        pulseMouth: (...a) => impl.pulseMouth(...a),
        dispose: () => impl.dispose(),
      };
    } catch (err) {
      console.warn('[farmer3d] WebGL 초기화 실패, 간단 모드(2D)로 전환합니다.', err);
      container.innerHTML = '';
    }
  }
  return createSvgFarmer(container, opts);
}
