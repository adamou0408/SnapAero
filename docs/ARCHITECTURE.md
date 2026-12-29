# SnapAero 架構

狀態：第 1 版，2026-12-29。這份文件是技術棧、模組邊界與模組間介面的唯一依據。要改介面，先改這份文件與 `packages/schema`，再改實作。

## 1. 產品範圍

SnapAero 讓使用者用手機拍一張照片，就能看到空氣怎麼流過照片裡的東西。

| 模式              | 輸入                                | 輸出                                  | 運算位置                                     |
| ----------------- | ----------------------------------- | ------------------------------------- | -------------------------------------------- |
| 側面風洞（2D）    | 物體側面照片，例如車子加車頂箱      | 流線、尾流、阻力指標、A/B 比較        | 手機瀏覽器，即時                             |
| 物體 3D           | 一張照片轉成 3D 模型，或上傳 GLB    | 3D 流場、阻力與升力                   | 雲端產生模型，手機或雲端運算                 |
| 建築 3D（含氣溫） | 建築照片，或照片的 GPS 位置周邊街區 | 3D 建築、風場、氣溫分佈、行人風舒適度 | 雲端取得建築資料，手機粗解析度，雲端高解析度 |

不做的事：這不是工程認證用的 CFD。所有數字都標示為示意指標，並在介面上說明限制。

## 2. 參考專案與授權

以下授權是 2026-12-29 直接讀各專案根目錄授權檔的結果。

| 專案                   | 授權                                                | 我們怎麼用                                                                                         |
| ---------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| AEROLAB                | MIT                                                 | 可參考程式碼。借鏡：點選去背、任務式教學、阻力換算油耗、分享連結、報告卡                           |
| Aervexel               | 根目錄找不到授權檔                                  | 視為保留所有權利，只參考想法，不看也不抄程式碼。借鏡：A/B 釘選比較、穩定判定、誠實標示 2D 截面指標 |
| FluidX3D               | 自訂授權：禁止商用、禁止拿原始碼訓練 AI、改版須公開 | 完全不使用、不移植。熱對流功能自己用公開文獻的方法實作                                             |
| Hunyuan3D-2            | 騰訊社群授權：不適用於歐盟、英國、南韓              | 不採用，改用 TRELLIS.2                                                                             |
| VoxCity                | MIT                                                 | 可在雲端服務直接使用，產生體素城市                                                                 |
| TRELLIS.2（微軟）      | MIT                                                 | 照片轉 3D 的首選模型                                                                               |
| TripoSR                | MIT                                                 | 照片轉 3D 的輕量備援                                                                               |
| MediaPipe              | Apache-2.0                                          | 手機端去背                                                                                         |
| XLB（Autodesk）        | Apache-2.0                                          | 雲端高解析度運算的候選基礎                                                                         |
| Overture Maps 建築資料 | ODbL                                                | 建築外框與高度來源。須標示出處，衍生資料庫須同樣開放                                               |

我們要整合的優點：AEROLAB 的手機拍照體驗與教學、Aervexel 的嚴謹比較流程、FluidX3D 等級的 3D 加熱對流視覺效果、VoxCity 的真實城市資料、TRELLIS.2 的單張照片轉 3D。目前沒有任何一個專案同時做到這五件事。

## 3. 技術棧

| 層         | 選擇                                                                                 | 理由                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| 專案結構   | pnpm workspaces 加 Turborepo 的 monorepo                                             | 前端、API、共用契約同一個版本庫，建置有快取                                                           |
| 語言       | TypeScript（strict）；雲端 ML 用 Python 3.12                                         | ML 生態都在 Python                                                                                    |
| 前端       | React 19、Vite、PWA                                                                  | iPhone 用網址就能開，可加到主畫面，不必上架                                                           |
| 路由與狀態 | TanStack Router、Zustand、TanStack Query                                             | 型別安全，模擬狀態不經過 React 重繪                                                                   |
| 介面       | Tailwind CSS v4、Radix UI、i18next（預設繁體中文）                                   |                                                                                                       |
| GPU 運算   | WebGPU 運算著色器（WGSL）                                                            | iOS 26 起 Safari 預設支援，全球約 87% 瀏覽器支援。不支援的裝置顯示相容性說明，不做第二套 WebGL 解算器 |
| 3D 繪圖    | Three.js 的 WebGPURenderer 加 React Three Fiber                                      | 與解算器共用同一個 GPUDevice，流場直接當貼圖取樣，不讀回 CPU                                          |
| 數值方法   | 格子波茲曼法（LBM）：2D 用 D2Q9，3D 用 D3Q19，溫度用第二組分佈函數加 Boussinesq 浮力 | 適合 GPU、不需網格、可直接吃體素                                                                      |
| 手機端去背 | MediaPipe Interactive Segmenter                                                      | 點一下選物體，離線可用                                                                                |
| API        | Hono 跑在 Cloudflare Workers，Zod 加 OpenAPI                                         |                                                                                                       |
| 儲存與佇列 | Cloudflare R2（檔案）、D1（專案與工作紀錄）、Queues（工作佇列）                      |                                                                                                       |
| 雲端 ML    | FastAPI 容器，跑在無伺服器 GPU 平台                                                  | 平台待定，見第 9 節                                                                                   |
| 契約       | Zod 為唯一來源，產生 JSON Schema，再產生 Python 的 pydantic 模型                     | TypeScript 與 Python 不會各寫各的                                                                     |
| 測試       | Vitest、Playwright（含自動截圖）、pytest                                             | 截圖同時用來回報進度                                                                                  |
| 品質與 CI  | Biome、ruff、GitHub Actions                                                          |                                                                                                       |

