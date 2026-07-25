import * as THREE from 'three';

// ============================================================
// ETAT GLOBAL
// ============================================================
const socket = io();
let mobileForced = false;
const autoMobile = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
const useMobile = () => mobileForced || autoMobile;

let myId = null;
let roomState = null;
let myRole = null;
let mapId = 'theatre';
let seed = 1;
let startTimestamp = 0;
let duration = 180;
let settings = null;
let selectedStarChoice = 'random';

const remotePlayers = new Map();
let npcs = [];
let blockedZones = [];
let photoBeacons = [];
let colliders = [];       // { x, z, hw, hd, yMin?, yMax? } yMin/yMax limitent le collider a un etage precis
let pointsOfInterest = []; // { x, z, radius }
let mapRooms = [];         // { x1, x2, z1, z2, floorY } zones jouables ou les PNG peuvent errer (floorY = hauteur de l'etage)
let floorZones = [];       // { x1, x2, z1, z2, y } plateaux d'etage (sol a hauteur y)
let ramps = [];            // { x1, x2, z1, z2, y0, y1, axis } escaliers/rampes reliant deux etages
let playerFloorY = 0;      // hauteur du sol sous le joueur local (mise a jour en continu selon sa position)
let drawInterval = null;

const $ = (id) => document.getElementById(id);
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  $(id).classList.remove('hidden');
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// ============================================================
// TOUCHES PERSONNALISABLES (PC)
// ============================================================
const DEFAULT_KEYBINDS = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
  sprint: 'ShiftLeft', sniper: 'KeyV', disguise: 'KeyC',
  camera: 'KeyQ', takePhoto: 'Space',
  interrogate: 'KeyR', freeze: 'KeyF', smoke: 'KeyG'
};
const KEYBIND_LABELS = {
  forward: 'Avancer', back: 'Reculer', left: 'Gauche', right: 'Droite',
  sprint: 'Courir / Sprint', sniper: 'Viser (sniper)', disguise: 'Deguisement',
  camera: 'Ouvrir/fermer la camera', takePhoto: 'Prendre la photo',
  interrogate: 'Interroger', freeze: 'Freeze', smoke: 'Fumigene'
};
let keyBindings = { ...DEFAULT_KEYBINDS };
try {
  const saved = JSON.parse(localStorage.getItem('svp_keybinds') || 'null');
  if (saved) keyBindings = { ...DEFAULT_KEYBINDS, ...saved };
} catch (e) { /* ignore */ }

function renderKeybindsModal() {
  const list = $('keybinds-list');
  list.innerHTML = '';
  Object.keys(DEFAULT_KEYBINDS).forEach(action => {
    const row = document.createElement('div');
    row.className = 'keybind-row';
    const label = document.createElement('span');
    label.textContent = KEYBIND_LABELS[action];
    const keyBtn = document.createElement('span');
    keyBtn.className = 'keybind-key';
    keyBtn.textContent = keyBindings[action].replace('Key', '').replace('Left', '').replace('Digit', '');
    keyBtn.onclick = () => {
      keyBtn.textContent = '...';
      keyBtn.classList.add('listening');
      const capture = (e) => {
        e.preventDefault();
        keyBindings[action] = e.code;
        localStorage.setItem('svp_keybinds', JSON.stringify(keyBindings));
        document.removeEventListener('keydown', capture, true);
        renderKeybindsModal();
      };
      document.addEventListener('keydown', capture, true);
    };
    row.appendChild(label);
    row.appendChild(keyBtn);
    list.appendChild(row);
  });
}
$('btn-open-keybinds').onclick = () => { renderKeybindsModal(); $('keybinds-modal').classList.remove('hidden'); };
$('btn-close-keybinds').onclick = () => $('keybinds-modal').classList.add('hidden');

// ============================================================
// MENU
// ============================================================
$('btn-toggle-mobile').onclick = () => {
  mobileForced = !mobileForced;
  $('btn-toggle-mobile').textContent = `📱 Forcer les commandes tactiles : ${mobileForced ? 'ON' : 'OFF'}`;
};
$('btn-create-room').onclick = () => {
  const name = $('input-name').value.trim() || 'Joueur';
  socket.emit('create_room', { name });
};
$('btn-join-room').onclick = () => {
  const name = $('input-name').value.trim() || 'Joueur';
  const code = $('input-code').value.trim().toUpperCase();
  if (!code) { $('menu-error').textContent = 'Entre un code de salle.'; return; }
  socket.emit('join_room', { code, name });
};
socket.on('error_message', (d) => { $('menu-error').textContent = d.message; });
socket.on('joined', (d) => {
  myId = d.id;
  $('lobby-code').textContent = d.code;
  showScreen('screen-lobby');
});

// ============================================================
// LOBBY
// ============================================================
socket.on('lobby_state', (state) => {
  roomState = state;
  settings = state.settings;
  selectedStarChoice = state.starChoice || 'random';
  const isHost = state.hostId === myId;
  $('btn-start-game').classList.toggle('hidden', !isHost);
  $('btn-settings').classList.toggle('hidden', !isHost);

  $('lobby-players').innerHTML = '';
  state.players.forEach(p => {
    const li = document.createElement('li');
    li.textContent = p.name + (p.id === state.hostId ? ' 👑' : '');
    $('lobby-players').appendChild(li);
  });

  const picker = $('star-picker');
  picker.innerHTML = '';
  const addOption = (id, label) => {
    const li = document.createElement('li');
    li.textContent = label;
    li.classList.toggle('selected', selectedStarChoice === id);
    if (isHost) li.onclick = () => socket.emit('set_star_choice', { choice: id });
    picker.appendChild(li);
  };
  addOption('random', '🎲 Aleatoire');
  state.players.forEach(p => addOption(p.id, p.name));

  syncSettingsInputs();
});

function syncSettingsInputs() {
  if (!settings) return;
  $('set-duration').value = settings.duration;
  $('set-speed').value = settings.speed;
  $('set-npc').value = settings.npcCount;
  $('set-disguise').value = settings.disguiseDuration;
  $('set-cooldown').value = settings.cameraCooldown;
  $('set-zonelock').value = settings.zoneLockDuration;
  $('set-map').value = settings.map;
  $('set-interrogate').value = settings.interrogateCount;
  $('set-freeze-duration').value = settings.freezeDuration;
  $('set-freeze-count').value = settings.freezeCount;
  $('set-smoke').value = settings.smokeCount;
}
$('btn-copy-code').onclick = async () => {
  const code = $('lobby-code').textContent;
  const btn = $('btn-copy-code');
  try {
    await navigator.clipboard.writeText(code);
  } catch (e) {
    // solution de repli si l'API clipboard est indisponible (contexte non securise, vieux navigateur...)
    const tmp = document.createElement('textarea');
    tmp.value = code;
    tmp.style.position = 'fixed';
    tmp.style.opacity = '0';
    document.body.appendChild(tmp);
    tmp.select();
    try { document.execCommand('copy'); } catch (e2) { /* rien de plus a faire */ }
    document.body.removeChild(tmp);
  }
  const original = btn.textContent;
  btn.textContent = '✅ Copie !';
  setTimeout(() => { btn.textContent = original; }, 1500);
};
$('btn-settings').onclick = () => $('settings-panel').classList.remove('hidden');
$('btn-close-settings').onclick = () => $('settings-panel').classList.add('hidden');
['set-duration','set-speed','set-npc','set-disguise','set-cooldown','set-zonelock','set-map','set-interrogate','set-freeze-duration','set-freeze-count','set-smoke'].forEach(id => {
  $(id).addEventListener('change', () => {
    socket.emit('update_settings', {
      duration: Number($('set-duration').value),
      speed: Number($('set-speed').value),
      npcCount: Number($('set-npc').value),
      disguiseDuration: Number($('set-disguise').value),
      cameraCooldown: Number($('set-cooldown').value),
      zoneLockDuration: Number($('set-zonelock').value),
      map: $('set-map').value,
      interrogateCount: Number($('set-interrogate').value),
      freezeDuration: Number($('set-freeze-duration').value),
      freezeCount: Number($('set-freeze-count').value),
      smokeCount: Number($('set-smoke').value)
    });
  });
});
$('btn-start-game').onclick = () => socket.emit('launch_game');

socket.on('lobby_draw_start', ({ candidates }) => {
  $('lobby-draw').classList.remove('hidden');
  const names = candidates.map(id => {
    const p = roomState.players.find(pl => pl.id === id);
    return p ? p.name : '???';
  });
  let i = 0;
  drawInterval = setInterval(() => {
    $('lobby-draw-name').textContent = names[i % names.length];
    i++;
  }, 90);
});
socket.on('player_left', ({ id }) => removeRemotePlayer(id));

