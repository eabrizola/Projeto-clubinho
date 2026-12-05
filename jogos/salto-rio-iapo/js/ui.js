/**
 * ui.js — Telas (menu, seleção, álbum, pausa, fim), HUD, avisos e controles
 * (toque nas metades da tela, botões dedicados e teclado).
 */

import { STATES } from './state.js';

const $ = (id) => document.getElementById(id);

const SCREEN_FOR_STATE = {
  [STATES.LOADING]: 'screen-loading',
  [STATES.MENU]: 'screen-menu',
  [STATES.SELECT]: 'screen-select',
  [STATES.ALBUM]: 'screen-album',
  [STATES.PAUSED]: 'screen-pause',
  [STATES.GAME_OVER]: 'screen-gameover',
  [STATES.PLAYING]: null,
};

export class UI {
  /**
   * @param {object} opts
   * @param {import('./state.js').GameState} opts.state
   * @param {object} opts.data
   * @param {import('./renderer.js').Renderer} opts.renderer
   * @param {object} opts.actions callbacks: play, openSelect, openAlbum, menu, pause, resume, restart, toggleMute, select, gesture
   */
  constructor({ state, data, renderer, actions }) {
    this.state = state;
    this.data = data;
    this.renderer = renderer;
    this.actions = actions;

    // Estado de entrada consolidado, lido pela física a cada quadro
    this.input = { left: false, right: false };
    this.keys = { left: false, right: false };
    this.buttons = { left: false, right: false };
    this.pointers = new Map(); // pointerId -> 'left' | 'right'

    this.toastQueue = [];
    this.toastTimer = 0;
    this.lastHud = { score: -1, best: -1, items: -1, phase: -1, pct: -1 };
    this.runPhase = 0;

    this.el = {
      app: $('app'),
      canvas: $('game'),
      hud: $('hud'),
      hudScore: $('hud-score'),
      hudBest: $('hud-best'),
      hudItems: $('hud-items'),
      hudPhase: $('hud-phase'),
      hudPhaseName: $('hud-phase-name'),
      hudPhaseBar: $('hud-phase-bar'),
      hudPhaseFill: $('hud-phase-fill'),
      menuPhases: $('menu-phases'),
      howtoPhases: $('howto-phases'),
      goPhase: $('go-phase'),
      goTitle: $('gameover-title'),
      toast: $('toast'),
      touch: $('touch-controls'),
      btnLeft: $('btn-left'),
      btnRight: $('btn-right'),
      menuBest: $('menu-best'),
      menuAlbum: $('menu-album'),
      install: $('menu-install'),
      charList: $('character-list'),
      albumList: $('album-list'),
      albumProgress: $('album-progress'),
      goScore: $('go-score'),
      goBest: $('go-best'),
      goItems: $('go-items'),
      goRecord: $('go-record'),
      goFact: $('go-fact'),
      muteButtons: [$('hud-mute'), $('menu-mute')],
    };

    this.bindButtons();
    this.bindKeyboard();
    this.bindTouch();
    this.bindInstall();
    this.setMuted(state.muted);
  }

  /* ---------- Botões das telas ---------- */

  bindButtons() {
    const a = this.actions;
    const on = (id, fn) => $(id).addEventListener('click', () => { a.gesture?.(); fn(); });
    on('menu-play', a.play);
    on('menu-select', a.openSelect);
    on('menu-album-btn', a.openAlbum);
    on('select-back', a.menu);
    on('select-play', a.play);
    on('album-back', a.menu);
    on('hud-pause', a.pause);
    on('pause-resume', a.resume);
    on('pause-restart', a.restart);
    on('pause-menu', a.menu);
    on('go-retry', a.restart);
    on('go-select', a.openSelect);
    on('go-menu', a.menu);
    this.el.muteButtons.forEach((b) => b.addEventListener('click', () => { a.gesture?.(); a.toggleMute(); }));
  }

  /* ---------- Teclado (testes no PC) ---------- */

