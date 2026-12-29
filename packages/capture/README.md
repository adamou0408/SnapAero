# @snapaero/capture

照片進來，`Silhouette` 出去：拍照或選圖、點一下去背、拉正、定比例。

```tsx
import { CaptureFlow } from '@snapaero/capture/react';

<CaptureFlow mode="object" onComplete={(silhouette) => { /* 收到後負責 revoke sourceImage.uri */ }} />
```

- `mode="object"`：側面照，用接地線拉水平，可選四角校正，由已知長度定比例。
- `mode="facade"`：建築外牆，先四角校正，再由輸入的高度定比例。
- 父層要有固定高度。顏色用 `--sac-*` CSS 變數調整。
- 不需要畫面時，從 `@snapaero/capture` 取用純函式與 `MediaPipeSegmenter`。

## 開發

```
pnpm demo        # 獨立試用頁，網址加 ?mode=facade 切換外牆模式
pnpm test        # 幾何與遮罩的單元測試
pnpm e2e         # 模擬 iPhone 走完整流程，截圖在 .shots/（需要 Playwright 與 Chromium）
```

## 要知道的事

- 去背模型（6.2 MB）第一次使用時從 Google 儲存空間下載，之後存在瀏覽器快取。照片不會離開裝置。
- `@mediapipe/tasks-vision` 固定在 0.10.35。1.5.0 換了模型與 API，在我們的雲端測試機上 CPU 每點一下約 7 秒（舊模型約 0.3 秒），而且會把使用統計傳給 Google，需要取得使用者同意。
- 建置工具必須支援 `new Worker(new URL(...), { type: 'module' })` 與 `?url` 匯入。Vite 需設定 `worker.format = 'es'`，並把 `@mediapipe/tasks-vision` 排除在 `optimizeDeps` 之外，見 `demo/vite.config.ts`。
- 只有四個角、沒有填長方形尺寸時，長寬比由照片 EXIF 的焦距推算；沒有 EXIF 就假設是手機主鏡頭（等效 26 mm）。
