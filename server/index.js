// ============================================================
// STAR vs PAPARAZZI - Serveur autoritaire (Express + Socket.io)
// ============================================================
const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 2e6 // autorise l'envoi de petites photos (dataURL basse resolution)
});

app.use(express.static(path.join(__dirname, '..', 'public')));

const PORT = process.env.PORT || 3000;

const MAPS = ['theatre', 'backrooms', 'fnaf'];

const DEFAULT_SETTINGS = {
  duration: 180,
  speed: 6,
  npcCount: 40,
  disguiseDuration: 10,
  cameraCooldown: 10,
  zoneLockDuration: 30,
  map: 'random',
  interrogateCount: 3,
  freezeDuration: 10,
  freezeCount: 1,
  smokeCount: 2
};

const rooms = new Map();

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function publicRoomState(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    settings: room.settings,
    starChoice: room.starChoice || 'random',
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name }))
  };
}

function broadcastLobby(room) {
  io.to(room.code).emit('lobby_state', publicRoomState(room));
}

function clearRoomTimers(room) {
  if (room.gameInterval) clearInterval(room.gameInterval);
  if (room.drawTimeout) clearTimeout(room.drawTimeout);
  room.gameInterval = null;
  room.drawTimeout = null;
}

function endGame(room, winner) {
  if (room.phase === 'ended') return;
  room.phase = 'ended';
  clearRoomTimers(room);
  const stats = [...room.players.values()].map(p => ({
    id: p.id, name: p.name, role: p.role, photos: p.photos || 0, alive: p.alive !== false
  }));
  io.to(room.code).emit('game_over', { winner, stats, npcDeaths: room.npcDeaths });
  room.phase = 'lobby';
  for (const p of room.players.values()) {
    p.role = null; p.score = 0; p.photos = 0; p.alive = true; p.disguised = false;
  }
  setTimeout(() => broadcastLobby(room), 500);
}

function doStartGame(room, starId) {
  clearRoomTimers(room);
  for (const p of room.players.values()) {
    p.role = p.id === starId ? 'star' : 'paparazzi';
    p.score = 0; p.photos = 0; p.alive = true; p.disguised = false; p.lastPhotoTime = 0;
    p.interrogateLeft = room.settings.interrogateCount;
    p.freezeLeft = room.settings.freezeCount;
    p.smokeLeft = room.settings.smokeCount;
  }
  room.npcDeaths = 0;
  room.mapId = room.settings.map === 'random' ? MAPS[Math.floor(Math.random() * MAPS.length)] : room.settings.map;
  room.seed = Math.floor(Math.random() * 1e9);
  room.phase = 'playing';
  room.startTimestamp = Date.now();
  room.endsAt = room.startTimestamp + room.settings.duration * 1000;

  io.to(room.code).emit('game_starting', {
    mapId: room.mapId,
    seed: room.seed,
    startTimestamp: room.startTimestamp,
    duration: room.settings.duration,
    settings: room.settings,
    roles: [...room.players.values()].map(p => ({ id: p.id, role: p.role, name: p.name }))
  });

  room.gameInterval = setInterval(() => {
    if (Date.now() >= room.endsAt) endGame(room, 'paparazzi');
  }, 500);
}

function launchGame(room) {
  if (room.phase !== 'lobby') return;
  const ids = [...room.players.keys()];
  if (ids.length < 1) return;
  const choice = room.starChoice;
  const manualValid = choice && choice !== 'random' && room.players.has(choice);

  if (manualValid) {
    doStartGame(room, choice);
  } else {
    room.phase = 'drawing';
    io.to(room.code).emit('lobby_draw_start', { candidates: ids });
    room.drawTimeout = setTimeout(() => {
      const starId = ids[Math.floor(Math.random() * ids.length)];
      room.phase = 'lobby';
      doStartGame(room, starId);
    }, 2600);
  }
}

