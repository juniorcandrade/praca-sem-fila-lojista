const KEY = "praca-sem-fila-lojista-sessao";

export function loadLojistaSessao() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function saveLojistaSessao(sessao) {
  try {
    localStorage.setItem(KEY, JSON.stringify(sessao));
  } catch (e) {}
}

export function clearLojistaSessao() {
  try {
    localStorage.removeItem(KEY);
  } catch (e) {}
}
