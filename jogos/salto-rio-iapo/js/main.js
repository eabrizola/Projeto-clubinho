/**
 * main.js — Inicialização: carrega o JSON, pré-carrega sprites (sem bloquear),
 * cria os módulos e liga eventos da física ao estado, áudio, render e UI.
 */

import { GameState, STATES } from './state.js';
import { createWorld, stepWorld, worldScore, phaseProgress, GameLoop } from './physics.js';
import { Renderer } from './renderer.js';
import { AudioFX } from './audio.js';
import { UI, escapeHtml } from './ui.js';

async function loadData() {
  const res = await fetch('data/game-data.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Carrega uma imagem; resolve com null se não existir (usa vetor). */
function loadImage(src, timeout = 4000) {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), timeout);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.decoding = 'async';
    img.src = src;
  });
}

/** Pré-carregamento leve e assíncrono: o jogo começa com vetores e troca quando o sprite chega. */
function preloadSprites(data, renderer) {
  if (!data.useSprites) return;
  const jobs = [
    ...data.characters.filter((c) => c.sprite).map((c) => [`char:${c.id}`, c.sprite]),
    ...data.items.filter((i) => i.sprite).map((i) => [`item:${i.id}`, i.sprite]),
    ...Object.entries(data.platforms).filter(([, p]) => p.sprite).map(([k, p]) => [`platform:${k}`, p.sprite]),
    ...Object.entries(data.backgrounds || {}).map(([k, src]) => [`bg:${k}`, src]),
    // Plataformas próprias de cada fase (tábuas, pedras, arbustos...)
    ...(data.phases || []).flatMap((ph, i) => Object.entries(ph.platforms || {})
      .filter(([, sk]) => sk.sprite).map(([tipo, sk]) => [`platform:${i}:${tipo}`, sk.sprite])),
    // Bichinhos da animação do fundo desenhados pelo usuário (pasta animacao)
    ...Object.entries(data.ambientSprites || {}).map(([ef, src]) => [`amb:${ef}`, src]),
  ];
  // Animação quadro a quadro: a imagem é uma tira com N quadros lado a lado
  const quadros = data.spriteFrames || {};
  for (const [key, src] of jobs) {
    loadImage(src).then((img) => renderer.setSprite(key, img, quadros[src] || 1));
  }
}

/**
 * Registra o Service Worker. Quando um deploy novo assume o controle,
 * chama onUpdate() para a página recarregar com os arquivos novos.
 */
function registerServiceWorker(onUpdate) {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) onUpdate();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => {
        // Ao voltar para o app depois de um tempo, procura versão nova
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) reg.update().catch(() => {});
        });
      })
      .catch((err) => console.warn('[sw] falhou:', err));
  });
}