  bindKeyboard() {
    const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
    window.addEventListener('keydown', (e) => {
      const dir = map[e.code];
      if (dir) {
        if (this.state.is(STATES.PLAYING)) e.preventDefault();
        this.keys[dir] = true;
        this.actions.gesture?.();
        this.syncInput();
        return;
      }
      if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
        if (this.state.is(STATES.PLAYING)) this.actions.pause();
        else if (this.state.is(STATES.PAUSED)) this.actions.resume();
      }
      if ((e.code === 'Space' || e.code === 'Enter') && this.state.is(STATES.GAME_OVER) && document.activeElement === document.body) {
        e.preventDefault();
        this.actions.restart();
      }
    });
    window.addEventListener('keyup', (e) => {
      const dir = map[e.code];
      if (dir) {
        this.keys[dir] = false;
        this.syncInput();
      }
    });
    window.addEventListener('blur', () => this.clearInput());
  }

  /* ---------- Toque: metades da tela + botões dedicados ---------- */

  bindTouch() {
    const canvas = this.el.canvas;
    const sideOf = (clientX) => {
      const r = canvas.getBoundingClientRect();
      return clientX - r.left < r.width / 2 ? 'left' : 'right';
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.state.is(STATES.PLAYING)) return;
      e.preventDefault();
      this.actions.gesture?.();
      canvas.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, sideOf(e.clientX));
      this.syncInput();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, sideOf(e.clientX));
      this.syncInput();
    });
    const release = (e) => {
      if (this.pointers.delete(e.pointerId)) this.syncInput();
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => canvas.addEventListener(t, release));

    const bindBtn = (btn, dir) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.actions.gesture?.();
        btn.setPointerCapture?.(e.pointerId);
        this.buttons[dir] = true;
        this.syncInput();
      });
      const up = () => { this.buttons[dir] = false; this.syncInput(); };
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => btn.addEventListener(t, up));
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    bindBtn(this.el.btnLeft, 'left');
    bindBtn(this.el.btnRight, 'right');

    // Evita menu de toque longo e gestos de zoom durante o jogo
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('gesturestart', (e) => {
      if (this.state.is(STATES.PLAYING)) e.preventDefault();
    });
    document.addEventListener('dblclick', (e) => {
      if (this.state.is(STATES.PLAYING)) e.preventDefault();
    }, { passive: false });
  }

  syncInput() {
    let pl = false;
    let pr = false;
    for (const side of this.pointers.values()) {
      if (side === 'left') pl = true; else pr = true;
    }
    const left = this.keys.left || this.buttons.left || pl;
    const right = this.keys.right || this.buttons.right || pr;
    // Os dois lados juntos se anulam (fica parado)
    this.input.left = left && !right;
    this.input.right = right && !left;
    this.el.btnLeft.classList.toggle('is-active', left);
    this.el.btnRight.classList.toggle('is-active', right);
  }

  clearInput() {
    this.keys.left = this.keys.right = false;
    this.buttons.left = this.buttons.right = false;
    this.pointers.clear();
    this.syncInput();
  }

  /* ---------- Instalação PWA ---------- */

  bindInstall() {
    let deferred = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferred = e;
      this.el.install.hidden = false;
    });
    this.el.install.addEventListener('click', async () => {
      if (!deferred) return;
      deferred.prompt();
      await deferred.userChoice.catch(() => null);
      deferred = null;
      this.el.install.hidden = true;
    });
    window.addEventListener('appinstalled', () => { this.el.install.hidden = true; });
  }

  /* ---------- Telas ---------- */

  showState(to) {
    const target = SCREEN_FOR_STATE[to];
    Object.values(SCREEN_FOR_STATE).forEach((id) => {
      if (id) $(id).hidden = id !== target;
    });

    const playing = to === STATES.PLAYING;
    const inGame = playing || to === STATES.PAUSED || to === STATES.GAME_OVER;
    this.el.hud.hidden = !inGame;
    this.el.hudPhase.hidden = !playing;
    this.el.touch.hidden = !playing;
    document.body.classList.toggle('is-playing', playing);
    if (!playing) this.clearInput();

    switch (to) {
      case STATES.MENU: this.renderMenu(); break;
      case STATES.SELECT: this.renderCharacterSelect(); break;
      case STATES.ALBUM: this.renderAlbum(); break;
      case STATES.GAME_OVER: this.renderGameOver(); break;
      default: break;
    }

    // Foco no primeiro controle da tela (acessibilidade por teclado/leitor)
    if (target) {
      const first = $(target).querySelector('.btn--primary, button');
      first?.focus({ preventScroll: true });
    } else if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
  }

  renderMenu() {
    this.el.menuBest.textContent = this.state.best;
    this.el.menuAlbum.textContent = `${this.state.albumCount}/${this.data.items.length}`;
    this.el.menuPhases.textContent = `${this.state.phasesDone}/${(this.data.phases || []).length}`;
    const fases = this.data.phases || [];
    if (this.el.howtoPhases && fases.length) {
      const lista = fases.map((f) => `<strong>${escapeHtml(f.name)}</strong> (até ${f.to})`).join(', ');
      this.el.howtoPhases.innerHTML = `São ${fases.length} fases: ${lista}. Cada uma é mais difícil que a anterior. Concluir fases libera novos personagens!`;
    }
  }

  renderCharacterSelect() {
    const list = this.el.charList;
    list.textContent = '';
    const selectedId = this.state.selectedCharacter.id;

    for (const ch of this.data.characters) {
      const unlocked = this.state.isUnlocked(ch);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'char-card';
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', String(ch.id === selectedId));
      card.setAttribute('aria-disabled', String(!unlocked));
      card.setAttribute('aria-label', unlocked
        ? `${ch.name}. ${ch.description}`
        : `${ch.name}, bloqueado. ${this.state.unlockText(ch)}`);

      const cv = document.createElement('canvas');
      cv.setAttribute('aria-hidden', 'true');
      card.appendChild(cv);

      const name = document.createElement('span');
      name.className = 'char-name';
      name.textContent = ch.name;
      const nick = document.createElement('span');
      nick.className = 'char-nick';
      nick.textContent = ch.nickname || '';
      card.append(name, nick);

      if (unlocked) {
        const desc = document.createElement('span');
        desc.className = 'char-desc';
        desc.textContent = ch.description;
        card.append(desc, this.buildStats(ch));
      } else {
        const lock = document.createElement('span');
        lock.className = 'char-lock';
        lock.textContent = `🔒 ${this.state.unlockText(ch)}`;
        card.append(lock);
      }

      card.addEventListener('click', () => {
        this.actions.gesture?.();
        if (!unlocked) {
          this.toast(`🔒 ${ch.name}: ${this.state.unlockText(ch)}`);
          return;
        }
        this.actions.select(ch.id);
        list.querySelectorAll('.char-card').forEach((c) => c.setAttribute('aria-checked', 'false'));
        card.setAttribute('aria-checked', 'true');
      });

      list.appendChild(card);
      // Depois de anexado (precisa do tamanho em CSS)
      requestAnimationFrame(() => this.renderer.drawCharacterPreview(cv, ch));
    }
  }

  buildStats(ch) {
    const p = ch.physics || {};
    // [rótulo, valor, valor no nível 10]. Acima do nível 10 = superpoder (barra laranja).
    const stats = [
      ['Pulo', ((p.jump ?? 1) ** 2) / (p.gravity ?? 1), 1.15 ** 2],
      ['Velocidade', p.speed ?? 1, 1.25],
      ['Controle', p.control ?? 1, 1.375],
    ];
    const wrap = document.createElement('span');
    wrap.className = 'stats';
    wrap.setAttribute('aria-hidden', 'true');
    for (const [label, value, nivel10] of stats) {
      const l = document.createElement('span');
      l.textContent = label;
      const bar = document.createElement('span');
      bar.className = value > nivel10 + 1e-6 ? 'stat-bar super' : 'stat-bar';
      const fill = document.createElement('span');
      // 0.8 → 10%, 1.0 → 50%, 1.3 → 100%
      fill.style.width = `${Math.round(Math.max(0.1, Math.min(1, (value - 0.75) / 0.5)) * 100)}%`;
      bar.appendChild(fill);
      wrap.append(l, bar);
    }
    return wrap;
  }

  renderAlbum() {
    const list = this.el.albumList;
    list.textContent = '';
    this.el.albumProgress.textContent = `${this.state.albumCount}/${this.data.items.length}`;

    for (const item of this.data.items) {
      const owned = this.state.hasItem(item.id);
      const li = document.createElement('li');
      li.className = `album-item${owned ? '' : ' is-locked'}`;
      const cv = document.createElement('canvas');
      cv.setAttribute('aria-hidden', 'true');
      const body = document.createElement('div');
      const h3 = document.createElement('h3');
      const p = document.createElement('p');
      if (owned) {
        h3.textContent = item.name;
        p.textContent = item.curiosity;
      } else {
        h3.textContent = '??? Ainda não encontrado';
        p.textContent = 'Continue subindo o Rio Iapó para descobrir esta curiosidade.';
      }
      body.append(h3, p);
      li.append(cv, body);
      list.appendChild(li);
      requestAnimationFrame(() => this.renderer.drawItemPreview(cv, item));
    }
  }

  renderGameOver() {
    const s = this.state;
    this.el.goScore.textContent = s.score;
    this.el.goBest.textContent = s.best;
    this.el.goItems.textContent = s.runItems;
    this.el.goRecord.hidden = !s.isNewRecord;
    const ph = (this.data.phases || [])[this.runPhase];
    this.el.goTitle.textContent = ph?.fallText || 'A correnteza levou!';
    this.el.goPhase.textContent = ph ? `Fase ${this.runPhase + 1} · ${ph.name}` : '—';

    // Curiosidade: prioriza um item já coletado; senão, uma dica geral
    const owned = this.data.items.filter((it) => s.hasItem(it.id));
    const pool = [...(this.data.tips || []), ...owned.map((it) => `${it.name}: ${it.curiosity}`)];
    this.el.goFact.textContent = pool.length ? pool[Math.floor(Math.random() * pool.length)] : '';
  }

  /* ---------- HUD ---------- */

  updateHud(score, best, items) {
    const h = this.lastHud;
    if (score !== h.score) { this.el.hudScore.textContent = score; h.score = score; }
    if (best !== h.best) { this.el.hudBest.textContent = best; h.best = best; }
    if (items !== h.items) { this.el.hudItems.textContent = items; h.items = items; }
  }

  /** Faixa da fase: nome e barra de progresso até a próxima fase. */
  updatePhase(index, progress) {
    this.runPhase = index;
    const h = this.lastHud;
    const phases = this.data.phases || [];
    if (index !== h.phase) {
      const ph = phases[index];
      this.el.hudPhaseName.textContent = ph ? `Fase ${index + 1}/${phases.length} · ${ph.name}` : '';
      h.phase = index;
    }
    const pct = Math.round(progress * 100);
    if (pct !== h.pct) {
      this.el.hudPhaseFill.style.width = `${pct}%`;
      this.el.hudPhaseBar.setAttribute('aria-valuenow', String(pct));
      h.pct = pct;
    }
  }

  setMuted(muted) {
    for (const b of this.el.muteButtons) {
      b.textContent = muted ? '🔇' : '🔊';
      b.setAttribute('aria-pressed', String(muted));
      b.setAttribute('aria-label', muted ? 'Ligar som' : 'Desligar som');
    }
  }

  /* ---------- Avisos discretos (não pausam o jogo) ---------- */

  toast(html, duration = 2400) {
    this.toastQueue.push({ html, duration });
    if (!this.toastTimer) this.nextToast();
  }

  nextToast() {
    const el = this.el.toast;
    const next = this.toastQueue.shift();
    if (!next) {
      el.classList.remove('is-visible');
      this.toastTimer = 0;
      return;
    }
    el.innerHTML = next.html;
    el.classList.add('is-visible');
    this.toastTimer = setTimeout(() => {
      el.classList.remove('is-visible');
      this.toastTimer = setTimeout(() => this.nextToast(), 250);
    }, next.duration);
  }

  setLoading(text) {
    $('loading-text').textContent = text;
  }
}

/** Escapa texto vindo do JSON antes de usar em innerHTML. */
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