// ============================================================
// DEMARRAGE DE PARTIE
// ============================================================
socket.on('game_starting', (data) => {
  if (drawInterval) { clearInterval(drawInterval); drawInterval = null; }
  $('lobby-draw').classList.add('hidden');

  mapId = data.mapId;
  seed = data.seed;
  startTimestamp = data.startTimestamp;
  duration = data.duration;
  settings = data.settings;
  const meRole = data.roles.find(r => r.id === myId);
  myRole = meRole ? meRole.role : 'paparazzi';

  $('settings-panel').classList.add('hidden');
  showScreen('screen-game');
  document.getElementById('eliminated-overlay')?.remove();

  initGameScene();
  data.roles.forEach(r => { if (r.id !== myId) setRemotePlayerRole(r.id, r.role); });

  // reinitialise l'etat de controle local (sinon un ancien mode sniper/camera/deguisement peut rester actif)
  sniperActive = false;
  camera.fov = normalFov;
  camera.updateProjectionMatrix();
  $('crosshair').classList.add('hidden');
  cameraAimActive = false;
  cameraCooldownActive = false;
  disguiseActive = false;
  disguiseCooldown = false;
  sprinting = false;
  $('viewfinder').classList.add('hidden');
  btnSniper.classList.remove('active');
  btnCamera.classList.remove('active', 'disabled');
  btnCamera.disabled = false;
  btnDisguise.classList.remove('active');
  btnDisguise.disabled = false;
  myPhotoCount = 0;

  frozenUntil = 0;
  smokeClouds.forEach(c => scene.remove(c.group));
  smokeClouds = [];
  $('smoke-overlay').style.opacity = 0;
  $('freeze-overlay').classList.add('hidden');
  $('interrogate-toast').classList.add('hidden');
  $('interrogate-count').textContent = `(${settings.interrogateCount})`;
  $('freeze-count').textContent = `(${settings.freezeCount})`;
  $('smoke-count').textContent = `(${settings.smokeCount})`;
  btnInterrogate.disabled = settings.interrogateCount <= 0;
  btnFreeze.disabled = settings.freezeCount <= 0;
  btnSmoke.disabled = settings.smokeCount <= 0;

  $('controls-star').classList.add('hidden');
  $('controls-paparazzi').classList.add('hidden');
  $('hud-top').classList.add('hidden');
  $('mobile-controls').classList.add('hidden');

  const revealIcon = $('role-reveal-icon');
  const revealText = $('role-reveal-text');
  revealIcon.textContent = myRole === 'star' ? '⭐' : '📸';
  revealText.textContent = myRole === 'star' ? 'Tu es la STAR' : 'Tu es PAPARAZZI';
  revealText.style.color = myRole === 'star' ? '#ffd700' : '#6ee7ff';
  const reveal = $('role-reveal');
  reveal.classList.remove('hidden');
  void reveal.offsetWidth; // relance l'animation CSS
  reveal.style.animation = 'none'; reveal.offsetHeight; reveal.style.animation = '';

  setTimeout(() => {
    reveal.classList.add('hidden');
    $('hud-top').classList.remove('hidden');
    $('controls-star').classList.toggle('hidden', myRole !== 'star');
    $('controls-paparazzi').classList.toggle('hidden', myRole !== 'paparazzi');
    $('hud-role').textContent = myRole === 'star' ? '⭐ Tu es la STAR' : '📸 Tu es PAPARAZZI';
    $('hud-score').textContent = myRole === 'star' ? 'Score: 0' : 'Photos: 0';
    $('mobile-controls').classList.toggle('hidden', !useMobile());
    if (!useMobile()) canvas.requestPointerLock();
  }, 2650);
});

// ============================================================
// SCENE THREE.JS
// ============================================================
const canvas = $('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 500);
let normalFov = 75;
window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
renderer.setSize(innerWidth, innerHeight);

const MAP_THEMES = {
  theatre:   { sky: 0x1b0f14, ground: 0x3a1620, accent: 0xc9a24b, propColor: 0x7a1f2b },
  backrooms: { sky: 0x8a7a2e, ground: 0xb9a53c, accent: 0xd9c65a, propColor: 0xcdb84a },
  fnaf:      { sky: 0x1a2230, ground: 0x2e3a4a, accent: 0xff6a3d, propColor: 0x3a4a5a }
};

let worldBounds = 58;

function clearScene() {
  while (scene.children.length) scene.remove(scene.children[0]);
  npcs = []; blockedZones = []; colliders = []; pointsOfInterest = []; mapRooms = [];
  floorZones = []; ramps = []; playerFloorY = 0;
  photoBeacons.forEach(b => scene.remove(b.mesh));
  photoBeacons = [];
}

function initGameScene() {
  clearScene();
  const theme = MAP_THEMES[mapId] || MAP_THEMES.theatre;
  scene.background = new THREE.Color(theme.sky);
  scene.fog = new THREE.Fog(theme.sky, 30, 110);

  scene.add(new THREE.HemisphereLight(0xffffff, theme.ground, 1.0));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.position.set(20, 30, 10);
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(worldBounds * 2.4, worldBounds * 2.4),
    new THREE.MeshStandardMaterial({ color: theme.ground })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  if (mapId === 'theatre') buildTheatre(theme);
  else if (mapId === 'backrooms') buildBackrooms(theme);
  else if (mapId === 'fnaf') buildFnaf(theme);

  if (mapRooms.length === 0) {
    mapRooms.push({ x1: -worldBounds * 0.92, x2: worldBounds * 0.92, z1: -worldBounds * 0.92, z2: worldBounds * 0.6, floorY: 0 });
  }

  const spawn = computeSpawnPosition();
  playerFloorY = spawn.floorY || 0;
  playerPos.set(spawn.x, 1.6, spawn.z);
  playerY = 0;
  yaw = Math.PI; pitch = 0;

  spawnNPCs(settings.npcCount);
  remotePlayers.forEach(rp => { scene.add(rp.mesh); });
}

function computeSpawnPosition() {
  const rooms = mapRooms.length ? mapRooms : [{ x1: -8, x2: 8, z1: -8, z2: 8, floorY: 0 }];
  // la Star demarre toujours au rez-de-chaussee (premiere zone declaree par la map) pour une experience previsible
  const groundRooms = rooms.filter(r => !r.floorY);
  if (myRole === 'star') {
    const pool = groundRooms.length ? groundRooms : rooms;
    const room = pool[Math.floor(pool.length / 2)];
    return { x: (room.x1 + room.x2) / 2, z: (room.z1 + room.z2) / 2, floorY: room.floorY || 0 };
  }
  let hash = 0;
  for (let i = 0; i < myId.length; i++) hash = (hash * 31 + myId.charCodeAt(i)) >>> 0;
  const room = rooms[hash % rooms.length];
  const pad = 3;
  const spanX = Math.max(1, room.x2 - room.x1 - pad * 2);
  const spanZ = Math.max(1, room.z2 - room.z1 - pad * 2);
  return {
    x: room.x1 + pad + ((hash >>> 4) % 971) / 971 * spanX,
    z: room.z1 + pad + ((hash >>> 9) % 977) / 977 * spanZ,
    floorY: room.floorY || 0
  };
}

function box(w, h, d, color, x, y, z, addCollider = false, colliderRange = null) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
  m.position.set(x, y, z);
  scene.add(m);
  if (addCollider) {
    const c = { x, z, hw: w / 2 + 0.3, hd: d / 2 + 0.3 };
    // colliderRange [yMin, yMax] limite le collider a une plage de hauteur (ex: garde-corps d'un etage,
    // mur qui ne bloque que le rez-de-chaussee). Sans colliderRange, le collider bloque a toute hauteur (mur plein).
    if (colliderRange) { c.yMin = colliderRange[0]; c.yMax = colliderRange[1]; }
    colliders.push(c);
  }
  return m;
}
function cyl(r, h, color, x, y, z, addCollider = false, colliderRange = null) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 16), new THREE.MeshStandardMaterial({ color }));
  m.position.set(x, y, z);
  scene.add(m);
  if (addCollider) {
    const c = { x, z, hw: r + 0.3, hd: r + 0.3 };
    if (colliderRange) { c.yMin = colliderRange[0]; c.yMax = colliderRange[1]; }
    colliders.push(c);
  }
  return m;
}
// Trace un escalier/une rampe entre deux etages : declare la zone de pente (pour le calcul de hauteur)
// et ajoute une geometrie visuelle en marches.
function stairs(x1, x2, z1, z2, y0, y1, axis, color) {
  ramps.push({ x1: Math.min(x1, x2), x2: Math.max(x1, x2), z1: Math.min(z1, z2), z2: Math.max(z1, z2), y0, y1, axis });
  const length = axis === 'x' ? Math.abs(x2 - x1) : Math.abs(z2 - z1);
  const width = axis === 'x' ? Math.abs(z2 - z1) : Math.abs(x2 - x1);
  const steps = Math.max(4, Math.round(length / 1.1));
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const sx = axis === 'x' ? x1 + (x2 - x1) * t : (x1 + x2) / 2;
    const sz = axis === 'x' ? (z1 + z2) / 2 : z1 + (z2 - z1) * t;
    const sy = y0 + (y1 - y0) * t;
    box(axis === 'x' ? length / steps + 0.05 : width, 0.18, axis === 'x' ? width : length / steps + 0.05, color, sx, sy, sz);
  }
}
// Hauteur du sol a une position (x,z) donnee : d'abord les rampes/escaliers (hauteur interpolee),
// sinon le plateau d'etage correspondant, sinon le rez-de-chaussee (0).
function groundHeightAt(x, z) {
  for (const r of ramps) {
    if (x >= r.x1 && x <= r.x2 && z >= r.z1 && z <= r.z2) {
      const t = r.axis === 'x' ? (x - r.x1) / (r.x2 - r.x1) : (z - r.z1) / (r.z2 - r.z1);
      return r.y0 + (r.y1 - r.y0) * Math.max(0, Math.min(1, t));
    }
  }
  for (const f of floorZones) {
    if (x >= f.x1 && x <= f.x2 && z >= f.z1 && z <= f.z2) return f.y;
  }
  return 0;
}
function textPlane(text, w, h, bg, fg) {
  const cnv = document.createElement('canvas');
  cnv.width = 256; cnv.height = 128;
  const ctx = cnv.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = fg; ctx.font = 'bold 40px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 64);
  const tex = new THREE.CanvasTexture(cnv);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
  return m;
}
function painting(x, y, z, ry, theme) {
  const g = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2, 1.5, 0.12), new THREE.MeshStandardMaterial({ color: 0x2b1a0d }));
  g.add(frame);
  const artColors = [0xd9534f, 0x4f7fd9, 0x7fd94f, 0xd9c34f, 0xa64fd9];
  const art = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.2), new THREE.MeshStandardMaterial({ color: artColors[Math.floor(Math.random() * artColors.length)] }));
  art.position.z = 0.07;
  g.add(art);
  g.position.set(x, y, z);
  g.rotation.y = ry;
  scene.add(g);
  const px = x + Math.sin(ry) * 2.2, pz = z + Math.cos(ry) * 2.2;
  pointsOfInterest.push({ x: px, z: pz, radius: 2.6 });
}

