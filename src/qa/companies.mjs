// 수집 대상 기업 (docs/target-companies.md). 질문에서 기업명을 찾는 데 쓴다.
// stock: 종목코드 — 적재된 chunk 의 stock_code 와 맞춘다. aliases 는 질문에 나올 법한 표기.
export const COMPANIES = [
  { stock: '035420', name: '네이버', aliases: ['네이버', 'naver'] },
  { stock: '035720', name: '카카오', aliases: ['카카오', 'kakao'] },
  { stock: '323410', name: '카카오뱅크', aliases: ['카카오뱅크', '카뱅'] },
  { stock: '377300', name: '카카오페이', aliases: ['카카오페이', '카페이'] },
  { stock: '181710', name: 'NHN', aliases: ['nhn', '엔에이치엔'] },
  { stock: '259960', name: '크래프톤', aliases: ['크래프톤', 'krafton'] },
  { stock: '036570', name: '엔씨소프트', aliases: ['엔씨소프트', 'ncsoft', '엔씨'] },
  { stock: '251270', name: '넷마블', aliases: ['넷마블', 'netmarble'] },
  { stock: '225570', name: '넥슨게임즈', aliases: ['넥슨게임즈'] },
  { stock: '263750', name: '펄어비스', aliases: ['펄어비스'] },
  { stock: '462870', name: '시프트업', aliases: ['시프트업'] },
  { stock: '005930', name: '삼성전자', aliases: ['삼성전자', '삼전'] },
  { stock: '000660', name: 'SK하이닉스', aliases: ['sk하이닉스', '에스케이하이닉스', '하이닉스'] },
  { stock: '066570', name: 'LG전자', aliases: ['lg전자', '엘지전자'] },
  { stock: '018260', name: '삼성SDS', aliases: ['삼성sds', '삼성에스디에스'] },
  { stock: '064400', name: 'LG CNS', aliases: ['lg cns', 'lgcns', '엘지씨엔에스'] },
  { stock: '307950', name: '현대오토에버', aliases: ['현대오토에버', '오토에버'] },
  { stock: '017670', name: 'SK텔레콤', aliases: ['sk텔레콤', 'skt', '에스케이텔레콤'] },
  { stock: '030200', name: 'KT', aliases: ['kt', '케이티'] },
  { stock: '032640', name: 'LG유플러스', aliases: ['lg유플러스', 'lg u+', '엘지유플러스', '유플러스'] },
];
