import { z } from 'zod';

/** Intervalos de salvamento automático oferecidos na interface, em minutos (0 = desligado). */
export const AUTOSAVE_OPTIONS = [0, 1, 2, 5, 10, 15] as const;

export const preferencesSchema = z.object({
  /** Minutos entre salvamentos automáticos no editor; 0 desliga. */
  autosaveMinutes: z.number().int().min(0).max(60),
});

export type UserPreferences = z.infer<typeof preferencesSchema>;

/** Padrão de quem nunca mexeu nas preferências: salvar a cada 1 minuto. */
export const DEFAULT_PREFERENCES: UserPreferences = { autosaveMinutes: 1 };

/** Lê preferências guardadas (possivelmente antigas ou incompletas) e completa com o padrão. */
export function normalizePreferences(raw: unknown): UserPreferences {
  const parsed = preferencesSchema.partial().safeParse(raw ?? {});
  const value = parsed.success ? parsed.data : {};
  return { ...DEFAULT_PREFERENCES, ...value };
}