io.on('connection', (socket) => {
  let currentRoomCode = null;

  socket.on('create_room', ({ name }) => {
    const code = genCode();
    const room = {
      code, hostId: socket.id, phase: 'lobby',
      settings: { ...DEFAULT_SETTINGS }, starChoice: 'random',
      players: new Map(), npcDeaths: 0, gameInterval: null, drawTimeout: null
    };
    rooms.set(code, room);
    joinRoom(socket, room, name);
  });

  socket.on('join_room', ({ code, name }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) { socket.emit('error_message', { message: "Cette salle n'existe pas." }); return; }
    joinRoom(socket, room, name);
  });

  function joinRoom(socket, room, name) {
    currentRoomCode = room.code;
    socket.join(room.code);
    room.players.set(socket.id, {
      id: socket.id, name: (name || 'Joueur').slice(0, 16), role: null,
      position: { x: 0, y: 0, z: 0 }, rotY: 0, score: 0, photos: 0,
      alive: true, disguised: false, lastPhotoTime: 0
    });
    socket.emit('joined', { code: room.code, id: socket.id });
    broadcastLobby(room);
  }

  socket.on('update_settings', (settings) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id || room.phase !== 'lobby') return;
    room.settings = { ...room.settings, ...sanitizeSettings(settings) };
    broadcastLobby(room);
  });

  function sanitizeSettings(s) {
    const out = {};
    if (typeof s.duration === 'number') out.duration = Math.max(60, Math.min(600, s.duration));
    if (typeof s.speed === 'number') out.speed = Math.max(3, Math.min(12, s.speed));
    if (typeof s.npcCount === 'number') out.npcCount = Math.max(6, Math.min(150, s.npcCount));
    if (typeof s.disguiseDuration === 'number') out.disguiseDuration = Math.max(3, Math.min(30, s.disguiseDuration));
    if (typeof s.cameraCooldown === 'number') out.cameraCooldown = Math.max(3, Math.min(30, s.cameraCooldown));
    if (typeof s.zoneLockDuration === 'number') out.zoneLockDuration = Math.max(5, Math.min(60, s.zoneLockDuration));
    if (typeof s.map === 'string' && (s.map === 'random' || MAPS.includes(s.map))) out.map = s.map;
    if (typeof s.interrogateCount === 'number') out.interrogateCount = Math.max(0, Math.min(10, s.interrogateCount));
    if (typeof s.freezeDuration === 'number') out.freezeDuration = Math.max(3, Math.min(30, s.freezeDuration));
    if (typeof s.freezeCount === 'number') out.freezeCount = Math.max(0, Math.min(5, s.freezeCount));
    if (typeof s.smokeCount === 'number') out.smokeCount = Math.max(0, Math.min(10, s.smokeCount));
    return out;
  }

  socket.on('set_star_choice', ({ choice }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id || room.phase !== 'lobby') return;
    room.starChoice = (choice === 'random' || room.players.has(choice)) ? choice : 'random';
    broadcastLobby(room);
  });

  socket.on('launch_game', () => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id) return;
    launchGame(room);
  });

  socket.on('interrogate', ({ targetId, npcId }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(socket.id);
    if (!p || p.role !== 'star' || !p.alive) return;
    if ((p.interrogateLeft || 0) <= 0) { socket.emit('interrogate_result', { ok: false, reason: 'empty' }); return; }
    p.interrogateLeft -= 1;
    let isParazzi = false;
    if (targetId) {
      const target = room.players.get(targetId);
      isParazzi = !!(target && target.role === 'paparazzi' && target.alive);
    }
    socket.emit('interrogate_result', { ok: true, isParazzi, remaining: p.interrogateLeft, targetId: targetId || null, npcId: npcId ?? null });
  });

  socket.on('use_freeze', () => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(socket.id);
    if (!p || p.role !== 'star' || !p.alive) return;
    if ((p.freezeLeft || 0) <= 0) return;
    p.freezeLeft -= 1;
    io.to(room.code).emit('freeze_start', { duration: room.settings.freezeDuration, remaining: p.freezeLeft });
  });

  socket.on('use_smoke', ({ position }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(socket.id);
    if (!p || p.role !== 'paparazzi' || !p.alive) return;
    if ((p.smokeLeft || 0) <= 0) return;
    p.smokeLeft -= 1;
    io.to(room.code).emit('smoke_deployed', { position, radius: 5, duration: 9 });
    socket.emit('smoke_result', { remaining: p.smokeLeft });
  });

  socket.on('update_transform', (data) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(socket.id);
    if (!p || !p.alive) return;
    p.position = data.position; p.rotY = data.rotY;
    socket.to(room.code).emit('player_transform', {
      id: socket.id, position: p.position, rotY: p.rotY,
      moving: !!data.moving, sprinting: !!data.sprinting, disguised: p.disguised
    });
  });

  socket.on('toggle_disguise', ({ active }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(socket.id);
    if (!p || p.role !== 'star') return;
    p.disguised = !!active;
    socket.to(room.code).emit('player_disguised', { id: socket.id, disguised: p.disguised });
  });

  socket.on('aim_state', ({ aiming }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    socket.to(room.code).emit('player_aim_state', { id: socket.id, aiming: !!aiming });
  });

  socket.on('take_photo', ({ position, rotY, targetVisible, photoDataUrl }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(socket.id);
    if (!p || p.role !== 'paparazzi' || !p.alive) return;
    const now = Date.now();
    if (now - (p.lastPhotoTime || 0) < room.settings.cameraCooldown * 1000) {
      socket.emit('photo_result', { ok: false, reason: 'cooldown' });
      return;
    }
    p.lastPhotoTime = now;
    socket.emit('photo_result', { ok: true, capturedStar: !!targetVisible });
    if (targetVisible) {
      p.photos = (p.photos || 0) + 1;
      const star = [...room.players.values()].find(pl => pl.role === 'star');
      if (star) {
        io.to(star.id).emit('photo_received', {
          fromId: p.id, position, photoCount: p.photos,
          photoDataUrl: (photoDataUrl || '').slice(0, 400000)
        });
      }
    }
  });

  socket.on('shoot', ({ hitType, targetId, npcId, position }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.phase !== 'playing') return;
    const shooter = room.players.get(socket.id);
    if (!shooter || shooter.role !== 'star' || !shooter.alive) return;

    if (hitType === 'player') {
      const target = room.players.get(targetId);
      if (!target || target.role !== 'paparazzi' || !target.alive) return;
      target.alive = false;
      shooter.score = (shooter.score || 0) + 1;
      io.to(room.code).emit('paparazzi_eliminated', { targetId, score: shooter.score });
      const remaining = [...room.players.values()].filter(p => p.role === 'paparazzi' && p.alive);
      if (remaining.length === 0) endGame(room, 'star');
    } else if (hitType === 'npc') {
      room.npcDeaths = (room.npcDeaths || 0) + 1;
      io.to(room.code).emit('npc_killed', {
        npcId, position, count: room.npcDeaths, zoneLockDuration: room.settings.zoneLockDuration
      });
      if (room.npcDeaths >= 3) endGame(room, 'paparazzi');
    }
  });

  socket.on('leave_room', () => leaveCurrentRoom());
  socket.on('disconnect', () => leaveCurrentRoom());

  function leaveCurrentRoom() {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    room.players.delete(socket.id);
    if (room.starChoice === socket.id) room.starChoice = 'random';
    if (room.players.size === 0) {
      clearRoomTimers(room);
      rooms.delete(room.code);
      currentRoomCode = null;
      return;
    }
    if (room.hostId === socket.id) room.hostId = [...room.players.keys()][0];
    socket.to(room.code).emit('player_left', { id: socket.id });
    broadcastLobby(room);
    currentRoomCode = null;
  }
});

server.listen(PORT, () => {
  console.log(`Star vs Paparazzi server running on port ${PORT}`);
});
