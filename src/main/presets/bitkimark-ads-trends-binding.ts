// Approved preset input; never derived from renderer text or shared defaults.
export const ADS_B_TRENDS_BINDING = 'BITKIMARK_ADS_B_V1';
export const ADS_B_TRENDS_GROUPS = [
  ['saksı çiçeği', 'salon çiçeği', 'salon bitkisi', 'ev bitkisi', 'saksılı bitki'],
  ['starliçe', 'deve tabanı', 'antoryum', 'paşa kılıcı', 'para ağacı'],
  ['starliçe', 'deve tabanı', 'monstera', 'cennet kuşu çiçeği', 'strelitzia'],
  ['yucca', 'ficus', 'kauçuk çiçeği', 'yuka çiçeği', 'kauçuk bitkisi'],
  ['büyük salon bitkileri', 'gölge seven bitkiler', 'yatak odası bitkileri', 'ofis bitkileri', 'banyo bitkileri'],
].map((queries, index) => ({ query_group_id: `GT0${index + 1}`, query_group_name: `GT0${index + 1}`, queries }));