// ---------------- THEATRE (salle a l'italienne, parterre + balcon) ----------------
function buildTheatre(theme) {
  const halfW = 23, halfZ = 30, wallH = 9;
  const balconyY = 4.6, balconyDepth = 16;
  const stageZ = -halfZ;

  mapRooms.push({ x1: -halfW + 2, x2: halfW - 2, z1: -halfZ + 2, z2: halfZ - balconyDepth - 2, floorY: 0 });

  // murs exterieurs (rez-de-chaussee + balcon, pleine hauteur)
  box(halfW * 2, wallH, 1, theme.propColor, 0, wallH / 2, -halfZ, true);
  box(halfW * 2, wallH, 1, theme.propColor, 0, wallH / 2, halfZ, true);
  box(1, wallH, halfZ * 2, theme.propColor, -halfW, wallH / 2, 0, true);
  box(1, wallH, halfZ * 2, theme.propColor, halfW, wallH / 2, 0, true);

  // scene + rideau + ecran
  box(halfW * 2 - 6, 5.4, 0.6, 0x2b0f14, 0, 2.7, stageZ + 1, true);
  box(4, 6, 0.4, 0x7a1f2b, -halfW + 4, 3, stageZ + 1.4);
  box(4, 6, 0.4, 0x7a1f2b, halfW - 4, 3, stageZ + 1.4);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(halfW * 2 - 14, 6.2), new THREE.MeshBasicMaterial({ color: 0xfdf6e3 }));
  screen.position.set(0, 4.4, stageZ + 1.15);
  scene.add(screen);
  const stageLight = new THREE.PointLight(0xffdca8, 1.4, 34, 1.8);
  stageLight.position.set(0, 7, stageZ + 6);
  scene.add(stageLight);
  pointsOfInterest.push({ x: 0, z: stageZ + 8, radius: 12 });

  // rangees de fauteuils au parterre (les deux premiers rangs bloquent le passage)
  for (let row = 0; row < 9; row++) {
    const z = stageZ + 9 + row * 3;
    for (let i = -10; i <= 10; i++) box(0.75, 0.9, 0.75, 0x7a1f2b, i * 1.9, 0.45, z, row < 2);
  }

  // colonnes dorees le long des murs du parterre
  for (let i = -1; i <= 1; i += 2) {
    for (let z = -halfZ + 8; z < halfZ - balconyDepth; z += 10) {
      cyl(0.5, wallH - 1, theme.accent, i * (halfW - 2), (wallH - 1) / 2, z, true);
    }
  }

  // lustres suspendus (chandeliers) au-dessus du parterre
  for (let z = -halfZ + 14; z < halfZ - balconyDepth; z += 16) {
    const chandelier = new THREE.PointLight(0xffdca8, 1.1, 22, 2);
    chandelier.position.set(0, wallH - 1.4, z);
    scene.add(chandelier);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 10), new THREE.MeshStandardMaterial({ color: 0xffe8b0, emissive: 0xffb84f, emissiveIntensity: 0.8 }));
    bulb.position.copy(chandelier.position);
    scene.add(bulb);
  }

  // ---- balcon (etage superieur), accessible par deux escaliers symetriques ----
  const balZ1 = halfZ - balconyDepth, balZ2 = halfZ - 0.5; // flush contre le mur du fond
  const balX1 = -(halfW - 0.5), balX2 = halfW - 0.5;       // flush contre les murs lateraux
  mapRooms.push({ x1: balX1, x2: balX2, z1: balZ1, z2: balZ2, floorY: balconyY });
  floorZones.push({ x1: balX1, x2: balX2, z1: balZ1, z2: balZ2, y: balconyY });

  const balSlab = new THREE.Mesh(new THREE.BoxGeometry(balX2 - balX1, 0.5, balZ2 - balZ1), new THREE.MeshStandardMaterial({ color: theme.propColor }));
  balSlab.position.set(0, balconyY - 0.25, (balZ1 + balZ2) / 2);
  scene.add(balSlab);

  // garde-corps du balcon (ne bloque qu'a hauteur du balcon), avec un passage libre a chaque escalier
  const railGap = 9;
  box((halfW * 2 - 1) - railGap * 2, 1.1, 0.3, theme.accent, 0, balconyY + 0.55, balZ1, true, [balconyY - 0.3, balconyY + 3]);
  // mur bas sous le balcon : bloque le rez-de-chaussee, laisse les deux escaliers lateraux libres
  const gapHalf = 6;
  box(halfW * 2 - gapHalf * 2, wallH, 0.6, theme.propColor, 0, wallH / 2, balZ1, true, [-0.5, balconyY - 0.6]);

  // fauteuils du balcon
  for (let row = 0; row < 3; row++) {
    const z = balZ1 + 3 + row * 3;
    for (let i = -9; i <= 9; i++) box(0.7, 0.85, 0.7, 0x5a1620, i * 1.9, balconyY + 0.45, z, row === 0, [balconyY - 0.3, balconyY + 3]);
  }

  // escaliers symetriques menant au balcon depuis le parterre
  stairs(-halfW + 2, -halfW + 7, balZ1 - 8, balZ1, 0, balconyY, 'z', 0x4a1a24);
  stairs(halfW - 7, halfW - 2, balZ1 - 8, balZ1, 0, balconyY, 'z', 0x4a1a24);
  box(0.2, 1.0, 8.2, theme.accent, -halfW + 2, 1.5, balZ1 - 4, true, [-1, balconyY + 2]);
  box(0.2, 1.0, 8.2, theme.accent, halfW - 2, 1.5, balZ1 - 4, true, [-1, balconyY + 2]);

  // eclairage dedie au balcon (plus doux, spots dores)
  const balLight = new THREE.PointLight(0xffdca8, 1, 24, 2);
  balLight.position.set(0, balconyY + 4, (balZ1 + balZ2) / 2);
  scene.add(balLight);

  pointsOfInterest.push({ x: 0, z: (balZ1 + balZ2) / 2, radius: 10 });
}

