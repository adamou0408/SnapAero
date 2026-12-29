# @snapaero/viz

把 `FieldFrame` 畫成畫面：流線、帶尾跡的空氣粒子、氣溫色階、暖空氣體積、切面與 3D 建築。只相依 `@snapaero/schema` 與 Three.js，需要 WebGPU。

```ts
const stage = await Stage.create(canvas);            // 不支援 WebGPU 時丟出 WebGPUUnavailableError
const view = new UrbanView({ frame, buildings, reference: { windSpeed, airDensity }, controlsElement: canvas });
stage.show(view);
stage.onFrame = () => { if (hasNewFrame) view.setFrame(frame); };
stage.start();                                       // 結束時呼叫 stage.dispose()
```

- `SectionView`：2D 側面風洞。`UrbanView`：3D 建築，模式有 `temperature`、`wind`、`surface`。
- `setFrame` 會複製 CPU 資料，呼叫端可以重複使用緩衝區。格點數改變時要建立新的 view。
- 流場可以是 CPU 陣列或 GPU 貼圖。GPU 貼圖直接取樣、不複製，條件是用解算器的 device 建立 `Stage`（`Stage.create(canvas, { device })`），格式為 `r16float`、`rg16float` 或 `rgba16float`，且 usage 含 `TEXTURE_BINDING`。

## 示範頁與截圖

```sh
pnpm record   # 用 sim-core 算出示範場景（約一分鐘），結果不進版本庫
pnpm demo     # ?scene=city|tower|car、?mode=…、?section、?gpu
pnpm shots    # 截圖到 shots/，需要另外裝好 Playwright 與 Chromium
```
