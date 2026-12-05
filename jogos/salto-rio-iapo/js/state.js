/**
 * state.js — Máquina de estados do jogo, pontuação, recorde e desbloqueios.
 * Persistência em localStorage (falha de forma silenciosa em modo privado).
 */

export const STATES = Object.freeze({
  LOADING: 'loading',
  MENU: 'menu',
  SELECT: 'select',
  ALBUM: 'album',
  PLAYING: 'playing',
  PAUSED: 'paused',
  GAME_OVER: 'gameover',
});

const TRANSITIONS = {
  [STATES.LOADING]: [STATES.MENU],
  [STATES.MENU]: [STATES.SELECT, STATES.ALBUM, STATES.PLAYING],
  [STATES.SELECT]: [STATES.MENU, STATES.PLAYING],
  [STATES.ALBUM]: [STATES.MENU],
  [STATES.PLAYING]: [STATES.PAUSED, STATES.GAME_OVER, STATES.MENU],
  [STATES.PAUSED]: [STATES.PLAYING, STATES.MENU],
  [STATES.GAME_OVER]: [STATES.PLAYING, STATES.MENU, STATES.SELECT, STATES.ALBUM],
};

const STORAGE_KEY = 'salto-rio-iapo:save:v1';

const DEFAULT_SAVE = {
  best: 0,
  album: [],
  selected: null,
  muted: false,
  runs: 0,
  phasesDone: 0, // quantas fases já foram concluídas (melhor marca)
};

function loadSave() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SAVE };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SAVE,
      ...parsed,
      album: Array.isArray(parsed.album) ? parsed.album : [],
    };
  } catch {
    return { ...DEFAULT_SAVE };
  }
}

export class GameState {
  constructor(data) {
    this.data = data;
    this.current = STATES.LOADING;
    this.listeners = new Set();
    this.save = loadSave();

    // Dados da partida atual
    this.score = 0;
    this.runItems = 0;
    this.isNewRecord = false;

    // Saves antigos (antes das fases): o recorde já diz quais fases foram concluídas
    const pelasFases = (data.phases || []).filter((f) => this.save.best >= (f.to ?? Infinity)).length;
    if (pelasFases > (this.save.phasesDone || 0)) this.save.phasesDone = pelasFases;

    // Garante um personagem válido e liberado selecionado
    const valid = data.characters.find((c) => c.id === this.save.selected && this.isUnlocked(c));
    this.save.selected = (valid || data.characters.find((c) => this.isUnlocked(c)) || data.characters[0]).id;
  }

  /* ---------- Máquina de estados ---------- */

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  is(state) {
    return this.current === state;
  }

  canGo(to) {
    return (TRANSITIONS[this.current] || []).includes(to);
  }

  go(to) {
    if (to === this.current) return true;
    if (!this.canGo(to)) {
      console.warn(`[state] transição inválida: ${this.current} → ${to}`);
      return false;
    }
    const from = this.current;
    this.current = to;
    this.listeners.forEach((fn) => fn(to, from));
    return true;
  }

  /* ---------- Partida ---------- */

  startRun() {
    this.score = 0;
    this.runItems = 0;
    this.isNewRecord = false;
    // Reiniciar a partir da pausa/fim também passa por aqui
    if (this.current === STATES.PLAYING) {
      this.listeners.forEach((fn) => fn(STATES.PLAYING, STATES.PLAYING));
      return true;
    }
    return this.go(STATES.PLAYING);
  }

  setScore(value) {
    this.score = Math.max(0, Math.floor(value));
  }

  /** Encerra a partida; retorna personagens desbloqueados por recorde. */
  endRun() {
    const before = this.unlockedIds();
    this.save.runs += 1;
    if (this.score > this.save.best) {
      this.save.best = this.score;
      this.isNewRecord = true;
    }
    this.persist();
    this.go(STATES.GAME_OVER);
    return this.newlyUnlocked(before);
  }

  get best() {
    return this.save.best;
  }

  /* ---------- Fases ---------- */

  /** Registra a fase n (1, 2, 3...) como concluída. Retorna personagens liberados. */
  completePhase(n) {
    if (n <= this.save.phasesDone) return [];
    const before = this.unlockedIds();
    this.save.phasesDone = n;
    this.persist();
    return this.newlyUnlocked(before);
  }

  get phasesDone() {
    return this.save.phasesDone;
  }

  /* ---------- Álbum ---------- */

  /** Registra item coletado. Retorna { isNew, unlocked: [personagens] }. */
  collect(itemId) {
    this.runItems += 1;
    if (this.save.album.includes(itemId)) return { isNew: false, unlocked: [] };
    const before = this.unlockedIds();
    this.save.album.push(itemId);
    this.persist();
    return { isNew: true, unlocked: this.newlyUnlocked(before) };
  }

  hasItem(itemId) {
    return this.save.album.includes(itemId);
  }

  get albumCount() {
    return this.save.album.length;
  }

  /* ---------- Personagens e desbloqueios ---------- */

  isUnlocked(character) {
    const rule = character.unlock || { type: 'free' };
    switch (rule.type) {
      case 'best': return this.save.best >= rule.value;
      case 'album': return this.save.album.length >= rule.value;
      case 'runs': return this.save.runs >= rule.value;
      case 'phase': return this.save.phasesDone >= rule.value;
      default: return true;
    }
  }

  unlockText(character) {
    const rule = character.unlock || { type: 'free' };
    switch (rule.type) {
      case 'best': return `Faça ${rule.value} pontos`;
      case 'album': return `Colete ${rule.value} itens no Álbum`;
      case 'runs': return `Jogue ${rule.value} partidas`;
      case 'phase': {
        const ph = (this.data.phases || [])[rule.value - 1];
        return `Conclua a fase ${rule.value}${ph ? ` (${ph.name})` : ''}`;
      }
      default: return '';
    }
  }

  unlockedIds() {
    return new Set(this.data.characters.filter((c) => this.isUnlocked(c)).map((c) => c.id));
  }

  newlyUnlocked(beforeSet) {
    return this.data.characters.filter((c) => !beforeSet.has(c.id) && this.isUnlocked(c));
  }

  get selectedCharacter() {
    return this.data.characters.find((c) => c.id === this.save.selected) || this.data.characters[0];
  }

  selectCharacter(id) {
    const ch = this.data.characters.find((c) => c.id === id);
    if (!ch || !this.isUnlocked(ch)) return false;
    this.save.selected = id;
    this.persist();
    return true;
  }

  /* ---------- Preferências ---------- */

  get muted() {
    return this.save.muted;
  }

  setMuted(value) {
    this.save.muted = !!value;
    this.persist();
  }

  persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.save));
    } catch {
      /* armazenamento indisponível: segue sem salvar */
    }
  }
}