// ---------------- BACKROOMS (dedale sans fin + mezzanine/conduit) ----------------
function buildBackrooms(theme) {
  const bw = 70, bd = 70, halfW = bw / 2, halfZ = bd / 2, wallH = 4.2;
  mapRooms.push({ x1: -halfW + 2, x2: halfW - 2, z1: -halfZ + 2, z2: halfZ - 2, floorY: 0 });

  box(bw, wallH, 1, 0xb9a53c, 0, wallH / 2, -halfZ, true);
  box(bw, wallH, 1, 0xb9a53c, 0, wallH / 2, halfZ, true);
  box(1, wallH, bd, 0xb9a53c, -halfW, wallH / 2, 0, true);
  box(1, wallH, bd, 0xb9a53c, halfW, wallH / 2, 0, true);

  // labyrinthe de cloisons interieures (generation seedee, identique pour tous les clients)
  const rnd = mulberry32(seed + 77);
  const cellSize = 9;
  const cols = Math.floor(bw / cellSize), rows = Math.floor(bd / cellSize);
  const loX1 = halfW - 16, loX2 = halfW - 0.5, loZ1 = halfZ - 16, loZ2 = halfZ - 0.5; // reserve pour la mezzanine (coin NE)
  for (let cx = 0; cx < cols; cx++) {
    for (let cz = 0; cz < rows; cz++) {
      const x = -halfW + cellSize / 2 + cx * cellSize;
      const z = -halfZ + cellSize / 2 + cz * cellSize;
      if (x > loX1 - 5 && z > loZ1 - 5) continue; // pas de cloison sous/dans la mezzanine
      if (rnd() < 0.42) {
        const horiz = rnd() < 0.5;
        const len = cellSize * (0.55 + rnd() * 0.4);
        if (horiz) box(len, wallH, 0.4, theme.propColor, x, wallH / 2, z, true);
        else box(0.4, wallH, len, theme.propColor, x, wallH / 2, z, true);
      }
      if (rnd() < 0.4) pointsOfInterest.push({ x, z, radius: 3 });
    }
  }

  // neons au plafond, ambiance blafarde ; certains grillent/clignotent
  const rndL = mulberry32(seed + 321);
  for (let cx = 0; cx < cols; cx++) {
    for (let cz = 0; cz < rows; cz++) {
      if (rndL() < 0.5) continue;
      const x = -halfW + cellSize / 2 + cx * cellSize, z = -halfZ + cellSize / 2 + cz * cellSize;
      const flicker = rndL() < 0.15;
      const l = new THREE.PointLight(0xf5eeb0, flicker ? 0.35 : 0.85, 11, 2.2);
      l.position.set(x, wallH - 0.3, z);
      scene.add(l);
      const fixture = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 0.5), new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xfff3c4, emissiveIntensity: flicker ? 0.3 : 0.9 }));
      fixture.position.set(x, wallH - 0.15, z);
      scene.add(fixture);
    }
  }

  // barils et cartons au sol qui bloquent le passage (demandes explicitement : ne pas les traverser)
  const rndP = mulberry32(seed + 555);
  for (let i = 0; i < 16; i++) {
    const x = (rndP() - 0.5) * (bw - 8), z = (rndP() - 0.5) * (bd - 8);
    if (Math.abs(x) < 6 && Math.abs(z) < 6) continue;
    if (rndP() < 0.5) cyl(0.5, 1.1, 0x8a6a2a, x, 0.55, z, true);
    else box(0.9, 0.9, 0.9, 0x6b5a2f, x, 0.45, z, true);
  }

  // ---- mezzanine / conduit de ventilation surélevé (coin nord-est) ----
  const loftY = 3.4;
  mapRooms.push({ x1: loX1 + 1, x2: loX2 - 1, z1: loZ1 + 1, z2: loZ2 - 1, floorY: loftY });
  floorZones.push({ x1: loX1 + 1, x2: loX2 - 1, z1: loZ1 + 1, z2: loZ2 - 1, y: loftY });

  const slab = new THREE.Mesh(new THREE.BoxGeometry(loX2 - loX1, 0.4, loZ2 - loZ1), new THREE.MeshStandardMaterial({ color: 0x8a7a3a }));
  slab.position.set((loX1 + loX2) / 2, loftY - 0.2, (loZ1 + loZ2) / 2);
  scene.add(slab);

  const stairGap = 7; // segment laisse libre pour l'escalier, cote loZ2
  // garde-corps mezzanine (ne bloque qu'a hauteur de la mezzanine)
  box(loX2 - loX1, 1, 0.25, 0x5a4d22, (loX1 + loX2) / 2, loftY + 0.5, loZ1, true, [loftY - 0.3, loftY + 3]);
  box(0.25, 1, (loZ2 - stairGap) - loZ1, 0x5a4d22, loX1, loftY + 0.5, (loZ1 + (loZ2 - stairGap)) / 2, true, [loftY - 0.3, loftY + 3]);
  // murs bas sous la mezzanine (bloquent le sol, laissent l'escalier libre)
  box(loX2 - loX1 + 1, wallH, 0.4, theme.propColor, (loX1 + loX2) / 2, wallH / 2, loZ1, true, [-0.5, loftY - 0.6]);
  box(0.4, wallH, (loZ2 - stairGap) - loZ1, theme.propColor, loX1, wallH / 2, (loZ1 + (loZ2 - stairGap)) / 2, true, [-0.5, loftY - 0.6]);

  // escalier metallique menant a la mezzanine
  stairs(loX1 - 6, loX1, loZ2 - stairGap, loZ2, 0, loftY, 'x', 0x4a4020);
  box(6, 1, 0.2, 0x2f2a12, loX1 - 3, 1.7, loZ2 - stairGap - 0.1, true, [-1, loftY + 2]);
  box(6, 1, 0.2, 0x2f2a12, loX1 - 3, 1.7, loZ2 + 0.1, true, [-1, loftY + 2]);

  const loftLight = new THREE.PointLight(0xf5eeb0, 0.9, 16, 2);
  loftLight.position.set((loX1 + loX2) / 2, loftY + 3, (loZ1 + loZ2) / 2);
  scene.add(loftLight);

  pointsOfInterest.push({ x: (loX1 + loX2) / 2, z: (loZ1 + loZ2) / 2, radius: 7 });
}

// ---------------- FNAF (atrium façon parc d'attraction, ambiance originale) ----------------
function buildFnaf(theme) {
  const halfW = 25, halfZ = 27, wallH = 8;
  const mezzY = 4.2, mezzDepth = 14;
  mapRooms.push({ x1: -halfW + 2, x2: halfW - 2, z1: -halfZ + 2, z2: halfZ - mezzDepth - 2, floorY: 0 });

  box(halfW * 2, wallH, 1, theme.propColor, 0, wallH / 2, -halfZ, true);
  box(halfW * 2, wallH, 1, theme.propColor, 0, wallH / 2, halfZ, true);
  box(1, wallH, halfZ * 2, theme.propColor, -halfW, wallH / 2, 0, true);
  box(1, wallH, halfZ * 2, theme.propColor, halfW, wallH / 2, 0, true);

  // enseigne d'entree
  const sign = textPlane('FAZCADE', 4, 1.4, '#1a2230', '#ff6a3d');
  sign.position.set(0, 6, -halfZ + 0.6);
  scene.add(sign);
  const signGlow = new THREE.PointLight(0xff6a3d, 1.2, 20, 2);
  signGlow.position.set(0, 6, -halfZ + 4);
  scene.add(signGlow);

  // comptoir snack / accueil
  box(8, 1.3, 2.4, 0x3a4a5a, 0, 0.65, -6, true);
  pointsOfInterest.push({ x: 0, z: -6, radius: 6 });

  // rangee de bornes d'arcade colorees (alcove sur le cote)
  const arcadeColors = [0xff6a3d, 0x3dd6ff, 0xffd23d, 0x8a3dff];
  for (let i = 0; i < 8; i++) {
    const x = -halfW + 3.5;
    const z = -halfZ + 6 + i * 3.4;
    box(1.4, 2, 1.1, 0x22303e, x, 1, z, true);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.6), new THREE.MeshBasicMaterial({ color: arcadeColors[i % arcadeColors.length] }));
    scr.position.set(x + 0.56, 1.5, z);
    scr.rotation.y = -Math.PI / 2;
    scene.add(scr);
  }
  pointsOfInterest.push({ x: -halfW + 3.5, z: -halfZ + 16, radius: 10 });

  // pots de plantes decoratifs disperses au sol (demandes explicitement : ne pas les traverser)
  const rnd = mulberry32(seed + 909);
  for (let i = 0; i < 12; i++) {
    const x = (rnd() - 0.5) * (halfW * 2 - 8);
    const z = -halfZ + 4 + rnd() * (halfZ * 2 - mezzDepth - 8);
    if (Math.abs(x) < 5 && Math.abs(z + 6) < 4) continue; // laisse le comptoir degage
    cyl(0.55, 0.8, 0x8a5a3a, x, 0.4, z, true);
    cyl(0.35, 1.2, 0x2f7a3a, x, 1.1, z);
  }
  // barils/caisses de stockage pres du comptoir
  for (let i = 0; i < 5; i++) {
    const x = -halfW + 4 + i * 2.2;
    cyl(0.45, 1.1, 0x5a4a3a, x, 0.55, halfZ - mezzDepth - 4, true);
  }

  // eclairage general chaleureux type verriere d'atrium
  const skylight = new THREE.PointLight(0xfff2d9, 1, 40, 1.6);
  skylight.position.set(0, wallH - 1, 0);
  scene.add(skylight);

  // ---- passerelle du toit-terrasse (etage superieur), accessible par un escalier central ----
  const mezZ1 = halfZ - mezzDepth, mezZ2 = halfZ - 0.5; // flush contre le mur du fond
  const mezX1 = -(halfW - 0.5), mezX2 = halfW - 0.5;    // flush contre les murs lateraux
  mapRooms.push({ x1: mezX1, x2: mezX2, z1: mezZ1, z2: mezZ2, floorY: mezzY });
  floorZones.push({ x1: mezX1, x2: mezX2, z1: mezZ1, z2: mezZ2, y: mezzY });

  const mezSlab = new THREE.Mesh(new THREE.BoxGeometry(mezX2 - mezX1, 0.4, mezZ2 - mezZ1), new THREE.MeshStandardMaterial({ color: theme.propColor }));
  mezSlab.position.set(0, mezzY - 0.2, (mezZ1 + mezZ2) / 2);
  scene.add(mezSlab);

  // rambarde (deux segments, avec un passage libre au centre pour l'escalier)
  const railGap = 5;
  box(-railGap - mezX1, 1, 0.3, theme.accent, (mezX1 - railGap) / 2, mezzY + 0.55, mezZ1, true, [mezzY - 0.3, mezzY + 3]);
  box(mezX2 - railGap, 1, 0.3, theme.accent, (railGap + mezX2) / 2, mezzY + 0.55, mezZ1, true, [mezzY - 0.3, mezzY + 3]);
  // mur bas sous la passerelle (bloque le rez-de-chaussee, laisse l'escalier central libre)
  const gapHalf = 3.5;
  box(mezX2 - mezX1 - gapHalf * 2, wallH, 0.5, theme.propColor, 0, wallH / 2, mezZ1, true, [-0.5, mezzY - 0.6]);

  stairs(-gapHalf, gapHalf, mezZ1 - 7, mezZ1, 0, mezzY, 'z', 0x3a4a5a);
  box(0.2, 1, 7.2, theme.accent, -gapHalf, 1.8, mezZ1 - 3.5, true, [-1, mezzY + 2]);
  box(0.2, 1, 7.2, theme.accent, gapHalf, 1.8, mezZ1 - 3.5, true, [-1, mezzY + 2]);

  // quelques pots sur la passerelle egalement
  for (let i = -1; i <= 1; i += 2) {
    cyl(0.5, 0.75, 0x8a5a3a, i * (mezX2 - 3), mezzY + 0.4, (mezZ1 + mezZ2) / 2, true, [mezzY - 0.1, mezzY + 3]);
  }

  const mezLight = new THREE.PointLight(0xfff2d9, 1, 26, 1.8);
  mezLight.position.set(0, mezzY + 3.5, (mezZ1 + mezZ2) / 2);
  scene.add(mezLight);

  pointsOfInterest.push({ x: 0, z: (mezZ1 + mezZ2) / 2, radius: 8 });
}

