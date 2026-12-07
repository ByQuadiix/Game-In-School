<script lang="ts">
  import { onMount } from 'svelte';
  import {
    hasWebGL2,
    IsoScene,
    type Pick,
    type Quality,
    type SceneStats,
  } from '../render/iso-scene.ts';

  let {
    interactive = false,
    shiftX = 0,
    width = 8,
    depth = 6,
    quality = 'medium',
    variant = 'garage',
    onpick,
    onready,
    onstats,
    onviewchange,
  }: {
    interactive?: boolean;
    shiftX?: number;
    width?: number;
    depth?: number;
    quality?: Quality;
    variant?: 'garage' | 'colocation' | 'hall';
    onpick?: (pick: Pick) => void;
    onready?: (scene: IsoScene | null) => void;
    onstats?: (stats: SceneStats) => void;
    onviewchange?: () => void;
  } = $props();

  let container: HTMLDivElement;

  onMount(() => {
    if (!hasWebGL2()) {
      onready?.(null);
      return;
    }
    const scene = new IsoScene(container, {
      width,
      depth,
      quality,
      variant,
      ...(onpick && { onPick: onpick }),
      interactive,
      shiftX,
      ...(onstats && { onStats: onstats }),
      ...(onviewchange && { onViewChange: onviewchange }),
    });
    onready?.(scene);
    return () => scene.dispose();
  });
</script>

<div class="scene" bind:this={container} aria-hidden={!interactive}></div>

<style>
  .scene {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
</style>