async function init() {
  // Atualização do site: recarrega na hora se não estiver jogando;
  // no meio da partida, espera o fim para não atrapalhar.
  let updateReady = false;
  let onUpdate = () => { updateReady = true; };
  registerServiceWorker(() => onUpdate());

  const canvas = document.getElementById('game');
  let data;
  try {
    data = await loadData();
  } catch (err) {
    console.error(err);
    document.getElementById('loading-text').textContent =
      'Não foi possível carregar o jogo. Verifique a conexão e recarregue a página.';
    return;
  }

  const state = new GameState(data);
  const renderer = new Renderer(canvas, data);
  const audio = new AudioFX(state.muted);
  preloadSprites(data, renderer);

  let world = null;

  const newWorld = () => createWorld({
    data,
    character: state.selectedCharacter,
    viewH: renderer.viewH,
    seed: (Date.now() ^ (Math.random() * 1e9)) >>> 0,
    isCollected: (id) => state.hasItem(id),
  });

  renderer.onResize = (viewH) => { if (world) world.viewH = viewH; };

  const announceUnlocks = (chars) => {
    if (!chars.length) return;
    audio.unlockFanfare();
    chars.forEach((c) => ui.toast(`🔓 Personagem liberado: <strong>${escapeHtml(c.name)}</strong>`, 3000));
  };

  const actions = {
    gesture: () => audio.unlock(),
    play: () => {
      world = newWorld();
      state.startRun();
    },
    restart: () => {
      world = newWorld();
      state.startRun();
    },
    openSelect: () => state.go(STATES.SELECT),
    openAlbum: () => state.go(STATES.ALBUM),
    menu: () => {
      world = null;
      state.go(STATES.MENU);
    },
    pause: () => {
      if (state.is(STATES.PLAYING)) state.go(STATES.PAUSED);
    },
    resume: () => {
      if (state.is(STATES.PAUSED)) state.go(STATES.PLAYING);
    },
    select: (id) => state.selectCharacter(id),
    toggleMute: () => {
      const muted = !state.muted;
      state.setMuted(muted);
      audio.setMuted(muted);
      ui.setMuted(muted);
      if (!muted) audio.click();
    },
  };

  const ui = new UI({ state, data, renderer, actions });
  const calm = () => state.is(STATES.MENU) || state.is(STATES.LOADING);
  onUpdate = () => {
    if (calm()) location.reload();
    else {
      updateReady = true;
      ui.toast('🆕 Versão nova do jogo! Ela entra quando você voltar ao menu.', 3500);
    }
  };
  if (updateReady) onUpdate();
  state.onChange((to) => {
    if (updateReady && to === STATES.MENU) {
      location.reload();
      return;
    }
    ui.showState(to);
  });

  // Pausa automática ao sair do app / trocar de aba
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      actions.pause();
      audio.suspend();
    }
  });

  function handleEvent(e) {
    renderer.handleEvent(e);
    switch (e.type) {
      case 'jump': audio.jump(); break;
      case 'spring': audio.spring(); break;
      case 'break': audio.breakLeaf(); break;
      case 'phase':
        audio.zone();
        ui.toast(`🏁 <strong>Fase ${e.index + 1}: ${escapeHtml(e.phase.name)}</strong> — agora fica mais difícil!`, 3200);
        break;
      case 'phaseComplete': {
        const unlocked = state.completePhase(e.index + 1);
        const total = (data.phases || []).length;
        if (e.index + 1 === total) ui.toast('🏆 <strong>Todas as fases concluídas!</strong> Continue subindo!', 3200);
        announceUnlocks(unlocked);
        break;
      }
      case 'collect': {
        audio.collect();
        const { isNew, unlocked } = state.collect(e.item.id);
        ui.toast(isNew
          ? `✨ <strong>${escapeHtml(e.item.name)}</strong> entrou no Álbum!`
          : `+${e.item.points} · ${escapeHtml(e.item.name)}`);
        announceUnlocks(unlocked);
        break;
      }
      case 'fall': {
        audio.fall();
        state.setScore(worldScore(world));
        const unlocked = state.endRun();
        announceUnlocks(unlocked);
        break;
      }
      default: break;
    }
  }

  const loop = new GameLoop((dt) => {
    if (world && state.is(STATES.PLAYING)) {
      const events = stepWorld(world, dt, ui.input);
      if (!world.over) state.setScore(worldScore(world));
      ui.updateHud(state.score, Math.max(state.best, state.score), state.runItems);
      ui.updatePhase(world.phaseIndex, phaseProgress(world));
      for (const e of events) handleEvent(e);
    }
    // Pausado/fim de jogo: o mundo fica congelado ao fundo
    const frozen = state.is(STATES.PAUSED) || state.is(STATES.GAME_OVER);
    renderer.render(world, frozen ? 0 : dt);
  });

  state.go(STATES.MENU);
  loop.start();

  // Gancho para os testes automáticos do PUBLICAR-SITE (só com ?teste=1 na URL)
  if (new URLSearchParams(location.search).has('teste')) {
    window.__jogo = {
      state, actions, renderer, data, STATES,
      get world() { return world; },
      spriteKeys: () => [...renderer.sprites.keys()],
    };
  }
}

init();
