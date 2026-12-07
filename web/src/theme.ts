import { useEffect, useState } from 'react';

/** Escolha da pessoa: seguir o sistema, ou fixar claro ou escuro. Fica no navegador (vale por dispositivo). */
export type ThemeChoice = 'auto' | 'light' | 'dark';

export const THEME_KEY = 'framer-theme';
export const THEME_LABEL: Record<ThemeChoice, string> = { auto: 'Automático (segue o sistema)', light: 'Claro', dark: 'Escuro' };

const listeners = new Set<() => void>();

export function getThemeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'auto') return v;
  } catch {
    // sem armazenamento: segue o sistema
  }
  return 'auto';
}

/** Tema que está valendo agora (a escolha "auto" é resolvida pelo sistema operacional). */
export function resolveTheme(choice: ThemeChoice = getThemeChoice()): 'light' | 'dark' {
  if (choice !== 'auto') return choice;
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(): void {
  document.documentElement.dataset.theme = resolveTheme();
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // sem armazenamento: vale só até recarregar
  }
  applyTheme();
  listeners.forEach((l) => l());
}

/** Aplica o tema salvo e acompanha mudanças do sistema (no modo automático). Chamar uma vez ao iniciar. */
export function initTheme(): void {
  applyTheme();
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => getThemeChoice() === 'auto' && applyTheme());
}

export function useTheme(): { choice: ThemeChoice; theme: 'light' | 'dark'; setChoice(c: ThemeChoice): void; toggle(): void } {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  const choice = getThemeChoice();
  const theme = resolveTheme(choice);
  return { choice, theme, setChoice: setThemeChoice, toggle: () => setThemeChoice(theme === 'dark' ? 'light' : 'dark') };
}