// ============================================================
// PNG (FOULE) - IA
// ============================================================
function makeHumanoid(color, skinTone, scaleVar = 1) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.9, 4, 8), new THREE.MeshStandardMaterial({ color }));
  body.position.y = 1.0;
  g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 12), new THREE.MeshStandardMaterial({ color: skinTone || 0xe8b98a }));
  head.position.y = 1.75;
  g.add(head);
  // petite touche de cheveux pour varier les silhouettes
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.29, 10, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshStandardMaterial({ color: HAIR_COLORS[Math.floor(Math.random() * HAIR_COLORS.length)] }));
  hair.position.y = 1.8;
  g.add(hair);
  g.scale.setScalar(scaleVar);
  return g;
}
const SKIN_TONES = [0xe8b98a, 0xc98a5c, 0x8d5a3c, 0x5c3a24, 0xf2d3b0, 0xa8785a];
const HAIR_COLORS = [0x1a1210, 0x3a2414, 0x6b4226, 0x8a6d3b, 0x1a1a1a, 0xc9a86a, 0x5c3a1a];
function makeCrown() {
  const g = new THREE.Group();
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.16, 10), new THREE.MeshStandardMaterial({ color: 0xffd700, metalness: 0.6, roughness: 0.3 }));
  g.add(band);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 6), new THREE.MeshStandardMaterial({ color: 0xffd700 }));
    spike.position.set(Math.cos(a) * 0.28, 0.15, Math.sin(a) * 0.28);
    g.add(spike);
  }
  g.position.y = 2.02;
  return g;
}
function makeCameraProp() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.16), new THREE.MeshStandardMaterial({ color: 0x1a1a1a }));
  g.add(body);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.12), new THREE.MeshStandardMaterial({ color: 0x111111 }));
  grip.position.set(-0.14, -0.04, 0);
  g.add(grip);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.2, 14), new THREE.MeshStandardMaterial({ color: 0x2b2b2b }));
  lens.rotation.x = Math.PI / 2; // aligne l'axe du cylindre sur +Z local (vers l'avant)
  lens.position.set(0.04, 0, 0.18);
  g.add(lens);
  const flash = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x666666 }));
  flash.position.set(0.1, 0.16, 0.05);
  g.add(flash);
  // le groupe est attache au buste, oriente vers l'avant du personnage (+Z local)
  g.position.set(0.12, 1.55, 0.42);
  g.rotation.y = 0;
  return g;
}

const NPC_COLORS = [
  0x6b8f71, 0x9b6b8f, 0x6b7f9b, 0xbfa15a, 0x8a5a5a, 0x5a8a7f, 0xb0813f,
  0xd94f6b, 0x4f8fd9, 0x7fbf6b, 0xd9a34f, 0x6b4fd9, 0x4fd9c7, 0xd96b4f,
  0x2f6b4f, 0x8f2f6b, 0x2f4f8f, 0xbfbf4f, 0x4f2f2f, 0xd9d9d9, 0x2f2f2f
];

function collides(x, z, radius = 0.5, y = playerFloorY) {
  for (const c of colliders) {
    // un collider avec une plage de hauteur (garde-corps, mur partiel) ne bloque que si on est a cette hauteur -
    // ca permet par ex. de marcher sous un balcon sans se cogner dans sa rambarde
    if (c.yMin !== undefined && (y < c.yMin || y > c.yMax)) continue;
    if (Math.abs(x - c.x) < c.hw + radius && Math.abs(z - c.z) < c.hd + radius) return true;
  }
  return false;
}
function pointInRoom(x, z, room) {
  return x >= room.x1 && x <= room.x2 && z >= room.z1 && z <= room.z2;
}
function randomFreePointInRoom(room, tries = 14) {
  const y = room.floorY || 0;
  for (let i = 0; i < tries; i++) {
    const x = room.x1 + Math.random() * (room.x2 - room.x1);
    const z = room.z1 + Math.random() * (room.z2 - room.z1);
    if (!collides(x, z, 0.6, y)) return { x, z };
  }
  return { x: (room.x1 + room.x2) / 2, z: (room.z1 + room.z2) / 2 };
}
function pickNpcTarget(npc) {
  const room = npc.room;
  const y = room.floorY || 0;
  const poisHere = pointsOfInterest.filter(p => pointInRoom(p.x, p.z, room));
  if (poisHere.length && Math.random() < 0.45) {
    const poi = poisHere[Math.floor(Math.random() * poisHere.length)];
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * poi.radius;
    const x = Math.max(room.x1, Math.min(room.x2, poi.x + Math.cos(a) * r));
    const z = Math.max(room.z1, Math.min(room.z2, poi.z + Math.sin(a) * r));
    if (!collides(x, z, 0.6, y)) { npc.targetIsPOI = true; npc.target.set(x, 0, z); return; }
  }
  const p = randomFreePointInRoom(room);
  npc.targetIsPOI = false;
  npc.target.set(p.x, 0, p.z);
}

function spawnNPCs(count) {
  const rnd = mulberry32(seed);
  const formationTime = Math.min(10, Math.max(3, count / 18)); // plus il y a de monde, plus la formation prend de temps
  for (let i = 0; i < count; i++) {
    const color = NPC_COLORS[Math.floor(rnd() * NPC_COLORS.length)];
    const skin = SKIN_TONES[Math.floor(rnd() * SKIN_TONES.length)];
    const scaleVar = 0.9 + rnd() * 0.22;
    const mesh = makeHumanoid(color, skin, scaleVar);
    const room = mapRooms[i % mapRooms.length];
    const start = randomFreePointInRoom(room);
    mesh.position.set(start.x, room.floorY || 0, start.z);
    mesh.visible = false;
    scene.add(mesh);
    const npc = {
      id: i, mesh, alive: true, room,
      target: new THREE.Vector3(start.x, 0, start.z),
      heading: Math.random() * Math.PI * 2,
      state: 'walking', pauseTimer: 0,
      noiseSeed: rnd() * 100, wanderPhase: rnd() * 10,
      targetIsPOI: false,
      spawnDelay: (i / count) * formationTime + rnd() * 0.6,
      spawned: false
    };
    pickNpcTarget(npc);
    npcs.push(npc);
  }
}

