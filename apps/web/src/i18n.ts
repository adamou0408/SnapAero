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
  error: '模擬停止了：{{message}}',
};

i18n.use(initReactI18next).init({
  lng: 'zh-Hant',
  fallbackLng: 'zh-Hant',
  resources: { 'zh-Hant': { translation: zh } },
  interpolation: { escapeValue: false },
});
export default i18n;
