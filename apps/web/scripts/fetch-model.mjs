// 下載去背模型到 public/models，讓網頁不必連到外部主機。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const URL_ =
  'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite';
const SHA256 = 'e24338a717c1b7ad8d159666677ef400babb7f33b8ad60c4d96db4ecf694cd25';
const dir = fileURLToPath(new URL('../public/models/', import.meta.url));
const file = `${dir}magic_touch.tflite`;
const hash = (b) => createHash('sha256').update(b).digest('hex');

if (!existsSync(file) || hash(readFileSync(file)) !== SHA256) {
  const res = await fetch(URL_);
  if (!res.ok) throw new Error(`模型下載失敗：HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (hash(bytes) !== SHA256) throw new Error('模型內容與預期不符');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, bytes);
}
