declare module "soundtouchjs" {
  export interface SampleSource {
    extract(target: Float32Array, numFrames?: number, position?: number): number;
  }

  export class SoundTouch {
    constructor();
    tempo: number;
    rate: number;
    pitch: number;
    pitchOctaves: number;
    pitchSemitones: number;
    clear(): void;
    process(): void;
  }

  export class SimpleFilter {
    constructor(sourceSound: SampleSource, pipe: SoundTouch, callback?: () => void);
    sourcePosition: number;
    position: number;
    extract(target: Float32Array, numFrames?: number): number;
    clear(): void;
    onEnd(): void;
  }
}
