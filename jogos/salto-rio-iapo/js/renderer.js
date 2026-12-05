/**
 * renderer.js — Renderização 2D no Canvas.
 * Cenário do Rio Iapó (água corrente, margens com araucárias), plataformas,
 * itens e personagens. Usa sprites .webp quando existem; senão, desenho vetorial.
 */

import { WORLD_WIDTH, PLAYER_W, PLAYER_H } from './physics.js';

const BANK_W = 20;
const FLOW = 28; // velocidade da correnteza (px/s)
const QUADROS_POR_SEGUNDO = 8; // velocidade das animações quadro a quadro do usuário

/** Animação do fundo quando o .txt da fase não diz nada (mesma lista do conteudo_texto.py). */
const AMBIENTE_PADRAO = {
  rio: ['peixes', 'folhas', 'libelulas', 'capim', 'nuvens'],
  ponte: ['folhas', 'passaros', 'nuvens'],
  pedrinhas: ['folhas', 'borboletas', 'passaros', 'nuvens'],
  terra: ['poeira', 'capim', 'borboletas', 'nuvens'],
};
// Camada de cada efeito: 'chao' fica embaixo das plataformas; 'ar' passa por cima de tudo.
const AMBIENTE_CHAO = ['peixes', 'folhas', 'poeira', 'capim'];
const AMBIENTE_AR = ['libelulas', 'borboletas', 'passaros', 'nuvens'];

