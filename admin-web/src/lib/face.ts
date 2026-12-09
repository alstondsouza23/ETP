/**
 * Face embeddings computed in the browser on the shelter laptop with
 * @vladmandic/face-api (face-api.js). Only the 128-number descriptor is sent to
 * the server; photos never leave this machine. The library (~1 MB) is loaded
 * lazily the first time a page needs it.
 */
type FaceApi = typeof import('@vladmandic/face-api')

let lib: Promise<FaceApi> | null = null

export function loadFaceApi(): Promise<FaceApi> {
  lib ??= (async () => {
    const faceapi = await import('@vladmandic/face-api')
    // tf.ready() exists at runtime but is missing from face-api's bundled typings.
    await (faceapi.tf as unknown as { ready: () => Promise<void> }).ready()
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri('/models'),
      faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
    ])
    return faceapi
  })()
  lib.catch(() => {
    lib = null
  })
  return lib
}

export interface FaceResult {
  descriptor: number[]
  score: number
}

export async function computeDescriptor(input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement): Promise<FaceResult | null> {
  const faceapi = await loadFaceApi()
  const det = await faceapi
    .detectSingleFace(input, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }))
    .withFaceLandmarks()
    .withFaceDescriptor()
  if (!det) return null
  return { descriptor: Array.from(det.descriptor), score: det.detection.score }
}

export function fileToImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not read the image'))
    img.src = url
  })
}
