import type { Quality } from '../render/iso-scene.ts';

const KEY = 'kif-settings';

/** Graphics settings, saved in this browser (CONCEPT 2.3 rule 8: quality levels). */
class Settings {
  /** Default "Mittel" (docs/MINDESTSYSTEM.md). */
  quality = $state<Quality>('medium');
  animations = $state(true);

  constructor() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<{
        quality: Quality;
        animations: boolean;
      }>;
      if (raw.quality && ['low', 'medium', 'high'].includes(raw.quality))
        this.quality = raw.quality;
      if (typeof raw.animations === 'boolean') this.animations = raw.animations;
    } catch {
      // ignore broken storage
    }
  }

  save(): void {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({ quality: this.quality, animations: this.animations }),
      );
    } catch {
      // private mode etc.
    }
  }
}

export const settings = new Settings();
