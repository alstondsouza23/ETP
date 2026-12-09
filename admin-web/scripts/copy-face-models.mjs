// Copies the face-api.js model weights needed for detection + 128-d embeddings
// into public/models so the shelter laptop can compute embeddings locally.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'node_modules', '@vladmandic', 'face-api', 'model')
const dest = join(root, 'public', 'models')
const files = [
  'ssd_mobilenetv1_model-weights_manifest.json',
  'ssd_mobilenetv1_model.bin',
  'face_landmark_68_model-weights_manifest.json',
  'face_landmark_68_model.bin',
  'face_recognition_model-weights_manifest.json',
  'face_recognition_model.bin',
]
if (!existsSync(src)) {
  console.warn('[face-models] @vladmandic/face-api not installed; skipping')
  process.exit(0)
}
mkdirSync(dest, { recursive: true })
for (const f of files) copyFileSync(join(src, f), join(dest, f))
console.log(`[face-models] copied ${files.length} files to public/models`)