## 4. 版本庫結構

```
apps/
  web/            手機 PWA，只負責組裝與畫面流程
  api/            Cloudflare Workers API
packages/
  schema/         所有跨模組資料契約（Zod）與單位換算
  sim-core/       LBM 解算器：TS 參考實作加 WGSL 實作
  capture/        相機、匯入照片、去背、四角校正、比例校正
  geometry/       遮罩處理、GLB 體素化、輪廓擠出
  viz/            流線、粒子、熱圖、切面、3D 建築場景
  analysis/       阻力與尾流指標、風舒適度、A/B 比較、報告卡
  ui/             設計系統與共用元件
services/
  ml/             Python：高品質去背、照片轉 3D、城市體素
  solver/         Python：雲端高解析度 3D 運算（第二階段）
docs/
```

相依規則：

- `schema` 不相依任何套件。其他套件都可以相依 `schema`。
- `sim-core`、`capture`、`geometry`、`viz`、`analysis` 彼此不相依，只透過 `schema` 的型別溝通。
- 只有 `apps/web` 可以把它們接在一起。
- `sim-core` 不可以相依 React、Three.js 或 DOM，只拿 `GPUDevice`。

## 5. 資料流

```
照片 ──capture──▶ Silhouette ─┐
GLB / 照片轉 3D ──geometry──▶ ├─▶ Scene ──sim-core──▶ FieldFrame ──▶ viz（畫面）
GPS / 地址 ──services/ml──▶ VoxelGrid ─┘                         └──▶ analysis（指標）
```

每個箭頭上的東西都是 `packages/schema` 裡的一個型別。換掉任何一個模組，只要輸出同樣的型別，其他模組不用改。

## 6. 核心契約

邊界上一律用 SI 單位（公尺、秒、公尺每秒、攝氏度）。格子單位只存在於 `sim-core` 內部，換算函式放在 `schema/units`。座標：x 為順風方向，y 向上，z 為側向。

```ts
// 幾何：capture 與 geometry 的輸出
interface Silhouette {
  // 2D 側面輪廓
  mask: Uint8Array; // 1 為實體，列優先
  width: number;
  height: number; // 像素
  metersPerPixel: number; // 比例校正結果
  groundY: number | null; // 地面所在列，null 表示懸空
  sourceImage?: AssetRef; // 去背後的原圖，供 viz 疊圖
}

interface VoxelGrid {
  // 3D 實體
  occupancy: Uint8Array; // 0 空氣，其餘為材質代碼
  size: [nx: number, ny: number, nz: number];
  voxelSize: number; // 公尺
  origin: [number, number, number];
  materials: Record<number, Material>; // 反照率、表面溫度或熱通量
  geo?: { lat: number; lon: number; northAngleDeg: number };
}

// 情境：解算器的唯一輸入
interface Scene {
  kind: '2d-section' | '3d-object' | '3d-urban';
  geometry: Silhouette | VoxelGrid;
  wind: { speed: number; directionDeg: number; profile: 'uniform' | 'log-law' };
  air: { temperatureC: number; kinematicViscosity: number };
  thermal?: { enabled: boolean; groundTempC: number; sunElevationDeg?: number };
  quality: 'preview' | 'standard' | 'high'; // 由 sim-core 決定實際格點數
}

// 解算器：sim-core 的 WebGPU 版與雲端版都實作這個介面
interface SolverBackend {
  init(scene: Scene, device?: GPUDevice): Promise<SolverInfo>;
  step(substeps: number): void;
  fields(): FieldFrame;
  probe(): Promise<RawMetrics>; // 低頻讀回：受力、殘差、是否穩定
  dispose(): void;
}

interface FieldFrame {
  // viz 與 analysis 的唯一輸入
  dims: 2 | 3;
  size: [number, number, number];
  cellSize: number; // 公尺
  time: number; // 模擬秒數
  velocity: FieldHandle; // 公尺每秒，RG 或 RGB
  pressure: FieldHandle;
  temperature?: FieldHandle; // 攝氏度
  solid: FieldHandle;
}

type FieldHandle =
  | { kind: 'gpu'; texture: GPUTexture; format: GPUTextureFormat }
  | { kind: 'cpu'; data: Float32Array; components: 1 | 2 | 3 };

// 指標：analysis 的輸出
interface Metrics {
  settled: boolean;
  dragCoefficient?: number;
  liftCoefficient?: number;
  wakeLossPct?: number; // 參考影片裡的「尾流損失」
  comfortClass?: 'A' | 'B' | 'C' | 'D' | 'E'; // 行人風舒適度
  temperatureRangeC?: [number, number];
  disclaimer: '2d-section' | '3d-coarse' | '3d-high';
}
```