let npcsNearStar = 0;

function updateNPCs(dt, elapsed) {
  const speed = (settings ? settings.speed : 6) * 0.55;
  npcsNearStar = 0;
  npcs.forEach(npc => {
    if (!npc.alive) { npc.mesh.visible = false; return; }

    if (!npc.spawned) {
      if (elapsed < npc.spawnDelay) { npc.mesh.visible = false; return; }
      npc.spawned = true;
      npc.mesh.visible = true;
    }

    if (myRole === 'star') {
      const dxs = npc.mesh.position.x - playerPos.x, dzs = npc.mesh.position.z - playerPos.z;
      if (dxs * dxs + dzs * dzs < 1.6 * 1.6) npcsNearStar++;
    }

    if (npc.state === 'paused') {
      npc.pauseTimer -= dt;
      if (npc.pauseTimer <= 0) { npc.state = 'walking'; pickNpcTarget(npc); }
      return;
    }

    const dx = npc.target.x - npc.mesh.position.x;
    const dz = npc.target.z - npc.mesh.position.z;
    const distToTarget = Math.hypot(dx, dz);

    npc.wanderPhase += dt * 1.3;
    const desiredAngle = Math.atan2(dx, dz) + Math.sin(npc.wanderPhase + npc.noiseSeed) * 0.3;
    const maxTurn = 1.6 * dt;
    npc.heading += Math.max(-maxTurn, Math.min(maxTurn, angleDiff(desiredAngle, npc.heading)));

    const stepX = Math.sin(npc.heading) * speed * dt;
    const stepZ = Math.cos(npc.heading) * speed * dt;
    const nx = npc.mesh.position.x + stepX;
    const nz = npc.mesh.position.z + stepZ;
    const npcFloorY = npc.room.floorY || 0;

    if (collides(nx, nz, 0.45, npcFloorY)) {
      npc.heading += (Math.random() - 0.5) * 1.2;
      pickNpcTarget(npc);
    } else {
      npc.mesh.position.x = nx;
      npc.mesh.position.z = nz;
      npc.mesh.position.y = groundHeightAt(nx, nz);
      npc.mesh.rotation.y = npc.heading;
    }

    if (distToTarget < 0.9) {
      if (npc.targetIsPOI) { npc.state = 'paused'; npc.pauseTimer = 2 + Math.random() * 3; }
      else if (Math.random() < 0.25) { npc.state = 'paused'; npc.pauseTimer = 1 + Math.random() * 2; }
      else pickNpcTarget(npc);
    }
  });
}

// ============================================================
// JOUEURS DISTANTS
// ============================================================
function ensureRemotePlayer(id, role) {
  if (remotePlayers.has(id)) return remotePlayers.get(id);
  const color = NPC_COLORS[Math.floor(Math.random() * NPC_COLORS.length)];
  const mesh = makeHumanoid(role === 'star' ? 0xffd700 : color);
  mesh.userData = { type: role === 'star' ? 'star' : 'player', id };
  let crown = null;
  if (role === 'star') { crown = makeCrown(); mesh.add(crown); }
  scene.add(mesh);
  const rp = { mesh, target: { position: new THREE.Vector3(), rotY: 0 }, role, alive: true, disguised: false, baseColor: color, crown, cameraProp: null };
  remotePlayers.set(id, rp);
  return rp;
}
function setRemotePlayerRole(id, role) {
  const rp = ensureRemotePlayer(id, role);
  rp.role = role;
  rp.alive = true;
  rp.disguised = false;
  rp.mesh.visible = true;
  rp.mesh.userData.type = role === 'star' ? 'star' : 'player';
  rp.mesh.children[0].material.color.set(role === 'star' ? 0xffd700 : rp.baseColor);
  if (role === 'star' && !rp.crown) { rp.crown = makeCrown(); rp.mesh.add(rp.crown); }
  if (role !== 'star' && rp.crown) { rp.mesh.remove(rp.crown); rp.crown = null; }
  if (rp.crown) rp.crown.visible = true;
  if (rp.cameraProp) { rp.mesh.remove(rp.cameraProp); rp.cameraProp = null; }
  return rp;
}
function removeRemotePlayer(id) {
  const rp = remotePlayers.get(id);
  if (rp) { scene.remove(rp.mesh); remotePlayers.delete(id); }
}
socket.on('player_transform', (d) => {
  const rp = ensureRemotePlayer(d.id, d.disguised ? 'paparazzi' : undefined);
  rp.target.position.set(d.position.x, d.position.y, d.position.z);
  rp.target.rotY = d.rotY;
});
socket.on('player_disguised', ({ id, disguised }) => {
  const rp = remotePlayers.get(id);
  if (!rp) return;
  rp.disguised = disguised;
  rp.mesh.userData.type = disguised ? 'npc' : 'star';
  rp.mesh.children[0].material.color.set(disguised ? rp.baseColor : 0xffd700);
  if (rp.crown) rp.crown.visible = !disguised;
});
socket.on('player_aim_state', ({ id, aiming }) => {
  const rp = remotePlayers.get(id);
  if (!rp) return;
  if (aiming && !rp.cameraProp) { rp.cameraProp = makeCameraProp(); rp.mesh.add(rp.cameraProp); }
  else if (!aiming && rp.cameraProp) { rp.mesh.remove(rp.cameraProp); rp.cameraProp = null; }
});
socket.on('paparazzi_eliminated', ({ targetId, score }) => {
  const rp = remotePlayers.get(targetId);
  if (rp) { rp.alive = false; rp.mesh.visible = false; }
  if (myRole === 'star') $('hud-score').textContent = 'Score: ' + score;
  if (targetId === myId) showEliminatedOverlay();
});
function showEliminatedOverlay() {
  $('controls-paparazzi').classList.add('hidden');
  const el = document.createElement('div');
  el.id = 'eliminated-overlay';
  el.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);font-size:22px;font-weight:800;z-index:30;text-align:center;padding:20px;';
  el.textContent = "Tu as ete demasque(e) par la Star ! Tu observes la fin de la partie...";
  $('screen-game').appendChild(el);
}

// ============================================================
// ZONES BLOQUEES
// ============================================================
socket.on('npc_killed', ({ npcId, position, zoneLockDuration }) => {
  const npc = npcs.find(n => n.id === npcId);
  if (npc) npc.alive = false;

  const ringGroup = new THREE.Group();
  const crowdSize = Math.min(90, Math.max(40, Math.round((settings ? settings.npcCount : 30) * 1.6)));
  const rings = 4;
  for (let i = 0; i < crowdSize; i++) {
    const ringIdx = i % rings;
    const radius = 1.6 + ringIdx * 1.15 + Math.random() * 0.5;
    const angle = Math.random() * Math.PI * 2;
    const color = NPC_COLORS[Math.floor(Math.random() * NPC_COLORS.length)];
    const skin = SKIN_TONES[Math.floor(Math.random() * SKIN_TONES.length)];
    const m = makeHumanoid(color, skin, 0.88 + Math.random() * 0.24);
    m.position.set(position.x + Math.cos(angle) * radius, 0, position.z + Math.sin(angle) * radius);
    m.lookAt(position.x, 0, position.z);
    ringGroup.add(m);
  }
  scene.add(ringGroup);
  blockedZones.push({ position: new THREE.Vector3(position.x, 0, position.z), radius: 5.5, expiresAt: Date.now() + zoneLockDuration * 1000, group: ringGroup });

  if (myRole === 'star') {
    $('zone-warning').classList.remove('hidden');
    setTimeout(() => $('zone-warning').classList.add('hidden'), 2500);
  }
});
function cleanupZones() {
  const now = Date.now();
  blockedZones = blockedZones.filter(z => {
    if (now >= z.expiresAt) { scene.remove(z.group); return false; }
    return true;
  });
}