/** Hash determinístico (0..1) para posicionar elementos do cenário. */
function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export class Renderer {
  constructor(canvas, data) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.data = data;
    this.sprites = new Map();
    this.animados = []; // imagens quadro a quadro (setSprite com quadros > 1)
    this.tileCache = new Map();
    this.phaseShown = 0;
    this.phasePrev = 0;
    this.fadeT = 0;
    this.lastWorld = null;
    this.particles = [];
    this.time = 0;
    this.dpr = 1;
    this.scale = 1;
    this.viewH = 700;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.resize = this.resize.bind(this);
    this.resize();
    window.addEventListener('resize', this.resize);
    if ('ResizeObserver' in window) new ResizeObserver(this.resize).observe(canvas);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.scale = w / WORLD_WIDTH;
    this.viewH = h / this.scale;
    this.tileCache.clear();
    this.onResize?.(this.viewH);
  }

  /**
   * Guarda uma imagem. Com `quadros` > 1 ela é uma tira de quadros lado a lado
   * (animação quadro a quadro feita pelo atualizar.py): o jogo guarda no lugar dela
   * um canvas do tamanho de 1 quadro e troca o quadro sozinho (atualizarQuadros).
   * Assim todo o resto do desenho funciona igual, com ou sem animação.
   */
  setSprite(key, img, quadros = 1) {
    if (!img) return;
    if (quadros > 1) {
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.floor(img.width / quadros));
      cv.height = img.height;
      const anim = { cv, tira: img, n: quadros, atual: -1 };
      this.animados.push(anim);
      this.mostrarQuadro(anim, 0);
      this.sprites.set(key, cv);
      return;
    }
    this.sprites.set(key, img);
  }

  mostrarQuadro(anim, i) {
    if (anim.atual === i) return;
    const c = anim.cv.getContext('2d');
    c.clearRect(0, 0, anim.cv.width, anim.cv.height);
    c.drawImage(anim.tira, i * anim.cv.width, 0, anim.cv.width, anim.cv.height, 0, 0, anim.cv.width, anim.cv.height);
    anim.atual = i;
  }

  /** Avança as animações quadro a quadro (QUADROS_POR_SEGUNDO). */
  atualizarQuadros() {
    if (!this.animados.length) return;
    const passo = this.reducedMotion ? 0 : Math.floor(this.time * QUADROS_POR_SEGUNDO);
    for (const a of this.animados) this.mostrarQuadro(a, passo % a.n);
  }

  /* ---------- Efeitos ---------- */

  burst(x, y, color, count = 10, power = 160) {
    if (this.reducedMotion) count = Math.ceil(count / 3);
    for (let i = 0; i < count; i++) {
      const a = Math.PI + Math.random() * Math.PI; // para cima
      const v = power * (0.4 + Math.random() * 0.6);
      this.particles.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0.5 + Math.random() * 0.3,
        t: 0,
        color,
        r: 2 + Math.random() * 2.5,
      });
    }
  }

  handleEvent(e) {
    switch (e.type) {
      case 'jump': this.burst(e.x, e.y, 'rgba(210,240,255,0.9)', 6, 110); break;
      case 'spring': this.burst(e.x, e.y, '#ffe08a', 12, 220); break;
      case 'break': this.burst(e.x, e.y, '#a3d977', 12, 140); break;
      case 'collect': this.burst(e.x, e.y, '#f2b632', 16, 200); break;
      default: break;
    }
  }

  updateParticles(dt) {
    for (const p of this.particles) {
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 500 * dt;
    }
    this.particles = this.particles.filter((p) => p.t < p.life);
  }

  /* ---------- Quadro ---------- */

  render(world, dt) {
    this.time += dt;
    this.atualizarQuadros();
    this.updateParticles(dt);
    const ctx = this.ctx;
    const k = this.dpr * this.scale;
    ctx.setTransform(k, 0, 0, k, 0, 0);

    const camY = world ? world.cameraY : -this.viewH * 0.82 - this.time * 12;

    // Troca de fase: cenário novo aparece aos poucos sobre o antigo
    const idx = world ? world.phaseIndex : 0;
    if (world !== this.lastWorld) {
      this.lastWorld = world;
      this.phaseShown = this.phasePrev = idx;
      this.fadeT = 0;
    } else if (idx !== this.phaseShown) {
      this.phasePrev = this.phaseShown;
      this.phaseShown = idx;
      this.fadeT = 1;
    }
    if (this.fadeT > 0) {
      this.drawBackground(camY, this.phaseAt(this.phasePrev));
      ctx.globalAlpha = 1 - this.fadeT;
      this.fadeT = Math.max(0, this.fadeT - dt / 1.5);
    }
    this.drawBackground(camY, this.phaseAt(this.phaseShown));
    ctx.globalAlpha = 1;

    if (world) {
      ctx.save();
      ctx.translate(0, -camY);
      if (camY > -this.viewH) this.drawStartBridge();
      for (const p of world.platforms) this.drawPlatform(p);
      for (const it of world.items) if (it.alive) this.drawItemInWorld(it);
      this.drawParticles();
      this.drawPlayer(world.player, world.character);
      ctx.restore();
    }

    // animação do fundo que passa POR CIMA (libélulas, borboletas, pássaros, sombra de nuvem)
    if (this.fadeT > 0) {
      ctx.globalAlpha = this.fadeT;
      this.drawAmbient(camY, this.phaseAt(this.phasePrev), AMBIENTE_AR);
      ctx.globalAlpha = 1 - this.fadeT;
    }
    this.drawAmbient(camY, this.phaseAt(this.phaseShown), AMBIENTE_AR);
    ctx.globalAlpha = 1;

    this.drawCurrentFoam();
  }

  phaseAt(i) {
    const phases = this.data.phases || [];
    const ph = phases[i] || phases[0] || {};
    return {
      background: ph.background || 'rio',
      // desenho provisório do cenário: rio, ponte, pedrinhas ou terra
      look: ph.look || ph.background || 'rio',
      base: ph.colors?.base || ['#1d7a82', '#0f5a60'],
      side: ph.colors?.side || '#3f7d3a',
      // efeitos animados por cima do fundo (do .txt da fase: "Animação do fundo")
      ambient: Array.isArray(ph.ambient) ? ph.ambient : (AMBIENTE_PADRAO[ph.look || 'rio'] || []),
    };
  }

  /* ---------- Cenário ---------- */

  /** Desenha o fundo da fase: imagem .webp (se existir) ou o desenho vetorial. */
  drawBackground(camY, ph) {
    const ctx = this.ctx;
    const H = this.viewH;
    const tile = this.sprites.get(`bg:${ph.background}`);
    if (tile) {
      const tw = WORLD_WIDTH;
      const th = (tile.height / tile.width) * tw;
      // Rio corre (correnteza); os outros cenários são "chão" e andam com a câmera
      const flowT = ph.look === 'rio' && !this.reducedMotion ? this.time * FLOW : 0;
      const fator = ph.look === 'rio' ? 0.5 : 1;
      const offset = ((-(camY * fator) + flowT) % th + th) % th;
      for (let y = offset - th; y < H; y += th) ctx.drawImage(tile, 0, y, tw, th + 0.5);
    } else {
      switch (ph.look) {
        case 'ponte':
        case 'pedrinhas':
        case 'terra':
          this.drawTiled(camY, ph);
          if (ph.look === 'terra') this.drawTrees(camY);
          break;
        default:
          this.drawRiver(camY, ph);
          this.drawBanks(camY, ph);
      }
    }
    this.drawAmbient(camY, ph, AMBIENTE_CHAO);
  }

  /* ---------- Animação do fundo (vale para o desenho provisório e para as imagens da pasta fundos) ---------- */

  /**
   * Desenha os efeitos animados da fase que estão em `camada`.
   * Tudo é calculado a partir do tempo e da câmera (sem guardar estado), então
   * funciona igual na troca de fase e não pesa no celular.
   * Cada bichinho usa o desenho do usuário (pasta animacao, chave amb:<efeito>) se existir;
   * senão, o desenho simples (desenhaPeixe, desenhaFolha...).
   */
  drawAmbient(camY, ph, camada) {
    if (this.reducedMotion) return; // quem pediu menos movimento no aparelho fica sem animação de fundo
    const lista = ph.ambient || [];
    const rio = ph.look === 'rio';
    for (const ef of camada) {
      if (!lista.includes(ef)) continue;
      switch (ef) {
        case 'peixes': this.ambPeixes(camY, rio); break;
        case 'folhas': this.ambFolhas(camY, rio); break;
        case 'poeira': this.ambPoeira(camY); break;
        case 'capim': this.ambCapim(camY, rio); break;
        case 'libelulas': this.ambVoadores(camY, 'libelulas'); break;
        case 'borboletas': this.ambVoadores(camY, 'borboletas'); break;
        case 'passaros': this.ambPassaros(); break;
        case 'nuvens': this.ambNuvens(camY); break;
        default: break;
      }
    }
  }

  /**
   * Percorre as "vagas" de um efeito que estão na tela.
   * Cada vaga i fica na altura Y = i*cell + sorteio; na tela aparece em
   * Y - camY*fator + tempo*vel (fator 1 = anda com o chão; 0,5 = água do rio).
   */
  eachSlot(camY, cell, fator, vel, semente, cb) {
    const H = this.viewH;
    const base = camY * fator - this.time * vel;
    const first = Math.floor((base - cell) / cell) - 1;
    const last = Math.ceil((base + H + cell) / cell) + 1;
    for (let i = first; i <= last; i++) {
      const s = i * 13.7 + semente;
      const y = i * cell + hash(s) * cell - base;
      if (y < -80 || y > H + 80) continue;
      cb(i, s, y);
    }
  }

  /** Desenho do usuário para um efeito (null = usar o desenho simples). */
  ambImg(ef) {
    return this.sprites.get(`amb:${ef}`) || null;
  }

  /** Desenha a imagem centrada em (0,0), com a altura `alt` (largura pela proporção). */
  imgCentro(c, img, alt) {
    const larg = (img.width / img.height) * alt;
    c.drawImage(img, -larg / 2, -alt / 2, larg, alt);
  }

  /** Peixinhos (lambaris) nadando rio acima, vistos de cima, por baixo da água. */
  ambPeixes(camY, rio) {
    if (!rio) return;
    const ctx = this.ctx;
    const t = this.time;
    const img = this.ambImg('peixes');
    // nadam contra a correnteza: sobem devagar na tela
    this.eachSlot(camY, 150, 0.5, FLOW - 46, 11, (i, s, y) => {
      if (hash(s + 1) < 0.35) return;
      const larg = WORLD_WIDTH - BANK_W * 2 - 40;
      const x = BANK_W + 20 + hash(s + 2) * larg + Math.sin(t * 0.7 + s) * 24;
      const tam = 11 + hash(s + 3) * 8;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.sin(t * 0.7 + s) * 0.35); // vira um pouco quando desvia
      if (img) {
        ctx.globalAlpha *= 0.85; // fica um pouco "debaixo d'água"
        this.imgCentro(ctx, img, tam * 2.6);
      } else {
        const cor = hash(s + 4) < 0.3 ? 'rgba(225, 205, 150, 0.42)' : 'rgba(6, 34, 38, 0.42)';
        this.desenhaPeixe(ctx, tam, Math.sin(t * 9 + s) * 0.45, cor);
      }
      ctx.restore();
    });
  }

  desenhaPeixe(c, tam, rabo, cor) {
    c.fillStyle = cor;
    c.beginPath();
    c.ellipse(0, 0, tam * 0.32, tam, 0, 0, Math.PI * 2); // corpo (cabeça para cima)
    c.fill();
    c.save();
    c.translate(0, tam * 0.9);
    c.rotate(rabo);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(-tam * 0.4, tam * 0.6);
    c.lineTo(tam * 0.4, tam * 0.6);
    c.closePath();
    c.fill();
    c.restore();
  }

  /** Folhas: no rio descem boiando com a correnteza; no chão o vento as leva de lado, girando. */
  ambFolhas(camY, rio) {
    const ctx = this.ctx;
    const t = this.time;
    const W = WORLD_WIDTH;
    const img = this.ambImg('folhas');
    const cores = rio ? ['#6f9a3a', '#c9a23a', '#8b5a2b'] : ['#c98b2c', '#a0522d', '#d8b04a', '#7a8f3a'];
    this.eachSlot(camY, rio ? 120 : 170, rio ? 0.5 : 1, rio ? FLOW + 8 : 0, 37, (i, s, y) => {
      if (hash(s + 1) < 0.45) return;
      let x;
      let yy = y;
      if (rio) {
        x = BANK_W + 14 + hash(s + 2) * (W - BANK_W * 2 - 28) + Math.sin(t * 0.9 + s) * 10;
      } else {
        // rajada de vento atravessando a tela da esquerda para a direita
        const v = 22 + hash(s + 5) * 26;
        x = ((hash(s + 2) * (W + 60) + t * v) % (W + 60)) - 30;
        yy = y + Math.sin(t * 2.2 + s) * 6;
      }
      const giro = t * (rio ? 0.6 : 3.2) * (hash(s + 6) < 0.5 ? -1 : 1) + s;
      const tam = 6.5 + hash(s + 3) * 3.5;
      ctx.save();
      ctx.translate(x, yy);
      ctx.rotate(giro);
      if (img) this.imgCentro(ctx, img, tam * 2.4);
      else this.desenhaFolha(ctx, tam, cores[Math.floor(hash(s + 4) * cores.length)]);
      ctx.restore();
    });
  }

  desenhaFolha(c, tam, cor) {
    c.fillStyle = cor;
    c.beginPath();
    c.moveTo(0, -tam);
    c.quadraticCurveTo(tam * 0.8, 0, 0, tam);
    c.quadraticCurveTo(-tam * 0.8, 0, 0, -tam);
    c.fill();
    c.strokeStyle = 'rgba(40, 25, 10, 0.45)';
    c.lineWidth = 0.8;
    c.beginPath(); c.moveTo(0, -tam); c.lineTo(0, tam); c.stroke();
  }

  /** Poeira que o vento levanta da rua de terra. */
  ambPoeira(camY) {
    const ctx = this.ctx;
    const t = this.time;
    const img = this.ambImg('poeira');
    this.eachSlot(camY, 230, 1, 0, 71, (i, s, y) => {
      if (hash(s + 1) < 0.4) return;
      const dur = 3.5 + hash(s + 2) * 2.5;
      const p = ((t + hash(s + 3) * dur) % dur) / dur; // 0 → 1 a cada rajada
      const x0 = 30 + hash(s + 4) * (WORLD_WIDTH - 160);
      const a = Math.sin(p * Math.PI);
      ctx.save();
      ctx.translate(x0 + p * 110, y - p * 6);
      if (img) {
        ctx.globalAlpha *= a * 0.8;
        this.imgCentro(ctx, img, 14 + p * 26);
      } else {
        this.desenhaPoeira(ctx, p, a);
      }
      ctx.restore();
    });
  }

  desenhaPoeira(c, p, a) {
    c.fillStyle = `rgba(214, 180, 130, ${(a * 0.22).toFixed(3)})`;
    for (let k = 0; k < 4; k++) {
      c.beginPath();
      c.arc(k * 9 - 13, -k * 4, 4 + p * (10 + k * 3), 0, Math.PI * 2);
      c.fill();
    }
  }

  /** Tufos de capim nas margens, balançando com o vento. */
  ambCapim(camY, rio) {
    const ctx = this.ctx;
    const t = this.time;
    const W = WORLD_WIDTH;
    const borda = rio ? BANK_W : 22;
    const img = this.ambImg('capim');
    this.eachSlot(camY, 46, 1, 0, 97, (i, s, y) => {
      for (const lado of [0, 1]) {
        const ss = s + lado * 5.5;
        if (hash(ss + 1) < 0.3) continue;
        const x = lado ? W - 2 - hash(ss + 2) * (borda - 4) : 2 + hash(ss + 2) * (borda - 4);
        const dir = lado ? -1 : 1; // inclina para dentro da tela
        const balanco = Math.sin(t * 1.8 + ss * 0.7) * 0.35 + Math.sin(t * 3.1 + ss) * 0.1;
        ctx.save();
        ctx.translate(x, y);
        if (img) {
          // tufo do usuário: a base fica no chão e o topo balança
          ctx.rotate(balanco * 0.6);
          ctx.scale(dir, 1);
          const alt = 18 + hash(ss + 4) * 8;
          const larg = (img.width / img.height) * alt;
          ctx.drawImage(img, -larg / 2, -alt, larg, alt);
        } else {
          this.desenhaCapim(ctx, dir, balanco, ss, hash(ss + 3) < 0.5 ? '#6f9e3e' : '#8fb85a');
        }
        ctx.restore();
      }
    });
  }

  desenhaCapim(c, dir, balanco, ss, cor) {
    c.strokeStyle = cor;
    c.lineWidth = 1.6;
    c.lineCap = 'round';
    for (let k = -1; k <= 1; k++) {
      const alt = 10 + hash(ss + 4 + k) * 8;
      const ang = dir * (0.5 + k * 0.35) + balanco;
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(Math.sin(ang) * alt * 0.5, -alt * 0.6, Math.sin(ang) * alt, -Math.cos(ang) * alt);
      c.stroke();
    }
  }

  /** Libélulas e borboletas: voam passeando por cima do cenário. */
  ambVoadores(camY, ef) {
    const ctx = this.ctx;
    const t = this.time;
    const W = WORLD_WIDTH;
    const libelula = ef === 'libelulas';
    const img = this.ambImg(ef);
    this.eachSlot(camY, libelula ? 280 : 320, 1, 0, libelula ? 131 : 173, (i, s, y) => {
      if (hash(s + 1) < 0.5) return;
      const cx = 50 + hash(s + 2) * (W - 100);
      // passeio em "oito", cada um no seu ritmo
      const a = 0.5 + hash(s + 3) * 0.4;
      const x = cx + Math.sin(t * a + s) * 70 + Math.sin(t * a * 2.3) * 14;
      const yy = y + Math.sin(t * a * 1.6 + s) * 40;
      const dx = Math.cos(t * a + s) * 70 * a; // direção do voo
      const dy = Math.cos(t * a * 1.6 + s) * 64 * a;
      ctx.save();
      ctx.translate(x, yy);
      ctx.rotate(Math.atan2(dy, dx) + Math.PI / 2); // a cabeça (topo do desenho) aponta para onde voa
      if (img) {
        this.imgCentro(ctx, img, libelula ? 26 : 22);
      } else if (libelula) {
        this.desenhaLibelula(ctx, 0.55 + Math.abs(Math.sin(t * 38 + s)) * 0.45, hash(s + 4) < 0.5 ? '#1f6fb2' : '#2a9d6f');
      } else {
        const cores = ['#f2c230', '#f08a24', '#ffffff', '#7fb3e6'];
        this.desenhaBorboleta(ctx, 0.25 + Math.abs(Math.sin(t * 11 + s)) * 0.75, cores[Math.floor(hash(s + 4) * cores.length)]);
      }
      ctx.restore();
    });
  }

  desenhaLibelula(c, bate, cor) {
    c.fillStyle = 'rgba(225, 245, 255, 0.55)';
    for (const [wy, wl] of [[-2, 9], [2, 8]]) {
      for (const lado of [-1, 1]) {
        c.beginPath();
        c.ellipse(lado * wl * 0.55 * bate, wy, wl * 0.6 * bate, 1.8, lado * 0.15, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.strokeStyle = cor;
    c.lineWidth = 2;
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(0, -6); c.lineTo(0, 9); c.stroke();
  }

  desenhaBorboleta(c, abre, cor) {
    c.fillStyle = cor;
    for (const lado of [-1, 1]) {
      c.beginPath();
      c.ellipse(lado * 4 * abre, -2, 4.5 * abre, 4.5, 0, 0, Math.PI * 2);
      c.ellipse(lado * 3 * abre, 3, 3 * abre, 3, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#3a2a1a';
    c.fillRect(-0.8, -5, 1.6, 10);
  }

  /** De vez em quando um bando de andorinhas cruza a tela (com a sombra no chão). */
  ambPassaros() {
    const ctx = this.ctx;
    const t = this.time;
    const W = WORLD_WIDTH;
    const H = this.viewH;
    const img = this.ambImg('passaros');
    const ciclo = 11;
    const k = Math.floor(t / ciclo);
    const dur = 4.5;
    const p = (t - k * ciclo) / dur;
    if (p > 1 || hash(k * 3.1) < 0.25) return; // às vezes o céu fica vazio
    const daEsquerda = hash(k * 5.7) < 0.5;
    const y0 = H * (0.15 + hash(k * 7.3) * 0.6);
    const y1 = y0 + (hash(k * 9.9) - 0.5) * H * 0.5;
    const x = daEsquerda ? -40 + p * (W + 80) : W + 40 - p * (W + 80);
    const y = y0 + (y1 - y0) * p;
    const ang = Math.atan2(y1 - y0, daEsquerda ? W : -W);
    const n = 2 + Math.floor(hash(k * 2.2) * 3);
    for (let b = 0; b < n; b++) {
      const bx = x - Math.cos(ang) * b * 22 + (b % 2 ? 10 : -10) * Math.sin(ang);
      const by = y - Math.sin(ang) * b * 22 + (b % 2 ? -10 : 10) * Math.cos(ang);
      const asa = Math.sin(t * 14 + b * 1.3);
      for (const sombra of [true, false]) {
        ctx.save();
        ctx.translate(bx + (sombra ? 16 : 0), by + (sombra ? 22 : 0));
        ctx.rotate(ang + Math.PI / 2);
        if (img) {
          if (sombra) {
            ctx.globalAlpha *= 0.18;
            ctx.filter = 'brightness(0)'; // sombra escura com o formato do desenho
          }
          this.imgCentro(ctx, img, 30);
          ctx.filter = 'none';
        } else {
          this.desenhaPassaro(ctx, asa, sombra ? 'rgba(0, 0, 0, 0.16)' : '#1d2630');
        }
        ctx.restore();
      }
    }
  }

  desenhaPassaro(c, asa, cor) {
    c.fillStyle = cor;
    c.beginPath();
    c.moveTo(0, -6);
    c.quadraticCurveTo(-7, -2 + asa * 3, -13, 2 + asa * 4);
    c.quadraticCurveTo(-6, 1, 0, 3);
    c.quadraticCurveTo(6, 1, 13, 2 + asa * 4);
    c.quadraticCurveTo(7, -2 + asa * 3, 0, -6);
    c.moveTo(-2, 3); c.lineTo(-4, 10); c.lineTo(0, 6); c.lineTo(4, 10); c.lineTo(2, 3);
    c.fill();
  }

  /** Sombra de nuvem passando devagar sobre o cenário. */
  ambNuvens(camY) {
    const ctx = this.ctx;
    const t = this.time;
    const W = WORLD_WIDTH;
    const img = this.ambImg('nuvens');
    this.eachSlot(camY, 620, 1, 9, 211, (i, s, y) => {
      if (hash(s + 1) < 0.35) return;
      const larg = 150 + hash(s + 2) * 120;
      const x = ((hash(s + 3) * (W + larg * 2) + t * 12) % (W + larg * 2)) - larg;
      ctx.save();
      ctx.translate(x, y);
      if (img) {
        ctx.globalAlpha *= 0.45; // a nuvem do usuário passa meio transparente
        ctx.drawImage(img, -larg / 2, -(img.height / img.width) * larg / 2, larg, (img.height / img.width) * larg);
      } else {
        this.desenhaNuvem(ctx, larg, s);
      }
      ctx.restore();
    });
  }

  desenhaNuvem(c, larg, s, cor = 'rgba(0, 20, 30, 0.10)') {
    c.fillStyle = cor;
    c.beginPath();
    for (let k = 0; k < 5; k++) {
      const ox = (k - 2) * larg * 0.2 + (hash(s + k) - 0.5) * 20;
      const oy = (hash(s + k + 9) - 0.5) * 40;
      const r = larg * (0.18 + hash(s + k + 4) * 0.12);
      c.moveTo(ox + r, oy);
      c.ellipse(ox, oy, r, r * 0.7, 0, 0, Math.PI * 2);
    }
    c.fill(); // um só preenchimento: as partes da nuvem não escurecem onde se encostam
  }

  /**
   * Modelo de um bichinho da animação (para conteudo/_modelos/animacao): o desenho simples,
   * grande e centrado, na posição em que o usuário deve desenhar (cabeça para cima).
   */
  ambientModel(ef, px = 256) {
    const cv = document.createElement('canvas');
    const larguraNuvem = ef === 'nuvens';
    cv.width = larguraNuvem ? px * 2 : px;
    cv.height = px;
    const c = cv.getContext('2d');
    c.translate(cv.width / 2, cv.height / 2);
    const k = px / 40; // os desenhos simples têm ~40 unidades
    c.scale(k, k);
    switch (ef) {
      case 'peixes': c.translate(0, -3); this.desenhaPeixe(c, 14, 0, '#3b6f74'); break;
      case 'folhas': this.desenhaFolha(c, 15, '#c98b2c'); break;
      case 'poeira': c.translate(-3, 5); c.scale(0.6, 0.6); this.desenhaPoeira(c, 0.6, 3); break;
      case 'capim': c.translate(-5, 17); c.scale(1.1, 1.1); this.desenhaCapim(c, 1, -0.3, 3, '#6f9e3e'); break;
      case 'libelulas': c.scale(1.6, 1.6); this.desenhaLibelula(c, 1, '#1f6fb2'); break;
      case 'borboletas': c.scale(2, 2); this.desenhaBorboleta(c, 1, '#f2c230'); break;
      case 'passaros': c.scale(1.3, 1.3); this.desenhaPassaro(c, 0.3, '#1d2630'); break;
      case 'nuvens': c.scale(0.14, 0.14); this.desenhaNuvem(c, 260, 211, 'rgba(0, 20, 30, 0.45)'); break;
      default: break;
    }
    return cv;
  }

  /** Cenários de chão: um "azulejo" pré-desenhado é repetido (rápido no celular). */
  drawTiled(camY, ph) {
    const k = this.dpr * this.scale;
    const chave = ph.background;
    let tile = this.tileCache.get(chave);
    if (!tile) {
      tile = this.buildTile(ph.look, ph, k);
      this.tileCache.set(chave, tile);
    }
    const P = tile.period;
    const first = Math.floor(camY / P);
    const last = Math.floor((camY + this.viewH) / P);
    for (let n = first; n <= last; n++) {
      this.ctx.drawImage(tile.canvas, 0, n * P - camY, WORLD_WIDTH, P + 0.5);
    }
  }

  /** Cria o azulejo de um cenário (largura do mundo × período) na resolução k. */
  buildTile(chave, ph, k) {
    const periodos = { ponte: 600, pedrinhas: 360, terra: 480, rio: 420 };
    const P = periodos[chave] || 400;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(WORLD_WIDTH * k);
    canvas.height = Math.ceil(P * k);
    const c = canvas.getContext('2d');
    c.scale(k, k);
    const desenhar = {
      ponte: () => this.paintBridge(c, P, ph),
      pedrinhas: () => this.paintCobble(c, P, ph),
      terra: () => this.paintDirt(c, P, ph),
      rio: () => this.paintRiverTile(c, P, ph),
    }[chave];
    desenhar?.();
    return { canvas, period: P };
  }

  /** Velha ponte de madeira (vista de cima): vigas, restos de tábuas lascadas e muitos buracos. */
  paintBridge(c, P, ph) {
    const W = WORLD_WIDTH;
    const agua = c.createLinearGradient(0, 0, W, 0);
    agua.addColorStop(0, ph.base[1]);
    agua.addColorStop(0.5, ph.base[0]);
    agua.addColorStop(1, ph.base[1]);
    c.fillStyle = agua;
    c.fillRect(0, 0, W, P);
    // reflexos na água lá embaixo
    c.strokeStyle = 'rgba(180, 220, 230, 0.12)';
    c.lineWidth = 2;
    for (let i = 0; i < 18; i++) {
      const x = 30 + hash(i * 2.3) * (W - 60);
      const y = hash(i * 5.1) * P;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + 14, y); c.stroke();
    }
    const RAIL = 16;
    // vigas que seguram a ponte (aparecem pelos buracos)
    c.fillStyle = '#2a1a0d';
    for (const vx of [RAIL + 6, W * 0.36, W * 0.64, W - RAIL - 20]) c.fillRect(vx, 0, 14, P);
    const passo = 30;
    const tabua = 24;
    const cores = ['#5e4127', '#553a22', '#664629', '#4f361f'];
    for (let i = 0; i < P / passo; i++) {
      const y = i * passo + 3;
      if (hash(i * 9.1) < 0.18) continue; // tábua que caiu inteira
      // vários buracos por tábua
      const buracos = [];
      const nb = 1 + Math.floor(hash(i * 3.7) * 3);
      for (let k = 0; k < nb; k++) {
        const bx = RAIL + 20 + hash(i * 11 + k * 5) * (W - RAIL * 2 - 80);
        buracos.push([bx, bx + 26 + hash(i * 17 + k) * 46]);
      }
      buracos.sort((a, b2) => a[0] - b2[0]);
      let x = RAIL;
      const segmentos = [];
      for (const [b0, b1] of buracos) {
        if (b0 > x + 8) segmentos.push([x, b0]);
        x = Math.max(x, b1);
      }
      if (W - RAIL > x + 8) segmentos.push([x, W - RAIL]);
      for (const [x0, x1] of segmentos) {
        c.fillStyle = cores[Math.floor(hash(i + x0) * cores.length)];
        // tábua com pontas lascadas (zigue-zague)
        c.beginPath();
        c.moveTo(x0, y + 3);
        c.lineTo(x0 + 4, y);
        c.lineTo(x1 - 3, y + hash(x1) * 3);
        c.lineTo(x1, y + 6);
        c.lineTo(x1 - 4, y + 11);
        c.lineTo(x1 + 1, y + 16);
        c.lineTo(x1 - 2, y + tabua);
        c.lineTo(x0 + 3, y + tabua - hash(x0) * 3);
        c.lineTo(x0 - 1, y + 15);
        c.lineTo(x0 + 3, y + 9);
        c.closePath();
        c.fill();
        // rachaduras e veios
        c.strokeStyle = 'rgba(20, 10, 4, 0.55)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(x0 + 6, y + 8 + hash(i + x0) * 6);
        c.lineTo(x1 - 6, y + 9 + hash(i + x1) * 6);
        c.stroke();
        if (x1 - x0 > 40) {
          const xc = x0 + (x1 - x0) * hash(i * 2 + x0);
          c.beginPath(); c.moveTo(xc, y + 1); c.lineTo(xc + 3, y + 9); c.lineTo(xc - 2, y + 15); c.stroke();
        }
      }
    }
    // corrimão velho com postes quebrados
    c.fillStyle = ph.side;
    c.fillRect(0, 0, RAIL, P);
    c.fillRect(W - RAIL, 0, RAIL, P);
    c.fillStyle = 'rgba(255,255,255,0.08)';
    c.fillRect(3, 0, 3, P);
    c.fillRect(W - RAIL + 3, 0, 3, P);
    c.fillStyle = '#1e1208';
    for (let y = 20; y < P; y += 100) {
      c.fillRect(1, y, RAIL - 2, 14);
      c.fillRect(W - RAIL + 1, y + 50, RAIL - 2, 14);
    }
    // pedaço do corrimão faltando
    c.fillStyle = ph.base[1];
    c.fillRect(0, P * 0.55, RAIL - 4, 40);
  }

  /** Rua de pedrinhas (paralelepípedos) com calçadas. */
  paintCobble(c, P, ph) {
    const W = WORLD_WIDTH;
    const CAL = 24;
    c.fillStyle = ph.base[1];
    c.fillRect(0, 0, W, P);
    const altura = 18;
    const cores = ['#706c66', '#65615c', '#7a766f', '#6b6762', '#77726b'];
    for (let r = 0; r < P / altura; r++) {
      const y = r * altura;
      const desloc = r % 2 ? 15 : 0;
      for (let x = CAL - 30 + desloc, j = 0; x < W - CAL; x += 30, j++) {
        const x0 = Math.max(CAL, x + 1.5);
        const x1 = Math.min(W - CAL, x + 28.5);
        if (x1 - x0 < 4) continue;
        c.fillStyle = cores[Math.floor(hash(r * 31 + j) * cores.length)];
        this.roundRectOn(c, x0, y + 1.5, x1 - x0, altura - 3, 4);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.12)';
        c.fillRect(x0 + 3, y + 3, (x1 - x0) * 0.5, 2);
      }
    }
    // tufinhos de mato entre as pedras
    c.fillStyle = '#5f7f35';
    for (let i = 0; i < 10; i++) {
      const x = CAL + 10 + hash(i * 5.3) * (W - CAL * 2 - 20);
      const y = Math.floor(hash(i * 2.1) * (P / altura)) * altura;
      c.beginPath(); c.ellipse(x, y, 4, 1.6, 0, 0, Math.PI * 2); c.fill();
    }
    // calçadas com meio-fio
    for (const x0 of [0, W - CAL]) {
      c.fillStyle = ph.side;
      c.fillRect(x0, 0, CAL, P);
      c.strokeStyle = 'rgba(0,0,0,0.15)';
      c.lineWidth = 1;
      for (let y = 0; y < P; y += 40) { c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + CAL, y); c.stroke(); }
    }
    c.fillStyle = '#7b766c';
    c.fillRect(CAL - 4, 0, 4, P);
    c.fillRect(W - CAL, 0, 4, P);
    // postes de luz
    for (let y = 60; y < P; y += 180) {
      for (const x of [9, W - 9]) {
        c.fillStyle = '#2f3437'; c.beginPath(); c.arc(x, y, 6, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#ffe9a8'; c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2); c.fill();
      }
    }
  }

  /** Rua de terra com marcas de pneu, pedriscos, poças e capim nas bordas. */
  paintDirt(c, P, ph) {
    const W = WORLD_WIDTH;
    const CAP = 22;
    const g = c.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, ph.base[1]);
    g.addColorStop(0.5, ph.base[0]);
    g.addColorStop(1, ph.base[1]);
    c.fillStyle = g;
    c.fillRect(0, 0, W, P);
    // trilhas de pneu
    for (const tx of [118, 262]) {
      c.fillStyle = 'rgba(70,45,25,0.35)';
      c.fillRect(tx, 0, 24, P);
      c.fillStyle = 'rgba(50,30,15,0.35)';
      for (let y = 0; y < P; y += 9) c.fillRect(tx + 3, y, 18, 3);
    }
    // grãos de terra
    for (let i = 0; i < 260; i++) {
      c.fillStyle = hash(i * 1.7) < 0.5 ? 'rgba(60,38,20,0.35)' : 'rgba(200,160,110,0.3)';
      c.fillRect(CAP + hash(i * 3.1) * (W - CAP * 2), hash(i * 7.9) * P, 2, 2);
    }
    // pedriscos
    for (let i = 0; i < 26; i++) {
      c.fillStyle = ['#b8b0a2', '#8f877a', '#cfc6b5'][i % 3];
      c.beginPath();
      c.ellipse(CAP + 6 + hash(i * 4.4) * (W - CAP * 2 - 12), hash(i * 9.2) * P, 3 + hash(i) * 3, 2 + hash(i + 1) * 2, hash(i + 2) * 3, 0, Math.PI * 2);
      c.fill();
    }
    // poças
    for (const [px, py] of [[90, P * 0.3], [300, P * 0.78]]) {
      c.fillStyle = 'rgba(70,90,100,0.55)';
      c.beginPath(); c.ellipse(px, py, 26, 11, 0.2, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(200,225,235,0.35)';
      c.beginPath(); c.ellipse(px - 6, py - 3, 9, 2.5, 0.2, 0, Math.PI * 2); c.fill();
    }
    // capim nas bordas e cerca
    for (const x0 of [0, W - CAP]) {
      c.fillStyle = ph.side;
      c.fillRect(x0, 0, CAP, P);
      c.strokeStyle = '#4e6e2a';
      c.lineWidth = 1.5;
      for (let y = 0; y < P; y += 7) {
        const x = x0 + hash(y + x0) * CAP;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + (x0 ? -3 : 3), y - 6); c.stroke();
      }
    }
    c.strokeStyle = '#8b6b4a';
    c.lineWidth = 1;
    for (const x of [6, W - 6]) {
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, P); c.stroke();
      c.fillStyle = '#6b4a2b';
      for (let y = 10; y < P; y += 60) c.fillRect(x - 3, y, 6, 6);
    }
  }

  /** Versão "azulejo" do rio (sem animação) — usada para gerar o modelo de desenho. */
  paintRiverTile(c, P, ph) {
    const W = WORLD_WIDTH;
    c.fillStyle = ph.base[0];
    c.fillRect(0, 0, W, P);
    c.fillStyle = ph.side;
    c.fillRect(0, 0, BANK_W, P);
    c.fillRect(W - BANK_W, 0, BANK_W, P);
    c.strokeStyle = 'rgba(220,245,255,0.22)';
    c.lineWidth = 2;
    c.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const x = BANK_W + 10 + hash(i) * (W - BANK_W * 2 - 50);
      const y = hash(i + 50) * P;
      const len = 14 + hash(i + 9) * 22;
      for (const dy of [-P, 0, P]) {
        c.beginPath(); c.moveTo(x, y + dy); c.quadraticCurveTo(x + len / 2, y + dy + 5, x + len, y + dy); c.stroke();
      }
    }
  }

  /** Imagem-modelo de um fundo (para a pasta conteudo/_modelos/fundos). */
  backgroundModel(chave, larguraPx = 720) {
    const phases = this.data.phases || [];
    const i = Math.max(0, phases.findIndex((p) => p.background === chave));
    const ph = this.phaseAt(i);
    const tile = this.buildTile(ph.look, ph, larguraPx / WORLD_WIDTH);
    return tile.canvas;
  }

  drawTrees(camY) {
    const par = camY * 0.85;
    const step = 190;
    const first = Math.floor(par / step) - 1;
    const last = Math.ceil((par + this.viewH) / step) + 1;
    for (let i = first; i <= last; i++) {
      for (const side of [0, 1]) {
        const s = i * 2 + side + 500;
        if (hash(s + 4) < 0.4) continue;
        const y = i * step + hash(s) * 80 - par;
        const x = side === 0 ? 4 + hash(s + 2) * 6 : WORLD_WIDTH - 4 - hash(s + 2) * 6;
        this.drawAraucaria(x, y, 30 + hash(s + 9) * 16, side === 0 ? 1 : -1);
      }
    }
  }

  drawRiver(camY, ph) {
    const ctx = this.ctx;
    const H = this.viewH;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, ph.base[1]);
    g.addColorStop(1, ph.base[0]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, WORLD_WIDTH, H);

    // Ondulações que descem com a correnteza
    const cell = 70;
    const flow = this.reducedMotion ? 0 : this.time * 28;
    const first = Math.floor((camY - flow) / cell) - 1;
    const last = Math.ceil((camY - flow + H) / cell) + 1;
    ctx.strokeStyle = 'rgba(220, 245, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (let i = first; i <= last; i++) {
      for (let j = 0; j < 2; j++) {
        const seed = i * 7 + j * 131;
        const x = BANK_W + 10 + hash(seed) * (WORLD_WIDTH - BANK_W * 2 - 40);
        const y = i * cell + hash(seed + 3) * cell + flow - camY;
        const len = 14 + hash(seed + 5) * 22;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + len / 2, y + 5, x + len, y);
        ctx.stroke();
      }
    }
  }

  drawBanks(camY, ph) {
    const ctx = this.ctx;
    const H = this.viewH;
    // Faixas de margem
    ctx.fillStyle = ph.side;
    ctx.fillRect(0, 0, BANK_W, H);
    ctx.fillRect(WORLD_WIDTH - BANK_W, 0, BANK_W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(BANK_W - 3, 0, 3, H);
    ctx.fillRect(WORLD_WIDTH - BANK_W, 0, 3, H);

    // Araucárias (parallax leve nas margens)
    const par = camY * 0.85;
    const step = 150;
    const first = Math.floor(par / step) - 1;
    const last = Math.ceil((par + H) / step) + 1;
    for (let i = first; i <= last; i++) {
      for (const side of [0, 1]) {
        const s = i * 2 + side;
        const y = i * step + hash(s) * 80 - par;
        const size = 34 + hash(s + 9) * 20;
        const x = side === 0 ? 6 + hash(s + 2) * 8 : WORLD_WIDTH - 6 - hash(s + 2) * 8;
        this.drawAraucaria(x, y, size, side === 0 ? 1 : -1);
      }
    }
  }

  drawAraucaria(x, y, size, lean) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    // tronco
    ctx.strokeStyle = '#4a3020';
    ctx.lineWidth = size * 0.08;
    ctx.beginPath();
    ctx.moveTo(0, size * 0.9);
    ctx.lineTo(lean * size * 0.05, -size * 0.2);
    ctx.stroke();
    // copa em "candelabro": camadas achatadas e curvas para cima
    ctx.fillStyle = '#163f27';
    const layers = [
      { y: -size * 0.25, w: size * 0.95 },
      { y: -size * 0.05, w: size * 0.8 },
      { y: size * 0.15, w: size * 0.55 },
    ];
    for (const l of layers) {
      ctx.beginPath();
      ctx.moveTo(-l.w / 2, l.y);
      ctx.quadraticCurveTo(0, l.y + size * 0.14, l.w / 2, l.y);
      ctx.quadraticCurveTo(l.w * 0.3, l.y - size * 0.12, 0, l.y - size * 0.06);
      ctx.quadraticCurveTo(-l.w * 0.3, l.y - size * 0.12, -l.w / 2, l.y);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(120, 180, 110, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, -size * 0.3, size * 0.3, size * 0.05, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Ponte de madeira no ponto de partida (início em Castro). */
  drawStartBridge() {
    const ctx = this.ctx;
    const y = 60;
    ctx.fillStyle = '#6b4423';
    ctx.fillRect(0, y, WORLD_WIDTH, 26);
    ctx.fillStyle = '#8a5a30';
    for (let x = 0; x < WORLD_WIDTH; x += 22) ctx.fillRect(x + 1, y + 2, 19, 22);
    ctx.fillStyle = '#4a2d14';
    ctx.fillRect(0, y - 6, WORLD_WIDTH, 6);
    for (let x = 10; x < WORLD_WIDTH; x += 64) ctx.fillRect(x, y - 22, 6, 22);
  }

  drawCurrentFoam() {
    // Faixa de espuma na base: lembra que cair = ser levado pela correnteza
    const ctx = this.ctx;
    const H = this.viewH;
    const g = ctx.createLinearGradient(0, H - 40, 0, H);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(230,248,255,0.35)');
    ctx.fillStyle = g;
    ctx.fillRect(0, H - 40, WORLD_WIDTH, 40);
  }

  drawParticles() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /* ---------- Plataformas ---------- */

  drawPlatform(p) {
    const ctx = this.ctx;
    const def = this.data.platforms[p.type];
    const c = def.colors;
    const bob = p.bounceT * 4;
    ctx.save();
    ctx.translate(p.x, p.y + bob + p.h * 0.5);
    if (p.sinking) ctx.globalAlpha = Math.max(0, 1 - p.sinkT / 0.9);

    // Aparência da fase (tábua, pedra, arbusto...) ou a planta aquática padrão
    // Durante o jogo todas as plataformas usam a cara da fase atual (trocam junto com o cenário)
    const fase = this.lastWorld ? this.phaseShown : (p.phase ?? 0);
    const skin = this.data.phases?.[fase]?.platforms?.[p.type];
    const sprite = skin ? this.sprites.get(`platform:${fase}:${p.type}`) : this.sprites.get(`platform:${p.type}`);
    if (sprite) {
      // Mantém a proporção da imagem, centrada na superfície de pouso
      const sh = (sprite.height / sprite.width) * p.w;
      ctx.drawImage(sprite, -p.w / 2, -p.h * 0.5 - sh / 2, p.w, sh);
      ctx.restore();
      return;
    }

    if (skin?.style) {
      this.drawSkin(skin.style, p);
      ctx.restore();
      return;
    }

    const rx = p.w / 2;
    const ry = p.h * 0.9;

    // sombra na água
    ctx.fillStyle = 'rgba(0, 30, 40, 0.28)';
    ctx.beginPath();
    ctx.ellipse(3, 5, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    switch (p.behavior) {
      case 'stable': this.drawLily(rx, ry, c); break;
      case 'fragile': this.drawAguape(rx, ry, c, p.sinking); break;
      case 'spring': this.drawJunco(p.w, p.h, c, p.bounceT); break;
      case 'moving': this.drawTronco(p.w, p.h, c); break;
      default: this.drawLily(rx, ry, c);
    }
    ctx.restore();
  }

  /* ---------- Plataformas das fases (ponte, paralelepípedos, terra) ---------- */

  /** Forma irregular (pedra/rocha) estável para cada plataforma. */
  stonePath(ctx, rx, ry, seed, pontas = 9) {
    ctx.beginPath();
    for (let i = 0; i < pontas; i++) {
      const a = (i / pontas) * Math.PI * 2;
      const j = 0.82 + hash(seed + i * 1.37) * 0.22;
      const x = Math.cos(a) * rx * j;
      const y = Math.sin(a) * ry * j;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  shadowRect(w, h, r = 3) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    this.roundRect(-w / 2 + 3, -h / 2 + 5, w, h, r);
    ctx.fill();
  }

  boostArrow(y) {
    const ctx = this.ctx;
    ctx.fillStyle = '#ffe066';
    ctx.strokeStyle = '#7a5a00';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y - 6);
    ctx.lineTo(6, y + 2);
    ctx.lineTo(2, y + 2);
    ctx.lineTo(2, y + 6);
    ctx.lineTo(-2, y + 6);
    ctx.lineTo(-2, y + 2);
    ctx.lineTo(-6, y + 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  /** Tábua de madeira com cantos lascados (base das 4 tábuas da ponte). */
  plank(w, h, cor, borda, seed, lascas = 2) {
    const ctx = this.ctx;
    const x0 = -w / 2;
    const y0 = -h / 2;
    const n = 1.8 + hash(seed) * 2.5;
    ctx.beginPath();
    ctx.moveTo(x0 + n, y0);
    // borda de cima com lascas
    for (let i = 1; i <= lascas; i++) {
      const xi = x0 + (w * i) / (lascas + 1) + (hash(seed + i) - 0.5) * 8;
      ctx.lineTo(xi - 3, y0);
      ctx.lineTo(xi, y0 + 2 + hash(seed + i * 2) * 2.5);
      ctx.lineTo(xi + 3, y0);
    }
    ctx.lineTo(x0 + w, y0 + n);
    ctx.lineTo(x0 + w - hash(seed + 9) * 3, y0 + h);
    ctx.lineTo(x0 + n * 1.5, y0 + h);
    ctx.lineTo(x0, y0 + h - n);
    ctx.closePath();
    ctx.fillStyle = cor;
    ctx.fill();
    ctx.strokeStyle = borda;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // veios
    ctx.strokeStyle = 'rgba(70, 40, 15, 0.45)';
    ctx.lineWidth = 1;
    for (const f of [0.35, 0.68]) {
      ctx.beginPath();
      ctx.moveTo(x0 + 5, y0 + h * f);
      ctx.bezierCurveTo(x0 + w * 0.3, y0 + h * f - 2, x0 + w * 0.6, y0 + h * f + 2, x0 + w - 6, y0 + h * f);
      ctx.stroke();
    }
    // brilho em cima
    ctx.fillStyle = 'rgba(255, 240, 200, 0.25)';
    ctx.fillRect(x0 + 4, y0 + 2, w - 10, 2);
  }

  drawSkin(style, p) {
    const ctx = this.ctx;
    const w = p.w;
    const h = p.h;
    const seed = p.id * 7.13;
    switch (style) {
      case 'tabua': {
        this.shadowRect(w, h * 0.95);
        this.plank(w, h * 0.95, '#d1a066', '#6b4423', seed, 2);
        ctx.fillStyle = '#3a2a1c';
        for (const px of [-w / 2 + 5, w / 2 - 6]) {
          ctx.beginPath(); ctx.arc(px, -h * 0.22, 1.3, 0, Math.PI * 2); ctx.arc(px, h * 0.22, 1.3, 0, Math.PI * 2); ctx.fill();
        }
        break;
      }
      case 'tabua-podre': {
        const abre = p.sinking ? Math.min(1, p.sinkT * 2) : 0;
        for (const lado of [-1, 1]) {
          ctx.save();
          ctx.translate(lado * abre * 8, abre * 4);
          ctx.rotate(lado * abre * 0.35);
          ctx.beginPath();
          ctx.rect(lado < 0 ? -w : 0, -h * 2, w, h * 4);
          ctx.clip();
          this.shadowRect(w, h * 0.9);
          this.plank(w, h * 0.9, '#9a8763', '#4e3f28', seed, 4);
          // musgo e manchas de podre
          ctx.fillStyle = 'rgba(95, 125, 55, 0.75)';
          for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.ellipse(-w / 2 + 6 + hash(seed + i * 3) * (w - 12), (hash(seed + i) - 0.5) * h * 0.5, 3 + hash(seed + i + 5) * 3, 1.8, 0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
        // rachadura em zigue-zague no meio
        ctx.strokeStyle = '#2b2116';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -h * 0.45);
        ctx.lineTo(-3, -h * 0.15);
        ctx.lineTo(2, h * 0.05);
        ctx.lineTo(-2, h * 0.25);
        ctx.lineTo(1, h * 0.45);
        ctx.stroke();
        break;
      }
      case 'tabua-empenada': {
        const est = 1 + p.bounceT * 0.6;
        // pedra que serve de apoio (catapulta)
        ctx.fillStyle = '#6f6a62';
        ctx.beginPath(); ctx.ellipse(0, h * 0.35, 7, 4, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath(); ctx.ellipse(3, h * 0.55, w / 2, 4, 0, 0, Math.PI * 2); ctx.fill();
        // tábua curvada para cima
        const t = h * 0.6;
        ctx.beginPath();
        ctx.moveTo(-w / 2, 0);
        ctx.quadraticCurveTo(0, -h * 1.1 * est, w / 2, 0);
        ctx.lineTo(w / 2, t);
        ctx.quadraticCurveTo(0, -h * 1.1 * est + t, -w / 2, t);
        ctx.closePath();
        ctx.fillStyle = '#e0b46a';
        ctx.fill();
        ctx.strokeStyle = '#7a4f22';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        this.boostArrow(-h * 1.35 * est);
        break;
      }
      case 'tabua-solta': {
        // rolinhos embaixo + marcas de movimento
        ctx.fillStyle = '#2b1a0c';
        for (const px of [-w * 0.3, w * 0.3]) { ctx.beginPath(); ctx.arc(px, h * 0.45, 3, 0, Math.PI * 2); ctx.fill(); }
        this.shadowRect(w, h * 0.85);
        this.plank(w, h * 0.85, '#b8804a', '#5b3416', seed, 1);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1.5;
        for (const lado of [-1, 1]) {
          for (const dy of [-3, 3]) {
            ctx.beginPath();
            ctx.moveTo(lado * (w / 2 + 3), dy);
            ctx.lineTo(lado * (w / 2 + 9), dy);
            ctx.stroke();
          }
        }
        // corda amarrada
        ctx.strokeStyle = '#d8c08a';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(w * 0.32, -h * 0.42); ctx.lineTo(w * 0.32, h * 0.42); ctx.stroke();
        break;
      }
      case 'pedra':
      case 'pedra-rachada':
      case 'rocha': {
        const rx = w / 2;
        const ry = h * 1.0;
        const cores = {
          pedra: ['#cfcac0', '#5a5650', '#e9e5dc'],
          'pedra-rachada': ['#b3a998', '#4f473c', '#d2c9b8'],
          rocha: ['#a89580', '#4d4236', '#c9b8a2'],
        }[style];
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        this.stonePath(ctx, rx, ry, seed);
        ctx.save(); ctx.translate(3, 5); ctx.fill(); ctx.restore();
        this.stonePath(ctx, rx, ry, seed);
        ctx.fillStyle = cores[0];
        ctx.fill();
        ctx.strokeStyle = cores[1];
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.fillStyle = cores[2];
        ctx.beginPath(); ctx.ellipse(-rx * 0.25, -ry * 0.35, rx * 0.4, ry * 0.25, -0.2, 0, Math.PI * 2); ctx.fill();
        if (style === 'rocha') {
          ctx.fillStyle = 'rgba(95, 135, 55, 0.85)';
          ctx.beginPath(); ctx.ellipse(rx * 0.35, ry * 0.2, rx * 0.25, ry * 0.3, 0.3, 0, Math.PI * 2); ctx.fill();
        }
        if (style === 'pedra-rachada') {
          const abre = p.sinking ? Math.min(1, p.sinkT * 2) * 3 : 0;
          ctx.strokeStyle = '#2a241c';
          ctx.lineWidth = 1.6 + abre;
          ctx.beginPath();
          ctx.moveTo(-rx * 0.1, -ry * 0.9);
          ctx.lineTo(rx * 0.05, -ry * 0.3);
          ctx.lineTo(-rx * 0.15, ry * 0.2);
          ctx.lineTo(rx * 0.05, ry * 0.9);
          ctx.moveTo(rx * 0.05, -ry * 0.3);
          ctx.lineTo(rx * 0.5, -ry * 0.1);
          ctx.stroke();
          ctx.fillStyle = '#8a7f6e';
          ctx.beginPath(); ctx.arc(-rx * 0.6, ry * 0.5, 2, 0, Math.PI * 2); ctx.arc(rx * 0.7, ry * 0.4, 1.5, 0, Math.PI * 2); ctx.fill();
        }
        break;
      }
      case 'bueiro': {
        const rx = w / 2;
        const ry = h * 1.05;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath(); ctx.ellipse(3, 5, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#2e3236';
        ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#6b7178';
        ctx.beginPath(); ctx.ellipse(0, -p.bounceT * 3, rx - 3, ry - 2.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#3c4146';
        ctx.lineWidth = 1.3;
        ctx.save();
        ctx.beginPath(); ctx.ellipse(0, -p.bounceT * 3, rx - 4, ry - 3.5, 0, 0, Math.PI * 2); ctx.clip();
        for (let x = -rx; x <= rx; x += 6) { ctx.beginPath(); ctx.moveTo(x, -ry); ctx.lineTo(x + 6, ry); ctx.stroke(); }
        for (let x = -rx; x <= rx; x += 6) { ctx.beginPath(); ctx.moveTo(x + 6, -ry); ctx.lineTo(x, ry); ctx.stroke(); }
        ctx.restore();
        if (p.bounceT > 0) {
          ctx.fillStyle = `rgba(235, 240, 245, ${0.6 * p.bounceT})`;
          for (const dx of [-8, 0, 8]) { ctx.beginPath(); ctx.arc(dx, -ry - 6 * (2 - p.bounceT), 5, 0, Math.PI * 2); ctx.fill(); }
        }
        this.boostArrow(-ry - 8);
        break;
      }
      case 'pedra-rolando':
      case 'tronco-rolando': {
        const giro = p.x / 6;
        if (style === 'tronco-rolando') {
          this.drawTronco(w, h, { main: '#7a4f2a', edge: '#4a2d14', ring: '#b07a45' });
          ctx.strokeStyle = 'rgba(40, 22, 8, 0.6)';
          ctx.lineWidth = 2;
          for (let i = 0; i < 4; i++) {
            const x = -w / 2 + 8 + ((((giro * 4 + i * (w / 4)) % (w - 16)) + (w - 16)) % (w - 16));
            ctx.beginPath(); ctx.moveTo(x, -h * 0.45); ctx.lineTo(x, h * 0.45); ctx.stroke();
          }
        } else {
          const rx = w * 0.42;
          const ry = h * 1.05;
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          this.stonePath(ctx, rx, ry, seed, 10);
          ctx.save(); ctx.translate(3, 5); ctx.fill(); ctx.restore();
          ctx.save();
          ctx.rotate(Math.sin(giro * 0.5) * 0.12); // balança enquanto rola
          this.stonePath(ctx, rx, ry, seed, 10);
          ctx.fillStyle = '#d6d0c4';
          ctx.fill();
          ctx.strokeStyle = '#5a554d';
          ctx.lineWidth = 1.8;
          ctx.stroke();
          ctx.fillStyle = '#efebe3';
          ctx.beginPath(); ctx.ellipse(-rx * 0.3 + Math.sin(giro) * 4, -ry * 0.3, rx * 0.3, ry * 0.22, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#9d968a';
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc(Math.sin(giro + i * 2.1) * rx * 0.5, Math.cos(giro * 0.7 + i) * ry * 0.4, 2, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
          // poeirinha
          ctx.fillStyle = 'rgba(230, 225, 215, 0.5)';
          ctx.beginPath(); ctx.arc(-rx - 4, ry * 0.5, 3, 0, Math.PI * 2); ctx.arc(rx + 4, ry * 0.5, 3, 0, Math.PI * 2); ctx.fill();
        }
        // marcas de movimento
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 1.5;
        for (const lado of [-1, 1]) {
          ctx.beginPath(); ctx.moveTo(lado * (w / 2 + 3), -2); ctx.lineTo(lado * (w / 2 + 9), -2); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(lado * (w / 2 + 3), 3); ctx.lineTo(lado * (w / 2 + 7), 3); ctx.stroke();
        }
        break;
      }
      case 'moita-seca':
      case 'arbusto': {
        const seca = style === 'moita-seca';
        const achata = seca && p.sinking ? 1 - Math.min(0.6, p.sinkT) : 1;
        const est = seca ? 1 : 1 + p.bounceT * 0.35;
        ctx.save();
        ctx.scale(1 + (1 - achata) * 0.4, achata * est);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath(); ctx.ellipse(3, 5, w / 2, h * 0.9, 0, 0, Math.PI * 2); ctx.fill();
        const cores = seca ? ['#8f7438', '#b89a52', '#d4b86a'] : ['#24692e', '#3a9444', '#5cb85c'];
        const bolas = 7;
        for (let camada = 0; camada < 3; camada++) {
          ctx.fillStyle = cores[camada];
          for (let i = 0; i < bolas; i++) {
            const a = (i / bolas) * Math.PI * 2 + camada;
            const x = Math.cos(a) * w * 0.32 * (1 - camada * 0.3);
            const y = Math.sin(a) * h * 0.55 * (1 - camada * 0.3) - camada * 2;
            ctx.beginPath(); ctx.arc(x, y, h * (0.55 - camada * 0.1) + hash(seed + i) * 2, 0, Math.PI * 2); ctx.fill();
          }
        }
        if (seca) {
          ctx.strokeStyle = '#5b4220';
          ctx.lineWidth = 1.2;
          for (let i = 0; i < 6; i++) {
            const a = hash(seed + i * 2) * Math.PI * 2;
            ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * w * 0.5, Math.sin(a) * h * 0.9); ctx.stroke();
          }
        } else {
          ctx.fillStyle = '#e63946';
          for (let i = 0; i < 4; i++) {
            ctx.beginPath(); ctx.arc((hash(seed + i) - 0.5) * w * 0.6, (hash(seed + i + 3) - 0.5) * h * 0.8, 1.8, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();
        if (!seca) this.boostArrow(-h * 1.3 * est);
        break;
      }
      default:
        this.drawLily(w / 2, h * 0.9, this.data.platforms['vitoria-regia'].colors);
    }
  }

  drawLily(rx, ry, c) {
    const ctx = this.ctx;
    // borda levantada típica da vitória-régia
    ctx.fillStyle = c.edge;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.main;
    ctx.beginPath();
    ctx.ellipse(0, -1.5, rx - 4, ry - 3, 0, 0, Math.PI * 2);
    ctx.fill();
    // fenda
    ctx.fillStyle = c.edge;
    ctx.beginPath();
    ctx.moveTo(0, -1);
    ctx.lineTo(rx * 0.28, ry);
    ctx.lineTo(rx * 0.12, ry);
    ctx.closePath();
    ctx.fill();
    // nervuras
    ctx.strokeStyle = c.vein;
    ctx.lineWidth = 1;
    for (let i = 0; i < 6; i++) {
      const a = Math.PI + (i / 5) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(0, -1);
      ctx.lineTo(Math.cos(a) * (rx - 6), Math.sin(a) * (ry - 4));
      ctx.stroke();
    }
  }

  drawAguape(rx, ry, c, sinking) {
    const ctx = this.ctx;
    ctx.fillStyle = c.edge;
    for (const off of [-rx * 0.45, 0, rx * 0.45]) {
      ctx.beginPath();
      ctx.ellipse(off, 0, rx * 0.5, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = c.main;
    for (const off of [-rx * 0.45, 0, rx * 0.45]) {
      ctx.beginPath();
      ctx.ellipse(off, -1.5, rx * 0.44, ry - 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // florzinha lilás
    ctx.fillStyle = c.flower;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 4, -4 + Math.sin(a) * 3, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffe066';
    ctx.beginPath();
    ctx.arc(0, -4, 1.8, 0, Math.PI * 2);
    ctx.fill();
    // rachaduras (sinal de fragilidade)
    ctx.strokeStyle = sinking ? '#2d4a1c' : 'rgba(45, 74, 28, 0.7)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.7, 0);
    ctx.lineTo(-rx * 0.5, 3);
    ctx.lineTo(-rx * 0.35, -1);
    ctx.moveTo(rx * 0.4, -2);
    ctx.lineTo(rx * 0.55, 2);
    ctx.lineTo(rx * 0.72, 0);
    ctx.stroke();
  }

  drawJunco(w, h, c, bounceT) {
    const ctx = this.ctx;
    // base: tufo de juncos
    ctx.fillStyle = 'rgba(40, 90, 40, 0.9)';
    ctx.beginPath();
    ctx.ellipse(0, 2, w / 2, h * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
    const stretch = 1 + bounceT * 0.5;
    ctx.strokeStyle = c.edge;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 7, 2);
      ctx.quadraticCurveTo(i * 9, -h * 0.8 * stretch, i * 5, -h * 1.3 * stretch);
      ctx.stroke();
    }
    // pontas marrons (taboa)
    ctx.fillStyle = c.tip;
    for (const i of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(i * 5, -h * 1.3 * stretch, 3, 6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // mola de fibra dourada indicando impulso
    ctx.strokeStyle = c.main;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const x = -w / 2 + 6 + (i / 12) * (w - 12);
      const y = -2 + (i % 2 === 0 ? -3 : 3) * (1 - bounceT * 0.5);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // seta
    ctx.fillStyle = '#ffe066';
    ctx.beginPath();
    ctx.moveTo(0, -h * 0.6);
    ctx.lineTo(5, -h * 0.25);
    ctx.lineTo(-5, -h * 0.25);
    ctx.closePath();
    ctx.fill();
  }

  drawTronco(w, h, c) {
    const ctx = this.ctx;
    const r = h / 2;
    ctx.fillStyle = c.edge;
    this.roundRect(-w / 2, -r, w, h, r);
    ctx.fill();
    ctx.fillStyle = c.main;
    this.roundRect(-w / 2 + 2, -r + 1, w - 6, h - 5, r - 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60, 35, 15, 0.6)';
    ctx.lineWidth = 1.2;
    for (const yy of [-r * 0.35, r * 0.2]) {
      ctx.beginPath();
      ctx.moveTo(-w / 2 + 10, yy);
      ctx.lineTo(w / 2 - 14, yy);
      ctx.stroke();
    }
    // anéis na ponta
    ctx.fillStyle = c.ring;
    ctx.beginPath();
    ctx.ellipse(w / 2 - 4, 0, 4, r - 1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = c.edge;
    ctx.beginPath();
    ctx.ellipse(w / 2 - 4, 0, 2, r - 4, 0, 0, Math.PI * 2);
    ctx.stroke();
    // galhinho com folha
    ctx.strokeStyle = c.edge;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-w * 0.2, -r);
    ctx.lineTo(-w * 0.26, -r - 7);
    ctx.stroke();
    ctx.fillStyle = '#3fa34d';
    ctx.beginPath();
    ctx.ellipse(-w * 0.28, -r - 9, 4, 2.5, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  roundRect(x, y, w, h, r) {
    const ctx = this.ctx;
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  /* ---------- Itens ---------- */

  drawItemInWorld(it) {
    const ctx = this.ctx;
    const bob = this.reducedMotion ? 0 : Math.sin(it.t * 3) * 4;
    ctx.save();
    ctx.translate(it.x, it.y + bob);
    // halo
    const pulse = 1 + (this.reducedMotion ? 0 : Math.sin(it.t * 5) * 0.08);
    ctx.fillStyle = 'rgba(255, 224, 102, 0.28)';
    ctx.beginPath();
    ctx.arc(0, 0, it.r * 1.35 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff8e7';
    ctx.strokeStyle = '#c98a00';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, it.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    this.drawItemIcon(ctx, it.item, it.r * 0.8);
    ctx.restore();
  }

  /** Desenha o ícone de um item centrado em (0,0) com "raio" s. */
  drawItemIcon(ctx, item, s) {
    const sprite = this.sprites.get(`item:${item.id}`);
    if (sprite) {
      ctx.drawImage(sprite, -s, -s, s * 2, s * 2);
      return;
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    switch (item.icon) {
      case 'chapeu': {
        ctx.fillStyle = '#7b4a21';
        ctx.beginPath();
        ctx.ellipse(0, s * 0.25, s, s * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#5b3416';
        this.roundRectOn(ctx, -s * 0.5, -s * 0.55, s, s * 0.8, s * 0.2);
        ctx.fill();
        ctx.fillStyle = '#d62839';
        ctx.fillRect(-s * 0.5, s * 0.02, s, s * 0.14);
        break;
      }
      case 'viola': {
        ctx.fillStyle = '#b86b2e';
        ctx.beginPath();
        ctx.ellipse(-s * 0.1, s * 0.35, s * 0.45, s * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(-s * 0.1, -s * 0.1, s * 0.32, s * 0.35, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#3b2412';
        ctx.fillRect(-s * 0.18, -s * 0.95, s * 0.16, s * 0.8);
        ctx.beginPath();
        ctx.arc(-s * 0.1, s * 0.2, s * 0.12, 0, Math.PI * 2);
        ctx.fill();
        // arco
        ctx.strokeStyle = '#3b2412';
        ctx.lineWidth = s * 0.08;
        ctx.beginPath();
        ctx.moveTo(s * 0.9, -s * 0.8);
        ctx.lineTo(-s * 0.6, s * 0.75);
        ctx.stroke();
        break;
      }
      case 'apito': {
        ctx.fillStyle = '#9aa5ad';
        this.roundRectOn(ctx, -s * 0.85, -s * 0.25, s * 1.3, s * 0.5, s * 0.15);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(s * 0.35, s * 0.1, s * 0.45, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2c3338';
        ctx.beginPath();
        ctx.arc(s * 0.35, s * 0.1, s * 0.18, 0, Math.PI * 2);
        ctx.fill();
        // vapor
        ctx.strokeStyle = '#5f6b73';
        ctx.lineWidth = s * 0.1;
        ctx.beginPath();
        ctx.arc(-s * 0.5, -s * 0.6, s * 0.18, Math.PI, Math.PI * 2);
        ctx.arc(-s * 0.15, -s * 0.6, s * 0.18, Math.PI, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'livro': {
        ctx.fillStyle = '#1f5d8a';
        this.roundRectOn(ctx, -s * 0.75, -s * 0.85, s * 1.5, s * 1.7, s * 0.12);
        ctx.fill();
        ctx.fillStyle = '#fff8e7';
        ctx.fillRect(-s * 0.55, -s * 0.85, s * 1.25, s * 0.18);
        ctx.fillStyle = '#f2b632';
        ctx.fillRect(-s * 0.45, -s * 0.35, s * 0.9, s * 0.14);
        ctx.fillRect(-s * 0.45, -s * 0.1, s * 0.6, s * 0.12);
        ctx.fillStyle = '#123a57';
        ctx.fillRect(-s * 0.75, -s * 0.85, s * 0.16, s * 1.7);
        break;
      }
      case 'pinhao': {
        ctx.fillStyle = '#8b3a1f';
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.quadraticCurveTo(s * 0.7, -s * 0.2, s * 0.35, s * 0.8);
        ctx.quadraticCurveTo(0, s * 1.0, -s * 0.35, s * 0.8);
        ctx.quadraticCurveTo(-s * 0.7, -s * 0.2, 0, -s);
        ctx.fill();
        ctx.fillStyle = '#f1d9a6';
        ctx.beginPath();
        ctx.ellipse(0, s * 0.6, s * 0.25, s * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'leite': {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#7aa7c7';
        ctx.lineWidth = s * 0.08;
        ctx.beginPath();
        ctx.moveTo(-s * 0.2, -s * 0.9);
        ctx.lineTo(s * 0.2, -s * 0.9);
        ctx.lineTo(s * 0.2, -s * 0.5);
        ctx.quadraticCurveTo(s * 0.55, -s * 0.3, s * 0.55, s * 0.1);
        ctx.lineTo(s * 0.55, s * 0.9);
        ctx.lineTo(-s * 0.55, s * 0.9);
        ctx.lineTo(-s * 0.55, s * 0.1);
        ctx.quadraticCurveTo(-s * 0.55, -s * 0.3, -s * 0.2, -s * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1f5d8a';
        ctx.fillRect(-s * 0.55, s * 0.15, s * 1.1, s * 0.35);
        ctx.fillStyle = '#d62839';
        ctx.fillRect(-s * 0.22, -s * 1.0, s * 0.44, s * 0.18);
        break;
      }
      case 'moinho': {
        ctx.fillStyle = '#8a5a30';
        ctx.beginPath();
        ctx.moveTo(-s * 0.4, s * 0.95);
        ctx.lineTo(-s * 0.22, -s * 0.2);
        ctx.lineTo(s * 0.22, -s * 0.2);
        ctx.lineTo(s * 0.4, s * 0.95);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#4a2d14';
        ctx.beginPath();
        ctx.moveTo(-s * 0.3, -s * 0.2);
        ctx.lineTo(0, -s * 0.45);
        ctx.lineTo(s * 0.3, -s * 0.2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#2c3338';
        ctx.lineWidth = s * 0.12;
        const rot = this.time * 1.5;
        for (let i = 0; i < 4; i++) {
          const a = rot + (i * Math.PI) / 2;
          ctx.beginPath();
          ctx.moveTo(0, -s * 0.25);
          ctx.lineTo(Math.cos(a) * s * 0.85, -s * 0.25 + Math.sin(a) * s * 0.85);
          ctx.stroke();
        }
        break;
      }
      case 'pena': {
        ctx.fillStyle = '#1e56c8';
        ctx.beginPath();
        ctx.moveTo(-s * 0.6, s * 0.9);
        ctx.quadraticCurveTo(-s * 0.6, -s * 0.4, s * 0.6, -s * 0.95);
        ctx.quadraticCurveTo(s * 0.5, s * 0.2, -s * 0.6, s * 0.9);
        ctx.fill();
        ctx.strokeStyle = '#0b1d4a';
        ctx.lineWidth = s * 0.07;
        ctx.beginPath();
        ctx.moveTo(-s * 0.7, s * 1.0);
        ctx.quadraticCurveTo(-s * 0.1, s * 0.1, s * 0.55, -s * 0.9);
        ctx.stroke();
        break;
      }
      case 'mapa': {
        ctx.fillStyle = '#efe3c2';
        ctx.beginPath();
        ctx.moveTo(-s * 0.9, -s * 0.6);
        ctx.lineTo(-s * 0.3, -s * 0.8);
        ctx.lineTo(s * 0.3, -s * 0.6);
        ctx.lineTo(s * 0.9, -s * 0.8);
        ctx.lineTo(s * 0.9, s * 0.6);
        ctx.lineTo(s * 0.3, s * 0.8);
        ctx.lineTo(-s * 0.3, s * 0.6);
        ctx.lineTo(-s * 0.9, s * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#1d7a82';
        ctx.lineWidth = s * 0.14;
        ctx.beginPath();
        ctx.moveTo(-s * 0.7, s * 0.5);
        ctx.quadraticCurveTo(-s * 0.1, -s * 0.1, s * 0.1, s * 0.2);
        ctx.quadraticCurveTo(s * 0.4, s * 0.4, s * 0.7, -s * 0.5);
        ctx.stroke();
        ctx.fillStyle = '#d62839';
        ctx.beginPath();
        ctx.arc(s * 0.6, -s * 0.45, s * 0.14, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      default: {
        ctx.fillStyle = '#f2b632';
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? s : s * 0.45;
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  roundRectOn(ctx, x, y, w, h, r) {
    const prev = this.ctx;
    this.ctx = ctx;
    this.roundRect(x, y, w, h, r);
    this.ctx = prev;
  }

  /* ---------- Personagens ---------- */

  drawPlayer(pl, character) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(pl.x, pl.y);
    this.drawCharacterBody(ctx, character, {
      facing: pl.facing,
      squash: pl.squash,
      rising: pl.vy < 0,
      lookX: Math.max(-1, Math.min(1, pl.vx / 300)),
      time: this.time,
    });
    ctx.restore();

    // "Fantasma" do outro lado quando atravessa a borda
    if (pl.x < PLAYER_W / 2 || pl.x > WORLD_WIDTH - PLAYER_W / 2) {
      ctx.save();
      ctx.translate(pl.x < WORLD_WIDTH / 2 ? pl.x + WORLD_WIDTH : pl.x - WORLD_WIDTH, pl.y);
      this.drawCharacterBody(ctx, character, { facing: pl.facing, squash: pl.squash, rising: pl.vy < 0, lookX: 0, time: this.time });
      ctx.restore();
    }
  }

  /**
   * Desenha o personagem com os pés em (0,0). Usa sprite .webp se disponível.
   */
  drawCharacterBody(ctx, character, { facing = 1, squash = 0, rising = false, lookX = 0, time = 0 } = {}) {
    const sx = 1 + squash * 0.22;
    const sy = 1 - squash * 0.25;
    ctx.save();
    ctx.scale(sx * (facing < 0 ? -1 : 1), sy);

    const sprite = this.sprites.get(`char:${character.id}`);
    if (sprite) {
      const size = this.data.spriteSize || 56;
      ctx.drawImage(sprite, -size / 2, -size, size, size);
      ctx.restore();
      return;
    }

    const v = character.visual || {};
    if (v.shape === 'capivara') this.drawCapy(ctx, v, rising, lookX * facing);
    else this.drawFrog(ctx, v, rising, lookX * facing, time);
    ctx.restore();
  }

  drawFrog(ctx, v, rising, look, time) {
    const body = v.body || '#3fae5a';
    const belly = v.belly || '#d9f2b4';
    const accent = v.accent || '#d62839';
    const H = PLAYER_H;

    // capa (atrás do corpo)
    if (v.accessory === 'capa') {
      const flap = Math.sin(time * 10) * 3;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(-12, -H * 0.62);
      ctx.lineTo(12, -H * 0.62);
      ctx.lineTo(20 + flap, -4);
      ctx.lineTo(-20 - flap, -4);
      ctx.closePath();
      ctx.fill();
    }

    // pernas
    ctx.fillStyle = body;
    if (rising) {
      ctx.beginPath();
      ctx.ellipse(-9, -2, 5, 9, 0.2, 0, Math.PI * 2);
      ctx.ellipse(9, -2, 5, 9, -0.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(-14, -6, 9, 6, 0.4, 0, Math.PI * 2);
      ctx.ellipse(14, -6, 9, 6, -0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = belly;
    ctx.beginPath();
    ctx.ellipse(-12, -1, 6, 2.5, 0, 0, Math.PI * 2);
    ctx.ellipse(12, -1, 6, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // corpo
    ctx.fillStyle = body;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(0, -H * 0.42, 17, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = belly;
    ctx.beginPath();
    ctx.ellipse(0, -H * 0.34, 11, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    if (v.accessory === 'capa') {
      // emblema de estrela
      ctx.fillStyle = accent;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 5 : 2.2;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        ctx.lineTo(Math.cos(a) * r, -H * 0.34 + Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
    }

    // olhos
    const eyeY = -H * 0.72;
    for (const ex of [-8, 8]) {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(ex, eyeY, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ex, eyeY, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#111';
      ctx.beginPath();
      ctx.arc(ex + 1.5 + look * 1.5, eyeY + (rising ? -1 : 1), 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // boca
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, -H * 0.5, 6, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    this.drawAccessory(ctx, v, eyeY, accent);
  }

  drawAccessory(ctx, v, eyeY, accent) {
    switch (v.accessory) {
      case 'bandana': {
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.moveTo(-16, eyeY + 4);
        ctx.quadraticCurveTo(0, eyeY - 2, 16, eyeY + 4);
        ctx.lineTo(16, eyeY + 8);
        ctx.quadraticCurveTo(0, eyeY + 3, -16, eyeY + 8);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-16, eyeY + 5);
        ctx.lineTo(-24, eyeY + 2);
        ctx.lineTo(-22, eyeY + 10);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'chapeu-palha': {
        ctx.fillStyle = accent;
        ctx.strokeStyle = '#9c7a2e';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(0, eyeY - 6, 24, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(0, eyeY - 11, 12, 8, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#7b4a21';
        ctx.fillRect(-12, eyeY - 9, 24, 3);
        // bigode
        ctx.fillStyle = '#e8e2d0';
        ctx.beginPath();
        ctx.ellipse(-5, -PLAYER_H * 0.55, 6, 2.5, 0.3, 0, Math.PI * 2);
        ctx.ellipse(5, -PLAYER_H * 0.55, 6, 2.5, -0.3, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'oculos': {
        ctx.strokeStyle = '#1b1b1b';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(-8, eyeY, 6, 0, Math.PI * 2);
        ctx.moveTo(14, eyeY);
        ctx.arc(8, eyeY, 6, 0, Math.PI * 2);
        ctx.moveTo(-2, eyeY);
        ctx.lineTo(2, eyeY);
        ctx.stroke();
        // barba branca
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.moveTo(-9, -PLAYER_H * 0.5);
        ctx.quadraticCurveTo(0, -PLAYER_H * 0.18, 9, -PLAYER_H * 0.5);
        ctx.quadraticCurveTo(0, -PLAYER_H * 0.42, -9, -PLAYER_H * 0.5);
        ctx.fill();
        break;
      }
      case 'fedora': {
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.ellipse(0, eyeY - 6, 20, 4.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-11, eyeY - 6);
        ctx.lineTo(-9, eyeY - 17);
        ctx.quadraticCurveTo(0, eyeY - 13, 9, eyeY - 17);
        ctx.lineTo(11, eyeY - 6);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#2b1a0c';
        ctx.fillRect(-11, eyeY - 9, 22, 3);
        // alça da bolsa
        ctx.strokeStyle = '#5b3416';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-13, -PLAYER_H * 0.6);
        ctx.lineTo(12, -PLAYER_H * 0.2);
        ctx.stroke();
        break;
      }
      default: break;
    }
  }

  drawCapy(ctx, v, rising, look) {
    const body = v.body || '#9c6b3f';
    const belly = v.belly || '#c89a6a';
    const dark = v.accent || '#4a2f1a';
    const H = PLAYER_H;
    // patas
    ctx.fillStyle = dark;
    const legY = rising ? -2 : -5;
    for (const lx of [-12, -4, 6, 13]) ctx.fillRect(lx - 2.5, legY - 4, 5, 9);
    // corpo (barril)
    ctx.fillStyle = body;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.5;
    this.roundRectOn(ctx, -19, -H * 0.62, 34, H * 0.5, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = belly;
    this.roundRectOn(ctx, -14, -H * 0.3, 24, H * 0.14, 5);
    ctx.fill();
    // cabeça (focinho quadrado típico)
    ctx.fillStyle = body;
    this.roundRectOn(ctx, 6, -H * 0.92, 18, 20, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = dark;
    this.roundRectOn(ctx, 18, -H * 0.84, 7, 9, 3);
    ctx.fill();
    // orelha
    ctx.beginPath();
    ctx.ellipse(9, -H * 0.93, 3, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // olho
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(15 + look, -H * 0.8, 2, 0, Math.PI * 2);
    ctx.fill();
    // laranjinha na cabeça (meme carinhoso das capivaras)
    ctx.fillStyle = '#f28c28';
    ctx.beginPath();
    ctx.arc(13, -H * 0.98 - 3, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2f7d32';
    ctx.fillRect(12.5, -H * 0.98 - 9, 2, 3);
  }

  /** Desenha uma prévia do personagem num canvas avulso (tela de seleção). */
  drawCharacterPreview(canvas, character) {
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = canvas.clientWidth || 72;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(29, 122, 130, 0.5)';
    ctx.beginPath();
    ctx.ellipse(size / 2, size * 0.84, size * 0.38, size * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.translate(size / 2, size * 0.86);
    const k = size / 64;
    ctx.scale(k, k);
    this.drawCharacterBody(ctx, character, { time: 0 });
  }

  /** Desenha o ícone de um item num canvas avulso (Álbum). */
  drawItemPreview(canvas, item) {
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = canvas.clientWidth || 56;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.translate(size / 2, size / 2);
    ctx.fillStyle = '#fff8e7';
    ctx.strokeStyle = '#c98a00';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, size / 2 - 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    this.drawItemIcon(ctx, item, size * 0.3);
  }
}