雲端工作一律走同一組 API：

```
POST /v1/assets                 上傳照片或 GLB，回傳 AssetRef
POST /v1/jobs                   { type, input }，回傳 jobId
GET  /v1/jobs/:id               狀態、進度、結果的 AssetRef
GET  /v1/jobs/:id/events        進度串流（SSE）

type: 'segment-hq' | 'image-to-3d' | 'city-voxels' | 'solve-3d'
```

`image-to-3d` 回傳 GLB，由 `geometry` 在手機端體素化。`city-voxels` 輸入經緯度與範圍，直接回傳 `VoxelGrid`。`solve-3d` 輸入 `Scene`，回傳一系列 CPU 版的 `FieldFrame`。

## 7. 各模組責任

| 模組            | 負責                                                               | 不負責         |
| --------------- | ------------------------------------------------------------------ | -------------- |
| capture         | 相機、去背、四角校正、比例校正，輸出 `Silhouette`                  | 任何物理       |
| geometry        | 遮罩清理、GLB 體素化、把 `Silhouette` 擠成薄 3D                    | 取得城市資料   |
| sim-core        | 把 `Scene` 算成 `FieldFrame`，數值穩定、物理驗證                   | 畫圖、指標解讀 |
| viz             | 把 `FieldFrame` 畫出來：流線、粒子、渦度、氣溫色階、建築場景、標註 | 運算           |
| analysis        | 由 `FieldFrame` 與讀回值算出 `Metrics`，A/B 比較，報告卡           | 畫流場         |
| apps/web        | 流程：拍照、校正、模擬、比較、分享                                 | 演算法         |
| apps/api        | 上傳、工作佇列、進度、權限、用量限制                               | ML 推論        |
| services/ml     | 照片轉 3D、高品質去背、城市體素（Overture 加 VoxCity）             | 流體運算       |
| services/solver | 高解析度 3D 加氣溫運算（第二階段）                                 |                |

## 8. 物理驗證

`sim-core` 的每個版本都要通過同一組已知案例，TS 參考實作與 WGSL 實作的結果要在容許誤差內一致：

- 平板間層流（Poiseuille）的速度剖面
- 圓柱繞流的阻力係數與渦街頻率
- 方腔頂蓋驅動流
- 底部加熱的自然對流（Rayleigh–Bénard）起始條件
- 質量守恆與長時間穩定性

## 9. 分期與待決定事項

第一階段：側面風洞可在 iPhone 上完整使用，加上手機端粗解析度的建築 3D 與氣溫。真實街區的建築資料（city-voxels）只需要一般 CPU，不需要 GPU，所以也在第一階段。第二階段：照片轉 3D、雲端高解析度運算。

已決定（AdamOu，2026-12-29）：第一階段不使用雲端 GPU。照片轉 3D（`image-to-3d`）與雲端高解析度運算（`solve-3d`）延後到第二階段，屆時再選平台。第一階段要看 3D 物體，可以上傳 GLB。

待決定：

1. Three.js 與解算器共用 GPUDevice 的做法，由視覺化討論串先做小型驗證，不可行時改為每幀複製貼圖。
2. 第二階段開始時：雲端 GPU 平台、TRELLIS.2 實際需要的顯示記憶體與單次成本、雲端解算器要以 XLB 為基礎還是自寫。

## 10. 可以平行開工的部分

前提：先有 monorepo 骨架與 `packages/schema`（把第 6 節的型別寫成 Zod）。這一步很小，必須最先合併。

| 工作                            | 範圍                                            | 只需要的輸入               |
| ------------------------------- | ----------------------------------------------- | -------------------------- |
| 氣流運算                        | `sim-core`、物理驗證                            | `Scene` 型別               |
| 拍照與去背                      | `capture`                                       | `Silhouette` 型別          |
| 視覺化                          | `viz`，先用假資料與錄製的流場開發               | `FieldFrame` 型別          |
| 建築與城市幾何                  | `geometry` 體素化、`services/ml` 的 city-voxels | `VoxelGrid` 型別           |
| 雲端 API                        | `apps/api`：上傳、工作佇列，供 city-voxels 使用 | 工作 API                   |
| 照片轉 3D（第二階段，暫不開工） | `services/ml` 的 image-to-3d                    | 雲端 GPU 帳號              |
| App 介面與整合                  | `apps/web`、`ui`、`analysis`                    | 其他模組的型別，實作可晚到 |