// ============================================================
// PHOTOS
// ============================================================
socket.on('photo_received', ({ position, photoDataUrl }) => {
  $('photo-card-img').src = photoDataUrl || '';
  $('photo-alert').classList.remove('hidden');
  setTimeout(() => $('photo-alert').classList.add('hidden'), 3500);

  const ring = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.9, 24), new THREE.MeshBasicMaterial({ color: 0xff2d78, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(position.x, 0.05, position.z);
  scene.add(ring);
  photoBeacons.push({ mesh: ring, expiresAt: Date.now() + 6000 });
});
function cleanupBeacons() {
  const now = Date.now();
  photoBeacons = photoBeacons.filter(b => {
    if (now >= b.expiresAt) { scene.remove(b.mesh); return false; }
    b.mesh.rotation.z += 0.03;
    return true;
  });
}
let myPhotoCount = 0;
socket.on('photo_result', ({ ok, reason, capturedStar }) => {
  if (!ok && reason === 'cooldown') return;
  if (ok) { myPhotoCount += capturedStar ? 1 : 0; $('hud-score').textContent = 'Photos: ' + myPhotoCount; }
});

// ============================================================
// FIN DE PARTIE
// ============================================================
socket.on('game_over', ({ winner, stats }) => {
  document.getElementById('eliminated-overlay')?.remove();
  showScreen('screen-end');
  $('end-title').textContent = winner === 'star' ? '⭐ La Star a gagne !' : '📸 Les Paparazzi ont gagne !';
  const box = $('end-stats');
  box.innerHTML = '';
  stats.forEach(s => {
    const row = document.createElement('div');
    row.style.cssText = 'padding:8px;background:rgba(255,255,255,.06);border-radius:8px;margin:4px 0;text-align:left;';
    row.textContent = `${s.name} — ${s.role === 'star' ? 'Star' : 'Paparazzi'} — ${s.role === 'star' ? '' : s.photos + ' photo(s)'} ${s.alive ? '' : '(eliminee)'}`;
    box.appendChild(row);
  });
  myPhotoCount = 0;
  if (document.pointerLockElement) document.exitPointerLock();
});
$('btn-back-lobby').onclick = () => showScreen('screen-lobby');

// ============================================================
// CONTROLES
// ============================================================
const playerPos = new THREE.Vector3(0, 1.6, 8);
let playerY = 0;
let yaw = Math.PI, pitch = 0;
const keys = {};
let sprinting = false;
let sniperActive = false;
let disguiseActive = false, disguiseCooldown = false;
let cameraAimActive = false, cameraCooldownActive = false;

document.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === keyBindings.sprint) sprinting = true;
  if (e.code === keyBindings.sniper && myRole === 'star') toggleSniper();
  if (e.code === keyBindings.disguise && myRole === 'star') btnDisguise.click();
  if (e.code === keyBindings.camera && myRole === 'paparazzi') btnCamera.click();
  if (e.code === keyBindings.takePhoto && myRole === 'paparazzi' && cameraAimActive) btnTakePhoto.click();
  if (e.code === keyBindings.interrogate && myRole === 'star') askQuestion();
  if (e.code === keyBindings.freeze && myRole === 'star') useFreeze();
  if (e.code === keyBindings.smoke && myRole === 'paparazzi') useSmoke();
});
document.addEventListener('keyup', (e) => { keys[e.code] = false; if (e.code === keyBindings.sprint) sprinting = false; });

canvas.addEventListener('click', () => {
  if (!useMobile() && document.pointerLockElement !== canvas) { canvas.requestPointerLock(); return; }
  if (myRole === 'star' && sniperActive) fireSniper();
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  yaw -= e.movementX * 0.0022;
  pitch -= e.movementY * 0.0022;
  pitch = Math.max(-1.3, Math.min(1.3, pitch));
});

// ---- joysticks mobiles ----
let moveVec = { x: 0, y: 0 };
function setupJoystick(el, knob, onMove, onEnd) {
  let active = false, startX = 0, startY = 0;
  el.addEventListener('touchstart', (e) => { active = true; const t = e.changedTouches[0]; startX = t.clientX; startY = t.clientY; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!active) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - startX, dy = t.clientY - startY;
    onMove(dx, dy);
    if (knob) knob.style.transform = `translate(calc(-50% + ${Math.max(-40, Math.min(40, dx))}px), calc(-50% + ${Math.max(-40, Math.min(40, dy))}px))`;
  }, { passive: true });
  el.addEventListener('touchend', () => { active = false; if (knob) knob.style.transform = 'translate(-50%,-50%)'; onEnd && onEnd(); });
}
setupJoystick($('joystick-move'), $('joystick-move').querySelector('.joystick-knob'),
  (dx, dy) => { moveVec.x = dx / 45; moveVec.y = dy / 45; },
  () => { moveVec.x = 0; moveVec.y = 0; });

let lastLookX = 0, lastLookY = 0;
$('joystick-look').addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; lastLookX = t.clientX; lastLookY = t.clientY; }, { passive: true });
$('joystick-look').addEventListener('touchmove', (e) => {
  const t = e.changedTouches[0];
  yaw -= (t.clientX - lastLookX) * 0.004;
  pitch -= (t.clientY - lastLookY) * 0.004;
  pitch = Math.max(-1.3, Math.min(1.3, pitch));
  lastLookX = t.clientX; lastLookY = t.clientY;
}, { passive: true });
$('joystick-look').addEventListener('touchend', () => { if (myRole === 'star' && sniperActive) fireSniper(); });

// ---- boutons Star ----
const btnRun = $('btn-run'), btnSniper = $('btn-sniper'), btnDisguise = $('btn-disguise');
const btnInterrogate = $('btn-interrogate'), btnFreeze = $('btn-freeze');
['pointerdown'].forEach(ev => btnRun.addEventListener(ev, () => sprinting = true));
['pointerup', 'pointerleave'].forEach(ev => btnRun.addEventListener(ev, () => sprinting = false));
function toggleSniper() {
  sniperActive = !sniperActive;
  btnSniper.classList.toggle('active', sniperActive);
  camera.fov = sniperActive ? 30 : normalFov;
  camera.updateProjectionMatrix();
  $('crosshair').classList.toggle('hidden', !sniperActive);
}
btnSniper.addEventListener('click', toggleSniper);
btnDisguise.addEventListener('click', () => {
  if (disguiseActive || disguiseCooldown) return;
  disguiseActive = true;
  btnDisguise.classList.add('active');
  socket.emit('toggle_disguise', { active: true });
  const dur = settings.disguiseDuration * 1000;
  setTimeout(() => {
    disguiseActive = false;
    btnDisguise.classList.remove('active');
    socket.emit('toggle_disguise', { active: false });
    disguiseCooldown = true;
    btnDisguise.disabled = true;
    setTimeout(() => { disguiseCooldown = false; btnDisguise.disabled = false; }, dur);
  }, dur);
});

// ---- boutons Paparazzi : camera en 2 temps ----
const btnCamera = $('btn-camera'), btnSprint = $('btn-sprint'), btnTakePhoto = $('btn-take-photo');
['pointerdown'].forEach(ev => btnSprint.addEventListener(ev, () => sprinting = true));
['pointerup', 'pointerleave'].forEach(ev => btnSprint.addEventListener(ev, () => sprinting = false));

btnCamera.addEventListener('click', () => {
  if (cameraCooldownActive) return;
  cameraAimActive = !cameraAimActive;
  $('viewfinder').classList.toggle('hidden', !cameraAimActive);
  btnCamera.classList.toggle('active', cameraAimActive);
  socket.emit('aim_state', { aiming: cameraAimActive });
});
btnTakePhoto.addEventListener('click', () => {
  takePhoto();
  cameraAimActive = false;
  $('viewfinder').classList.add('hidden');
  btnCamera.classList.remove('active');
  socket.emit('aim_state', { aiming: false });
});

const snapCanvas = document.createElement('canvas');
snapCanvas.width = 320; snapCanvas.height = 180;
const snapCtx = snapCanvas.getContext('2d');

function takePhoto() {
  if (cameraCooldownActive) return;
  cameraCooldownActive = true;
  btnCamera.disabled = true;
  const cd = settings.cameraCooldown * 1000;
  setTimeout(() => { cameraCooldownActive = false; btnCamera.disabled = false; }, cd);

  const starRp = [...remotePlayers.values()].find(rp => rp.role === 'star' || rp.mesh.userData.type === 'star');
  let visible = false;
  if (starRp && starRp.alive !== false) {
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const toStar = new THREE.Vector3().subVectors(starRp.mesh.position, camera.position);
    const dist = toStar.length();
    const angle = camDir.angleTo(toStar.clone().normalize());
    if (dist < 22 && angle < 0.45) {
      const raycaster = new THREE.Raycaster(camera.position, toStar.normalize(), 0, dist - 0.3);
      const blockers = scene.children.filter(o => o.isMesh && o !== starRp.mesh);
      visible = raycaster.intersectObjects(blockers, false).length === 0;
    }
  }

  let photoDataUrl = null;
  if (visible) {
    try {
      snapCtx.drawImage(renderer.domElement, 0, 0, snapCanvas.width, snapCanvas.height);
      photoDataUrl = snapCanvas.toDataURL('image/jpeg', 0.55);
    } catch (e) { photoDataUrl = null; }
  }

  socket.emit('take_photo', {
    position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
    rotY: yaw, targetVisible: visible, photoDataUrl
  });
}

