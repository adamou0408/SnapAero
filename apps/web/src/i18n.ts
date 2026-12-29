import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

const zh = {
  mode: { section: '側面風洞', building: '建築 3D' },
  photo: { take: '拍照或選照片', again: '換一張照片', sample: '目前是示範圖' },
  section: {
    speed: '風速',
    layer: '顯示',
    wake: '尾流',
    speedLayer: '風速',
    pressure: '壓力',
    compare: '前後對調比較',
    reverse: '前後對調',
    normal: '原方向',
    reversed: '對調後',
    loss: '尾流損失',
    cd: '阻力係數',
    windPressure: '風壓',
    warming: '等氣流穩定 {{pct}}%',
    better: '{{name}}的尾流損失較小',
    tie: '兩個方向差不多',
    note: '側面截面的示意計算，適合互相比較，不等於實車數值。',
  },
  building: {
    wind: '風速（離地 10 公尺）',
    windFrom: '風從哪裡來',
    from: { '0': '正面', '90': '左側', '180': '背面', '270': '右側' },
    air: '氣溫',
    hour: '時間',
    hourText: '{{h}} 點',
    season: '季節',
    seasons: { summer: '夏至', equinox: '春秋分', winter: '冬至' },
    facing: '正面朝向',
    facings: { '0': '北', '90': '東', '180': '南', '270': '西' },
    depth: '建築深度',
    layer: '顏色',
    temperature: '氣溫',
    speed: '風速',
    surface: '表面溫度',
    lost: '顯示晶片中斷太多次，請重新整理頁面再試。',
    unsupported: '這支手機的瀏覽器不支援 WebGPU，無法顯示立體畫面。iPhone 需要 iOS 26 以上。側面風洞仍可使用。',
    peak: '地面最大風速',
    rise: '空氣最多升溫',
    wall: '外牆最高溫',
    ground: '地面最高溫',
    photo: '拍建築正面',
    note: '深度是你設定的，表面溫度由日照與陰影估算。這是示意計算，不能用於工程設計。',
  },
  error: '模擬停止了：{{message}}',
};

i18n.use(initReactI18next).init({
  lng: 'zh-Hant',
  fallbackLng: 'zh-Hant',
  resources: { 'zh-Hant': { translation: zh } },
  interpolation: { escapeValue: false },
});
export default i18n;
