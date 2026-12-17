import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

/** Normalized image-space landmarks (x, y in 0..1 of the unmirrored frame; z relative to wrist). */
export interface RawHand {
  label: string;
  score: number;
  lm: Landmark[];
}

export interface Tracker {
  /** Returns the hands in the current video frame (cached if the frame hasn't changed). */
  detect(video: HTMLVideoElement | null, nowMs: number): RawHand[];
  readonly delegate: 'GPU' | 'CPU';
}

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export async function createTracker(): Promise<Tracker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
  const make = (delegate: 'GPU' | 'CPU') =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

  let landmarker: HandLandmarker;
  let delegate: 'GPU' | 'CPU' = 'GPU';
  try {
    landmarker = await make('GPU');
  } catch {
    delegate = 'CPU';
    landmarker = await make('CPU');
  }

  let lastVideoTime = -1;
  let cached: RawHand[] = [];

  return {
    delegate,
    detect(video, nowMs) {
      if (!video || video.readyState < 2 || video.currentTime === lastVideoTime) return cached;
      lastVideoTime = video.currentTime;
      const res = landmarker.detectForVideo(video, nowMs);
      cached = res.landmarks.map((lm, i) => ({
        label: res.handedness[i]?.[0]?.categoryName ?? 'Hand',
        score: res.handedness[i]?.[0]?.score ?? 0,
        lm: lm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      }));
      return cached;
    },
  };
}