// ---- tir Star (sniper) ----
function fireSniper() {
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const targets = [];
  remotePlayers.forEach(rp => { if (rp.alive !== false) targets.push(rp.mesh); });
  npcs.forEach(n => { if (n.alive) targets.push(n.mesh); });
  const hits = raycaster.intersectObjects(targets, true);
  if (!hits.length) return;
  const hitObj = hits[0].object;
  for (const [id, rp] of remotePlayers) {
    if (isDescendant(rp.mesh, hitObj)) { socket.emit('shoot', { hitType: 'player', targetId: id }); return; }
  }
  for (const npc of npcs) {
    if (isDescendant(npc.mesh, hitObj)) {
      socket.emit('shoot', { hitType: 'npc', npcId: npc.id, position: { x: npc.mesh.position.x, y: 0, z: npc.mesh.position.z } });
      return;
    }
  }
}
function isDescendant(parent, child) {
  let o = child;
  while (o) { if (o === parent) return true; o = o.parent; }
  return false;
}

// ---- pouvoir Star : Interroger ----
btnInterrogate.addEventListener('click', askQuestion);
function askQuestion() {
  if (btnInterrogate.disabled) return;
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const targets = [];
  remotePlayers.forEach(rp => { if (rp.alive !== false) targets.push(rp.mesh); });
  npcs.forEach(n => { if (n.alive) targets.push(n.mesh); });
  const closeHits = raycaster.intersectObjects(targets, true).filter(h => h.distance < 6);
  if (!closeHits.length) { showInterrogateToast("Personne a portee..."); return; }
  const hitObj = closeHits[0].object;
  for (const [id, rp] of remotePlayers) {
    if (isDescendant(rp.mesh, hitObj)) { socket.emit('interrogate', { targetId: id }); return; }
  }
  for (const npc of npcs) {
    if (isDescendant(npc.mesh, hitObj)) { socket.emit('interrogate', { npcId: npc.id }); return; }
  }
}
socket.on('interrogate_result', ({ ok, isParazzi, remaining, reason }) => {
  if (!ok) { showInterrogateToast(reason === 'empty' ? "Plus de questions disponibles !" : "Impossible."); return; }
  $('interrogate-count').textContent = `(${remaining})`;
  if (remaining <= 0) btnInterrogate.disabled = true;
  showInterrogateToast(isParazzi ? "😱 C'est le PAPARAZZI !" : "😐 Juste un PNG...");
});
function showInterrogateToast(msg) {
  const el = $('interrogate-toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showInterrogateToast._t);
  showInterrogateToast._t = setTimeout(() => el.classList.add('hidden'), 2200);
}

// ---- pouvoir Star : Freeze ----
let frozenUntil = 0;
btnFreeze.addEventListener('click', useFreeze);
function useFreeze() {
  if (btnFreeze.disabled) return;
  socket.emit('use_freeze');
}
socket.on('freeze_start', ({ duration, remaining }) => {
  frozenUntil = Date.now() + duration * 1000;
  if (myRole === 'star') {
    $('freeze-count').textContent = `(${remaining})`;
    if (remaining <= 0) btnFreeze.disabled = true;
  }
});
function updateFreezeHUD() {
  const active = Date.now() < frozenUntil;
  $('freeze-overlay').classList.toggle('hidden', !active || myRole === 'star');
}

// ---- pouvoir Paparazzi : Fumigene ----
const btnSmoke = $('btn-smoke');
let smokeClouds = [];
btnSmoke.addEventListener('click', useSmoke);
function useSmoke() {
  if (btnSmoke.disabled) return;
  socket.emit('use_smoke', { position: { x: playerPos.x, y: 0, z: playerPos.z } });
}
socket.on('smoke_result', ({ remaining }) => {
  $('smoke-count').textContent = `(${remaining})`;
  if (remaining <= 0) btnSmoke.disabled = true;
});
socket.on('smoke_deployed', ({ position, radius, duration }) => {
  const group = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(1.6 + Math.random() * 1.2, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xcfcfcf, transparent: true, opacity: 0.55 })
    );
    puff.position.set(position.x + (Math.random() - 0.5) * 3, 0.8 + Math.random() * 1.8, position.z + (Math.random() - 0.5) * 3);
    group.add(puff);
  }
  scene.add(group);
  smokeClouds.push({ group, position: new THREE.Vector3(position.x, 0, position.z), radius, expiresAt: Date.now() + duration * 1000 });
});
function updateSmoke() {
  const now = Date.now();
  let minDist = Infinity;
  smokeClouds = smokeClouds.filter(c => {
    if (now >= c.expiresAt) { scene.remove(c.group); return false; }
    c.group.rotation.y += 0.002;
    const d = Math.hypot(camera.position.x - c.position.x, camera.position.z - c.position.z);
    if (d < minDist) minDist = d;
    return true;
  });
  const radius = 5;
  let opacity = 0;
  if (minDist < radius) opacity = 0.92;
  else if (minDist < radius + 2.5) opacity = 1 - (minDist - radius) / 2.5;
  $('smoke-overlay').style.opacity = opacity.toFixed(2);
}

// ============================================================
// BOUCLE PRINCIPALE
// ============================================================
const clock = new THREE.Clock();

function updateMovement(dt, frozen) {
  let speed = (settings ? settings.speed : 6) * (sprinting ? 1.7 : 1);

  // dans une zone de foule dense (cadavre) ou en pleine cohue : la Star est ralentie mais pas bloquee
  if (myRole === 'star') {
    let inDenseZone = false;
    for (const z of blockedZones) {
      if (Math.hypot(playerPos.x - z.position.x, playerPos.z - z.position.z) < z.radius) { inDenseZone = true; break; }
    }
    if (inDenseZone) speed *= 0.4;
    else if (npcsNearStar > 0) speed *= Math.max(0.35, 1 - npcsNearStar * 0.12);
  }

  let ix = 0, iz = 0;
  if (!frozen || myRole === 'star') {
    if (useMobile()) { ix = moveVec.x; iz = moveVec.y; }
    else {
      if (keys[keyBindings.forward] || keys['ArrowUp']) iz -= 1;
      if (keys[keyBindings.back] || keys['ArrowDown']) iz += 1;
      if (keys[keyBindings.left] || keys['ArrowLeft']) ix -= 1;
      if (keys[keyBindings.right] || keys['ArrowRight']) ix += 1;
    }
  }
  const len = Math.hypot(ix, iz);
  if (len > 0.05) {
    const norm = useMobile() ? Math.max(len, 1) : len;
    ix /= norm; iz /= norm;
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new THREE.Vector3(Math.sin(yaw + Math.PI / 2), 0, Math.cos(yaw + Math.PI / 2));
    const move = new THREE.Vector3().addScaledVector(forward, -iz * speed * dt).addScaledVector(right, ix * speed * dt);

    let nx = playerPos.x, nz = playerPos.z;
    const tryX = playerPos.x + move.x;
    if (!collides(tryX, playerPos.z, 0.42, playerFloorY)) nx = tryX;
    const tryZ = playerPos.z + move.z;
    if (!collides(nx, tryZ, 0.42, playerFloorY)) nz = tryZ;

    playerPos.x = Math.max(-worldBounds, Math.min(worldBounds, nx));
    playerPos.z = Math.max(-worldBounds, Math.min(worldBounds, nz));
  }
  // suit la hauteur du sol/escalier sous les pieds du joueur (transition fluide en montant/descendant)
  const targetFloorY = groundHeightAt(playerPos.x, playerPos.z);
  playerFloorY += (targetFloorY - playerFloorY) * Math.min(1, dt * 7);
  camera.position.set(playerPos.x, playerFloorY + 1.6, playerPos.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
}

let lastNetSend = 0;
function sendTransform(now) {
  if (now - lastNetSend < 80) return;
  lastNetSend = now;
  socket.emit('update_transform', { position: { x: playerPos.x, y: playerFloorY, z: playerPos.z }, rotY: yaw, moving: true, sprinting });
}
function interpolateRemotePlayers(dt) {
  remotePlayers.forEach(rp => {
    rp.mesh.position.lerp(rp.target.position, Math.min(1, dt * 8));
    rp.mesh.rotation.y += (rp.target.rotY - rp.mesh.rotation.y) * Math.min(1, dt * 8);
  });
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  if (!$('screen-game').classList.contains('hidden') && roomState) {
    const frozen = Date.now() < frozenUntil;
    updateMovement(dt, frozen);
    if (!frozen) updateNPCs(dt, (Date.now() - startTimestamp) / 1000);
    interpolateRemotePlayers(dt);
    cleanupZones();
    cleanupBeacons();
    updateSmoke();
    sendTransform(Date.now());
    updateTimerHUD();
    updateFreezeHUD();
  }
  renderer.render(scene, camera);
}
animate();

function updateTimerHUD() {
  const remaining = Math.max(0, Math.ceil(duration - (Date.now() - startTimestamp) / 1000));
  const m = String(Math.floor(remaining / 60)).padStart(2, '0');
  const s = String(remaining % 60).padStart(2, '0');
  $('hud-timer').textContent = `${m}:${s}`;
}
